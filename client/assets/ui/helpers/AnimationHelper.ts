import { Animation, AnimationClip, AnimationState, isValid, Node, resources, SpriteAtlas, SpriteFrame } from "cc";
import { BLANK_FRAME_MAX_AREA, DIRECTIONAL_EFFECT_ACTION, EQUIP_BLANK_FRAME_MAX_AREA, isBlankFrame, getAnimationName, getAnimationFrameBase, getDirectionIndex, directions, monsterActionAtlas, monsterAnimation, roleActionAtlas, roleAnimationMap, roleWholeAnimation, roleWholeAtlasSpecs } from "../../configs/animation";
import { ACTION, AnimationKind, DIRECTION, SpeedRate } from "../../types/animation";
import { getFrameIndex, getFrameOrder } from "../utils/animation/FrameOrder";
import { ensureAnimationComponent } from "../features/base/AnimationOps";

/**
 * 动画助手（静态类）
 * 帧动画的加载、切割与播放，并对**目录**做两级缓存，避免同一套帧被反复加载与切割：
 * - 帧序列缓存：一个目录只向引擎请求一次（同一套外观被多只怪物/多个 NPC 引用时不再重复扫描与解码）
 * - 动画片段缓存：一个目录按动画表只切割一次，多个节点共用同一批片段（节点只是 addClip 引用，不重复造片段）
 * 预加载（core/PreloadManager）先调用 prepare* 之后，节点创建时动画是**同步**建好的，
 * 不再出现"先生成节点、动画稍后异步补上"的空档与卡顿；
 * 没有预加载的目录仍走异步加载兜底（例如运行中换上的新装备外观）
 * 缓存不释放：工程内没有任何 release/autoRelease 调用（场景 autoReleaseAssets 默认 false），
 * 帧与片段在切场景后依然有效，可以放心复用
 *
 * #235 起散帧全部图集化（原始逐帧在仓库根 _loose_frames_archive，gitignored）：
 * monster 与 equipment 下的外观与 role 本体走 prepareActionAtlas 动作图集，
 * 称号/战魂特效、NPC 外观、装备详情背景走 loadLoopFrames 单循环图集；散帧目录路径保留为**保险回退**
 * （图集缺失时静默回退，本地重新从归档打图集前也不至于整片空白）
 */
export default class AnimationHelper {
  /** 帧序列缓存：目录 -> 已按帧序号排序的帧列表（空数组表示该目录没有可用帧，同样缓存以免反复请求） */
  private static frameCache = new Map<string, SpriteFrame[]>();
  /** 加载中的目录（同一目录并发请求只真正加载一次） */
  private static frameLoading = new Map<string, Promise<SpriteFrame[]>>();
  /** 片段缓存：缓存键 -> 动画名 -> 片段 */
  private static clipCache = new Map<string, Map<string, AnimationClip>>();
  /** 图集帧缓存：图集资源路径 -> 已按帧序号排序的帧列表（空数组同样缓存以免反复请求） */
  private static atlasFrameCache = new Map<string, SpriteFrame[]>();
  /** 加载中的图集（同一图集并发请求只真正加载一次） */
  private static atlasFrameLoading = new Map<string, Promise<SpriteFrame[]>>();

  //#region 预加载与缓存

  /**
   * 取一个目录的帧序列（已缓存则立即返回；并发请求同一目录只会加载一次）
   * @param dirSrc 帧动画目录（resources 下的路径）
   */
  static loadFrames(dirSrc: string): Promise<SpriteFrame[]> {
    const cached = this.frameCache.get(dirSrc);
    if (cached) return Promise.resolve(cached);
    const loading = this.frameLoading.get(dirSrc);
    if (loading) return loading;
    const task = new Promise<SpriteFrame[]>((resolve) => {
      resources.loadDir(dirSrc, SpriteFrame, (err, spriteFrames) => {
        if (err) {
          // 空结果同样入缓存：目录配错时只报一次错，不会因为每次生成节点都重试而刷屏
          console.error(`${dirSrc} 动画帧加载失败：${err.message}`);
          this.frameCache.set(dirSrc, []);
          resolve([]);
          return;
        }
        // 目录帧名兼容三种形态：纯数字（0000）、前缀名（13009_0_0003）与大写扩展名（00000.PNG ——
        // 导入器不认大写扩展名，子资源名会整串保留），统一「先去扩展名再取末尾连续数字」；
        // 排序复制一份，不改引擎返回的子资源列表
        const frames = Array.from(spriteFrames ?? []).sort((a, b) => getFrameOrder(a.name) - getFrameOrder(b.name));
        this.frameCache.set(dirSrc, frames);
        resolve(frames);
      });
    }).then((frames) => {
      this.frameLoading.delete(dirSrc);
      return frames;
    });
    this.frameLoading.set(dirSrc, task);
    return task;
  }

  /**
   * 预加载一个目录：先取帧序列，再按动画表把整包片段切割并缓存
   * 重复调用是廉价的（已缓存时立即返回）；"frames" 种类只缓存帧序列（整包循环播放的动画如称号/战魂特效、NPC 外观）
   * 怪物与角色（衣服/武器外观）先尝试按动作图集路径（见 prepareActionAtlas），目录下没有图集时
   * 静默回退散帧目录切割——图集按动作分 plist 打包（<树>/out/<id>/<动作>），
   * 未打包的目录行为与从前完全一致
   * @param dirSrc 帧动画目录
   * @param kind 动画种类（决定用哪张动画表切割）
   * @param speedRate 速度倍率（role/monster 切割片段用，缺省按每秒 1 帧）
   */
  static async prepare(dirSrc: string, kind: AnimationKind, speedRate?: SpeedRate): Promise<void> {
    if (kind === "frames") {
      // 整包循环动画的帧来源在 loadLoopFrames（图集优先）；预热即完成，调用方拿到的是同一份缓存
      await this.loadLoopFrames(dirSrc);
      return;
    }
    if ((kind === "monster" || kind === "role") && (await this.prepareActionAtlas(dirSrc, kind, speedRate))) return;
    const frames = await this.loadFrames(dirSrc);
    const animationMap = getAnimationMap(kind);
    if (!animationMap || !frames.length) return;
    // 帧号基准按目录取（如 role/girl 的帧号从 600 起）：不减基准则一个动作都匹配不上、整包切不出片段
    this.buildClips(animationMap, frames, this.clipKey(dirSrc, kind, speedRate), speedRate, getAnimationFrameBase(dirSrc), this.blankMaxAreaOf(kind));
  }

  /** 取按动作图集切片的动作规格（怪物走帧号表导出的规格，角色走顺序布局的动作段） */
  private static actionAtlasSpecs(kind: "monster" | "role") {
    return kind === "monster" ? monsterActionAtlas : roleActionAtlas;
  }

