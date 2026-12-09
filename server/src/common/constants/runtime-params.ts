/**
 * 客户端运行时参数的**形状**（值不在这里，#655）
 *
 * 三组参数（掉落手感 / 自动战斗 / 帮会门槛）住在 `runtime_params` 单行表的三列 JSON 里，
 * 出厂值在配置快照里（管理端导入）。这里只有类型 —— 因为 JSON 列没法用建表语句约束，
 * 消费方（`guild.service` 校验帮会名长度、快照下发）需要一个编译期形状。
 *
 * 键集也**不在代码里复制一份**：读出来是什么键，就用什么键；缺键由 `RuntimeParamsService`
 * 在启动时点名报错（见那边的 `missingKeys`）。这样「加一个参数」只需要改库 + 管理端页面，
 * 不必再同步一个 TS 常量。
 */

/**
 * 掉落参数（手感那四个客户端消费；`bindChance` 与 `pickAcceptRadius` **服务端消费**）
 */
export interface DropRuntimeParams {
  /** 自动拾取半径（像素）：角色脚底与掉落物距离小于该值即拾取 */
  autoPickupRadius: number;
  /**
   * 服务端拾取距离闸（像素，#817 / #802）：玩家与掉落物**落点的距离**超过它，拾取请求直接拒。
   *
   * 与 `autoPickupRadius` 是**两把尺子**：那个是客户端「走到多近就自动发 pick」的手感，
   * 这个是服务端「认不认这一发 pick」的权威。故意不复用：手感可以调到 200 让大家图省事，
   * 但不能因此把「隔半张地图捡东西」变成合法操作。实际生效值取两者较大 —— 比自动拾取
   * 半径还小的闸只会把正常玩家拦在门外。
   *
   * 0 = 关闭校验（只用于排查问题，出货状态别设 0：等于把 #817 又打开）。
   */
  pickAcceptRadius: number;
  /** 背包已满时的提示 / 重试间隔（毫秒） */
  fullTipInterval: number;
  /** 多件掉落物的最小中心间距（像素）：同心环散落用 */
  scatterMinDistance: number;
  /** 服务端拾取应答的等待上限（毫秒）：超时视为本轮失败，允许重新拾取 */
  pickReplyTimeout: number;
  /**
   * 随机绑定概率（百分比 0~100，#789）
   *
   * 判定顺序见 `combat-settlement.service.rollDrops`：物品侧强制绑定、怪物侧强制绑定
   * 任一为真就直接绑；**两个都不为真**时才按这个概率掷一次。
   * 0 = 从不随机绑定（出厂值，等于「只有配置写死的那几件会绑」）。
   */
  bindChance: number;
  /**
   * 掉落物存活时长（毫秒，#802；默认 180000 = 3 分钟）
   *
   * 到点从地面消失并记一条 `expired` 流水。**末段零提示**（不闪、不变色、不显示秒数）：
   * 快消失的东西不该催玩家 —— 这是 2026-11-08 拍板的口径，所以没有 `warnMs` 这一列。
   */
  ttlMs: number;
  /** 归属保护期（毫秒，默认 30000）：这之前只有归属者与**掉落时**的同队队友能捡 */
  protectMs: number;
  /** 单图地面掉落上限（默认 200）：超出按 `createdAt` 挤掉最旧的（记 `overflow`） */
  maxGroundPerMap: number;
  /** boss 掉落是否发全服公告（默认 true；30 秒最多一条） */
  announceBoss: boolean;
  /**
   * 全屏自动拾取（#1380，默认 false = 现状只捡 autoPickupRadius 内）。
   *
   * 开启后服务端拾取距离闸放宽到 `FULL_SCREEN_PICK_RANGE`（1200px ≈ 设计分辨率可视半径），
   * 客户端自动拾取半径同步放宽——屏幕内的掉落物全部自动入包。**两端口径必须一致**
   * （客户端常量在 configs/drop.ts，注释互指）。
   */
  fullScreenPickup: boolean;
}

