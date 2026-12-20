import { plainPoint3, engineVec3 } from "../utils/map/MapPointMath";
import { Animation, instantiate, isValid, Node, Prefab, Rect, UITransform, Vec2, Vec3 } from "cc";
import { monsterResourceOf, monsterStatsOrDefault } from "../../configs/game-config";
import { findSkillConfig, skills } from "../../configs/skill";
import { statuses } from "../../configs/game-config";
import { statusEffect } from "../../configs/game-config";
import { Monster } from "../../types/monster";
import { SkillId, type SkillEffectConfig } from "../../types/skill";
import { ACTION, DIRECTION } from "../../types/animation";
import { getDirectionIndex } from "../../configs/animation";
import { skillDamageBand } from "../utils/battle/BattleMath";
import { cursorConfig } from "../../configs/cursor";
import LayerManager from "./LayerManager";
import ActorYSort from "./ActorYSort";
import CursorManager from "./CursorManager";
import MonsterAI from "./MonsterAI";
import EffectManager from "./EffectManager";
import SoundManager from "./SoundManager";
import AnimationHelper from "../helpers/AnimationHelper";
import GameUiHelper from "../helpers/GameUiHelper";
import StorageManager from "./StorageManager";
import StatusManager from "./StatusManager";
import GuideStore from "./GuideStore";
import { GUIDE_EVENT } from "../../types/guide";
import { addMonsterCollider } from "../utils/physics/MonsterCollider";
import { getWorldColliderRect } from "../utils/physics/MoveBlocking";
import MonsterHeadView from "../components/hud/MonsterHeadView";
import MonsterBodyView from "../components/map/MonsterBodyView";
import { getHitWindowId } from "../utils/input/Pointer";
import CombatChannel, { CombatKillReward, CombatSettleHit, EntityEnterFrame, EntityLeaveFrame, MonsterAiFrame, MonsterCastEntry, MonsterHitEntry, MonsterKillEntry, PlayerHitEntry, WorldSnapshot } from "../utils/net/CombatChannel";
import RealtimeClient from "../utils/net/RealtimeClient";
import { loadingConfig } from "../../configs/loading";

/**
 * 待落场的一只怪（world 首帧全量快照里「场还没有」的那些）
 *
 * 只存服务快照给的事实：实例 id、怪物 key、落点与当前血量。真正的 Monster 数据与节点
 * 在轮到它的时候才由 spawn 创建 —— 一帧里几百次 addClip + 建节点是进图卡顿的主因，
 * 而且第一拍 AOI 就会把视野外的大部分 leave 掉（这些节点本来会被建出来立刻销毁）。
 */
interface PendingMonsterSpawn {
  monsterId: string;
  position: Vec3;
  instanceId: string;
  hp?: number;
  /** 入队顺序：距离相同时先来先建，避免每帧排序抖动导致同一批怪反复换序 */
  seq: number;
}

/**
 * 怪物管理器（静态类）
 * 统一管理怪物数据与怪物节点的映射：
 * 生成（数据+节点+图层挂载）→ 点击/最近目标查询 → 受击结算（扣血/刷血条/死亡移除）→ 换图清空
 * 怪物的**生成只有一个来源**：服务端（进图 worldJoin → 服务端按 `map_spawn_areas` 播种，
 * 死亡后由服务端 tick 到点重生并以 world 帧广播，客户端按快照补场）。#581 删掉了
 * 「通道不可用时本地按区域一次性生成」那条回滚 —— 它让「断线 = 自己造怪」成为可能，
 * 而造出来的怪没有服务端实例 id，打死了也结算不了（见 applyWorldState 的离线兜底）
 * 怪物的行为（目标选择 / 游走 / 追击 / 普攻 / 技能）**全在服务端**（#670），客户端只有演出：
 * MonsterAI 把节点朝服务端坐标同速趋近并播走路/待机，出手动作由 monster-ai 帧的事件驱动。
 * 本类只管数据、生命周期与「把服务端说的事演出来」。
 * 所有怪物节点一律挂载到 LayerManager 怪物层（Layer.MONSTER）
 *
 * 伤害结算（#34）：玩家打怪的伤害由服务端算（见 utils/net/CombatChannel），本类的
 * applyServerSettle 是结果的落点 —— 扣多少血、死没死都以服务端说的为准，本地只做表现
 * 与合法带对账。#581 起连「技能本地下手」也没有了（怪物只在服务端生成，断线时场上无怪可打）。
 *
 * 世界权威（#35）：进图由 GameMap 直接发 worldJoin，本类 applyWorldState 按服务端
 * 快照做差量合并（实例 id 服务端发牌）；#670 起快照里的坐标已经是怪物 AI 的**实时位置**
 * （服务端在发帧前覆盖出生点），晚进图的人与里面的人看到的是同一处。断线重连后
 * CombatChannel 会自动重发进图登记。
 */
export default class MonsterManager {
  /**
   * 通用怪物音效的最小间隔（毫秒）：一片怪同时普攻 / 同时死（AoE、挂机清场）时
   * 每只都播一声就是噪音，靠 `SoundManager.play(key, minGapMs)` 按 key 节流。
   * 与 SoundManager 的 CLICK_MIN_GAP_MS / item_drop 拾取 80ms 同一档 —— 工程护栏，
   * 不是运营数值（真要调吵不吵，去管理端改音量）。
   */
  private static readonly MONSTER_SOUND_MIN_GAP_MS = 80;

  /**
   * 怪物头顶 UI prefab（#2271）：Game 场景静态注入，不在运行时 resources.load。
   * 头顶血条 / 血量文字 / 名字两态的几何、颜色、字号全烘在 prefab；这里只实例化 + 填数据。
   */
  private static monsterHeadPrefab: Prefab | null = null;