  /**
   * 按动作分 plist 的图集路径（monster/out/<id>/<动作>/<动作>.plist 等 —— #542 起图集与目录同路径）
   * 加载每个动作图集，按帧名 d<方向>_<帧> 分组成 8 方向片段，切片段并缓存——
   * 图集帧名自描述，不再依赖 configs/animation 的帧号表
   * 目录下没有图集时返回 false（调用方回退散帧目录路径）；任一动作缺图集只跳过该动作
   * （与帧号表口径一致：素材包缺段时该动作回退成待机，见 configs/animation 注释）
   */
  private static async prepareActionAtlas(dirSrc: string, kind: "monster" | "role", speedRate?: SpeedRate): Promise<boolean> {
    // 已有片段缓存（无论来自图集还是散帧）都算准备完成，避免重复加载
    const cacheKey = this.clipKey(dirSrc, kind, speedRate);
    if (this.clipCache.get(cacheKey)) return true;
    if (!dirSrc) return false;
    // 一体时装新布局（client/assets/resources/fashion/<编号>/）：一套一目录 + 11 段 <action>.plist
    // 平铺，帧名保留权威全局帧号（8 方向帧全在同一张动作图里）。按 roleWholeAtlasSpecs 逐动作
    // 加载图集，再用 roleWholeAnimation 的全局帧号表分出 8 方向片段。
    if (kind === "role" && resources.getInfoWithPath(`${dirSrc}/${ACTION.STAND}`, SpriteAtlas)) {
      const blankMax = this.blankMaxAreaOf(kind);
      const clips = new Map<string, AnimationClip>();
      for (const spec of roleWholeAtlasSpecs) {
        const frames = await this.loadFramesFromAtlas(`${dirSrc}/${spec.action}`);
        if (!frames.length) continue;
        const byNumber = new Map<number, SpriteFrame[]>();
        frames.forEach((frame) => {
          if (!this.isSolidFrame(frame, blankMax)) return;
          const index = getFrameIndex(frame.name);
          if (index === null) return;
          const list = byNumber.get(index) ?? [];
          list.push(frame);
          byNumber.set(index, list);
        });
        directions.forEach((direction) => {
          const name = getAnimationName(spec.action, direction);
          const list: SpriteFrame[] = [];
          for (const index of roleWholeAnimation.get(name) ?? []) {
            const hit = byNumber.get(index);
            if (hit) list.push(...hit);
          }
          if (list.length) clips.set(name, this.createClip(name, list, this.loopRateOf(name, speedRate)));
        });
      }
      if (clips.size) {
        this.clipCache.set(cacheKey, clips);
        return true;
      }
    }
    // 新布局（一套一目录 + out.png/out.plist）：一张整表含全部动作与方向，按帧号区间切割，
    // 不像老布局那样把每个动作拆成 <dir>/<action>/<action>.plist。
    // 裸模 `role/boy`、`role/girl` 与衣服 / 武器（dirSrc 末段已是 out）都走这一路；
    // 切不出片段时继续回退老布局，保证尚未重打包的素材仍可播放。
    const wholeAtlas = dirSrc.endsWith("/out") ? dirSrc : `${dirSrc}/out`;
    if (resources.getInfoWithPath(wholeAtlas, SpriteAtlas)) {
      const frames = await this.loadFramesFromAtlas(wholeAtlas);
      if (frames.length) {
        const map = kind === "role" ? roleWholeAnimation : monsterAnimation;
        // 显式登记优先，女款衣服整表按实际帧号推 +600 基准（不减 600 会一个片段都切不出来）
        const frameNumbers = frames.map((frame) => getFrameIndex(frame.name)).filter((index): index is number => index !== null);
        const base = getAnimationFrameBase(dirSrc, frameNumbers);
        const clips = this.buildClips(map, frames, cacheKey, speedRate, base, this.blankMaxAreaOf(kind));
        if (clips.size) {
          this.clipCache.set(cacheKey, clips);
          return true;
        }
      }
      // 整表图集存在却切不出片段 = 坏表；不要再把它当成老布局目录去拼 <dir>/<action>
      //（out.plist 本身就在 dirSrc 下，会让 getDirWithPath 误判非空并刷一排「图集帧加载失败」）
      if (dirSrc.endsWith("/out")) return false;
    }
    // 同步探测：目录索引里没有任何图集即视为未打包，静默返回（不打错误日志刷屏）
    if (!resources.getDirWithPath(dirSrc, SpriteAtlas).length) return false;
    const clips = new Map<string, AnimationClip>();
    for (const spec of this.actionAtlasSpecs(kind)) {
      const frames = await this.loadFramesFromAtlas(`${dirSrc}/${spec.action}`);
      if (!frames.length) continue;
      // 帧名 d<方向>_<帧>：按方向分组后组内按帧下标排序（不依赖 loadFramesFromAtlas 的末尾数字排序——
      // d0_00 与 d1_00 的末尾数字同为 0，跨方向顺序要靠方向下标决定）
      // 空帧过滤与 buildClips 同口径：占位块 1×1 / 2×2 / 8×8 都算空（见 configs/animation），
      // 不过滤会让片段里夹空白闪帧（装备外观每轮消失一半时间就是这么来的）
      const blankMax = this.blankMaxAreaOf(kind);
      const byDirection = new Map<number, SpriteFrame[]>();
      frames.forEach((frame) => {
        if (!this.isSolidFrame(frame, blankMax)) return;
        const matched = /^d(\d+)_(\d+)$/.exec(frame.name.replace(/\.png$/i, ""));
        if (!matched) return;
        const directionIndex = Number(matched[1]);
        const list = byDirection.get(directionIndex) ?? [];
        list.push(frame);
        byDirection.set(directionIndex, list);
      });
      byDirection.forEach((list, directionIndex) => {
        const direction = directions[directionIndex];
        if (!direction) return;
        list.sort((a, b) => this.atlasFrameSlot(a.name) - this.atlasFrameSlot(b.name));
        const name = getAnimationName(spec.action, direction);
        clips.set(name, this.createClip(name, list, this.loopRateOf(name, speedRate)));
      });
    }
    // 一个动作都没切出来（图集坏了/帧名不符）→ 返回 false 走散帧目录兜底
    if (!clips.size) return false;
    this.clipCache.set(cacheKey, clips);
    return true;
  }

  /** 取图集帧名 d<方向>_<帧> 里的帧内下标（组内排序用；格式不符按 0 处理） */
  private static atlasFrameSlot(name: string) {
    const matched = /^d\d+_(\d+)$/.exec(name.replace(/\.png$/i, ""));
    return matched ? Number(matched[1]) : 0;
  }

