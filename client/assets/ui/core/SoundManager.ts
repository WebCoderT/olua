import { AudioClip, AudioSource, Button, Node, director, isValid, sys } from "cc";
import { audioConfigOf, audioConfigs, audioResPathOf, applyAudioRows } from "../../configs/game-config";
import { GameConfigApi } from "../utils/net/Api";
import { loadResourceAsync } from "../utils/resource/ResourceLoader";

/** 按钮点击音的最小间隔（毫秒）：连点 / 双击只响一声，不然一下点两下会出两下声音 */
const CLICK_MIN_GAP_MS = 60;

/** 移动脚步音起步一声的最小间隔（毫秒）：移动状态短促抖动时只响一声 */
const MOVE_MIN_GAP_MS = 80;

/** 全局声音开关的本机存储键（#1953：账号级偏好，不按角色分） */
const SOUND_ENABLED_KEY = "sound_enabled";

/**
 * 音效播放（#683）
 *
 * ## 它是什么
 *
 * 运营在管理端「音效配置」里改的 14 项，客户端按 **key** 播 —— 文件路径 / 音量 / 循环 / 开关
 * 全部来自服务端，客户端不存一份默认值（没下发就不响，见 `configs/game-config` 区 21）。
 *
 * 调用点一共 13 个 key，全在「服务端已经确认」的那一行之后（别提前播，那会把「点了但被拒」
 * 演成「成功」）：
 *
 * | key | 调用点 |
 * |---|---|
 * | `login_bgm` | `ui/Login.start` 起播、`ui/core/SceneManager.loadScene` 停 |
 * | `ui_click` | **所有按钮**：各按钮组件 / 构造处显式 `bindClick(node)`（prefab 实例的 `ToneButton` / `CheckToggle` / `TabStrip` 在 onLoad 里挂，其余手写按钮各自贴一行） |
 * | `monster_attack` | `ui/core/MonsterManager.playServerAttack` / `playServerCast`（怪物普攻与施法，所有怪物共用） |
 * | `monster_die` | `ui/core/MonsterManager.applyDamage` 死亡分支（各类击杀清场的唯一汇点） |
 * | `role_die_man` / `role_die_woman` | `ui/Game.checkRoleDeath`（按 `role.sex` 选一个） |
 * | `move` | `ui/Game.update`（移动状态驱动，#685：点地面走一步 = 播一声，长按持续移动 = 循环，停下即停） |
 * | `item_drop` | `ui/core/DropManager.spawnResults`（铺到地上）+ `applyPickedFrame`（捡起来） |
 * | `equip_wear` | `ui/core/StorageManager.equipFromBag` |
 * | `money_change` | `ui/core/StorageManager.applyServerRoleUpdate` |
 * | `bag_resort` | `ui/core/StorageManager.tidyBag`（一键整理）+ `moveBagGood`（拖动搬格） |
 * | `level_up` | `ui/core/StorageManager.applyKillReward` / `applyPartyExpGain` |
 * | `map_teleport` | `ui/Game.start`（**传送后进图、角色显示出来时**，不是点传送的瞬间） |
 *
 * 除此之外还有一条**按路径播**的通道（#1767，`playFile`）：技能释放音效跟着技能行走 ——
 * 路径存在技能行（`skills.cast_audio`）里，不走上面这份固定 key 清单。技能是数据行，
 * 可以随运营增删，而「一个 key 对应一段播放代码」那套要求每加一个技能就改一次客户端，
 * 不适用于它们。`warrior_attack`（战士普攻音）就是随这次改造下线的：普攻也是技能。
 *
 * ## 为什么点击音不走「逐个按钮写一行」
 *
 * 按钮散在三十多个文件里，靠人记着挂必然漏。所以口径是：**共用按钮组件**（`ToneButton` /
 * `CheckToggle` / `MallTab` / 各类卡片 View 等 prefab 实例）在自己的 `onLoad` 里贴一行
 * `SoundManager.bindClick(this.node)`，手写的按钮在构造处贴一行。
 * 漏了的表现是「这个按钮不响」而不是报错，所以加新按钮时**顺手看一眼用了哪个组件 / 构造入口**。
 * （#2291 起 `UiHelper.createButton` / `createToggle` 工厂已删除，不再有「工厂自动挂」这条路径。）
 *
 * 不响的三类（有意为之，不是漏）：
 * - **技能快捷栏**（`ShortcutKeySlot`）：战斗中高频连点，点击音会盖住战斗音效；
 * - **世界侧对象**（NPC / 传送点 / 掉落物）：那是场景交互，不是 UI；
 * - **拖拽与摇杆**：一次拖拽会以 TOUCH_END 收尾，绑上去等于松手就响一声。
 *
 * ## 为什么挂在常驻节点上
 *
 * 场景切换（登录 → 选角 → 游戏）会把场景里的节点全销毁，而音效要跨场景响。
 * 所以第一次 `init()` 建一个根节点并 `director.addPersistRootNode()` —— 它是**唯一**在
 * 场景切换中活下来的东西。三个 `AudioSource` 分工：
 * - `music`：循环音（目前只有登录背景音），一次只播一首，切场景要显式 `stopMusic()`；
 * - `loop`：**移动脚步音**的循环（#685），与 `music` 分开 —— 移动是游戏内高频起停的
 *   循环音，跟「一次只播一首、切场景才停」的背景音不是一个生命周期，混在一路会互相顶掉；
 *   #1631 起它**只在真的在播时 stop、并且保留 clip**（起停退化成 pause/play，见 `stopLoop`）；
 * - `sfx`：一次性音，`playOneShot` 可以同时叠很多个（一堆怪同时死、连续普攻都用它）。
 *
 * **必须三路分开**：`playOneShot` 不会打断 `clip` 的循环播放，但循环音写在同一路的
 * `clip` 上，一旦那一路被 `play()` 重设就会把背景音顶掉 —— 所以循环音（music / loop）
 * 与一次性音（sfx）不能共用；而移动脚步音与背景音虽都是循环，起停节奏完全不同
 * （每走一步都可能起停 vs 一次播放跨整个场景），各占一路才不会互相打断。
 *
 * ## 为什么音量走 `volumeScale` 而不是 `source.volume`
 *
 * `playOneShot(clip, volumeScale)` 的最终音量 = `source.volume × volumeScale`。
 * 把 `source.volume` 固定 1、每次播传配置的音量比，改动只对本次生效 ——
 * 否则调一个音效的音量会连带影响同时响的另一个。
 *
 * ## 加载失败就静默
 *
 * 资源包里没这个文件（运营填了路径但没发版）、服务端没下发这个 key、浏览器策略拦住声音，
 * 三种情况都只 `console.warn`，**不弹提示**：音效是表现层，缺一个不该打断玩家。
 * 排查手段是管理端的「试听」（服务端不查文件存在性，那是唯一能当场验证的地方）。
 *
 * ## 全局声音开关（#1953）
 *
 * 小地图下方第五颗「声音」按钮与登录页背景音开关共用一条真相 `isEnabled/setEnabled`，
 * 落 `sys.localStorage`、账号级（不按角色分：喇叭是整机偏好）。四条播放入口
 * （`play` / `playFile` / `playMove` / `startLoop`）各自在**最前面**判闸门：关着的时候
 * 连节流时间戳都不记，免得打开后头几下被最小间隔吞掉，像是开关没生效。
 *
 * 关的那一刻 `setEnabled(false)` 还会停掉正在响的循环音（登录曲 / 脚步循环）——
 * 只拦「新播」会让已经响着的音留在耳边，而它们后续不会再有新的 `play` 被闸门拦到。
 * 开的时候**不补播**：下一次该响的那一刻自然响；登录页开关显式重播登录曲是它自己的事。
 */
