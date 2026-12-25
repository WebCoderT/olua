import { plainPoint, plainPoint3, engineVec2, engineVec3 } from "../utils/map/MapPointMath";
import { CircleCollider2D, isValid, Label, Node, UITransform, Vec2, Vec3 } from "cc";
import { networkConfig } from "../../configs/network";
import { defaultRoleSpeedRate, roleBody } from "../../configs/role";
import { RELATION, RelationKind, getRelationColor, resolveRelation } from "../../configs/social";
import { ACTION, DIRECTION } from "../../types/animation";
import { SEX } from "../../types/role";
import { SkillTargetType } from "../../types/skill";
import { findSkillConfig } from "../../configs/skill";
import { statuses, toSkillEffect } from "../../configs/game-config";
import RoleAppearance, { RoleOutSource } from "../components/role/RoleAppearance";
import RoleParts from "../components/role/RoleParts";
import RoleDisplay from "../components/role/RoleDisplay";
import EffectManager, { EffectPlayableConfig } from "./EffectManager";
import LayerManager from "./LayerManager";
import ActorYSort from "./ActorYSort";
import MonsterManager from "./MonsterManager";
import GameUiHelper from "../helpers/GameUiHelper";
import { getDirectionByVector } from "../utils/battle/BattleMath";
import { getHitWindowId } from "../utils/input/Pointer";
import { getDirectionIndex, skillActionSpeedOf } from "../../configs/animation";
import NetDiagnostics from "../utils/net/NetDiagnostics";
import ServerClock from "../utils/net/ServerClock";
import SocialStore from "./SocialStore";
import PartyStore from "./PartyStore";
import SnapshotInterpolator from "./SnapshotInterpolator";
import { nonNegativeInt } from "./role-level-text";
import StatusEffectLayer from "./StatusEffectLayer";
import type { NobleEffectLike, PlayerActionEntry, PlayerAppearance, PlayerEntry, PlayerHitEntry, PlayersFrame } from "../utils/net/CombatChannel";

/**
 * 互见帧没带外观时的兜底（#383）：旧服务端不发 appearance 字段，
 * 按「男性、没穿没拿」拼一个 —— 至少是一具完整身体，不是空白
 */
const DEFAULT_APPEARANCE: PlayerAppearance = { sx: SEX.BOY, c: "", w: "", f: "", ti: 0, rk: 0, ne: null, st: [] };

/** 远端玩家贵族常驻特效的保留槽位（与主角 StatusManager 的保留键同款式） */
const NOBLE_SLOT = "__noble_effect";

/** 动作事件延迟播放的上限（#1981）：迟到超过它的出手不补播（补播 = 凭空多一次出手） */
const MAX_ACTION_DELAY_MS = 500;
/** 对齐下限（#1981）：预计等待 ≤ 它就算「已到渲染时刻」，立即播 —— 不值得为十几毫秒起一个定时器 */
const ACTION_ALIGN_MIN_DELAY_MS = 16;

/**
 * 单个远端视图的身上特效上限（#1978 护栏）
 *
 * 状态清单来自服务端（快照 + 贵族虚拟状态），正常玩法远到不了这个数；封顶是为了
 * 「一个客户端被塞了一屏特效」这种极端情况不至于把渲染拖死 —— 超出的状态照常算，
 * 只是身上不播。上限取一个「同一角色身上可见特效」的合理上界。
 */
const MAX_REMOTE_EFFECTS = 8;

/**
 * 互见帧的外观 -> RoleAppearance 的装配数据
 *
 * 协议里「没穿」用空串（跨语言最省事的缺省），客户端主角的装备槽用 `{ id } | null` 表示
 * （#816：槽位会带绑定与溯源，但**远端玩家只要外观**，这份元数据在互见帧里根本不下发），
 * 在这里转一次；速度倍率取角色默认值 —— 远端玩家的属性不随互见帧下发，
 * 而 speedRate 只影响动画时长（走动快慢的观感），用默认值反而让所有远端玩家的步频一致。
 */