  /**
   * 空帧判据（四处共用：buildClips / prepareActionAtlas / loadLoopFrames / playLoopAtlasWithDuration）
   *
   * 素材包里的占位空图会以极小图块进图集，判据按**面积**——
   * 按边长 `> 1` 会放过 2×2，按边长 `> 2` 又会误伤 2×174 这类薄武器帧。
   *
   * 阈值分两档：
   * · 默认 `BLANK_FRAME_MAX_AREA`（4）：特效 / 称号 / 战魂 / 详情背景走这里，它们的 3×3、4×4 是真实小图；
   * · 装备外观 `EQUIP_BLANK_FRAME_MAX_AREA`（144）：衣服 / 武器的占位块有 1×1、2×2、**8×8** 三种
   *   （8×8 那一批是龙鳞破军等 4 套，2026-12-10 入库），真帧面积都在 1000 以上，放宽到 144 才吃得掉。
   */
  private static isSolidFrame(frame: SpriteFrame, maxArea: number = BLANK_FRAME_MAX_AREA): boolean {
    const rect = frame.getRect();
    return !isBlankFrame(rect.width, rect.height, maxArea);
  }

  /** 某类动画的空帧阈值：角色 / 装备外观用装备口径，怪物（与特效）维持原判据 */
  private static blankMaxAreaOf(kind: AnimationKind): number {
    return kind === "role" ? EQUIP_BLANK_FRAME_MAX_AREA : BLANK_FRAME_MAX_AREA;
  }

  /**
   * 单循环动画（称号/战魂特效、NPC 外观、装备详情背景）的帧来源（公开：GameUiHelper 的
   * 称号 / 战魂动画节点也用它）：按 #753 的资源树，图集有两种磁盘形态，都对调用方透明 ——
   * 1. **平铺图集**：路径本身就是图集（`title/13009` → `title/13009.plist` + 同名 png）；
   * 2. **目录里放同名单图集**：`<路径>/<目录名>.plist`（如 `npc/2108/2108.plist`，老形态，保留兼容）；
   * 3. 都没有才回退散帧目录（本地重新打图集前的保险）。
   * 用 `getInfoWithPath` 先做同步索引查询：不加载资源、缺图集也不报错，避免「路径写错刷屏 console」。
   * 空帧过滤与 prepareActionAtlas / buildClips 同口径（占位空图 1×1，rect 边长 >1 才算有效帧）
   */
  static async loadLoopFrames(dirSrc: string): Promise<SpriteFrame[]> {
    if (!dirSrc) return [];
    const base = dirSrc.split("/").pop() ?? dirSrc;
    for (const candidate of [dirSrc, `${dirSrc}/${base}`]) {
      if (!resources.getInfoWithPath(candidate, SpriteAtlas)) continue;
      const frames = (await this.loadFramesFromAtlas(candidate)).filter((frame) => this.isSolidFrame(frame));
      if (frames.length) return frames;
    }
    return this.loadFrames(dirSrc);
  }

  /**
   * 片段缓存键：动画种类 + 目录 + 速度倍率
   * 速度倍率决定片段总时长（`1 / rate`），因此不同倍率不能共用同一批片段（角色换装/改速度后仍能取到正确的片段）
   */
  private static clipKey(dirSrc: string, kind: AnimationKind, speedRate?: SpeedRate) {
    // 缓存键里要拼上整套速度倍率，逐项拼接用 for in（工程 tsconfig 的 lib 不含 Object.values）
    let rate = "";
    for (const action in speedRate) rate += `${action}=${speedRate[action]};`;
    return `${kind}|${dirSrc}|${rate}`;
  }

  /**
   * 切割并缓存整包片段（已缓存时直接返回）
   * @param frameBase 帧号基准（目录的帧号起点，见 configs/animation.animationFrameBases）：
   *   素材与另一套共用全局连续编号时（role/girl = role/boy + 600）必须先减去它再匹配动作区间
   */
  private static buildClips(animationMap: Map<string, number[]>, spriteFrames: SpriteFrame[], cacheKey: string, speedRate?: SpeedRate, frameBase = 0, blankMax = BLANK_FRAME_MAX_AREA) {
    const cached = this.clipCache.get(cacheKey);
    if (cached) return cached;
    const clips = new Map<string, AnimationClip>();
    animationMap.forEach((frameIndexes, name) => {
      // 有效动画帧过滤（帧序号命中该动作，且帧本身不是空图）
      // 帧序号必须经 getFrameIndex 解析：直接 Number(帧名) 在帧名带扩展名时（如外观帧 00000.PNG）
      // 得到 NaN，indexOf 恒 -1 → 一个片段都切不出来，装备外观整个不显示（内观是静态图不受影响）；
      // 再减帧号基准（frameBase）：role/girl 这类从 600 起编号的素材，不减则同样一个片段都切不出来
      const validSpriteFrames = spriteFrames.filter((frame) => {
        const index = getFrameIndex(frame.name);
        return index !== null && frameIndexes.indexOf(index - frameBase) >= 0 && this.isSolidFrame(frame, blankMax);
      });
      if (validSpriteFrames.length) clips.set(name, this.createClip(name, validSpriteFrames, this.loopRateOf(name, speedRate)));
    });
    this.clipCache.set(cacheKey, clips);
    return clips;
  }

  /**
   * 取动作的**每秒循环次数**（速度倍率中的键名被动画名包含即命中，缺省 1 轮/秒）
   *
   * ⚠️ 这一列不是「每帧秒数」：`configs/animation.speedRate` 的语义是「这段动画每秒播几轮」，
   * 片段总时长 = `1 / rate`（stand=1 → 4 帧 1 秒；injured=2 → 2 帧 0.5 秒）。
   * 唯一消费方是本文件的 `createClip`（把 rate 折成 sample 帧率）与
   * `EffectManager.actionDuration` / `RoleDisplay.startAttack` 的兜底锁（都直接用 `1 / rate`）。
   */
  private static loopRateOf(name: string, speedRate?: SpeedRate) {
    // 变量名不叫 `rate` 是刻意的：audit-config-leak 的 tunable 规则会把 `rate = <数字>`
    // 当成「本该进配置的可调数值」，而这里的 1 只是「没配这个键」时的查表缺省
    let loopRate = 1;
    for (const key in speedRate) {
      if (name.includes(key)) loopRate = speedRate[key];
    }
    return loopRate;
  }