  /** 怪物本体 prefab（#2339）：根节点 = 可选中节点，动画 / 头顶信息都在根内 */
  private static monsterPrefab: Prefab | null = null;

  /** Game.start 注入头顶 prefab（缺注入时 spawn 直接抛错，不退回代码拼 UI） */
  static setMonsterHeadPrefab(prefab: Prefab | null): void {
    this.monsterHeadPrefab = prefab;
  }

  /** Game.start 注入怪物本体 prefab */
  static setMonsterPrefab(prefab: Prefab | null): void {
    this.monsterPrefab = prefab;
  }

  /** 已生成怪物：怪物节点 -> 怪物运行时数据 */
  private static monsterMap = new Map<Node, Monster>();

  /** 实例 id -> 怪物节点（服务端结算按 targetId 找落点；换图清场时一起清） */
  private static instanceIndex = new Map<string, Node>();

  /** 待落场队列（实例 id -> 待建怪）；world 首帧与 enter 帧只入队，由 flushPendingSpawns 分帧建节点 */
  private static pendingSpawns = new Map<string, PendingMonsterSpawn>();
  /** 入队序号（距离相同时保持稳定顺序） */
  private static pendingSeq = 0;

  /** 按实例 id 取怪物节点（#693 互见动作的朝向与特效落点用；不在场返回 null） */
  static nodeOf(instanceId: string): Node | null {
    return this.instanceIndex.get(instanceId) ?? null;
  }

  /** 实例 id 发牌器（会话内单调递增；世界权威 #35 后只服务回滚路径，正常发牌归服务端） */
  private static instanceSeq = 0;

  /** 本会话是否收到过 world 帧（只用于那一条「进入服务端权威模式」的一次性日志；换图清场时重置） */
  private static worldSeen = false;

  /** 玩家被服务端 AI 普攻命中的出口（#323；组合根接线：飘字 / 受击动作 / 血量入账（#1176 删红闪）） */
  static onPlayerServerHit: ((hit: MonsterHitEntry) => void) | null = null;
  /** 别的玩家被怪物命中（#1981）：组合根接到 OtherPlayerManager.playInjuredFor —— 挨打也要在别人屏幕上抖一下 */
  static onOtherPlayerHit: ((accountId: string) => void) | null = null;
  /**
   * 自己**被玩家**命中（#2119 PVP）：组合根接线成「血量入账 + 飘字 + 受击动作」
   *
   * 与 `onPlayerServerHit` 分开而不是复用：那个的载荷带怪物实例 id（`i`），这条没有怪物参与。
   * 合成一个假 `i` 传过去只会让下游多一条「怪物不存在」的分支。
   */
  static onPlayerPvpHit: ((hit: PlayerHitEntry) => void) | null = null;
  /**
   * **别的玩家**被玩家命中（#2119 PVP）：组合根接到 OtherPlayerManager（受击动作 + 头上飘字）
   *
   * 别人的血量不在这里改：头顶血条读的是互见帧（服务端 `markHp` 回填过的那一份）。
   */
  static onOtherPlayerPvpHit: ((hit: PlayerHitEntry) => void) | null = null;

  /**
   * 怪物身上的状态特效（#372）：实例 id → statusId → { 节点, 到期时刻 }
   *
   * 与角色的 `StatusManager` 分开一套的原因：那边是**单 owner**（主角，`setOwner` 注入），
   * 图标栏也只有一个。怪物这边只演身上特效，没有图标栏，而且每只怪一份 —— 挂在
   * 怪物节点下当子节点，随怪物移动 / 销毁，不需要每帧对齐坐标。
   */
  private static statusEffects = new Map<string, Map<string, { node: Node; expireAt: number }>>();

  /** 场上怪物（节点 -> 怪物数据），供 MonsterAI 每帧遍历 */
  static getMonsterMap() {
    return this.monsterMap;
  }

  /** 清空所有怪物（切换地图时调用） */
  static reset() {
    this.monsterMap.forEach((_, node) => {
      CursorManager.unregisterHover(node);
      if (isValid(node)) node.destroy();
    });
    this.monsterMap.clear();
    this.instanceIndex.clear();
    this.pendingSpawns.clear();
    this.pendingSeq = 0;
    // 状态特效是怪物节点的子节点，上面 destroy 时已经一并销毁；这里只清账，避免下次进图带着旧记录
    this.statusEffects.clear();
    this.worldSeen = false;
    LayerManager.clearMonsterLayer();
    // 旧图的目标在服务端那边也一并作废（#34：结算上下文不能跨图延续）
    CombatChannel.resetTargets();
    CombatChannel.resetPositionThrottle();
  }

