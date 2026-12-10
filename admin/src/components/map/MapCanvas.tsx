import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { monsterInfo, mapPreview, mapPreviewDir } from "../../api";
import type { MapDetail, MapNpc, MapRevivePoint, MapSpawnArea, MapTeleport } from "../../api";
import { gameResUrl } from "../GameImage";
import { overflowText } from "./bounds";
import { cellsInPolygon, cellsToRects, rectBetween, rectsInView, type CellRect, type CellSet } from "./collisionGrid";

/**
 * 地图可视化（预览图 + SVG 叠加层 + **在图上改点位**）
 *
 * ## 为什么在图上画，而不是再看一张表
 *
 * 这一页的判断几乎都是空间判断：「刷怪区是不是摆到了墙外」「NPC 是不是站在出生点旁边」
 * 「11 张图的区域有没有互相压住」。对着 `(3968, -704) 5888×896` 这种数字在脑子里构图，
 * 看十行就会放弃 —— 而放弃的表现通常是「看起来挺对」，不是报错。
 *
 * ## 两套坐标（页面里最容易看错的地方）
 *
 * - **画布 / 用户看到的是 Tiled 口径**：左上角原点、y 向下，`viewBox` 就是 TMX 像素。
 * - **库里存的是世界坐标**：原点同样是左上角，但 y 轴向上（`cy` 为负）。
 *
 * 换算只有两条式子，且只在「进」和「出」两个口子发生：
 * 进（读库 → 画）：`x = cx`、`y = -cy`（`tiledPointOf`）；矩形再按中心反算（`tiledBoxOf`）。
 * 出（画 → 提交）：`cx = x`、`cy = -y`（`worldPointOf`）；矩形同理（`worldBoxOf`）。
 *
 * ## 五种模式（#672 从「绘制开关」扩成模式，#676 加了碰撞，#1190 碰撞改点绘多边形）
 *
 * | 模式 | 按下空白 | 按下已有对象 |
 * |---|---|---|
 * | `view` | 什么都不做 | 打开编辑弹窗 |
 * | `spawn` | 拖出矩形 → 新建刷怪区 | 拖区体 = 挪位置 · 拖四角手柄 = 改尺寸 · 点击 = 打开表单（#1219） |
 * | `npc` | 松手处 = 新 NPC 点位的坐标 | **拖动**，松手即保存；没拖动就算点击 → 打开编辑 |
 * | `teleport` | 点一下 = 在该处放一处传送点（坐标还能在表单里改） | **拖动**，松手即保存；没拖动就算点击 → 打开编辑（#1535） |
 * | `revive` | 松手处 = 复活点 | 拖动复活点同理 |
 * | `collision` | 拖框 = 涂一片格子（右键拖 = 擦）· 单击 = 涂一格 | ——（格子不是节点，底图统一收） |
 * | `lasso` | 拖一圈 = 圈内全部涂（右键拖 = 圈内擦）· 单击 = 加顶点 | ——（同上） |
 *
 * 编辑模式的共同底座：`Esc` 取消、`touchAction: none`（拖拽时别让页面跟着滚）。
 *
 * ## 碰撞为什么是「刷格子」（#1570，取代 #1190 的点绘多边形）
 *
 * 客户端 A\* 的 `PathGrid` 内部本来就是格栅，`map_collisions.points` 的多边形只是构造时烙格的
 * 输入源 —— 让人在图上一顶点一顶点地点，等于**手工把格子翻译成多边形、机器再翻译回格子**。
 * 372 张地图等着配，这条路撑不住（#1190 的「点第一个点封闭」口径就此作废）。
 *
 * 现在画布只认格子：拖框涂黑 / 右键擦除，渲染是一张合并 path（几千个格子也是单个 DOM 节点）。
 * 合并成矩形、转成世界坐标多边形都在 `collisionGrid.ts` 的纯函数里做，保存时由上层一次提交
 * （`POST .../collisions/batch` + `replace`）。
 *
 * **格子允许在图外**：现网四面围墙画在 `x ≈ -64`（把玩家关在图里），所以格子索引可以是负数，
 * 渲染时按视口裁掉画不出来的部分，数据一个不丢。
 *
 * ## 圈选填充（#2065）：为什么在「刷格子」之外还要一条手绘的路
 *
 * 拖框对着一栋多层屋顶的宫殿、一片不规则的水面、一圈弯墙就只能靠几十个小矩形去拼，
 * 一边拼一边漏格 —— 图上真正需要整片涂的东西本来就不是矩形。所以另给一个模式：
 * **沿外沿走一圈，圈内格子一次涂满**。
 *
 * - 拖 = 手绘闭合圈（松手即闭合填充）：顺着屋檐 / 岸线走，不要求任何直线
 * - 单击 = 加顶点（凹多边形、直角台阶更好点）：点回起点 / 双击 / 回车闭合
 * - 右键拖（或按住 Alt） = 圈内擦除，与 `collision` 模式的右键同义
 *
 * 两种手势共用一套状态：**按下时若已经有「点了一半的多边形」，这一下算加点**；
 * 否则先当手绘起笔，松手时没动过 = 它就是第一个顶点（于是单击自然变成点绘）。
 * 判定口径是「格心在圈内」，与 `polygonsToCells` 完全一致 —— 圈完落库的还是格子。
 *
 * ## 别把点击处理挂在 `<svg>` 上，挂在垫底的那块透明矩形上
 *
 * 早期版本让 `svg` 的 `onPointerDown` 处理「画框」，结果点到已有对象时会**双触发**
 * （子元素的 handler 先跑，父元素的 state 还没更新看不到抑制标记）。现在把「空白处按下」
 * 交给 viewBox 大小的透明 `<rect>`（画在最底层），子元素天然优先 —— 不需要任何 flag。
 *
 * ## 缩放与平移（#1201，全做在本组件内部，页面零感知）

 * `view` 状态是 **viewBox 的子矩形**（Tiled 口径 `{x,y,w,h}`），倍率 = `detail.width / view.w`。
 * 所有元素照旧画在 map 坐标系里，所以**天然跟随缩放**——「元素同时放大缩小」不需要任何额外
 * 代码；描边有 `non-scaling-stroke` 兜着（屏幕恒定线宽），点标记 / 标签按 map 单位取值，
 * 放大时跟着变大，正是需求要的效果。
 *
 * - **滚轮**：光标为锚点（指哪放哪）。必须用原生 `wheel` 监听（`passive: false` 才能
 *   `preventDefault`）——React 合成的 `onWheel` 是 passive 的，拦不住页面滚动。
 * - **右上角 ＋/－/重置**：以当前视野中心为锚点；1×（全图）时禁止再缩。
 * - **拖动平移**：仅查看模式且放大后启用——编辑模式的「按下空白」已经被各种绘制语义占用，
 *   不能再抢；编辑时想挪视野用滚轮 / 按钮。
 * - `pointOf` 按当前 view 折算，任何倍率下拖拽 / 点绘 / 放点都精确；平移贴边夹持。
 * - **底图（预览图）用同一套几何跟随**（#1203）：img 加 `scale(zoom) translate(-view%)`
 *   变换，与 viewBox 子矩形严格一致——否则叠加层缩放了、底图还是全图，两层对不上。
 *
 * ## 坐标系之外的两个约定
 *
 * - 线宽用 `vectorEffect="non-scaling-stroke"`：viewBox 是 TMX 像素（8192），容器只有几百像素，
 *   按 viewBox 缩放的 2px 描边会变成 0.03px 看不见。
 * - 点标记的半径 / 字号必须按 `detail.width` 算（不能写死）：写死 40 在 8192 的图上是 1 像素。
 *
 * ## 越界为什么必须换颜色（#586）
 *
 * 容器是 `overflow-hidden` 的：越出 viewBox 的那部分矩形**会被裁掉**。所以「区域摆到了图外」
 * 在画面上表现为「这块区域不存在」—— 跟「这张图本来没有这个区域」一模一样。
 * 判据（`inBounds`）由服务端按地图尺寸算，这里只负责把它变成肉眼可见的东西：描边转警示色 + 虚线。
 */
export interface MapLayerVisibility {
  /** 刷怪区（服务端世界坐标，实线） */
  spawn: boolean;
  /** NPC 点位 */
  npc: boolean;
  /** 复活点 */
  revive: boolean;
  /** 传送点（#1472：本图的放置，服务端 map_teleports） */
  teleport: boolean;
  /** 碰撞盒（数量大，默认关） */
  collision: boolean;
}

/** 画布模式：看 / 画刷怪区 / 放 NPC / 设复活点 / 点放传送点 / 画碰撞盒 / 圈选填充碰撞 */
export type CanvasMode = "view" | "spawn" | "npc" | "revive" | "teleport" | "collision" | "lasso";

/** 画布上拖出来的矩形（**Tiled 口径**：左上角原点、y 向下；可直接对应 `viewBox`） */
export interface DrawBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 画布上的一个点（**Tiled 口径**） */
export interface DrawPoint {
  x: number;
  y: number;
}