export default class SoundManager {
  /** 常驻节点（跨场景存活；`director.addPersistRootNode` 只认根节点） */
  private static node: Node | null = null;
  /** 循环音（背景音）专用的一路 */
  private static music: AudioSource | null = null;
  /** 移动脚步音循环专用的一路（#685；与 music 分开的理由见类注释「必须三路分开」） */
  private static loop: AudioSource | null = null;
  /** 一次性音效共用的一路（`playOneShot` 可叠加） */
  private static sfx: AudioSource | null = null;
  /** 已加载的音频（资源路径 → clip）：同一首反复播不该反复 IO */
  private static clips = new Map<string, AudioClip>();
  /** 正在加载的（同一个文件被两处同时点，共用一次加载） */
  private static loading = new Map<string, Promise<AudioClip | null>>();
  /** 当前正在循环的 key（同一个 key 不重复起播，否则每次 `start()` 都会从头再来一遍） */
  private static musicKey: string | null = null;
  /** 移动循环路上正在播的 key（防重复起播，同 `musicKey` 的道理） */
  private static loopKey: string | null = null;
  /**
   * 移动循环的代际（#1631）：`startLoop` 取号，`stopLoop` 递增。
   * `startLoop` 在 `await` 之后号变了就放弃起播 —— 否则「起播还没落地就被停掉」时，
   * 续体会照样 `clip + play + loopKey` 三连，把已经停掉的循环重新拉起来，之后再没人停它。
   */
  private static loopGeneration = 0;
  /**
   * 移动循环「已经下过 play、还没确认真的响起来」（#1631）
   *
   * 引擎的 `play()` 在 clip 还在加载时只是排进队列，加载完成才真正开播。这一段里
   * `stopLoop` 既不能 `stop()`（会打断 play 的 Promise，引擎随后在下一次点击补播），
   * 也不能光留着 clip（加载完成后队列里的 play 会被补上，循环自己就起来了）。
   * 所以记住这个标记：停止时若还挂着，就清 clip 把这次加载作废。
   */
  private static loopPending = false;
  /** 拉公开音效配置的进行中请求（登录页可能被重复进入） */
  private static configRequest: Promise<void> | null = null;
  /** 公开接口已经试过一次（失败也不重试：按钮点击音会高频打到这条路上，不能每次点击都发请求） */
  private static configTried = false;
  /** 已绑定点击音的节点（节点销毁后由 WeakSet 自动回收，这里只用于防重复注册） */
  private static clickBound = new WeakSet<Node>();
  /** 每个 key 上一次播放的时间戳（仅用于带 `minGapMs` 的调用，见 `play`） */
  private static lastPlayAt = new Map<string, number>();
  /** 已经因为「配置不可用」警告过的 key（每个 key 只报一次，见 `warnSkipped`） */
  private static warnedKeys = new Set<string>();
  /**
   * 全局声音开关（#1953）：null = 还没从本机存储读过，第一次 `isEnabled()` 时懒加载。
   *
   * 这是「玩家要不要声音」唯一的真相 —— 小地图声音按钮与登录页背景音开关都读写它，
   * 两条路不再各管各的。默认开：老玩家 / 清了缓存 / 存储不可用都照常出声。
   */
  private static enabledState: boolean | null = null;