/** 自动战斗 / 寻路参数（客户端消费；服务端只负责下发） */
export interface AutoBattleParams {
  /** 自动选目标的最大距离（像素，0 = 不限，全图取最近） */
  maxTargetDistance: number;
  /** 自动移动是否使用跑步速度 */
  moveByRun: boolean;
  /**
   * 左键（走）每一步的距离（像素，#1564）：点一下走这么多，按住则每走满一步接下一步。
   *
   * 步长与速度是两件事：步长只决定「一步多远」，走多快由 `walkSpeed` 决定
   * （`RolePointerInput` 按实际位移扣减步长，速度变了只改变一步的耗时）。
   * 旧键 `classicStepLength`（走跑共用）已在 #1564 拆成走 / 跑两个，启动迁移会搬值。
   */
  walkStepLength: number;
  /** 右键（跑）每一步的距离（像素，#1564）：与走步长独立，跑一步可以更远 */
  runStepLength: number;
  /**
   * 走路速度（像素/秒，#1564）：所有「走」的输入共用 —— 鼠标左键、键盘 WASD、
   * 摇杆轻推、自动寻路的走路档。
   *
   * 客户端按 PTM 32 换算成 Box2D 刚体速度（64 px/s = 2 物理单位）；
   * 上限 400 与服务端移动校验 `movement.maxSpeed`（出厂 400 px/s）同尺。
   */
  walkSpeed: number;
  /** 跑步速度（像素/秒，#1564）：右键、Shift、摇杆推满、自动寻路的跑步档共用 */
  runSpeed: number;
  /** A* 网格单元边长（像素）：越小越贴合障碍、搜索越慢 */
  cellSize: number;
  /** 通行余量（像素）：障碍矩形向外扩张这么多再烙进网格 */
  clearance: number;
  /** 重新寻路间隔（毫秒） */
  repathInterval: number;
  /** 卡住检测间隔（毫秒） */
  stuckInterval: number;
  /** 卡住判定：该间隔内位移小于此值视为卡住（像素） */
  stuckDistance: number;
  /** 连续卡住多少次后放弃当前目标 */
  stuckRetryLimit: number;
  /** 被放弃目标的拉黑时长（毫秒） */
  targetBanDuration: number;
  /** 场上没目标时，隔多久再找一次（毫秒） */
  targetSearchInterval: number;
  /** 点击寻路的到达判定半径（像素） */
  arriveTolerance: number;
  /** 传送落点吸附半径（格） */
  teleportSnapRadius: number;
  /** 突进类技能的落点吸附半径（像素） */
  dashSnapRadius: number;
}

/** 帮会规则门槛（**服务端校验读它**：帮会名 / 公告 / 申请留言长度 + 建帮门槛） */
export interface GuildRuleParams {
  /** 帮会名最短字数 */
  nameMin: number;
  /** 帮会名最长字数 */
  nameMax: number;
  /** 帮会公告最长字数 */
  noticeMax: number;
  /** 入帮申请留言最长字数 */
  applicationMessageMax: number;
  /**
   * 建帮所需最低角色等级（#872）：小于它直接拒。
   *
   * 建帮是一次性、不可逆的社交行为，门槛的意义是「让第一天的新号先玩明白游戏」；
   * 0 = 不限等级（只用于临时放开，别当出货值）。
   */
  createLevelMin: number;
  /** 建帮消耗绑定元宝（#872）：0 = 免费。扣款与建帮同一事务，扣了必然建成 */
  createCostBindGold: number;
}

/**
 * 物品冷却的类型（#2062，`runtime_params.item_use` 列）
 *
 * 按**物品大类**分组各一道闸，不是全背包共用一道（那是 #2055 做错的口径）：
 * 用掉一个红包只锁红包，药品 / 装备 / 时装 / 背包操作照常可用。
 *
 * `bagOp` 不对应物品大类 —— 丢弃 / 整理 / 搬运没有「物品类型」语义，单独一道。
 */
export const ITEM_USE_KINDS = [
  "drug",
  "money",
  "scroll",
  "returnStone",
  "redPacket",
  "equipment",
  "fashion",
  "bagOp",
] as const;

export type ItemUseKind = (typeof ITEM_USE_KINDS)[number];

/**
 * 背包物品使用参数（#2055 建组，#2062 改为按类型分组）
 *
 * 每类一个毫秒值，各自独立计时、互不干扰；客户端也消费它（背包格子按类型倒计时），
 * 所以这一组随快照下发。`0` = 该类不限制。
 *
 * 为什么是扁平 `xxxMs` 而不是 `{ drug: { cooldownMs } }`：这一组最终是一列 JSON，
 * 扁平少一层嵌套，管理端表单也是一类一个数字框；键名带 `Ms` 是为了让人在库里
 * 一眼看出单位（与 `drop.ttlMs` / `guild` 那批同一取名习惯）。
 */
export interface ItemUseParams {
  /** 药品 */
  drugMs: number;
  /** 货币道具 */
  moneyMs: number;
  /** 升级卷轴 */
  scrollMs: number;
  /** 回城石 */
  returnStoneMs: number;
  /** 红包 */
  redPacketMs: number;
  /** 装备穿脱（bag-op 的 equip / unequip） */
  equipmentMs: number;
  /** 时装穿戴 / 购买 */
  fashionMs: number;
  /** 背包操作（丢弃 / 整理 / 搬运） */
  bagOpMs: number;
}

/** 四组一起下发（快照 `runtimeParams` 段就是它的形状） */
export interface RuntimeParams {
  drop: DropRuntimeParams;
  autoBattle: AutoBattleParams;
  guild: GuildRuleParams;
  itemUse: ItemUseParams;
}