const COLOR = {
  spawn: "var(--color-gold)", // 金：刷怪区
  /** 越界区域：换成警示色，否则「被裁掉的那块」看起来跟「本来就没有」一模一样 */
  spawnOutside: "var(--color-ember)", // 火：越界
  /** 正在编辑的那一块 */
  spawnActive: "var(--color-gold-hi)", // 金高光：正在编辑
  npc: "var(--color-jade)", // 玉：NPC
  npcActive: "var(--color-jade-hi)", // 玉高光：选中 NPC
  revive: "var(--color-warn)", // 注意色：复活点
  reviveActive: "var(--color-warn-hi)", // 注意高光：选中复活点
  teleport: "var(--color-gold-hi)", // 金亮：传送点（与刷怪区的暗金区分）
  teleportActive: "var(--color-ember-hi)", // 火高光：选中传送点
  /** 进门站位（#1587）：空心小圈 + 虚线连到门，与门同色系（表示「是这扇门的一部分」） */
  land: "var(--color-gold)",
  outside: "var(--color-ember)", // 火：越界点位
  /**
   * 碰撞格子：**深砖红 `ember`**（#1574）
   *
   * 原来是 `ember-hi`（亮橙）：叠在彩色地图预览上被底图吃掉，半透明填充看不出哪几格是
   * 障碍 —— 尤其查看模式的 0.2。深一档的砖红压得住底图的暖色（这张图悬崖外本来就是红的）。
   */
  collision: "var(--color-ember)",
};

/** 点对象的命中半径（按图宽的比例算：8192 的图上约 46，缩到 700px 宽约 4px） */
const DOT_RADIUS_RATIO = 1 / 175;
/** 标签字号（8192 的图约 136 单位，千级像素宽的画布上约 10px —— 再小就看不清，再大会互相压住） */
const LABEL_RATIO = 1 / 60;
/** 拖出来的框小于这个像素（TMX 单位）就当没画 —— 与 `SPAWN_AREA_LIMITS.minSize` 同一口径 */
export const MIN_DRAW_PX = 16;
/**
 * 碰撞网格线最多画多少列
 *
 * 全图 300 多列时线会糊成一片灰，反而看不清涂了什么 —— 超过就不画线，只留涂色格子。
 */
const GRID_MAX_COLS = 120;

/** 缩放倍率上限（1× = 全图；16× 下一个点位标签能占小半块画布，够用了） */
const ZOOM_MAX = 16;
/** 单次滚轮 / 按钮缩放的步进（1.25 倍：一格一档，走 6 档到 4×，不至于一滚就糊脸） */
const ZOOM_STEP = 1.25;
/**
 * 空格子集合（`collisionCells` 还没加载时用）
 *
 * 必须是一个常量引用：写成 `?? new Set()` 每次渲染都换身份，`useMemo` 认不出「没变」，
 * 拖视图时就会一直重跑合并。
 */
const EMPTY_CELLS: CellSet = new Set();
/** 缩放 / 平移控件的小按钮样式（token 组合，与画布上的提示横幅同一套底） */
const ZOOM_BUTTON_CLASS =
  "flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-0/85 text-sm leading-none text-ink-2 transition-colors hover:border-gold-dim hover:text-ink-1 disabled:cursor-not-allowed disabled:opacity-40";

