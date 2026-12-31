/**
 * 实时通道：协议与常量（**唯一来源**）
 *
 * 这一层刻意做得极薄 —— 它要解决的是「有一条随时能说话的管子」，不是「说话的内容」。
 * 协议由三段组成：
 *
 * 1. 通道本身：连上先给一句 `welcome`（带上账号与心跳间隔，客户端据此配自己的定时器，
 *    而不是把间隔写死在客户端）；客户端发 `ping`，服务端回 `pong` —— **应用层**心跳。
 *    浏览器拿不到协议层的 ping/pong 帧（那是 `ws` 自己处理的），客户端要量往返、
 *    要判断「多久没响应算掉线」，只能靠自己发；
 * 2. 战斗指令（#34）：客户端发 `cast`（我放了什么技能、打向谁），服务端按**自己的属性表**
 *    算出结算结果回 `settle` —— 客户端从此只是表现层，不再自己决定伤害；
 *    `targetsReset` 清空该账号的幂等账（旧结果不该在新会话里继续重发）；
 * 3. 世界权威（#35）：客户端发 `worldJoin`（进图播种：地图 id + 刷怪计划），服务端持有
 *    怪物实例（hp / 存活 / 出生点，tick 驱动重生）并以 `world` 帧下发权威状态；
 *    实例 id 由服务端发牌，cast 的 targetId 用的就是它；
 *    进图门槛（#606）也在这一段：客户端先发 `mapEnter` 问一句（回 `mapEnterResult`），
 *    落地时 `worldJoin` 再判一次 —— 判据只有服务端一处（`MapService.enterRejectOf`）；
 *    分线（#1000）同属这一段：`worldJoin` 带 `preferChannel` 选线、`changeChannel` 换线，
 *    选哪条线由世界层按容量现算（`RoomManager.pickSlot`），**客户端不自己数人**；
 * 4. 其余一律回 `error` 帧，**不断开连接** —— 一条不认识的消息不该让玩家的通道断掉。
 * 掉落拾取（#325）同走这条管子：客户端发 `pick`（拾哪一次击杀的第几件掉落），
 * 服务端按账本原子入包并以 `picked` 帧回结果。
 */

/** 实时通道的路径段；HTTP 的取票据接口与 WS 的升级路径共用它（写在一处就不会两边对不上） */
export const REALTIME_PATH = "realtime";

/**
 * 一条连接代表的身份
 *
 * 由 HTTP 那侧（`POST /realtime/ticket`）填进来 —— 也就是 **AuthGuard 的结论**。
 * 实时通道自己不产生身份，只是把它带过握手这一段。
 */
export interface RealtimeIdentity {
  /** 账号 id（观察者 = 管理员 id） */
  id: string;
  /** 账号名（观察者 = 管理员名） */
  username: string;
  /**
   * 管理端只读观察者（2026-12-16）：带值时这条连接只看实时监控快照，
   * 不建玩家身份、不进 connections、不参与战斗/广播。区 id 决定它在哪个分片被接住。
   */
  observer?: { zoneId: number };
  /**
   * 连接频道（阶段二 三通道）：缺省 = `self`。`map`/`combat` 连接只收对应广播，
   * 不进 connections、不建玩家身份。见 RealtimeTicket.c。
   */
  channel?: "self" | "map" | "combat";
}

/** 服务端 → 客户端：连接就绪 */
export interface RealtimeWelcomeMessage {
  type: "welcome";
  data: RealtimeWelcome;
}

export interface RealtimeWelcome {
  /** 连接代表的账号 id */
  userId: string;
  /** 账号名（客户端展示用） */
  username: string;
  /** 服务端存活探测间隔（毫秒），客户端据此决定自己的空闲判定 */
  heartbeatMs: number;
  /** 服务端当前时间（毫秒）—— 客户端可据此算一次性的时钟偏移 */
  serverTime: number;
}

/** 客户端 → 服务端：应用层心跳 */
export interface RealtimePingMessage {
  type: "ping";
}

/** 服务端 → 客户端：心跳应答 */
export interface RealtimePongMessage {
  type: "pong";
  data: {
    serverTime: number;
  };
}

/** 服务端 → 客户端：这条消息处理不了（连接照旧） */
export interface RealtimeErrorMessage {
  type: "error";
  data: {
    message: string;
    /**
     * 业务码（#399 起带上）
     *
     * 只有需要客户端分辨「哪一种拒绝」的帧才带（队伍：满员 50122 / 只有队长能踢 50124…）——
     * 客户端拿码决定提示语，拿不到就只用 message。老客户端忽略这个字段即可。
     */
    code?: number;
  };
}

//#region 战斗指令（#34：伤害结算上移服务端）

/** 客户端 → 服务端：出手（我放了什么技能、打向谁） */
export interface RealtimeCastMessage {
  type: "cast";
  data: {
    /**
     * 出手序号（**幂等键**）：同一次会话内单调递增。
     * 网络层重传 / 客户端重复投递同一序号时，服务端不重复结算，原样回上一次的结果。
     */
    castId: number;
    /** 技能 id（configs/skill，如 "1000" 基础剑术） */
    skillId: string;
    /**
     * 目标实例 id：客户端给场上每只怪生成的**会话内唯一**标识（世界权威前，怪还在客户端刷，
     * 实例身份只能它给；怪物的**数值**一律来自服务端的 monsters 表，不信任客户端）
     *
     * `pk = true` 时它是**目标账号 id**（#2119：玩家互殴的目标身份就是账号，服务端发牌，
     * 客户端伪造不出别人的账号 —— 只能伪造「打谁」，那由服务端的同图 / 距离 / 队伍 / 地图开关判）。
     */
    targetId: string;
    /**
     * 目标怪物 key（configs/monster 的关联键，如 "1"；服务端据此查战斗数值表）
     *
     * `pk = true` 时为空串：这一发打的不是怪，服务端不读这张表。
     */
    monsterKey: string;
    /**
     * 区域 / 群体技能的作用点（世界坐标；#824）
     *
     * 只有 `target_type` 不是单体（0 区域 / 2 群体）时才有意义 —— 这类技能的「目标」
     * 是一块地，不是一只怪。**服务端不信这个坐标**：会先按施法者位置把它夹到
     * `skills.distance` 半径内再算命中集合（与客户端 `skill_1008` 的 `Math.min(travel, distance)`
     * 同一口径），所以改包报一个远处落点也打不到半径外的东西。
     */
    x?: number;
    y?: number;
    /**
     * true = 本次出手的目标是**玩家**（#2119 PVP）
     *
     * 只有这个标记为真时 `targetId` 才是账号 id、`monsterKey` 才允许为空。不设默认值的理由
     * 与其它布尔开关一致：老客户端不带它 = 一律当打怪，行为与改动前完全一样。
     */
    pk?: true;
  };
}

/** 客户端 → 服务端：本账号记着的目标全部作废（换图时发；旧图的目标不该再结算） */
export interface RealtimeTargetsResetMessage {
  type: "targetsReset";
}

/**
 * 生效中的一个状态（#822）：客户端图标栏的权威数据
 *
 * 整份快照下发（不是增量）：客户端 `StatusManager` 按它**整表重建**，不做加加减减 ——
 * 增量协议里「漏了一条」的后果是图标永远不消失，而整表重建最多错一次。
 */
export interface RealtimeStatusEntry {
  /** 状态 id（statuses.id，客户端据此查图标 / 特效 / 名称） */
  id: string;
  /** 层数（#1713 起叠层下线，恒 1；字段保留兼容还没更新协议的旧客户端） */
  stacks: number;
  /** 还剩多少毫秒（客户端按它本地倒计时，不必服务端再推一次到期帧） */
  remainingMs: number;
  /**
   * 永久状态（#1798：贵族特权状态）
   *
   * `true` = 不倒计时、不因死亡 / 下线清空 —— 它是「充值额度 + 贵族配置」读时现算出来的
   * 虚拟状态，不落在 `role_status` 表里。客户端 `StatusManager` 把它的到期时刻记成
   * `Infinity`，`tick()` 自然不会移除；`remainingMs` 只对限时状态有意义。
   *
   * 可选字段：老服务端 / 老客户端互认时不带它 = 一律按时限状态处理，行为与改动前一致。
   */
  permanent?: boolean;
}

/**
 * 群体 / 区域技能命中的一只（#824）
 *
 * 一次施放可能打中多只，每一只的伤害都是独立掷的（各自的攻击区间随机、各自吃自己的防御），
 * 所以这里必须逐只给结果 —— 拿一次掷骰的结果套到 N 只身上会让「同一刀打死五只」变得可预测。
 * 击杀奖励也逐只算（经验各自按击杀者与那只怪的等级差算，掉落各自抽），所以 `reward` 在这个
 * 层级而不是顶层。
 */
export interface RealtimeSettleHit {
  targetId: string;
  monsterKey: string;
  damage: number;
  hp: number;
  maxHp: number;
  killed: boolean;
  /**
   * true = 这一只被打出了暴击（#826）
   *
   * 逐只标：一次区域施放里可能只爆一只，客户端按 hit 播特效。缺字段就是没暴击
   * （不写 `false` —— 省带宽，也让「服务端没实现暴击」与「这一发没爆」在抓包时区分得开）。
   */
  critical?: true;
  /**
   * 这一只被挂上的状态 id（#826 第三批；`skills.status_id`，缺省 = 没带状态）
   *
   * 打死的那一只**不带**（给尸体挂状态没有意义）。客户端可据此在怪身上播一次
   * 控制 / 燃烧特效 —— 怪物没有图标栏，状态本身由服务端 AI 认。
   */
  status?: string;
  /** 这一只被击杀时的奖励（只有 killed 才带） */
  reward?: RealtimeKillReward;
}

