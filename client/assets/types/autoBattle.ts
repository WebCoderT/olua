import { Color, Size } from "cc";

/**
 * 自动战斗配置（快速攻击与自动挂机共用）
 * 快速攻击：释放 canAuto 技能时没有可打目标/目标超出距离，自动选最近怪物走位到范围内连续出手
 * 自动挂机：开关打开后持续自动选目标攻击，目标死亡换下一个，无限重复
 *
 * **#605 起行为数值由运营配置**：数据库是唯一书写处，
 * 管理端「运行时参数」页可改，随 `GET /game-config` 的 `runtimeParams.autoBattle` 段下发，
 * `applyAutoBattleParams` 逐键覆写。
 * （#2391：走 / 跑速度已移到「动作速度」页的 `speed_settings`，见 `configs/speed`；
 * 本表只剩寻路 / 选目标 / 步长等。）
 *
 * **#724 起可调字段无本地兜底**：初始全 0 / false = 快照没到（进游戏前契约已保证快照到达），
 * 服务端不下发的键就保持 0 —— 那是「配置缺了」的诚实表现，客户端不编一份出厂值顶着。
 *
 * **样式与几何不在下发范围**（`routeLine` / `npcObstacleSize` 的颜色 / 半径 / 间距都没有运营含义，
 * 属于表现层常量）：它们既不该进 JSON 配置，也不该让运营在后台改出「看不见的路线」。
 *
 * #2293：本文件是**玩法数据 + 服务端快照映射**，不是 UI 样式配置，故从 configs/ 迁到 types/。
 */
export const autoBattle = {
  /** 自动选目标的最大距离（像素，0 = 不限，全图取最近）；快照 runtimeParams.autoBattle 覆写 */
  maxTargetDistance: 0,
  /** 自动移动是否使用跑步速度；快照覆写 */
  moveByRun: false,
  /**
   * 左键（走）每一步的距离（像素；#1564 快照覆写）：点一下走这么多，
   * 按住则每走满一步接下一步（方向在步边界切换）。
   *
   * 步长与速度分开：步长只管「一步多远」，一步走多久由走 / 跑速度决定
   *（#2391 起速度在全局 `speed_settings`，`configs/speed.speedSettings`，不在本表）。
   */
  walkStepLength: 0,
  /** 右键（跑）每一步的距离（像素；#1564）；与走步长独立 */
  runStepLength: 0,
  /** A* 网格单元边长（像素），越小越贴合障碍、搜索越慢；快照覆写 */
  gridCellPx: 0,
  /** 通行余量（像素）：障碍矩形向外扩张这么多再烙进网格，避免自动走位贴墙卡住；快照覆写 */
  clearance: 0,
  /**
   * 地图点位（NPC **与传送点**，#1545）在寻路网格中的占位盒（#1339：与障碍碰撞盒同形状同位置；#1342 高度收到 60）
   * 碰撞盒在 `MapObjectSpawner.POINT_COLLIDER_SIZE / POINT_COLLIDER_OFFSET`（100×60、占立绘最下面 60px），
   * 这里的摊开中心 = 点位 + (0, `npcObstacleOffsetY`)，两边必须一致 —— 否则调试显示的碰撞框
   * 与 A* 占位是两个形状，「比对」比对出矛盾。键名带 npc 是历史（#1339 先给 NPC 用），别再改回只服务 NPC。
   */
  npcObstacleSize: Size.ZERO.clone().set(100, 60),
  /** NPC 占位盒中心相对点位（脚下）的纵向偏移（引擎 y 向上，正 = 脚下上方，盒占立绘最下面） */
  npcObstacleOffsetY: 30,
  /** 重新寻路间隔（毫秒）：目标会移动（游走/被击退），路径要定期重算；快照覆写 */
  repathInterval: 0,
  /** 卡住检测间隔（毫秒）与该间隔内的最小位移（像素），低于视为卡住；快照覆写 */
  stuckInterval: 0,
  stuckDistance: 0,
  /** 连续卡住多少次（每次都强制重寻路）后放弃当前目标；快照覆写 */
  stuckRetryLimit: 0,
  /** 被放弃的目标拉黑时长（毫秒），期间自动选目标跳过它；快照覆写 */
  targetBanDuration: 0,
  /** 场上没有目标时，隔多久再找一次（毫秒），避免每帧全图扫描；快照覆写 */
  targetSearchInterval: 0,
  /** 点击寻路（小地图弹窗）的到达判定半径（像素），距目标点进入半径即视为到达；快照覆写 */
  arriveTolerance: 0,
  /** 传送落点吸附：落点周围多大范围（格）内找最近可站立位置，避免直接飞进墙里/怪堆里；快照覆写 */
  teleportSnapRadius: 0,
  /** 突进类技能（十步一杀）的落点吸附半径（像素）：突进距离远，允许在更大范围找回可站立位置；快照覆写 */
  dashSnapRadius: 0,
  /** 挂机自动停止阈值（表现层常量，不随运营快照下发） */
  hangStop: {
    /** 四周无可攻击目标持续这么久（毫秒）后自动停止挂机，避免进图瞬间 / 刷怪间隙误停 */
    noTargetGraceMs: 2000,
    /** 单帧位移超过这么远（像素）视为瞬移 / 传送，自动停止挂机 */
    teleportDistancePx: 260,
  },
  /**
   * 路线指示线（自动寻路期间在大地图地面上画出的路线：起点角色 → A* 路点 → 目标）
   * 样式为白色点状线：沿路线等距铺一串白色圆点，终点一个更大的白色圆点表示目的地；
   * 几何单位是世界像素，画在地图层的独立绘制节点上（贴地、在角色与怪物之下）；
   * 小地图上的同一路线由 configs/smallMap 的 route* 控制、小地图弹窗由 configs/layout/dialogs
   * 的路线样式常量 ROUTE_STYLE 控制（#1865 内联；均为像素单位，与各自绘制层同口径）
   */
  routeLine: {
    /** 点与终点圆点的颜色（白色半透明，压在地面上不遮挡地形） */
    color: Color.WHITE.clone().set(255, 255, 255, 220),
    /** 单个点半径（世界像素） */
    dotRadius: 3,
    /** 相邻点间距（世界像素）：点状线的疏密 */
    dotGap: 22,
    /** 终点圆点半径（世界像素）：比途中的点大一圈，一眼看出目的地 */
    endDotRadius: 14,
    /** 重绘间隔（毫秒）：起点随角色移动，走位期间无需更高频率 */
    refreshInterval: 33,
  },
};

