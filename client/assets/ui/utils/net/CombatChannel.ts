import NetDiagnostics from "./NetDiagnostics";
import RealtimeClient from "./RealtimeClient";
import { RealtimeStatus } from "./RealtimeClient";
import type { AnnouncementMarqueePriority } from "../../../configs/announcement";
import type { NobleEffectRecord } from "../../../types/noble";

/**
 * 战斗指令通道（#34：伤害结算上移服务端，客户端改为发指令 / 收结果）
 *
 * ## 分工
 * - 这里只做「打包出手 → 发出去 → 把结果交给登记的处理者」：算伤害是**服务端**的事
 *   （按它自己的属性表与怪物数值表，见 server `CombatSettlementService`）；
 * - 调用方（技能实现）在出手时问一句 `active`：实时通道在线就走服务端，**不在线就退回
 *   本地结算**（这就是「关掉开关回到纯客户端」的回滚语义 —— 通道不可用等价于开关关闭）；
 * - 结算结果由 RealtimeClient 分发进来（`onSettle`），最终由 MonsterManager 落到目标身上
 *   （扣血 / 飘字 / 死亡），接线在组合根（ui/Game）。
 *
 * ## 双跑对账（可观测）
 * 两端公式都带随机数，逐次比较必然对不上 —— 能比的是**合法带**：服务端伤害必须落在
 * 客户端口径允许的区间内（`skillDamageBand`）。越界说明两端的表或公式漂了，
 * 以固定标签 `combat-parity` 记到 console —— 这就是「不一致时的记录位置」，
 * 在删掉客户端那套旧算法之前，靠它发现问题。
 *
 * ## 世界权威（#35）
 * 进图由这里发 `worldJoin`（地图 id + 刷怪计划），服务端持有怪物实例并以 `world` 帧
 * 下发权威快照（实例 id 服务端发牌）；`cast` 的 targetId 用的就是服务端的实例 id。
 * 最近一次 worldJoin 会被缓存 —— 断线重连成功后自动重发（服务端不记得重连的观看者，
 * 不重发就会错过重生广播与世界状态）。`world` 帧由 RealtimeClient 分发进来（`onWorld`），
 * 最终由 MonsterManager 与场上节点做差量合并。
 */

/**
 * 一次击杀的奖励（#316：经验与掉落的结算在服务端，形状见 realtime.protocol 的 RealtimeKillReward）
 * 经验入账在服务端已完成 —— level / expNow / revision 就是入账后的角色状态，客户端照着演。
 */
export interface CombatKillReward {
  exp: number;
  level: number;
  expNow: number;
  expNeed: number;
  leveledUp: boolean;
  revision: number;
  drops: Array<{ goodId: string; count: number }>;
}

/** 服务端结算结果里客户端关心的形状（协议见 realtime.protocol 的 RealtimeSettleOk） */
export interface CombatSettleOk {
  castId: number;
  ok: true;
  skillId: string;
  targetId: string;
  /**
   * true = 这一发的目标是**玩家**（#2119 PVP），`targetId` 是对方账号 id
   *
   * 客户端据此**不要**拿 `targetId` 去怪物表里找血条：那一发的掉血与受击表现走
   * `monster-ai` 帧的 `ph`（出手者与目标都要演，见 `MonsterManager.applyServerAi`）。
   */
  pk?: boolean;
  /**
   * 放行的这一发记下的冷却结束时刻（服务端毫秒轴，#1137 批次 2）
   *
   * **冷却显示的唯一起点**：客户端用 ServerClock 换算成本地时刻写进冷却表，
   * 不再本地 `Date.now()` 起钟（本地钟与 lastCastAt 漂移是 #1133 弹回的推手）。
   * 冷却配 0 的技能不带（缺字段 = 无冷却）。
   */
  cooldownUntilMs?: number;
  damage: number;
  hp: number;
  maxHp: number;
  killed: boolean;
  /**
   * true = 这一发打出了暴击（#826）
   *
   * **只影响表现**：伤害数值已经由服务端放大过了，客户端不要再乘任何倍率。
   * 目前客户端还没有伤害飘字 / 暴击特写，所以这里只是把协议留住 ——
   * 做飘字时读它换颜色或加特写，不要回退成「客户端自己掷暴击」。
   */
  critical?: boolean;
  /**
   * 两段连击的第二段伤害（#826 第三批；`skills.second_hit_ratio > 0` 才有）
   *
   * 只在真打出第二段时出现。`hp` 已是**两段都结算完**之后的血量：飘字按
   * `damage` → `secondDamage` 各飘一次（`showDamageText` 自带横向错峰），血条只落一次终值。
   */
  secondDamage?: number;
  /**
   * 这一下把目标撞飞了多远（像素；#826 第二批）
   *
   * 只在真推了时出现（缺字段 = 没推）。**只影响表现**：怪的实际位移由服务端位置广播驱动
   * （客户端照常趋近），这个数不要拿来自己挪怪 —— 做击退特效时读它定强度。
   */
  pushDistance?: number;
  /**
   * 这一下把目标拉近了多少（像素；#826 第三批，`skills.pull_distance`）
   *
   * 与 `pushDistance` 互斥，方向相反（怪 → 施法者）。给的是**实际**位移量（贴脸会被截断）。
   * 同样只影响表现：真位移由服务端位置广播驱动。
   */
  pullDistance?: number;
  /** 这一发挂到目标身上的状态 id（#826 第三批；缺省 = 没带状态或目标已死） */
  targetStatus?: string;
  /** 击杀奖励（仅 killed 时携带；无此字段 = 旧服务端或本地口径回滚路径） */
  reward?: CombatKillReward;
  duplicate: boolean;
  /**
   * 这一发是**状态型技能**（#822：护体神盾 / 金刚护体）
   *
   * 为 true 时 `damage` / `hp` / `maxHp` 是 0 占位、`targetId` 可能为空 ——
   * **不要**拿它去改怪的血条，只按 `statuses` 刷新自己的图标与身上特效。
   */
  statusOnly?: boolean;
  /** 这一发施加的状态 id（statusOnly 时给） */
  appliedStatus?: string;
  /** 本账号此刻全部生效中的状态（整份快照；缺省 = 旧服务端，按本地已有状态不动） */
  statuses?: CombatStatusEntry[];
  /**
   * 群体 / 区域技能命中的每一只（#824；单体技能不带）
   *
   * 有它就**只按它逐只落账**，不要再读顶层 `targetId` / `damage`：那些字段在 AOE 里
   * 只是最近那一只的副本，照它演会让另外几只「血条不动」。
   */
  hits?: CombatSettleHit[];
  /** true = 这一发本来就不掷伤害（自身 / 位移技能）：不要拿它改任何血条 */
  noDamage?: boolean;
}

/** 群体 / 区域技能命中的一只（协议见 realtime.protocol 的 RealtimeSettleHit） */
export interface CombatSettleHit {
  targetId: string;
  monsterKey: string;
  damage: number;
  hp: number;
  maxHp: number;
  killed: boolean;
  /** 这一只被打出了暴击（#826；只影响表现） */
  critical?: boolean;
  /** 这一只被挂上的状态 id（#826 第三批；打死的怪不带） */
  status?: string;
  /** 这一只被击杀时的奖励（只有 killed 才带；经验与掉落各自算） */
  reward?: CombatKillReward;
}

/** 生效中的一个状态（协议见 realtime.protocol 的 RealtimeStatusEntry） */
export interface CombatStatusEntry {
  id: string;
  stacks: number;
  remainingMs: number;
  /** 永久状态（#1798 贵族特权：不写 role_status 表，读时现算）：客户端按「永不过期」处理 */
  permanent?: boolean;
}

/** 服务端世界快照里的一只怪（协议见 realtime.protocol 的 RealtimeWorldMonster） */
export interface WorldMonsterSnapshot {
  /** 实例 id（**服务端发牌**，全服唯一、跨重启稳定；cast 的 targetId 用它） */
  instanceId: string;
  monsterKey: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** 出生点（世界坐标；客户端在此落怪，游走是本地表现） */
  x: number;
  y: number;
  /** 距重生还剩多少毫秒（死亡中的怪才有） */
  respawnInMs?: number;
}

/**
 * 地面上的一件掉落物（协议见 realtime.protocol 的 `RealtimeDropSnapshot`）
 *
 * `world.drops`（进图全量）与 `dropSpawn`（增量广播）**共用这一个形状** —— 客户端两条路
 * 走同一个落点 `DropManager.onDropSpawn`，不会出现「进图看到的」与「后来掉的」两套表现。
 *
 * 时间给三份：`protectUntil` / `expireAt` 是服务端的绝对毫秒（只用于排查对账），
 * `protectInMs` / `expireInMs` 是相对量 —— **客户端倒计时只准用相对量**，本地钟漂了也不影响。
 */
export interface DropSnapshot {
  dropId: string;
  /** item = 进背包；card = 计入卡片收集进度 */
  kind?: "item" | "card";
  goodId: string;
  count: number;
  /** 绑定角色（不可交易，只影响背包格子的展示） */
  bound: boolean;
  /** 落点（服务端算好的世界坐标，客户端不再自己散落） */
  x: number;
  y: number;
  /** 归属者显示名（名称前缀「XX的」用它） */
  ownerName: string;
  /** 归属者账号 id（判断「是不是我的」用，不作权威） */
  ownerAccountId: string;
  /** 归属者职业 / 性别（#804：拼 `ui/avatar/{职业}-{性别}.png`；缺一个就不画头像） */
  ownerClass?: string;
  ownerSex?: string;
  /** 掉落那一刻归属者的队伍 id（#804：同队可捡的预判依据；无队伍时不下发） */
  partyId?: string;
  /** 保护期结束时刻（服务端绝对毫秒，仅排查用） */
  protectUntil: number;
  /** 过期时刻（服务端绝对毫秒，仅排查用） */
  expireAt: number;
  /** 距过期还剩多少毫秒（相对量：本地时间轴用它算） */
  expireInMs: number;
  /** 距保护期结束还剩多少毫秒（相对量；0 = 已开放） */
  protectInMs: number;
}

/** 服务端 → 客户端：一批掉落出现（协议见 realtime.protocol 的 RealtimeDropSpawnMessage） */
export interface DropSpawnFrame {
  mapId: string;
  drops: DropSnapshot[];
  /** 服务端此刻的毫秒时间戳（可选校准用；客户端判定不用它，见 DropRule 的注释） */
  serverNow: number;
}