export function MapCanvas({
  detail,
  visible,
  onPickArea,
  onPickNpc,
  onPickRevive,
  onDrawBox,
  onPaintCollision,
  onPaintCells,
  collisionCells,
  onMoveArea,
  onResizeArea,
  onPlaceNpc,
  onMoveNpc,
  onPlaceRevive,
  onPlaceTeleport,
  onPickTeleport,
  onMoveTeleport,
  onMoveTeleportLand,
  mode = "view",
  selectedAreaId,
  selectedNpcId,
  selectedTeleportId,
  maxWidth = "100%",
}: {
  detail: MapDetail;
  visible: MapLayerVisibility;
  /** 点击刷怪区：打开编辑弹窗 */
  onPickArea: (area: MapSpawnArea) => void;
  /** 点击 NPC 点：打开编辑弹窗 */
  onPickNpc: (point: MapNpc) => void;
  /** 点击复活点：由上层决定（当前是「切到复活点模式」的提示，见页面） */
  onPickRevive?: (point: MapRevivePoint) => void;
  /** 画完一个矩形（Tiled 口径）；由上层换算成世界坐标并打开表单 */
  onDrawBox?: (box: DrawBox) => void;
  /**
   * `collision` 模式刷了一批格子（格矩形，含端点；`erase` = 右键擦除）
   *
   * 画布不持有格子集合 —— 它只把「刚刷的这一片」交给上层，由上层合并进自己的 `CellSet`。
   * 这样保存 / 撤销 / 一键外墙都在同一处，画布保持纯渲染。
   */
  onPaintCollision?: (rect: CellRect, erase: boolean) => void;
  /**
   * `lasso` 模式圈完一片（#2065）：圈内**所有**格子 + 是否擦除
   *
   * 与 `onPaintCollision` 同一条通路（上层合并进 `collisionCells` 再暂存），区别只是
   * 这里给的是「一片不规则的格子」，不是两点之间的矩形。
   */
  onPaintCells?: (cells: CellSet, erase: boolean) => void;
  /** 当前要画的碰撞格子集合（世界网格，允许负索引）。不传 = 这张图没有碰撞 */
  collisionCells?: CellSet;
  /** `spawn` 模式拖动已有区域并松手（确实移动了）：上层回传原字段只改 cx/cy */
  onMoveArea?: (area: MapSpawnArea, to: DrawPoint) => void;
  /** `spawn` 模式拖完四角手柄：上层按新 box（Tiled 口径）换算 cx/cy/w/h 提交 */
  onResizeArea?: (area: MapSpawnArea, box: DrawBox) => void;
  /** `npc` 模式点空白：把落点（Tiled 口径）交给上层打开「放哪个 NPC」的表单 */
  onPlaceNpc?: (point: DrawPoint) => void;
  /** `npc` 模式拖动已有 NPC 点并松手（已经判断过「确实移动了」） */
  onMoveNpc?: (point: MapNpc, to: DrawPoint) => void;
  /** `revive` 模式点空白：直接设 / 挪复活点 */
  onPlaceRevive?: (point: DrawPoint) => void;
  /** `teleport` 模式点空白：入口交给上层打开「摆哪套传送点、通向哪里」的表单 */
  onPlaceTeleport?: (point: DrawPoint) => void;
  /** 点击已有传送点：打开编辑表单 */
  onPickTeleport?: (row: MapTeleport) => void;
  /** `teleport` 模式拖动已有传送点并松手（已经判断过「确实移动了」）：上层按新坐标提交（#1535，与 NPC 同口径） */
  onMoveTeleport?: (row: MapTeleport, to: DrawPoint) => void;
  /**
   * `teleport` 模式拖动门旁的「进门站位」并松手（#1587）
   *
   * 这个点是**别的图传到这扇门时玩家站的位置**，也是对面那张图「出这张图」的落点。
   * 单独一条回调而不是复用 `onMoveTeleport`：门与站位是两件事，上层提交的字段也不同
   * （门走 x/y，站位走 landX/landY）。
   */
  onMoveTeleportLand?: (row: MapTeleport, to: DrawPoint) => void;
  /** 当前模式（默认只看） */
  mode?: CanvasMode;
  /** 正在编辑的区域：描边加粗 + 换色（从列表/图上点进来时能一眼找到） */
  selectedAreaId?: number;
  /** 正在编辑的 NPC 点：圈加粗 + 换色 */
  selectedNpcId?: number;
  /** 正在编辑的传送点：圈加粗 + 换色 */
  selectedTeleportId?: number;
  /** 宽度上限：详情页默认占满卡片可用宽度（#1464），放大弹窗按视口高度限（72vh） */
  maxWidth?: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  /** 拖拽中的框草稿（两个角，未必有序） */
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /**
   * 拖拽中的点位（NPC / 传送点 / 复活点）：位置是 Tiled 口径，`moved` 用来区分「点击」与「拖动」。
   * `subject` 为 null = 在空白处按下放一个新点（复活点 / NPC）；点位拖动一律带 subject。
   */
  const [drag, setDrag] = useState<{
    subject:
      | { kind: "npc"; npc: MapNpc }
      | { kind: "teleport"; teleport: MapTeleport }
      | { kind: "land"; teleport: MapTeleport }
      | null;
    from: DrawPoint;
    at: DrawPoint;
    moved: boolean;
  } | null>(null);
  /**
   * 刷格子进行中（collision 模式）：两个角（Tiled 口径）+ 是否擦除
   *
   * 与 `draft`（刷怪区拖框）分开存：那个是「松手开表单」的语义，这个是「松手直接涂」，
   * 而且要多带一个 `erase`（右键 / Alt 按下时为 true）。
   */
  const [gridDraft, setGridDraft] = useState<{ from: DrawPoint; at: DrawPoint; erase: boolean } | null>(null);
  /**
   * 圈选填充（`lasso` 模式，#2065）——两种手势共用一套状态
   *
   * - `lassoStroke`：正在拖的那一笔（手绘圈）。`moved` 用手势阈值区分「拖」与「单击」：
   *   没动过的按下降落点就只是一次「加顶点」。
   * - `lassoOpen`：点了一半、还没闭合的多边形（单击逐点加出来的）。
   * - `lassoAt`：光标位置，只用来画「上一个顶点 → 光标」的橡皮筋，不参与判定。
   *
   * 三者都只在 `lasso` 模式里有意义；换模式 / Esc 一律清空（与其它草稿同一个待遇）。
   */
  const [lassoStroke, setLassoStroke] = useState<{
    points: DrawPoint[];
    erase: boolean;
    moved: boolean;
    /** 按下时的屏幕坐标：判「拖 / 点」用屏幕距离，缩放倍率变了手感也不变 */
    fromClient: { x: number; y: number };
  } | null>(null);
  const [lassoOpen, setLassoOpen] = useState<{ points: DrawPoint[]; erase: boolean } | null>(null);
  const [lassoAt, setLassoAt] = useState<DrawPoint | null>(null);
  /**
   * 拖动中的已有刷怪区（spawn 模式）：整块平移，松手提交新中心；`moved` 区分点击与拖动
   * （点击 = 打开编辑表单，与 NPC 点位同口径）。
   */
  const [areaDrag, setAreaDrag] = useState<{ area: MapSpawnArea; from: DrawPoint; at: DrawPoint; moved: boolean } | null>(null);
  /**
   * 拖动中的尺寸手柄（spawn 模式）：对角固定（`anchor`），拖的那个角跟手；
   * 松手把 anchor..at 归一成 box 交给上层（< 最小尺寸当没改，与新建拖框同口径）。
   */
  const [resizeDrag, setResizeDrag] = useState<{ area: MapSpawnArea; anchor: DrawPoint; at: DrawPoint; moved: boolean } | null>(null);
  /**
   * 当前视野：viewBox 的子矩形（Tiled 口径）。1× 时恒等于整张图；
   * 倍率 = `detail.width / view.w`。缩放 / 平移都只动这四个数。
   */
  const [view, setView] = useState({ x: 0, y: 0, w: detail.width, h: detail.height });
  /** 拖动平移进行中：记录按下时的屏幕位置与视野原点，move 里按位移折算 */
  const [pan, setPan] = useState<{ from: { x: number; y: number }; origin: { x: number; y: number } } | null>(null);
  /** 当前倍率（>1 = 已放大） */
  const zoom = detail.width / view.w;

  // 切换地图（或图尺寸变了）复位视野：上一张图的残留偏移对这张图没有意义
  useEffect(() => {
    setView({ x: 0, y: 0, w: detail.width, h: detail.height });
    setPan(null);
  }, [detail.id, detail.width, detail.height]);

  // 所有地图的预览图都是 TMX 的等比缩小（实测 2048 vs 8192），容器按 TMX 宽高比留位，
  // 图片 object-contain 正好铺满 —— 不写死 8192，也不假设正方形。
  const ratio = detail.height > 0 ? detail.width / detail.height : 1;
  const dotRadius = Math.max(8, detail.width * DOT_RADIUS_RATIO);
  const labelSize = Math.max(20, detail.width * LABEL_RATIO);
  /** 格子规格（collision 模式刷格用；与 maps 表的 tile 尺寸同源） */
  const gridSpec = useMemo(
    () => ({
      cols: detail.cols,
      rows: detail.rows,
      // 兜底 1：tile 尺寸为 0 时后面全是除零（Infinity 索引 → 满图乱涂），宁可一格当整图
      tileW: Math.max(1, detail.tileWidth),
      tileH: Math.max(1, detail.tileHeight),
    }),
    [detail.cols, detail.rows, detail.tileWidth, detail.tileHeight],
  );
  const editing = mode !== "view";

  /** 手绘采样步长（map 单位）：比这更近的点不记 —— 一帧几十个点会把路径撑成几万段 */
  const lassoStep = Math.max(4, dotRadius * 0.3);
  /** 点回起点算闭合的命中半径：与点位命中同一量级，放大后也跟着放大 */
  const lassoClose = dotRadius * 0.9;
  /** 「这一下是拖还是点」的屏幕阈值（px）：手抖几像素不该把单击变成一条两点的手绘线 */
  const LASSO_DRAG_PX = 4;

  /**
   * 提交一圈（#2065）：圈内格子交给上层
   *
   * 少于 3 个顶点 = 手抖 / 没画成圈，直接丢弃（与「太小的框当没画」同一个口径）。
   * 圈内一格都没有（比如在大片空白处画了个 2px 的圈）也直接丢：提交一个空集合只会
   * 让上层白白 stage 一次、把「保存改动」点亮，却什么都改不了。
   */
  const commitLasso = (points: DrawPoint[], erase: boolean) => {
    if (points.length < 3) return;
    const cells = cellsInPolygon(points, gridSpec);
    if (cells.size === 0) return;
    onPaintCells?.(cells, erase);
  };

  /** 清掉圈选的三种草稿（Esc / 换模式 / 松手提交后都走这里） */
  const resetLasso = () => {
    setLassoStroke(null);
    setLassoOpen(null);
    setLassoAt(null);
  };

  /**
   * 碰撞格子 → 矩形（合并一次，缩放平移不重算）
   *
   * 逐格画一条子路径在视觉上没错，但 138×138 的图刷满就是 1.9 万个格子：
   * 每格一条 `M…Z`，path 长度上万、SVG 填充要处理上万个轮廓。而「同一行的连续格子」
   * 与「上下同宽的相邻行」合并后是完全一样的像素块（#1645：实测七千多格落成两三百块）。
   * 合并只依赖格子集合，所以单独 memo —— 拖视图时只走后面的裁剪与拼串。
   */
  const collisionRects = useMemo(() => cellsToRects(collisionCells ?? EMPTY_CELLS), [collisionCells]);

  /**
   * 碰撞矩形 → 一条合并 path
   *
   * 旧实现逐格拼子路径，末尾还有 `if (parts.length > 6000) break` 的兜底 —— 大图刷满
   * 6000 格以后的部分**静默不画**（#1645：桃源山脉整图掉了一千多格，新刷的格子排在集合
   * 尾部，反而最先被砍，表现成「刷了没反应」）。合并成矩形后数量由「连通块」决定
   * （上限是地图面积、实测两个数量级下降），这个兜底既没必要也不再允许 ——
   * 宁可慢也不能假装没有。
   */
  const collisionPath = useMemo(() => {
    if (collisionRects.length === 0) return "";
    const { tileW, tileH } = gridSpec;
    const parts: string[] = [];
    for (const rect of rectsInView(collisionRects, view, gridSpec)) {
      const x = rect.c0 * tileW;
      const y = rect.r0 * tileH;
      const w = (rect.c1 - rect.c0 + 1) * tileW;
      const h = (rect.r1 - rect.r0 + 1) * tileH;
      parts.push(`M${x} ${y}h${w}v${h}h${-w}Z`);
    }
    return parts.join("");
  }, [collisionRects, gridSpec, view]);

  /**
   * 网格线（仅碰撞 / 圈选模式）
   *
   * 视野里格子密度过高时（全图 300 多列）线会糊成一片灰，反而看不清刷了什么 ——
   * 超过 `GRID_MAX_COLS` 列就不画线，只留涂色格子。
   */
  const gridLines = useMemo(() => {
    if (mode !== "collision" && mode !== "lasso") return "";
    const { tileW, tileH } = gridSpec;
    const cols = view.w / tileW;
    const rows = view.h / tileH;
    if (cols > GRID_MAX_COLS || rows > GRID_MAX_COLS) return "";
    const parts: string[] = [];
    const c0 = Math.floor(view.x / tileW);
    const c1 = Math.ceil((view.x + view.w) / tileW);
    const r0 = Math.floor(view.y / tileH);
    const r1 = Math.ceil((view.y + view.h) / tileH);
    for (let c = c0; c <= c1; c += 1) {
      const x = c * tileW;
      parts.push(`M${x} ${view.y}V${view.y + view.h}`);
    }
    for (let r = r0; r <= r1; r += 1) {
      const y = r * tileH;
      parts.push(`M${view.x} ${y}H${view.x + view.w}`);
    }
    return parts.join("");
  }, [mode, gridSpec, view]);

  /**
   * 屏幕坐标 → viewBox 坐标
   *
   * 基准取 **svg 自己的 rect**（不是事件目标的）：点在 `<g>` / `<circle>` 上时，
   * `getBoundingClientRect()` 返回的是那个小圆的包围盒 —— 曾因此把拖动坐标算到图外。
   * 缩放后（#1201）svg 的 viewBox 是 `view` 子矩形，屏幕像素要按 `view` 折算并加上偏移。
   */
  const pointOf = useCallback(
    (event: { clientX: number; clientY: number }): DrawPoint => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
      const x = ((event.clientX - rect.left) / rect.width) * view.w + view.x;
      const y = ((event.clientY - rect.top) / rect.height) * view.h + view.y;
      return {
        x: Math.min(Math.max(x, 0), detail.width),
        y: Math.min(Math.max(y, 0), detail.height),
      };
    },
    [view, detail.width, detail.height],
  );

  /**
   * 以 `point`（map 坐标）为锚点缩放一步
   *
   * 锚点不动是唯一要紧的事：光标指着的图上位置，缩放前后都得留在屏幕同一处——
   * 推导：`view.x' = p.x − (p.x − view.x) × (w'/w)`（相似三角形）。夹在地图边界内（贴边）。
   */
  const zoomAt = useCallback(
    (point: DrawPoint, factor: number) => {
      setView((current) => {
        const w = Math.min(detail.width, Math.max(detail.width / ZOOM_MAX, current.w * factor));
        const h = w * (detail.height / detail.width);
        const x = Math.min(Math.max(point.x - (point.x - current.x) * (w / current.w), 0), detail.width - w);
        const y = Math.min(Math.max(point.y - (point.y - current.y) * (h / current.h), 0), detail.height - h);
        return { x, y, w, h };
      });
    },
    [detail.width, detail.height],
  );

  /**
   * 滚轮缩放：原生监听 + `passive: false`（React 合成 onWheel 是 passive 的，preventDefault 无效，
   * 页面会跟着滚）。依赖 view 重挂监听——回调很轻，不值得为省一次挂载引入 ref 镜像。
   */
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const point = {
        x: ((event.clientX - rect.left) / rect.width) * view.w + view.x,
        y: ((event.clientY - rect.top) / rect.height) * view.h + view.y,
      };
      zoomAt(point, event.deltaY < 0 ? 1 / ZOOM_STEP : ZOOM_STEP);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [view, zoomAt]);

  /** 以当前视野中心为锚点缩放（＋/－按钮） */
  const zoomByButton = (factor: number) => zoomAt({ x: view.x + view.w / 2, y: view.y + view.h / 2 }, factor);

  // Esc 取消：拖到一半发现画错了，不用松手再删一个区域 / 不用再把它拖回去
  // Enter 闭合：逐点画的多边形不用非得点回起点（凹多边形点回起点很难点准）
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDraft(null);
        setDrag(null);
        setGridDraft(null);
        setAreaDrag(null);
        setResizeDrag(null);
        setPan(null);
        setLassoStroke(null);
        setLassoOpen(null);
        setLassoAt(null);
        return;
      }
      if (event.key === "Enter" && mode === "lasso" && lassoOpen && lassoOpen.points.length >= 3) {
        // 回车闭合：先算格子再清草稿（顺序反了就等于什么都没画）
        event.preventDefault();
        commitLasso(lassoOpen.points, lassoOpen.erase);
        resetLasso();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // commitLasso / resetLasso 每次渲染都是新的，但它们只读当次渲染的 lassoOpen 与 gridSpec；
    // lassoOpen 在依赖里，所以「回车那一下」拿到的一定是最新的那一圈
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, lassoOpen]);

  // 退出编辑模式时清掉草稿，否则下次进来还挂着上一次的半个框 / 半个点 / 半个多边形
  useEffect(() => {
    if (!editing) {
      setDraft(null);
      setDrag(null);
      setGridDraft(null);
      setAreaDrag(null);
      setResizeDrag(null);
      setPan(null);
      setLassoStroke(null);
      setLassoOpen(null);
      setLassoAt(null);
    }
  }, [editing]);

  // 换模式也清：collision ↔ lasso 之间 editing 一直是 true，上面那个 effect 管不到 ——
  // 不清的话「点了三个顶点就切去刷格子」会把那圈虚线留在屏幕上，回车还会把它提交掉
  useEffect(() => {
    setLassoStroke(null);
    setLassoOpen(null);
    setLassoAt(null);
  }, [mode]);

  const draftBox = draft ? normalizeBox(draft) : null;
  /** 正在拖的格子片（collision 模式）：像素框，松手即提交（不写字，见渲染处 #1579） */
  const gridPreview = gridDraft
    ? (() => {
        const rect = rectBetween(gridDraft.from, gridDraft.at, gridSpec);
        return {
          x: rect.c0 * gridSpec.tileW,
          y: rect.r0 * gridSpec.tileH,
          w: (rect.c1 - rect.c0 + 1) * gridSpec.tileW,
          h: (rect.r1 - rect.r0 + 1) * gridSpec.tileH,
          erase: gridDraft.erase,
        };
      })()
    : null;
  /**
   * 圈选预览（lasso 模式）：手绘中的那一笔 / 点了一半的多边形
   *
   * 手绘时把路径**提前闭合**画出来：用户要看见的正是「松手就会被涂成碰撞的那片」。
   * 点绘时保留开口 + 一条到光标的橡皮筋（还没闭合的东西不该假装已经闭合），
   * 只在起点画一个虚线圈 —— 那是「点这里就闭合」的落点提示。
   */
  const lassoPreview = (() => {
    // 点绘时按下的那一笔（还没动）不算数：否则每加一个顶点，整圈会瞬间塌成一个点再弹回来
    const active = lassoStroke?.moved ? lassoStroke : (lassoOpen ?? lassoStroke);
    if (!active || active.points.length === 0) return null;
    const points = active.points;
    const closing = !!lassoStroke && lassoStroke.moved;
    let d = `M${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i += 1) d += `L${points[i].x} ${points[i].y}`;
    if (closing) d += "Z";
    const last = points[points.length - 1];
    return {
      d,
      /** 开口多边形 → 光标那一段（手绘中不需要：路径本身就跟手） */
      rubber: !closing && lassoAt ? `M${last.x} ${last.y}L${lassoAt.x} ${lassoAt.y}` : "",
      erase: active.erase,
      points,
      /** 起点环只在「已经能闭合」时画（≥3 个顶点），否则那是个假提示 */
      closeRing: !closing && points.length >= 3 ? points[0] : null,
    };
  })();

  /**
   * 空白处按下（垫底透明矩形）
   *
   * 编辑模式各有含义：画刷怪区 / 刷碰撞格子 / 放 NPC / 设复活点。拖框与拖拽
   * 都把指针捕获到 `svg` 上 —— 之后 move / up 统一由 `svg` 收，拖到图外也不会丢事件。
   */
  const onBackgroundDown = (event: React.PointerEvent<SVGRectElement>) => {
    // 碰撞 / 圈选模式认右键（= 擦除），其余模式只认左键
    const rightErase = (mode === "collision" || mode === "lasso") && event.button === 2;
    if (event.button !== 0 && !rightErase) return;
    // 放大后的查看模式：拖空白 = 平移视野（编辑模式的按下已被绘制语义占用，不平移）
    if (!editing && zoom > 1) {
      event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
      setPan({ from: { x: event.clientX, y: event.clientY }, origin: { x: view.x, y: view.y } });
      return;
    }
    if (!editing) return;
    const point = pointOf(event);
    if (mode === "spawn") {
      event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
      setDraft({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
      return;
    }
    if (mode === "collision") {
      // 左键 = 涂、右键（或按住 Alt）= 擦。按下就开始拖框，松手才提交（Esc 能取消）
      event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
      setGridDraft({ from: point, at: point, erase: event.button === 2 || event.altKey });
      return;
    }
    if (mode === "lasso") {
      // 按下只记「这一笔从哪开始」：是拖圈还是单击加点，要等松手时按位移决定。
      // 已经有「点了一半的多边形」时，这一下一定是加点 / 闭合（沿用它的涂擦方向），
      // 重新按右键也不该半路把整圈换成擦除。
      event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
      setLassoStroke({
        points: [point],
        erase: lassoOpen ? lassoOpen.erase : event.button === 2 || event.altKey,
        moved: false,
        fromClient: { x: event.clientX, y: event.clientY },
      });
      setLassoAt(point);
      return;
    }
    if (mode === "teleport") {
      // 传送点不做「拖到一半」：点一下就交给上层开表单（坐标在表单里能直接改，比拖更准）
      onPlaceTeleport?.(point);
      return;
    }
    // 点位模式：按下即落点（松手才提交，见 onPointerUp —— 这样 Esc 还有机会取消）
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setDrag({ subject: null, from: point, at: point, moved: true });
  };

  /**
   * 拖动一个已有的点位（NPC / 传送点 / 进门站位 / 复活点）
   *
   * 四种点位走同一条路径，只有「哪个模式下能动」不同：NPC 在 `npc` 模式、传送点与它的
   * 进门站位都在 `teleport` 模式（站位是门的一部分，拆到别的模式只会让人找不到）、
   * 复活点在 `revive` 模式（复活点没有实体行，subject 恒为 null）。
   */
  const startDragPoint = (
    event: React.PointerEvent<SVGElement>,
    subject:
      | { kind: "npc"; npc: MapNpc }
      | { kind: "teleport"; teleport: MapTeleport }
      | { kind: "land"; teleport: MapTeleport }
      | null,
    at: DrawPoint,
  ) => {
    const wanted = subject ? (subject.kind === "npc" ? "npc" : "teleport") : "revive";
    if (mode !== wanted || event.button !== 0) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setDrag({ subject, from: at, at, moved: false });
  };

  /** 拖动一个已有的刷怪区（spawn 模式）：整块平移；松手见 releasePointer */
  const startAreaDrag = (event: React.PointerEvent<SVGRectElement>, area: MapSpawnArea, at: DrawPoint) => {
    if (mode !== "spawn" || event.button !== 0) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setAreaDrag({ area, from: at, at, moved: false });
  };

  /** 拖一个四角手柄改尺寸（spawn 模式）：对角固定，`at` 跟手 */
  const startResizeDrag = (event: React.PointerEvent<SVGCircleElement>, area: MapSpawnArea, anchor: DrawPoint) => {
    if (mode !== "spawn" || event.button !== 0) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setResizeDrag({ area, anchor, at: anchor, moved: false });
  };

  const movePointer = (event: React.PointerEvent<SVGSVGElement>) => {
    if (pan) {
      // 平移：屏幕位移按当前 view 折算回 map 单位（方向取反——抓住地图拖，地图跟手走）
      const rect = svgRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        const dx = ((event.clientX - pan.from.x) / rect.width) * view.w;
        const dy = ((event.clientY - rect.top) / rect.height) * view.h;
        setView((current) => ({
          ...current,
          x: Math.min(Math.max(pan.origin.x - dx, 0), detail.width - current.w),
          y: Math.min(Math.max(pan.origin.y - dy, 0), detail.height - current.h),
        }));
      }
      return;
    }
    if (gridDraft) {
      setGridDraft({ ...gridDraft, at: pointOf(event) });
      return;
    }
    if (lassoStroke) {
      const point = pointOf(event);
      setLassoAt(point);
      // 拖 / 点按**屏幕**距离判（4px），不按 map 单位 —— 放大到 8× 时 4 map 像素连一个屏幕
      // 像素都不到，用 map 阈值会把每次单击都判成拖动
      const dragged =
        lassoStroke.moved ||
        Math.hypot(event.clientX - lassoStroke.fromClient.x, event.clientY - lassoStroke.fromClient.y) > LASSO_DRAG_PX;
      if (!dragged) return;
      const last = lassoStroke.points[lassoStroke.points.length - 1];
      // 手绘：只在走出采样步长时记一个点（路径长度可控），但 moved 一旦为 true 就不再回落
      if (Math.hypot(point.x - last.x, point.y - last.y) >= lassoStep) {
        setLassoStroke({ ...lassoStroke, points: [...lassoStroke.points, point], moved: true });
      } else if (!lassoStroke.moved) {
        setLassoStroke({ ...lassoStroke, moved: true });
      }
      return;
    }
    // 点了一半的多边形：只更新橡皮筋的终点（不落点，落点等松手，Esc 还有机会取消）
    if (lassoOpen) {
      setLassoAt(pointOf(event));
      return;
    }
    if (areaDrag) {
      const point = pointOf(event);
      const moved = areaDrag.moved || Math.hypot(point.x - areaDrag.from.x, point.y - areaDrag.from.y) > dotRadius * 0.5;
      setAreaDrag({ ...areaDrag, at: point, moved });
      return;
    }
    if (resizeDrag) {
      const point = pointOf(event);
      const moved = resizeDrag.moved || Math.hypot(point.x - resizeDrag.at.x, point.y - resizeDrag.at.y) > dotRadius * 0.3;
      setResizeDrag({ ...resizeDrag, at: point, moved });
      return;
    }
    if (draft) {
      const point = pointOf(event);
      setDraft({ ...draft, x1: point.x, y1: point.y });
      return;
    }
    if (!drag) return;
    const point = pointOf(event);
    // 阈值：移动超过「点半径」才算拖动 —— 手抖 1 像素不该把 NPC 挪走，也不该让点击失效
    const moved = drag.moved || Math.hypot(point.x - drag.from.x, point.y - drag.from.y) > dotRadius * 0.5;
    setDrag({ ...drag, at: point, moved });
  };

  const releasePointer = (event: React.PointerEvent<SVGSVGElement>) => {
    if (pan) {
      setPan(null);
      return;
    }
    const point = pointOf(event);
    if (gridDraft) {
      // 松手把「起止两点覆盖的格子」整片交给上层：涂 / 擦都走这一条
      const rect = rectBetween(gridDraft.from, point, gridSpec);
      const erase = gridDraft.erase;
      setGridDraft(null);
      onPaintCollision?.(rect, erase);
      return;
    }
    if (lassoStroke) {
      const { points, erase, moved } = lassoStroke;
      setLassoStroke(null);
      setLassoAt(null);
      if (moved) {
        // 手绘：松手处补进路径再闭合（最后一次 move 往往没走到采样步长，不收尾会缺一小段）
        const path = [...points, point];
        setLassoOpen(null);
        commitLasso(path, erase);
        return;
      }
      // 单击：要么是「点回起点闭合」，要么是「再加一个顶点」
      if (lassoOpen) {
        const first = lassoOpen.points[0];
        const onFirst = Math.hypot(point.x - first.x, point.y - first.y) <= lassoClose;
        if (onFirst && lassoOpen.points.length >= 3) {
          commitLasso(lassoOpen.points, lassoOpen.erase);
          setLassoOpen(null);
          return;
        }
        setLassoOpen({ ...lassoOpen, points: [...lassoOpen.points, point] });
        return;
      }
      setLassoOpen({ points: [point], erase });
      return;
    }
    if (areaDrag) {
      const { area, moved } = areaDrag;
      setAreaDrag(null);
      // 没拖动 = 点击：打开编辑表单（位置尺寸在表单里精确微调）
      if (!moved) onPickArea(area);
      else onMoveArea?.(area, point);
      return;
    }
    if (resizeDrag) {
      const { area, anchor, moved } = resizeDrag;
      setResizeDrag(null);
      if (!moved) return;
      // 对角固定、拖的那个角松手处 = 新框：太小的框当没改（与新建拖框同口径，防手抖把区缩没）
      const box = normalizeBox({ x0: anchor.x, y0: anchor.y, x1: point.x, y1: point.y });
      if (box.width < MIN_DRAW_PX || box.height < MIN_DRAW_PX) return;
      onResizeArea?.(area, box);
      return;
    }
    if (draft) {
      const box = normalizeBox({ ...draft, x1: point.x, y1: point.y });
      setDraft(null);
      // 太小的框当没画：手抖点一下会得到一个 1×1 的区域，那种区域能刷但不能用
      if (box.width < MIN_DRAW_PX || box.height < MIN_DRAW_PX) return;
      onDrawBox?.(box);
      return;
    }
    if (!drag) return;
    const { subject, moved } = drag;
    setDrag(null);

    // 没拖动 = 点击：打开编辑弹窗（点位模式下也能「点开看看是谁」）
    if (!moved) {
      if (subject?.kind === "npc") onPickNpc(subject.npc);
      else if (subject?.kind === "teleport") onPickTeleport?.(subject.teleport);
      else if (detail.revivePoint) onPickRevive?.(detail.revivePoint);
      return;
    }

    // 进门站位（#1587）：拖的是门的位置之外的一个点，只提交 landX / landY
    if (subject?.kind === "land") {
      onMoveTeleportLand?.(subject.teleport, point);
      return;
    }

    if (mode === "npc") {
      if (subject?.kind === "npc") onMoveNpc?.(subject.npc, point);
      else onPlaceNpc?.(point);
      return;
    }
    // 传送点：空白处按下在 onBackgroundDown 里已直接开表单，这里只处理「拖动已有的门」
    if (mode === "teleport") {
      if (subject?.kind === "teleport") onMoveTeleport?.(subject.teleport, point);
      return;
    }
    if (mode === "revive") onPlaceRevive?.(point);
  };

  /**
   * 右键：碰撞模式下已经用作「擦除」（见 `onBackgroundDown`），这里只负责拦掉浏览器菜单；
   * 其余模式没有右键语义，也一律拦掉 —— 编辑时按右键弹出「刷新页面」最伤。
   */
  const onCanvasContextMenu = (event: React.MouseEvent<SVGSVGElement>) => {
    event.preventDefault();
  };

  const dragging = drag?.moved ? drag : null;
  /** 复活点：库里的世界坐标 → Tiled 口径；拖动中就画在手下的位置 */
  const reviveOrigin = detail.revivePoint ? tiledPointOf(detail.revivePoint) : null;
  const reviveAt = reviveOrigin ? (dragging && !dragging.subject ? dragging.at : reviveOrigin) : null;

  return (
    <div
      // `select-none`（#1579）：画布上的一切拖动都是「画」，不是选字。缺了它，桌面 Chrome
      // 按下就发 `selectstart` 进文本选择（I 型光标 + 选区高亮），手感跟「拖不动」一样。
      className="relative mx-auto w-full select-none overflow-hidden rounded-xl border border-line bg-surface-0"
      // 宽度占满容器（#1464）：图是正方形、宽度即高度 —— 画布大一点，拖框 / 点绘
      // 的可视面积就大一点；放大弹窗传 min(100%, 72vh)，那里按视口高度限。
      style={{ aspectRatio: `${ratio}`, maxWidth }}
    >
      {imageFailed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-[11px] text-ink-6">
          <span>预览图加载失败（{mapPreviewDir(detail.src)}/preview.jpg）</span>
          <span>叠加层照常显示，可以对着坐标核位置</span>
        </div>
      ) : (
        <img
          alt={`${detail.label} 预览`}
          src={gameResUrl(mapPreview(detail.src), "jpg")}
          onError={() => setImageFailed(true)}
          className="absolute inset-0 h-full w-full object-contain"
          style={{
            // 底图跟随缩放（#1203）：与 viewBox 子矩形同一套几何——先按 view 偏移平移
            // （百分比相对元素自身尺寸 = 整图），再从左上原点放大 zoom 倍。
            // 1× 时两个值都归零退化为无变换；容器 overflow-hidden 兜裁剪。
            transform: `scale(${zoom}) translate(${(-view.x / detail.width) * 100}%, ${(-view.y / detail.height) * 100}%)`,
            transformOrigin: "0 0",
          }}
          // 底图只是参照物：拖选 / 右键另存都不该发生（这一层是「纸」，不是内容）
          draggable={false}
        />
      )}

      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="none"
        className={`absolute inset-0 h-full w-full ${editing ? "cursor-crosshair" : ""} ${dragging ? "cursor-grabbing" : ""} ${
          pan ? "cursor-grabbing" : !editing && zoom > 1 ? "cursor-grab" : ""
        }`}
        style={editing ? { touchAction: "none" } : undefined}
        role="img"
        aria-label={`${detail.label} 的刷怪区、点位与碰撞盒`}
        onPointerMove={movePointer}
        onPointerUp={releasePointer}
        // 双击闭合（#2065）：逐点画多边形时最顺手的收尾方式。挂在 `svg` 而不是垫底矩形上：
        // 指针捕获期间兼容鼠标事件的落点不稳定（可能被重定向到 svg），挂在共同祖先上两种都收得到。
        // 第二次点击的 down/up 已经加过一个重合顶点，`cellsInPolygon` 会滤掉相邻重复点
        onDoubleClick={() => {
          if (mode !== "lasso" || !lassoOpen || lassoOpen.points.length < 3) return;
          commitLasso(lassoOpen.points, lassoOpen.erase);
          resetLasso();
        }}
        onContextMenu={onCanvasContextMenu}
        onPointerCancel={() => {
          setDraft(null);
          setDrag(null);
          setGridDraft(null);
          setPan(null);
          setAreaDrag(null);
          setResizeDrag(null);
          setLassoStroke(null);
          setLassoOpen(null);
          setLassoAt(null);
        }}
      >
        {/* 空白处的命中层：画在最底层，尺寸 = 整张图。有它就不必在 `<svg>` 上判「是不是点到了对象」 */}
        <rect
          x={0}
          y={0}
          width={detail.width}
          height={detail.height}
          fill="transparent"
          onPointerDown={onBackgroundDown}
        />

        {/* 碰撞格子（#1570）：库里的多边形在这里按 tile 栅格化后显示。垫在最底层、半透明
            填充 —— 一图六档并排比对定下的 0.56 / 0.38（#1574）：0.56 是「障碍一眼可辨、
            地形还看得清」的边界，再往上底图就压死了；查看模式留 0.38，比原来明显、
            又不至于把整张图染红。 */}
        {visible.collision && collisionPath ? (
          <path
            d={collisionPath}
            fill={COLOR.collision}
            fillOpacity={mode === "collision" || mode === "lasso" ? 0.56 : 0.38}
            stroke="none"
            pointerEvents="none"
          />
        ) : null}

        {/* 网格线：只在碰撞模式画（别的模式没有格子语义，画出来只是干扰），
            视野内列数过多时 `gridLines` 自己返回空串 */}
        {visible.collision && gridLines ? (
          <path
            d={gridLines}
            fill="none"
            stroke="var(--color-line)"
            strokeOpacity={0.6}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        ) : null}

        {/* 服务端刷怪区（实）：查看模式 click 打开编辑弹窗；spawn 模式拖区体 = 挪位置、
            拖四角手柄 = 改尺寸（松手提交，见 startAreaDrag / startResizeDrag）。
            其余编辑模式不响应事件（在刷怪区里点一下不该误开表单 / 误拖 NPC） */}
        {visible.spawn &&
          detail.spawnAreas.map((area) => {
            const origin = tiledBoxOf(area);
            // 拖动中的区域整块跟手：平移量 = 当前指针 − 按下起点（其余区域照旧）
            const moving = areaDrag?.area.id === area.id ? areaDrag : null;
            const dx = moving ? moving.at.x - moving.from.x : 0;
            const dy = moving ? moving.at.y - moving.from.y : 0;
            const box = { x: origin.x + dx, y: origin.y + dy, width: origin.width, height: origin.height };
            const interactive = mode === "spawn";
            const active = area.id === selectedAreaId;
            // 等级走管理端同步查表（登录后已拉好快照）；查不到配置就省掉 Lv 段，不显示假的
            const levelText = spawnLevelTextOf(area.monsterKey);
            // 标签主体（编号 + 区域名 + 怪物名 + 等级 + key 括注）与数量段 —— 无论区域多窄都画在框上（#1173）
            // #1778：区域名（运营填的 `map_spawn_areas.name`）要画在框里，不能只躺在悬停提示里 ——
            // 画布上光看「这区刷什么怪」认不出「这块地叫什么」；名字空着的老数据跳过这一段，不留分隔符
            const nameText = area.name?.trim() ?? "";
            const whoText = `#${area.id} ${nameText ? `${nameText} · ` : ""}${area.monsterLabel}${levelText}（${area.monsterKey}）`;
            const countText = `${area.min}~${area.max}`;
            // 宽区域单行放得下；窄区域拆两行并把字号缩到 0.8×，减少横向溢出
            const wide = box.width / detail.width >= 0.12;
            const fontSize = wide ? labelSize : labelSize * 0.8;
            // 越界区域描警示色：容器 overflow-hidden 会把越出 viewBox 的部分裁掉，
            // 也就是「区域在图外」在画面上表现为「这块区域不见了」—— 只有颜色能提示。
            const color = active ? COLOR.spawnActive : area.inBounds ? COLOR.spawn : COLOR.spawnOutside;
            // 四角手柄（spawn 模式）：对角固定改尺寸；对角点 = anchor，拖的那个角松手处 = 新角
            const corners: Array<{ p: DrawPoint; anchor: DrawPoint; cursor: string; label: string }> = [
              { p: { x: origin.x, y: origin.y }, anchor: { x: origin.x + origin.width, y: origin.y + origin.height }, cursor: "nwse-resize", label: "左上角" },
              { p: { x: origin.x + origin.width, y: origin.y }, anchor: { x: origin.x, y: origin.y + origin.height }, cursor: "nesw-resize", label: "右上角" },
              { p: { x: origin.x, y: origin.y + origin.height }, anchor: { x: origin.x + origin.width, y: origin.y }, cursor: "nesw-resize", label: "左下角" },
              { p: { x: origin.x + origin.width, y: origin.y + origin.height }, anchor: { x: origin.x, y: origin.y }, cursor: "nwse-resize", label: "右下角" },
            ];
            return (
              <g key={`spawn-${area.id}`}>
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                  fill={color}
                  fillOpacity={active ? 0.26 : area.inBounds ? 0.14 : 0.24}
                  stroke={color}
                  strokeWidth={active ? 3.5 : area.inBounds ? 2 : 3}
                  strokeDasharray={area.inBounds && !active ? undefined : `${labelSize * 0.45} ${labelSize * 0.25}`}
                  vectorEffect="non-scaling-stroke"
                  className={interactive ? "cursor-move" : mode === "view" ? "cursor-pointer" : undefined}
                  pointerEvents={interactive ? "auto" : editing ? "none" : undefined}
                  onClick={mode === "view" ? () => onPickArea(area) : undefined}
                  onPointerDown={
                    interactive
                      ? (event) => {
                          // 拖动基准 = 指针当前位置（不是区域角点）：整块平移量 = 指针位移
                          startAreaDrag(event, area, pointOf(event));
                        }
                      : undefined
                  }
                >
                  <title>{`#${area.id} ${area.name} · ${area.monsterLabel}(${area.monsterKey})${levelText} ${area.min}~${area.max} 只\n世界坐标 (${area.cx}, ${area.cy}) ${area.w}×${area.h}${area.inBounds ? "" : `\n⚠ 越出地图边界（${overflowText(area)}），超出的部分在画面上看不到`}${interactive ? "\n拖动挪位置 · 拖四角手柄改尺寸 · 点一下打开表单" : ""}`}</title>
                </rect>
                <text
                  x={box.x + box.width / 2}
                  y={box.y + box.height / 2}
                  textAnchor="middle"
                  fontSize={fontSize}
                  fill="var(--color-ink-1)"
                  stroke="var(--color-surface-0)"
                  strokeWidth={fontSize / 22}
                  paintOrder="stroke"
                  pointerEvents="none"
                >
                  {/*
                    单行时 y = 垂直中心 + 字号/3（视觉居中）；两行时两行各让开半个行高，
                    第一行取主体、第二行只放数量 —— 拆行的意义是**窄框别把两段挤成一根长横线**。
                  */}
                  {wide ? (
                    <tspan x={box.x + box.width / 2} y={box.y + box.height / 2 + fontSize / 3}>
                      {`${whoText} ${countText}`}
                    </tspan>
                  ) : (
                    <>
                      <tspan x={box.x + box.width / 2} y={box.y + box.height / 2 - fontSize * 0.55 + fontSize / 3}>
                        {whoText}
                      </tspan>
                      <tspan x={box.x + box.width / 2} y={box.y + box.height / 2 + fontSize * 0.55 + fontSize / 3}>
                        {countText}
                      </tspan>
                    </>
                  )}
                </text>
                {/* 四角手柄：拖 = 改尺寸（对角固定）。注意 anchor 用**原始坐标**（origin），
                    拖动预览在下面单独画，手柄本体不跟手 —— 跟手的是预览框 */}
                {interactive && !moving ? (
                  corners.map((corner, index) => (
                    <circle
                      key={`spawn-handle-${area.id}-${index}`}
                      cx={corner.p.x}
                      cy={corner.p.y}
                      r={dotRadius * 0.55}
                      fill={COLOR.spawnActive}
                      fillOpacity={0.9}
                      stroke="var(--color-surface-0)"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                      className={corner.cursor}
                      onPointerDown={(event) => startResizeDrag(event, area, corner.anchor)}
                    >
                      <title>{`#${area.id} ${corner.label}（拖动改区域尺寸，对角固定）`}</title>
                    </circle>
                  ))
                ) : null}
              </g>
            );
          })}

        {/* 改尺寸预览（spawn 模式拖手柄中）：对角到手柄当前位置的虚线框 + 实时尺寸。
            pointerEvents none —— 它在光标下面，不能吃掉 move 事件 */}
        {resizeDrag ? (
          <g pointerEvents="none">
            {(() => {
              const preview = normalizeBox({ x0: resizeDrag.anchor.x, y0: resizeDrag.anchor.y, x1: resizeDrag.at.x, y1: resizeDrag.at.y });
              return (
                <>
                  <rect
                    x={preview.x}
                    y={preview.y}
                    width={preview.width}
                    height={preview.height}
                    fill={COLOR.spawnActive}
                    fillOpacity={0.16}
                    stroke={COLOR.spawnActive}
                    strokeWidth={2}
                    strokeDasharray={`${labelSize * 0.4} ${labelSize * 0.25}`}
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={preview.x + preview.width / 2}
                    y={preview.y + preview.height / 2 + labelSize / 3}
                    textAnchor="middle"
                    fontSize={labelSize}
                    fill="var(--color-ink-1)"
                    stroke="var(--color-surface-0)"
                    strokeWidth={labelSize / 22}
                    paintOrder="stroke"
                  >
                    {Math.round(preview.width)} × {Math.round(preview.height)}
                  </text>
                </>
              );
            })()}
          </g>
        ) : null}

        {/* 复活点（服务端 maps.revive_cx/cy，每图最多一个）：点 = 打开，拖动 = 挪位置 */}
        {visible.revive && detail.revivePoint && reviveOrigin && reviveAt ? (
          <PointDot
            cx={reviveAt.x}
            cy={reviveAt.y}
            color={mode === "revive" ? COLOR.reviveActive : COLOR.revive}
            radius={dotRadius * 0.8}
            label="复活点"
            labelSize={labelSize}
            inBounds={detail.revivePoint.inBounds}
            draggable={mode === "revive"}
            openOnClick={mode === "view"}
            onPointerDown={(event) => startDragPoint(event, null, reviveOrigin)}
            onOpen={() => onPickRevive?.(detail.revivePoint!)}
            title={`复活点 (${detail.revivePoint.cx}, ${detail.revivePoint.cy})${detail.revivePoint.inBounds ? "" : " · ⚠ 越出地图边界"}`}
          />
        ) : null}

        {/* NPC 点位（服务端 map_npcs）：点 = 打开编辑，拖动 = 松手即保存 */}
        {visible.npc &&
          detail.npcPoints.map((point) => {
            const origin = tiledPointOf(point);
            const moving = dragging?.subject?.kind === "npc" && dragging.subject.npc.id === point.id;
            const at = moving ? dragging!.at : origin;
            return (
              <PointDot
                key={`npc-${point.id}`}
                cx={at.x}
                cy={at.y}
                color={mode === "npc" && point.id === selectedNpcId ? COLOR.npcActive : COLOR.npc}
                radius={dotRadius}
                label={point.npcLabel}
                labelSize={labelSize}
                inBounds={point.inBounds}
                draggable={mode === "npc"}
                openOnClick={mode === "view"}
                onPointerDown={(event) => startDragPoint(event, { kind: "npc", npc: point }, origin)}
                onOpen={() => onPickNpc(point)}
                title={`NPC「${point.npcLabel}」(#${point.id} npcId=${point.npcId})\n世界坐标 (${point.cx}, ${point.cy})${point.inBounds ? "" : "\n⚠ 越出地图边界，图上看不到这个点"}`}
              />
            );
          })}

        {/* 传送点（服务端 map_teleports，#1472）：点 = 打开编辑；`teleport` 模式下拖动 = 松手即保存（#1535，与 NPC 同口径）
            #1587 起每扇门还带一个「进门站位」小圈（别的图传到这扇门时玩家站这），
            `teleport` 模式下单独可拖 —— 它就是对面那张图「出这张图」的落点 */}
        {visible.teleport &&
          detail.teleports.map((row) => {
            const origin = tiledPointOf({ cx: row.x, cy: row.y });
            const moving = dragging?.subject?.kind === "teleport" && dragging.subject.teleport.id === row.id;
            const at = moving ? dragging!.at : origin;
            const standOrigin = tiledPointOf({ cx: row.landX, cy: row.landY });
            const standMoving = dragging?.subject?.kind === "land" && dragging.subject.teleport.id === row.id;
            const standAt = standMoving ? dragging!.at : standOrigin;
            return (
              <g key={`teleport-${row.id}`}>
                <PointDot
                  cx={at.x}
                  cy={at.y}
                  color={mode === "teleport" && row.id === selectedTeleportId ? COLOR.teleportActive : COLOR.teleport}
                  radius={dotRadius}
                  label={row.label}
                  labelSize={labelSize}
                  inBounds={row.inBounds}
                  draggable={mode === "teleport"}
                  openOnClick={mode === "view" || mode === "teleport"}
                  onPointerDown={(event) => startDragPoint(event, { kind: "teleport", teleport: row }, origin)}
                  onOpen={() => onPickTeleport?.(row)}
                  title={
                    `传送点「${row.label}」(#${row.id} · 模板 ${row.teleportId})\n` +
                    `世界坐标 (${row.x}, ${row.y}) → 地图 ${row.toMapId} 落点 (${row.toX}, ${row.toY})` +
                    (row.inBounds ? "" : "\n⚠ 越出地图边界，图上看不到这个入口")
                  }
                />
                {mode === "teleport" ? (
                  <g>
                    <line
                      x1={at.x}
                      y1={at.y}
                      x2={standAt.x}
                      y2={standAt.y}
                      stroke={row.standInBounds ? COLOR.land : COLOR.outside}
                      strokeWidth={1.5}
                      strokeDasharray={`${labelSize * 0.4} ${labelSize * 0.3}`}
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="none"
                    />
                    <circle
                      cx={standAt.x}
                      cy={standAt.y}
                      r={dotRadius * 0.55}
                      fill="var(--color-surface-0)"
                      fillOpacity={0.5}
                      stroke={row.standInBounds ? COLOR.land : COLOR.outside}
                      strokeWidth={2}
                      strokeDasharray={row.standInBounds ? undefined : `${labelSize * 0.25} ${labelSize * 0.2}`}
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="auto"
                      className="cursor-grab"
                      onPointerDown={(event) => startDragPoint(event, { kind: "land", teleport: row }, standOrigin)}
                    >
                      <title>
                        {`进门站位「${row.label}」\n别的图传到这扇门时玩家站在 (${row.landX}, ${row.landY})；` +
                          `对面那张图「通向本图」的门落地就落在这里\n拖动可改` +
                          (row.standInBounds ? "" : "\n⚠ 越出地图边界，客户端会把它夹回图内")}
                      </title>
                    </circle>
                  </g>
                ) : null}
              </g>
            );
          })}

        {/* 点位模式下，拖动中的点位画一条「起点 → 当前位置」的虚线，让位移看得见 */}
        {dragging ? (
          <line
            x1={dragging.from.x}
            y1={dragging.from.y}
            x2={dragging.at.x}
            y2={dragging.at.y}
            stroke={COLOR.spawnActive}
            strokeWidth={2}
            strokeDasharray={`${labelSize * 0.35} ${labelSize * 0.25}`}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        ) : null}

        {/* 刷格子预览（collision 模式）：涂 = 火色实线框，擦 = 虚线框 + 浅色挖空。
            涂的预览填 0.45（正式落地是 0.56）：差太多会「拖的时候淡、松手变深」，看着像没生效。
            **不写字**（#1579）：原来在框中心打一行「涂挡 N 格」，它正好跟着光标走 —— 桌面 Chrome
            按下就会出现 `selectstart`，指针一路压着这行 SVG text，手感变成「拖不动」。
            格数在松手后的工具栏「已涂 N 格」里看，拖的过程中不需要知道。 */}
        {gridPreview ? (
          <g pointerEvents="none">
            <rect
              x={gridPreview.x}
              y={gridPreview.y}
              width={gridPreview.w}
              height={gridPreview.h}
              fill={gridPreview.erase ? "var(--color-surface-0)" : COLOR.collision}
              fillOpacity={gridPreview.erase ? 0.34 : 0.45}
              stroke={gridPreview.erase ? "var(--color-ink-4)" : COLOR.collision}
              strokeWidth={2}
              strokeDasharray={`${labelSize * 0.35} ${labelSize * 0.25}`}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ) : null}

        {/* 圈选预览（#2065）：涂 = 火色填充，擦 = 浅色挖空 + 虚线。填充值取 0.45，
            与刷格子的拖框预览同一档（正式落地 0.56），免得「拖的时候淡、松手变深」。 */}
        {lassoPreview ? (
          <g pointerEvents="none">
            <path
              d={lassoPreview.d}
              fill={lassoPreview.erase ? "var(--color-surface-0)" : COLOR.collision}
              fillOpacity={lassoPreview.erase ? 0.34 : 0.45}
              stroke={lassoPreview.erase ? "var(--color-ink-4)" : COLOR.collision}
              strokeWidth={2}
              strokeDasharray={lassoPreview.erase ? `${labelSize * 0.35} ${labelSize * 0.25}` : undefined}
              vectorEffect="non-scaling-stroke"
            />
            {lassoPreview.rubber ? (
              <path
                d={lassoPreview.rubber}
                fill="none"
                stroke={lassoPreview.erase ? "var(--color-ink-4)" : COLOR.collision}
                strokeWidth={1.5}
                strokeDasharray={`${labelSize * 0.3} ${labelSize * 0.25}`}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {lassoPreview.points.map((point, index) => (
              <circle
                key={`${index}-${Math.round(point.x)}-${Math.round(point.y)}`}
                cx={point.x}
                cy={point.y}
                r={dotRadius * 0.22}
                fill={lassoPreview.erase ? "var(--color-ink-4)" : COLOR.collision}
              />
            ))}
          </g>
        ) : null}
        {lassoPreview?.closeRing ? (
          <circle
            cx={lassoPreview.closeRing.x}
            cy={lassoPreview.closeRing.y}
            r={lassoClose}
            fill="none"
            stroke={lassoPreview.erase ? "var(--color-ink-4)" : COLOR.collision}
            strokeWidth={2}
            strokeDasharray={`${labelSize * 0.3} ${labelSize * 0.2}`}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        ) : null}

        {/* 拖拽预览：虚线框 + 实时尺寸。pointerEvents none —— 它出现在光标下面，不能吃掉 move 事件 */}
        {draftBox ? (
          <g pointerEvents="none">
            <rect
              x={draftBox.x}
              y={draftBox.y}
              width={draftBox.width}
              height={draftBox.height}
              fill={COLOR.spawnActive}
              fillOpacity={0.2}
              stroke={COLOR.spawnActive}
              strokeWidth={2}
              strokeDasharray={`${labelSize * 0.4} ${labelSize * 0.25}`}
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={draftBox.x + draftBox.width / 2}
              y={draftBox.y + draftBox.height / 2 + labelSize / 3}
              textAnchor="middle"
              fontSize={labelSize}
              fill="var(--color-ink-1)"
              stroke="var(--color-surface-0)"
              strokeWidth={labelSize / 22}
              paintOrder="stroke"
            >
              {Math.round(draftBox.width)} × {Math.round(draftBox.height)}
            </text>
          </g>
        ) : null}
      </svg>

      {MODE_HINT[mode] ? (
        <div
          className="pointer-events-none absolute left-1 top-1 rounded bg-surface-0/80 px-2 py-1 text-[11px]"
          style={{ color: MODE_HINT[mode]!.color }}
        >
          {MODE_HINT[mode]!.text}
        </div>
      ) : null}

      {/* 缩放控件（右上角）：滚轮之外还留按钮入口——触屏 / 没滚轮的鼠标也得能缩。
          ＋－以当前视野中心为锚点；1× 时不能再缩、「重置」也就没有意义 */}
      <div className="absolute right-1.5 top-1.5 flex flex-col gap-1">
        <button type="button" className={ZOOM_BUTTON_CLASS} title="放大（滚轮上）" onClick={() => zoomByButton(1 / ZOOM_STEP)} disabled={zoom >= ZOOM_MAX}>
          ＋
        </button>
        <button type="button" className={ZOOM_BUTTON_CLASS} title="缩小（滚轮下）" onClick={() => zoomByButton(ZOOM_STEP)} disabled={zoom <= 1}>
          －
        </button>
        <button
          type="button"
          className={`${ZOOM_BUTTON_CLASS} text-[10px]`}
          title="复位到 1:1 全图"
          onClick={() => setView({ x: 0, y: 0, w: detail.width, h: detail.height })}
          disabled={zoom <= 1}
        >
          重置
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-1 right-1 rounded bg-surface-0/70 px-1.5 py-0.5 text-[10px] text-ink-5">
        {detail.width} × {detail.height} px · {detail.cols}×{detail.rows} 格{zoom > 1 ? ` · ${Math.round(zoom * 100)}%` : ""}
      </div>
    </div>
  );
}