function toOutSource(appearance: PlayerAppearance): RoleOutSource {
  const worn = (id: string) => (id ? { id } : null);
  return {
    sex: appearance.sx as SEX,
    equipments: { cloth: worn(appearance.c), weapon: worn(appearance.w) },
    fashionCloth: appearance.f || null,
    // 步频跟真身一致（#1981）：互见帧带 sr（存档 data.speedRate 原样转发），坏值回落默认 ——
    // 恒用默认值的话动画步频与节点真实位移对不上，看着就是滑步
    speedRate: sanitizeSpeedRate(appearance.sr),
  };
}

/**
 * 清洗互见帧带下来的速度倍率（#1981）：只留正的有限数，缺键的动作补默认表
 *
 * 动画装载按动作逐段读倍率（AnimationHelper），缺键那段会按 1 兜 —— 把默认表垫底，
 * 只覆写互见帧里合法的键，行为与主角「逐动作取 `role.speedRate[action] ?? 1`」同口径。
 */
function sanitizeSpeedRate(raw: Record<string, number> | undefined): typeof defaultRoleSpeedRate {
  const rate: typeof defaultRoleSpeedRate = { ...defaultRoleSpeedRate };
  if (!raw) return rate;
  for (const key of Object.keys(raw)) {
    const num = Number(raw[key]);
    if (Number.isFinite(num) && num > 0) (rate as Record<string, number>)[key] = num;
  }
  return rate;
}

/**
 * 互见帧的等级三件套 → 视图字段（#2131）
 *
 * 夹脏值与 `ui/core/role-level-text.ts` 同一套（`nonNegativeInt`），累计等级不小于当前等级 ——
 * 与显示串的归一（那里也取 max）一致，免得面板出现「3转3级[1级]」这种倒挂。
 * 旧服务端不带这三个字段：全按 0 / 1 / 1，面板显示「0转1级[1级]」。
 */
function levelsOf(entry: PlayerEntry): { reborn: number; level: number; totalLevel: number } {
  const reborn = nonNegativeInt(entry.rb);
  const level = Math.max(1, nonNegativeInt(entry.lv));
  return { reborn, level, totalLevel: Math.max(level, nonNegativeInt(entry.tl)) };
}

/**
 * 外观比较键（「要不要整份重新装配」的判据；字段缩写见 #768）
 *
 * **必须与服务端 `PlayerPresenceService.appearanceKey` 同口径**（#2133）：服务端的增量判据
 * 是全字段（`sx|c|w|f|ti|rk|ne|st`），这边只比衣服 / 武器 / 时装的话，服务端判「外观变了」
 * 而客户端判「没变」—— 挂 buff、换贵族档、换称号 / 军衔的条目会被静默丢掉，表现为
 * 「别人放的金刚护体，只有后来进图的人才看得见」。`sr` 只影响步频，同样跟着重装配。
 */