  /**
   * 全局声音是否开启（懒加载本机偏好）
   *
   * 为什么懒加载而不是静态初始化时读：`sys.localStorage` 在模块加载阶段未必就绪
   * （单测沙箱 / 进程刚起），第一次真正要播 / 要画开关时再读稳。
   * 存储不可用（隐私模式 / 已满）一律按开处理 —— 声音偏好丢了不该变成「没声音」。
   */
  static isEnabled(): boolean {
    if (this.enabledState === null) {
      let enabled = true;
      try {
        const raw = sys.localStorage.getItem(SOUND_ENABLED_KEY);
        // 只有明确的 "0" 是关；其余（没存过 / 旧形状 / 手改坏了）都当开
        enabled = raw !== "0";
      } catch {
        // 存储不可用：保持默认开
      }
      this.enabledState = enabled;
    }
    return this.enabledState;
  }

  /**
   * 设置全局声音开关（两个开关的同一出口）
   *
   * 关的那一刻要把**正在响的循环音一起停掉** —— 只拦「新播」会把登录曲 / 脚步循环
   * 留在耳边（它们已经在播，后续没有新的 `play` 会被闸门拦到）。开的时候不补播：
   * 下一次该响的那一刻自然响（登录页自己的开关会显式重播登录曲）。
   */
  static setEnabled(enabled: boolean): void {
    this.enabledState = enabled;
    try {
      sys.localStorage.setItem(SOUND_ENABLED_KEY, enabled ? "1" : "0");
    } catch {
      // 存储不可用：保持内存态，下次进来回到默认开
    }
    if (!enabled) {
      this.stopMusic();
      this.stopLoop();
    }
  }