/** 每种编辑模式左上角那一行提示（`view` 不提示：查看模式不该有常驻横幅） */
const MODE_HINT: Record<CanvasMode, { text: string; color: string } | null> = {
  view: null,
  spawn: { text: "拖出矩形 = 新建 · 拖已有区 = 挪位置 · 拖四角手柄 = 改尺寸 · 点已有区 = 打开表单 · Esc 取消", color: "var(--color-gold-hi)" },
  npc: { text: "点空白 = 放一个 NPC（再选是谁）· 拖已有点 = 挪位置 · Esc 取消", color: "var(--color-jade-hi)" },
  revive: { text: "点哪里 = 复活点就设在哪里 · 拖动已有点 = 挪位置 · Esc 取消", color: "var(--color-warn-hi)" },
  teleport: { text: "点空白 = 放一处传送点（再选模板与去向）· 拖大圈 = 挪门 · 拖虚线连着的小圈 = 挪进门站位（对面图的落点）· 点标记 = 打开表单 · Esc 取消", color: "var(--color-gold-hi)" },
  collision: {
    text: "拖框 = 涂一片格子 · 单击 = 涂一格 · 右键拖 = 擦除 · 松手即生效（点「保存改动」才入库）· Esc 取消",
    color: "var(--color-ember-hi)",
  },
  lasso: {
    text: "拖一圈 = 圈内全部涂上 · 单击 = 加顶点（点回起点 / 双击 / 回车闭合）· 右键或 Alt = 圈内擦除 · Esc 取消",
    color: "var(--color-ember-hi)",
  },
};