/** 可被运营覆写的字段（快照 `runtimeParams.autoBattle` 段就是这些键） */
export interface AutoBattleTuning {
  maxTargetDistance: number;
  moveByRun: boolean;
  walkStepLength: number;
  runStepLength: number;
  /** 快照字段名（服务端 cellSize）→ 客户端 gridCellPx（映射见 applyAutoBattleParams） */
  cellSize?: number;
  gridCellPx: number;
  clearance: number;
  repathInterval: number;
  stuckInterval: number;
  stuckDistance: number;
  stuckRetryLimit: number;
  targetBanDuration: number;
  targetSearchInterval: number;
  arriveTolerance: number;
  teleportSnapRadius: number;
  dashSnapRadius: number;
}

/**
 * 覆写自动战斗参数（#605；快照 `runtimeParams.autoBattle` 段到达时调一次）
 *
 * 逐键显式赋值而不是遍历：`autoBattle` 里混着 `Size` / `Color` / 嵌套对象，
 * 遍历写法要么把它们带上（覆写成 NaN 就整条路线消失），要么得靠类型断言绕过去 ——
 * 显式列出来反而是最不容易出错的一份清单，加参数时编译期就能提醒。
 *
 * 非法值（非数字 / 负数）保持当前值（#724 起当前值 = 上一次快照的值，初始 0）：
 * 一次坏配置不该把网格边长变成 NaN（A* 会直接搜不动），但也不该「看起来还在跑旧出厂值」。
 */
export function applyAutoBattleParams(params: Partial<AutoBattleTuning> | undefined): void {
  if (!params) return;
  const num = (value: unknown, fallback: number): number => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
  };
  const rate = (value: unknown, fallback: number): number => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 1 ? Math.floor(numeric) : fallback;
  };
  autoBattle.maxTargetDistance = num(params.maxTargetDistance, autoBattle.maxTargetDistance);
  if (typeof params.moveByRun === "boolean") autoBattle.moveByRun = params.moveByRun;
  // 走 / 跑步长（#1564）：必须 ≥ 1（步长 0 = 一步都走不完）；走 / 跑速度已移到全局 speed_settings（#2391）
  autoBattle.walkStepLength = rate(params.walkStepLength, autoBattle.walkStepLength);
  autoBattle.runStepLength = rate(params.runStepLength, autoBattle.runStepLength);
  // 网格边长与重试次数必须 ≥ 1（0 会让寻路 / 放弃逻辑失去意义）
  // 快照字段叫 cellSize（服务端 DTO / 库列同名），客户端内部叫 gridCellPx；
  // 漏了这层映射会让 gridStep 保持 0 → PathGrid 算出 Infinity 格数直接崩。
  autoBattle.gridCellPx = rate(params.cellSize ?? params.gridCellPx, autoBattle.gridCellPx);
  autoBattle.clearance = num(params.clearance, autoBattle.clearance);
  autoBattle.repathInterval = num(params.repathInterval, autoBattle.repathInterval);
  autoBattle.stuckInterval = num(params.stuckInterval, autoBattle.stuckInterval);
  autoBattle.stuckDistance = num(params.stuckDistance, autoBattle.stuckDistance);
  autoBattle.stuckRetryLimit = rate(params.stuckRetryLimit, autoBattle.stuckRetryLimit);
  autoBattle.targetBanDuration = num(params.targetBanDuration, autoBattle.targetBanDuration);
  autoBattle.targetSearchInterval = num(params.targetSearchInterval, autoBattle.targetSearchInterval);
  autoBattle.arriveTolerance = num(params.arriveTolerance, autoBattle.arriveTolerance);
  autoBattle.teleportSnapRadius = num(params.teleportSnapRadius, autoBattle.teleportSnapRadius);
  autoBattle.dashSnapRadius = num(params.dashSnapRadius, autoBattle.dashSnapRadius);
}