/** 结算结果（ok = 服务端真的算了一次） */
export interface RealtimeSettleOk {
  castId: number;
  ok: true;
  skillId: string;
  targetId: string;
  /**
   * true = 这一发的目标是**玩家**（#2119 PVP），`targetId` 是目标账号 id
   *
   * 客户端据此**不要**拿 `targetId` 去怪物表里找血条 / 播怪物死亡：这一发没有 `hits`，
   * 目标的掉血与受击表现走 `monster-ai` 帧的 `ph`（两个观看者 —— 出手者与目标 —— 都要演）。
   */
  pk?: true;
  /**
   * 放行的这一发记下的冷却结束时刻（服务端毫秒轴，#1137 批次 2）
   *
   * 只在技能冷却配 > 0 时出现（缺字段 = 无冷却）。客户端用它起冷却倒计时
   * （ServerClock 换算本地轴）—— 冷却显示全由服务端值驱动，本地不再自起时钟。
   */
  cooldownUntilMs?: number;
  /** 本次伤害（服务端按自己的属性表算出，overkill 不截断 —— 血量才截断） */
  damage: number;
  /** 结算后目标剩余血量（0 = 死亡） */
  hp: number;
  maxHp: number;
  /** 目标是否死亡（由服务端判，客户端据此走死亡表现与掉落） */
  killed: boolean;
  /**
   * true = 这一发打出了暴击（#826）
   *
   * 只在真触发时出现。区域技能里它等于 `hits[0].critical`（只认主目标那只），
   * 逐只的结果看 `hits[i]` —— 顶层这一个只为「旧客户端 / 单体技能」方便。
   */
  critical?: true;
  /**
   * 两段连击的第二段伤害（#826 第三批；`skills.second_hit_ratio > 0` 才有）
   *
   * 只在真打出第二段时出现 —— 第一段就打死、系数配 0、目标中途消失都**不带**这个字段
   * （缺字段 = 没有第二段）。`hp` 是**两段都结算完**之后剩下的血量：客户端按
   * 「damage → secondDamage → hp」的顺序播，中间那一跳自己插值。
   * 第二段不单独掷区间也不单独判暴击 —— 它是第一段的固定比例（配置列系数）。
   */
  secondDamage?: number;
  /**
   * 这一下把目标撞飞了多远（像素；#826 第二批）
   *
   * 只在真推了时出现（缺字段 = 没推）。位移本体走位置广播（#670：落点随普通位置帧发，
   * 不加新协议帧），这个数只是给客户端表现用的确定性信号 —— 击退方向恒为施法者 → 怪。
   */
  pushDistance?: number;
  /**
   * 这一下把目标拉近了多少（像素；#826 第三批，`skills.pull_distance`）
   *
   * 与 `pushDistance` 互斥（同一个 else 分支里先后判定，推了就不拉），方向恒为
   * 怪 → 施法者。**实际拉近距离可能小于配置值**：贴到 `PULL_STOP_GAP` 就停，
   * 回执给的是真移动了多少，客户端照着算落点。
   */
  pullDistance?: number;
  /** 击杀奖励（#316 起由服务端结算；仅 killed 时携带——经验入账与掉落内容都以此为准） */
  reward?: RealtimeKillReward;
  /** true = 同一 castId 的重复投递，结果原样重发、未重复结算 */
  duplicate: boolean;
  /**
   * 群体 / 区域技能命中的每一只（#824）
   *
   * **单体技能不带这个字段**（继续读顶层 `targetId` / `damage` / `killed`）。
   * 区域技能一定带：打空时是空数组 —— 客户端据此区分「没打中」与「这是单体技能」。
   * 顶层那几个字段在区域技能里等于 `hits[0]`（最近的一只），只为旧客户端不炸而保留。
   */
  hits?: RealtimeSettleHit[];
  /**
   * true = 这一发**不掷伤害**（#824：自身技能 / 位移技能 / 没配伤害系数的区域技能）
   *
   * 此时 `damage` / `hp` / `maxHp` 是 0 占位，`hits` 为空数组。客户端**不要**拿它去改血条。
   * 与 `statusOnly` 的分工：那个是「挂了状态」（#822），这个是「这一发本来就没有伤害」——
   * 十步一杀（1008）就是纯位移，配置里 `damage_coefficients` 是空数组。
   */
  noDamage?: true;
  /**
   * true = 这一发是**状态型技能**（`skills.category = "2"`，护体神盾 / 金刚护体）
   *
   * 此时 `damage` / `hp` / `maxHp` 是 0 占位、`targetId` 可能为空 —— 客户端**不要**
   * 按这帧去改怪的血条，只按 `statuses` 刷新自己的图标（#822）。
   */
  statusOnly?: true;
  /** 这一发施加的状态 id（`statusOnly` 时给；客户端可用来播一次身上的特效） */
  appliedStatus?: string;
  /**
   * 挂到**目标**身上的状态 id（#826 第三批；`skills.status_id`）
   *
   * 与 `appliedStatus` 的区别：那个是「挂在自己身上」（状态型技能），这个是「挂在被打的
   * 怪身上」（烈火剑法的灼烧、擒龙手的眩晕）。缺省 = 这一发没带状态、或目标已经死了。
   */
  targetStatus?: string;
  /**
   * 本账号此刻**全部**生效中的状态（#822；整份快照，缺省 = 没变 / 老服务端）
   *
   * 出伤与状态型技能都带：客户端只有这一个通道能拿到权威状态，漏了就退回本地硬撑。
   */
  statuses?: RealtimeStatusEntry[];
}

/**
 * 一次击杀的奖励（#316：经验与掉落的结算都在服务端）
 *
 * - 经验：服务端按自己的成长标量（growth_scalars）与等级表（role_levels.exp）算出入账，
 *   **落账在先**——`level / expNow / revision` 就是入账后的角色状态，客户端照着演即可；
 * - 掉落：读 monster_drops / drop_tables 表（管理端改值即时生效）按权重/概率/数量抽取，
 *   客户端只负责把列表铺到地面演拾取，「掉什么、掉多少」不再是客户端的决定。
 */
/**
 * 一次击杀掉落里的一件（#789 起带绑定）
 *
 * `bound` 由服务端在抽取时判定（物品强制 / 怪物强制 / 随机三选一），客户端只用来
 * 在飘落与地面上做展示；真正的绑定写在背包格子上，拾取时随 `picked` 帧回来。
 */
export interface RealtimeDropEntry {
  /** item = 进背包；card = 计入卡片收集进度 */
  kind?: "item" | "card";
  goodId: string;
  count: number;
  /** 是否绑定角色（不可交易） */
  bound: boolean;
  /**
   * 地面实体的 id（#802）
   *
   * `settle.reward.drops` 里带上它，是为了让杀怪的人**对得上号**（日志 / 排查 / 后续
   * 「这件东西最后去哪了」）。客户端铺地**不用**这个字段 —— 铺地一律等 `dropSpawn`，
   * 否则击杀者与旁观者会走两条不同的路径，而它们本该完全一样（docs/18 §4.3）。
   */
  dropId?: string;
}

/**
 * 地面上的一个掉落物（#802）
 *
 * `world.drops`（进图快照）与 `dropSpawn`（增量广播）**共用这一个形状**：客户端两条路
 * 走同一段代码铺地，不会出现「进图看到的和后来掉的不一样」。
 *
 * 时间给了三份：`protectUntil` / `expireAt` 是**绝对毫秒**（服务端时钟，用于跨端对账），
 * `expireInMs` / `protectInMs` 是**相对量**（客户端倒计时只准用它，避免时钟漂移）。
 */
export interface RealtimeDropSnapshot {
  dropId: string;
  /** item = 进背包；card = 直接计入卡片收集进度 */
  kind?: "item" | "card";
  goodId: string;
  count: number;
  bound: boolean;
  /** 落点（世界坐标，服务端算好；客户端不再自己散落） */
  x: number;
  y: number;
  /** 归属者显示名（客户端显示「XX 的物品」） */
  ownerName: string;
  /** 归属者账号（只用于「是不是我的」这种展示判断，不作权威） */
  ownerAccountId: string;
  /** 保护期结束时刻（绝对毫秒） */
  protectUntil: number;
  /** 过期时刻（绝对毫秒） */
  expireAt: number;
  /** 距过期还剩多少毫秒（相对量，客户端倒计时用它） */
  expireInMs: number;
  /** 距保护期结束还剩多少毫秒（0 = 已开放给所有人） */
  protectInMs: number;
  /**
   * 归属者的职业 / 性别（#804：客户端拼 `ui/avatar/{职业}-{性别}.png` 画归属小头像）
   *
   * **只有查得到时才下发**：掉落那一刻归属者在线上（掉落就是他打出来的），但角色可能
   * 已经删了 / 客户端是旧版本。缺这两个字段时客户端退化为「只显示『XX的』前缀」，
   * 不画空框 —— 所以它们是可选的，不是空串。
   */
  ownerClass?: string;
  ownerSex?: string;
  /**
   * 掉落那一刻归属者所在的队伍 id（#804：客户端预判「同队可捡」，省掉一次必然成功的请求）
   *
   * 只有非空（有队伍）时才下发。客户端拿它和自己的队伍 id 比，**判不出来就放行** ——
   * 预判只用来省请求，能不能捡始终由服务端裁定（`DropService.pick` 第 5 步）。
   */
  partyId?: string;
}

/** 服务端 → 客户端：一批掉落出现（同图广播，**含击杀者**） */
export interface RealtimeDropSpawnMessage {
  type: "dropSpawn";
  data: {
    mapId: string;
    drops: RealtimeDropSnapshot[];
    /** 服务端此刻的毫秒时间戳（客户端可选用于校准，判断漂移用） */
    serverNow: number;
  };
}

/** 服务端 → 客户端：一批掉落消失 */
export interface RealtimeDropRemoveMessage {
  type: "dropRemove";
  data: {
    mapId: string;
    dropIds: string[];
    /** picked = 被捡走 / expired = 过期 / overflow = 单图超限被挤掉 */
    reason: "picked" | "expired" | "overflow";
    /** reason=picked 时给拾取者名字（客户端可飘一句「XX 捡走了 …」） */
    byName?: string;
  };
}

/**
 * 服务端 → 客户端：稀有掉落全服公告（#802）
 *
 * 现存聊天帧的 `world` 频道只发给**同图**观看者（#876 之后连世界频道也是按图路由），
 * 所以「全服公告」不能借用聊天，要单独一条。抑制规则在服务端：全服 30 秒最多一条。
 */
export interface RealtimeDropNoticeMessage {
  type: "dropNotice";
  data: {
    /** 击杀者显示名 */
    killerName: string;
    /** 怪物显示名 */
    monsterLabel: string;
    /** 地图 id（客户端翻成地图名） */
    mapId: string;
    /** 这一次公告里点名的物品（最多三件，按稀有度/顺序取前几件） */
    items: Array<{ goodId: string; label: string; count: number }>;
  };
}

/**
 * 服务端 → 客户端：公告跑马灯播放（#1955）
 *
 * 管理端点「播放」或定时到点后，存档进程往播放指令表写一行，实时进程轮询到未消费的
 * 指令，向在线连接广播本帧。一条指令 = 滚一遍：文本从右缘进入、左缘离开后隐藏。
 * **客户端不存储任何信息** —— 收到即播、播完即弃，重连不补播历史。
 */
export interface RealtimeAnnouncementMarqueeMessage {
  type: "announcementMarquee";
  data: {
    /** 播放指令序号（单调递增，客户端按它丢弃乱序/重复的旧帧） */
    seq: number;
    /** 滚动文本：服务端拼好的「标题：正文全文」（换行已压成空格） */
    text: string;
    /**
     * 优先级（服务端按指令来源判定）：`high` = 公告列表手动 / 定时公告，可打断正在滚动的；
     * `normal` = 物品获取播报，正在滚动时丢弃、等滚完后新帧到达再播。
     */
    priority: "high" | "normal";
  };
}

export interface RealtimeKillReward {
  /** 本次入账的经验（等级差过大无经验时为 0） */
  exp: number;
  /** 入账后的角色等级 */
  level: number;
  /** 入账后的当前经验（本级进度） */
  expNow: number;
  /** 升到下一级所需经验（已满级为 0） */
  expNeed: number;
  /** 本次是否升了级（可能连升多级，客户端据此播升级表现） */
  leveledUp: boolean;
  /** 经验入账后的角色修订号（exp = 0 时与入账前相同） */
  revision: number;
  /** 掉落结果（同一物品已合并数量；可为空数组——这次什么都没掉） */
  drops: RealtimeDropEntry[];
}

/** 结算被拒（ok = false；网络层连接不受影响） */
export interface RealtimeSettleError {
  castId: number;
  ok: false;
  /** 机器可读的拒绝原因（unknown_skill / skill_not_learned / unknown_target / target_dead / no_role / bad_request …） */
  code: string;
  message: string;
  /**
   * 判定链的六道闸拒绝原因（#813 / A3）：`dead` / `cross_map` / `range` / `cooldown` / `mp` / `rate`
   *
   * 与 `code` 的关系：`code` 是老字段、什么都可能是（协议错、未知目标、闸拒绝）；
   * `rejected` 只在**闸拒绝**时出现，取值为上面六个之一 —— 客户端按它决定表现
   * （`cooldown` 可转圈，其余当作这一发没打出去）。闸拒绝时两者同值，不新增帧类型。
   *
   * `stunned`（#826 第三批）是「一·五 控制」这道闸：眩晕 / 麻痹中不能出手。
   * 它排在 `dead` 之后、`cross_map` 之前，客户端表现与 `dead` 同类（这一发没打出去）。
   */
  rejected?: "dead" | "cross_map" | "range" | "cooldown" | "mp" | "stunned";
  /** 冷却闸专用：还要等多少毫秒（`rejected: "cooldown"` 时给） */
  remainMs?: number;
  /** 耗蓝闸专用：这一发需要多少法力（`rejected: "mp"` 时给，客户端可飘「蓝不足 40/12」） */
  need?: number;
  /** 耗蓝闸专用：当前法力（与 `need` 一起给） */
  have?: number;
}

export type RealtimeSettleData = RealtimeSettleOk | RealtimeSettleError;

/** 服务端 → 客户端：一次出手的结算结果 */
export interface RealtimeSettleMessage {
  type: "settle";
  data: RealtimeSettleData;
}

//#endregion

//#region 世界权威（#35：地图实例 / 怪物状态 / tick 循环）

/**
 * 客户端 → 服务端：进图登记（#295 阶段一：刷怪区归服务端，客户端只报图 id）
 *
 * 刷怪区域配置已从 Tiled 导入服务端（map_spawn_areas 表），播种完全由服务端完成 ——
 * 客户端不再解析 Tiled 刷怪组、不再上报计划。播种只发生在**空图**上：该图已有实例
 * （其他账号先进过 / 上次重启留下的）就整份沿用 —— 权威状态（instanceId / hp / 存活）
 * 永远以下发的 `world` 帧为准。
 *
 * 换图也走这条消息：同一连接发新的 `worldJoin`，旧图的观看者身份随之移除。
 */