/**
 * 一个点位标记（NPC / 复活点共用）
 *
 * 圆 + 标签 + `title` 三件套必须长得一致，否则「为什么这个能拖那个不能」会变成靠猜。
 * 越界点位换警示色（同刷怪区那条理由：容器裁掉之后画面上什么都没有，只剩颜色能说话）。
 *
 * **拖动与点开是两个开关**（`draggable` / `openOnClick`）：点位模式下「点一下已有点」的语义是
 * 「拖了 0 像素」，由画布在 `pointerup` 里统一发（先判位移、再决定是打开还是提交），
 * 所以这里不能再挂 `onClick` —— 两个入口会各开一次弹窗。查看模式反过来：只有 `onClick`。
 */
function PointDot({
  cx,
  cy,
  color,
  radius,
  label,
  labelSize,
  inBounds,
  draggable,
  openOnClick,
  title,
  onPointerDown,
  onOpen,
}: {
  cx: number;
  cy: number;
  color: string;
  radius: number;
  label: string;
  labelSize: number;
  inBounds: boolean;
  /** 当前模式下这个点能不能拖 */
  draggable: boolean;
  /** 当前模式下「点一下」等于打开编辑（仅查看模式） */
  openOnClick: boolean;
  title: string;
  onPointerDown: (event: React.PointerEvent<SVGCircleElement>) => void;
  onOpen: () => void;
}) {
  const stroke = inBounds ? color : COLOR.outside;
  const hit = draggable || openOnClick;
  return (
    <g className={hit ? "cursor-pointer" : undefined} onClick={openOnClick ? onOpen : undefined}>
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill={stroke}
        fillOpacity={0.4}
        stroke={stroke}
        strokeWidth={2}
        strokeDasharray={inBounds ? undefined : `${radius * 0.4} ${radius * 0.25}`}
        vectorEffect="non-scaling-stroke"
        pointerEvents={hit ? "auto" : "none"}
        onPointerDown={onPointerDown}
      >
        <title>{title}</title>
      </circle>
      <text
        x={cx + radius}
        y={cy + labelSize / 3}
        fontSize={labelSize}
        fill={stroke}
        stroke="var(--color-surface-0)"
        strokeWidth={labelSize / 24}
        paintOrder="stroke"
        pointerEvents="none"
      >
        {label}
      </text>
    </g>
  );
}

