import { isValid, Label, Node, ProgressBar, UITransform, Vec2 } from "cc";
import { networkConfig } from "../../configs/network";
import { defaultRoleSpeedRate, roleBody } from "../../configs/role";
import { roleShowLayout } from "../../configs/layout/hud";
import { RELATION, RelationKind, getRelationColor, resolveRelation } from "../../configs/social";
import { ACTION, DIRECTION } from "../../types/animation";
import { SEX } from "../../types/role";
import { findSkillConfig } from "../../configs/skill";
import RoleAppearance, { RoleOutSource } from "../components/role/RoleAppearance";
import EffectManager from "./EffectManager";
import LayerManager from "./LayerManager";
import MonsterManager from "./MonsterManager";
import GameUiHelper from "../helpers/GameUiHelper";
import UiHelper from "../helpers/UiHelper";
import { getDirectionByVector } from "../utils/battle/BattleMath";
import NetDiagnostics from "../utils/net/NetDiagnostics";
import ServerClock from "../utils/net/ServerClock";
import SocialStore from "./SocialStore";
import PartyStore from "./PartyStore";
import SnapshotInterpolator from "./SnapshotInterpolator";
import type { PlayerActionEntry, PlayerAppearance, PlayerEntry, PlayersFrame } from "../utils/net/CombatChannel";

/**
 * 互见帧没带外观时的兜底（#383）：旧服务端不发 appearance 字段，
 * 按「男性、没穿没拿」拼一个 —— 至少是一具完整身体，不是空白
 */
const DEFAULT_APPEARANCE: PlayerAppearance = { sx: SEX.BOY, c: "", w: "", f: "" };

/**
 * 互见帧的外观 -> RoleAppearance 的装配数据
 *
 * 协议里「没穿」用空串（跨语言最省事的缺省），客户端主角的装备槽用 `{ id } | null` 表示
 * （#816：槽位会带绑定与溯源，但**远端玩家只要外观**，这份元数据在互见帧里根本不下发），
 * 在这里转一次；速度倍率取角色默认值 —— 远端玩家的属性不随互见帧下发，
 * 而 speedRate 只影响每帧时长（走动快慢的观感），用默认值反而让所有远端玩家的步频一致。
 */
function toOutSource(appearance: PlayerAppearance): RoleOutSource {
  const worn = (id: string) => (id ? { id } : null);
  return {
    sex: appearance.sx as SEX,
    equipments: { cloth: worn(appearance.c), weapon: worn(appearance.w) },
    fashionCloth: appearance.f || null,
    speedRate: defaultRoleSpeedRate,
  };
}

/** 外观比较键（换装判据：四个字段拼一串，字符串比较比逐字段比省事；字段缩写见 #768） */
function appearanceKey(appearance: PlayerAppearance): string {
  return `${appearance.sx}|${appearance.c}|${appearance.w}|${appearance.f}`;
}

/**
 * 一名远端玩家的演出视图
 *
 * **纯演出**：位置 / 血量 / 移动标记 / 外观都来自 players 帧（服务端转发的别人客户端自报），
 * 本地不做任何权威判断，也不参与碰撞 / 目标选择 —— 多人互见的第一步是「看得见」，
 * 打得着（互相对战）是另一把刀的事。
 */
interface OtherPlayerView {
  node: Node;
  /** 账号 id（附近列表的行标识；与 node 名字解耦，别从节点名里抠） */
  accountId: string;
  /** 外观装配器（衣服 + 武器两个子节点由它管理） */
  appearance: RoleAppearance;
  /** 当前外观数据（换装后整份替换） */
  source: RoleOutSource;
  /** 当前外观的比较键（换装判据） */
  appearanceKey: string;
  /** 头顶名字节点（关系变化时就地改颜色，不重建 —— 见 applyRelations） */
  nameLabel: Node;
  /** 显示名（角色改名后要改字，不只是改色） */
  name: string;
  /** 角色 id（#389：关系判定的输入；空串 = 对方还没选角 / 旧服务端不带） */
  roleId: string;
  /** 对方所在帮会 id（#389：关系判定的输入；空串 = 无帮会） */
  guildId: string;
  /** 对方所在帮会名（#389：附近列表里展示） */
  guildName: string;
  /** 对方所在队伍 id（#399：关系判定的输入；空串 = 没队伍。同队名字是金的） */
  partyId: string;
  /** 当前算出的关系（附近列表直接用，重算时一并更新） */
  relation: RelationKind;
  /**
   * 位置快照缓冲（#769：服务端每帧带时间戳，这里按服务端时间回放插入）
   *
   * 不再「每帧朝广播位置走一半」：那条指数逼近永远差最后几像素，且延迟随帧率 / 丢帧
   * 忽快忽慢。缓冲 + 线性插值给的是匀速滑动（见 SnapshotInterpolator）。
   */
  positions: SnapshotInterpolator;
  hp: number;
  maxHp: number;
  /** 当前朝向（按这一帧的实际位移算，位移为 0 时保持不动） */
  direction: DIRECTION;
  /** 当前动作（走 / 站） */
  action: ACTION;
}