export interface RealtimeWorldJoinMessage {
  type: "worldJoin";
  data: {
    /** 地图 id（configs/map 的 key） */
    mapId: string;
    /**
     * 想进几线（#1000；不传 / 越界 = 自动选）
     *
     * 只是**偏好**：那条线满了会自动换一条（`map_rules.max_channels = 1` 的图永远只有 0 线，
     * 传什么都会被忽略）。客户端要确认自己在几线，看 `world.channel`，不要假设这里说了算。
     */
    preferChannel?: number;
  };
}

/**
 * 客户端 → 服务端：换图**意图**（#606）
 *
 * 与 `worldJoin` 的分工：这条只问「能不能去」，**不动世界状态**（不播种、不登记观看者、
 * 不改位置）。客户端拿到 `mapEnterResult.ok` 才切场景，切完照旧发 `worldJoin` 落地。
 *
 * 为什么要多一条消息而不是直接看 `worldJoin` 的应答：切图会先卸掉旧场景再加载新图，
 * 等 world 帧回来时人已经在「新图的空场景」里了 —— 被拒的话就是一屏没怪的空图。
 * 先问一句，被拒就原地提示，什么都不用回滚。
 */
export interface RealtimeMapEnterMessage {
  type: "mapEnter";
  data: {
    /** 目标地图 id */
    mapId: string;
  };
}

/**
 * 服务端 → 客户端：换图判定结果（#606）
 *
 * `ok = false` 时带 `field` / `need` / `mapLabel` 三件套，客户端按 `field` 取自己的文案
 * （`reject_map_level` / `reject_map_combat` / `reject_map_soul`）拼提示 ——
 * 服务端不生产面向玩家的句子。
 *
 * 同一帧也用于**拒绝一次 worldJoin**（改包绕过 mapEnter 直发的情况）：客户端收到
 * `ok = false` 且地图对得上时，说明自己不该在那张图里，提示 + 退回原图即可。
 */
export interface RealtimeMapEnterResultMessage {
  type: "mapEnterResult";
  data: {
    mapId: string;
    ok: boolean;
    /**
     * 缺哪一项（`ok = true` 时没有）
     *
     * - `unknown` 图不存在 · `start` 还没有位置记录、只准进新手村（#859）· `zone` 区维护/合并中
     * - `level` / `combat` / `soul` 三项门槛（#606）
     * - `full` 这张图所有线都满了（#1000，`need` 是容量）
     * - `dungeon` 副本地图不能当普通地图直接进（只能从副本入口 / 自己那场副本房进）
     * - `in_combat` / `cooldown` / `money` 传送代价（#1001，见 `need`）
     *
     * **`combat` 与 `in_combat` 是两件事**：前者是「战斗力门槛不够」，后者是「你正在打架，
     * 这张图不许战斗中传送」。合成一个会让客户端把「战力不足」的提示打在「打完再走」上。
     */
    field?: "level" | "combat" | "soul" | "unknown" | "start" | "zone" | "full" | "dungeon" | "in_combat" | "cooldown" | "money";
    /**
     * 这张图要求的值（`ok = true` 时没有）
     *
     * - `full`：单线容量
     * - `money`：**还差多少**绑定元宝（不是票价 —— 客户端要显示「还差 120」而不是「需要 200」）
     * - `cooldown`：**剩余毫秒**（客户端自己除 1000 取整，服务端不做单位换算）
     * - `in_combat`：不带（没有「差多少」这回事）
     */
    need?: number;
    /** 图名（提示里要用；`ok = true` 时没有） */
    mapLabel?: string;
    /** 还有别的线能进时给一条建议线（#1000；所有线都满时不带） */
    suggestChannel?: number;
  };
}

/**
 * 客户端 → 服务端：换线（#1000，**不换图**）
 *
 * 与 `worldJoin` 的区别：不重进场景、不动位置、不重算等级门槛 —— 服务端把人从旧房间的
 * 观看者里摘掉、塞进目标房间，回一份新的 `world` 帧让客户端就地重建怪物与玩家。
 * 所以客户端**不需要**先卸场景（加载时间是零，切场景反而会闪一下）。
 *
 * 目标线满了 / 不存在时回 `changeChannelResult`（`ok = false`），当前所在线不变。
 */
export interface RealtimeChangeChannelMessage {
  type: "changeChannel";
  data: {
    /** 目标线号（`0` = 公共线；`map_rules.max_channels` 之外的值一律拒） */
    channel: number;
  };
}

/**
 * 服务端 → 客户端：换线判定结果（#1000）
 *
 * **总是**回这一帧（成功也回）：客户端拿它结束「切换中」的转圈，不用去猜下一帧 `world`
 * 是不是自己要的那条线。成功且**真的换了房间**时紧跟着还有一帧 `world`（全量重建场上实体）；
 * 换到「本来就是」的那条线只回这一帧（什么都没变，不值得让客户端重建一遍）。
 *
 * `field` 与 `mapEnterResult` 同一套取值风格 —— 服务端不生产面向玩家的句子，客户端按
 * `field` 取自己的文案：`full` = 那条线满了（`suggestChannel` 是还能进的一条），
 * `unknown` = 这张图没有这条线（`max_channels` 只有 1 时点「2 线」就是这种）、
 * `zone` = 本区维护中 / 已合并。
 */
export interface RealtimeChangeChannelResultMessage {
  type: "changeChannelResult";
  data: {
    ok: boolean;
    /** 换完之后所在的线（`ok = false` 时是**原来那条**，客户端据此把选中态改回去） */
    channel: number;
    mapId: string;
    field?: "full" | "unknown" | "zone";
    /** 一条能进的线（`field = "full"` 且确实还有空线时才有） */
    suggestChannel?: number;
    /** 单线容量（`field = "full"` 时有；展示「30/30」用） */
    need?: number;
  };
}

//#region 副本（#1001 第二刀）

/**
 * 客户端 → 服务端：进一场副本
 *
 * 与 `worldJoin` 的分工：`worldJoin` 进的是「一张图的某条线」（服务端按容量自动选线），
 * 副本进的是**管理端开出来的那一场**（`instanceId` 指名道姓，不选线、不参与公共线容量）。
 *
 * `instanceId` 就是房间键（`<区>:<图>:i<序号>`，如 `1:3:i7`）—— 与日志 / 监控 / 房间键
 * 完全一致，排查时一眼对得上。它由管理端 `POST /admin/maps/:id/instances` 开出。
 *
 * 成功不回 `instanceEnterResult`，直接回一帧 `world`（与 `worldJoin` 同一形状，
 * `slot = "i7"`、`channel = -1`）—— 客户端拿它建场景，不用多一步握手。
 */
export interface RealtimeInstanceEnterMessage {
  type: "instanceEnter";
  data: {
    /** 副本 id（管理端开出来时返回的那个） */
    instanceId: string;
  };
}

/**
 * 服务端 → 客户端：进副本**失败**（成功走 `world` 帧，不发这一帧）
 *
 * `field` 与 `mapEnterResult` 同一套取值风格 —— 服务端不生产面向玩家的句子：
 * - `unknown`：没有这一场（id 拼错 / 行被清掉了）
 * - `closed`：这一场已经收场（人走光了 / 管理端关了 / 世界丢了）
 * - `expired`：时限已到（与 `closed` 分开：客户端文案是「这场已经结束了」而不是「进不去」）
 * - `full`：人满了（`need` = 人数上限）
 * - `forbidden`：不在这一场的名单里
 * - `zone`：本区维护中 / 已合并 / 这场不归本进程
 */
export interface RealtimeInstanceEnterResultMessage {
  type: "instanceEnterResult";
  data: {
    instanceId: string;
    /** 这一场的底图（客户端切场景要它；`unknown` 时是空串） */
    mapId: string;
    ok: boolean;
    field?: "unknown" | "closed" | "expired" | "full" | "forbidden" | "zone";
    /** `full` 时是人数上限 */
    need?: number;
    /** 图名（提示里要用） */
    mapLabel?: string;
    /** 散场回哪张图（提示「结束后回 X」用；`unknown` 时没有） */
    originMapId?: string;
  };
}

/**
 * 服务端 → 客户端：这一场快要收场了（时限前 `closingLeadOf(ttlMs)` 广播一次）
 *
 * 只广播一次（不是每秒倒计时）：客户端要倒计时自己按 `inMs` 减就能算，
 * 每秒一帧等于给每个在场的人白推 30 帧。
 *
 * 到点之后服务端会把人**直接传送回 `originMapId`**（后台配置的散场回图，没配才是进副本前那张图），并紧跟着发一帧
 * `world`（也就是「你已经不在这张图了」的权威快照）—— 客户端照常规换图流程处理即可。
 */
export interface RealtimeInstanceClosingMessage {
  type: "instanceClosing";
  data: {
    instanceId: string;
    mapId: string;
    /** 还有多久收场（毫秒） */
    inMs: number;
    /** 散场之后直接传送回哪张图 */
    originMapId: string;
    mapLabel?: string;
    originMapLabel?: string;
  };
}

//#endregion

//#region 副本定义入口（玩家侧按需开局；dungeons 配置在管理端）

/**
 * 客户端 → 服务端：进入一个**副本定义**（`dungeons.id`，服务端自增的整数，不是某一场的 instanceId）
 *
 * 与 `instanceEnter` 的分工：那一条进的是管理端手动开好的固定一场；这一条是玩家侧
 * 按后台配置**按需开局** —— 服务端读 `dungeons` 行，单人本给每人各开一场、组队本给
 * 整队开一场（已有未收场的场次则直接复用，不重复扣次数）。
 *
 * **总是回一帧 `dungeonEnterResult`**（成功也回）：客户端拿它结束转圈。成功时紧跟着
 * 一帧 `world`（与 `worldJoin` / `instanceEnter` 同一形状），客户端按它建场景。
 *
 * 聊天指令 `#test_dungeon:<dungeonId>`（见 `common/constants/chat-commands.ts`）走的是
 * **同一条进本链路**（回同样的 `dungeonEnterResult` + `world`），区别只是不扣每日次数。
 */
export interface RealtimeDungeonEnterMessage {
  type: "dungeonEnter";
  data: {
    /** 副本定义 id（`dungeons.id` 的 UUID） */
    dungeonId: string;
  };
}

/**
 * 服务端 → 客户端：进副本定义的应答（成功也回；`ok = true` 之后紧跟一帧 `world`）
 *
 * `field` 与 `mapEnterResult` 同一套取值风格 —— 服务端不生产面向玩家的句子，客户端按
 * `field` 取文案并参考 `need`（缺什么 / 差多少）：
 * - `unknown`：没有这个副本定义
 * - `disabled`：副本已下架（`enabled = false`）
 * - `level`：等级不够（`need` = 门槛等级）
 * - `limit`：自己的每日次数用完了（`need` = 次日上限值）
 * - `member_limit`：队伍里有人的每日次数用完了（`need` 同 `limit`）
 * - `party`：组队副本必须组队（当前没有队伍）
 * - `players`：队伍人数不符合副本配置（`need` = 要求的边界人数）
 * - `zone`：本区维护中 / 已合并 / 不归本进程
 * - `combat`：战斗中不能进副本（传送冷却 / 战斗态）
 * - `full` / `closed` / `expired` / `forbidden`：复用场次时的场次判定（同 `instanceEnterResult`）
 */
export interface RealtimeDungeonEnterResultMessage {
  type: "dungeonEnterResult";
  data: {
    dungeonId: string;
    /** 副本名（`unknown` 时是空串） */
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
    /** 差值 / 门槛：见字段清单各条 */
    need?: number;
    /** 副本底图 id（成功时客户端按它建场景；`unknown` 时没有） */
    mapId?: string;
    mapLabel?: string;
  };
}

/** 副本场次收场的原因（与 `map_instances.close_reason` 同一套取值） */
export type DungeonResultReason = "cleared" | "expired" | "emptied" | "forced" | "world_lost";

/**
 * 服务端 → 客户端：这一场副本结束了（收场前发，紧跟着一帧 `world` 把人送回原图）
 *
 * 无论通关还是超时 / 强制散场都发：客户端据此弹结算界面。`cleared` 时带 `rewards`
 * （每人一份，已经入库）；如果某人背包满导致整份转了邮件，他的那一帧 `mailed = true`。
 */
