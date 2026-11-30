import { useCallback, useEffect, useRef, useState } from "react";
import { monsterInfo, mapPreview, mapPreviewDir } from "../../api";
import type { MapCollision, MapDetail, MapNpc, MapRevivePoint, MapSpawnArea, MapTeleport } from "../../api";
import { gameResUrl } from "../GameImage";
import { overflowText } from "./bounds";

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
 * | `collision` | 单击 = 加一个顶点；**点第一个点（≥3 点时）= 封闭** → 新建碰撞多边形 | 拖顶点 = 挪；双击顶点 = 删；双击边 = 插点 |
 *
 * 编辑模式的共同底座：`Esc` 取消、右键撤销上一个顶点、`touchAction: none`（拖拽时别让页面跟着滚）。
 *
 * ## 碰撞多边形为什么是「点绘」而不是拖框（#1190）
 *
 * 矩形两个角就能画完，多边形不行 —— 用户口径：**连续点击多个点，最后点击第一个点完成封闭**。
 * 点绘的交互重心在「加点多、改点也多」，所以顶点拖拽 / 插点 / 删点直接做在画布上；
 * 精确到像素的微调仍归表单（顶点数值列表），画布负责「大概在哪」。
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

/** 画布模式：看 / 画刷怪区 / 放 NPC / 设复活点 / 点放传送点 / 画碰撞盒 */
export type CanvasMode = "view" | "spawn" | "npc" | "revive" | "teleport" | "collision";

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
  outside: "var(--color-ember)", // 火：越界点位
  collision: "var(--color-ember-hi)", // 火高光：碰撞盒
};

/** 点对象的命中半径（按图宽的比例算：8192 的图上约 46，缩到 700px 宽约 4px） */
const DOT_RADIUS_RATIO = 1 / 175;
/** 标签字号（8192 的图约 136 单位，千级像素宽的画布上约 10px —— 再小就看不清，再大会互相压住） */
const LABEL_RATIO = 1 / 60;
/** 拖出来的框小于这个像素（TMX 单位）就当没画 —— 与 `SPAWN_AREA_LIMITS.minSize` 同一口径 */
export const MIN_DRAW_PX = 16;
/**
 * 多边形「点第一个点闭合」的命中半径（TMX 单位，按图宽的比例算）
 *
 * 「最后点击第一个点完成封闭」的落点判定：差这个半径以内都算点中了第一个点。
 * 按图宽比例取（8192 的图约 23 单位，缩到屏幕上就是「光标旁边的那个圈」），写死会在
 * 大图上小到点不中、小图上大到误闭合。
 */
export const CLOSE_HIT_RADIUS_RATIO = 1 / 350;