/** 附近列表的一行（社交面板「附近」页用；数据源是当前互见帧的内存态） */
export interface NearbyPlayer {
  accountId: string;
  roleId: string;
  name: string;
  guildName: string;
  relation: RelationKind;
}

/**
 * 其他玩家管理器（#324：同图玩家互见的客户端落点，静态类）
 *
 * 与 MonsterManager 同一套生命周期纪律：
 * - players 帧进来（组合根接线 onPlayers）→ 差量合并到场景：full 快照重建集合、
 *   增量 upsert、left 移除销毁 —— 消失与重现都是服务端的显式事件，本地不做猜测；
 * - 每帧 tick 按**服务端时间**回放快照（#769：缓冲 + 线性插值，匀速、抗丢帧），
 *   并按实际位移定朝向；
 * - 换图 reset 整份清空（与怪物 / 掉落物同口径，见 GameMap 构造）。
 *
 * ## 外观（#383）
 * 不再用占位圆：直接复用 `RoleAppearance`，衣服 / 武器的帧目录取源（时装 > 装备衣服 >
 * 性别默认身体）、几何变换、层级顺序与主角是**同一份代码** —— 别人穿什么、拿什么、
 * 有没有时装，看到的就是他客户端看到的。
 *
 * ## 名字颜色（#389：好友 / 敌人 / 同帮一眼可见；#399 加了队友金）
 * 每个远端玩家头顶的名字按**关系**上色：敌人红 > 队友金 > 同帮蓝 > 好友绿 > 同地图白 > 普通灰
 * （优先级唯一来源是 `configs/social.resolveRelation`）。判定所需的两半 ——
 * 我的好友 / 敌人 / 帮会 / 队伍（`SocialStore` 与 `PartyStore`）与对方的
 * `roleId` / `guildId` / `partyId`（互见帧）—— 都在本地，所以关系变化是**就地改颜色**：
 * 两个仓任一变（加好友、标敌人、入帮、组队、退队）就 `applyRelations()` 重刷一遍，
 * 不拆不建节点，也不重新请求任何一个帧。
 *
 * ## 演出的边界（刻意留着）
 * - **战斗动作只演「出手」**（#693）：互见帧带 actions 事件流（他在放什么技能、打向哪只怪），
 *   收到就播动作动画与技能特效 —— 但挨打 / 倒地仍不在别人屏幕上演（受击的权威结果在
 *   monster-ai 帧的 hits 里、只带血量；要演「他挨打了」得再带一条事件，是独立的一刀）。
 * - **没有军衔**：头顶那行红字按 0 建占位，恒为空行（军衔不随互见帧下发）。
 * - **位置不权威**：坐标就是对方客户端上报的值，本地只做插值平滑，不校正。
 */
export default class OtherPlayerManager {
  /** 场上的远端玩家：账号 id → 演出视图 */
  private static others = new Map<string, OtherPlayerView>();
  /** 是否已订阅社交快照（懒注册一次；社交快照一到就重刷名字颜色） */
  private static watching = false;