export interface RealtimeDungeonResultMessage {
  type: "dungeonResult";
  data: {
    instanceId: string;
    dungeonId: string;
    label: string;
    result: DungeonResultReason;
    /** 这一场累计击杀数 */
    kills: number;
    /** 通关奖励（只有 `result = cleared` 才有） */
    rewards?: {
      bindGold: number;
      exp: number;
      items: Array<{ goodId: string; count: number }>;
    };
    /** 奖励是否因背包已满整份转成了邮件（只有 `cleared` 可能为 true） */
    mailed: boolean;
  };
}

//#endregion

/** 世界快照里的一只怪（权威状态；坐标 = 出生点，游走等表现层移动不在此列） */
export interface RealtimeWorldMonster {
  /** 实例 id（**服务端发牌**，全服唯一、跨重启稳定；cast 的 targetId 用它） */
  instanceId: string;
  monsterKey: string;
  /** 当前血量与上限（来自服务端 monsters 表） */
  hp: number;
  maxHp: number;
  /** 是否存活（false = 死亡等重生，客户端不生成这只怪） */
  alive: boolean;
  /**
   * 坐标（世界坐标）。世界层给的是**出生点**，通道发出去之前按怪物 AI 的实时位置覆盖
   * （#670，见 RealtimeService.withLiveMonsterPositions）—— 客户端拿到的就是「它现在在哪」
   */
  x: number;
  y: number;
  /** 距重生还剩多少毫秒（死亡中的怪才有；客户端可据此显示重生倒计时之类） */
  respawnInMs?: number;
}

/** 服务端 → 客户端：一张地图的权威怪物状态（进图应答 + 重生等变化的广播） */
export interface RealtimeWorldMessage {
  type: "world";
  data: {
    mapId: string;
    /** 房号（#809）：`<zone>:<map>:<slot>` —— 客户端据此判断这份快照是不是自己在的那间房 */
    roomId?: string;
    /** 线（`"0"` 公共线；分线 / 副本的 slot 形态见 `room-key.util`） */
    slot?: string;
    /** 第几线（#1000）：公共线 `0`、分线 `1..N`、副本 `-1` —— 小地图标题后的「· 2 线」读它 */
    channel?: number;
    /** 这一间房的容量（0 = 不限；客户端传送弹窗显示 `23/30` 用） */
    capacity?: number;
    /** 全量列表（规模 = 单图怪物数，最多几百只，全量比增量简单且不易漂移） */
    monsters: RealtimeWorldMonster[];
    /**
     * 地面掉落物的全量快照（#802；没人捡完就换图 / 断线重连靠它恢复）
     *
     * 增量广播（`dropSpawn`）帮不上「刚进图的人」，所以要有一份全量。图卸载**不**清掉落
     * （生命周期只由 `expireAt` 决定），所以逛一圈回来（< 180 秒）还能看到原地的东西。
     */
    drops?: RealtimeDropSnapshot[];
  };
}

/**
 * 服务端 → 客户端：这一间房的怪物整体重刷了（#809 单图热重载）
 *
 * 触发场景：运营改完刷怪区选了「立即重载 / 等无人时重载（超时强制）」。客户端的处理是
 * **重新 worldJoin 一次**（复用既有链路重建怪物），并在 `forced` 时飘一句「本图怪物已重刷」——
 * 不在这里带全量怪物列表：重载后的实例 id 全变了，增量对齐反而是最容易出错的做法。
 */
export interface RealtimeWorldReloadMessage {
  type: "world.reload";
  data: {
    roomId: string;
    mapId: string;
    slot: string;
    /** 强制执行（房间里本来还有人，他们看到怪整体重刷一次） */
    forced: boolean;
  };
}

/**
 * 服务端 → 客户端：这个区要进维护了（#961）
 *
 * 服务端在「区转 maintenance」的那一刻推一次，`inMs` 是**距离强制断开**还有多久
 * （出厂 60 秒，见 `ZONE_MAINTENANCE_KICK_MS`）。客户端拿它显示倒计时（「本服将在
 * 58 秒后进入维护」），到点服务端会主动断线（关闭码 `MAINTENANCE`）。
 *
 * 为什么不直接断：正在打怪的人需要时间收手（打完这一只、把东西捡了）。断得太干脆，
 * 玩家会认为「掉线了」而不是「服在维护」。
 *
 * **恢复不推帧**：维护结束后玩家本来就要重新登录（连接早就断了），
 * 没有「还连着的人」需要通知。
 */
export interface RealtimeZoneMaintenanceMessage {
  type: "zoneMaintenance";
  data: {
    zoneId: number;
    zoneName: string;
    /** 距离强制断开的毫秒数（0 = 立即） */
    inMs: number;
  };
}

/**
 * 服务端 → 客户端：这个区已经被合并进别的区了（#961）
 *
 * 与 `zoneMaintenance` 分开：合并是**永久**的（这个区号从此不存在），客户端该做的是
 * 「回登录页 + 提示本区已并入 X 区」，而不是等倒计时。服务端发完这一帧立即断线。
 */
export interface RealtimeZoneMergedMessage {
  type: "zoneMerged";
  data: {
    zoneId: number;
    zoneName: string;
    /** 并入了哪个区 */
    mergedInto: number;
    mergedIntoName: string;
  };
}

//#endregion

//#region 怪物 AI（#323：目标选择 / 移动 / 普攻与玩家受击的权威都在服务端）

/**
 * 客户端 → 服务端：位置上报（节流发送；服务端 AI 用它做目标检测与追击）
 *
 * 服务端**不持有玩家位置的权威**（移动预测仍在客户端），但 AI 的检测范围 / 普攻距离
 * 都要拿「玩家在哪」做输入 —— 这条帧就是那个输入。hp 一并带上：服务端用「上报时刻的
 * 血量」判断目标是否已死（权威血量以 applyMonsterHit 落账与后续 hit 帧为准）。
 * 超过 `MONSTER_AI_POS_STALE_MS` 没上报的玩家视作离场，怪物不再追击。
 */
export interface RealtimePositionMessage {
  type: "pos";
  data: {
    /** 当前所在地图（AI 按 zone:map 分域找目标候选） */
    mapId: string;
    /** 玩家世界坐标 */
    x: number;
    y: number;
    /** 上报时刻的玩家血量（<= 0 视作死亡，不再被选为目标） */
    hp: number;
    /**
     * 上报时刻是否在移动（#324：客户端自报，互见广播的「走路 / 待机」演出依据）。
     * 服务端没有玩家移动的权威，只有客户端自己知道 —— 缺省按未移动处理（旧客户端兼容）。
     */
    moving?: boolean;
    /**
     * 上报时刻的朝向（#1978：8 向枚举字符串，与客户端 `DIRECTION` 同形，如 "down"）。
     * **朝向是上报者声明的意图**，不是观看者能从位移差量猜出来的 —— 各观看者拿快照
     * 差量反推会各自推出不同方向。缺省空串 = 旧客户端没带（观看者回落差量自算）。
     */
    dir?: string;
  };
}

/**
 * 怪物 AI 广播帧里的一只怪（只发有变化的：位置变了、移动标记变了或血量变了）
 *
 * #768 帧瘦身：字段名取单字/双字缩写（`i`=instanceId、`mv`=moving、`m`=maxHp），
 * 这帧是全服最高频的广播，每个字段名每拍都在重复付字节。完整映射表见 docs/11；
 * 客户端 `CombatChannel.ts` 的 `MonsterAiFrame` 与这里逐字段对应（有源码级断言钉住）。
 */
export interface RealtimeMonsterAiEntry {
  /** 实例 id（缩写 `i`，#768） */
  i: string;
  /** 服务端模拟出的当前坐标（世界坐标；与 world 帧的出生点同一坐标系） */
  x: number;
  y: number;
  /** 是否在移动（缩写 `mv`，#768；客户端据此播走路 / 待机；方向由客户端按位移差量自算） */
  mv: boolean;
  /**
   * 当前血量与上限（#670；缩写 `m`=maxHp，#768）
   *
   * 血量权威是世界层的（玩家打怪走 settle 帧，只发给出手的那个人），同图**其他人**原本
   * 收不到这只怪掉的血 —— 别人打怪时他看到的血条不动。这里把「这只怪现在多少血」跟着
   * 位置一起广播出去：观看者据此刷血条，与谁在打无关。改了血量会让这只怪在本拍必发
   * （见 MonsterAiService.broadcast），所以站着被打的怪也会立刻出现。
   */
  hp: number;
  m: number;
}

/** 怪物 AI 广播帧里的一次普攻命中（玩家受击的权威结果；字段缩写同上，#768） */
export interface RealtimeMonsterHit {
  /** 怪实例 id（缩写 `i`） */
  i: string;
  /** 受击账号（缩写 `a`；广播给全图观看者；#324 玩家互见之前客户端只演自己的） */
  a: string;
  /** 伤害（缩写 `d`） */
  d: number;
  /** 受击后玩家剩余血量（服务端已落账，客户端照搬） */
  hp: number;
  /** 血量上限（缩写 `m`） */
  m: number;
  /**
   * 这一下被格挡了（缩写 `bl`；#1713 起格挡整块下线，服务端不再下发）
   *
   * 字段保留只为兼容还没更新协议的旧客户端：它收到 undefined 就走普通伤害飘字。
   * 新代码不要读它，也别再往回接格挡判定。
   */
  bl?: boolean;
}

/**
 * 玩家打玩家的一次命中（#2119 PVP）
 *
 * 和 `RealtimeMonsterHit` 是**两件事**：那边是「怪 → 玩家」，带怪实例 id；这边是「玩家 → 玩家」，
 * 没有任何怪物参与。字段全部缩写（#768 口径）：
 * - `f` 出手者账号：观看者据此知道「谁打的」（飘字配色 / 「你被 XX 攻击」这类提示都要它）；
 * - `a` 受击账号：目标本人靠它认出「这一下打的是我」；
 * - `d` / `hp` / `m`：伤害与落账后的血量 —— 血量的权威在存档（`applyMonsterHit`），
 *   这一帧只是把权威值同步给两端（目标本人刷血球，别人刷头顶血条）；
 * - `s` 技能 id：纯演出用（受击方向 / 音效区分普攻与技能）。
 *
 * 服务端**只发不重发**：目标掉血已经落库，帧丢了最多是这一下的飘字没演出来。
 */
export interface RealtimePlayerHit {
  /** 出手者账号（缩写 `f`） */
  f: string;
  /** 受击账号（缩写 `a`） */
  a: string;
  /** 伤害（缩写 `d`） */
  d: number;
  /** 受击后剩余血量（服务端已落账） */
  hp: number;
  /** 血量上限（缩写 `m`） */
  m: number;
  /** 技能 id（缩写 `s`） */
  s: string;
}

/**
 * 怪物释放技能（#372）：纯演出指令（字段缩写同上，#768）
 *
 * 与 `hits` 分开的原因：状态型技能**不产生伤害**（只给自己挂 buff），
 * 而伤害型技能的「动作 + 特效」要靠技能配置里的 action / effect 播 ——
 * 两者都只需要「谁放了什么」，伤害数值仍走 hits（客户端不重算）。
 *
 * `st` 有值 = 这次释放要挂载的状态 id，客户端据此在怪身上播状态特效。两种来源都会带它：
 * ① 状态型技能（如狂怒 9002）；② `skills.status_id` 非空的伤害型技能（如跃鼠猛击 9001 → 2004 眩晕，
 * 命中且目标活着才真的挂上，见 `castSkill` / `applyStatusTicks`）。服务端已经按状态修正过后续伤害，客户端只演。
 */
export interface RealtimeMonsterCast {
  /** 怪实例 id（缩写 `i`） */
  i: string;
  /** 技能 id（缩写 `s`） */
  s: string;
  /** 挂载的状态 id（缩写 `st`；有值才带） */
  st?: string;
}