/** 两个任意角 → 有正宽高的矩形（用户可以从右下往左上拖） */
function normalizeBox(box: { x0: number; y0: number; x1: number; y1: number }): DrawBox {
  return {
    x: Math.min(box.x0, box.x1),
    y: Math.min(box.y0, box.y1),
    width: Math.abs(box.x1 - box.x0),
    height: Math.abs(box.y1 - box.y0),
  };
}

/**
 * 世界坐标的矩形 → Tiled 口径的矩形（`cy = -(y + h/2)` 的反函数）
 *
 * 刷怪区与碰撞盒共用：两者在几何上是同一种东西（中心 + 尺寸），只是玩法含义不同。
 * 参数收成结构类型而不是 `MapSpawnArea`，就是为了不必为碰撞盒再写一份同样的算式。
 */
export function tiledBoxOf(box: { cx: number; cy: number; w: number; h: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return { x: box.cx - box.w / 2, y: -box.cy - box.h / 2, width: box.w, height: box.h };
}

/** Tiled 口径的矩形 → 提交给服务端的世界坐标（`cx = x + w/2`、`cy = -(y + h/2)`） */
export function worldBoxOf(box: DrawBox): { cx: number; cy: number; w: number; h: number } {
  return {
    cx: round2(box.x + box.width / 2),
    cy: round2(-(box.y + box.height / 2)),
    w: round2(box.width),
    h: round2(box.height),
  };
}

/** 世界坐标的点 → Tiled 口径的点（`y = -cy`） */
export function tiledPointOf(point: { cx: number; cy: number }): DrawPoint {
  return { x: point.cx, y: -point.cy };
}

/** Tiled 口径的点 → 提交给服务端的世界坐标（`cx = x`、`cy = -y`） */
export function worldPointOf(point: DrawPoint): { cx: number; cy: number } {
  return { cx: round2(point.x), cy: round2(-point.y) };
}

/** 与画布像素对齐到两位小数：拖出来的 1234.5678 进库没有意义，也让 e2e 能直接对数字 */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 刷怪区标签的等级段（#1169）：`Lv.2`，查不到怪物配置返回空串
 *
 * 等级来自管理端同步查表 `monsterInfo`（`GET /admin/game-data` 快照，登录后已加载）。
 * 查不到就**省掉整段**而不是写 `Lv.?`——那种一眼「数据没到」的占位在图上挤成一团反而难读；
 * 怪物名本身由服务端兜底成 key（`MapSpawnArea.monsterLabel`），所以名字段永远有内容。
 */
function spawnLevelTextOf(monsterKey: string): string {
  const level = monsterInfo(monsterKey)?.level;
  return level === undefined ? "" : ` Lv.${level}`;
}