/**
 * 怪物 AI 参数（`runtime_params.monster_ai` 列）
 *
 * **服务端消费，不进客户端快照**：客户端一个字节都用不上（它只演服务端发下来的坐标与动作），
 * 所以这一组刻意不放进 `RuntimeParams` —— 混进去等于让「快照多一段」跟着一起变，
 * 而快照加段要动四处（DTO / snapshot / 客户端 `game-config` / `configs-sandbox`）。
 *
 * 出厂值在配置快照；代码里的 `FALLBACK_AI`（monster-ai.service）只是**读不出来时
 * 兜住进程**的最小可用值，不是第二份出厂值。
 */
export interface MonsterAiRuntimeParams {
  /** 普攻间隔（毫秒） */
  attackInterval: number;
  /** 普攻距离（像素） */
  attackRange: number;
  /** 施法硬直（毫秒）：所有技能的动作锁都跟随动画，服务端统一用它算出手后的硬直（#1749） */
  attackActionTime: number;
  /** 击退时长（毫秒）：技能只配距离时用它换算击退速度 */
  pushDuration: number;
  /** 待机游走的间隔区间（毫秒，[min, max]） */
  idleMoveInterval: [number, number];
  /** 待机游走每次走多久（毫秒，[min, max]） */
  idleMoveDuration: [number, number];
  /** 游走速度倍率（乘在怪物 `moveSpeed` 上） */
  idleMoveSpeedScale: number;
  /** 游走活动半径（像素，围绕出生点） */
  wanderRadius: number;
  /** 牵引半径（像素）：目标跑出这个距离就脱战回家（#853） */
  leashRange: number;
  /** 回家速度倍率（乘在 `moveSpeed` 上；比追击快，免得玩家拖着怪遛） */
  returnSpeedRate: number;
  /** 回家超时（毫秒）：到点还没走回去就吸附到出生点 */
  returnTimeoutMs: number;
}


/**
 * 位移校验参数（`runtime_params.movement` 列，#811）
 *
 * **服务端消费，不进客户端快照**：客户端不需要知道闸门开在哪一档 ——
 * 它只认 `posCorrect` 帧（被拉回时照做）。知道档位等于告诉作弊者「现在关着」。
 *
 * 出厂值在配置快照；代码里的 `FALLBACK_MOVEMENT`（`movement-guard.service`）
 * 只是**读不出来时兜住进程**的最小可用值，不是第二份出厂值 —— 两处刻意不同：
 * 兜底档位是 `off`（读不到配置就别拦人），出厂档位是 `log`（记账但放行）。
 */
export interface MovementGuardParams {
  /**
   * 档位（#811 拍板「配置化 + 可热切」）
   *
   * - `off`：完全不校验，行为与 #811 之前一模一样（回滚用）；
   * - `log`：**出厂值**。照常校验、照常采纳，只记流水与计数 —— 上线先跑一周看误伤率；
   * - `enforce`：校验失败即丢弃该帧 + 立刻回一帧 `posCorrect` 把客户端拉回权威位置。
   *
   * 认不出的值按 `log` 处理（拼错不该让全服的人突然被拉回）。
   */
  mode: "off" | "log" | "enforce";
  /**
   * 速度上限（像素 / 秒，出厂 400）
   *
   * 服务端**没有**角色移速属性（移速只存在于客户端刚体与怪物 `move_speed`），
   * 所以这里是一把**全局尺子**而不是「角色移速 × 1.5」：400 已接近实测跑步速度
   * （约 128px/s）的 3 倍，正常移动含卡顿追帧都碰不到，瞬移一跨就是几倍。
   */
  maxSpeed: number;
  /** 容差倍率（乘在上限上，出厂 1.35）：留给物理刚体的加减速与插值 */
  tolerance: number;
  /** 抖动余量（像素，出厂 24）：抵掉坐标取整与 4Hz 上报的相位差 */
  jitterPx: number;
  /**
   * 穿墙校验开关（出厂 true）
   *
   * 与档位分开：碰撞盒数据出问题（某个图漏配 / 多配）时能先关这一项止血，
   * 不必连速度校验一起关掉。
   */
  wallCheck: boolean;
  /**
   * 同一连接两次 `posCorrect` 的最小间隔（毫秒，出厂 500）
   *
   * 4Hz 上报、每帧都可能是拒绝帧 —— 不节流的话一个作弊客户端每秒收 4 帧拉回，
   * 而他要的正是「刷帧」。500ms 足够让正常玩家立刻对齐，又不给刷帧留余地。
   */
  correctIntervalMs: number;
}


