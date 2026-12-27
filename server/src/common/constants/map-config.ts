/**
 * 地图玩法配置的取值域与出厂种子（#573）
 *
 * ## 为什么在服务端
 *
 * 地图分两半：**资源本体**（TMX / 底图 / 预览图）在客户端资源包里，**玩法配置**
 * （名称 / 类型 / 进入等级 / 进入战斗力 / 进入战魂阶）是对这份资源的整理结果 ——
 * 按三端边界，整理结果归服务端，管理端可视化地改它，客户端进游戏时拉走。
 *
 * 所以客户端 `configs/map.ts` 里**一个字都不该有**（#573 之前那些值确实在那儿，
 * 改一个进入等级要重打 3G 的包）。
 *
 * ## 这段文案为什么也只有一份
 *
 * 类型码 → 显示名以前住在客户端 `mapTypeGroups`，靠生成物镜像给管理端。搬迁后
 * 三端都要用，就收到这里：管理端读接口返回的 `typeLabel`，客户端读快照里的
 * `mapTypes`（见 `ClientConfigService`），谁都不再自己抄一份。
 */

/**
 * 地图类型（#1177 收敛成安全 / 野外两种，#1435 补回 Boss，#… 补回副本地图）
 *
 * 历史（#1177 前）有四类：安全 / 等级 / 战斗力 / 战魂（码 `"0"`..`"3"`）。
 * 收敛时**复用了码 `"1"`**（原来是等级地图），`"2"`（战斗力）给了 Boss（#1435），
 * `"3"`（战魂）给了副本地图 —— 三张旧码的存量迁移都已完成（`database.service.ts` 里
 * **不再**做 `UPDATE maps SET type = '1' WHERE type IN ('2','3')`），别把 `'2'` / `'3'`
 * 的迁移加回去，否则会把 Boss / 副本地图悄悄改成野外。
 * 进入门槛只保留「进入等级」；战斗力与战魂阶两列已删（#1177），别再加回来。
 */
export const MapType = {
  /** 安全地图：不刷怪、不允许 PK、无门槛（主城 / 新手村） */
  NORMAL: "0",
  /** 野外地图：无限制 —— 可刷怪、可开 PK（`map_rules.allow_pk`）、最多一道进入等级门槛 */
  WILD: "1",
  /**
   * Boss 地图（#1435）：玩法语义与野外一致 —— 可刷怪（Boss 摆在刷怪区里）、可开 PK、
   * 最多一道进入等级门槛。区别只在运营分类：管理端可按它筛选，客户端传送弹窗独立分组。
   * 出厂 `MAP_DEFAULTS` 不预指任何 Boss 图，哪张图是 Boss 图由运营在管理端改。
   */
  BOSS: "2",
  /**
   * 副本地图：副本专用的参考地图 —— 平时不预加载、不常驻（没人在副本里就没有房间），
   * 也不能当普通地图直接进（只能通过副本定义 / 副本入口进）。
   *
   * 副本配置只能选这个类型的图；地图上的刷怪区 / 碰撞 / 地形就是这一场的全部数据，
   * 副本里不再另配怪物。复用码 `"3"`：旧「战魂地图」`"3"` 的存量迁移早已在 #1177 完成，
   * 别再给 `"3"` 安排别的意思。
   */
  DUNGEON: "3",
} as const;

export type MapTypeValue = (typeof MapType)[keyof typeof MapType];

/** 全部类型（DTO 枚举校验 / 管理端下拉用） */
export const MAP_TYPE_VALUES: MapTypeValue[] = Object.values(MapType);

/** 类型中文名（接口与界面展示的唯一来源） */
export const MAP_TYPE_LABELS: Record<MapTypeValue, string> = {
  [MapType.NORMAL]: "安全地图",
  [MapType.WILD]: "野外地图",
  [MapType.BOSS]: "Boss地图",
  [MapType.DUNGEON]: "副本地图",
};

/** 传送弹窗的分组顺序（= 上面的声明顺序；快照原样下发，客户端不再自己排） */
export const MAP_TYPE_GROUPS: Array<{ type: MapTypeValue; label: string }> = MAP_TYPE_VALUES.map((type) => ({
  type,
  label: MAP_TYPE_LABELS[type],
}));