/** 服务端 → 客户端：怪物 AI 广播（位置/血量增量 + 普攻/技能命中事件 + 技能释放 + 玩家击杀，按地图分发给观看者） */
export interface RealtimeMonsterAiMessage {
  type: "monster-ai";
  data: {
    mapId: string;
    /**
     * 这一拍的服务端时刻（毫秒；#769，与 players 帧同一个口径）
     *
     * 怪物帧里只有「有变化的怪」，客户端拿它当插值的时间基准：同一个 t 的条目是同一时刻的
     * 位置，几帧拼起来才能算出速度。裁剪（按格）后必须原样带上 —— 丢了它客户端只能退回
     * 「收帧时刻」，抖动就全变成位移了。
     */
    t: number;
    monsters: RealtimeMonsterAiEntry[];
    hits: RealtimeMonsterHit[];
    /** #372：这一拍释放的技能（含状态型；没有技能释放时是空数组，不是 undefined） */
    casts: RealtimeMonsterCast[];
    /** #689：这一拍发生的玩家击杀（死亡清场 + 掉落铺场的跨端演出；没有击杀时是空数组） */
    kills: RealtimeMonsterKill[];
    /**
     * #2119：这一拍发生的**玩家互殴受击**（没有时是空数组）
     *
     * 与 `hits` 分开而不是塞进去：`hits.i` 是怪物实例 id，客户端拿它补播怪物攻击动作
     * （`playServerAttack`）—— 混进玩家目标会往怪物表里查一个不存在的东西。
     */
    ph: RealtimePlayerHit[];
  };
}

/**
 * 怪物 AI 广播帧里的一次玩家击杀（#689）
 *
 * `settle` 帧的 `reward.drops` 只发击杀者本人（归属与账本都在他名下），同图其他观看者
 * 对「这只怪死了、地上掉了什么」一无所知 —— 这条事件把**演出所需的最小集合**广播给全图：
 * 死的是哪只（观看者据此清场）、谁打的（击杀者自己跳过 —— 那份已由 settle 演过）、
 * 死在哪、掉了什么（铺到地面，纯演出不可拾取 —— 账本定位 pick 帧只认击杀者的 castId）。
 */
export interface RealtimeMonsterKill {
  /** 怪实例 id（缩写 `i`，#768） */
  i: string;
  /** 击杀者账号（缩写 `a`；客户端据此跳过自己的击杀，避免与 settle 路径重复演出） */
  a: string;
  /** 死亡点（世界坐标；AI 运行时被清前取的模拟坐标，取不到退回出生点） */
  x: number;
  y: number;
  /** 掉落结果（缩写 `dp`；同一物品已合并数量；可为空数组 —— 这次什么都没掉，但死亡清场仍要走） */
  dp: RealtimeDropEntry[];
}

//#endregion

//#region 玩家互见（#324：同图玩家的位置 / 血量 / 移动标记互见，纯演出无权威）

/**
 * 玩家互见广播帧里的一名玩家
 *
 * 只发「别人眼里的你」需要的东西：位置（客户端自报的最近一次上报）、血量（血条演出）、
 * 移动标记（走路 / 待机演出）。账号名在连接建连时就有（RealtimeIdentity.username），
 * 顺手带上省得客户端再查一次。
 *
 * #768 帧瘦身：字段名取缩写（`a`=accountId、`n`=username、`r`=roleId、`g`=guildId、
 * `gn`=guildName、`p`=partyId、`m`=maxHp、`mv`=moving、`ap`=appearance）——
 * players 帧每人每拍都发一份完整条目，名字省的字节按人数乘节拍。完整映射表见 docs/11；
 * 客户端 `CombatChannel.ts` 的 `PlayersFrame` 与这里逐字段对应（有源码级断言钉住）。
 */
export interface RealtimePlayerEntry {
  /** 账号 id（缩写 `a`，#768） */
  a: string;
  /** 显示名（缩写 `n`；角色名优先，缺省回落账号名；服务端首见时查一次缓存住） */
  n: string;
  /**
   * 角色 id（缩写 `r`，#389）
   *
   * 客户端拿它跟自己的社交快照（好友 / 敌人里的 roleId）比对，算出「这个人是好友还是敌人」。
   * 只发账号 id 是不够的：社交关系是按**角色**记的，一个账号可能有多个角色。
   * 没角色（未选角 / 存档被删）时为空串 —— 那时连名字都只有账号名，不存在关系。
   */
  r: string;
  /**
   * 所属帮会 id（缩写 `g`，#389；空串 = 无帮会）
   *
   * 同帮的人名字是蓝的 —— 判定要「我的 guildId」与「他的 guildId」相等，
   * 所以两边都得带。帮会名一并下发，社交面板与悬浮提示直接用，不必再查一次。
   */
  g: string;
  /** 所属帮会名（缩写 `gn`，#389；空串 = 无帮会） */
  gn: string;
  /**
   * 所属队伍 id（缩写 `p`，#399；空串 = 没队伍）
   *
   * 客户端拿它跟自己的 `partyId` 比对，算出「这个人是队友」——队友的名字是金色的，
   * 与敌人 / 同帮 / 好友同一套关系判定（优先级里队伍高于帮会、低于敌人）。
   * 队伍 id 是**随机串**，不泄露任何「这队有几个人 / 队长是谁」的信息。
   */
  p: string;
  x: number;
  y: number;
  hp: number;
  /** 资源上限（缩写 `m`；血条分母；服务端在首次见到该玩家时查一次在线角色缓存住） */
  m: number;
  /** 是否在移动（缩写 `mv`；客户端自报；方向优先看 `d`，位移差量只作旧客户端兜底） */
  mv: boolean;
  /**
   * 等级三件套（#2131：点人选中后的信息面板要显示等级）
   *
   * - `rb` = 转生次数（缩写 reborn，`roles.reborn` 同值）
   * - `lv` = **当前**等级（缩写 level，转生后会掉回 1）
   * - `tl` = **累计**等级（缩写 totalLevel = 当前 + 转生门槛基准）
   *
   * 三个都带是给客户端直接用统一显示串（`ui/core/role-level-text.ts` 的 `3转300级[1000级]`），
   * 少任何一个客户端就只能自己拼或显示半句。值由服务端在首见 / 外观懒刷新时从在线角色取，
   * **不信客户端自报**（等级能换装备 / 进门槛，伪造一次就是全图可见的假身份）。
   */
  rb: number;
  lv: number;
  tl: number;
  /**
   * 上报时刻（缩写 `ts`，#1985：服务端钟的**上报**时刻，不是广播时刻）
   *
   * 帧级 `t` 是广播打点，坐标却是对方最多一拍前 `pos` 上报的——观看端把旧位置当新位置
   * 回放，转向 / 急停就有最多 100ms 沿错误时间轴走，且每人上报相位不同、失真量各异。
   * 条目级 `ts` 让插值段回到真实上报间隔。怪物不改：坐标是服务端 tick 现算的，帧级 `t`
   * 就是它的真实时刻。
   */
  ts: number;
  /**
   * 朝向（缩写 `d`，#1978：8 向枚举字符串，与客户端 `DIRECTION` 同形）
   *
   * 来自该玩家自己 `pos` 帧的 `dir` —— 上报者声明「我面对哪」，观看者照着播；
   * 空串 = 旧客户端没带（观看者回落按位移差量自算，#1978 之前的老行为）。
   */
  d: string;
  /** 外观（缩写 `ap`，#383：对方穿什么、拿什么、有没有时装） */
  ap: RealtimePlayerAppearance;
}

/**
 * 特效记录的互见形状（#1978）：贵族常驻特效整份随外观下发
 *
 * 与客户端 `NobleEffectRecord` / `SkillEffectSeedLike` 同形（camelCase，`toSkillEffect`
 * 直接吃）—— 客户端没有「按 id 查特效记录」的字典（特效行内嵌在技能 / 状态行里），
 * 发 id 客户端解析不了，所以整份带。外观是懒刷新（默认 5 秒）+ 增量判据（变了才发），
 * 每人只有一份，字节代价可忽略。
 */
export interface RealtimeNobleEffectRecord {
  id: string;
  name: string;
  /** 图集路径（resources 下 plist，不含扩展名） */
  resource: string;
  /** 动作分组；空串 = 整包 */
  action?: string;
  /** once / loop / hold_last */
  playMode: string;
  duration: number;
  /** over / under */
  layer: string;
  offsets: Array<{ x?: number; y?: number }>;
  scale: number;
}

/**
 * 一名远端玩家的外观（#383；字段缩写 `sx`=sex、`c`=cloth、`w`=weapon、`f`=fashion，#768）
 *
 * 只带「拼出这个人长什么样」的最小集合 —— 与客户端 `entities/Role` 的对应字段同名，
 * 客户端拿去填一个轻量对象就能直接复用 `RoleAppearance` 的装配逻辑（帧目录取源、
 * 时装 > 装备衣服 > 性别默认身体的优先级都在那一处）。
 *
 * #1978 起补齐「别人身上看得见的其余外显」：
 * - `ti` 佩戴称号档（名牌动画）、`rk` 军衔阶（头顶红字）—— 头顶装饰与主角同源；
 * - `ne` 贵族常驻特效记录（整份带，见 RealtimeNobleEffectRecord）；
 * - `st` 生效中的状态 id 列表 —— 客户端按 id 查自己的状态配置拿身上特效
 *   （配置行内嵌特效记录，与主角 `applyFromServer` 同源）。
 *
 * **不含几何**（outPositions / outScale）：那是装备表里的常量，客户端自己查得到，
 * 不必每人每帧带一份。
 */
export interface RealtimePlayerAppearance {
  /**
   * 性别（缩写 `sx`；`"1"` 男 / `"2"` 女，与客户端 SEX 枚举同形）：没穿衣服时用它选默认身体。
   * 历史存档里也可能是数字 1/2，服务端读的时候统一转成字符串
   */
  sx: string;
  /** 衣服装备 id（缩写 `c`；`""` = 没穿，客户端按性别回落默认身体） */
  c: string;
  /** 武器装备 id（缩写 `w`；`""` = 没拿，客户端隐藏武器节点） */
  w: string;
  /** 时装 id（缩写 `f`；`""` = 没穿时装；与 fashions 表主键同形，如 cloth_2） */
  f: string;
  /** 佩戴称号的行 id（缩写 `ti`，#1978；空串 = 未佩戴，客户端不挂名牌动画） */
  ti: string;
  /** 军衔阶数（缩写 `rk`，#1978；0 = 未授衔，头顶红字留空） */
  rk: number;
  /** 贵族常驻特效记录（缩写 `ne`，#1978；null = 当前贵族档没配特效 / 还不是贵族） */
  ne: RealtimeNobleEffectRecord | null;
  /** 生效中的状态 id 列表（缩写 `st`，#1978；含贵族特权虚拟状态，与主角 applyFromServer 同源） */
  st: string[];
  // #2391：原动作速度倍率 `sr`（#1981，转发存档 data.speedRate）已下线 ——
  // 动作速度统一走配置快照 `speedSettings`（全服一份兜底，技能等级再覆盖），不再随互见帧下发
}

/**
 * 服务端 → 客户端：玩家互见广播（按地图分发给观看者）
 *
 * `full = true` 是快照兜底：worldJoin 应答之后立刻发给**刚进图的连接自己**一份全量
 * （别人的位置它一无所知，增量帮不上忙）。其余都是增量：只带「有变化的玩家」与
 * 「刚离开的账号」—— 超时没上报 / 断线 / 换图都会以 left 的形式广播。
 */
export interface RealtimePlayersMessage {
  type: "players";
  data: {
    mapId: string;
    /**
     * 这一拍的服务端时刻（毫秒，`Date.now()`；#769）
     *
     * 插值的**时间基准**：客户端把帧里的坐标当作「t 时刻的位置」，攒几帧后按 t 线性回放，
     * 渲染时刻 = 服务端时钟 - 固定的渲染延迟。没有它，客户端只能用「收到的那一刻」当基准 ——
     * 那会把网络抖动直接算成位移（抖动大的那一下快进、丢帧的那一下站住），
     * 这正是 #769 要消掉的「忽快忽慢」。
     *
     * **同一拍发出去的所有帧共用一个 t**（增量、全量、裁剪后、按格分组的都是一份 data），
     * 所以 t 不是「每帧发送时刻」，而是「这一拍模拟结束的时刻」。
     */
    t: number;
    /** true = 全量快照（观看者刚进图，或服务端认为它需要重建集合） */
    full: boolean;
    players: RealtimePlayerEntry[];
    /** 已离开的账号（增量帧用；full 帧里恒为空数组） */
    left: string[];
    /** #693：这一拍发生的玩家动作（攻击/技能动画的跨端演出；没有动作时是空数组） */
    actions: RealtimePlayerAction[];
  };
}