  /** 翻转并落盘，返回翻转后的状态（按钮接线拿它决定文案与提示） */
  static toggleEnabled(): boolean {
    const enabled = !this.isEnabled();
    this.setEnabled(enabled);
    return enabled;
  }

  /**
   * 挂常驻节点（幂等，第一次调用时生效）
   *
   * #2296 零豁免：四份场景都烘了同名静态节点与三枚 AudioSource
   * （生成器 `gen-sound-manager-nodes.cjs`），这里只取现成件 + `addPersistRootNode`，
   * 不再运行时 `new Node` / `addComponent`；缺件直接 fail-fast。
   * `director.getScene()` 为空（进程刚起、场景还没挂）时什么都不做：下一次调用会补上。
   *
   * 跨场景去重（#2329）：引擎的 persist 去重只在 `scene.uuid === node._originalSceneId`
   * （切回常驻节点最初所属的那份场景）时生效。sound_manager 首次 init 在 Login，
   * 之后切到 Game 时判据不成立 → Game 场景下「自带节点 + 常驻节点」两个并存。
   * 所以每次 init（含幂等分支）都清一遍当前场景里多出来的同名节点，只留常驻那一份。
   */
  static init(): void {
    const scene = director.getScene();
    if (!scene) return;
    // 常驻节点已就绪：幂等返回前先清掉场景切换后新场景自带的那份，避免两个 sound_manager 并存
    if (this.node && this.node.isValid) {
      this.removeDuplicateSoundNodes(scene);
      return;
    }
    const node = scene.getChildByName("sound_manager");
    if (!node) throw new Error("[sound] 场景缺 sound_manager 静态节点（请先跑 gen-sound-manager-nodes.cjs）");
    const sources = node.getComponents(AudioSource);
    if (sources.length < 3) throw new Error("[sound] sound_manager 缺三枚 AudioSource（music/loop/sfx）");
    // 常驻：场景切换时引擎不销毁它，音效才能跨「登录 → 选角 → 游戏」连续播
    director.addPersistRootNode(node);
    [this.music, this.loop, this.sfx] = sources;
    sources.forEach((source) => {
      source.playOnAwake = false;
      source.volume = 1;
    });
    this.node = node;
  }

  /**
   * 销毁当前场景里除常驻节点外的同名 sound_manager（跨场景去重）
   *
   * 常驻节点在场景切换后会被引擎 attach 到新场景根节点，与目标场景自带的同名节点并存。
   * `play()` 每次都调 init()，所以这里在幂等分支里把多出来的那份清掉，保证全局只有一份。
   * 只销毁 `name === "sound_manager"` 且不是 `this.node` 的节点，不碰其它任何节点。
   */
  private static removeDuplicateSoundNodes(scene: Node): void {
    for (const child of Array.from(scene.children)) {
      if (child !== this.node && child.name === "sound_manager" && child.isValid) {
        child.destroy();
      }
    }
  }

  /**
   * 给一个 UI 按钮绑上点击音（`ui_click`）
   *
   * 判据是「这个节点能不能被点」，不是「它叫什么」：
   * - 节点上有 `Button` 组件 → 监听 `Button.EventType.CLICK`。引擎只在**真的点中并松开**
   *   时才 emit 它（`_pressed` + `_interactable` 都过），置灰 / 拖出去松手都不会响；
   * - 没有 `Button`（项目里很多手写按钮就是一个节点 + `TOUCH_END`）→ 退化成 `TOUCH_END`。
   *   这一步会跟着「按下又移开」也响一声，但比漏挂强得多。
   *
   * 重复调用无副作用（`WeakSet` 记着），所以创建器里挂一次、构造里再挂一次也不用担心两声。
   */
  static bindClick(node: Node): void {
    if (!isValid(node)) return;
    if (this.clickBound.has(node)) return;
    this.clickBound.add(node);
    if (node.getComponent(Button)) {
      node.on(Button.EventType.CLICK, () => this.playClick());
      return;
    }
    node.on(Node.EventType.TOUCH_END, () => this.playClick());
  }

  /** 点击音统一出口（只在这一处拼 key：以后要换成「按下音」只改这里） */
  private static playClick(): void {
    void this.play("ui_click", CLICK_MIN_GAP_MS);
  }