  /** 生成一只怪物（数据全来自服务端：资源表现与数值取运行时表，出生点/实例/血量按调用方）
   *  @param instanceId 实例 id：**服务端发的牌**（世界权威 #35，来自 world 快照）
   *  @param hp 初始血量：世界权威下用服务端快照的值；缺省按数值行的 maxHp 满血
   */
  static spawn(monsterId: string, position: Vec3, instanceId?: string, hp?: number) {
    // 资源与表现（#588）：快照没到或服务端缺行 = 没法渲染，这只怪不落场（warn 已打）——
    // 不像旧口径那样「没有资源也硬生成」，一只看不见的怪能被选中、能被打，比没有更糟
    const resource = monsterResourceOf(monsterId);
    if (!resource) return;
    // 数值（#588）：运行时数值表是唯一来源；缺行给退化值（名字 = key、攻防 [0,0]、血条按当前血拉满）
    const stats = monsterStatsOrDefault(monsterId, hp ?? 0);
    // 实例 id 服务端牌优先（世界权威 #35）
    this.instanceSeq += 1;
    const monster: Monster = { ...resource, ...stats, id: monsterId, hp: hp ?? stats.maxHp, hpRecover: 0, instanceId: instanceId ?? `mon_${this.instanceSeq}` };
    // 节点：创建并挂载到统一 Y 排序层（怪物与其他实体按脚底混排）
    const monsterNode = this.createMonsterNode(monster);
    // 按需补装动画片段用：首装只有待机，其余动作由 MonsterAI 切过来时按这份来源补装
    MonsterAI.setAnimationSource(monsterNode, monster.out, monster.speedRate);
    LayerManager.addToActorSortLayer(monsterNode);
    // 入场景后再确认待机动画在播（Cocos 3.8.7 实测：createMonsterBody 在「还没挂进场景」的
    // 节点上 play，state 建得出来但节点启用后不会自动恢复 —— spriteFrame 一直是 null，
    // 站着不动的怪整只不显示，只有等它走起来才看得见。重播一次即稳定，见 #588 真机验证）
    MonsterAI.replayCurrent(monsterNode);
    monsterNode.setWorldPosition(position);
    ActorYSort.register(monsterNode, 0, "monster");
    // 数据与节点建立映射（实例索引给服务端结算找落点用）
    this.monsterMap.set(monsterNode, monster);
    this.instanceIndex.set(monster.instanceId, monsterNode);
    // 鼠标移到怪物身上时显示攻击指针（死亡/换图时注销，见 hurt / reset）
    CursorManager.registerHover(monsterNode, cursorConfig.priority.monster, cursorConfig.attack);
  }

  /** 创建怪物节点（本体与头顶都来自 prefab；代码只填快照数据） */
  private static createMonsterNode(monster: Monster) {
    if (!this.monsterPrefab) throw new Error("[monster] Monster prefab 未注入：请确认 Game 场景的 monsterPrefab 已绑定");
    const node = instantiate(this.monsterPrefab) as Node;
    const view = node.getComponent(MonsterBodyView);
    if (!view || !view.animation || !view.headSlot) throw new Error("[monster] Monster.prefab 缺 MonsterBodyView / 动画槽 / 头顶槽");
    view.applyData(monster, getDirectionIndex(DIRECTION.DOWN));
    const animate = view.animation;
    // 动作动画播完续播当前动作（当前动作由 MonsterAI 维护，它同时负责追击/待机时切动作）
    animate.on(Animation.EventType.FINISHED, () => MonsterAI.replayCurrent(node), node);
    addMonsterCollider(node);
    // 碰撞范围显示（调试用，全部碰撞体共用一套开关）
    GameUiHelper.showColliderRange(node, monster.label);
    const head = this.instantiateMonsterHead();
    view.headSlot.addChild(head.node);
    // 头顶信息挂在可选中节点内部：上缘之外 +14，名字在可选中节点中线
    head.place(monster.selectSize.height + 14, monster.selectSize.height / 2);
    head.setName(monster.label, monster.aggressive);
    head.apply(`${monster.hp} / ${monster.maxHp}`, monster.hp / monster.maxHp);
    return node;
  }

  /**
   * 实例化一份头顶 prefab，取回 View（缺注入 / 缺件 fail-fast，不退回代码拼 —— #2142）
   */
  private static instantiateMonsterHead(): MonsterHeadView {
    if (!this.monsterHeadPrefab) throw new Error("[monster-head] MonsterHead prefab 未注入：请确认 Game 场景的 monsterHeadPrefab 已绑定");
    const root = instantiate(this.monsterHeadPrefab) as Node;
    const view = root.getComponent(MonsterHeadView);
    if (!view || !view.isComplete()) throw new Error("[monster-head] MonsterHead prefab 根上缺 MonsterHeadView 或子件引用不全");
    return view;
  }

  /**
   * 获取被点击的怪物节点
   * 命中用 hitTest（屏幕坐标口径，内部走相机 screenToWorld），与走路换算同一坐标系；
   * 不能用废弃的 isHit——它吃 UI 空间坐标，窗口尺寸 ≠ 设计分辨率时整体偏移（选不中怪的根因）
   */
  static getClickedMonster(position: Vec2): Node | null {
    for (const node of this.monsterMap.keys()) {
      if (isValid(node) && node.getComponent(UITransform).hitTest(position, getHitWindowId())) return node;
    }
    return null;
  }

  /**
   * 获取以 position 为中心、distance 范围内最近的存活怪物节点
   * （distance <= 0 不限距离；exclude 用于自动战斗跳过被拉黑的目标）
   */
  static getNearestMonster(position: Vec3, distance: number, exclude?: Set<Node>): Node | null {
    let nearest: Node | null = null;
    let nearestDistance = distance > 0 ? distance : Infinity;
    this.monsterMap.forEach((monster, node) => {
      if (!isValid(node) || monster.hp <= 0) return;
      if (exclude?.has(node)) return;
      const current = Vec3.distance(position, node.getWorldPosition());
      if (current <= nearestDistance) {
        nearestDistance = current;
        nearest = node;
      }
    });
    return nearest;
  }

  /** 获取目标节点的怪物数据 */
  static getMonsterData(target: Node): Monster | null {
    return this.monsterMap.get(target) ?? null;
  }

  /**
   * 取所有存活怪物的碰撞盒（世界坐标）
   * 供角色移动做阻挡预测（见 utils/physics/MoveBlocking）：怪与角色的碰撞盒都是传感器，
   * 物理引擎不产生碰撞响应，不能穿过怪物这一条由这里手动保证
   * 自动战斗寻路也用它当动态障碍（exclude 传当前追击目标，让路径能通到目标身边）
   */
  static getBlockingRects(exclude?: Node): Rect[] {
    const rects: Rect[] = [];
    this.monsterMap.forEach((monster, node) => {
      if (!isValid(node) || monster.hp <= 0) return;
      if (node === exclude) return;
      const rect = getWorldColliderRect(node);
      if (rect) rects.push(rect);
    });
    return rects;
  }