/**
 * 玩家互见广播帧里的一条动作事件（#693）
 *
 * `settle` 只回给出手者本人（#34 的权威设计），同图观看者对「他出了一次手」一无所知 ——
 * 这条事件把**演出所需的最小集合**广播给全图：谁（accountId）、用的什么技能（skillId，
 * 普攻也是技能，如 "1000"）、打向哪只怪（targetId，客户端据此定朝向与特效落点；
 * 取不到目标时特效退回释放者身上）。出手者自己也会收到同一帧 —— 客户端按 accountId
 * 跳过（自己的动作在 settle 路径上已经演过，这里再来一次会重复）。
 */
export interface RealtimePlayerAction {
  /** 出手账号（缩写 `a`，#768） */
  a: string;
  /** 技能 id（缩写 `s`） */
  s: string;
  /**
   * 技能等级（缩写 `l`，#2389；缺省 = 旧服务端没带）
   *
   * 观看者按 `SkillConfig.actionSpeeds`（`configs/game-config.ts`）的 `[level - 1]` 取这次出手的动作速度，
   * 与出手者本地播的动作快慢一致（0 / 缺档 = 继承角色基础倍率，与出手者同一判据）。
   * 纯演出字段，不参与任何结算。
   */
  l?: number;
  /**
   * 打向的目标标识（缩写 `t`；缺省 = 这一发没有单体目标）
   *
   * 语义是「目标」，不是「怪」：先当怪物实例 id 找，找不到再当**玩家账号 id**（#2119 PVP）。
   * 观看者据此面向目标播出手动画；两处都找不到才退回施法者自身朝向。
   */
  t?: string;
  /**
   * 服务端权威施法时刻（毫秒 `Date.now()`，#1981；缺省 = 旧服务端没带）
   *
   * 动画要与位置在**同一条时间轴**上：观看者把位置回放到「服务端时刻 − 渲染延迟」，
   * 出手动画也得等到同一个渲染时刻再播 —— 收到即播的话，出手永远比站位快一个延迟。
   * 时间戳在 `recordAction` 里盖（服务端钟，结算路径不传）。
   */
  ts?: number;
  /**
   * 这一发的落点（世界坐标，#2117）：目标伴随特效（`skills.target_effect_id`）贴哪
   *
   * 观看者播目标特效必须知道贴哪：单体技能还能按 `t` 反查目标怪节点，区域 / 群体技能
   * （火雨 / 地钉）的特效贴在**落点**上，而落点只有服务端算得准（客户端上报的意图会被
   * 按 `skills.distance` 夹到可达范围内，见 `areaSpotOf`）—— 客户端自己重算迟早与命中圈漂开。
   *
   * 口径：单体打怪 = 目标怪的实时坐标；单体打人 = 目标玩家的实时坐标（#2121，客户端本地
   * 未必有那个人的节点，缺这对坐标时闪电就落不下来）；区域 / 群体 = 夹取后的作用点；
   * 状态型技能不带（它贴自己）。
   * 观看者优先用自己场上的目标节点（那是它本地插值出来的位置，与画面对齐），
   * 目标不在视野 / 已倒下时才用这一对坐标。旧服务端不带（客户端按「没有落点」降级）。
   */
  x?: number;
  y?: number;
}

//#endregion

//#region AOI 进出视野（#810：广播按格子裁剪，进出走增量帧）

/**
 * 服务端 → 客户端：这些实体**刚进入你的视野**（#810）
 *
 * 怪物与玩家走同一对帧（`entityEnter` / `entityLeave`）：客户端要做的动作是同一件事
 * ——「场上多了一个节点 / 少了一个节点」，分成两对帧只会让客户端在两处维护同一套增删逻辑。
 * 载荷按类型分两个数组，是因为两者的数据形状本来就不同（怪要 `monsterKey` 建模型、
 * 玩家要外观拼小人），硬合成一个带判别字段的联合体会让客户端每次消费都要先分支。
 *
 * **收到就建（或按 id 更新）** —— 进图时服务端先给一份全量 `world` 帧（那时还不知道你在哪，
 * 没法裁），随后这一帧可能把其中一部分再 enter 一遍：客户端按 id upsert，重复 enter 是空操作。
 */
export interface RealtimeEntityEnterMessage {
  type: "entityEnter";
  data: RealtimeEntityEnterData;
}

/**
 * `entityEnter` 的载荷（单独命名：客户端 `EntityEnterFrame` 与它逐字段一一对应，
 * 由 `e2e-protocol-slim` 做源码级比对 —— 嵌在 Message 里就没法按接口名抽字段了）
 */
export interface RealtimeEntityEnterData {
  mapId: string;
  /** 新进入视野的怪（形状与 world 帧的条目相同：带 maxHp 等不变量，客户端可直接建节点） */
  monsters: RealtimeWorldMonster[];
  /** 新进入视野的玩家（形状与 players 帧的条目相同） */
  players: RealtimePlayerEntry[];
}

/**
 * 服务端 → 客户端：这些实体**离开了你的视野**（#810）
 *
 * 只给 id：客户端按 id 拆节点，不需要任何其他字段。离开**延迟 1 秒**（`AOI_LEAVE_DELAY_MS`）
 * —— 站在格子边界来回走时，1 秒内又进来就不发这一帧，否则玩家会看到怪闪一下。
 *
 * 与 players 帧的 `left` 的区别：`left` 是「这个人**不在图里**了」（下线 / 换图 / 超时），
 * 这一帧是「他还在，只是你看不见了」。两者都要拆节点，但只有 `left` 会通知到全图
 * （离开视野是逐观看者的，别人的视野里他还在）。
 */
export interface RealtimeEntityLeaveMessage {
  type: "entityLeave";
  data: RealtimeEntityLeaveData;
}

/** `entityLeave` 的载荷（同 `RealtimeEntityEnterData`：与客户端 `EntityLeaveFrame` 逐字段对应） */
export interface RealtimeEntityLeaveData {
  mapId: string;
  /** 离开视野的怪实例 id */
  monsters: string[];
  /** 离开视野的玩家账号 id */
  players: string[];
}

//#endregion

//#region 掉落拾取（#325：地面掉落物归属击杀者，拾取入包的权威在服务端）

/**
 * 客户端 → 服务端：拾取地上的一件掉落物（#802 起按**世界实体 id** 定位）
 *
 * 以前是「击杀那次的 castId + drops 数组下标」—— 那是按账号记账的形态（别人的掉落既看
 * 不到也没有账可查）。掉落变成世界实体之后，定位自然是实体自己的 id：谁掉的、掉在哪、
 * 谁能捡都由服务端判，客户端只需要说「我要这一件」。
 *
 * 为什么走帧不走 HTTP：世界状态（含掉落）只活在**实时进程**的内存里，HTTP 跑在存档进程，
 * 跨进程要多绕一圈库，而拾取是每秒都可能发生的操作。
 */
export interface RealtimePickMessage {
  type: "pick";
  data: {
    /** 地面实体的 id（`dropSpawn` / `world.drops` 里给的那个） */
    dropId: string;
  };
}

/** 拾取入包后实际写入的背包格子（叠加进已有堆 = 那一格更新后的形状；装备 = 新占的格子） */
export interface RealtimePlacedCell {
  row: number;
  col: number;
  id: string;
  count: number;
  /** 绑定角色（#789）：客户端照搬进本地背包，详情弹窗据此显示「已绑定」 */
  bound?: boolean;
  /** 掉落溯源（#789，只有装备会有）：谁杀的 / 哪个怪 / 什么时候 */
  from?: { role?: string; monster?: string; at?: number };
}

/** 拾取成功（含幂等重放：该掉落此前已拾取过，placed 为空、revision 原样） */
export interface RealtimePickedOk {
  /** 地面实体的 id（#802 起按它定位；客户端据此移除节点） */
  dropId: string;
  ok: true;
  /**
   * 拾取后的角色修订号：入包推进了 revision，客户端照搬做新基线，
   * 否则下一次防抖存档就会撞乐观锁。幂等重放时与当前值一致。
   */
  revision: number;
  /** 本次实际写入的格子（幂等重放为空数组） */
  placed: RealtimePlacedCell[];
  /** true = 该掉落此前已拾取过（重复拾取的幂等应答，未重复入包） */
  alreadyPicked: boolean;
  /** 这次拾取的是什么东西（客户端飘字用，不再从地面节点上取） */
  kind?: "item" | "card";
  goodId: string;
  count: number;
}

/** 拾取被拒（地面掉落物保留，背包满时可稍后再试） */
export interface RealtimePickedError {
  /** 地面实体的 id（格式错时为空串） */
  dropId: string;
  ok: false;
  /**
   * 机器可读的拒绝原因（docs/18 §4.2 的九步校验一一对应）
   *
   * `unknown_drop`（不存在/已清场）/ `not_on_map`（不在同一图）/ `expired` / `already_picked` /
   * `protected` / `too_far` / `no_role` / `role_kicked` / `item_gone` / `bag_full` / `pick_failed`
   */
  code: string;
  message: string;
  /** protected 专用：还要等多少毫秒保护期结束 */
  waitMs?: number;
  /** protected 专用：归属者名字（文案「XX 击杀的物品」） */
  ownerName?: string;
  /** already_picked 专用：拾取者名字 */
  byName?: string;
}

export type RealtimePickedData = RealtimePickedOk | RealtimePickedError;

/** 服务端 → 客户端：一次拾取的结果 */
export interface RealtimePickedMessage {
  type: "picked";
  data: RealtimePickedData;
}

//#endregion

//#region 聊天（#395：世界 / 帮会 / 私聊，权威在服务端的转发与限流）