/** 服务端 → 客户端：一批掉落消失（被捡走 / 过期 / 单图超限被挤掉） */
export interface DropRemoveFrame {
  mapId: string;
  dropIds: string[];
  /** picked = 被捡走 / expired = 过期 / overflow = 单图超限被挤掉 */
  reason: "picked" | "expired" | "over\u0066low";
  /** reason = picked 时给拾取者名字 */
  byName?: string;
}

/**
 * 服务端 → 客户端：稀有掉落全服公告（#802）
 *
 * 用**现有系统飘字**展示，不进聊天（聊天没有全服频道，塞进去会让「聊天」变成第二份公告）。
 */
export interface DropNoticeFrame {
  killerName: string;
  monsterLabel: string;
  mapId: string;
  items: Array<{ goodId: string; label: string; count: number }>;
}

/**
 * 服务端 → 客户端：公告跑马灯播放指令（#1955，协议见 realtime.protocol 的 RealtimeAnnouncementMarqueeMessage）
 *
 * 一条 = 滚一遍：服务端已把「标题：正文全文」拼好（换行压成空格），客户端只写文字并滚动。
 * `seq` 单调递增，客户端按它丢弃乱序 / 重复的旧帧（纯内存判重，不落盘、不跨会话）。
 */
export interface AnnouncementMarqueeFrame {
  seq: number;
  text: string;
  /** 服务端按指令来源定：high = 公告列表（可打断）；normal = 物品获取播报（滚动中丢弃） */
  priority: AnnouncementMarqueePriority;
}

/** 服务端世界快照（协议见 realtime.protocol 的 RealtimeWorldMessage.data） */
export interface WorldSnapshot {
  mapId: string;
  /** 房号（#809）：`<zone>:<map>:<slot>`；换线成功后的那帧 `world` 带的就是新房间 */
  roomId?: string;
  /** 线的 slot 形态（`"0"` 公共线；分线 / 副本的形态见 `room-key.util`） */
  slot?: string;
  /** 第几线（#1000 / #1016）：公共线 `0`、分线 `1..N` —— 小地图「· N 线」标题与选线弹窗读它 */
  channel?: number;
  /** 这一间房的容量（0 = 不限；选线弹窗与传送弹窗的「23/30」用） */
  capacity?: number;
  monsters: WorldMonsterSnapshot[];
  /**
   * 地面掉落物的全量（#802）
   *
   * 增量广播（`dropSpawn`）帮不上「刚进图 / 刚重连」的人，所以要有一份全量；
   * 图卸载**不**清掉落（生命周期只由 `expireAt` 决定），逛一圈回来还能看到原地的东西。
   */
  drops?: DropSnapshot[];
}

/**
 * 怪物 AI 广播帧里的一只怪（#323：只发有变化的；位置 = 服务端模拟出的当前坐标）
 *
 * #768 帧瘦身：字段名取缩写（`i`=instanceId、`mv`=moving、`m`=maxHp）——
 * 这帧是全服最高频的广播。完整映射表见 docs/11；服务端 realtime.protocol.ts
 * 的 `RealtimeMonsterAiEntry` 与这里逐字段对应（有源码级断言钉住）。
 */
export interface MonsterAiEntry {
  /** 实例 id（缩写 `i`，#768） */
  i: string;
  x: number;
  y: number;
  /** 是否在移动（缩写 `mv`，#768；客户端据此播走路 / 待机；方向由位移差量自算） */
  mv: boolean;
  /** 当前血量与上限（#670：别人打的伤害也要看见；缩写 `m`=maxHp，#768；#768 起必带，不再按缺省兜底） */
  hp: number;
  m: number;
}

/** 怪物 AI 广播帧里的一次普攻命中（玩家受击的权威结果，服务端已落账；字段缩写同上，#768） */
export interface MonsterHitEntry {
  /** 怪实例 id（缩写 `i`） */
  i: string;
  /** 受击账号（缩写 `a`；广播给全图观看者；#324 玩家互见之前客户端只演自己的） */
  a: string;
  /** 伤害（缩写 `d`） */
  d: number;
  hp: number;
  /** 血量上限（缩写 `m`） */
  m: number;
  /**
   * 这一下被格挡了（缩写 `bl`，#822：`d` 已是格挡后的值，这个标记只给表现用）
   */
  bl?: boolean;
}

/** 服务端怪物 AI 广播帧（协议见 realtime.protocol 的 RealtimeMonsterAiMessage.data） */
export interface MonsterAiFrame {
  mapId: string;
  /**
   * 这一拍的服务端时刻（毫秒；#769 插值的时间基准）
   *
   * 帧里的坐标是「t 时刻的位置」，客户端攒几条后按 t 线性回放（`SnapshotInterpolator`）。
   * 服务端裁剪（按格）后原样带上，所以同一拍的各条帧共用一个值。
   */
  t: number;
  monsters: MonsterAiEntry[];
  hits: MonsterHitEntry[];
  /** #372：这一拍怪物释放的技能（含状态型；旧服务端不带该字段时按空数组处理） */
  casts?: MonsterCastEntry[];
  /** #689：这一拍发生的玩家击杀（死亡清场 + 掉落铺场的跨端演出；旧服务端不带时按空数组处理） */
  kills?: MonsterKillEntry[];
  /**
   * #2119：这一拍发生的**玩家互殴受击**（旧服务端不带时按空数组处理）
   *
   * 与 `hits` 分开：那边的 `i` 是怪物实例 id，客户端拿它补播怪物攻击动作 ——
   * 玩家互殴没有怪物参与。
   */
  ph?: PlayerHitEntry[];
}

/**
 * 玩家互殴的一次命中（#2119：协议见 realtime.protocol 的 `RealtimePlayerHit`）
 *
 * 目标本人靠 `a === 自己的账号` 认领这一下（刷血球 + 飘字 + 受击动作），观看者靠 `f`
 * 知道是谁打的（在受击者头上飘字并播受击动画）。血量已经是权威值，客户端不再本地扣。
 */
export interface PlayerHitEntry {
  /** 出手者账号（缩写 `f`） */
  f: string;
  /** 受击账号（缩写 `a`） */
  a: string;
  /** 伤害（缩写 `d`） */
  d: number;
  hp: number;
  /** 血量上限（缩写 `m`） */
  m: number;
  /** 技能 id（缩写 `s`；只给表现用） */
  s: string;
}

/** 怪物释放技能的演出指令（#372：协议见 realtime.protocol 的 RealtimeMonsterCast；字段缩写 `i`/`s`/`st`，#768） */
export interface MonsterCastEntry {
  /** 怪实例 id（缩写 `i`） */
  i: string;
  /** 技能 id（缩写 `s`） */
  s: string;
  /** 有值 = 这次释放给怪物自己挂了这个状态（缩写 `st`；客户端据此在怪物身上播状态特效） */
  st?: string;
}

/**
 * 怪物 AI 广播帧里的一次玩家击杀（#689：协议见 realtime.protocol 的 RealtimeMonsterKill；字段缩写同上，#768）
 *
 * 别人的击杀没有 settle 帧（reward 只发击杀者），死亡清场与掉落铺场全靠这条事件；
 * 击杀者自己按 `a` 跳过 —— 那份已由 settle 演过。
 */
export interface MonsterKillEntry {
  /** 怪实例 id（缩写 `i`） */
  i: string;
  /** 击杀者账号（缩写 `a`） */
  a: string;
  /** 死亡点（世界坐标；掉落物铺在这里） */
  x: number;
  y: number;
  /** 掉落结果（缩写 `dp`；同一物品已合并数量） */
  dp: Array<{ goodId: string; count: number }>;
}

/** 一名远端玩家的外观（#383：协议见 realtime.protocol 的 RealtimePlayerAppearance；字段缩写 `sx`/`c`/`w`/`f`，#768） */
export interface PlayerAppearance {
  /** 性别（缩写 `sx`；"1" 男 / "2" 女，与 SEX 枚举同形）：没穿衣服时用它选默认身体 */
  sx: string;
  /** 衣服装备 id（缩写 `c`；"" = 没穿） */
  c: string;
  /** 武器装备 id（缩写 `w`；"" = 没拿） */
  w: string;
  /** 时装 id（缩写 `f`；"" = 没穿时装） */
  f: string;
  /** 佩戴称号 id（缩写 `ti`，#1978；空串 = 未佩戴，不挂名牌动画） */
  ti: string;
  /** 军衔阶数（缩写 `rk`，#1978；0 = 未授衔，头顶红字留空） */
  rk: number;
  /** 贵族常驻特效记录（缩写 `ne`，#1978；与 SkillEffectSeedLike 同形，null = 没配） */
  ne: NobleEffectLike | null;
  /** 生效中的状态 id 列表（缩写 `st`，#1978；客户端按 id 查配置拿身上特效） */
  st: string[];
}

/**
 * 贵族常驻特效的互见记录（#1978；与服务端 RealtimeNobleEffectRecord 逐字段一致）
 *
 * 形状与 `SkillEffectSeedLike` 相同 —— `toSkillEffect` 直接吃它转成可播配置，
 * 不在客户端另写一份解析。
 */
export interface NobleEffectLike {
  id: string;
  name: string;
  resource: string;
  action?: string;
  playMode: string;
  duration: number;
  layer: string;
  offsets: Array<{ x?: number; y?: number }>;
  scale: number;
}

/**
 * 玩家互见广播帧里的一名玩家（#324：协议见 realtime.protocol 的 RealtimePlayerEntry）
 *
 * #768 帧瘦身：字段名取缩写（`a`=accountId、`n`=username、`r`=roleId、`g`=guildId、
 * `gn`=guildName、`p`=partyId、`m`=maxHp、`mv`=moving、`ap`=appearance）。
 */