  /**
   * 落一帧互见广播（组合根接线；自己会被过滤掉 —— 广播的收件人是同图观看者，
   * 但服务端不保证剔除发送者自己，客户端按账号 id 过滤一次最稳）
   */
  static applyPlayersFrame(frame: PlayersFrame, selfAccountId: string): void {
    // 地图上要按关系上色，就不能等玩家手动打开社交面板：第一次见到别人时顺手拉一次快照
    this.watchSocial();
    if (frame.full) {
      // 快照兜底：以帧为准重建集合（换图后的第一帧 / 重连后的补偿都走这里）
      const keep = new Set(frame.players.map((entry) => entry.a));
      // Array.from 而不是 `[...keys()]`：babel loose 下展开迭代器会变成 `[].concat(迭代器)`，
      // concat 不展开非数组 → 拿到的是迭代器本身，`remove()` 于是一个都没删掉（#471）
      for (const accountId of Array.from(this.others.keys())) {
        if (!keep.has(accountId)) this.remove(accountId);
      }
    }
    for (const accountId of frame.left) this.remove(accountId);
    for (const entry of frame.players) {
      if (entry.a === selfAccountId) continue;
      this.upsert(entry, frame.t);
    }
    // 动作事件（#693）：别人的攻击 / 技能动画 —— 自己的按账号 id 跳过（本地已演过）
    for (const action of frame.actions ?? []) {
      if (action.a === selfAccountId) continue;
      this.playAction(action);
    }
  }

  /**
   * 进入视野（#810：AOI 裁剪之后，远处的人不下发；跑过来的 / 传送过来的从这一帧到）
   *
   * 与 players 帧的增量走**同一个 upsert**：形状相同（都是 `PlayerEntry`），新建与更新
   * 是同一段代码，不存在「首次进来要特殊处理」的分支。自己按账号 id 跳过 —— 服务端组
   * 这一帧时已经排掉了自己，这里是第二道（同 players 帧，宁可多判一次）。
   */
  static applyEntityEnter(players: PlayerEntry[], selfAccountId: string): void {
    if (players.length === 0) return;
    // 地图上要按关系上色，就不能等玩家手动打开社交面板：第一次见到别人时顺手拉一次快照
    this.watchSocial();
    // 进视野帧不带时间戳（协议里只给条目）：按「服务端此刻」压入 —— 与随后那些带 t 的
    // 增量帧同一个时间域，衔接时不会因为基准不同而抖一下
    const now = ServerClock.now();
    for (const entry of players) {
      if (entry.a === selfAccountId) continue;
      this.upsert(entry, now);
    }
  }

  /**
   * 离开视野（#810：他还在图里，只是你看不见了）
   *
   * 与 players 帧的 `left` 拆的是同一种节点（`remove`）—— 区别只在**语义**：`left` 是
   * 「这个人不在图里了」（下线 / 换图 / 位置超时），这一帧是「他还在，只是走出你的视野」。
   * 客户端不需要区分，所以这里是同一个落点。
   */
  static applyEntityLeave(accountIds: string[]): void {
    for (const accountId of accountIds) this.remove(accountId);
  }

  /**
   * 附近的人（社交面板「附近」页的取源）
   * 就是当前场上的远端玩家 —— 互见帧里有的，才是「此刻同图看得见」的；
   * 关系一并算好（面板直接按它显示标签与颜色，不在面板里再判一遍）。
   */
  static nearby(): NearbyPlayer[] {
    const list: NearbyPlayer[] = [];
    for (const view of this.others.values()) {
      list.push({
        accountId: view.accountId,
        roleId: view.roleId,
        name: view.name,
        guildName: view.guildName,
        relation: view.relation,
      });
    }
    return list;
  }

  /**
   * 按账号查关系（#395 聊天名字上色用；场上没有这个人时返回 null）
   *
   * 关系在这里算好缓存（互见帧进来 / 快照变化时重算），聊天面板**只读缓存不再判一遍**
   * —— 判定的唯一入口仍是 configs/social.resolveRelation，这里只是它的缓存出口。
   */
  static relationOfAccount(accountId: string): RelationKind | null {
    const view = this.others.get(accountId);
    return view ? view.relation : null;
  }