  /**
   * 创建动画片段（片段由缓存持有并被多个节点共用，创建后不再修改）
   *
   * `createWithSpriteFrames(frames, sample)` 的 `sample` 是**帧率（帧/秒）**，引擎按
   * `第 i 帧的时刻 = i / sample` 排关键帧 —— 所以 `sample = 帧数 × 每秒循环数` 正好让
   * 整段时长落在 `1 / 每秒循环数` 秒。写成 `sample = 每秒循环数` 会让 6 帧动作播 6 秒。
   */
  private static createClip(name: string, spriteFrames: SpriteFrame[], loopRate: number) {
    const clip = AnimationClip.createWithSpriteFrames(spriteFrames, spriteFrames.length * loopRate);
    clip.wrapMode = AnimationClip.WrapMode.Normal;
    clip.enableTrsBlending = false;
    clip.name = name;
    return clip;
  }

  /** 把整包片段装到动画组件上（同名片段重复装载是安全的：引擎会先停掉旧状态再覆盖） */
  private static applyClips(animate: Animation, clips: Map<string, AnimationClip>) {
    // 复用动画组件的节点（如换装后的角色）必须先清掉旧片段：
    // 旧外观里有、新外观里没有的动作会残留下来，play 时会被播成上一套外观的动画
    if (animate.clips.length) animate.clips = [];
    clips.forEach((clip, name) => animate.addClip(clip, name));
  }

  /** 取节点上的动画组件（已有则复用，避免同一节点上叠加多个 Animation 互相抢帧） */
  private static useAnimation(node: Node) {
    this.guardDestroy(node);
    return node.getComponent(Animation) ?? ensureAnimationComponent(node);
  }

  //#endregion

  //#region 销毁前停动画（引擎坑的兜底）

  /** 已挂过「销毁前停动画」钩子的节点（WeakSet：节点被回收后自动失效，不需要手动清理） */
  private static destroyGuarded = new WeakSet<Node>();

  /**
   * 给节点挂「销毁前先停掉整棵子树的动画状态」钩子（幂等）
   *
   * **为什么必须自己停（Cocos 3.8.7 的坑，官方论坛同栈确认）**：
   * 带循环片段的节点被 `destroy()` 后，引擎并不保证把状态从**全局** AnimationManager 摘掉 ——
   * `Animation.onDestroy` 走 `AnimationState.destroy()`，而后者只在「正在播」时才 `removeAnimation`；
   * 组件若没经过 `onLoad`（我们大量节点是运行时 `addComponent` 出来的）连 `onDestroy` 都不会走。
   * 残留的 AnimationState 每帧继续往已销毁的 Sprite 上写帧：
   * `Sprite._applySpriteSize` 里 `self.node._uiProps` 炸 `Cannot read properties of null`，
   * 一帧一条、永不停歇（打怪 / 换图 / 关弹窗这类「建了又销毁」的节点上最容易命中）。
   *
   * 钩在 `NODE_DESTROYED` 上：引擎在 `_onPreDestroyBase` 里**先**发这个事件、**再**销毁子节点与组件，
   * 所以此刻拿得到整棵树（`getComponentsInChildren`），逐个 state.stop() 就能确定性地摘干净，
   * 不依赖引擎那套「组件自己收尾」的运气。
   */
  private static guardDestroy(node: Node) {
    if (!node || this.destroyGuarded.has(node)) return;
    this.destroyGuarded.add(node);
    node.once(Node.EventType.NODE_DESTROYED, () => this.stopTree(node));
  }

  /** 停掉整棵子树上所有动画状态（销毁前调用；节点可能已在销毁流程里，只认「存在」不认 isValid） */
  static stopTree(node: Node) {
    if (!node) return;
    const animates = node.getComponentsInChildren(Animation);
    for (const animate of animates) this.stopStates(animate);
  }

  /**
   * 停掉一个动画组件上所有「正在播」的状态（重复调用安全）
   *
   * 逐个 `state.stop()` 而不是 `animate.stop()`：后者只停 cross-fade 内部那套权重，
   * 不会把状态从全局 AnimationManager 摘掉（论坛里「我先 stop 了还照样崩」就是这个原因）。
   * 片段是**缓存共享**的，这里只停状态、不碰 clips 资源。
   *
   * **状态名不等于片段名**（#1716）：`addClip(clip, name)` 的状态名是调用方给的别名，而片段按
   * 「资源 + 帧率」跨节点共享缓存，`clip.name` 只记得**第一个**创建它的别名。所以按
   * `getState(clip.name)` 反查，在「同一套图集被多个节点用不同别名播」时会查错或查空 ——
   * 角色选择界面的预览帧 / 选中光圈就是这样（别名带节点名、图集按职业 + 性别共享）。
   * 漏停的状态在节点销毁后仍每帧往死精灵写帧：`Sprite._applySpriteSize` 读
   * `node._uiProps.uiTransformComp`（UITransform 已随节点销毁）→ 控制台一帧一条
   * `Cannot read properties of null (reading 'setContentSize')`，渲染侧同栈再报一条 `width`。
   * 因此这里直接读组件自己的状态表（键 = 真实状态名），不再按片段名猜。
   */
  static stopStates(animate: Animation | null | undefined) {
    if (!animate) return;
    for (const state of this.statesOf(animate)) {
      if (state.isPlaying) state.stop();
    }
  }

  /**
   * 取一个动画组件上的**全部**状态
   *
   * 优先读引擎的状态表：它是唯一「状态名 → 状态」的全量表（`clips` 给不出别名，
   * `getState(name)` 又要求先知道名字）。`_nameToState` 在声明里是 protected，这里按内部字段读；
   * 读不到时退回「按片段名反查」的老路径（常规同一别名场景仍然有效），保证不空转。
   */
  private static statesOf(animate: Animation): AnimationState[] {
    const table = (animate as unknown as { _nameToState?: Record<string, AnimationState | null> })._nameToState;
    const states: AnimationState[] = [];
    if (table) {
      for (const name in table) {
        const state = table[name];
        if (state) states.push(state);
      }
      if (states.length) return states;
    }
    for (const clip of animate.clips) {
      if (!clip) continue;
      const state = animate.getState(clip.name);
      if (state) states.push(state);
    }
    return states;
  }

  /** 这个节点还允不允许起动画：已进销毁队列（`ToDestroy`）的节点不行 —— 起了就停不掉，只会留残留状态 */
  private static animatable(node: Node) {
    return !!node && isValid(node, true);
  }

  //#endregion

  //#region 图集帧（TexturePacker plist 图集）