export interface PlayerEntry {
  /** 账号 id（缩写 `a`，#768） */
  a: string;
  /** 显示名（缩写 `n`；角色名优先，缺省回落账号名） */
  n: string;
  /** 角色 id（缩写 `r`，#389：与自己的社交快照比对算出关系；空串 = 对方未选角） */
  r: string;
  /** 所属帮会 id / 名字（缩写 `g` / `gn`，#389；空串 = 无帮会。同帮的人名字是蓝的） */
  g: string;
  gn: string;
  /** 所在队伍 id（缩写 `p`，#399；空串 = 没队伍。同队的人名字是金色的，还会挂队标） */
  p: string;
  x: number;
  y: number;
  hp: number;
  /** 血量上限（缩写 `m`） */
  m: number;
  /** 是否在移动（缩写 `mv`） */
  mv: boolean;
  /**
   * 等级三件套（缩写 `rb` / `lv` / `tl`，#2131）
   *
   * 转生次数 / **当前**等级 / **累计**等级 —— 点人选中后的信息面板直接用
   * `ui/core/role-level-text.ts` 拼「N转M级[累计T级]」。服务端从在场角色取（不信客户端自报），
   * 升级 / 转生后最多迟一个外观懒刷新周期。旧服务端不带时按 0 转 1 级兜底（见 OtherPlayerManager）。
   */
  rb: number;
  lv: number;
  tl: number;
  /**
   * 上报时刻（缩写 `ts`，#1985：服务端钟的**上报**时刻，不是广播时刻）
   *
   * 帧级 `t` 是广播打点，坐标却是对方最多一拍前上报的——把旧位置当新位置回放，
   * 转向 / 急停就有最多 100ms 沿错误时间轴走，且每人上报相位不同、失真量各异。
   * 压位置快照时条目 `ts` 优先于帧级 `t`。缺省（旧服务端）回落帧级 `t`，老行为。
   */
  ts?: number;
  /**
   * 朝向（缩写 `d`，#1978：8 向枚举串，与 `DIRECTION` 同形）
   *
   * 上报者声明的意图，观看者照着播 —— 不再各自从位移差量猜。空串 = 旧服务端没带
   * （观看者回落差量自算，老行为）。
   */
  d: string;
  /** 外观（缩写 `ap`，#383；#768 起必带，不再按默认外观兜底） */
  ap: PlayerAppearance;
}

/**
 * 服务端位置修正帧（#811；协议见 realtime.protocol 的 RealtimePosCorrectMessage）
 *
 * `reason` 只用于提示分级与排查，**不许据此做任何判断**（不重放、不预测、不回推服务端）。
 */
export interface PosCorrectFrame {
  x: number;
  y: number;
  reason: "speed" | "wall";
  mapId: string;
}

/**
 * 服务端寻路回执（#811；协议见 realtime.protocol 的 RealtimePathMessage）
 *
 * `points` 不含起点、已按视线拉直。`unreachable` 为真时 `points` 必为空 ——
 * **不要**退化成直线走（那是穿墙），直接放弃本次寻路。
 */
export interface PathFrame {
  seq: number;
  mapId: string;
  points: Array<{ x: number; y: number }>;
  unreachable: boolean;
  snapped: boolean;
}

/**
 * 小地图右键瞬移的服务端裁决回执（协议见 realtime.protocol 的 RealtimeMinimapTeleportResultMessage）
 *
 * `ok = true` 时服务端已把权威位置挪到 `x / y`，客户端才执行表现层瞬移；
 * `ok = false` 时客户端**不得**本地强行落地，按 `reason` 提示即可。
 */
export interface MinimapTeleportResultFrame {
  seq: number;
  mapId: string;
  ok: boolean;
  x: number;
  y: number;
  reason?: "blocked" | "outOfBounds" | "unknownMap" | "notInMap" | "dead" | "locked";
}

/** 服务端玩家互见广播帧（协议见 realtime.protocol 的 RealtimePlayersMessage.data） */
export interface PlayersFrame {
  mapId: string;
  /** 这一拍的服务端时刻（毫秒；#769 插值的时间基准，全量 / 增量帧都带） */
  t: number;
  /** true = 全量快照（刚进图时拿到，客户端据此重建整个集合） */
  full: boolean;
  players: PlayerEntry[];
  /** 已离开的账号（增量帧用；full 帧里恒为空数组） */
  left: string[];
  /** #693：这一拍发生的玩家动作（攻击/技能动画的跨端演出；旧服务端不带时按空数组处理） */
  actions?: PlayerActionEntry[];
}

/**
 * 玩家互见广播帧里的一条动作事件（#693：协议见 realtime.protocol 的 RealtimePlayerAction）
 *
 * settle 只回出手者本人，观看者对「他出了一次手」一无所知 —— 这条事件就是那个来源；
 * 出手者自己也会收到，客户端按 accountId 跳过（本地已经演过，再来一次会重复）。
 */
export interface PlayerActionEntry {
  /** 出手账号（缩写 `a`，#768；出手者自己也会收到，客户端按它跳过） */
  a: string;
  /** 技能 id（缩写 `s`；普攻也是技能，如 "1000"；客户端按配置播动作动画与特效） */
  s: string;
  /**
   * 技能等级（缩写 `l`，#2389；缺省 = 旧服务端没带）
   *
   * 观看者按 `SkillConfig.actionSpeeds`（`configs/game-config.ts`）的 `[level - 1]` 取这次出手的动作速度，
   * 与出手者本地播的动作快慢一致；纯演出字段，不参与结算。
   */
  l?: number;
  /**
   * 打向的目标标识（缩写 `t`；缺省 = 这一发没有单体目标）
   *
   * 语义是「目标」不是「怪」：先当怪物实例 id 找（`MonsterManager.nodeOf`），
   * 找不到再当**玩家账号**找（`OtherPlayerManager.nodeOfAccount`，#2119/#2121）。
   * 取不到目标时特效退回服务端下发的坐标。
   */
  t?: string;
  /**
   * 服务端权威施法时刻（毫秒，#1981；缺省 = 旧服务端没带，收到即播）
   *
   * 动画与位置共用同一条时间轴：观看者把位置回放到「服务端时刻 − 渲染延迟」，
   * 出手动画也等到同一个渲染时刻再播 —— 收到即播的话，出手永远比站位快一个延迟。
   */
  ts?: number;
  /**
   * 目标伴随特效的落点（世界坐标，`skills.target_effect_id`；#2117；缺省 = 没配目标特效）
   *
   * 观看者播目标特效要有地方贴：单体技能优先用自己场上的目标节点（怪物或玩家，与本地
   * 插值出的位置对齐），节点不在（已倒下 / 在视野外）才回落这一对服务端坐标；
   * 区域 / 群体技能只能用它 —— 落点是服务端夹取过的（`skills.distance` 内），
   * 客户端自己重算会与命中圈漂开。状态型技能不带（特效贴施法者自己）。
   */
  x?: number;
  y?: number;
}

/** 拾取入包后实际写入的背包格子（#325：叠加进已有堆 = 那一格更新后的形状；装备 = 新占的格子） */
export interface PickPlacedCell {
  row: number;
  col: number;
  id: string;
  count: number;
  /** 绑定角色 = 不可交易（#789：服务端在掉落时判定，客户端只显示） */
  bound?: boolean;
  /** 掉落溯源（只有装备会有）：谁掉的 / 什么怪 / 什么时候 */
  from?: { role?: string; monster?: string; at?: number };
}

/**
 * 进入视野的实体（#810：AOI 按格子裁剪之后，广播只带「你看得见的」；这一帧补上
 * 「刚走进你视野的」）
 *
 * 与 world 帧的分工：world 帧是**基线**（进图那一刻的一整份，客户端按它做差量合并），
 * 这一帧是**基线之后的新增**（怪游走进来、别人跑过来 / 传送过来）。动作都是 upsert，
 * 所以重复收到同一个 id 是空操作 —— 进图时服务端先发全量 world、随后可能把其中一部分
 * 再 enter 一遍（那时它还不知道你在哪一格，裁不了），不需要客户端做特殊处理。
 */
export interface EntityEnterFrame {
  mapId: string;
  /** 新进入视野的怪（形状与 world 帧的条目相同：带 monsterKey / maxHp，可直接建节点） */
  monsters: WorldMonsterSnapshot[];
  /** 新进入视野的玩家（形状与 players 帧的条目相同，含外观） */
  players: PlayerEntry[];
}

/**
 * 离开视野的实体（#810）：只给 id，客户端按 id 拆节点
 *
 * 与 players 帧的 `left` 的区别：`left` 是「这个人不在图里了」（下线 / 换图 / 超时），
 * 这一帧是「他还在，只是你看不见了」。拆节点的动作相同，所以两边都收敛到同一个落点。
 * 服务端对离开**延迟 1 秒**合并（站在格子边界来回走不会闪），客户端不需要自己去抖。
 */
export interface EntityLeaveFrame {
  mapId: string;
  /** 离开视野的怪实例 id */
  monsters: string[];
  /** 离开视野的玩家账号 id */
  players: string[];
}

/** 服务端拾取成功（协议见 realtime.protocol 的 RealtimePickedOk） */
export interface PickOk {
  /** 地面实体的 id（#802 起按它定位；客户端据此收掉节点） */
  dropId: string;
  ok: true;
  /** 拾取后的角色修订号（入包推进了 revision，客户端照搬做新基线防乐观锁） */
  revision: number;
  placed: PickPlacedCell[];
  /** true = 该掉落此前已拾取过（幂等重放，placed 为空） */
  alreadyPicked: boolean;
  /** 这次拾取的是什么（飘字用：节点可能已被 dropRemove 收走，不能从地面上取） */
  goodId: string;
  count: number;
}

/**
 * 服务端拾取被拒（地面掉落物保留；docs/18 §6.4 的九种 code 每种都有话说）
 *
 * `code` 是**机器可读**的拒绝原因，客户端按它选文案与表现（哪些该收掉节点、哪些只是提示）；
 * `message` 是服务端给的中文，只进 console，不再上屏（上屏文案在 `configs/texts.ts`）。
 */
export interface PickError {
  /** 地面实体的 id（格式错时为空串） */
  dropId: string;
  ok: false;
  code: string;
  message: string;
  /** protected 专用：还要等多少毫秒保护期结束 */
  waitMs?: number;
  /** protected 专用：归属者名字（文案「XX 击杀的物品」） */
  ownerName?: string;
  /** already_picked 专用：拾取者名字 */
  byName?: string;
}

/** 服务端拾取结果（协议见 realtime.protocol 的 RealtimePickedData） */
export type PickResult = PickOk | PickError;