function appearanceKey(appearance: PlayerAppearance): string {
  const noble = appearance.ne ? `${appearance.ne.id}|${appearance.ne.resource}|${appearance.ne.playMode}` : "-";
  // 步频按 key 排序拼串：同一个 `sr` 对象两次 JSON 序列化的键序未必一致，
  // 直接序列化会算成「变了」→ 白重装配一次（动画被打断）
  const speed = appearance.sr
    ? Object.keys(appearance.sr)
        .sort()
        .map((key) => `${key}:${appearance.sr![key]}`)
        .join(",")
    : "-";
  return [
    appearance.sx,
    appearance.c,
    appearance.w,
    appearance.f,
    appearance.ti ?? 0,
    appearance.rk ?? 0,
    noble,
    // 旧服务端可能不带 `st` / 形状坏掉：按空清单处理（与 `applyAppearance` 的 Array.isArray 同口径）
    Array.isArray(appearance.st) ? appearance.st.join(",") : "",
    speed,
  ].join("|");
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
  /**
   * 等级三件套（#2131：点人选中后的信息面板）
   *
   * 转生次数 / 当前等级 / 累计等级，来自互见帧（服务端从在场角色取，不信对方自报）。
   * 默认 `0 / 1 / 1`：旧服务端不带这三个字段时，面板显示「0转1级[1级]」而不是 NaN。
   */
  reborn: number;
  level: number;
  totalLevel: number;
  /**
   * 广播帧声明的朝向（#1978：`d` 字段，上报者的意图）
   *
   * 非空时**优先于位移差量**：差量是观看者各自的猜测，斜向分量 / 静止瞬间都会猜歪；
   * 空串 = 旧服务端没带，回落差量自算（老行为）。
   */
  netDir: string;
  /** 当前朝向（广播方向优先；差量兜底） */
  direction: DIRECTION;
  /** 当前动作（走 / 站） */
  action: ACTION;
  /** 身上特效挂载层（#1978：与主角 StatusManager 同一份装载 / 跟随 / 朝向代码） */
  effects: StatusEffectLayer;
  /** 当前身上特效对应的状态 id（差集算增删） */
  statusIds: string[];
  /** 死亡标记（#1981：hp 跨 0 演出，死亡动画播完停最后一帧直到复活） */
  dead: boolean;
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
 * 远端玩家的面板数据（#2131：点人选中后的信息面板）
 *
 * 只读快照，每帧现取（`infoOfNode`）—— 血量 / 等级都会随互见帧变，缓存一份只会显示旧值。
 */
export interface RemotePlayerInfo {
  accountId: string;
  name: string;
  hp: number;
  maxHp: number;
  reborn: number;
  level: number;
  totalLevel: number;
  /** 性别（互见帧不带职业，面板头像按性别取默认图） */
  sex: SEX;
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
      if (label) label["color"] = getRelationColor(relation);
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
      if (dx !== 0 || dy !== 0) view.node["setPosition"](sampled.x, sampled.y, current.z);
      let changed = false;
      // 朝向（#1978）：广播声明优先 —— 上报者自己说面对哪，各观看者看到的是同一个方向；
      // 空串（旧服务端）才回落差量自算：跟着**这一帧真的动了多少**走，站着不动保持不动 ——
      // 旧口径拿「到目标的剩余差量」定朝向，追上之后会剩几像素的残差把人转得乱转
      if (view.netDir) {
        const direction = view.netDir as DIRECTION;
        if (direction !== view.direction) {
          view.direction = direction;
          changed = true;
        }
      } else if (Math.abs(dx) + Math.abs(dy) > 0.5) {
        const direction = getDirectionByVector(engineVec2(plainPoint(dx, dy)));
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
      // 身上特效跟随（挂点按当前朝向取 8 向偏移，与主角同一份代码）
      view.effects.tick();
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
    // 位置压进缓冲（#769）：时间取**条目级 ts**（#1985，上报时刻）优先于帧级 t（广播时刻）——
    // 坐标是对方最多一拍前上报的，拿广播时刻回放等于把旧位置当新位置，转向 / 急停会沿
    // 错误时间轴走。旧服务端没带 ts（缺省 undefined）回落帧级 t，老行为。
    view.positions.push(this.snapshotTime(entry, t), entry.x, entry.y, entry.mv);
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
    // 广播方向（#1978）：上报者声明的意图，tick 里优先于位移差量
    view.netDir = typeof entry.d === "string" ? entry.d : "";
    const appearance = entry.ap ?? DEFAULT_APPEARANCE;
    const key = appearanceKey(appearance);
    if (key !== view.appearanceKey) {
      // 换装 / 换外显（#383，#1978 扩到名牌 / 军衔 / 特效 / 状态）：整份重新装配，
      // 动作 / 朝向沿用当前值 —— 不打断正在走的人
      view.appearanceKey = key;
      this.applyAppearance(view, appearance);
    }
    if (view.hp !== entry.hp || view.maxHp !== entry.m) {
      view.hp = entry.hp;
      view.maxHp = entry.m;
      this.refreshHead(view);
    }
    // 等级（#2131）：升级 / 转生时服务端随增量重发一条，这里顺着更新 —— 面板每帧读 view，
    // 不重新解帧就不会知道对方又升了一级
    const levels = levelsOf(entry);
    view.reborn = levels.reborn;
    view.level = levels.level;
    view.totalLevel = levels.totalLevel;
    // 死亡 / 复活演出（#1981）：hp 跨 0 与血量入账同一帧播 —— 死亡动画播完停最后一帧
    // （RoleAppearance 的 dead 标记冻结一切动作切换），血量回正复活起身。
    // 权威血量在服务端（markHp 随怪物命中即时回填在场表），互见帧的 hp 就是那一份。
    if (entry.hp <= 0 && !view.dead) {
      view.dead = true;
      view.appearance.die(view.direction);
    } else if (entry.hp > 0 && view.dead) {
      view.dead = false;
      view.appearance.revive();
    }
  }

  private static remove(accountId: string): void {
    const view = this.others.get(accountId);
    if (!view) return;
    this.others.delete(accountId);
    // 身上特效节点挂在特效层而不是宿主下（与主角同口径），必须显式摘除
    view.effects.destroyAll();
    if (isValid(view.node)) view.node.destroy();
  }

  /**
   * 演一条远端玩家的动作事件（#693）：攻击 / 技能动画 + 技能特效
   *
   * - 动画：按技能配置的 action 走 `playRemoteAction`（一次性，播完自动续播走 / 站）；
   * - 朝向：带 targetId 且目标怪还在场上时，面向目标（打向哪就面向哪）；取不到保持当前朝向；
   * - 特效**两条都播**（#1742 / #2117）：动作伴随特效贴他自己身上、目标伴随特效贴目标或落点 ——
   *   与本地出手（`SkillManager.tryCast` 里连着调 `play` + `playTarget`）同一份效果集，
   *   少一条就会出现「A 放了技能、B 屏幕上什么都没有」（火雨 / 地钉 / 基础道术的特效全在目标侧）；
   * - 静默降级：技能配置查不到（快照落后 / 技能被删）、外观缺动作段时跳过 —— 演不出可以接受，
   *   报错不行。人不在场上（动作到之前他换图 / 掉线了）同样跳过。
   */
  private static playAction(action: PlayerActionEntry): void {
    const view = this.others.get(action.a);
    if (!view || !isValid(view.node)) return;
    const config = findSkillConfig(action.s);
    if (!config) return;
    const target = this.targetNodeOf(action.t);
    let direction = view.direction;
    if (target && isValid(target)) {
      const from = view.node.getWorldPosition();
      const to = target.getWorldPosition();
      direction = getDirectionByVector(engineVec2(plainPoint(to.x - from.x, to.y - from.y)));
    }
    // 时间戳对齐（#1981）：出手动画等到「施法时刻 + 渲染延迟」对应的本地时刻再播 ——
    // 与位置插值同一条时间轴（服务端钟 − renderDelay 是观看者的「现在」），出手与站位对得上。
    // 旧服务端没带 ts（undefined → NaN）时立即播（老行为）；迟到超过上限的事件不补播
    // （补播只会让画面里凭空多一次出手，丢就丢了）。
    const due = action.ts + networkConfig.realtime.interpolation.renderDelay - ServerClock.now();
    if (Number.isFinite(due) && due > ACTION_ALIGN_MIN_DELAY_MS) {
      if (due > MAX_ACTION_DELAY_MS) return;
      setTimeout(() => {
        // 延迟期间人可能已经离场 / 换图：节点失效就不再演
        if (!isValid(view.node)) return;
        this.playActionNow(view, config, direction, action);
      }, due);
      return;
    }
    this.playActionNow(view, config, direction, action);
  }

  /** 按已算好的朝向播出手动画与两条特效（playAction 的落地点，延迟路径与立即路径共用） */
  private static playActionNow(view: OtherPlayerView, config: ReturnType<typeof findSkillConfig> & object, direction: DIRECTION, action: PlayerActionEntry): void {
    // 动作速度（#2389）：按服务端广播的技能等级取同一份技能配置的档位；旧服务端没带等级 = 继承基础倍率
    const actionSpeed = action.l && action.l >= 1 ? skillActionSpeedOf(config, action.l) : 0;
    view.appearance.playRemoteAction(config.action, direction, actionSpeed);
    // 动作伴随特效（#1742）：永远贴施法者，按同一朝向取 8 方向偏移；步频随互见帧（#1981）
    const actor = { speedRate: view.source.speedRate };
    EffectManager.play(config, view.node, actor, direction, actionSpeed);
    // 目标伴随特效（#2117）：技能配了 `target_effect_id` 才有 —— 不补这一条，配置「只有目标
    // 特效」的技能（火雨 / 地钉 / 基础道术）在别人屏幕上一点特效都看不到
    const point = this.targetEffectPointOf(config, action);
    if (point) EffectManager.playTargetAt(config, point, actor, actionSpeed);
  }

  /**
   * 目标伴随特效的落点（#2117）
   *
   * - **单体**（`targetType = 1`）：优先用自己场上的目标节点 —— 它是本地插值出来的位置，
   *   与实际画在屏幕上的那只怪 / 那个人完全对齐（服务端坐标带渲染延迟，会贴在目标前面一点点）；
   *   节点不在（已倒下被清 / 在 AOI 外 / 老服务端没带 `t`）才回落服务端下发的坐标。
   *   `t` 对怪物是实例 id、对玩家是账号（#2119）：两条都要问 —— 只问怪物的话，
   *   **打人的闪电在旁观者与受害者屏幕上永远不出现**（#2121 修的就是这一条）；
   * - **区域 / 群体**（0 / 2）：只能用服务端下发的落点 —— 帧里的 `t` 是「最近的那只怪」，
   *   拿它当特效位置会把火雨砸到旁边某一只怪身上（与本地出手的 `groundPoint` 不是一回事）；
   * - 两个都没有 = 这一发没有落点（状态型技能：特效贴自己，不带落点）→ 不播。
   */
  private static targetEffectPointOf(config: EffectPlayableConfig, action: PlayerActionEntry): Vec3 | null {
    if (config.targetType === SkillTargetType.SINGLE) {
      const target = this.targetNodeOf(action.t);
      if (target && isValid(target)) return target.getWorldPosition();
    }
    if (typeof action.x === "number" && typeof action.y === "number" && Number.isFinite(action.x) && Number.isFinite(action.y)) {
      return engineVec3(plainPoint3(action.x, action.y, 0));
    }
    return null;
  }

  /**
   * `action.t` → 本地节点（#2121）
   *
   * `t` 的语义是「目标标识」（#2119）：先当怪物实例 id 找，找不到再当玩家账号找。
   * 朝向与目标特效**必须共用这一个出口** —— 分开写就会出现「闪电贴对了人，
   * 施法者却还朝着上一只怪」这种只在打架时才看得出来的错。
   */
  private static targetNodeOf(id: string | undefined): Node | null {
    if (!id) return null;
    return MonsterManager.nodeOf(id) ?? OtherPlayerManager.nodeOfAccount(id);
  }

  /**
   * 远端玩家被怪物命中（#1981）：播一次性受击动画
   *
   * monster-ai 帧的 `hits` 本来就广播给全图（MonsterManager 只喂了主角），这里把别人的
   * 那一份接过来 —— 与主角同一套「施法 / 死亡不播，其余抖一下不打断」的优先级规则
   * （RoleAppearance.playInjured）。死亡期间不播（人已经躺下了）。
   */
  static playInjuredFor(accountId: string): void {
    const view = this.others.get(accountId);
    if (!view || !isValid(view.node) || view.dead) return;
    view.appearance.playInjured(view.direction);
  }

  /**
   * 获取以 position 命中到的远端玩家节点（#2119：点人选中 / 左键开打）
   *
   * 判据与 `MonsterManager.getClickedMonster` 逐字同一套（`UITransform.hitTest` + 当前窗口 id）：
   * 点怪与点人不能是两把尺子，否则会出现「怪好点、人点不到」这种说不清的手感差异。
   */
  static getClickedPlayer(position: Vec2): Node | null {
    for (const view of this.others.values()) {
      const node = view.node;
      if (!isValid(node)) continue;
      const transform = node.getComponent(UITransform);
      if (transform && transform.hitTest(position, getHitWindowId())) return node;
    }
    return null;
  }

  /**
   * 节点 → 账号（#2119 PVP 的目标反查）
   *
   * 点选 / 命中测试拿到的都是**节点**（`getWorldColliderRect` 的宿主），而 `cast` 要的是
   * 账号 id（服务端只认自己发过的那个）。往上找父节点是为了容错：命中落在外观的子节点上
   * 时也应该认得出这是谁（子节点的 collider 目前不存在，但别把判据写成「必须等于宿主」）。
   */
  static accountIdOfNode(node: Node | null): string | null {
    if (!node || !isValid(node)) return null;
    let cursor: Node | null = node;
    while (cursor) {
      for (const [accountId, view] of this.others) {
        if (view.node === cursor) return accountId;
      }
      cursor = cursor.parent;
    }
    return null;
  }

  /**
   * 这个远端玩家此刻能不能当目标（#2119）
   *
   * 与 `MonsterManager.getMonsterData(node).hp > 0` 对齐：节点有效 + 没倒下。
   * `AutoBattle.isTargetAlive` 走这里 —— 否则「点人快速攻击」会被当成目标已死而立刻放弃。
   */
  static isAliveNode(node: Node | null): boolean {
    const accountId = this.accountIdOfNode(node);
    if (!accountId) return false;
    const view = this.others.get(accountId);
    return !!view && isValid(view.node) && !view.dead && view.hp > 0;
  }

  /**
   * 节点的面板数据（#2131：点人选中后的人物信息面板）
   *
   * 与 `accountIdOfNode` 一样的反查路径（命中落在子节点上也认得出），返回面板渲染需要的
   * 那一份**演出数据**（名字 / 血量 / 等级三件套 / 性别）。`null` = 这个节点不是在场的远端玩家。
   *
   * 面板每帧调它：只查一次 Map，不遍历、不查库 —— 与主角面板读 `MonsterManager.getMonsterData`
   * 的开销同一档。
   */
  static infoOfNode(node: Node | null): RemotePlayerInfo | null {
    const accountId = this.accountIdOfNode(node);
    if (!accountId) return null;
    const view = this.others.get(accountId);
    if (!view || !isValid(view.node)) return null;
    return {
      accountId,
      name: view.name,
      hp: view.hp,
      maxHp: view.maxHp,
      reborn: view.reborn,
      level: view.level,
      totalLevel: view.totalLevel,
      // 互见帧只带性别、不带职业（#2131 暂时放置）：面板头像按性别取默认头像，
      // 重开条件 = 互见帧补 `oc` 字段后改用真实职业头像
      sex: view.source.sex,
    };
  }

  /**
   * 账号 → 节点（#2121：PVP 目标特效的落点）
   *
   * 出手动作帧里的 `t` 对怪物是实例 id、对玩家是**账号**（#2119 的语义扩展）。观看别人
   * 打人时，单体目标特效优先贴在自己场上这个人的节点上（本地插值位置，与画在屏幕上的
   * 那个人完全对齐）；节点不在（AOI 外 / 刚进出图）由调用方回落服务端下发的坐标。
   *
   * 自己的账号不在 `others` 里 —— 调用方拿自己的账号来查会拿到 null，那是预期行为。
   */
  static nodeOfAccount(accountId: string): Node | null {
    const view = this.others.get(accountId);
    return view && isValid(view.node) ? view.node : null;
  }

  /**
   * 别的玩家被玩家命中（#2119 PVP）：受击动作 + 头顶飘字
   *
   * 血条不在这里改 —— 权威血量由服务端的 `markHp` 回填在场表，互见帧一到
   * `upsert` 自己会刷。这里只做「被打到」的即时反馈（与怪物命中那一份同一条表现纪律：
   * 施法 / 死亡期间不播受击动作，见 `RoleAppearance.playInjured`）。
   */
  static playPvpHit(hit: PlayerHitEntry): void {
    this.playInjuredFor(hit.a);
    const view = this.others.get(hit.a);
    if (!view || !isValid(view.node) || hit.d <= 0) return;
    GameUiHelper.showDamageText(view.node, hit.d);
  }

  /**
   * 位置快照的时间戳（#1985）：条目级 `ts`（上报时刻）优先，缺省回落帧级 `t`（旧服务端）
   *
   * `create` 与 `upsert` 两处压缓冲共用——同一份条目两条路（首见 / 更新）必须同一时间域。
   */
  private static snapshotTime(entry: PlayerEntry, t: number): number {
    return typeof entry.ts === "number" ? entry.ts : t;
  }

  private static create(entry: PlayerEntry, t: number): OtherPlayerView {
    // #2174：远端玩家与主角**共用同一份 BasicRole.prefab**（裸模/名字/头顶栏/衣服武器/刚体/
    // 碰撞圆全烘在 prefab）。远端只填互见数据，不跑主角逻辑 —— 禁用取回的 RoleDisplay 组件。
    const { node, display } = RoleParts.spawnCharacter();
    node.name = `other_player_${entry.a}`;
    display.enabled = false;
    node["setPosition"](entry.x, entry.y);
    // PVP 命中盒（#2119）：远端不跑刚体/移动逻辑（display 已禁用），但保留 CircleCollider2D
    // 供 canAttackTarget 取 worldAABB —— 半径/偏移与主角同一份 roleBody 配置。
    const collider = node.addComponent(CircleCollider2D);
    collider.radius = roleBody.colliderRadius;
    collider.offset = roleBody.colliderOffset;
    const appearance = entry.ap ?? DEFAULT_APPEARANCE;
    // prefab 里的子件引用（不重建节点，只填数据）
    const nameLabel = display.nameLabel!;
    // #2178：headHost() 兼容 prefab 的两种结构（role_head 容器 / 子件平铺根节点），不碰任何 UI 节点
    const head = display.headHost();
    // 角色名称（颜色由关系决定，先按「同地图」建，随后 refreshRelation 上色）
    const nameComp = nameLabel.getComponent(Label);
    if (nameComp) nameComp.string = entry.n;
    // 头顶栏：军衔红字按外观带下来的阶数填；血条底槽与填充已烘在 BasicRole.prefab
    const rankComp = head.getChildByName("role_rank")?.getComponent(Label);
    if (rankComp) rankComp.string = GameUiHelper.getRankHeadText(appearance.rk ?? 0);
    if (display.hpFill) display.hpFill.fillRange = 1;
    GameUiHelper.reflowHead(head);
    // 外观装配：衣服/武器节点来自 prefab，攻击完成回调空实现（远端无攻击锁）
    const roleAppearance = new RoleAppearance(display.clothNode!, display.weaponNode!, () => {});
    /** 名牌与身上特效（#1978）：与主角同一份装配代码（mountTitleShow / StatusEffectLayer） */
    GameUiHelper.mountTitleShow(head, appearance.ti ?? 0);
    LayerManager.addToActorSortLayer(node);
    ActorYSort.register(node, 0, "other");
    // 外观动画**入场景之后**再装载（#588 同一个 Cocos 3.8.7 坑，见 MonsterManager.spawn 注释）：
    // 在「还没挂进场景」的节点上 play，state 建得出来，但节点启用后不会自动恢复 ——
    // Sprite.spriteFrame 一直是 null，**站着不动的远端玩家整具身体空白**（名字 / 称号 / 军衔 /
    // 血条是独立节点，照常显示），只有等他动一下触发动作切换才「突然出现」。
    // 主角 RoleDisplay 就是 createBody → addToGameLayer → init()(updateOutShow) 的顺序，这里与它逐行对齐。
    const source = toOutSource(appearance);
    roleAppearance.updateOutShow(source, ACTION.STAND, DIRECTION.DOWN);
    // 位置缓冲（#769）：建节点时先压入第一条快照，节点直接站在广播位置上 ——
    // 缓冲非空，第一帧 tick 就有东西可采样，不会出现「刚看见的人停在原点」。
    // 时间与 upsert 同口径：条目级 ts（上报时刻）优先（#1985），旧服务端回落帧级 t。
    const positions = new SnapshotInterpolator(
      networkConfig.realtime.interpolation.bufferSize,
      networkConfig.realtime.interpolation.maxExtrapolate,
    );
    positions.push(this.snapshotTime(entry, t), entry.x, entry.y, entry.mv);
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
      ...levelsOf(entry),
      netDir: "",
      direction: DIRECTION.DOWN,
      action: ACTION.STAND,
      effects: new StatusEffectLayer(node, () => 0),
      statusIds: [],
      dead: false,
    };
    // 朝向读取器在 view 建好之后接上（applyAppearance 挂特效要用它取偏移）
    view.effects.setFacingProvider(() => getDirectionIndex(view.direction));
    // 首见就把外观带下来的名牌 / 军衔 / 特效摆上（upsert 的外观判据靠 key 变化，首见 key 相同不会触发）
    this.applyAppearance(view, appearance);
    this.refreshRelation(view);
    return view;
  }

  /**
   * 按外观整份装配「身体之外」的外显（#1978）
   *
   * - 换装（衣服 / 武器 / 时装）：走 RoleAppearance（与主角同一份装配逻辑）；
   * - 军衔红字：就地改字（头部容器里 name = role_rank 的那行）；
   * - 名牌动画：mountTitleShow（先摘旧再挂新，与主角同一份共享件）；
   * - 身上特效：贵族常驻（NOBLE_SLOT）+ 状态特效按 id 差集增删（与主角 applyFromServer
   *   同一份数据源 —— 服务端快照）。
   *
   * 配置查不到（快照落后 / 状态被删 / 特效被删）安静跳过：演不出可以接受，报错不行。
   */
  private static applyAppearance(view: OtherPlayerView, appearance: PlayerAppearance): void {
    view.source = toOutSource(appearance);
    view.appearance.updateOutShow(view.source, view.action, view.direction);
    // #2178：优先取 role_head 容器（老 prefab），没有就用节点自身（新 prefab 子件平铺）
    const head = view.node.getComponent(RoleDisplay)?.headHost() ?? view.node.getChildByName("role_head");
    if (head && isValid(head)) {
      const rankLabel = head.getChildByName("role_rank")?.getComponent(Label);
      if (rankLabel) rankLabel.string = GameUiHelper.getRankHeadText(appearance.rk ?? 0);
      GameUiHelper.mountTitleShow(head, appearance.ti ?? 0);
    }
    // 贵族常驻特效（#1957 发放已实现，这里只差「别人也看得见」这最后一步）
    const nobleRecord = toSkillEffect((appearance.ne ?? null) as NobleEffectLike | null) ?? null;
    view.effects.apply(NOBLE_SLOT, nobleRecord);
    // 状态特效按 id 差集增删（上限护栏见 MAX_REMOTE_EFFECTS：超出的状态只算不播）
    const nextIds = Array.isArray(appearance.st) ? appearance.st.slice(0, MAX_REMOTE_EFFECTS) : [];
    for (const statusId of view.statusIds) {
      if (nextIds.indexOf(statusId) < 0) view.effects.apply(statusId, null);
    }
    for (const statusId of nextIds) {
      if (view.statusIds.indexOf(statusId) >= 0) continue;
      const config = statuses.get(statusId as never);
      view.effects.apply(statusId, config?.effect ?? null);
    }
    view.statusIds = nextIds;
  }

  /** 重算一个人的关系并上色（新建时 / 身份与帮会变化时） */
  private static refreshRelation(view: OtherPlayerView): void {
    if (!isValid(view.node)) return;
    const relation = this.relationOf(view);
    view.relation = relation;
    const label = view.nameLabel.getComponent(Label);
    if (label) label["color"] = getRelationColor(relation);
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
    // #2178：兼容两种结构；血条挂在 hp_bar_slot 下，getChildByName 不递归，先从 slot 取
    const display = view.node.getComponent(RoleDisplay);
    const head = display?.headHost() ?? view.node.getChildByName("role_head");
    if (!head) return;
    const ratio = view.maxHp > 0 ? Math.max(0, Math.min(1, view.hp / view.maxHp)) : 0;
    if (display?.hpFill) display.hpFill.fillRange = ratio;
    const hpText = head.getChildByName("role_hp_text")?.getComponent(Label);
    if (hpText) hpText.string = `${view.hp} / ${view.maxHp}`;
  }

  //#endregion
}