  /**
   * 重刷所有人的名字颜色（社交快照变化时调用；节点不重建）
   *
   * 只改 `Label.color`：一次加好友 / 一次标敌人只该让那个人的名字变色，
   * 整份重建会把正在走的人的动作打断，也会让头顶血条的进度闪一下。
   *
   * **拉黑是例外，要删节点**（#398）：拉黑之后服务端就不再给我发他的帧了，
   * 留在场上的是一个永远不会再更新位置的「雕像」—— 比看不见更吓人。
   * 所以关系算成 `block` 的一律摘掉（先收集、循环外再删，边遍历边改 Map 是未定义行为）。
   */
  static applyRelations(): void {
    const blocked: string[] = [];
    for (const [accountId, view] of this.others) {
      if (!isValid(view.node)) continue;
      const relation = this.relationOf(view);
      if (relation === RELATION.BLOCK) {
        blocked.push(accountId);
        continue;
      }
      if (relation === view.relation) continue;
      view.relation = relation;
      const label = view.nameLabel.getComponent(Label);
      if (label) label.color = getRelationColor(relation);
    }
    for (const accountId of blocked) this.remove(accountId);
  }

  /** 每帧驱动：按服务端时间回放快照 + 按实际位移定朝向 / 动作（Game.update 里与 MonsterAI.tick 并排调用） */
  static tick(deltaTime: number): void {
    if (this.others.size === 0) {
      // 诊断采样（#767）：没人可追时落后量归零，别让上一个人的旧值一直挂着
      NetDiagnostics.noteInterpolation(0);
      return;
    }
    // 渲染时刻统一取一次：同一帧里所有远端玩家必须用同一个基准，各算各的会在
    // 「这一帧谁该往前走」上互相错开（#769）
    const renderTime = ServerClock.renderTime(networkConfig.realtime.interpolation.renderDelay);
    // 插值落后量（#767）：渲染位置离**最新已知位置**还有多远 —— 只在诊断开着时累计。
    // 语义从「追剩余距离」变成「落后一个渲染延迟的位移」，判据不变：一直是几屏 = 插值参数不对
    let maxLag = 0;
    for (const view of this.others.values()) {
      if (!isValid(view.node)) continue;
      const sampled = view.positions.sample(renderTime);
      if (!sampled) continue; // 还没收到过任何位置：原地站着等第一帧
      const current = view.node.position;
      const dx = sampled.x - current.x;
      const dy = sampled.y - current.y;
      if (NetDiagnostics.enabled) {
        const newest = view.positions.newest;
        const lag = newest ? Math.hypot(newest.x - sampled.x, newest.y - sampled.y) : 0;
        if (lag > maxLag) maxLag = lag;
      }
      if (dx !== 0 || dy !== 0) view.node.setPosition(sampled.x, sampled.y, current.z);
      let changed = false;
      // 朝向跟着**这一帧真的动了多少**走：站着不动时位移为 0，保持上一次朝向 ——
      // 旧口径拿「到目标的剩余差量」定朝向，追上之后会剩几像素的残差把人转得乱转
      if (Math.abs(dx) + Math.abs(dy) > 0.5) {
        const direction = getDirectionByVector(new Vec2(dx, dy));
        if (direction !== view.direction) {
          view.direction = direction;
          changed = true;
        }
      }
      // 走 / 站取采样结果（= 后一条快照的移动标记，那是他客户端的真实意图），
      // 不看插值有没有走完（走完与否是渲染时刻的问题，不是意图的问题）
      const action = sampled.moving ? ACTION.WALK : ACTION.STAND;
      if (action !== view.action) {
        view.action = action;
        changed = true;
      }
      // 只在真的变了才切：play 里的 crossFade 会把动画从头重启，每帧调等于永远停在第一帧
      if (changed) view.appearance.play(view.action, view.direction);
    }
    NetDiagnostics.noteInterpolation(maxLag);
  }

  /** 清空所有远端玩家（切换地图时调用，与怪物 / 掉落物同一口径） */
  static reset(): void {
    // 同上：babel loose 下 `[...keys()]` 只剩迭代器本身，清不干净（#471）
    for (const accountId of Array.from(this.others.keys())) this.remove(accountId);
  }

  //#region 内部：增删与节点构建