/**
 * 进入条件的取值上限（#1177 后只剩「进入等级」一项）
 *
 * 只是拦「明显拍错」（把进入等级写成 9999 这类）。上限跟的是**全服最高一道门槛**：
 * #2101 起登月阁 10 层的进入等级 = 各转守关首领的等级（61 / 121 / … / 601，末层 601），
 * 所以封顶给到 **700** —— 比当前最高门槛高 99，既容得下「转生 +1 档」，也拦得住多按一个 0。
 * 进图判的是累计等级（`judgeLevelOf` = max(当前, 累计)），不是 `GROWTH_SCALARS.roleMaxLevel`
 * 那个 200 的当前等级上限，所以别拿 `roleMaxLevel` 来当这个封顶。
 * 战斗力 / 战魂阶两个门槛已随 #1177 删掉，别在这里加回来。
 */
export const MAP_ENTER_LIMITS = {
  level: { min: 0, max: 700 },
} as const;

/** 地图名称的最大长度（超出就是粘错了东西，不是「名字长」） */
export const MAP_LABEL_MAX_LENGTH = 24;

/**
 * 刷怪区的取值域（#667 后台绘制）
 *
 * `name`：区域名是运营自己起的（同图内唯一），24 与地图名同一口径；
 * `count`：一个区维持多少只。上限 200 —— 一个区两百只已经会让「进图第一帧」的 world 帧
 *   大到几万字节，再往上多半是数量填错了（比如把坐标填进数量框）；
 * `minSize`：矩形最小边长（像素）。手抖点一下会得到一个 1×1 的框，那种区域能刷但不能用 ——
 *   挡在接口层，比事后在图上找一个针尖大的框容易。
 */
export const SPAWN_AREA_LIMITS = {
  name: { min: 1, max: 24 },
  count: { min: 1, max: 200 },
  /** 最少只数（#1559）：0 表示「不保底」，上限与 max 同 */
  minCount: { min: 0, max: 200 },
  /**
   * 刷新间隔（秒；#1559）：5 秒是 tick（1 秒）与「别把库读爆」的折中，
   * 86400 秒 = 24 小时。间隔按自然时间对齐（30 = 每分钟 :00/:30，3600 = 每个整点）
   */
  refreshSec: { min: 5, max: 86400 },
  /** 矩形最短边（像素）；管理端画布也按它做「太小的框不提交」 */
  minSize: 16,
} as const;

/**
 * 碰撞多边形的限制（#676 起归后台；#1190 从矩形升级为多边形）
 *
 * 顶点数卡在 3~64：3 是封闭的最少顶点，64 顶点已经能描出足够精细的轮廓，而自交校验
 * 是 O(n²)（64² ≈ 4000 对边，毫秒级），放更宽只会让画布卡。边长下限 1px：相邻顶点
 * 太近构不成有效的边（重复点 / 抖动点），射线法与自交校验都会被退化边搅乱。
 * **不做越界判定**：四面围墙本来就画在图外（x = -64），那是「把玩家关在图里」的手段。
 */
export const COLLISION_POLY_LIMITS = {
  /** 最少顶点数（封闭的最少点数） */
  minVertices: 3,
  /** 最多顶点数 */
  maxVertices: 64,
  /** 相邻顶点最小间距（像素）：防重复点 / 抖动点 */
  minEdge: 1,
  /**
   * 一次批量粘贴最多几块（#1560）
   *
   * 一张图实测几十到两百多块，500 够覆盖「最密的图 + 富余」；上限的作用是别让它变成
   * 批量导入通道 —— 500 块 × 64 顶点已经是一次 3 万点的请求体。
   */
  batchMax: 500,
} as const;

/**
 * 开一场副本的取值域（#1001 第二刀）
 *
 * 与 `MAP_ENTER_LIMITS` 同一套写法：**DTO 的 `@Min/@Max` 与仓储的护栏读同一份数字**，
 * 不各写一个。上限不是玩法，是「填错了」的护栏 —— 时限填成 240 小时、人数填成 1000，
 * 那一定是把毫秒当分钟、或者多按了一个 0。
 */