  /**
   * 播一个音效（按配置决定循环还是单次）
   *
   * 三道闸门都在 `audioConfigOf` 里：表里没这个 key、`enabled = false`、`filePath` 为空
   * → 返回 null，这里直接不播（调用方不需要各判一遍）。
   *
   * @param minGapMs 最小间隔（毫秒）：小于它就丢弃这一次。给「一堆掉落物同时被捡」「连点按钮」
   *   这类会连着触发很多次的场景用 —— `playOneShot` 是可以叠加的，不限流就成了噪音。
   *   判定放在最前面（`await` 之前），否则同时进来的两次都能通过。
   */
  static async play(key: string, minGapMs: number = 0): Promise<void> {
    // 全局开关闸门（#1953）：放最前面，连节流时间戳都不记 —— 否则关着的时候点几下，
    // 再打开时头几下会被「最小间隔」吞掉，像是开关没生效。
    if (!this.isEnabled()) return;
    if (minGapMs > 0) {
      const now = Date.now();
      const last = this.lastPlayAt.get(key) ?? 0;
      if (now - last < minGapMs) return;
      this.lastPlayAt.set(key, now);
    }
    if (audioConfigs.size === 0) await this.ensureConfig();
    const config = audioConfigOf(key);
    if (!config) {
      this.warnSkipped(key);
      return;
    }
    this.init();
    if (!this.node || !this.sfx) return;
    const clip = await this.clipOf(config.filePath);
    if (!clip) return;
    const volume = Math.min(1, Math.max(0, config.volume / 100));
    if (!config.loop) {
      // 一次性：叠着播，互不打断（连续普攻 / 一堆怪同时死）
      this.sfx.playOneShot(clip, volume);
      return;
    }
    // 循环：同一首已经在播就不重来（重复点登录按钮不该让背景音从头开始）
    if (this.musicKey === key && this.music?.playing) return;
    const music = this.music;
    if (!music) return;
    music.stop();
    music.clip = clip;
    music.volume = volume;
    music.play();
    this.musicKey = key;
  }

  /**
   * 按**资源路径**播一条一次性音效（#1767：技能释放音效）
   *
   * 与 `play(key)` 的区别只有「配置从哪来」：那边读音效配置（文件 / 音量 / 循环 / 开关，
   * 运营在音效页改），这里路径就是调用方给的（技能行 `skills.cast_audio`）。所以：
   * - 空串直接返回（= 这个技能没配音效）；
   * - 只走一次性那一路（技能音不会循环）；
   * - 音量由调用方给（技能表上没有音量列，0.8 与既有音效的出厂音量同档），
   *   文件本身太响 / 太轻时换文件，而不是再加一列没人填的配置。
   *
   * 加载失败仍然静默（`clipOf` 已经 warn 过）—— 音效是表现层，缺一个不该打断战斗。
   */
  static async playFile(filePath: string, volume: number = 0.8): Promise<void> {
    if (!this.isEnabled()) return;
    const path = (filePath ?? "").trim();
    if (!path) return;
    this.init();
    if (!this.node || !this.sfx) return;
    const clip = await this.clipOf(path);
    if (!clip) return;
    this.sfx.playOneShot(clip, Math.min(1, Math.max(0, volume)));
  }

  /** 停掉循环音（切场景时调：登录背景音不该跟到选角 / 游戏里） */
  static stopMusic(): void {
    this.musicKey = null;
    if (!this.music) return;
    this.music.stop();
    // 清掉 clip 引用：常驻节点不会回收，留着等于让这首 6 MB 的曲子常驻内存
    this.music.clip = null;
  }

  /**
   * 移动脚步音「起步的一声」（#685，用户口径：左右键点击地面 = 播放一次）
   *
   * 为什么不走 `play("move")`：play 的循环分支听配置的 `loop` 字段，而移动音的循环
   * 由**移动状态**决定（停下就停，见 `startLoop`）——运营把这项的循环开关打开，
   * 也不该让起步的一声被路由到背景音那一路（会把登录曲顶掉、且永远停不下来）。
   * 所以这里固定走单次，并带一个最小间隔：按住拖动摇杆经过死区时移动状态可能
   * 短促抖动，抖一下不该叠出两声。
   */
  static async playMove(): Promise<void> {
    if (!this.isEnabled()) return;
    const now = Date.now();
    const last = this.lastPlayAt.get("move") ?? 0;
    if (now - last < MOVE_MIN_GAP_MS) return;
    this.lastPlayAt.set("move", now);
    if (audioConfigs.size === 0) await this.ensureConfig();
    const config = audioConfigOf("move");
    if (!config) return;
    this.init();
    if (!this.node || !this.sfx) return;
    const clip = await this.clipOf(config.filePath);
    if (!clip) return;
    this.sfx.playOneShot(clip, Math.min(1, Math.max(0, config.volume / 100)));
  }