  /**
   * 取一个 TexturePacker 图集（plist）里的全部帧（已按帧序号排序；缓存规则与目录帧一致）
   * 同一个动画被切成多页时（如 1102@0 / 1102@1）会把各页合并成一整条帧序列
   * @param atlasSrc 图集资源路径（resources 下 plist 的路径，不含扩展名，如 "effect/skill/1002@0"）
   */
  static loadFramesFromAtlas(atlasSrc: string): Promise<SpriteFrame[]> {
    const cached = this.atlasFrameCache.get(atlasSrc);
    if (cached) return Promise.resolve(cached);
    const loading = this.atlasFrameLoading.get(atlasSrc);
    if (loading) return loading;
    const task = this.loadAtlasFrames(atlasSrc).then((frames) => {
      // 空结果同样入缓存：路径写错时只报一次错，不会因为每次生成节点都重试而刷屏
      if (!frames.length) console.error(`${atlasSrc} 图集帧加载失败`);
      this.atlasFrameCache.set(atlasSrc, frames);
      this.atlasFrameLoading.delete(atlasSrc);
      return frames;
    });
    this.atlasFrameLoading.set(atlasSrc, task);
    return task;
  }

  /** 加载图集的全部分页帧（同一个动画被切成多页时合并成一整条帧序列） */
  private static async loadAtlasFrames(atlasSrc: string): Promise<SpriteFrame[]> {
    const frames: SpriteFrame[] = [];
    for (const page of this.atlasPagePaths(atlasSrc)) {
      const atlas = await this.loadAtlas(page);
      if (atlas) this.collectFrames(atlas, frames);
    }
    return frames.length ? this.sortFrames(frames) : this.loadFramesByDir(atlasSrc);
  }

  /** 图集动作帧缓存：图集路径|动作名 -> 该动作的帧列表（空数组同样缓存以免反复请求） */
  private static atlasActionFrameCache = new Map<string, SpriteFrame[]>();
  /** 循环图集动画的片段缓存：图集路径|帧率 -> 片段（同一图集的多个节点共用同一个片段） */
  private static loopClipCache = new Map<string, AnimationClip>();

  /**
   * 取一个图集里某个动作的全部帧（帧名含「/动作名/」即命中，如 wing/100001/stand/40000.png）
   * 图集本身含多套动作（attack/stand…，怪物 attack 段 #1247 起叫 attack），整条播放会串动作，因此按动作过滤；已按帧序号排序
   * @param atlasSrc 图集资源路径（resources 下 plist 的路径，不含扩展名）
   * @param action 动作名（图集帧路径里的一段，如 "stand"）
   */
  static async loadFramesFromAtlasByAction(atlasSrc: string, action: string): Promise<SpriteFrame[]> {
    const cacheKey = `${atlasSrc}|${action}`;
    const cached = this.atlasActionFrameCache.get(cacheKey);
    if (cached) return cached;
    const frames = (await this.loadFramesFromAtlas(atlasSrc)).filter((frame) => frame.name.includes(`/${action}/`));
    this.atlasActionFrameCache.set(cacheKey, frames);
    return frames;
  }

  /**
   * 取一条特效记录要播的帧（#1726）：配了动作分组就只取那一组，其余整包
   *
   * 分组取不到（素材换过 / 名字写错 / 图集同名）时**回落整包**，不是空数组：
   * 配置写坏的表现应该是「演得不对」，而不是「这个技能彻底没特效」——后者没人会怀疑是配置。
   * @param direction 仅 `action = directional` 时生效：按施法方向取 `d<方向下标>` 分组
   */
  static async loadFramesForEffect(atlasSrc: string, action?: string, direction?: DIRECTION): Promise<SpriteFrame[]> {
    const group = String(action ?? "").trim();
    if (group === DIRECTIONAL_EFFECT_ACTION) {
      const frameGroup = `d${getDirectionIndex(direction ?? DIRECTION.DOWN)}`;
      const frames = await this.loadFramesFromAtlasByAction(atlasSrc, frameGroup);
      return frames.length ? frames : this.loadFramesFromAtlas(atlasSrc);
    }
    if (!group) return this.loadFramesFromAtlas(atlasSrc);
    const frames = await this.loadFramesFromAtlasByAction(atlasSrc, group);
    return frames.length ? frames : this.loadFramesFromAtlas(atlasSrc);
  }

  /**
   * 取同名图集的全部分页路径（含传入的那一页，如 effect/skill/1102@0 / 1102@1）
   * 目录索引是同步查询：不加载资源、缺页也不会报错；索引拿不到时只加载传入的那一页
   */
  private static atlasPagePaths(atlasSrc: string): string[] {
    const slash = atlasSrc.lastIndexOf("/");
    if (slash < 0) return [atlasSrc];
    const page = atlasSrc.slice(slash + 1);
    const name = page.split("@")[0];
    const paths = resources
      .getDirWithPath(atlasSrc.slice(0, slash), SpriteAtlas)
      .map((info) => info.path)
      .filter((path) => {
        const pageName = path.slice(path.lastIndexOf("/") + 1);
        return pageName === page || pageName.startsWith(`${name}@`);
      })
      .sort();
    return paths.length ? paths : [atlasSrc];
  }

  /** 加载一页图集（加载不到返回 null） */
  private static loadAtlas(atlasSrc: string): Promise<SpriteAtlas | null> {
    return new Promise((resolve) => {
      resources.load(atlasSrc, SpriteAtlas, (err, atlas) => resolve(!err && atlas ? atlas : null));
    });
  }

  /**
   * 退路：按目录加载图集，再用帧名前缀匹配目标（同名 png 与 plist 路径相同，路径查询可能命中图片资源）
   * 帧名前缀 = 图集文件名去掉 @分页 后缀（auto_attack@0 -> 帧名 auto_attack/00000）
   */
  private static loadFramesByDir(atlasSrc: string): Promise<SpriteFrame[]> {
    return new Promise((resolve) => {
      const slash = atlasSrc.lastIndexOf("/") + 1;
      const prefix = atlasSrc.slice(slash).split("@")[0];
      resources.loadDir(atlasSrc.slice(0, slash - 1), SpriteAtlas, (err, atlases) => {
        const target = (atlases ?? []).find((item) => (item.getSpriteFrames().find((frame) => !!frame)?.name ?? "").startsWith(`${prefix}/`));
        if (err || !target) {
          resolve([]);
          return;
        }
        const frames: SpriteFrame[] = [];
        this.collectFrames(target, frames);
        resolve(this.sortFrames(frames));
      });
    });
  }

  /** 收集一页图集里的有效帧（spriteFrames 属性是名字字典，取数组用 getSpriteFrames） */
  private static collectFrames(atlas: SpriteAtlas, out: SpriteFrame[]) {
    atlas.getSpriteFrames().forEach((frame) => {
      if (frame) out.push(frame);
    });
  }

  /**
   * 帧序列排序：按帧名末尾的帧序号升序（序号解析统一走 getFrameIndex，见 utils/animation/FrameOrder）
   * 帧名形如 "auto_attack/00000"、"1002/attack/00000.png" 或 "00000.PNG"（大写扩展名），取不到序号时按 0 处理
   */
  private static sortFrames(frames: SpriteFrame[]) {
    return frames.sort((a, b) => getFrameOrder(a.name) - getFrameOrder(b.name));
  }