  private static upsert(entry: PlayerEntry, t: number): void {
    let view = this.others.get(entry.a);
    if (!view) {
      view = this.create(entry, t);
      this.others.set(entry.a, view);
    }
    // 位置压进缓冲（#769）：t 是帧的服务端时刻，不是本地收帧时刻 —— 后者会把网络抖动
    // 直接算成「这两帧隔了很久」，插值速度跟着抖
    view.positions.push(t, entry.x, entry.y, entry.mv);
    // 身份 / 帮会 / 队伍（#389/#399）：关系判定的输入变了就重算一次 —— 入帮 / 退帮 / 组队 /
    // 退队都会在这里体现（身份与帮会是服务端 5s 懒刷新，队伍是变化即推）
    const guildId = entry.g ?? "";
    const partyId = entry.p ?? "";
    if (
      view.roleId !== (entry.r ?? "") ||
      view.guildId !== guildId ||
      view.partyId !== partyId ||
      view.name !== entry.n
    ) {
      view.roleId = entry.r ?? "";
      view.guildId = guildId;
      view.guildName = entry.gn ?? "";
      view.partyId = partyId;
      if (view.name !== entry.n) {
        view.name = entry.n;
        const label = view.nameLabel.getComponent(Label);
        if (label) label.string = entry.n;
      }
      this.refreshRelation(view);
    }
    const appearance = entry.ap ?? DEFAULT_APPEARANCE;
    const key = appearanceKey(appearance);
    if (key !== view.appearanceKey) {
      // 换装（#383）：按新外观重新装配，动作 / 朝向沿用当前值 —— 不打断正在走的人
      view.appearanceKey = key;
      view.source = toOutSource(appearance);
      view.appearance.updateOutShow(view.source, view.action, view.direction);
    }
    if (view.hp !== entry.hp || view.maxHp !== entry.m) {
      view.hp = entry.hp;
      view.maxHp = entry.m;
      this.refreshHead(view);
    }
  }

  private static remove(accountId: string): void {
    const view = this.others.get(accountId);
    if (!view) return;
    this.others.delete(accountId);
    if (isValid(view.node)) view.node.destroy();
  }

  /**
   * 演一条远端玩家的动作事件（#693）：攻击 / 技能动画 + 技能特效
   *
   * - 动画：按技能配置的 action 走 `playRemoteAction`（一次性，播完自动续播走 / 站）；
   * - 朝向：带 targetId 且目标怪还在场上时，面向目标（打向哪就面向哪）；取不到保持当前朝向；
   * - 特效：配置带 effect 就播（落点 = 目标怪物节点，取不到时 EffectManager 自己退回释放者身上）；
   * - 静默降级：技能配置查不到（快照落后 / 技能被删）、外观缺动作段时跳过 —— 演不出可以接受，
   *   报错不行。人不在场上（动作到之前他换图 / 掉线了）同样跳过。
   */
  private static playAction(action: PlayerActionEntry): void {
    const view = this.others.get(action.a);
    if (!view || !isValid(view.node)) return;
    const config = findSkillConfig(action.s);
    if (!config) return;
    const target = action.t ? MonsterManager.nodeOf(action.t) : null;
    let direction = view.direction;
    if (target && isValid(target)) {
      const from = view.node.getWorldPosition();
      const to = target.getWorldPosition();
      direction = getDirectionByVector(new Vec2(to.x - from.x, to.y - from.y));
    }
    view.appearance.playRemoteAction(config.action, direction);
    // 特效：五槽位（#1656）按同一朝向取偏移；没有槽位时回落旧版单特效
    EffectManager.play(config, view.node, target && isValid(target) ? target : null, { speedRate: defaultRoleSpeedRate }, direction);
  }