  /**
   * 服务端 AI 广播的落点（#323）：位置增量交给 MonsterAI 趋近演出，血量刷新血条，
   * 命中事件里属于自己的那份交给组合根接线（别人的受击不进这条链，但血条要看）。
   */
  static applyServerAi(data: MonsterAiFrame) {
    for (const entry of data.monsters) {
      const node = this.instanceIndex.get(entry.i);
      if (!node) continue; // 还在待落场队列里的怪（或重生广播还没入队），落场后下一帧再对齐
      // 血量（#670）：别人打的伤害也走这一条 —— 血条不能只在自己出手时才动
      const monster = this.monsterMap.get(node);
      if (monster && entry.hp !== undefined && entry.hp !== monster.hp) {
        if (entry.hp <= 0) {
          // 血量归零却没等到 kill 事件（迟到的旧帧 / 别人的击杀事件丢了）：
          // 按与「世界快照兜底清场」同一口径演死亡，不给奖励（那不是本机的一次击杀）
          this.applyDamage(node, monster, 0, 0, true);
          continue;
        }
        monster.hp = entry.hp;
        if (entry.m !== undefined) monster.maxHp = entry.m;
        this.updateHead(node, monster);
      }
      // 位置交给插值器（#769）：带上这一帧的服务端时刻，客户端攒几条快照后按时间回放
      MonsterAI.applyServerState(node, entry.x, entry.y, entry.mv, data.t);
    }
    // 技能释放（#372）：动作 + 特效 + 自身状态特效，全部由服务端驱动
    const castIds = new Set<string>();
    for (const cast of data.casts ?? []) {
      if (this.playServerCast(cast, data.t)) castIds.add(cast.i);
    }
    const myId = RealtimeClient.onlineUserId;
    for (const hit of data.hits) {
      // 普攻在服务端没有单独的「出手」事件：命中即代表这只怪刚挥了一下，补播攻击动作
      // （技能的那一下就由 casts 播过了，同一帧不重复播）
      if (!castIds.has(hit.i)) this.playServerAttack(hit.i, data.t);
      // 别人挨打也要演（#1981）：hits 本来就广播给全图，别人的那一份经钩子路由给 OtherPlayerManager
      // （走钩子不走直调：本类与 OtherPlayerManager 已互引，再加一条就是环）
      if (hit.a !== myId && this.onOtherPlayerHit) this.onOtherPlayerHit(hit.a);
      if (hit.a !== myId) continue;
      if (!this.onPlayerServerHit) {
        console.warn("[monster-ai] 玩家被普攻命中但没有处理者（onPlayerServerHit 未接线），事件被丢弃");
        continue;
      }
      this.onPlayerServerHit(hit);
    }
    // 玩家击杀（#689）：别人的击杀在此清场与铺掉落 —— 死的是哪只、死在哪、掉了什么都在事件里；
    // 自己的击杀跳过（settle 帧已经演过，这里再来一次会重复铺掉落）
    for (const kill of data.kills ?? []) {
      if (kill.a === myId) continue;
      this.applyRemoteKill(kill);
    }
    // 玩家互殴（#2119 PVP）：与怪物命中分开处理 —— 目标是人，没有怪物实例
    for (const hit of data.ph ?? []) {
      if (hit.a === myId) {
        this.onPlayerPvpHit?.(hit);
        continue;
      }
      // 别人的受击：演动作 + 在他头上飘字（血条由互见帧同步，不在这里改）
      this.onOtherPlayerPvpHit?.(hit);
    }
    this.cleanupStatusEffects();
  }

  /**
   * 别人击杀了一只怪的演出（#689）
   *
   * 只做清场：怪还在场上 → 走既有的「无奖励死亡清场」（applyDamage killed 路径：播死亡动画、
   * 注销数据与悬停，动画播完移除节点），与世界快照的兜底清场同一口径，没有经验与掉落入账。
   *
   * **掉落不在这里铺**（#804）：别人杀的怪掉什么，由服务端的 `dropSpawn` 广播给同图所有人
   * （含击杀者自己）—— 一条路径、一份形状，不存在「击杀者演一套、旁观者演另一套」。
   */
  private static applyRemoteKill(kill: MonsterKillEntry): void {
    const node = this.instanceIndex.get(kill.i);
    const monster = node ? this.monsterMap.get(node) : null;
    if (node && monster && monster.hp > 0) this.applyDamage(node, monster, 0, 0, true);
  }

  /**
   * 怪物释放技能的演出（#372）
   *
   * 数值全在服务端（伤害走 hits），这里只做三件事：播施法动作、播技能特效、
   * 状态型技能在怪物身上挂状态特效。配置查不到（技能被删 / 客户端快照落后）时告警跳过 ——
   * 演不出来可以接受，崩溃不行。
   *
   * #1251 口径：怪物攻击不区分远近动画，普攻与施法**统一播 ACTION.ATTACK**。
   * 技能配置里的 action 键（attack_skill_1 / a1 等）是角色素材的段落，怪物素材包
   * 全都没有，播它们只会在 playAction 静默回退待机 —— 出厂怪物技能 9001~9003
   * 就踩在这里（#1251 起出厂数据统一改 attack，客户端也不再看这个字段）。
   */
  private static playServerCast(cast: MonsterCastEntry, eventAt = 0): boolean {
    const node = this.instanceIndex.get(cast.i);
    if (!node || !isValid(node)) return false; // 半销毁 / 已死亡的怪：静默跳过
    const monster = this.monsterMap.get(node);
    if (!monster) return false;
    const config = findSkillConfig(cast.s);
    if (!config) {
      console.warn(`[monster-skill] 怪物 ${cast.i} 释放的技能 ${cast.s} 不在配置里，无法演出`);
      return false;
    }
    MonsterAI.playServerAction(node, ACTION.ATTACK, undefined, eventAt);
    // 释放音效（#1767）：技能自己配了 `castAudio` 就播它；没配才退回通用的怪物攻击音
    // （#1251 的行为不变）。两条只响一条 —— 同时播会叠成一声怪响。
    // 与动作同源同闸：上面的早退分支（半销毁 / 已死 / 配置缺失）都不响
    if (config.castAudio) void SoundManager.playFile(config.castAudio);
    else void SoundManager.play("monster_attack", MonsterManager.MONSTER_SOUND_MIN_GAP_MS);
    // 动作伴随特效只在怪物自己身上播（#1742）；朝向取怪物当前面向（决定取哪组 8 方向偏移）
    EffectManager.play(config, node, monster, MonsterAI.directionOf(node));
    if (cast.st) this.applyStatusEffect(cast.i, node, cast.st);
    return true;
  }