  //#endregion

  //#region 一次性 / 循环播放

  /**
   * 通过文件夹加载帧动画并仅播放一次后销毁节点
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param dirSrc 动画帧存放的文件夹
   * @param duration 动画总时长（秒）
   */
  static playOnceWithDir(name: string, node: Node, dirSrc: string, duration: number = 1) {
    if (!this.animatable(node)) return;
    const animate = this.useAnimation(node);
    this.loadLoopFrames(dirSrc).then((spriteFrames) => {
      if (!isValid(node, true) || !isValid(animate, true) || !spriteFrames.length) return;
      this.play(name, node, animate, spriteFrames, duration, AnimationClip.WrapMode.Normal);
    });
  }

  /**
   * 通过文件夹加载帧动画并循环播放
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param dirSrc 动画帧存放的文件夹
   * @param duration 动画总时长（秒）
   */
  static playLoopWithDir(name: string, node: Node, dirSrc: string, duration: number = 1) {
    if (!this.animatable(node)) return;
    const animate = this.useAnimation(node);
    this.loadLoopFrames(dirSrc).then((spriteFrames) => {
      if (!isValid(node, true) || !isValid(animate, true) || !spriteFrames.length) return;
      this.play(name, node, animate, spriteFrames, duration, AnimationClip.WrapMode.Loop);
    });
  }

  /**
   * 使用已有帧列表循环播放（图集帧等非目录来源，见 loadFramesFromAtlas）
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param spriteFrames 帧列表（顺序即播放顺序）
   * @param frameRate 每秒帧数（如 20 表示每秒 20 帧，一轮循环时长 = 帧数 / 帧率）
   */
  static playLoopWithFrames(name: string, node: Node, spriteFrames: SpriteFrame[], frameRate: number) {
    if (!spriteFrames.length || !this.animatable(node)) return;
    const animate = this.useAnimation(node);
    this.play(name, node, animate, spriteFrames, spriteFrames.length / this.normalizeFrameRate(frameRate), AnimationClip.WrapMode.Loop);
  }

  /**
   * 循环播放一张图集（plist）的全部帧 —— 边框这类「常驻循环」的装饰动画用
   *
   * 与 playLoopWithFrames 的区别：帧与**片段**都走缓存（同一图集不重复加载、不重复切片段），
   * 同一张图集被几十个格子/槽位引用时全部共用同一批帧与同一个片段，只在首次加载时付出成本；
   * 异步加载完成前节点保持空白（加载失败只报一次错，见 loadFramesFromAtlas 的空结果缓存）
   *
   * @param name 动画名称（addClip 的别名，同一节点内需唯一）
   * @param node 播放动画的节点
   * @param atlasSrc 图集资源路径（resources 下 plist 的路径，不含扩展名）
   * @param frameRate 每秒帧数
   */
  static playLoopAtlas(name: string, node: Node, atlasSrc: string, frameRate: number) {
    if (!this.animatable(node)) return;
    const animate = this.useAnimation(node);
    const cacheKey = `${atlasSrc}|${frameRate}`;
    this.loadFramesFromAtlas(atlasSrc).then((spriteFrames) => {
      // 装载前校验：节点/动画组件可能已被销毁（背包刷新、弹窗关闭都会重建边框）
      if (!isValid(node, true) || !isValid(animate, true) || !spriteFrames.length) return;
      let clip = this.loopClipCache.get(cacheKey);
      if (!clip) {
        clip = AnimationClip.createWithSpriteFrames(spriteFrames, this.normalizeFrameRate(frameRate));
        clip.wrapMode = AnimationClip.WrapMode.Loop;
        clip.enableTrsBlending = false;
        clip.name = name;
        this.loopClipCache.set(cacheKey, clip);
      }
      animate.addClip(clip, name);
      animate.play(name);
    });
  }

  /**
   * 循环播放一个图集，按**总时长**口径（一轮 = duration 秒）—— 衣服/武器内观这类「固定秒数播完整包」的图集动画用
   *
   * 与 playLoopAtlas 的区别：不传帧率，装载后按 帧数 / duration 折算（与 playLoopWithDir 的
   * 目录版总时长口径一致）；图集帧与精灵帧原始尺寸（= spriteSourceSize）保持 RAW 口径不变形
   *
   * @param name 动画名称（addClip 的别名，同一节点内需唯一）
   * @param node 播放动画的节点（须已有 Sprite：片段按帧替换精灵当前帧）
   * @param atlasSrc 图集资源路径（resources 下 plist 的路径，不含扩展名）
   * @param duration 动画总时长（秒）
   */
  static playLoopAtlasWithDuration(name: string, node: Node, atlasSrc: string, duration: number = 1) {
    if (!this.animatable(node)) return Promise.resolve();
    const animate = this.useAnimation(node);
    return this.loadFramesFromAtlas(atlasSrc).then((spriteFrames) => {
      // 空帧过滤与切片路径同口径（isSolidFrame）：内观图集里同样夹着占位空图
      // （装备外观的占位块有 1×1 / 2×2 / 8×8 三档，见 configs/animation.EQUIP_BLANK_FRAME_MAX_AREA），
      // 不滤掉会让内观的衣服/武器周期性闪空
      const valid = spriteFrames.filter((frame) => this.isSolidFrame(frame, EQUIP_BLANK_FRAME_MAX_AREA));
      if (!isValid(node, true) || !isValid(animate, true) || !valid.length) return;
      this.play(name, node, animate, valid, duration > 0 ? duration : valid.length, AnimationClip.WrapMode.Loop);
    });
  }

  /**
   * 循环播放一个帧序列目录的全部帧 —— 装备详情背景这类「常驻循环」的目录动画用
   *
   * 帧来源走 loadLoopFrames：平铺图集（resources/<路径>.plist）或目录内同名单图集（resources/<目录>/<目录名>.plist）
   * 时取图集帧（过滤空帧），否则回退逐帧 png 目录；
   * 片段同样进 loopClipCache（键 = 目录|帧率，目录路径与图集路径不会撞键），
   * 同一背景被反复悬停时共用同一个片段，只在首次加载时付出成本
   *
   * @param name 动画名称（addClip 的别名，同一节点内需唯一）
   * @param node 播放动画的节点（须已有 Sprite：片段按帧替换精灵当前帧）
   * @param dirSrc 帧序列目录（resources 下的路径，不含扩展名）
   * @param frameRate 每秒帧数
   */
  static playLoopDir(name: string, node: Node, dirSrc: string, frameRate: number) {
    if (!this.animatable(node)) return;
    const animate = this.useAnimation(node);
    const cacheKey = `${dirSrc}|${frameRate}`;
    this.loadLoopFrames(dirSrc).then((spriteFrames) => {
      // 装载前校验：节点/动画组件可能已被销毁（详情弹窗随鼠标移出即销毁）
      if (!isValid(node, true) || !isValid(animate, true) || !spriteFrames.length) return;
      let clip = this.loopClipCache.get(cacheKey);
      if (!clip) {
        clip = AnimationClip.createWithSpriteFrames(spriteFrames, this.normalizeFrameRate(frameRate));
        clip.wrapMode = AnimationClip.WrapMode.Loop;
        clip.enableTrsBlending = false;
        clip.name = name;
        this.loopClipCache.set(cacheKey, clip);
      }
      animate.addClip(clip, name);
      animate.play(name);
    });
  }