export const INSTANCE_LIMITS = {
  /** 时限：至少 1 秒（0 等于「开出来就收场」），最多 24 小时 */
  ttlMs: { min: 1_000, max: 24 * 60 * 60_000 },
  /** 人数上限：0 = 不限（单机调试用），最多 100 */
  maxPlayers: { min: 0, max: 100 },
  /** 名单长度（一个队 / 一个团都够了；再长是把整张玩家表贴进来了） */
  ownersMax: 100,
} as const;

/** 一张图的出厂配置（落库前的默认值） */
export interface MapDefault {
  id: string;
  label: string;
  type: MapTypeValue;
  level: number;
}

/**
 * 出厂种子 —— **一次搬迁的产物，不是第二份配置**
 *
 * 这 62 条是 #1150 换图（旧 11 张客户端拼图 → 真彩地图 DT2101~DT2162）时重写的默认值：
 * 名称取素材目录后缀（无后缀用 DT 编号），类型与进入等级给的是**初始值**，玩法条件由运营在
 * 管理端逐张填。之后运营在管理端改的是 `maps` 表，**不是这里**：
 * seed 只在「库里没有这张图的行」时插入（`INSERT OR IGNORE`），改过之后重启不会被盖回来。
 *
 * 等级阶梯（#1213，2026-11-23 拍板）：**每张图一个不同等级、按图号逐张升高**，不是一批图共用一个门槛。
 * 4 张安全地图（新手村 + 三座歇脚城）做锚点、固定 0 / 10 / 40 / 70；58 张野外图分三段在城与城之间
 * 递进 —— 图 1~8 → 1..9、图 10~32 → 11..39、图 34~60 → 41..69（段内均摊到整数，相邻差 1~2，
 * 严格单调递增、无同值）。例：图 10 = 11、图 12 = 14、图 20 = 24、图 32 = 39、城 33 = 40、图 34 = 41…
 * 旧 #1084 的六张猎场门槛（11/21/31/41/51）随那条任务链在 #1177 下线而作废。
 * 存量库改这张表**不生效**，用 `scripts/oneoff-set-map-levels.cjs` 补数据（干跑比对、`--apply` 才写）。
 *
 * 用数组而不是 `Record<string, …>`：键清单那种形状容易被误读成「又维护了一份地图表」，
 * 而这张表的真实语义是「新库第一次启动时按资源清单补行的默认值」。
 *
 * 资源清单本身不在这里 —— 它是 `maps` 表的行（由 `tools/import-map-resources.cjs`
 * 扫 `client/assets/resources/map` 补出来）。这里没有的图会被补成「空名 / 安全地图 / 无门槛」，
 * 运营在管理端填上即可。
 */