  /**
   * 起移动循环（#685，用户口径：长按持续移动 = 循环播放）
   *
   * 专用 `loop` 路而不是 `play()` 的循环分支：起停节奏完全不同（每走一步都可能起停
   * vs 背景音一次跨整个场景），分开才不会互相顶掉（理由详见类注释「必须三路分开」）。
   * 这一路**永远循环**——要不要循环由调用方（Game.update 的移动状态）决定，不听配置的
   * `loop` 字段；调用方在移动结束时必须配对调 `stopLoop()`。
   *
   * 起播是异步的（`clipOf` 要等资源），所以取一个**代际号**（#1631）：`await` 期间
   * 只要发生过一次 `stopLoop()` 就直接放弃。否则「刚起步就死亡」这种时序里，续体会把
   * 已经停掉的循环重新拉起来 —— 而那时调用方已经认为它停了，再没人来停第二次。
   */
  static async startLoop(key: string): Promise<void> {
    if (!this.isEnabled()) return;
    // 已经在循环同一个 key 就不重来（每帧 tick 都可能调到这里，不做这层判断会不断从头起播）
    if (this.loopKey === key && this.loop?.playing) return;
    const generation = ++this.loopGeneration;
    if (audioConfigs.size === 0) await this.ensureConfig();
    const config = audioConfigOf(key);
    if (!config) return;
    this.init();
    if (!this.node || !this.loop) return;
    const clip = await this.clipOf(config.filePath);
    if (!clip) return;
    // 等资源期间被停过（或已被另一次起播接管）：这次起播作废（#1631）
    if (generation !== this.loopGeneration) return;
    this.loop.clip = clip;
    this.loop.volume = Math.min(1, Math.max(0, config.volume / 100));
    this.loop.play();
    // 标记「下了 play、还没确认响起来」：这一段里停止要走作废加载那条路（见 stopLoop）
    this.loopPending = true;
    this.loopKey = key;
  }

  /**
   * 停移动循环（移动结束 / 离开游戏场景 / 角色死亡时调；幂等）
   *
   * 两处刻意为之（#1631，现象是「挂机被怪打死时脚步音卡住一直响」）：
   *
   * 1. **只在真的在播时才 `stop()`**。Cocos 的 `AudioSource.stop()` 在「`play()` 还没
   *    落地」时会把 play 的 Promise 打断（AbortError），引擎的自动播放解锁会捕获这个
   *    reject，并在**下一次 canvas 点击时补播**那个元素 —— 而 `player.destroy()` 只摘
   *    监听、不 pause，补播出来的元素就再也没人停得掉。不打断未落地的 play 就没这条路。
   * 2. **正常停止不置空 `clip`**。移动音只有 38KB，留着能撞上引擎「同一个 clip 不重建
   *    player」的快路径：起停退化成 pause/play，不再每次 `document.createElement("audio")`。
   *    登录曲（6MB）仍由 `stopMusic` 清掉，那条路的生命周期完全不同。
   *
   * 唯一的例外是「起播还没落地」（`loopPending`）：那时留着 clip 会让加载完成后把排队
   * 的 play 补上，所以清 clip 把这次加载作废（见字段说明）。
   *
   * 代际号在这里递增：让所有 in-flight 的起播作废（见 `startLoop`）。
   */
  static stopLoop(): void {
    this.loopGeneration++;
    this.loopKey = null;
    const pending = this.loopPending;
    this.loopPending = false;
    if (!this.loop) return;
    if (this.loop.playing) {
      this.loop.stop();
      return;
    }
    if (pending && this.loop.clip) this.loop.clip = null;
  }