  /**
   * 补播一次普攻动作（服务端模式下由命中事件驱动）
   *
   * #1249：怪物素材包没有 attack_near（那是角色专用攻击动作，#1247 前误写在这里），
   * 播 ATTACK_NEAR 会因找不到片段在 playAction 静默回退成待机 —— 普攻动画永远出不来。
   * 改播怪物专用攻击段 ACTION.ATTACK（#1247 由 run 改名的那段），与技能施法共用同一画面。
   * @param eventAt 帧的服务端时刻（#1261）：快照回放滞后，出手前的移动尾巴不得打断刚起播的攻击
   */
  private static playServerAttack(instanceId: string, eventAt = 0) {
    const node = this.instanceIndex.get(instanceId);
    if (!node || !isValid(node)) return;
    MonsterAI.playServerAction(node, ACTION.ATTACK, undefined, eventAt);
    // 通用怪物攻击音：命中事件代表这只怪刚挥了一下（普攻在服务端没有单独的出手事件），
    // 与上面的动作同源同闸 —— 找不到节点 / 已死亡时动作和声音一起不发
    void SoundManager.play("monster_attack", MonsterManager.MONSTER_SOUND_MIN_GAP_MS);
  }

  /**
   * 给怪物挂状态特效（#372；#1685 起按关联的「技能特效」记录播）
   *
   * 同一状态重复获得只刷新到期时间、不重建节点（与 `StatusManager.apply` 同一语义）。
   * 节点挂成怪物子节点：怪物移动时自动跟随，怪物销毁时一并回收。
   *
   * 资源 / 8 方向偏移 / 缩放 / 播放形态全部读记录 —— 与角色身上那一层同一个库，
   * 区别只在「朝向从哪来」：角色读 `RoleDisplay.facing`，怪物读 `MonsterAI.directionOf`。
   */
  private static applyStatusEffect(instanceId: string, node: Node, statusId: string) {
    const config = statuses.get(statusId);
    const record = config?.effect;
    if (!record || !record.resource) return;
    let map = this.statusEffects.get(instanceId);
    if (!map) {
      map = new Map<string, { node: Node; expireAt: number }>();
      this.statusEffects.set(instanceId, map);
    }
    const existing = map.get(statusId);
    if (existing && isValid(existing.node)) {
      existing.expireAt = Date.now() + config!.duration * 1000;
      return;
    }
    const effectNode = GameUiHelper.createSkillEffect(`monster_status_${statusId}`);
    effectNode.parent = node;
    const scale = record.scale > 0 ? record.scale : 1;
    effectNode["setScale"](scale, scale, 1);
    this.placeStatusEffect(effectNode, record);
    const entry = { node: effectNode, expireAt: Date.now() + config!.duration * 1000 };
    map.set(statusId, entry);
    AnimationHelper.loadFramesForEffect(record.resource, record.action).then((frames) => {
      // 场景可能已切换 / 状态已到期：节点失效就不再装载
      if (!isValid(effectNode)) return;
      if (!frames.length) {
        effectNode.destroy();
        return;
      }
      // 与 StatusManager 同一口径：驻留时长归状态的 duration，这里 lifeSeconds = 0；
      // once 在「持续表现」上等于「亮一下就没了」，按停尾帧处理
      const frameRate = statusEffect.frameRate > 0 ? statusEffect.frameRate : 12;
      const clipSeconds = frames.length / frameRate;
      const mode = record.playMode === "loop" ? "loop" : "hold_last";
      AnimationHelper.playFramesWithMode(`monster_status_${statusId}`, effectNode, frames, mode, clipSeconds, 0);
    });
  }

  /**
   * 按怪物当前朝向摆状态特效（#1685）
   *
   * 节点是怪物子节点，所以坐标是**相对**怪物锚点的：全局基准（`statusEffect.offset`）
   * 叠加记录里该朝向的偏移。朝向每帧都可能变，由 `cleanupStatusEffects` 顺带刷新。
   */
  private static placeStatusEffect(effectNode: Node, record: SkillEffectConfig) {
    const direction = getDirectionIndex(MonsterAI.directionOf(effectNode.parent as Node));
    const offset = record.offsets[direction] ?? { x: 0, y: 0 };
    effectNode["setPosition"](
      statusEffect.offset.x + (Number(offset.x) || 0),
      statusEffect.offset.y + (Number(offset.y) || 0),
      0,
    );
  }

  /** 状态到期 / 怪物已离场的清理（每帧到达时做一次，不另起定时器） */
  private static cleanupStatusEffects() {
    const now = Date.now();
    // Array.from 而不是 `[...map]`：babel loose 下展开 Map 只剩迭代器本身，
    // 这个循环会一次都不执行 —— 状态特效永远不清（#471）
    for (const [instanceId, map] of Array.from(this.statusEffects)) {
      const node = this.instanceIndex.get(instanceId);
      if (!node || !isValid(node)) {
        this.statusEffects.delete(instanceId);
        continue;
      }
      for (const [statusId, entry] of Array.from(map)) {
        if (now < entry.expireAt && isValid(entry.node)) {
          // 顺带刷新朝向（#1685）：怪物转身后 8 方向偏移要跟着换
          const record = statuses.get(statusId)?.effect;
          if (record) this.placeStatusEffect(entry.node, record);
          continue;
        }
        if (isValid(entry.node)) entry.node.destroy();
        map.delete(statusId);
      }
      if (map.size === 0) this.statusEffects.delete(instanceId);
    }
  }