/**
 * 出手距离闸参数（`runtime_params.cast_range` 列，#1030）
 *
 * **服务端消费，不进客户端快照**：客户端本地已经按 `canAttackTarget` 判过一遍距离，
 * 不需要知道服务端闸门开在哪一档 —— 知道档位等于告诉作弊者「现在关着」
 * （与 `MovementGuardParams` 同一取向）。
 *
 * 为什么单独一列而不是并进 `movement`：两者要能**分别**回滚。距离闸误伤时只关它
 * 一档即可，不必把速度 / 穿墙校验一起关掉。
 *
 * 出厂值在配置快照（`log`）；代码里的 `FALLBACK_CAST_RANGE` 只是读不出来时
 * 兜住进程的最小可用值（`off`）—— 两处刻意不同：一个运营口径，一个进程兜底。
 */
export interface CastRangeParams {
  /**
   * 档位（与位移校验同名同义）
   *
   * - `off`：完全不判，行为与 #1030 之前一样（回滚用）；
   * - `log`：**出厂**。照判、照放行，只记流水与计数 —— 先跑一周看误伤率；
   * - `enforce`：超距即拒该次出手（`rejected: "range"`）。
   *
   * 认不出的值按 `log` 处理（拼错不该让全服突然打不出技能）。
   */
  mode: "off" | "log" | "enforce";
  /**
   * 抖动余量（像素，出厂 24）
   *
   * 抵掉两端位置的时间差：客户端 10Hz 上报的相位差（移速约 128px/s ⇒ 一拍约 13px）
   * 与怪物插值滞后（100ms ⇒ 一拍）。取值与 `movement.jitterPx` 同源 —— 都是
   * 「同一份坐标在不同时刻被读到」的误差，没有理由用两个数。
   */
  jitterPx: number;
}


/**
 * AOI 推送口径（`runtime_params.aoi` 列，#1170）
 *
 * **服务端消费，不进客户端快照**：视野裁剪是推送架构的事，客户端只管收帧，
 * 知道格子边长对它没有任何用处。
 *
 * 与 monster_ai / movement / cast_range 同性质（一进程一份、运营可调、服务端独占），
 * 所以进 `runtime_params` 单行表而不是另开一张表。**生效时机是重启**：格子边长变了
 * 等于把所有已成形的索引作废（实体在旧格里的位置全错），运行中热切会出现
 * 「一半房间按 512 建、一半按新值建」的时段 —— 所以四个参数统一启动时读一次，
 * 管理端改完提示「重启后生效」。
 *
 * 出厂值在配置快照（512 / 200 / 1000 / 10）；代码里的 `AOI_CELL` 等常量
 * （aoi-math.ts）只是**读不出来时兜住进程**的最小可用值，兼作纯函数的缺省参，
 * 不是第二份出厂值。
 */
export interface AoiRuntimeParams {
  /** 格子边长（像素，出厂 512）：8192² 的图 → 16×16 = 256 格；一格视野 = 3×3 共 ±768px */
  cellSize: number;
  /** 单帧实体上限（出厂 200）：超出只留离格心最近的 N 个，防「怪围上来」把帧顶爆 */
  maxEntities: number;
  /** 离开视野延迟（毫秒，出厂 1000）：边界来回走不闪（期内又看见就取消离开） */
  leaveDelayMs: number;
  /** 互见广播节拍（Hz，出厂 10）：格子索引与进出差量每拍跑一次 */
  broadcastHz: number;
}


/** 三组的键清单（**启动自检用**：库里少了哪个键就点名报错，不静默补默认值） */
export const RUNTIME_PARAM_KEYS: Record<keyof RuntimeParams, string[]> = {
  drop: [
    "autoPickupRadius",
    "pickAcceptRadius",
    "fullTipInterval",
    "scatterMinDistance",
    "pickReplyTimeout",
    "bindChance",
    // #802：地面实体的存活 / 保护期 / 容量 / 公告（距离闸沿用上面的 pickAcceptRadius）
    "ttlMs",
    "protectMs",
    "maxGroundPerMap",
    "announceBoss",
    "fullScreenPickup",
  ],
  autoBattle: [
    "maxTargetDistance",
    "moveByRun",
    "walkStepLength",
    "runStepLength",
    "walkSpeed",
    "runSpeed",
    "cellSize",
    "clearance",
    "repathInterval",
    "stuckInterval",
    "stuckDistance",
    "stuckRetryLimit",
    "targetBanDuration",
    "targetSearchInterval",
    "arriveTolerance",
    "teleportSnapRadius",
    "dashSnapRadius",
  ],
  guild: ["nameMin", "nameMax", "noticeMax", "applicationMessageMax", "createLevelMin", "createCostBindGold"],
  // #2062：每类一个毫秒值（顺序与 ITEM_USE_KINDS 同源，启动自检按这张表点名缺键）
  itemUse: ["drugMs", "moneyMs", "scrollMs", "returnStoneMs", "redPacketMs", "equipmentMs", "fashionMs", "bagOpMs"],
};