/** 聊天频道（协议里的取值就这四个；客户端 configs/chat 的频道口径与这里同形） */
export const CHAT_CHANNELS = ["world", "map", "guild", "private"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/**
 * 客户端 → 服务端：发一条聊天消息
 *
 * 四种频道共用一条消息（#876：世界与同图拆开，各走各的路由）：
 * - `world`：广播给**全服在场者**（所有进过图的在线账号，不限图）——名实相符，
 *   不同图的玩家互相看得到世界消息；
 * - `map`：广播给**同图观看者**（复用互见的观看者集合，#876 前的 world 就是它）；
 * - `guild`：转发给帮会全部**在线**成员（帮会成员身份以库为准，不信任客户端自称）；
 * - `private`：定向发给 `toRoleId` 对应账号（**仅在线可达**，不落库——离线转 mail 是后续刀）。
 *
 * 限频 / 长度上限 / 敏感词过滤都在服务端做（见 ChatService），客户端的校验只是省一次往返。
 */
export interface RealtimeChatMessage {
  type: "chat";
  data: {
    channel: ChatChannel;
    /** 消息正文（服务端 trim 后判空与上限） */
    text: string;
    /** 私聊收件人的角色 id（仅 private 频道需要；其余频道忽略） */
    toRoleId?: string;
  };
}

/** 广播帧里的一条聊天消息 */
export interface RealtimeChatEntry {
  channel: ChatChannel;
  text: string;
  /** 服务端转发时刻（毫秒）；客户端只做展示排序，不做时钟校准 */
  ts: number;
  /** 发送者（客户端拿 roleId 与社交快照比对可给名字上色，与互见帧同一套关系判定） */
  from: {
    accountId: string;
    /** 角色 id（未进图/无角色时聊天本来就发不出去，这里恒非空） */
    roleId: string;
    /** 显示名（角色名） */
    username: string;
    /** 帮会名（空串 = 无帮会；世界频道顺手带上有用，客户端不必再查） */
    guildName: string;
    /** 系统播报消息（物品获取播报等）：客户端显示「系统」，不拼帮会前缀、不按玩家关系上色 */
    system?: boolean;
  };
  /** 私聊才有：收件人（发送者与收件人收到的是同一条帧） */
  to?: {
    accountId: string;
    roleId: string;
    username: string;
  };
}

/** 服务端 → 客户端：一条聊天消息（四个频道同形；发送者自己也会收到回显） */
export interface RealtimeChatBroadcast {
  type: "chat";
  data: RealtimeChatEntry;
}

//#endregion

//#region 任务（#396）

/**
 * 服务端 → 客户端：任务进度变化（**只推给本人连接**）
 *
 * 击杀结算推进度后立刻推（这是唯一发生在 HTTP 之外的进度变化 —— 对话 / 接取 / 交付
 * 都走 HTTP，响应自带最新快照，不需要帧）。客户端拿它刷新追踪栏与 NPC 标记；
 * 接取 / 交付后的全量对账走 `GET /quests/me`。
 */
export interface RealtimeQuestMessage {
  type: "quest";
  data: {
    questId: string;
    /** accepted 进行中 / ready 可交付 */
    status: string;
    progress: number;
    /** 目标数量（客户端免查快照比对） */
    target: number;
  };
}

//#endregion

//#region 队伍（#399：队伍态落库，交互走帧）

/**
 * 客户端 → 服务端：一次队伍操作
 *
 * 为什么队伍不做 HTTP 接口：**邀请必须即时送达**，而 HTTP 走存档进程、WS 在实时进程，
 * 存档进程推不到别人的通道；队伍快照本来也要跟互见帧一起变（队标、队友名字配色）。
 *
 * `action` 的合法值见 `common/constants/social.ts` 的 `PARTY_ACTION`；`roleId` 只有
 * invite / kick / transfer 需要（**邀请靠 roleId 不靠名字**：名字不唯一，而同屏可见的人
 * 在附近列表里本来就有 roleId —— 少一条「同名怎么办」的分支）。
 */
export interface RealtimePartyMessage {
  type: "party";
  data: {
    action: string;
    /** invite / kick / transfer 的目标角色 id */
    roleId?: string;
  };
}

/** 队伍快照里的一名成员（快照只在变化时发，所以字段可以给全） */
export interface RealtimePartyMember {
  roleId: string;
  /** 显示名（角色名；角色被删则为 id 的兜底见 settle 侧） */
  name: string;
  /** 当前等级（转生后会掉回去；客户端显示成「N转M级」里的 M） */
  level: number;
  /** 转生次数（0 = 没转过） */
  reborn: number;
  /** 累计等级（= 当前等级 + 历次转生门槛和；客户端方括号里那个数） */
  totalLevel: number;
  /** 是否在线（有连接 = 在线；离线队友仍在队里，只是收不到帧） */
  online: boolean;
  /** 是否与我同图（不同图的队友拿不到击杀经验，面板上要能看出来） */
  sameMap: boolean;
  /** 是否队长 */
  leader: boolean;
}

/**
 * 服务端 → 客户端：我的队伍现状（**只在变化时发**）
 *
 * `partyId` 为空串 = 我不在任何队伍（离队 / 被踢 / 解散都会收到这一份空快照）——
 * 客户端据此关面板、清掉队友标记，不需要第二条「你被踢了」的帧。
 */
export interface RealtimePartySnapshot {
  partyId: string;
  /** 队长角色 id（空串 = 没有队伍） */
  leaderRoleId: string;
  /** 队伍上限（客户端显示「3 / 4」；上限在服务端配置里） */
  limit: number;
  members: RealtimePartyMember[];
  /** 我是不是队长（客户端据此显示踢人 / 转让 / 解散） */
  isLeader: boolean;
}

export interface RealtimePartySnapshotMessage {
  type: "party";
  data: RealtimePartySnapshot;
}

/**
 * 服务端 → 客户端：有人邀请我组队
 *
 * 只发给**被邀请人**。邀请本身存内存（30 秒过期），所以这条帧丢了不会留下悬空状态 ——
 * 客户端不弹窗，邀请人看到「邀请已发出」但没人进队，再拉一次即可。
 */
export interface RealtimePartyInviteMessage {
  type: "partyInvite";
  data: {
    partyId: string;
    fromRoleId: string;
    fromName: string;
    fromLevel: number;
    /** 邀请时队伍已有几人 / 上限（被邀请人据此判断还有没有位置） */
    memberCount: number;
    limit: number;
    /** 过期时刻（毫秒，服务端时钟） */
    expiresAt: number;
  };
}

/**
 * 服务端 → 客户端：**队友**击杀怪物后我分到的经验
 *
 * 为什么需要这条帧：`settle` 只回给击杀者（掉落与经验归属都只认他），可队友那一份是
 * 服务端直接入账的 —— 不推这一条，队友的经验条不涨、`revision` 也停在上一次存档的基线，
 * 下一次防抖存档就会撞乐观锁（20006）。
 */
export interface RealtimeExpGainMessage {
  type: "expGain";
  data: {
    /** 本次入账的经验（服务端已落库；0 表示等级差过大没有经验，此时不会发这条帧） */
    exp: number;
    level: number;
    expNow: number;
    expNeed: number;
    leveledUp: boolean;
    /** 入账后的角色修订号（客户端照搬做新基线） */
    revision: number;
    /** 谁打死的（客户端飘一句「队友击杀 +经验」用） */
    from: { roleId: string; username: string };
  };
}

/**
 * 服务端 → 客户端：**本账号角色的权威快照**（战斗属性 / 战斗力 / 货币 / 等级）
 *
 * #541 起角色「有多强、有多少钱」由服务端说了算：客户端不再自己算（`combatCalc` 已退位），
 * 这里把服务端重算的结果推过去，客户端照搬刷新血条 / 属性面板 / 货币栏。
 *
 * 为什么是「轮询 + 变更才推」而不是每个写点各推一次：改角色的写点分散在**两个进程**
 * （存档进程的任务 / 邮件 / 商城 / 后台，实时进程的升级 / 拾取），进程内事件总线跨不过
 * 进程边界 —— 与「踢下线感知」同一难题，同一答案：实时进程轮询在线角色的行，
 * `revision / updated_at` 变了才组帧推一次。建连时也推一次，给客户端一个权威基线。
 */
export interface RealtimeRoleUpdateMessage {
  type: "roleUpdate";
  data: {
    level: number;
    /**
     * 累计等级（#2047）= 当前等级 + 历次转生门槛和（`totalLevelOf`），与 `RoleDto` 顶层同一份
     *
     * 与等级**同帧**下发而不是让客户端自己加减：它是「进图 / 穿戴 / 商城 / 升级卷轴」这些
     * 门槛的判据（#1781），而等级在这个进程里被击杀 / 泡点改掉 —— 客户端缓存的那份会一直
     * 停在上次读档的值（转生玩家按累计等级判的卷轴区间随之错位）。
     *
     * 可选：老服务端不带时客户端不碰本地值（按「累计 = 当前」兜底）。
     */
    totalLevel?: number;
    /** 当前经验与升到下一级所需（经验条用） */
    exp: number;
    expNeed: number;
    /** 当前血量与蓝量（服务端落库值；升级补血 / 用药后的权威值从这里来） */
    hp: number;
    mp: number;
    /** 绑定元宝（唯一货币，#843/#844 收敛后 旧币种字段已从协议删除；任务 / 邮件 / 后台改完这里都能看到） */
    bindGold: number;
    /**
     * 累计充值额度（元，#1798）：红包使用后由服务端累进，客户端只读展示。
     *
     * 可选：老服务端 / 老客户端互认时按「不碰本地值」处理。
     */
    rechargeTotal?: number;
    /**
     * 暴击倍率（> 1，#826）：客户端**本地自算战斗力**用的第 11 项输入（权重表里有这一项）。
     * 来源为卡片累积 / 技能 / 状态倍率（成长参数的基础暴击倍率已移除）。
     * 与 critRate 同帧下发，不然客户端只能拿本地默认顶替、与服务端不一致。
     * 可缺省：老服务端不带时客户端回落默认值。
     */
    critDamage?: number;
    /**
     * 角色暴击率（0~1，#826；#1851 起随帧下发）
     *
     * 06 稿角色信息右栏有「暴击率」一行，数值就是这一份（卡片累积 + 技能 / 状态倍率，
     * `RoleAttributeSummary.critRate` 现算；成长参数的基础暴击率已移除）。可选：
     * 老客户端按「不碰本地值」处理。
     */
    critRate?: number;
    /**
     * 角色破甲率（0~1，#2202）：卡片累积 defIgnore，汇总现算。
     * 与暴击率同帧下发供角色信息弹窗显示；可缺省，老服务端不带时客户端保持默认 0。
     */
    defIgnore?: number;
    /**
     * 剩余技能点（#828）
     *
     * 技能点是「每升 1 级 +1」产出的，而升级发生在**这个进程**（击杀 / 泡点结算）——
     * 不推的话玩家在野外连升三级，回城打开技能面板还是旧点数，点了却被服务端接受
     * （服务端按库里的余额判），看起来像「面板算错了」。
     *
     * 可选：老服务端 / 老客户端互认时按「不碰本地值」处理。
     */
    skillPoints?: number;
    /**
     * 成长线阶位（#551）：称号 / 战魂 / 军衔
     *
     * 运营在后台改了某人的阶位，以前要等到「重新选角 / 重连」才看得见（#548 之前更糟：
     * 会被玩家下一次存档**直接覆盖掉**）。三件套都归服务端（`role-authority.ts` 的清单里），
     * 帧不带它们就等于「改了但看不出来改了」。
     *
     * 可选：老服务端 / 老客户端互认时不至于把字段读成 undefined 而崩。
     */
    title?: string;
    soulOfWar?: number;
    rank?: number;
    /**
     * 成长线双槽位（#1406）：佩戴（外显）与属性生效
     *
     * `title` / `soulOfWar` 语义收窄为**升级链进度**（升级走到哪），外显与属性各看各的槽位：
     * 头顶名牌读 `titleWorn`（0 = 隐藏）、灵体读 `soulWorn`（0 = 隐藏）。
     * 老端互认：可选字段，缺键按「回落进度」处理（老档行为不变）。
     */
    titleWorn?: string;
    titleEffective?: string;
    soulWorn?: number;
    soulEffective?: number;
    /**
     * 贵族自动获得（#1957，读时现算不落库；#1993 称号改为「达过的档全部拥有」）
     *
     * - `nobleTitles`：额度已达的**每一档**配的称号 id（去重、从低到高）—— 升档不回收低档
     *   称号，客户端把它们都标成「已获得」（可佩戴 / 激活属性；属性生效仍走玩家自己的激活槽，
     *   一次只选一档、不叠加）；
     * - `nobleEffect`：自动获得的特效完整记录 —— 只认**最高档**，客户端常驻播放（自动生效）；
     * - `nobleDiscount`：商城折扣倍率（0.9 = 9 折）—— 只认最高档，折后价与「9 折」文案都由它现算；
     *   结算的真折扣在服务端。
     *
     * 与 HTTP 详情接口同一份注入（`nobleGrantOf`）；可选（老端互认：缺键 = 没配）。
     */
    nobleTitles?: string[];
    nobleEffect?: {
      id: string;
      name: string;
      resource: string;
      action: string;
      playMode: string;
      duration: number;
      layer: string;
      offsets: Array<{ x: number; y: number }>;
      scale: number;
    };
    nobleDiscount?: number;
    /** 成就奖励获得的称号 id 清单（领取成就时服务端写入，链外已获得合法域） */
    achievementTitles?: string[];
    /**
     * 体验状态（#596 换设备云同步）：快捷键 / 引导进度 / 战魂外显勾选
     *
     * 这些字段归**客户端书写**（玩家自己的偏好与进度，服务端不产生它们），但存档以服务端
     * 为准 —— 帧把它们带回来，另一台设备 / 后台改动不用重新选角就能看到。可选（老端互认）。
     */
    shortcutKeys?: Array<{ label: string; key: number; skillId: string | null }>;
    guide?: { step: number; done: boolean; skipped: boolean };
    soulShow?: boolean;
    /** 时装（#596）：穿着态与拥有清单 —— 购买 / 后台发放后不重进也看得见 */
    fashionCloth?: string | null;
    fashionsOwned?: string[];
    /** 八项战斗属性（区间属性 = [下限, 上限]）；等级不在成长曲线里时省略 */
    maxHp?: number;
    hpRecover?: number;
    maxMp?: number;
    physicalAttack?: [number, number];
    magicAttack?: [number, number];
    taoistAttack?: [number, number];
    physicalDefense?: [number, number];
    magicDefense?: [number, number];
    taoistDefense?: [number, number];
    /**
     * 仍在冷却中的技能 → 剩余毫秒（#1137 批次 2）
     *
     * 客户端冷却显示的存量来源：进图 / 重连后靠这一帧拿到完整冷却状态（settle-ok
     * 只覆盖刚放的那一发）。**只在仍有冷却时带**（空表不带）；不在表里的技能 =
     * 服务端判定已就绪，客户端要清掉本地残留的倒计时。
     */
    cooldowns?: Record<string, number>;
    /** 角色修订号（客户端照搬做存档基线，防下一次推档撞乐观锁） */
    revision: number;
  };
}

//#endregion

/**
 * 服务端 → 客户端：本人身上生效中的状态变了（#826 第三批）
 *
 * 为什么需要一条独立帧：`statuses` 在此之前只搭在 `settle` 回执里，而**怪物给你挂眩晕 /
 * 灼烧**这件事不经过 settle —— 不推的话玩家要等到下一次出手被判 `stunned`、或者血条
 * 莫名其妙掉了一截，才知道自己被控了。
 *
 * 载荷是**整份快照**（与 settle 里的 `statuses` 同形状）：客户端照样整表重建图标栏，
 * 不做加减。
 */
export interface RealtimeStatusMessage {
  type: "statuses";
  data: { statuses: RealtimeStatusEntry[] };
}

/**
 * 服务端 → 客户端：位置被拉回（#811）
 *
 * 只在 `runtime_params.movement.mode = enforce` 且该帧位移被判不可信时发出，**定向**发给
 * 本人（不是广播）—— 别人的屏幕上看不到这次修正（他们本来就只看到权威位置，没有偏差）。
 *
 * 客户端表现：差 < 64px 静默插值，≥ 64px 瞬移 + 一次「网络波动」飘字（issue 的口径：
 * 不明显不一致时就别说，否则玩家以为游戏卡了）。
 *
 * `reason` 只用于排查与文案分级，**客户端不许据此做任何判断**（不重放、不预测、不回推）。
 */
export interface RealtimePosCorrectMessage {
  type: "posCorrect";
  data: {
    /** 服务端权威坐标（在场表里被接受的那份） */
    x: number;
    y: number;
    /** `speed` 单帧位移超过可信上限 / `wall` 穿过了碰撞盒 */
    reason: "speed" | "wall";
    /** 这张图（客户端换图中途收到旧图的修正应先忽略） */
    mapId: string;
  };
}

/**
 * 客户端 → 服务端：要一条到目标点的路（#811 第三道）
 *
 * 起点**不传**：服务端用在场表里被接受的坐标（自报起点能让路点算进墙里）。
 * 目标点落在墙里时服务端会吸附到最近可站立格，并在回执里带 `snapped`。
 * 同一条连接 100ms 内的重复请求会被丢弃（重寻路节流在客户端，这里只是防刷）。
 */
export interface RealtimePathFindMessage {
  type: "pathFind";
  data: {
    mapId: string;
    /** 目标点（世界坐标） */
    to: { x: number; y: number };
    /** 客户端自增序号（回执原样带回；对不上就是过期回执，丢掉） */
    seq: number;
  };
}

/**
 * 服务端 → 客户端：一条路点序列（#811 第三道）
 *
 * `points` 不含起点、已按视线拉直。`unreachable` 为真时 `points` 必为空 ——
 * 客户端**不要**退化成直线走（那是穿墙），直接放弃本次寻路并提示。
 */
export interface RealtimePathMessage {
  type: "path";
  data: {
    /** 客户端请求里带来的序号 */
    seq: number;
    mapId: string;
    points: Array<{ x: number; y: number }>;
    unreachable: boolean;
    /** 目标点被吸附到最近可站立格（客户端可据此决定是否提示「走不到那儿」） */
    snapped: boolean;
  };
}

/**
 * 客户端 → 服务端：小地图右键瞬移的落点裁决请求
 *
 * 落点合法性由服务端按 `map_collisions` 原始多边形 + 图边界裁定（客户端的 PathGrid
 * 只是本地预判，不能当安全边界）。客户端在拿到 `minimapTeleportResult.ok = true` 之前
 * **不许**把角色挪到目标点；同一条连接 100ms 内的重复请求会被丢弃（防刷）。
 */
export interface RealtimeMinimapTeleportMessage {
  type: "minimapTeleport";
  data: {
    mapId: string;
    /** 目标落点（世界坐标；客户端已吸附到最近可站立格心，服务端仍要再裁一次） */
    to: { x: number; y: number };
    /** 客户端自增序号（回执原样带回；对不上就是过期回执，丢掉） */
    seq: number;
  };
}

/**
 * 服务端 → 客户端：小地图右键瞬移的裁决回执
 *
 * `ok = true` 时服务端已经把权威位置与持久落点挪到 `x / y`，客户端才执行表现层瞬移；
 * `ok = false` 时权威位置不动，客户端按 `reason` 提示，不得本地强行落地。
 */
export interface RealtimeMinimapTeleportResultMessage {
  type: "minimapTeleportResult";
  data: {
    seq: number;
    mapId: string;
    ok: boolean;
    /** 裁决通过的落点（失败时原样带回请求点，仅供排查） */
    x: number;
    y: number;
    /** 失败原因：`blocked` 落在碰撞体内 / `outOfBounds` 出图 / `unknownMap` 无几何 / `notInMap` 不在该图 / `dead` 死亡 / `locked` 被控制 */
    reason?: "blocked" | "outOfBounds" | "unknownMap" | "notInMap" | "dead" | "locked";
  };
}

/**
 * 服务端 → 管理端：当前区的在线角色实时快照（2026-12-16）
 *
 * 只发给 observer 连接。属性口径与 roleUpdate 同源（summarizeOnlineAttributes，含状态倍率），
 * 状态明细含到期时间 / 技能等级 / 来源技能 —— 管理端直接显示，不在前端另算。
 */
export interface AdminRoleSnapshotEntry {
  accountId: string;
  roleId: string;
  name: string;
  level: number;
  totalLevel: number;
  /** 职业码 / 性别码（与 roles 行同形，管理端查文案表显示） */
  occupation: string;
  sex: string;
  mapId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  bindGold: number;
  skillPoints: number;
  /** 服务端现算的最终属性（含状态加成），与 roleUpdate 同源 */
  attributes: {
    maxHp: number;
    hpRecover: number;
    maxMp: number;
    physicalAttack: [number, number];
    magicAttack: [number, number];
    taoistAttack: [number, number];
    physicalDefense: [number, number];
    magicDefense: [number, number];
    taoistDefense: [number, number];
    critRate: number;
    critDamage: number;
    defIgnore: number;
    /** 按状态放大后的属性重算的战力（不是存档那份 combat） */
    combat: number;
  };
  statuses: Array<{
    id: string;
    label: string;
    stacks: number;
    /** 剩余毫秒；永久状态为 0（配合 permanent） */
    remainingMs: number;
    permanent?: boolean;
    /** 状态技能等级（决定倍率档） */
    skillLevel: number;
    /** 施加它的技能 id（怪物挂的为空） */
    sourceSkill: string;
    /** 到期时刻（毫秒时间戳，0 = 永久）；管理端显示绝对时间用 */
    expireAt: number;
  }>;
}

/** 实时副本房间计数的一条（管理端「副本配置」页的实时房间数用） */
export interface AdminDungeonRoomsEntry {
  /** 副本定义 id（空串 = 管理端手开的测试场，没有绑副本定义） */
  dungeonId: string;
  /** 副本名（定义被删 / 测试场给兜底文案） */
  label: string;
  /** 当前还开着的房间数（`map_instances.closed_at IS NULL`） */
  rooms: number;
}

export interface RealtimeAdminSnapshotMessage {
  type: "adminSnapshot";
  data: {
    serverTime: number;
    zoneId: number;
    roles: AdminRoleSnapshotEntry[];
    /** 本区当前开着的副本房间数（实时：随每帧快照一起推，进本 / 收场即时变化） */
    dungeonRooms: {
      total: number;
      byDungeon: AdminDungeonRoomsEntry[];
    };
  };
}

/** 服务端会发出的全部消息 */
export type RealtimeServerMessage =
  | RealtimeWelcomeMessage
  | RealtimePongMessage
  | RealtimeErrorMessage
  | RealtimeSettleMessage
  | RealtimeWorldMessage
  | RealtimeMapEnterResultMessage
  | RealtimeChangeChannelResultMessage
  | RealtimeMonsterAiMessage
  | RealtimePlayersMessage
  | RealtimePickedMessage
  | RealtimeDropSpawnMessage
  | RealtimeDropRemoveMessage
  | RealtimeDropNoticeMessage
  | RealtimeAnnouncementMarqueeMessage
  | RealtimeChatBroadcast
  | RealtimeQuestMessage
  | RealtimePartySnapshotMessage
  | RealtimePartyInviteMessage
  | RealtimeExpGainMessage
  | RealtimeRoleUpdateMessage
  | RealtimeStatusMessage
  | RealtimePosCorrectMessage
  | RealtimePathMessage
  | RealtimeMinimapTeleportResultMessage
  | RealtimeWorldReloadMessage
  | RealtimeEntityEnterMessage
  | RealtimeEntityLeaveMessage
  | RealtimeZoneMaintenanceMessage
  | RealtimeZoneMergedMessage
  | RealtimeInstanceEnterResultMessage
  | RealtimeInstanceClosingMessage
  | RealtimeDungeonEnterResultMessage
  | RealtimeDungeonResultMessage
  | RealtimeAdminSnapshotMessage;

/**
 * 关闭码
 *
 * `1001` 是标准码（对端要走）；`4000` 起是应用自定义段 —— 用来区分「服务端要关了」
 * 与「你这个账号在别处又连了一条」。客户端据此决定要不要立刻重连：
 * 被替换掉的那条连接**不该**马上抢回来（否则两条连接会互相踢，来回刷）。
 */
export const REALTIME_CLOSE = {
  /** 服务端正在关闭（优雅关闭时发这个） */
  GOING_AWAY: 1001,
  /** 同一账号的新连接上线，本条被替换 */
  REPLACED: 4000,
  /**
   * 所在区进入维护（#961）：服务端发完 `zoneMaintenance` 倒计时后主动断开
   *
   * 与 `REPLACED`（4000）分开：那个的语义是「回选角、别自动重连」，而这个的语义是
   * 「**别再连了**，等你登录的时候再看这个区开没开」—— 客户端据此整页回登录并提示维护。
   */
  MAINTENANCE: 4001,
  /** 所在区已被合并（#961）：连接断开，回登录页并提示「本区已并入 X 区」 */
  ZONE_MERGED: 4002,
  /**
   * 这条连接落在**错误的分片**上（#770）
   *
   * 正常不会发生 —— 票里的 `shard` 与握手路径应当一致。真发生了只有两种原因：
   * 取票之后换过区，或者运维改了 `REALTIME_SHARD_COUNT`。两种都靠「重新取票 → 按新票重连」
   * 解决，所以客户端收到它应当**立刻重连一次**，而不是弹错给玩家。
   */
  WRONG_SHARD: 4003,
} as const;

// ===========================================================================
// 三通道帧归属（阶段二，2026-12-16）
// ===========================================================================

/** WS 频道：self = 自身/请求应答，map = 地图广播，combat = 玩家互见 */
export type RealtimeChannel = "self" | "map" | "combat";

/**
 * 帧类型 → 频道（单一真相，守点锁定）
 *
 * 只有这几类广播帧走 map/combat 频道；其余（含 welcome / roleUpdate / settle /
 * entityEnter/Leave / 各种 Result 应答）一律走 self —— 见实施方案 §二。
 * entityEnter/Leave 一帧里同时带怪物与玩家，暂留 self 不拆（AOI 现状不变）。
 */
const MAP_CHANNEL_FRAMES = new Set<string>([
  "world",
  "world.reload",
  "monster-ai",
  "dropSpawn",
  "dropRemove",
  "dropNotice",
]);
const COMBAT_CHANNEL_FRAMES = new Set<string>(["players"]);

/** 这条帧该在哪个频道推（未列出的 = self） */
export function frameChannelOf(type: string): RealtimeChannel {
  if (MAP_CHANNEL_FRAMES.has(type)) return "map";
  if (COMBAT_CHANNEL_FRAMES.has(type)) return "combat";
  return "self";
}

/** 频道常量（遍历用） */
export const REALTIME_CHANNELS: readonly RealtimeChannel[] = ["self", "map", "combat"] as const;