/** 聊天频道（#395 / #876：与 server realtime.protocol 的 CHAT_CHANNELS 同形） */
export const CHAT_CHANNELS = ["world", "map", "guild", "private"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/** 服务端聊天广播帧里的一条消息（协议见 realtime.protocol 的 RealtimeChatEntry） */
export interface ChatEntry {
  channel: ChatChannel;
  text: string;
  /** 服务端转发时刻（毫秒）；客户端只做展示排序，不做时钟校准 */
  ts: number;
  /** 发送者（roleId 可与社交快照比对给名字上色，与互见帧同一套关系判定） */
  from: {
    accountId: string;
    roleId: string;
    username: string;
    /** 帮会名（空串 = 无帮会） */
    guildName: string;
    /** 系统播报消息（物品获取播报等）：发送人显示「系统」，不拼帮会前缀、不按玩家关系上色 */
    system?: boolean;
  };
  /** 私聊才有：收件人（发送者与收件人收到的是同一条帧） */
  to?: {
    accountId: string;
    roleId: string;
    username: string;
  };
}

/** 任务进度帧（#396：协议见 realtime.protocol 的 RealtimeQuestMessage，只推给本人） */
export interface QuestProgressFrame {
  questId: string;
  /** accepted 进行中 / ready 可交付 */
  status: string;
  progress: number;
  /** 目标数量（客户端免查快照比对） */
  target: number;
}

/**
 * 队伍动作（#399：与 server `PARTY_ACTION` 同值）
 *
 * 七个动作共用一条 `party` 帧 —— 分开七种帧类型只会让协议表变长，
 * 而它们走的是同一个服务（同一次落库 / 同一份快照广播）。
 */
export const PARTY_ACTION = {
  INVITE: "invite",
  ACCEPT: "accept",
  DECLINE: "decline",
  LEAVE: "leave",
  KICK: "kick",
  TRANSFER: "transfer",
  DISBAND: "disband",
} as const;

export type PartyAction = (typeof PARTY_ACTION)[keyof typeof PARTY_ACTION];

/** 队伍快照里的一名成员（协议见 realtime.protocol 的 RealtimePartyMember） */
export interface PartyMemberEntry {
  roleId: string;
  name: string;
  /** 当前等级（转生后会掉回去；显示成「N转M级」里的 M） */
  level: number;
  /** 转生次数（0 = 没转过） */
  reborn: number;
  /** 累计等级（= 当前 + 历次转生门槛和；方括号里那个数） */
  totalLevel: number;
  /** 有连接 = 在线；离线队友仍在队里，只是收不到帧 */
  online: boolean;
  /** 是否与我同图（不同图的队友拿不到击杀经验） */
  sameMap: boolean;
  leader: boolean;
}

/**
 * 我的队伍现状（协议见 realtime.protocol 的 RealtimePartySnapshot）
 *
 * `partyId` 空串 = 我不在任何队伍 —— 离队 / 被踢 / 解散收到的都是这一份空快照，
 * 客户端不需要第二条「你被踢了」的帧。
 */
export interface PartySnapshot {
  partyId: string;
  /** 队长角色 id（空串 = 没有队伍） */
  leaderRoleId: string;
  limit: number;
  members: PartyMemberEntry[];
  /** 我是不是队长（踢人 / 转让 / 解散只对队长亮） */
  isLeader: boolean;
}

/** 有人邀请我组队（协议见 realtime.protocol 的 RealtimePartyInviteMessage） */
export interface PartyInvite {
  partyId: string;
  fromRoleId: string;
  fromName: string;
  fromLevel: number;
  /** 邀请时队伍已有几人 / 上限 */
  memberCount: number;
  limit: number;
  /** 过期时刻（服务端时钟的毫秒） */
  expiresAt: number;
}

/** 队友击杀后我分到的经验（协议见 realtime.protocol 的 RealtimeExpGainMessage） */
export interface PartyExpGain {
  exp: number;
  level: number;
  expNow: number;
  expNeed: number;
  leveledUp: boolean;
  /** 入账后的修订号（照搬做新基线，否则下一次防抖存档撞 20006） */
  revision: number;
  /** 谁打死的（飘一句「队友击杀 +经验」用） */
  from: { roleId: string; username: string };
}

/**
 * 出手被拒（#1133；协议见 realtime.protocol 的 RealtimeSettleError，`ok: false`）
 *
 * `skillId` 是客户端回查的：拒绝帧只带 castId，sendCast 发出时把 castId → skillId
 * 记在对账表里，settle 回来反查（对不上就缺省 —— 上层按 `rejected` 兜底表现）。
 */
export interface CastRejected {
  castId: number;
  skillId?: string;
  /** 六道闸拒绝原因（闸拒绝时与 code 同值；协议层拒绝时缺省） */
  rejected?: "dead" | "cross_map" | "range" | "cooldown" | "mp" | "stunned";
  /** 机器可读拒绝原因（老字段，什么都可能是） */
  code: string;
  message: string;
  /** 冷却闸专用：还要等多少毫秒（客户端据此对齐本地冷却钟） */
  remainMs?: number;
  /** 耗蓝闸专用：这一发需要多少法力 */
  need?: number;
  /** 耗蓝闸专用：当前法力 */
  have?: number;
}

/**
 * 本账号角色的权威快照（#541，协议见 realtime.protocol 的 RealtimeRoleUpdateMessage）
 *
 * 战斗力 / 八项属性 / 货币 / 等级血蓝全部以这里为准 —— 客户端不再自己算（combatCalc 已退位），
 * 收到就照搬刷新；区间属性缺省（服务端等级不在成长曲线的边角）时**不碰**对应字段。
 */
export interface RoleAuthorityUpdate {
  level: number;
  /**
   * 累计等级（#2047）= 当前等级 + 历次转生门槛和，服务端现算（与 `RoleDto` 顶层同一份）
   *
   * 客户端那几处**提前提示**（升级卷轴区间 / 穿戴 / 进图 / 商城锁 / 底栏解锁）判的是这个数，
   * 而等级在本进程被击杀 / 泡点改掉 —— 帧不带它，缓存里那份会一直停在上次读档的值。
   * 可选（老服务端不带）：缺键时保持本地值（`role-cache` 兜底为「累计 = 当前」）。
   */
  totalLevel?: number;
  exp: number;
  expNeed: number;
  hp: number;
  mp: number;
  /** 绑定元宝（唯一货币，唯一货币） */
  bindGold: number;
  /**
   * 累计充值额度（#1798，单位「元」）：贵族档位按它判定；唯一写者是红包使用，
   * 帧带它是因为红包结算在存档进程，实时进程的 HUD / 贵族进度要跟着刷
   */
  rechargeTotal?: number;
  /**
   * 战斗力**不再由服务端推送**（2026-12-15）：客户端按本帧属性 + 快照权重表本地自算。
   * 服务端那份只供排行榜 / 成就，与本帧无关。
   */
  /**
   * 角色基础暴击率（0~1，#1851）与暴击倍率（>1，2026-12-15）：本地算战力的输入。
   * 可选（老服务端不带）：缺键时保持本地值 —— Role 出厂 critRate=0 / critDamage=1
   * （基础暴击倍率已删，1 = 暴击不额外增伤；卡片/技能/状态/轮回才提供暴伤）。
   */
  critRate?: number;
  critDamage?: number;
  /** 角色破甲率（0~1，#2202）：卡片累积，服务端现算随帧下发；缺省时保持本地默认 0 */
  defIgnore?: number;
  /** 成长线阶位（#551）：称号 / 战魂 / 军衔 —— 后台改完不重进也能看到 */
  title?: string;
  soulOfWar?: number;
  rank?: number;
  /**
   * 成长线双槽位（#1406）：佩戴（外显）与属性生效各一个档位
   *
   * 可选（老服务端不带）：缺键时保持本地值 —— 老档读档时已按回落规则兜过底。
   * 外显渲染读 `titleWorn` / `soulWorn`（0 = 隐藏），属性跟服务端重算值走。
   */
    titleWorn?: string;
    titleEffective?: string;
    soulWorn?: number;
    soulEffective?: number;
    /**
     * 贵族自动获得（#1957，读时现算）：称号清单进收藏合法域、特效常驻播放、折扣展示口径。
     * #1993 起称号是**整份清单**（额度达过的每一档，升档不回收低档），帧到了就整份覆盖。
     * 与 HTTP 详情接口同一份注入（服务端 `nobleGrantOf`）；可选（老服务端不带时保持本地值）。
     */
    nobleTitles?: string[];
    nobleEffect?: NobleEffectRecord;
    nobleDiscount?: number;
    /** 成就奖励获得的称号 id 清单（服务端发奖写入，整份带回） */
    achievementTitles?: string[];
  /**
   * 剩余技能点（#828）：升级结算发生在实时进程，帧不带它面板会停在旧点数
   * （点了却被服务端接受 —— 服务端按库里的余额判，看起来像「面板算错了」）
   */
  skillPoints?: number;
  /** 体验状态（#596 换设备云同步）：快捷键 / 引导进度 / 战魂外显 —— 归客户端书写、服务端存证 */
  shortcutKeys?: Array<{ label: string; key: number; skillId: string | null }>;
  guide?: { step: number; done: boolean; skipped: boolean };
  soulShow?: boolean;
  /** 时装（#596）：穿着态归服务端（另一台设备买了/穿了，帧带回就换外观）；清单是服务端独占字段 */
  fashionCloth?: string | null;
  fashionsOwned?: string[];
  maxHp?: number;
  hpRecover?: number;
  maxMp?: number;
  physicalAttack?: [number, number];
  magicAttack?: [number, number];
  taoistAttack?: [number, number];
  /**
   * 仍在冷却中的技能 → 剩余毫秒（#1137 批次 2）
   *
   * 冷却显示的**存量来源**：进图 / 重连靠它拿到完整冷却状态（settle-ok 只覆盖刚放的
   * 那一发）。只在仍有冷却时带（空表不带）；不在表里的技能 = 服务端判定已就绪，
   * 客户端要清掉本地残留的倒计时。
   */
  cooldowns?: Record<string, number>;
  physicalDefense?: [number, number];
  magicDefense?: [number, number];
  taoistDefense?: [number, number];
  revision: number;
}

/** 副本进入判定结果（协议见 realtime.protocol 的 RealtimeDungeonEnterResultMessage） */
export interface DungeonEnterResult {
  dungeonId: string;
  label: string;
  ok: boolean;
  field?:
    | "unknown"
    | "disabled"
    | "level"
    | "limit"
    | "member_limit"
    | "party"
    | "players"
    | "zone"
    | "combat"
    | "full"
    | "closed"
    | "expired"
    | "forbidden";
  need?: number;
}

export default class CombatChannel {
  /** 出手序号（会话内单调递增，服务端按它做幂等；断线重连服务端会清账，这里不回绕） */
  private static castSeq = 0;
  /** castId → skillId 对账表（#1133）：settle 拒绝帧不带 skillId，回帧时反查后清账 */
  private static pendingCasts = new Map<number, string>();
  /** 寻路请求序号（会话内单调递增；回执带回来对不上就是过期回执，丢掉） */
  private static pathSeq = 0;

  /** 最近一次进图登记（断线重连成功后自动重发；null = 本会话还没进过图） */
  /** 最近一次进图的地图 id（断线重连重发用；#295 起播种在服务端，客户端只报图 id） */
  private static lastJoin: { mapId: string } | null = null;

  /**
   * 最近一次所在线（#1000 的 `world` 帧带回；0 = 公共线）
   *
   * 显示层（小地图「· N 线」标题、选线弹窗的「当前」角标）读它 —— 线是**服务端**定的，
   * 客户端不自己推算；`worldJoin` / 换线成功的 `world` 帧一到就更新。
   */
  private static lastChannel = 0;

  /** 结算结果出口（组合根接线到 MonsterManager.applyServerSettle；不接时结果被丢弃并告警） */
  static onSettle: ((data: CombatSettleOk) => void) | null = null;

  /** 世界快照出口（组合根接线到 MonsterManager.applyWorldState；不接时快照被丢弃并告警） */
  static onWorld: ((data: WorldSnapshot) => void) | null = null;

  /** 副本进入判定出口（组合根接线：ok 时关 NPC 对话框，失败时按 field 提示；不接时告警） */
  static onDungeonEnterResult: ((result: DungeonEnterResult) => void) | null = null;

  /** 怪物 AI 广播出口（#323；组合根接线到 MonsterManager.applyServerAi，不接时帧被丢弃） */
  static onMonsterAi: ((data: MonsterAiFrame) => void) | null = null;

  /**
   * 本人状态快照出口（#826 第三批；组合根接线到 StatusManager.applyFromServer）
   *
   * 与 settle 回执里的 `statuses` 同一条出口 —— 两处都是「整份快照」，没有理由分两条。
   */
  static onStatuses: ((statuses: CombatStatusEntry[]) => void) | null = null;

  /** 玩家互见广播出口（#324；组合根接线到 OtherPlayerManager.applyPlayersFrame，不接时帧被丢弃） */
  static onPlayers: ((data: PlayersFrame) => void) | null = null;

  /**
   * 进入视野出口（#810；组合根接线到 MonsterManager.applyEntityEnter / OtherPlayerManager…）
   *
   * 怪与玩家同一条出口：客户端要做的都是「按 id upsert 一个节点」，拆两条只会让组合根
   * 再多写一行、让两侧的校验重复一遍。不接时静默丢弃（旧构建没有 AOI 概念，帧到达是正常的）。
   */
  static onEntityEnter: ((data: EntityEnterFrame) => void) | null = null;

  /** 离开视野出口（#810；同上：按 id 拆节点，不接时静默丢弃） */
  static onEntityLeave: ((data: EntityLeaveFrame) => void) | null = null;

  /** 拾取结果出口（#325；组合根接线到 DropManager.applyPickedFrame，不接时结果被丢弃并告警） */
  static onPicked: ((data: PickResult) => void) | null = null;

  /**
   * 掉落出现出口（#802 / #804；组合根接线到 `DropManager.onDropSpawn`）
   *
   * 铺地**只走这一条**：击杀者与旁观者收到的是同一条广播、同一份形状，不存在「自己杀的
   * 走 settle、别人杀的走 monster-ai」两条路径（那正是旧实现铺两遍地雷的来源）。
   * 不接时静默丢弃（旧构建没有掉落实体概念，帧到达是正常的）。
   */
  static onDropSpawn: ((data: DropSpawnFrame) => void) | null = null;

  /** 掉落消失出口（#802 / #804；组合根接线到 `DropManager.onDropRemove`，不接时静默丢弃） */
  static onDropRemove: ((data: DropRemoveFrame) => void) | null = null;

  /** 稀有掉落公告出口（#802；组合根接线到 `DropManager.onDropNotice`，不接时公告不上屏） */
  static onDropNotice: ((data: DropNoticeFrame) => void) | null = null;

  /** 公告跑马灯出口（#1955；组合根接线到 `AnnouncementMarquee.play`，不接时静默丢弃 —— 新增帧） */
  static onAnnouncementMarquee: ((data: AnnouncementMarqueeFrame) => void) | null = null;

  /** 聊天广播出口（#395；组合根接线到 ChatStore.applyEntry，不接时帧被丢弃——聊天不上屏） */
  static onChat: ((data: ChatEntry) => void) | null = null;

  /** 任务进度出口（#396；组合根接线到 QuestStore.applyState，不接时帧被丢弃——进度靠打开面板时重拉） */
  static onQuest: ((data: QuestProgressFrame) => void) | null = null;

  /** 队伍快照出口（#399；组合根接线到 PartyStore.applySnapshot，不接时帧被丢弃——面板打开时重拉不到） */
  static onParty: ((data: PartySnapshot) => void) | null = null;

  /** 组队邀请出口（#399；组合根接线到 PartyStore.applyInvite，不接时邀请被静默丢弃） */
  static onPartyInvite: ((data: PartyInvite) => void) | null = null;

  /** 队友击杀分到的经验出口（#399；组合根接线到 StorageManager.applyPartyExpGain，不接时经验条不涨） */
  static onExpGain: ((data: PartyExpGain) => void) | null = null;

  /** 角色权威快照出口（#541；组合根接线到 StorageManager.applyServerRoleUpdate，不接时面板不会跟上服务端） */
  static onRoleUpdate: ((data: RoleAuthorityUpdate) => void) | null = null;

  /**
   * 服务端拒绝出口（#495；组合根接线到一句飘字）
   *
   * 与消息帧不同，**没接线时打日志而不是静默**：拒绝看不见比日志吵更糟（见 dispatchServerError）。
   */
  static onServerError: ((error: { code: number; message: string }) => void) | null = null;

  /**
   * 出手被拒出口（#1133；组合根接线）
   *
   * settle 帧的 `ok: false`（六道闸拒绝：dead / cross_map / range / cooldown / mp / rate / stunned）。
   * 之前只 console.warn —— 本地扣掉的蓝悬空、冷却钟漂移无从对齐，正是「蓝量弹回」的推手之一。
   * `skillId` 由 sendCast 记下的 castId 对账表反查（拒绝帧不带 skillId）；
   * 对不上（重连丢表、超长延迟）时缺省，只把机器可读的 `rejected` / `code` 交给上层。
   */
  static onCastRejected: ((rejected: CastRejected) => void) | null = null;

  /**
   * 出手被接受出口（#1137 批次 2；组合根接线到 `SkillManager.noteServerCooldown`）
   *
   * settle 帧的 `ok: true` 都走这里：`skillId` 由 sendCast 记下的 castId 对账表反查
   * （对不上时缺省）；`cooldownUntilMs` 是服务端记下的权威冷却结束时刻（服务端毫秒轴，
   * 无冷却技能缺省）—— 客户端冷却显示的唯一起点，本地不再自起时钟。
   * 没接线时冷却帧被丢弃（客户端回退成「等 roleUpdate 冷却表」）。
   */
  static onCastAccepted: ((accepted: { skillId?: string; cooldownUntilMs?: number }) => void) | null = null;

  /**
   * 位置修正出口（#811；组合根接线到 `AutoBattle.applyServerCorrection`）
   *
   * 服务端只在 `enforce` 档发这条帧，含义是「你客户端现在站的这个地方我不认」。
   * 没接线时静默丢弃 —— 玩家会看到的只是自己与别人不一致（比崩掉好）。
   */
  static onPosCorrect: ((frame: PosCorrectFrame) => void) | null = null;

  /**
   * 服务端寻路回执出口（#811；组合根接线到 `AutoBattle.applyServerPath`）
   *
   * 没接线时静默丢弃：客户端本地的 PathGrid 还在，路照样能走（只是不受服务端认可）。
   */
  static onPath: ((frame: PathFrame) => void) | null = null;

  /**
   * 小地图右键瞬移裁决出口（由 MapPreviewDialog 接线；回执 seq 对不上就丢，不落地）
   */
  static onMinimapTeleportResult: ((frame: MinimapTeleportResultFrame) => void) | null = null;

  /**
   * 位置上报的最小间隔（毫秒）：#768 提到 10Hz —— AI 目标检测与互见的采样节拍，
   * 与服务端广播节拍（10Hz）对齐；再快没有观感收益，只是纯流量
   */
  private static POSITION_INTERVAL = 100;
  private static lastPositionSentAt = 0;

  /**
   * 正在等应答的那一次换图意图（#606）
   *
   * 只留一条：玩家连点两个传送点时，只该有最后一次生效（前一条的回调会被
   * `cancelMapEnter` 以「放行」收尾 —— 它已经不表示玩家的意图了，静默丢弃即可）
   */
  private static pendingMapEnter: {
    mapId: string;
    settle: (result: MapEnterResult) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  /**
   * 正在等应答的那一次换线意图（#1016）
   *
   * 与 pendingMapEnter 同一纪律：**只留一条**。选线弹窗连点两行时，第二条请求被拒
   * （调用方拿 false 自己提示「正在切换中」），不静默顶掉前一条 —— 换线是可逆操作，
   * 服务端**总是**回帧，没有「丢了也不影响」的理由。
   */
  private static pendingChangeChannel: {
    settle: (result: ChangeChannelResult) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  /** 是否走服务端结算（灰度开关 × 通道在线；false 时调用方退回本地结算） */
  static get active(): boolean {
    return RealtimeClient.status === RealtimeStatus.Connected;
  }

  /**
   * 发起一次出手（调用前先判 `active`）
   * @param skillId 技能 id（真实 id —— 多个技能共用实现时不能拿实现函数猜）
   * @param targetId 目标实例 id（**服务端发的牌**，来自 world 快照；非单体技能传空串）
   * @param monsterKey 目标怪物 key（服务端据此查它的战斗数值表；非单体技能传空串）
   * @param spot 区域 / 群体技能的作用点（世界坐标；#824）。服务端会按施法距离夹取，
   *   所以这里给「玩家想去的位置」就行，超出射程由服务端截断（与本地截断同一口径）
   * @param pk true = 目标是**玩家**（#2119）：此时 `targetId` 是对方账号 id、`monsterKey` 传空串，
   *   服务端按人打（地图 PK 开关 / 距离 / 队友免伤全在那边判，客户端只是诚实地报「我打谁」）
   */
  static sendCast(skillId: string, targetId: string, monsterKey: string, spot?: { x: number; y: number }, pk?: boolean): void {
    this.castSeq += 1;
    // castId → skillId 对账（#1133）：settle 拒绝帧只带 castId，上层要拿 skillId 对齐冷却
    this.pendingCasts.set(this.castSeq, skillId);
    RealtimeClient.send({
      type: "cast",
      data: {
        castId: this.castSeq,
        skillId,
        targetId,
        monsterKey,
        ...(spot ? { x: spot.x, y: spot.y } : {}),
        ...(pk ? { pk: true as const } : {}),
      },
    });
  }

  /**
   * 进图登记（播种 / 恢复 / 换图都走这里）：只带地图 id —— 刷怪区配置已归服务端
   * （#295，从 Tiled 导入一次），空图播种、实例身份 / 血量 / 存活全部以服务端为准，
   * 权威快照以 `world` 帧回来（onWorld）。
   */
  static sendWorldJoin(mapId: string): void {
    this.lastJoin = { mapId };
    RealtimeClient.send({ type: "worldJoin", data: { mapId } });
  }

  /**
   * 请求进入一个副本定义（NPC「打开副本」按钮走这条；服务端判门槛后回 `dungeonEnterResult`，
   * 放行时紧跟 `world` 帧由场景重载接过去，见 Game.ts 的 onWorld）。
   * @returns 是否真的发出（通道不在线 / id 为空 = false，调用方据此提示）
   */
  static sendDungeonEnter(dungeonId: string): boolean {
    if (!this.active || !dungeonId) return false;
    RealtimeClient.send({ type: "dungeonEnter", data: { dungeonId } });
    return true;
  }

  /** 断线重连成功后重发最近一次进图登记（没有就不发；RealtimeClient 在 welcome 后调用） */
  static resendWorldJoin(): void {
    if (!this.lastJoin) return;
    RealtimeClient.send({ type: "worldJoin", data: { mapId: this.lastJoin.mapId } });
  }

  /**
   * 服务端把人挪到了别的图时对齐「最近一次进图」（#2404）：只改缓存、不另发 worldJoin
   *
   * 服务端已经落地并推了新图的 world 帧，紧接着加载的新场景会发 worldJoin；
   * 若不先对齐，场景重载 / 断线重连的空档里 `resendWorldJoin` 会拿旧图 id 去 join，
   * 服务端按副本门槛拒回一帧 `mapEnterResult(ok=false)`，客户端只看到一条「没有对应请求的换图结果」。
   */
  static syncLastJoin(mapId: string): void {
    if (mapId) this.lastJoin = { mapId };
  }

  /**
   * 上报自身位置（#323 AI 目标检测输入 + #324 玩家互见数据源；内部按 4Hz 节流，调用方可以每帧调）
   * @param mapId 当前地图 id
   * @param x 玩家世界坐标
   * @param y 玩家世界坐标
   * @param hp 当前血量（服务端用它判断目标是否已死）
   * @param moving 上报时刻是否在移动（互见的走路/待机演出依据；移动是玩家自己的事，客户端自报）
   * @param dir 上报时刻的朝向（#1978：8 向枚举串；朝向是上报者声明的意图，观看者照着播）
   */
  static sendPosition(mapId: string, x: number, y: number, hp: number, moving = false, dir = ""): void {
    const now = Date.now();
    if (now - this.lastPositionSentAt < this.POSITION_INTERVAL) return;
    this.lastPositionSentAt = now;
    // #768 帧瘦身：坐标整数像素（world 系本来就是整数刻度，小数是 Cocos 浮点累加的尾巴）
    RealtimeClient.send({ type: "pos", data: { mapId, x: Math.round(x), y: Math.round(y), hp, moving, dir } });
  }

  /** 换图重置位置上报节流（新图的第一帧位置要立刻送上去） */
  static resetPositionThrottle(): void {
    this.lastPositionSentAt = 0;
  }

  /**
   * 向服务端要一条到目标点的路（#811 第三道）
   *
   * 返回本次请求的序号（回执 `path.seq` 与它对不上就说明是过期回执）；连接不在 OPEN 态返回 0 ——
   * 调用方据此退回本地 PathGrid 寻路（离线 / 断线时照样能走，只是路点不被服务端认可）。
   *
   * 起点**不带**：服务端用它的权威位置算，客户端自报起点能把路算进墙里。
   */
  static requestPath(mapId: string, to: { x: number; y: number }): number {
    if (!this.active) return 0;
    this.pathSeq += 1;
    const sent = RealtimeClient.send({ type: "pathFind", data: { mapId, to, seq: this.pathSeq } });
    return sent ? this.pathSeq : 0;
  }

  /**
   * 请求服务端裁决小地图右键瞬移落点（返回序号，0 = 连接未就绪，不得本地瞬移）
   *
   * 起点不带：服务端用自己权威的在场位置核对地图。回执 `seq` 与这里对不上就是过期请求。
   */
  static requestMinimapTeleport(mapId: string, to: { x: number; y: number }): number {
    if (!this.active) return 0;
    this.pathSeq += 1;
    const sent = RealtimeClient.send({ type: "minimapTeleport", data: { mapId, to, seq: this.pathSeq } });
    return sent ? this.pathSeq : 0;
  }

  /** 换图前清掉旧图的幂等账（怪物管理器清场时调用；旧图的世界状态不受影响） */
  static resetTargets(): void {
    RealtimeClient.send({ type: "targetsReset" });
  }

  /**
   * 发一条聊天消息（#395）。连接不在 OPEN 态返回 false —— 调用方据此提示「通道未连接」，
   * 而不是把消息塞进本地列表假装发成功（回显才是成功）。
   */
  static sendChat(channel: ChatChannel, text: string, toRoleId?: string): boolean {
    return RealtimeClient.send({ type: "chat", data: { channel, text, toRoleId } });
  }

  /**
   * 拾取地面上的**一件**掉落物（#802 起按实体 id 定位）
   *
   * 以前是 `castId + drops 下标`（击杀那次的账本定位）—— 那套只在「自己杀、自己捡」时成立，
   * 别人的掉落根本没有那个账本。掉落变成世界实体之后，定位自然是实体自己的 id：谁掉的、
   * 掉在哪、谁能捡都由服务端判，客户端只需要说「我要这一件」。
   *
   * 结果以 picked 帧回来（onPicked）。发送失败（连接不在 OPEN 态）返回 false ——
   * 调用方据此保留在途标记，等通道恢复后再试。
   */
  static sendPick(dropId: string): boolean {
    return RealtimeClient.send({ type: "pick", data: { dropId } });
  }

  /**
   * 铺地只有这一条入口的两半之一（另一半是 `world.drops` 快照）
   *
   * 不接时**静默丢弃**：这是新增帧，旧构建 / 单测环境没有处理者属正常。
   */
  static dispatchDropSpawn(data: unknown): void {
    const frame = data as DropSpawnFrame | null;
    if (!frame || !Array.isArray(frame.drops)) return;
    if (!this.onDropSpawn) return;
    this.onDropSpawn(frame);
  }

  /** 掉落消失（被捡走 / 过期 / 被挤掉）：同样的口径，不接时静默丢弃 */
  static dispatchDropRemove(data: unknown): void {
    const frame = data as DropRemoveFrame | null;
    if (!frame || !Array.isArray(frame.dropIds)) return;
    if (!this.onDropRemove) return;
    this.onDropRemove(frame);
  }

  /** 稀有掉落公告：不接时静默丢弃（旧构建没有这一帧） */
  static dispatchDropNotice(data: unknown): void {
    const frame = data as DropNoticeFrame | null;
    if (!frame || !Array.isArray(frame.items)) return;
    if (!this.onDropNotice) return;
    this.onDropNotice(frame);
  }

  /**
   * 公告跑马灯播放指令（#1955）：形状校验（seq 数字 + text 字符串）后交给组合根。
   *
   * 不接时**静默丢弃**：这是新增帧，旧构建没有跑马灯属正常（与 dropSpawn 同口径）。
   * 客户端不在这里做任何存储 / 去重 —— seq 判重与优先级调度留给表现层那几个内存变量。
   */
  static dispatchAnnouncementMarquee(data: unknown): void {
    const frame = data as AnnouncementMarqueeFrame | null;
    if (!frame || typeof frame.seq !== "number" || !Number.isFinite(frame.seq)) return;
    if (typeof frame.text !== "string" || !frame.text) return;
    if (!this.onAnnouncementMarquee) return;
    // 旧服务端帧没有 priority：只发公告列表，按 high 保持原行为；未知值一律按 normal（不打断）
    const priority: AnnouncementMarqueePriority =
      frame.priority === "high" ? "high" :
      frame.priority === "normal" ? "normal" :
      frame.priority === undefined ? "high" : "normal";
    this.onAnnouncementMarquee({ seq: frame.seq, text: frame.text, priority });
  }

  /** RealtimeClient 收到 settle 帧后走这里（ok 与拒绝都在内） */
  static dispatchSettle(data: unknown): void {
    const settle = data as CombatSettleOk | CombatSettleError | null;
    if (!settle || typeof settle !== "object") return;
    // castId 对账清账：ok / 被拒都要清（重复投递的 duplicate 帧也清，表不陪会话涨）
    const skillId = this.pendingCasts.get(settle.castId);
    this.pendingCasts.delete(settle.castId);
    if (settle.ok === false) {
      // 被拒的出手等于没打出去（#1133）：交给上层表现——cooldown 按 remainMs 对齐本地冷却钟、
      // mp 飘「蓝不足」（帧里带 have/need）；没接线时只 warn（表照清，拒绝不上屏）
      console.warn(`[combat] 出手被拒（castId=${settle.castId} code=${settle.code}）：${settle.message}`);
      this.onCastRejected?.({
        castId: settle.castId,
        skillId,
        rejected: (settle as CombatSettleError).rejected,
        code: settle.code,
        message: settle.message,
        remainMs: (settle as CombatSettleError).remainMs,
        need: (settle as CombatSettleError).need,
        have: (settle as CombatSettleError).have,
      });
      return;
    }
    if (!this.onSettle) {
      console.warn("[combat] 收到结算但没有处理者（onSettle 未接线），结果被丢弃");
      return;
    }
    // 权威冷却（#1137 批次 2）：放行的出手把服务端记的冷却结束时刻交给上层起表；
    // 拒绝的出手走 onCastRejected 的 remainMs 对齐 —— 两条路合起来冷却显示全是服务端值
    const ok = settle as CombatSettleOk;
    this.onCastAccepted?.({ skillId, cooldownUntilMs: ok.cooldownUntilMs });
    this.onSettle(settle);
  }

  /**
   * RealtimeClient 收到 statuses 帧后走这里（#826 第三批）
   *
   * 与 settle 里的 `statuses` 是**同一种载荷**（整份快照），所以直接交给同一个
   * 处理者：`StatusManager.applyFromServer` 整表重建图标栏，不做增量。
   * 未接线时只记一条 —— 状态在服务端已经生效（出手 / 移动都会被拒），
   * 丢的只是客户端的图标显示。
   */
  static dispatchStatuses(data: unknown): void {
    const payload = data as { statuses?: CombatStatusEntry[] } | null;
    if (!payload || !Array.isArray(payload.statuses)) return;
    if (!this.onStatuses) {
      console.warn("[combat] 收到状态快照但没有处理者（onStatuses 未接线），快照被丢弃");
      return;
    }
    this.onStatuses(payload.statuses);
  }

  /** RealtimeClient 收到 world 帧后走这里（进图应答与重生广播同形） */
  static dispatchWorld(data: unknown): void {
    const snapshot = data as WorldSnapshot | null;
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.monsters)) return;
    // 记下所在线（#1016）：小地图标题与选线弹窗读它。没带 channel 的旧服务端帧不动它
    if (typeof snapshot.channel === "number" && Number.isFinite(snapshot.channel)) this.lastChannel = snapshot.channel;
    if (!this.onWorld) {
      console.warn("[world] 收到世界快照但没有处理者（onWorld 未接线），快照被丢弃");
      return;
    }
    this.onWorld(snapshot);
  }

  /** RealtimeClient 收到 monster-ai 帧后走这里（#323：位置增量 + 普攻命中事件） */
  static dispatchMonsterAi(data: unknown): void {
    const frame = data as MonsterAiFrame | null;
    if (!frame || typeof frame !== "object" || !Array.isArray(frame.monsters) || !Array.isArray(frame.hits)) return;
    // 帧龄采样（#767）：诊断关着时是空操作
    NetDiagnostics.noteFrame("monster-ai");
    if (!this.onMonsterAi) {
      console.warn("[monster-ai] 收到 AI 广播但没有处理者（onMonsterAi 未接线），帧被丢弃");
      return;
    }
    this.onMonsterAi(frame);
  }

  /** RealtimeClient 收到 players 帧后走这里（#324：互见增量 + 快照兜底 + 离开事件） */
  static dispatchPlayers(data: unknown): void {
    const frame = data as PlayersFrame | null;
    if (!frame || typeof frame !== "object" || !Array.isArray(frame.players) || !Array.isArray(frame.left)) return;
    // 帧龄采样（#767）：诊断关着时是空操作
    NetDiagnostics.noteFrame("players");
    if (!this.onPlayers) {
      // 没接线不告警：旧客户端构建（没接 OtherPlayerManager）收到 players 帧是正常现象
      return;
    }
    this.onPlayers(frame);
  }

  /**
   * RealtimeClient 收到 entityEnter 帧后走这里（#810：刚进入视野的怪与玩家）
   *
   * 形状校验只做「两个数组都在」：这一帧不是战斗结算，畸形帧最坏是少建两个节点，
   * 下一拍服务端不会重发 —— 但真正的防线在服务端（帧由它组），客户端不做逐字段深校验。
   */
  static dispatchEntityEnter(data: unknown): void {
    const frame = data as EntityEnterFrame | null;
    if (!frame || typeof frame !== "object" || !Array.isArray(frame.monsters) || !Array.isArray(frame.players)) return;
    // 不做帧龄采样（#767 的两条是持续广播，帧龄＝同步延迟；这一帧是事件性的，没有帧龄可言）
    // 没接线不告警：旧客户端构建（没有 AOI）收到这一帧是正常现象
    if (!this.onEntityEnter) return;
    this.onEntityEnter(frame);
  }

  /** RealtimeClient 收到 entityLeave 帧后走这里（#810：离开视野 —— 只带 id，客户端拆节点） */
  static dispatchEntityLeave(data: unknown): void {
    const frame = data as EntityLeaveFrame | null;
    if (!frame || typeof frame !== "object" || !Array.isArray(frame.monsters) || !Array.isArray(frame.players)) return;
    if (!this.onEntityLeave) return;
    this.onEntityLeave(frame);
  }

  /** RealtimeClient 收到 picked 帧后走这里（#325：成功与拒绝都在内） */
  static dispatchPicked(data: unknown): void {
    const result = data as PickResult | null;
    if (!result || typeof result !== "object" || typeof result.ok !== "boolean") return;
    if (!this.onPicked) {
      console.warn("[drop] 收到拾取结果但没有处理者（onPicked 未接线），结果被丢弃");
      return;
    }
    this.onPicked(result);
  }

  /** RealtimeClient 收到 chat 帧后走这里（#395：含发送者自己的回显） */
  static dispatchChat(data: unknown): void {
    const entry = data as ChatEntry | null;
    if (!entry || typeof entry !== "object" || !entry.from || typeof entry.text !== "string") return;
    if (!this.onChat) return;
    this.onChat(entry);
  }

  /** RealtimeClient 收到 quest 帧后走这里（#396：只推给本人，进度变化即上屏） */
  static dispatchQuest(data: unknown): void {
    const frame = data as QuestProgressFrame | null;
    if (!frame || typeof frame !== "object" || typeof frame.questId !== "string" || !frame.questId) return;
    if (typeof frame.status !== "string") return;
    if (!this.onQuest) return;
    this.onQuest(frame);
  }

  /**
   * 发一个队伍动作（#399）
   *
   * 队伍交互**只走帧不走 HTTP**：邀请必须即时送达，而 HTTP 落在存档进程、
   * WS 在实时进程 —— 存档进程推不到别人的通道上。返回 false = 连接不在 OPEN 态
   * （调用方据此提示「通道未连接」，别把动作当成已发出）。
   */
  static sendParty(action: PartyAction, roleId?: string): boolean {
    return RealtimeClient.send({ type: "party", data: roleId ? { action, roleId } : { action } });
  }

  /** RealtimeClient 收到 party 帧后走这里（#399：成员 / 队长 / 人数变化，空 partyId = 我不在队伍） */
  static dispatchParty(data: unknown): void {
    const snapshot = data as PartySnapshot | null;
    if (!snapshot || typeof snapshot !== "object" || typeof snapshot.partyId !== "string") return;
    if (!Array.isArray(snapshot.members)) return;
    if (!this.onParty) {
      console.warn("[party] 收到队伍快照但没有处理者（onParty 未接线），快照被丢弃");
      return;
    }
    this.onParty(snapshot);
  }

  /** RealtimeClient 收到 partyInvite 帧后走这里（#399） */
  static dispatchPartyInvite(data: unknown): void {
    const invite = data as PartyInvite | null;
    if (!invite || typeof invite !== "object" || typeof invite.fromRoleId !== "string" || !invite.fromRoleId) return;
    if (!this.onPartyInvite) return;
    this.onPartyInvite(invite);
  }

  /** RealtimeClient 收到 expGain 帧后走这里（#399：队友击杀，我分到的那一份已经入账） */
  static dispatchExpGain(data: unknown): void {
    const gain = data as PartyExpGain | null;
    if (!gain || typeof gain !== "object" || typeof gain.exp !== "number" || typeof gain.revision !== "number") return;
    if (!this.onExpGain) return;
    this.onExpGain(gain);
  }

  /** RealtimeClient 收到 roleUpdate 帧后走这里（#541：属性 / 战斗力 / 货币的权威值到了） */
  static dispatchRoleUpdate(data: unknown): void {
    const update = data as RoleAuthorityUpdate | null;
    if (!update || typeof update !== "object") return;
    // combat 已从帧移除（2026-12-15）：帧合法性改看 revision + level 两个必需字段
    if (typeof update.revision !== "number" || typeof update.level !== "number") return;
    if (!this.onRoleUpdate) return;
    this.onRoleUpdate(update);
  }

  /** RealtimeClient 收到 posCorrect 帧后走这里（#811：服务端不认我刚才所在的位置） */
  static dispatchPosCorrect(data: unknown): void {
    const frame = data as PosCorrectFrame | null;
    if (!frame || typeof frame !== "object") return;
    if (typeof frame.x !== "number" || !Number.isFinite(frame.x)) return;
    if (typeof frame.y !== "number" || !Number.isFinite(frame.y)) return;
    if (typeof frame.mapId !== "string") return;
    if (!this.onPosCorrect) return;
    this.onPosCorrect(frame);
  }

  /** RealtimeClient 收到 path 帧后走这里（#811：服务端算好的路点，取代本地 A* 的结果） */
  static dispatchPath(data: unknown): void {
    const frame = data as PathFrame | null;
    if (!frame || typeof frame !== "object") return;
    if (typeof frame.seq !== "number" || !Array.isArray(frame.points)) return;
    if (typeof frame.unreachable !== "boolean") return;
    if (!this.onPath) return;
    this.onPath(frame);
  }

  /** RealtimeClient 收到 minimapTeleportResult 帧后走这里（服务端裁决的瞬移落点） */
  static dispatchMinimapTeleportResult(data: unknown): void {
    const frame = data as MinimapTeleportResultFrame | null;
    if (!frame || typeof frame !== "object") return;
    if (typeof frame.seq !== "number" || typeof frame.mapId !== "string") return;
    if (typeof frame.ok !== "boolean") return;
    if (!Number.isFinite(frame.x) || !Number.isFinite(frame.y)) return;
    if (!this.onMinimapTeleportResult) return;
    this.onMinimapTeleportResult(frame);
  }

  /**
   * 服务端拒绝（#495）：`{ type: "error", data: { code, message } }`
   *
   * 聊天限频 / 组队失败 / 参数不合法都走这条帧。之前客户端没有这个分支，
   * 帧被直接吞掉 —— 玩家点完按钮什么都不发生，只能反复点。这里只做两件事：
   * 形状校验 + 交给组合根飘一句；**没接线时打日志**（不要像消息帧那样静默返回：
   * 拒绝看不见比日志吵更糟）。
   */
  static dispatchServerError(data: unknown): void {
    const payload = (data ?? {}) as { code?: unknown; message?: unknown };
    const code = typeof payload.code === "number" ? payload.code : 0;
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    if (!message) {
      console.warn(`[realtime] 服务端拒绝了请求（业务码 ${code}），但没有给出原因`);
      return;
    }
    if (!this.onServerError) {
      console.warn(`[realtime] 服务端拒绝：${message}（业务码 ${code}，界面未接线）`);
      return;
    }
    this.onServerError({ code, message });
  }

  /** 副本进入判定（服务端权威）：只做形状校验，提示与关窗交给组合根接线 */
  static dispatchDungeonEnterResult(data: unknown): void {
    const payload = (data ?? {}) as {
      dungeonId?: unknown;
      label?: unknown;
      ok?: unknown;
      field?: unknown;
      need?: unknown;
    };
    const fields = [
      "unknown", "disabled", "level", "limit", "member_limit", "party",
      "players", "zone", "combat", "full", "closed", "expired", "forbidden",
    ];
    const result: DungeonEnterResult = {
      dungeonId: typeof payload.dungeonId === "string" ? payload.dungeonId : "",
      label: typeof payload.label === "string" ? payload.label : "",
      ok: payload.ok === true,
      field: typeof payload.field === "string" && fields.indexOf(payload.field) >= 0
        ? (payload.field as DungeonEnterResult["field"])
        : undefined,
      need: typeof payload.need === "number" && Number.isFinite(payload.need) ? payload.need : undefined,
    };
    if (!this.onDungeonEnterResult) {
      console.warn("[dungeon] 收到副本进入结果但没有处理者（onDungeonEnterResult 未接线），结果被丢弃");
      return;
    }
    this.onDungeonEnterResult(result);
  }

  /**
   * 换图意图的判定结果（#606）：服务端只回答「能不能去」，切不切场景由调用方决定
   *
   * `ok = false` 时带 `field` / `need` / `mapLabel`，调用方按 `field` 取文案
   * （`GameHelper.mapEnterRejectText`），服务端不生产中文句子。
   */
  static dispatchMapEnterResult(data: unknown): void {
    const payload = (data ?? {}) as {
      mapId?: unknown;
      ok?: unknown;
      field?: unknown;
      need?: unknown;
      mapLabel?: unknown;
    };
    const mapId = typeof payload.mapId === "string" ? payload.mapId : "";
    const result: MapEnterResult = {
      mapId,
      ok: payload.ok === true,
      field: payload.field === "level" || payload.field === "dungeon" ? payload.field : undefined,
      need: typeof payload.need === "number" && Number.isFinite(payload.need) ? payload.need : undefined,
      mapLabel: typeof payload.mapLabel === "string" ? payload.mapLabel : undefined,
    };
    const pending = this.pendingMapEnter;
    // 只认「上一次问的那张图」：迟到的应答（超时之后才回来）不该替玩家做第二次决定
    if (!pending || pending.mapId !== mapId) {
      console.warn(`[realtime] 收到没有对应请求的换图结果（mapId=${mapId || "?"}，ok=${result.ok}）`);
      return;
    }
    this.pendingMapEnter = null;
    clearTimeout(pending.timer);
    pending.settle(result);
  }

  /**
   * 问一次「我能不能去这张图」（#606：换图门槛在服务端判）
   *
   * @param mapId  目标地图 id
   * @param settle 判定回来时调用（**必定调用一次**：超时也调，`ok = true` 表示按本地判据放行）
   * @param timeoutMs 多久没应答就按本地判据走 —— 服务端卡住不该让人点不了传送
   */
  static requestMapEnter(mapId: string, settle: (result: MapEnterResult) => void, timeoutMs = 3_000): void {
    // 上一次还在等：直接放弃它（玩家连点了两个传送点，只该有最后一次生效）
    this.cancelMapEnter();
    const timer = setTimeout(() => {
      if (this.pendingMapEnter?.mapId !== mapId) return;
      this.pendingMapEnter = null;
      // 服务端没应答：按**本地**判据放行（与「通道不在线」同一套回滚语义）。
      // 本地那份判据已经在 changeOnMap 里过了一遍，所以这里不会把人放进够不着的图
      console.warn(`[realtime] 换图判定超时（${mapId}），按本地判据放行`);
      settle({ mapId, ok: true });
    }, timeoutMs);
    this.pendingMapEnter = { mapId, settle, timer };
    RealtimeClient.send({ type: "mapEnter", data: { mapId } });
  }

  /**
   * 撤掉还没回来的换图请求（玩家又点了一次 / 场景销毁时调用）
   *
   * **不回调**：这次请求已经不表示玩家的意图了，替它做决定（放行或拒绝）都是错的。
   */
  static cancelMapEnter(): void {
    const pending = this.pendingMapEnter;
    if (!pending) return;
    this.pendingMapEnter = null;
    clearTimeout(pending.timer);
  }

  /** 当前所在线（#1016；0 = 公共线。显示层读，别拿它做本地决策 —— 线归服务端定） */
  static get currentChannel(): number {
    return this.lastChannel;
  }

  /** 离开游戏时清掉线状态（回选角 / 登录后上一次的线不该被带进新会话的标题里） */
  static resetChannel(): void {
    this.lastChannel = 0;
  }

  /**
   * 换线（#1000 / #1016）：只换房间，不换图 —— 不重进场景、不动坐标、不走等级门槛
   *
   * @param channel 目标线号（`0` = 公共线；超出 `maxChannels` 的值服务端会拒，客户端先拿配置挡一层）
   * @param settle  结果回来时调用（**必定调用一次**：超时也算，`timedOut = true`）
   * @param timeoutMs 多久没应答就按失败收场 —— 服务端卡住不该让弹窗永远转圈
   * @returns 是否真的发了（通道不在线 / 已有一条在途 = false，调用方据此提示，不假装发了）
   */
  static requestChangeChannel(channel: number, settle: (result: ChangeChannelResult) => void, timeoutMs = 3_000): boolean {
    // 换线是纯实时通道操作：通道不在线就发不出去（服务端连人都找不到），调用方要提示而不是干等
    if (!this.active) return false;
    if (this.pendingChangeChannel) return false;
    const timer = setTimeout(() => {
      const pending = this.pendingChangeChannel;
      if (!pending) return;
      this.pendingChangeChannel = null;
      console.warn(`[realtime] 换线判定超时（channel=${channel}），按失败收场`);
      settle({ ok: false, channel: this.lastChannel, mapId: this.lastJoin?.mapId ?? "", timedOut: true });
    }, timeoutMs);
    this.pendingChangeChannel = { settle, timer };
    RealtimeClient.send({ type: "changeChannel", data: { channel } });
    return true;
  }

  /** 撤掉还没回来的换线请求（场景销毁时调用；不回调 —— 与 cancelMapEnter 同一纪律） */
  static cancelChangeChannel(): void {
    const pending = this.pendingChangeChannel;
    if (!pending) return;
    this.pendingChangeChannel = null;
    clearTimeout(pending.timer);
  }

  /**
   * 换线判定结果（#1000：成功也回这一帧；真的换了房间时**紧跟着**还有一帧 `world`）
   *
   * `field` 与 `mapEnterResult` 同一套取值风格 —— 服务端不生产面向玩家的句子，
   * 客户端按 `field` 取自己的文案；没等到帧按失败收场（`timedOut`）。
   */
  static dispatchChangeChannelResult(data: unknown): void {
    const payload = (data ?? {}) as {
      ok?: unknown;
      channel?: unknown;
      mapId?: unknown;
      field?: unknown;
      suggestChannel?: unknown;
      need?: unknown;
    };
    const result: ChangeChannelResult = {
      ok: payload.ok === true,
      channel: typeof payload.channel === "number" && Number.isFinite(payload.channel) ? payload.channel : this.lastChannel,
      mapId: typeof payload.mapId === "string" ? payload.mapId : "",
      field:
        payload.field === "full" || payload.field === "unknown" || payload.field === "zone" ? payload.field : undefined,
      suggestChannel: typeof payload.suggestChannel === "number" && Number.isFinite(payload.suggestChannel) ? payload.suggestChannel : undefined,
      need: typeof payload.need === "number" && Number.isFinite(payload.need) ? payload.need : undefined,
    };
    const pending = this.pendingChangeChannel;
    if (!pending) {
      console.warn(`[realtime] 收到没有对应请求的换线结果（channel=${result.channel}，ok=${result.ok}）`);
      return;
    }
    this.pendingChangeChannel = null;
    clearTimeout(pending.timer);
    // 成功先记账：world 帧随后也会带（同一条），但选线弹窗关窗要立刻用上正确的线号
    if (result.ok) this.lastChannel = result.channel;
    pending.settle(result);
  }
}

/** 换图判定结果（协议见 realtime.protocol 的 RealtimeMapEnterResultMessage） */
export interface MapEnterResult {
  mapId: string;
  ok: boolean;
  /** 缺哪一项（`ok = true` 时没有）；`unknown` = 图不存在，`start` = 还没有位置记录、只准进新手村，`dungeon` = 副本地图不能直接进 */
  field?: "level" | "unknown" | "start" | "dungeon";
  /** 这张图要求的值（`ok = true` 时没有） */
  need?: number;
  /** 图名（提示里要用） */
  mapLabel?: string;
}

/**
 * 换线判定结果（协议见 realtime.protocol 的 RealtimeChangeChannelResultMessage；#1000 / #1016）
 *
 * `channel` 是**换完之后实际所在**的线 —— 失败时是原来那条，客户端据此把选中态改回去。
 * `field` 与 `mapEnterResult` 同一套取值风格（服务端不生产中文句子）；
 * `timedOut` 是客户端自己的标记：没等到应答就超时了，与服务端拒的失败分开提示。
 */
export interface ChangeChannelResult {
  ok: boolean;
  /** 换完之后所在的线（失败 = 原线） */
  channel: number;
  mapId: string;
  /** 失败原因：`full` = 那条线满了、`unknown` = 这张图没有这条线、`zone` = 本区维护中 / 已合并 */
  field?: "full" | "unknown" | "zone";
  /** 一条能进的线（`field = "full"` 且确实还有空线时才有，提示里给玩家指路用） */
  suggestChannel?: number;
  /** 单线容量（`field = "full"` 时有） */
  need?: number;
  /** 没等到应答（客户端超时收场；与服务端拒绝区分开） */
  timedOut?: boolean;
}

/** 服务端拒绝一次结算的形状（协议见 realtime.protocol 的 RealtimeSettleError） */
export interface CombatSettleError {
  castId: number;
  ok: false;
  code: string;
  message: string;
  /**
   * 判定链（#813）的拒绝分类：`dead` / `cross_map` / `range` / `cooldown` / `mp` / `rate`
   *
   * 只在**闸拒绝**时出现（协议错 / 未知目标这些仍只有 `code`）。#1133 起交给
   * `onCastRejected` 上层表现：cooldown 按权威 remainMs 对齐本地冷却钟、mp 飘「蓝不足」，
   * 其余仍按「这一发没打出去」静默——本地状态漂了，roleUpdate 帧会把它带回正。
   *
   * `stunned`（#826 第三批）是「被眩晕 / 麻痹控制着」：这一发没打出去，等状态掉完再放，
   * 与 `dead` 同类处理。
   */
  rejected?: "dead" | "cross_map" | "range" | "cooldown" | "mp" | "stunned";
  /** 冷却闸专用：还要等多少毫秒 */
  remainMs?: number;
  /** 耗蓝闸专用：需要多少法力 / 当前多少（可飘「蓝不足 40/12」） */
  need?: number;
  have?: number;
}