  private static create(entry: PlayerEntry, t: number): OtherPlayerView {
    /** 宿主节点（几何与主角一致：锚点 (0.5, 0)、roleBody 同尺寸，原点在脚底 —— 互见的坐标才有可比性） */
    const node = new Node(`other_player_${entry.a}`);
    const transform = node.addComponent(UITransform);
    transform.setContentSize(roleBody.size);
    transform.setAnchorPoint(0.5, 0);
    node.setPosition(entry.x, entry.y);
    const appearance = entry.ap ?? DEFAULT_APPEARANCE;
    // 外观装配与主角同一份代码（#383）：衣服 / 武器两个子节点由它在构造函数里挂到宿主上。
    // 攻击完成的回调给空实现 —— 远端玩家的攻击锁在逻辑层不存在（#693 起动作动画照播，
    // 但那只是演出，FINISHED 续播走 / 站由外观自己完成，宿主不需要解锁回调）。
    const roleAppearance = new RoleAppearance(node, () => {});
    const source = toOutSource(appearance);
    roleAppearance.updateOutShow(source, ACTION.STAND, DIRECTION.DOWN);
    /** 角色名称（颜色由关系决定，先按「同地图」建，随后 refreshRelation 上色） */
    const layout = roleShowLayout.name;
    const nameLabel = UiHelper.createLabel("role_name", entry.n, layout.color, layout.fontSize, layout.position, layout.size);
    node.addChild(nameLabel);
    /** 头顶信息栏（血条 + 血量文字；军衔红字按 0 建立占位，远端玩家的军衔不随互见帧下发，恒为空行） */
    node.addChild(GameUiHelper.createHead("other_head", 1, 1, 0));
    LayerManager.addToGameLayer(node);
    // 位置缓冲（#769）：建节点时先压入第一条快照，节点直接站在广播位置上 ——
    // 缓冲非空，第一帧 tick 就有东西可采样，不会出现「刚看见的人停在原点」
    const positions = new SnapshotInterpolator(
      networkConfig.realtime.interpolation.bufferSize,
      networkConfig.realtime.interpolation.maxExtrapolate,
    );
    positions.push(t, entry.x, entry.y, entry.mv);
    const view: OtherPlayerView = {
      node,
      accountId: entry.a,
      appearance: roleAppearance,
      source,
      appearanceKey: appearanceKey(appearance),
      nameLabel,
      name: entry.n,
      roleId: entry.r ?? "",
      guildId: entry.g ?? "",
      guildName: entry.gn ?? "",
      partyId: entry.p ?? "",
      relation: RELATION.MAP,
      positions,
      hp: 1,
      maxHp: 1,
      direction: DIRECTION.DOWN,
      action: ACTION.STAND,
    };
    this.refreshRelation(view);
    return view;
  }

  /** 重算一个人的关系并上色（新建时 / 身份与帮会变化时） */
  private static refreshRelation(view: OtherPlayerView): void {
    if (!isValid(view.node)) return;
    const relation = this.relationOf(view);
    view.relation = relation;
    const label = view.nameLabel.getComponent(Label);
    if (label) label.color = getRelationColor(relation);
  }

  /** 我与一名远端玩家的关系（唯一判定入口在 configs/social；互见帧里的人必然同图） */
  private static relationOf(view: OtherPlayerView): RelationKind {
    return resolveRelation(
      SocialStore.relationSelf(),
      { roleId: view.roleId, guildId: view.guildId, partyId: view.partyId },
      true,
    );
  }

  /**
   * 订阅社交快照与队伍快照（懒注册一次）
   *
   * 快照一到 / 一变（加好友、标敌人、入帮退帮、组队退队）就重刷全部名字颜色 ——
   * 视野里的人不会重新进图，不主动刷的话要等他走开再回来才看得见新颜色。
   */
  private static watchSocial(): void {
    if (this.watching) return;
    this.watching = true;
    SocialStore.onChange(() => this.applyRelations());
    // 队伍变化（#399）同样要重刷：刚组队的人名字要立刻变金、退队要立刻变回
    PartyStore.onChange(() => this.applyRelations());
    // 顺手触发一次拉取：还没拉过时是请求，拉过了是空操作
    SocialStore.ensure();
  }

  /** 刷新头顶血条（取件口径与 RoleDisplay.updateHead 成对：role_hp_bar / role_hp_text） */
  private static refreshHead(view: OtherPlayerView): void {
    const head = view.node.getChildByName("other_head");
    if (!head) return;
    const ratio = view.maxHp > 0 ? Math.max(0, Math.min(1, view.hp / view.maxHp)) : 0;
    const hpBar = head.getChildByName("role_hp_bar")?.getComponent(ProgressBar);
    if (hpBar) hpBar.progress = ratio;
    const hpText = head.getChildByName("role_hp_text")?.getComponent(Label);
    if (hpText) hpText.string = `${view.hp} / ${view.maxHp}`;
  }

  //#endregion
}