  /** 移动循环是否正在响（调用方拿它做「没在动却在响」的兜底，见 `Game.tickMoveSound`） */
  static isLoopPlaying(): boolean {
    return !!this.loop?.playing;
  }

  /**
   * 补音效配置（只在配置表为空时发一次请求）
   *
   * 为什么要这个：登录场景**没有玩家令牌**，配置快照拉不到，而登录背景音正是那时要响的。
   * 服务端为此开了 `GET /game-config/audio`（公开，与公告同口径），形状与快照的 `audio` 段一致 ——
   * 所以落库走同一个 `applyAudioRows`，客户端只有一套读法。
   *
   * 进游戏之后表已被快照填好，这个函数一次都不会发请求。
   * 失败静默（服务端没起 / 断网）：登录页照样能用，只是没有背景音。
   *
   * **只试一次**（`configTried`）：`play` 会在表为空时调到这里，而点击音是全站高频路径 ——
   * 不设这个闸门，服务端一挂，玩家每点一下按钮就是一次请求。失败后本场景不再重试，
   * 进游戏拉到快照自然就恢复了。
   */
  static ensureConfig(): Promise<void> {
    if (audioConfigs.size > 0) return Promise.resolve();
    if (this.configRequest) return this.configRequest;
    if (this.configTried) return Promise.resolve();
    this.configTried = true;
    this.configRequest = GameConfigApi.audio({ silent: true })
      .then((result) => {
        applyAudioRows(result?.list ?? []);
      })
      .catch((error: unknown) => {
        console.warn("[sound] 音效配置拉取失败，本次不播：", error);
      })
      // 收尾用 then 而不是 finally：客户端 tsconfig 的 lib 不到 ES2018（TS2550）
      .then(() => {
        this.configRequest = null;
      });
    return this.configRequest;
  }

  /**
   * 「这一项为什么不响」的唯一可观测点（#1305）
   *
   * `audioConfigOf` 的三种 null（没下发 / 已停用 / 路径为空）以前都是静默 return：
   * 现场只有「没声音」，日志里一个字都没有，于是「配置没到」和「文件没进资源包」
   * （后者由 `clipOf` 的 warn 交代）长得一模一样。加新音效时这一条尤其值钱。
   *
   * 同一个 key 只报一次：战斗里每 80ms 就可能调一次，刷屏比不报更难查。
   */
  private static warnSkipped(key: string): void {
    if (this.warnedKeys.has(key)) return;
    this.warnedKeys.add(key);
    const row = audioConfigs.get(key);
    // 三种原因必须写在同一行：`audit-config-leak` 的「中文文案」判据是**按行**看的，
    // 一旦把文案拆到没有 `console.` 的行上，就会被当成玩家可见文案报红。
    console.warn(`[sound] 跳过 ${key}：${!row ? "服务端没有下发这个 key" : row.enabled ? "filePath 为空" : "该项已停用"}`);
  }

  /**
   * 取（并缓存）一个音频资源
   *
   * `audio/login-bgm.wav` → `resources.load("audio/login-bgm", AudioClip)`：
   * 服务端存带扩展名的路径（管理端要能拼试听地址），Cocos 认不带扩展名的资源路径，
   * 转换只在 `audioResPathOf` 一处做。
   *
   * @returns clip；加载失败返回 null（调用方不播，不打日志 —— 这里已经 warn 过）
   */
  private static clipOf(filePath: string): Promise<AudioClip | null> {
    const path = audioResPathOf(filePath);
    const cached = this.clips.get(path);
    if (cached) return Promise.resolve(cached);
    const pending = this.loading.get(path);
    if (pending) return pending;
    const task = loadResourceAsync<AudioClip>(path, AudioClip)
      .then((clip) => {
        this.clips.set(path, clip);
        return clip;
      })
      .catch((error: unknown) => {
        // 资源包里没有这个文件是最常见的原因（运营填了路径但没随资源包发版）
        console.warn(`[sound] 音频加载失败，本次不播：${path}`, error);
        return null;
      })
      // 收尾用 then 而不是 finally（客户端 tsconfig 的 lib 不到 ES2018，TS2550）
      .then((clip) => {
        this.loading.delete(path);
        return clip;
      });
    this.loading.set(path, task);
    return task;
  }
}