  /**
   * 服务端结算结果的落点（#34：伤害由服务端算，这里只把它演出来）
   *
   * 扣多少血、死没死都以结算帧为准（overkill 不截断伤害数字，血量才截断）；
   * 击杀奖励（经验 + 掉落）以 reward 为准（#316：结算在服务端，本地只演不掷）；
   * 同时做一次**合法带对账**：服务端伤害越出客户端用下发属性推的允许区间，
   * 以 `combat-parity` 标签记到 console —— 服务端权威（#541）下这仍是发现
   * 「属性快照没跟上 / 结算口径异常」的可观测点。
   */
  static applyServerSettle(data: {
    castId: number;
    skillId: string;
    targetId: string;
    damage: number;
    hp: number;
    killed: boolean;
    reward?: CombatKillReward;
    statusOnly?: boolean;
    statuses?: readonly { id: string; remainingMs: number }[];
    /** 群体 / 区域技能的逐只结果（#824；有它就走多目标那条路） */
    hits?: readonly CombatSettleHit[];
    /** 这一发本来就不掷伤害（自身 / 位移技能） */
    noDamage?: boolean;
    /** 两段连击的第二段伤害（#826 第三批；缺省 = 没有第二段） */
    secondDamage?: number;
    /** 这一发吃了等级压制（#826 第三批；只换飘字文案，伤害已由服务端压过） */
    suppressed?: boolean;
    /** true = 目标是玩家（#2119 PVP；`targetId` 是账号，掉落与血条表现走 `ph` 帧） */
    pk?: boolean;
  }) {
    // 状态快照（#822）：任何一次结算都可能带回「我现在有哪些状态」—— 先刷新图标与身上特效，
    // 再做伤害表现。状态型技能到这里就结束：它没有目标、不产生伤害，
    // `damage` / `hp` / `targetId` 都是 0 占位（服务端协议里写明了）
    if (data.statuses) StatusManager.applyFromServer(data.statuses);
    if (data.statusOnly) return;
    // 区域 / 群体（#824）：一条 settle 帧带多只的结果，逐只走同一条落账路径。
    // #804 起掉落不再由这里铺 —— 铺地只走服务端的 `dropSpawn` 广播（同图所有人同一条路径），
    // 所以这一层不再需要「跨目标累计掉落下标」了。
    if (data.hits && data.hits.length > 0) {
      for (const hit of data.hits) {
        this.applyServerSettle({
          castId: data.castId,
          skillId: data.skillId,
          targetId: hit.targetId,
          damage: hit.damage,
          hp: hit.hp,
          killed: hit.killed,
          reward: hit.reward,
          // 压制逐只标（#826 第三批）：一片怪里等级可能不同，飘字也就各不一样
          suppressed: hit.suppressed,
        });
      }
      return;
    }
    // 位移 / 自身技能：本来就没有伤害，不要拿 0 去改血条
    if (data.noDamage) return;
    // 玩家目标（#2119 PVP）：这一发的掉血与受击表现走 `monster-ai` 帧的 `ph`
    // （出手者与目标本人都要演 —— settle 只回到出手者，而且 `targetId` 在怪物表里找不到）。
    // 早退在这里，避免拿一个账号 id 去 instanceIndex 里查怪物。
    if (data.pk) return;

    const node = this.instanceIndex.get(data.targetId);
    const monster = node ? this.monsterMap.get(node) : null;
    if (!node || !monster) return; // 换图后到达的迟到结算：目标已不在场，这次出手当作打空
    if (monster.hp <= 0) return; // 本地已经死了（比如本地口径先判到），不再重复演
    // 双跑对账：伤害带由「本地角色属性 × 技能倍率 − 本地怪物配置」推出
    const role = StorageManager.findOnlineRole();
    const skillId = data.skillId as SkillId;
    const config = skills.get(skillId);
    const skillLevel = role ? role.skills[skillId] : 0;
    if (role && config && skillLevel) {
      const coefficient = config.damageCoefficients[skillLevel - 1];
      const rate = coefficient?.baseTypeRate ?? 0;
      // 与服务端 rollCastDamage 对齐：破防角色级 + 技能级相加，暴击倍率取技能 > 角色 > 1.5，
      // 等级压制按「目标每高 1 级 −5%」（出厂 growth_scalars.levelGapSuppress）。
      const defIgnore = Math.max(0, Math.min(1, (role.defIgnore || 0) + (config.defIgnore || 0)));
      const critMultiplier = (config.critDamage || 0) > 1 ? config.critDamage! : (role.critDamage || 0) > 1 ? role.critDamage! : 1.5;
      const gap = Math.max(0, Math.floor(monster.level) - Math.floor(role.totalLevel));
      const suppression = Math.max(0, 1 - 0.05 * gap);
      const [low, high] = skillDamageBand(role, monster, (coefficient?.baseType ?? "physicalAttack") as Parameters<typeof skillDamageBand>[2], rate, {
        defIgnore,
        critMultiplier: (role.critRate || 0) + (config.critRate || 0) > 0 ? critMultiplier : 1,
        suppression,
      });
      if (data.damage < low || data.damage > high) {
        console.warn(
          `[combat-parity] server damage out of band: skill ${data.skillId} target ${data.targetId}(${monster.id}) ` +
            `server=${data.damage} band=[${low}, ${high}] (attribute tables or formula drifted; check MONSTERS / role attributes)`,
        );
      }
    }
    this.applyDamage(node, monster, data.damage, data.hp, data.killed, data.reward, data.secondDamage ?? 0, data.suppressed === true);
  }