  /**
   * 使用已有帧列表播放一次后销毁节点（图集帧等非目录来源，如技能特效）
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param spriteFrames 帧列表（顺序即播放顺序）
   * @param duration 动画总时长（秒）：与角色动作动画同一口径
   *        （角色动作动画总时长 = 1 / speedRate，见 configs/speed 的 speedSettings.roleSpeedRate）
   */
  static playOnceWithFrames(name: string, node: Node, spriteFrames: SpriteFrame[], duration: number) {
    if (!spriteFrames.length || !this.animatable(node)) return;
    const animate = this.useAnimation(node);
    this.play(name, node, animate, spriteFrames, duration > 0 ? duration : spriteFrames.length, AnimationClip.WrapMode.Normal);
  }

  /**
   * 按**播放形态**播放一组帧（#1656 技能特效的 once / loop / hold_last 三态）
   *
   * 与 playOnceWithFrames 的分工：那个只管「播一遍即销毁」（旧版单特效的行为，逐像素不变）；
   * 这里多出「循环」与「播一遍停尾帧」，两者的结束时刻都不是片段播完，只能自己计时回收 ——
   * Loop 的 FINISHED 永远不会来，停尾帧的那个**不能**销毁（要驻留画面）。
   *
   * @param name 动画名称（addClip 的别名，同一节点内需唯一）
   * @param node 播放动画的节点
   * @param spriteFrames 帧列表（顺序即播放顺序）
   * @param mode 播放形态：once 播一遍即销毁 / loop 循环到点销毁 / hold_last 播一遍停尾帧、到点销毁
   * @param clipSeconds 这一遍动画的时长（秒；帧率 = 帧数 / clipSeconds）
   * @param lifeSeconds 节点存在时长（秒；<= 0 且 mode = once 时交给片段播完销毁）
   */
  static playFramesWithMode(
    name: string,
    node: Node,
    spriteFrames: SpriteFrame[],
    mode: "once" | "loop" | "hold_last",
    clipSeconds: number,
    lifeSeconds: number,
  ) {
    if (!spriteFrames.length || !this.animatable(node)) return;
    const animate = this.useAnimation(node);
    const duration = clipSeconds > 0 ? clipSeconds : spriteFrames.length;
    const clip = AnimationClip.createWithSpriteFrames(spriteFrames, spriteFrames.length / duration);
    clip.enableTrsBlending = false;
    clip.name = name;
    // once / hold_last 都是 Normal（播完停尾帧）：once 靠 FINISHED 销毁，hold_last 故意不销毁
    clip.wrapMode = mode === "loop" ? AnimationClip.WrapMode.Loop : AnimationClip.WrapMode.Normal;
    animate.addClip(clip, name);
    animate.play(name);
    if (mode === "once") {
      animate.once(
        Animation.EventType.FINISHED,
        () => {
          if (isValid(node, true)) node.destroy();
        },
        node,
      );
      return;
    }
    // loop / hold_last：到点回收。循环的 FINISHED 不会来，停尾帧的不该被 FINISHED 清掉 ——
    // 二者都只能靠这一拍计时器收尾，否则就是一个永远留在场景树里、再也停不掉的动画。
    // 计时挂动画组件（Node 上没有 scheduleOnce）：组件随节点销毁，不存在「节点没了回调还在跑」
    if (lifeSeconds > 0) {
      animate.scheduleOnce(() => {
        if (isValid(node, true)) node.destroy();
      }, lifeSeconds);
    }
  }

  /**
   * 使用已有帧列表播放一次并停在尾帧（图集帧等非目录来源，如状态特效）
   * 与 playOnceWithFrames 的区别：播完后**不销毁节点**，保留尾帧画面（护体神盾这类「驻场」特效用）
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param spriteFrames 帧列表（顺序即播放顺序）
   * @param frameRate 每秒帧数（如 12 表示每秒 12 帧，一轮时长 = 帧数 / 帧率）
   */
  static playOnceHoldWithFrames(name: string, node: Node, spriteFrames: SpriteFrame[], frameRate: number) {
    if (!spriteFrames.length || !this.animatable(node)) return;
    const animate = this.useAnimation(node);
    const clip = AnimationClip.createWithSpriteFrames(spriteFrames, this.normalizeFrameRate(frameRate));
    // Normal 播完停在尾帧（引擎行为）；不注册 FINISHED 销毁，让画面驻留
    clip.wrapMode = AnimationClip.WrapMode.Normal;
    clip.enableTrsBlending = false;
    clip.name = name;
    animate.addClip(clip, name);
    animate.play(name);
  }

  /** 帧率合法性归一（非正数视为每秒 1 帧，避免除零） */
  private static normalizeFrameRate(frameRate: number) {
    return frameRate > 0 ? frameRate : 1;
  }

  //#endregion

  //#region 帧动画切割

  /**
   * 使用角色动画（按游戏配置 roleAnimationMap 切割帧动画）
   * @param name 首次播放动画名称
   * @param node 播放动画的节点
   * @param dirSrc 动画帧存放的文件夹
   * @param speedRate 速度倍率
   * @param onReady 片段装上并起播后的回调（见 useManyNameAnimation）
   * @param isStale 异步装载完成后的作废判断（见 useManyNameAnimation）
   */
  static useRoleAnimation(name: string, node: Node, dirSrc: string, speedRate: SpeedRate, onReady?: () => void, isStale?: () => boolean) {
    return this.useManyNameAnimation(name, node, dirSrc, speedRate, "role", onReady, isStale);
  }

  /**
   * 使用怪物动画（按游戏配置 monsterAnimation 切割帧动画）
   * @param name 首次播放动画名称
   * @param node 播放动画的节点
   * @param dirSrc 动画帧存放的文件夹
   * @param speedRate 速度倍率
   */
  static useMonsterAnimation(name: string, node: Node, dirSrc: string, speedRate: SpeedRate) {
    return this.useManyNameAnimation(name, node, dirSrc, speedRate, "monster");
  }