export const MAP_DEFAULTS: MapDefault[] = [
  { id: "0", label: "青溪村(新手村)", type: MapType.NORMAL, level: 0 },
  { id: "1", label: "青芜道", type: MapType.WILD, level: 1 },
  { id: "2", label: "落枫坡", type: MapType.WILD, level: 2 },
  { id: "3", label: "白河渡", type: MapType.WILD, level: 3 },
  { id: "4", label: "断云峡", type: MapType.WILD, level: 4 },
  { id: "5", label: "荒祠野径", type: MapType.WILD, level: 6 },
  { id: "6", label: "苦竹林", type: MapType.WILD, level: 7 },
  { id: "7", label: "赤石滩", type: MapType.WILD, level: 8 },
  { id: "8", label: "官道驿亭", type: MapType.WILD, level: 9 },
  { id: "9", label: "洛阳(主城)", type: MapType.NORMAL, level: 10 },
  { id: "10", label: "石佛崖", type: MapType.WILD, level: 11 },
  { id: "11", label: "十里亭", type: MapType.WILD, level: 12 },
  { id: "12", label: "悬空栈", type: MapType.WILD, level: 14 },
  { id: "13", label: "千嶂道", type: MapType.WILD, level: 15 },
  { id: "14", label: "望岳台", type: MapType.WILD, level: 16 },
  { id: "15", label: "百草崖", type: MapType.WILD, level: 17 },
  { id: "16", label: "古渡口", type: MapType.WILD, level: 19 },
  { id: "17", label: "洛水滩", type: MapType.WILD, level: 20 },
  { id: "18", label: "流沙道", type: MapType.WILD, level: 21 },
  { id: "19", label: "孤烟城墟", type: MapType.WILD, level: 22 },
  { id: "20", label: "鸣沙谷", type: MapType.WILD, level: 24 },
  { id: "21", label: "栈云道", type: MapType.WILD, level: 25 },
  { id: "22", label: "蜀岗竹海", type: MapType.WILD, level: 26 },
  { id: "23", label: "石笋坪", type: MapType.WILD, level: 28 },
  { id: "24", label: "剑门陉", type: MapType.WILD, level: 29 },
  { id: "25", label: "雁回关", type: MapType.WILD, level: 30 },
  { id: "26", label: "白桦泽", type: MapType.WILD, level: 31 },
  { id: "27", label: "冰河渡", type: MapType.WILD, level: 33 },
  { id: "28", label: "黑水营", type: MapType.WILD, level: 34 },
  { id: "29", label: "雪鹿原", type: MapType.WILD, level: 35 },
  { id: "30", label: "松风谷", type: MapType.WILD, level: 36 },
  { id: "31", label: "苍狼原", type: MapType.WILD, level: 38 },
  { id: "32", label: "北疆驿", type: MapType.WILD, level: 39 },
  { id: "33", label: "苏州(主城)", type: MapType.NORMAL, level: 40 },
  { id: "34", label: "烟波渚", type: MapType.WILD, level: 41 },
  { id: "35", label: "镜湖湾", type: MapType.WILD, level: 42 },
  { id: "36", label: "月桥柳岸", type: MapType.WILD, level: 43 },
  { id: "37", label: "观潮岸", type: MapType.WILD, level: 44 },
  { id: "38", label: "山塘街市", type: MapType.WILD, level: 45 },
  { id: "39", label: "梅岭雾径", type: MapType.WILD, level: 46 },
  { id: "40", label: "杏花村坞", type: MapType.WILD, level: 47 },
  { id: "41", label: "九曲溪", type: MapType.WILD, level: 49 },
  { id: "42", label: "青霞岭", type: MapType.WILD, level: 50 },
  { id: "43", label: "石梁瀑", type: MapType.WILD, level: 51 },
  { id: "44", label: "海上花屿", type: MapType.WILD, level: 52 },
  { id: "45", label: "沙洲盐场", type: MapType.WILD, level: 53 },
  { id: "46", label: "大理(主城)", type: MapType.WILD, level: 54 },
  { id: "47", label: "月潭畔", type: MapType.WILD, level: 55 },
  { id: "48", label: "云梯田", type: MapType.WILD, level: 56 },
  { id: "49", label: "石林阵", type: MapType.WILD, level: 57 },
  { id: "50", label: "竹溪渡", type: MapType.WILD, level: 58 },
  { id: "51", label: "花洲水榭", type: MapType.WILD, level: 59 },
  { id: "52", label: "雾瘴林", type: MapType.WILD, level: 60 },
  { id: "53", label: "茶马坡", type: MapType.WILD, level: 61 },
  { id: "54", label: "铁索桥", type: MapType.WILD, level: 63 },
  { id: "55", label: "雪线垭口", type: MapType.WILD, level: 64 },
  { id: "56", label: "古城遗垣", type: MapType.WILD, level: 65 },
  { id: "57", label: "蛮烟地", type: MapType.WILD, level: 66 },
  { id: "58", label: "藤桥寨", type: MapType.WILD, level: 67 },
  { id: "59", label: "椰林岸", type: MapType.WILD, level: 68 },
  { id: "60", label: "珊瑚滩", type: MapType.WILD, level: 69 },
  { id: "61", label: "摘星台(中立区)", type: MapType.NORMAL, level: 70 },
];