  /**
   * 世界权威快照落场（#35：实例身份与血量以服务端为准，客户端做差量合并）
   *
   * 只处理三件事，血量与身份**不回写**到已存在的节点（那是 applyServerSettle 实时在做的事，
   * 快照可能因为节流而滞后，覆盖反而会造成表现回跳）：
   * - 快照里有、场上没有 → 按服务端牌生成（含重生的怪：死亡时节点已销毁，广播一到就以新实例落场）；
   * - 场上有、快照里活着 → 不动（血量走实时结算）；
   * - 场上有、快照里已死 → 断线期间被队友击杀的兜底：走既有死亡表现清场。
   */
  static applyWorldState(snapshot: WorldSnapshot) {
    // 一次性日志（#689 排查互见问题用）：这条没出现 = 通道没连上 / 没进过图，
    // 客户端在跑本地 AI —— 互见（players 帧）与击杀广播都不会有
    if (!this.worldSeen) console.info("[world] 已收到世界快照，进入服务端权威模式（怪物行为与玩家互见由服务端驱动）");
    this.worldSeen = true;
    const seen = new Set<string>();
    for (const entry of snapshot.monsters) {
      seen.add(entry.instanceId);
      const node = this.instanceIndex.get(entry.instanceId);
      if (node) {
        const monster = node ? this.monsterMap.get(node) : null;
        if (monster && !entry.alive && monster.hp > 0) this.applyDamage(node, monster, 0, 0, true);
        continue;
      }
      // 死亡中的怪不落场；重生广播一到会作为「新增」入队。队列里若有同一 id（排队期间死的）也撤掉
      if (!entry.alive) {
        this.cancelPending(entry.instanceId);
        continue;
      }
      this.enqueueSpawn(entry.monsterKey, engineVec3(plainPoint3(entry.x, entry.y)), entry.instanceId, entry.hp);
    }
    // 场上有、快照里没有：**不再演死亡**（#810）—— 快照按视野裁剪之后，最常见的缺席原因是
    // 「这只怪在你视野外」（进图那一份是全量，之后的重生广播只含看得见的），播死亡动画会让
    // 玩家看见远处的怪凭空倒地。真正的死亡在快照里是 `alive === false` 的条目（上面那条分支），
    // 所以这里只摘节点（与 entityLeave 同一条路），换图残留也一并清掉。
    // Array.from 而不是直接展开迭代器：babel loose 下展开 Map 只剩迭代器本身（#471）
    for (const instanceId of Array.from(this.instanceIndex.keys())) {
      if (seen.has(instanceId)) continue;
      this.despawn(instanceId);
    }
    // 排队中的同理：第一拍 AOI 可能已经把视野外的怪 leave 掉了，别等轮到它再建出来
    for (const instanceId of Array.from(this.pendingSpawns.keys())) {
      if (seen.has(instanceId)) continue;
      this.cancelPending(instanceId);
    }
  }

  /**
   * 进入视野（#810：AOI 裁剪之后，离你太远的怪不下发；走进来的那一批从这一帧到）
   *
   * **纯 upsert**：已经场上的跳过（进图时服务端先给一份全量 world，随后还会把其中一部分
   * 再 enter 一遍 —— 那时它还不知道你在哪一格，裁不了），缺的按快照建节点。
   * 死亡中的怪不建（`alive === false`）：那是「还没重生的空位」，建出来就是一只打不死的怪。
   */
  static applyEntityEnter(frame: EntityEnterFrame) {
    for (const entry of frame.monsters) {
      if (!entry.alive) continue;
      this.enqueueSpawn(entry.monsterKey, engineVec3(plainPoint3(entry.x, entry.y)), entry.instanceId, entry.hp);
    }
  }

  /**
   * 离开视野（#810：怪游走远了 / 你走开了 —— 它还在，只是你看不见了）
   *
   * **不演死亡**：它没死，播死亡动画会让玩家以为打死了一只（还白等一个不给奖励的动画）。
   * 迟到的事件（结算 / AI 帧）按 id 找不到节点会静默跳过，这是各落点早有的口径。
   */
  static applyEntityLeave(frame: EntityLeaveFrame) {
    for (const instanceId of frame.monsters) {
      // 还在队列里的直接撤掉：leave 先于分帧轮到它是常态（进图首帧全量 + 首拍 AOI 裁剪）
      this.cancelPending(instanceId);
      this.despawn(instanceId);
    }
  }

  /** 入队（已在场 / 已排队的同一实例不重复） */
  private static enqueueSpawn(monsterId: string, position: Vec3, instanceId: string, hp?: number) {
    if (this.instanceIndex.has(instanceId) || this.pendingSpawns.has(instanceId)) return;
    this.pendingSpawns.set(instanceId, { monsterId, position, instanceId, hp, seq: ++this.pendingSeq });
  }

  /** 撤销一条尚未落场的排队（离开视野 / 快照里已死 / 换图清场） */
  private static cancelPending(instanceId: string) {
    this.pendingSpawns.delete(instanceId);
  }