/** 缩放倍率上限（1× = 全图；16× 下一个点位标签能占小半块画布，够用了） */
const ZOOM_MAX = 16;
/** 单次滚轮 / 按钮缩放的步进（1.25 倍：一格一档，走 6 档到 4×，不至于一滚就糊脸） */
const ZOOM_STEP = 1.25;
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
  onDrawCollisionPolygon,
  onPickCollision,
  onMoveCollisionVertex,
  onMoveArea,
  onResizeArea,
  onInsertCollisionVertex,
  onDeleteCollisionVertex,
  onPlaceNpc,
  onMoveNpc,
  onPlaceRevive,
  onPlaceTeleport,
  onPickTeleport,
  onMoveTeleport,
  mode = "view",
  selectedAreaId,
  selectedNpcId,
  selectedCollisionId,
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
   * 点绘封闭一个碰撞多边形（Tiled 口径的顶点序列，≥3 点）
   * —— 与刷怪区分开是因为两边的表单不一样
   */
  onDrawCollisionPolygon?: (points: DrawPoint[]) => void;
  /** 点击一个已有碰撞多边形：打开编辑表单（仅查看模式） */
  onPickCollision?: (box: MapCollision) => void;
  /** `collision` 模式拖动已有顶点并松手：上层整份提交新顶点 */
  onMoveCollisionVertex?: (box: MapCollision, index: number, to: DrawPoint) => void;
  /** `spawn` 模式拖动已有区域并松手（确实移动了）：上层回传原字段只改 cx/cy */
  onMoveArea?: (area: MapSpawnArea, to: DrawPoint) => void;
  /** `spawn` 模式拖完四角手柄：上层按新 box（Tiled 口径）换算 cx/cy/w/h 提交 */
  onResizeArea?: (area: MapSpawnArea, box: DrawBox) => void;
  /** `collision` 模式双击一条边：在它的中点插一个顶点（上层整份提交） */
  onInsertCollisionVertex?: (box: MapCollision, edgeIndex: number) => void;
  /** `collision` 模式双击一个顶点：删掉它（≤3 点时画布直接忽略，保底封闭） */
  onDeleteCollisionVertex?: (box: MapCollision, index: number) => void;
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
  /** 当前模式（默认只看） */
  mode?: CanvasMode;
  /** 正在编辑的区域：描边加粗 + 换色（从列表/图上点进来时能一眼找到） */
  selectedAreaId?: number;
  /** 正在编辑的 NPC 点：圈加粗 + 换色 */
  selectedNpcId?: number;
  /** 正在编辑的碰撞多边形：描边加粗（多边形没有名字，全靠高亮认人） */
  selectedCollisionId?: number;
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
    subject: { kind: "npc"; npc: MapNpc } | { kind: "teleport"; teleport: MapTeleport } | null;
    from: DrawPoint;
    at: DrawPoint;
    moved: boolean;
  } | null>(null);
  /**
   * 点绘中的碰撞多边形草稿（Tiled 口径顶点序列）
   *
   * 用户口径：**连续点击多个点，最后点击第一个点完成封闭** —— 点够 3 个后第一个点
   * 会亮起来，点到它附近就提交整份顶点给上层开表单。
   */
  const [polyDraft, setPolyDraft] = useState<DrawPoint[] | null>(null);
  /** 点绘时跟着光标的预览点（拖住不放时的预览线终点） */
  const [polyCursor, setPolyCursor] = useState<DrawPoint | null>(null);
  /** 拖动中的已有顶点（collision 模式）：松手提交，位置实时跟手 */
  const [vertexDrag, setVertexDrag] = useState<{ box: MapCollision; index: number; at: DrawPoint; moved: boolean } | null>(
    null,
  );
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
  /** 点第一个点闭合的命中半径（随图宽走，见 CLOSE_HIT_RADIUS_RATIO） */
  const closeRadius = Math.max(8, detail.width * CLOSE_HIT_RADIUS_RATIO);
  const collisionBoxes = detail.collisions;
  const editing = mode !== "view";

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
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDraft(null);
      setDrag(null);
      setPolyDraft(null);
      setPolyCursor(null);
      setVertexDrag(null);
      setAreaDrag(null);
      setResizeDrag(null);
      setPan(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  // 退出编辑模式时清掉草稿，否则下次进来还挂着上一次的半个框 / 半个点 / 半个多边形
  useEffect(() => {
    if (!editing) {
      setDraft(null);
      setDrag(null);
      setPolyDraft(null);
      setPolyCursor(null);
      setVertexDrag(null);
      setAreaDrag(null);
      setResizeDrag(null);
      setPan(null);
    }
  }, [editing]);

  const draftBox = draft ? normalizeBox(draft) : null;

  /**
   * 空白处按下（垫底透明矩形）
   *
   * 编辑模式各有含义：画刷怪区 / 点绘碰撞多边形 / 放 NPC / 设复活点。画框与顶点拖拽
   * 都把指针捕获到 `svg` 上 —— 之后 move / up 统一由 `svg` 收，拖到图外也不会丢事件。
   */
  const onBackgroundDown = (event: React.PointerEvent<SVGRectElement>) => {
    if (event.button !== 0) return;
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
      event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
      // 用户口径：**连续点击多个点，最后点击第一个点完成封闭** —— 点够 3 个后
      // 第一个点亮起来，点到它附近就整份提交（换算成世界坐标归上层）
      if (polyDraft && polyDraft.length >= 3 && Math.hypot(point.x - polyDraft[0].x, point.y - polyDraft[0].y) <= closeRadius) {
        onDrawCollisionPolygon?.(polyDraft);
        setPolyDraft(null);
        setPolyCursor(null);
        return;
      }
      setPolyDraft([...(polyDraft ?? []), point]);
      setPolyCursor(point);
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
   * 拖动一个已有的点位（NPC / 传送点 / 复活点）
   *
   * 三种点位走同一条路径，只有「哪个模式下能动」不同：NPC 在 `npc` 模式、传送点在
   * `teleport` 模式、复活点在 `revive` 模式（复活点没有实体行，subject 恒为 null）。
   */
  const startDragPoint = (
    event: React.PointerEvent<SVGElement>,
    subject: { kind: "npc"; npc: MapNpc } | { kind: "teleport"; teleport: MapTeleport } | null,
    at: DrawPoint,
  ) => {
    const wanted = subject ? (subject.kind === "npc" ? "npc" : "teleport") : "revive";
    if (mode !== wanted || event.button !== 0) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setDrag({ subject, from: at, at, moved: false });
  };

  /** 拖动一个已有的碰撞顶点（collision 模式；松手整份提交，见 releasePointer） */
  const startVertexDrag = (event: React.PointerEvent<SVGCircleElement>, box: MapCollision, index: number, at: DrawPoint) => {
    if (mode !== "collision" || event.button !== 0) return;
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    setVertexDrag({ box, index, at, moved: false });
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
    if (vertexDrag) {
      const point = pointOf(event);
      const moved = vertexDrag.moved || Math.hypot(point.x - vertexDrag.at.x, point.y - vertexDrag.at.y) > dotRadius * 0.3;
      setVertexDrag({ ...vertexDrag, at: point, moved });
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
    if (polyDraft) {
      setPolyCursor(pointOf(event));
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
    if (vertexDrag) {
      const { box, index, moved } = vertexDrag;
      setVertexDrag(null);
      // 确实拖动了才提交：点一下顶点不该把它挪走
      if (moved) onMoveCollisionVertex?.(box, index, point);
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

  /** 右键 = 撤销上一个顶点（点绘进行中）：不拦浏览器的右键菜单会让这个动作变成「刷新页面」 */
  const onCanvasContextMenu = (event: React.MouseEvent<SVGSVGElement>) => {
    event.preventDefault();
    if (!polyDraft) return;
    if (polyDraft.length <= 1) setPolyDraft(null);
    else setPolyDraft(polyDraft.slice(0, -1));
  };

  const dragging = drag?.moved ? drag : null;
  /** 复活点：库里的世界坐标 → Tiled 口径；拖动中就画在手下的位置 */
  const reviveOrigin = detail.revivePoint ? tiledPointOf(detail.revivePoint) : null;
  const reviveAt = reviveOrigin ? (dragging && !dragging.subject ? dragging.at : reviveOrigin) : null;

  return (
    <div
      className="relative mx-auto w-full overflow-hidden rounded-xl border border-line bg-surface-0"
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
        onContextMenu={onCanvasContextMenu}
        onPointerCancel={() => {
          setDraft(null);
          setDrag(null);
          setPolyCursor(null);
          setPan(null);
          setAreaDrag(null);
          setResizeDrag(null);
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

        {/* 碰撞多边形（服务端 map_collisions）：垫在最底层，只给轮廓 —— 填充会糊住底图，
            反而看不出刷怪区压在什么地形上。查看模式下点开可改；collision 模式下顶点可拖、
            边可双击插点、顶点可双击删除（多边形本体不接事件，防拖顶点时误开表单） */}
        {visible.collision &&
          collisionBoxes.map((box) => {
            const tiled = tiledPointsOf(box);
            const active = box.id === selectedCollisionId;
            const draggingVertex = vertexDrag?.box.id === box.id ? vertexDrag : null;
            // 拖动中的顶点实时跟手：只动被抓住的那一个，其余照旧
            const shown = draggingVertex ? tiled.map((p, i) => (i === draggingVertex.index ? draggingVertex.at : p)) : tiled;
            const strokeColor = box.fullyOutside ? COLOR.outside : COLOR.collision;
            return (
              <g key={`collision-${box.id}`}>
                <polygon
                  points={shown.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill={COLOR.collision}
                  fillOpacity={active ? 0.3 : 0.16}
                  stroke={strokeColor}
                  strokeOpacity={0.65}
                  strokeWidth={active ? 2.5 : 1}
                  strokeDasharray={box.fullyOutside ? `${labelSize * 0.3} ${labelSize * 0.2}` : undefined}
                  vectorEffect="non-scaling-stroke"
                  className={mode === "view" ? "cursor-pointer" : undefined}
                  pointerEvents={editing ? "none" : undefined}
                  onClick={() => onPickCollision?.(box)}
                >
                  <title>{`碰撞多边形 #${box.id}\n${box.points.length} 个顶点${box.fullyOutside ? "\n⚠ 整块落在地图外，画面上看不到它（四面围墙允许超出，但这种是数据错误）" : ""}`}</title>
                </polygon>
                {mode === "collision" ? (
                  <>
                    {/* 边命中层（透明粗线）：双击在边上插一个顶点 */}
                    {tiled.map((p, i) => {
                      const q = tiled[(i + 1) % tiled.length];
                      return (
                        <line
                          key={`edge-${box.id}-${i}`}
                          x1={p.x}
                          y1={p.y}
                          x2={q.x}
                          y2={q.y}
                          stroke="transparent"
                          strokeWidth={Math.max(dotRadius, labelSize)}
                          pointerEvents="stroke"
                          style={{ cursor: "copy" }}
                          onDoubleClick={() => onInsertCollisionVertex?.(box, i)}
                        >
                          <title>{`边 ${i + 1}→${(i + 1) % tiled.length + 1}（双击在中点插一个顶点）`}</title>
                        </line>
                      );
                    })}
                    {/* 顶点手柄：拖动挪位置，双击删除（≤3 点时禁删 —— 封闭保底） */}
                    {tiled.map((p, i) => (
                      <circle
                        key={`vertex-${box.id}-${i}`}
                        cx={shown[i].x}
                        cy={shown[i].y}
                        r={dotRadius * 0.6}
                        fill={COLOR.collision}
                        fillOpacity={0.9}
                        stroke="var(--color-surface-0)"
                        strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                        className="cursor-move"
                        onPointerDown={(event) => startVertexDrag(event, box, i, p)}
                        onDoubleClick={() => {
                          if (tiled.length > 3) onDeleteCollisionVertex?.(box, i);
                        }}
                      >
                        <title>{`顶点 ${i + 1} (${box.points[i][0]}, ${box.points[i][1]})\n拖动挪位置${tiled.length > 3 ? " · 双击删除" : "（保底 3 点，不可删）"}`}</title>
                      </circle>
                    ))}
                  </>
                ) : null}
              </g>
            );
          })}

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
            // 标签主体（编号 + 名称 + 等级 + 编号括注）与数量段 —— 无论区域多窄都画在框上（#1173）
            const whoText = `#${area.id} ${area.monsterLabel}${levelText}（${area.monsterKey}）`;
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

        {/* 传送点（服务端 map_teleports，#1472）：点 = 打开编辑；`teleport` 模式下拖动 = 松手即保存（#1535，与 NPC 同口径） */}
        {visible.teleport &&
          detail.teleports.map((row) => {
            const origin = tiledPointOf({ cx: row.x, cy: row.y });
            const moving = dragging?.subject?.kind === "teleport" && dragging.subject.teleport.id === row.id;
            const at = moving ? dragging!.at : origin;
            return (
              <PointDot
                key={`teleport-${row.id}`}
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

        {/* 点绘预览（collision 模式）：已点顶点连成折线 + 光标预览线。
            点够 3 个后第一个点亮成「可闭合」的圈 —— 点它附近就封闭（用户口径） */}
        {polyDraft && polyDraft.length > 0 ? (
          <g pointerEvents="none">
            <polyline
              points={polyDraft.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke={COLOR.collision}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
            {polyCursor && mode === "collision" ? (
              <line
                x1={polyDraft[polyDraft.length - 1].x}
                y1={polyDraft[polyDraft.length - 1].y}
                x2={polyCursor.x}
                y2={polyCursor.y}
                stroke={COLOR.collision}
                strokeOpacity={0.5}
                strokeWidth={1.5}
                strokeDasharray={`${labelSize * 0.35} ${labelSize * 0.25}`}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {polyDraft.map((p, i) => (
              <circle key={`poly-draft-${i}`} cx={p.x} cy={p.y} r={dotRadius * 0.5} fill={COLOR.collision} />
            ))}
            {polyDraft.length >= 3 ? (
              <>
                <circle
                  cx={polyDraft[0].x}
                  cy={polyDraft[0].y}
                  r={closeRadius}
                  fill={COLOR.collision}
                  fillOpacity={0.25}
                  stroke={COLOR.collision}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={polyDraft[0].x}
                  y={polyDraft[0].y - closeRadius - labelSize * 0.4}
                  textAnchor="middle"
                  fontSize={labelSize}
                  fill="var(--color-ink-1)"
                  stroke="var(--color-surface-0)"
                  strokeWidth={labelSize / 22}
                  paintOrder="stroke"
                >
                  {`点这里闭合（已 ${polyDraft.length} 点）`}
                </text>
              </>
            ) : (
              <text
                x={polyDraft[0].x}
                y={polyDraft[0].y - labelSize * 0.8}
                textAnchor="middle"
                fontSize={labelSize * 0.9}
                fill="var(--color-ink-1)"
                stroke="var(--color-surface-0)"
                strokeWidth={labelSize / 22}
                paintOrder="stroke"
              >
                {`再点 ${3 - polyDraft.length} 个点开始成面（右键撤销 · Esc 取消）`}
              </text>
            )}
          </g>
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
  teleport: { text: "点空白 = 在这里放一处传送点（再选模板与去向）· 拖已有标记 = 挪入口位置 · 点已有标记 = 打开表单 · Esc 取消", color: "var(--color-gold-hi)" },
  collision: {
    text: "连续点击加顶点 · 点第一个点（≥3 点）封闭 · 拖顶点挪位 · 双击边插点 / 双击顶点删点 · 右键撤销 · Esc 取消",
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

/**
 * 世界坐标的碰撞多边形 → Tiled 口径的顶点序列（#1190）
 *
 * 与点的换算同一条式子（`y = -y`），只是成批做：画布渲染与顶点拖拽都吃这份。
 */
export function tiledPointsOf(box: { points: Array<readonly number[]> }): DrawPoint[] {
  return box.points.map((p) => ({ x: p[0], y: -p[1] }));
}

/** Tiled 口径的顶点序列 → 提交给服务端的世界坐标 `[[x,y],...]`（#1190） */
export function worldPointsOf(points: DrawPoint[]): Array<[number, number]> {
  return points.map((p) => [round2(p.x), round2(-p.y)]);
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