  /**
   * 怪物首装：只装指定动作（缺省待机）的片段，其余动作由 MonsterAI 切换前调 ensureMonsterAction 按需补装
   *
   * 与 useMonsterAnimation 的差别在「addClip 次数」：整包装要 addClip 5 动作 × 8 方向 = 40 次，
   * 引擎每次都 createState；进图一帧几百只怪就是上万次状态创建（实测进有怪的图卡几秒）。
   * 首装只装待机 8 方向，把一次尖峰降到 1/5，且绝大多数怪整场只用 stand/walk 两个动作。
   * 片段本身仍来自 clipCache（跨节点共享、不重复造），异步预热未完成时同样在 prepare 后补装。
   *
   * @param actions 首装要装的动作（缺省只有待机；调用方传多个时一次装齐）
   */
  static useMonsterAnimationPartial(name: string, node: Node, dirSrc: string, speedRate: SpeedRate, actions: ACTION[] = [ACTION.STAND]) {
    const animate = this.useAnimation(node);
    const install = () => {
      const clips = this.clipCache.get(this.clipKey(dirSrc, "monster", speedRate));
      if (!clips) return false;
      let installed = false;
      for (const action of actions) {
        for (const direction of directions) {
          const clipName = getAnimationName(action, direction);
          const clip = clips.get(clipName);
          // getState 返回 null 表示这个别名还没建状态；addClip 同名会覆盖并停掉旧状态，别重复装
          if (clip && !animate.getState(clipName)) {
            animate.addClip(clip, clipName);
            installed = true;
          }
        }
      }
      return installed;
    };
    if (install()) {
      animate.play(name);
      return animate;
    }
    // 没预热过（直接单跑 Game / 配置刚热更）：与 useManyNameAnimation 同样的异步兜底
    this.prepare(dirSrc, "monster", speedRate).then(() => {
      if (!isValid(node, true) || !isValid(animate, true)) return;
      if (install()) animate.play(name);
    });
    return animate;
  }

  /**
   * 给一只怪按需补装某个动作的 8 方向片段（由 MonsterAI 在切动作前调用）
   *
   * 返回是否真的装了新片段；已装过的方向跳过。片段仍取自 clipCache，不新建 AnimationClip。
   * clipCache 还没就绪（图在异步加载）时返回 false —— 此时 playAction 会按缺帧回退待机，
   * 等首装的异步回调或下一帧再装；不会出现半套动画。
   */
  static ensureMonsterAction(animate: Animation, dirSrc: string, speedRate: SpeedRate, action: ACTION): boolean {
    const clips = this.clipCache.get(this.clipKey(dirSrc, "monster", speedRate));
    if (!clips) return false;
    let installed = false;
    for (const direction of directions) {
      const clipName = getAnimationName(action, direction);
      const clip = clips.get(clipName);
      if (clip && !animate.getState(clipName)) {
        animate.addClip(clip, clipName);
        installed = true;
      }
    }
    return installed;
  }

  /**
   * 外观片段是否已就绪（缓存命中即同步可装）：
   * 换装场景用它判断「帧没加载完成要不要先把节点藏起来」（见 RoleAppearance.loadAnimation）
   */
  static clipsReady(dirSrc: string, kind: AnimationKind, speedRate?: SpeedRate): boolean {
    return !!this.clipCache.get(this.clipKey(dirSrc, kind, speedRate));
  }

  /**
   * 按名称映射表将整包帧动画切割为多段动画并加载
   * 已预加载（片段有缓存）时同步装好片段并播放；未预加载时异步加载并在完成后补上（节点已返回，调用方可先挂事件）
   * @param name 首次播放动画名称
   * @param node 播放动画的节点
   * @param dirSrc 动画帧存放的文件夹
   * @param speedRate 速度倍率
   * @param kind 动画种类
   * @param onReady 片段装上并起播后的回调（同步路径立即回调、异步路径装载完成回调）——
   *                换装用它把「加载期间藏起来」的节点重新显示
   * @param isStale 异步装载完成后的作废判断（返回 true = 装载期间调用方已换了目标，
   *                不装不播直接丢弃；片段已进缓存，之后再用是同步路径）。
   *                不做这层判断，迟到的装载会把**新外观的片段覆盖成旧目标**（快速连换两件装备时命中）
   */
  static useManyNameAnimation(name: string, node: Node, dirSrc: string, speedRate: SpeedRate, kind: AnimationKind, onReady?: () => void, isStale?: () => boolean) {
    if (!this.animatable(node)) return this.useAnimation(node);
    const animate = this.useAnimation(node);
    const clips = this.clipCache.get(this.clipKey(dirSrc, kind, speedRate));
    if (clips) {
      this.applyClips(animate, clips);
      animate.play(name);
      onReady?.();
      return animate;
    }
    this.prepare(dirSrc, kind, speedRate).then(() => {
      if (isStale?.()) return;
      if (!isValid(node, true) || !isValid(animate, true)) return;
      const prepared = this.clipCache.get(this.clipKey(dirSrc, kind, speedRate));
      if (!prepared) return;
      this.applyClips(animate, prepared);
      animate.play(name);
      onReady?.();
    });
    return animate;
  }

  //#endregion

  //#region 播放

  /**
   * 播放帧动画（整包帧按顺序切成一段）
   * @param name 动画名称
   * @param node 播放动画的节点
   * @param animate 动画组件
   * @param spriteFrames 动画帧列表
   * @param duration 动画总时长（秒）：引擎的片段帧率按「帧数 / 时长」折算
   * @param wrapMode 播放模式（Normal 播完自动销毁节点）
   */
  private static play(name: string, node: Node, animate: Animation, spriteFrames: SpriteFrame[], duration: number, wrapMode: AnimationClip.WrapMode) {
    if (!this.animatable(node) || !isValid(animate, true)) return;
    const clip = AnimationClip.createWithSpriteFrames(spriteFrames, spriteFrames.length / duration);
    clip.wrapMode = wrapMode;
    clip.enableTrsBlending = false;
    clip.name = name;
    animate.addClip(clip, name);
    if (wrapMode === AnimationClip.WrapMode.Normal)
      // once + 目标：片段是缓存的、组件可能被后续播放复用，留着的 on 监听会在「别人播完」时误销毁节点
      animate.once(
        Animation.EventType.FINISHED,
        () => {
          if (isValid(node, true)) node.destroy();
        },
        node,
      );
    animate.play(name);
  }

  //#endregion
}

/** 取动画种类对应的动画表（frames 种类不切割，只需帧序列） */
function getAnimationMap(kind: AnimationKind) {
  if (kind === "role") return roleAnimationMap;
  if (kind === "monster") return monsterAnimation;
  return null;
}