  /**
   * 每帧落场一批待建怪（由 Game.update 调用）：按与角色的距离优先建近处的
   *
   * 排队期间怪可能已 leave / 被快照清掉，出队后再确认一次 id 已不在场；
   * 单帧上限来自 loadingConfig.monsterSpawnPerFrame（只影响出现快慢，不影响数据）。
   * @param origin 角色当前世界坐标（取不到时按入队顺序建，不猜位置）
   */
  static flushPendingSpawns(origin: Vec3 | null) {
    if (this.pendingSpawns.size === 0) return;
    const pending = Array.from(this.pendingSpawns.values());
    if (origin) {
      pending.sort((a, b) => {
        const dxa = a.position.x - origin.x;
        const dya = a.position.y - origin.y;
        const dxb = b.position.x - origin.x;
        const dyb = b.position.y - origin.y;
        return dxa * dxa + dya * dya - (dxb * dxb + dyb * dyb) || a.seq - b.seq;
      });
    } else {
      pending.sort((a, b) => a.seq - b.seq);
    }
    const limit = Math.max(1, loadingConfig.monsterSpawnPerFrame);
    for (let i = 0; i < pending.length && i < limit; i++) {
      const item = pending[i];
      this.pendingSpawns.delete(item.instanceId);
      if (this.instanceIndex.has(item.instanceId)) continue;
      this.spawn(item.monsterId, item.position, item.instanceId, item.hp);
    }
  }

  /** 按实例 id 摘掉一只怪（离开视野；死亡有奖励/无奖励两条路各自走 applyDamage） */
  private static despawn(instanceId: string) {
    const node = this.instanceIndex.get(instanceId);
    if (!node) return;
    this.instanceIndex.delete(instanceId);
    this.monsterMap.delete(node);
    // 状态特效是怪物节点的子节点，下面 destroy 时一并销毁；这里只清账
    this.statusEffects.delete(instanceId);
    CursorManager.unregisterHover(node);
    if (isValid(node)) node.destroy();
  }

  /**
   * 把一次伤害落到目标身上（表现与死亡流程的唯一去处）
   *
   * 结算的**唯一来源是服务端**（#550）：伤害、击杀判定、经验、掉落全部由 `applyServerSettle`
   * 带回来，这里只负责演。没有 `reward` 的死亡（世界快照的兜底清场：断线期间被队友击杀 /
   * 换图残留）**只演死亡**，不给经验也不铺掉落 —— 那不是一次本地击杀。
   * @param hp 落完后的血量（服务端给的值）
   * @param killed 是否死亡（以服务端判定为准）
   * @param reward 击杀奖励（#316：服务端结算的入账结果；缺省 = 兜底清场，无奖励）
   */
  private static applyDamage(
    target: Node,
    monster: Monster,
    damage: number,
    hp: number,
    killed?: boolean,
    reward?: CombatKillReward,
    /** 两段连击的第二段（#826 第三批）：单独飘一次，血条只落终值 */
    secondDamage = 0,
    /** 等级压制（#826 第三批）：换飘字文案，数值已经压过了 */
    suppressed = false,
  ) {
    // 受伤飘字（需在死亡销毁节点前显示；0 伤不飘 —— 世界快照的兜底清理不是一次真实受击）
    // 两段连击：两段各飘一次（showDamageText 内部有横向错峰轮转，不会叠成一团），
    // 血量直接用服务端给的**两段之后**的最终值 —— 中间那一跳由飘字交代，血条不插值
    if (damage > 0) GameUiHelper.showDamageText(target, damage, false, suppressed);
    if (secondDamage > 0) GameUiHelper.showDamageText(target, secondDamage, false, suppressed);
    monster.hp = Math.max(0, hp);
    this.updateHead(target, monster);
    if (monster.hp > 0 && !killed) return;
    // 死亡：先结算击杀奖励再注销数据（经验飘字要借还活着的节点定位）
    //
    // 这里**只有**服务端结算这一条路（#550 删掉了「本地口径」那条）：客户端没有伤害结算能力，
    // 也就不存在「本地打死一只怪」这种事。此前的 else 分支会让世界快照的清场白送一份经验
    // （注释写着「不演经验与掉落」，代码却走了本地加经验），已删除。
    if (reward) {
      if (reward.exp > 0) {
        // 经验入账后的状态（level / exp / revision）在服务端已落账，照搬即可
        StorageManager.applyKillReward(reward);
        GameUiHelper.showExpGain(target, reward.exp);
      }
      // #804：掉落**不在这里铺**了。铺地只走服务端的 `dropSpawn` 广播（同图所有人同一条路），
      // `reward.drops` 现在只用来对账（它带 dropId，但不参与落节点 —— docs/18 §4.3）。
    }
    // 注销数据与悬停注册（信息面板/选中光圈/阻挡/点击判定随之失效），
    // 然后播放死亡动画，动画播完才移除节点；缺死亡帧资源的怪直接移除（不播动画也不永久残留）
    this.monsterMap.delete(target);
    this.instanceIndex.delete(monster.instanceId);
    CursorManager.unregisterHover(target);
    // 新手引导（#402）：「打一只怪」那一步的判据是**真的打倒了一只**（经验为 0 也算数），
    // 所以放在死亡分支里、而不是「拿到经验」的地方
    GuideStore.notify(GUIDE_EVENT.KILL);
    // 头顶血条隐藏（死亡后血量已无意义，留着会一直显示 0 / maxHp）；名字仍留在身体上
    target.getComponentInChildren(MonsterHeadView)?.setHeadVisible(false);
    // 通用怪物死亡音：死亡清场的唯一汇点就在这一条分支（自己的击杀 / 别人的击杀 /
    // 快照兜底清场），所以声音也只在这里发一次；缺死亡帧资源的怪同样响（声音不依赖帧图）
    void SoundManager.play("monster_die", MonsterManager.MONSTER_SOUND_MIN_GAP_MS);
    if (!MonsterAI.die(target)) target.destroy();
  }

  /** 刷新怪物头顶血条与血量文字（只走 prefab View 的数据接口，不按 children 下标翻子件） */
  private static updateHead(node: Node, monster: Monster) {
    const view = node.getComponentInChildren(MonsterHeadView);
    if (!view || !view.isComplete()) return;
    view.apply(`${monster.hp} / ${monster.maxHp}`, monster.hp / monster.maxHp);
  }
}
