import { mountPrefab, loadFrameAsync, placeNode, scaleNode, clearGraphics, npcLabelStyle } from "../../helpers/parts/dialog-primitives";
import { Color, EventMouse, EventTouch, Graphics, isValid, Label, Node, Prefab, Rect, Size, TiledMapAsset, UITransform, Vec2, Vec3 } from "cc";
import { mapSrcOf, maps, monsterLabelOf, monsterResource, monsterRuntime } from "../../../configs/game-config";
import { mapPixelSizeFromTmx } from "../../utils/map/tmxPixelSize";
import { previewOpenDecision } from "../../utils/map/previewOpen";
import { npcs } from "../../../configs/game-config";
import { mapPreviewImage } from "../../../configs/hudLayout";
import { smallMapConfig } from "../../../configs/smallMap";
import { getText } from "../../../configs/texts";
import { T } from "../../../configs/tokens";
import AutoBattle from "../../core/AutoBattle";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import GameUiHelper, { SmallMapDot } from "../../helpers/GameUiHelper";
import MapPreviewBody from "./MapPreviewBody";
import { getMapWorldRect } from "../../utils/map/MapPointMath";
import { pickTeleportMark, type TeleportMark } from "../../utils/map/teleportHit";
import { useTeleport as useTeleportTarget } from "../../utils/map/teleportAction";
import { bindMousePress, getHitScreenPoint, getPointerButton, HAS_MOUSE, PointerButton } from "../../utils/input/Pointer";
import { layoutNpcLabels, type NpcLabelPlacement } from "../../utils/layout/npcLabelLayout";
import { spawnAreaCornerSegments, spawnAreaLabelLines, type SpawnAreaSegment } from "../../utils/layout/spawnAreaMarks";
import { loadResourceAsync } from "../../utils/resource/ResourceLoader";
import type RoleDisplay from "../role/RoleDisplay";
import ToneButton from "../base/ToneButton";
import { bindRootCloseButton, mountDialogRoot } from "../shell/dialog-kit";
import CombatChannel, { type MinimapTeleportResultFrame } from "../../utils/net/CombatChannel";

/** 拖拽阈值（UI 像素）：按下后位移超过它才算拖拽平移，轻微抖动仍按点击处理 */
const DRAG_THRESHOLD = 6;
/** 等待服务端瞬移裁决的超时（毫秒）；超时当作「当前无法传送」，客户端不落地 */
const MINIMAP_TELEPORT_TIMEOUT_MS = 3000;

/**
 * 小地图弹窗的绘制样式（#1865 内联，原 configs/layout/dialogs/world.ts mapPreviewDialogLayout；
 * prefab 承载静态件，这些是运行时往 prefab 图层里画的动态件口径 —— 飘字 / 标记同一待遇）
 */
/** 路线指示线样式（白点状线，单位 = 预览区像素） */
const ROUTE_STYLE = { color: T.text[1], dotRadius: 2.5, dotGap: 12, endDotRadius: 7 };
/** 预览图上的标记样式（NPC 白点 / 传送点 / 刷怪区名称与角标） */
const MARKER_STYLE = {
  /** NPC 名称模板（{name} 换成 npcs 表的 label，#1489 用户拍板显示真名） */
  npcLabelFormat: "{name}",
  /** 名称文字框尺寸上限（宽按字数收窄 ——「BOSS地图1号」9 字 × 12 ≈ 108） */
  labelSize: Size.ZERO.clone().set(160, 18),
  /** NPC / 传送点白点半径（屏幕上恒定 —— 随 zoom 逆缩放） */
  npcDotRadius: 3,
  npcDotColor: Color.WHITE,
  /** NPC 名称文字颜色与字号（#1506 字号缩小 16 → 12；屏幕口径，放大地图不会把字吹大） */
  npcLabelColor: T.ember[2],
  npcLabelFontSize: 12,
  /** 名称深色描边（预览底图有亮有暗，加描边后任何底图都读得清 —— 同 tip-fx TIPS.outline 口径） */
  npcLabelOutline: { width: 2, color: T.surface[0] },
  /** 名称与白点的间距（文字底边到白点边缘） */
  npcLabelGap: 2,
  /** 传送点（#1541 用户口径「绿的文字和白色的点」）：白点 + 绿字，一眼分清「哪个能换图」 */
  teleportDotRadius: 3,
  teleportDotColor: Color.WHITE,
  teleportLabelColor: T.jade,
  teleportLabelFontSize: 12,
  /** 点击命中半径（屏幕像素）：白点半径的 4 倍；放大后按 1/zoom 折算，屏幕上恒为这 12px */
  teleportHitRadius: 12,
  /** 走近判定距离（世界像素）：与 MapObjectSpawner.POINT_INTERACT_RADIUS 同值（120），
   *  改一处必须同步另一处（守点 test-map-teleports.cjs 比对） */
  teleportNearRadius: 120,
  /** 刷怪区名称文字颜色与字号、行高（两行：区域名 + 等级，单行高度） */
  monsterLabelColor: T.gold[4],
  monsterLabelFontSize: 12,
  monsterLabelLineHeight: 14,
  /** 等级文案模板（{level} 换成该区怪物的 level；key 在 texts.ts） */
  monsterLevelKey: "map_preview_monster_level",
  /** 刷怪区四角角标（#1778）：手臂长度与线宽都是屏幕像素，画时按 1/zoom 折算；不连边（底图满幅） */
  spawnCornerArm: 10,
  spawnCornerWidth: 1.5,
  spawnCornerColor: T.gold[4],
};

/**
 * 小地图弹窗（当前地图的整图预览）
 * 打开方式：Tab 键开关（Game 全局监听转发）或点击右上角小地图的地图区域（见 components/hud/SmallMap，
 * 本类只负责弹窗本身）；弹窗内「世界地图」按钮（prefab 烘的 ToneButton，#1845）开世界地图总览（M 键同一条路）
 * 预览图为当前地图文件夹下的 preview.jpg（取图见 configs/images.mapPreviewImage（#1907 迁入）），
 * **按图片自身比例**等比缩放（contain）后居中放进内容区的最大框（#1490：铺满固定框会把图横拉竖压）;
 * 本体的静态件（底板 + 关闭键 + 预览图 + 路线/点位/标记三层 + 提示行）来自
 * `ui/features/map-preview/MapPreviewDialog.prefab`（`MapPreviewBody` 组件，Game 场景注入），根即整窗；
 * 点击按「预览区 ↔ 地图像素范围」的等比映射换算成世界坐标：
 * - 左键：委托 AutoBattle.requestMoveTo 自动寻路走过去（玩家手动移动即打断，到达/放弃有提示）
 * - 右键：本地吸附到最近可站立格后请求服务端裁决落点，收到 ok 才传送（setWorldPositionByTransfer，
 *   与复活传送同一套入口）；吸附失败或服务端判落点在碰撞体内 / 出图一律拒绝，绝不带人进墙
 * 预览图上只画角色点（颜色/半径口径沿用 configs/smallMap，刷新频率同 refreshInterval）；
 * 怪物红点只在常驻小地图 HUD（SmallMap）里显示，弹窗不画（用户口径）。
 * 自动寻路期间还会画出路线指示线（角色 → A* 剩余路点 → 目标，与大地图、常驻小地图同一处路线，样式见 layout.route）
 * 另有**静态文字标记层**（开窗时按地图对象组一次性生成，几何见 layout.marker）：
 * - 每个 NPC 一个白点，白点**正上方**显示该 NPC 的真名（`npcs` 表 `label`，与世界场景头顶同一来源；
 *   #1489 起不再统一叫「传送官」；#1506 起一个点一个名字、小字贴点上方，不做避让排版）
 * - 每个传送点一个白点 + 正上方**绿色**名字（#1541 用户口径「绿的文字和白色的点」）：
 *   点中它 = 用这扇门 —— 已走近（120px）直接换图，没走近先自动走过去、进圈再换；
 *   落点取放置行的 `toX / toY`（见 `useTeleport`）
 * - 每个刷怪区中心显示该区怪物名称
 *
 * **缩放与拖拽（#1506）**：滚轮以指针为锚缩放（1~4 倍）、按住拖动平移，视口由 Mask 裁剪；
 * 白点 / 角色点 / 名字在屏幕上**尺寸恒定**（随 zoom 逆缩放），只有底图放大 ——
 * 点距因此拉开，这就是「不用再为名字太密做排版」的根据。手势与点击判定的分工见 bindViewportInteraction。
 *
 * 弹窗由 SmallMap 持有并驱动 update（内部按刷新间隔节流）；关闭按钮销毁节点，引用失效自动清理，可反复打开
 */
/** 本体挂载结果（#2213：prefab 唯一来源，缺件直接 fail-fast，无降级句柄） */
type BodyMount = {
  view: MapPreviewBody;
  /** 裁剪视口（预览图的父节点；点击/滚轮/拖拽都绑它） */
  viewport: Node;
  preview: Node;
  route: Graphics;
  dots: Graphics;
  markers: Node;
};

export default class MapPreviewDialog {
  /** 弹窗节点（open 时创建，关闭后失效，重开重建） */
  private dialog: Node | null = null;
  /**
   * 只读预览的目标图 id（#2053：世界地图点节点进来）
   *
   * 空串 = 当前图的可交互预览（原行为）；非空 = 看别的图 —— 人不在那张图，
   * 只显示预览图 + 快照标记，不画实时点位、不接受寻路 / 传送。
   */
  private previewMapId = "";
  /** 只读预览目标图的整图像素矩形（TMX 头解析；没拿到就不画标记，不猜尺寸） */
  private previewBounds: Rect | null = null;
  /** 主角（角色黑点数据来源；右键传送的执行者） */
  private roleDisplay: RoleDisplay;
  /** 「世界地图」按钮回调（SmallMap 注入：开世界地图总览；M 键同一条路。未注入时按钮无动作） */
  private onOpenWorldMap: (() => void) | null = null;
  /** 本体组件（缩放/平移状态的持有者；prefab 未注入时为 null = 降级，不支持缩放） */
  private body: MapPreviewBody | null = null;
  /** 预览图节点（贴图装载、点击换算的载体） */
  private preview: Node | null = null;
  /** 静态标记层（NPC 白点/名称、传送点白点/绿字、刷怪区名称；预览区尺寸变了要按新尺寸重建） */
  private markerLayer: Node | null = null;
  /**
   * 本图全部门的标记（预览图局部坐标 + 世界坐标 + 换图参数，#1541）
   *
   * 只在 `buildMarkers` 里重建（开窗 / 缩放 / 换尺寸都走它），点击命中直接查这份 ——
   * 与画出来的白点同一份坐标，不会出现「看得见却点不中」。
   */
  private teleportMarks: TeleportMark[] = [];
  /** 点位绘制层（预览图的子节点，盖在图上） */
  private dotsGraphics: Graphics | null = null;
  /** 路线指示线绘制层（预览图的子节点；在点位层之下，自动寻路期间画） */
  private routeGraphics: Graphics | null = null;
  /** 路线当前是否已画出（无路线时据此决定是否要清空绘制层） */
  private routeDrawn = false;
  /** 静态白点 / 刷怪区角标的绘制数据（markerLayer 缺省时与角色点合绘进 dotsLayer） */
  private staticDots: SmallMapDot[] = [];
  private cornerSegments: SpawnAreaSegment[] = [];
  private cornerStroke = 0;
  /** 运行时实例化的标记文字节点（重建只清这些，不误删 preview 下的 route / dots 层） */
  private markerLabels: Node[] = [];
  /** 静态白点 / 角标画在哪张 Graphics 上（有 markerLayer 用它自己的，否则复用 dotsLayer） */
  private markerGraphics: Graphics | null = null;
  /** 上次点位重绘时间戳 */
  private lastRefreshAt = 0;
  /** 正在等服务端裁决的瞬移（seq 对不上就是过期回执；只留一条，绝不先落地） */
  private pendingTeleport: { seq: number; mapId: string } | null = null;
  /** 裁决超时定时器（防服务端无回执时一直卡着） */
  private teleportTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(roleDisplay: RoleDisplay, onOpenWorldMap?: () => void) {
    this.roleDisplay = roleDisplay;
    this.onOpenWorldMap = onOpenWorldMap ?? null;
    CombatChannel.onMinimapTeleportResult = (frame) => this.onTeleportResult(frame);
  }

  /** 弹窗是否开着（Tab 键开关的判据；strict isValid 把已标记销毁的也算关着） */
  isOpen() {
    return !!(this.dialog && isValid(this.dialog, true));
  }

  /** 关闭弹窗（Tab 键再按一次走这里；销毁节点即清理，重开重建） */
  close() {
    if (this.dialog && isValid(this.dialog, true)) this.dialog.destroy();
    this.dialog = null;
    this.previewMapId = "";
    this.previewBounds = null;
    this.body = null;
    this.preview = null;
    this.routeGraphics = null;
    this.dotsGraphics = null;
    this.markerLayer = null;
    this.teleportMarks = [];
    this.routeDrawn = false;
    this.staticDots = [];
    this.cornerSegments = [];
    this.markerLabels = [];
    this.markerGraphics = null;
  }

  /**
   * 打开弹窗（已打开时跳过）
   *
   * @param mapId 只读预览的目标图 id（#2053）。缺省 / 等于当前图 = 原来的可交互预览。
   *   非当前图时人不在那张图上，实时点位 / 寻路 / 传送全部不适用，只看图 + 快照标记。
   */
  open(mapId?: string) {
    // 带目标图进来时，旧弹窗可能还开着（从它里面的「世界地图」按钮转进总览再点节点）：
    // 必须先关再建，否则「已打开就跳过」会把目标图吞掉，看到的还是当前图（#2053 回归）
    if (previewOpenDecision(!!this.dialog && isValid(this.dialog, true), mapId) === "reopen") this.close();
    if (this.dialog && isValid(this.dialog, true)) return;
    const role = StorageManager.findOnlineRole();
    const currentMapId = role ? role.onMap : "";
    // 目标图就是当前图（或没指定）→ 交互模式；别的图 → 只读预览
    this.previewMapId = mapId && mapId !== currentMapId ? mapId : "";
    this.previewBounds = null;
    // 本体（视口 + 预览图 + 三层绘制层 + 提示行）即整窗：唯一来源是 prefab（#2213），缺件直接抛错
    const mount = this.mountBody();
    const dialog = mount.view.node;
    this.dialog = dialog;
    this.body = mount.view;
    this.preview = mount.preview;
    this.routeGraphics = mount.route;
    this.dotsGraphics = mount.dots;
    this.markerLayer = mount.markers;
    // 新版 prefab 删了独立 small_map_markers：静态白点 / 角标合绘进 dotsLayer，标签挂 preview
    this.markerGraphics = mount.view.markerLayer ? (mount.markers.getComponent(Graphics) ?? mount.dots) : mount.dots;
    this.routeDrawn = false;
    // 整窗输入独占 / 关闭广播 / 点谁谁置顶 / 登记进 UI 层（不再套 DialogHost / DialogFrame 壳）
    mountDialogRoot(dialog, () => this.close());
    bindRootCloseButton(mount.view.closeButton!, dialog);
    this.buildMarkers(mount.markers);
    // 只读预览：装载目标图的 TMX 头拿整图像素范围，拿到后重建标记（没有就不画，不猜尺寸）
    if (this.previewMapId) void this.loadPreviewBounds(this.previewMapId, mount);
    // 「世界地图」入口（#1845）：prefab 烘的 ToneButton，回调由 SmallMap 注入（M 键同一条路）
    const worldButton = mount.view.worldMapButton?.getComponent(ToneButton);
    if (worldButton) worldButton.onTap(() => this.onOpenWorldMap?.(), this);
    // 装载预览图：加载完按图比例定尺寸（层跟着走），再按新尺寸重建静态标记
    this.loadPreviewImage(this.previewMapId || currentMapId, mount);
    this.bindViewportInteraction(mount.viewport);
  }

  /**
   * 只读预览：读目标图 TMX 头拿整图像素范围（#2053）
   *
   * 与预览图并行加载；回调里判「弹窗已关 / 已经换成别的图」——异步回来时不能把旧图的
   * 尺寸画到新图上。失败只静默不画标记（标记缺失比点位错位轻）。
   */
  private async loadPreviewBounds(mapId: string, mount: BodyMount) {
    try {
      const asset = await loadResourceAsync<TiledMapAsset>(mapSrcOf(mapId), TiledMapAsset);
      const size = mapPixelSizeFromTmx(asset.tmxXmlStr);
      if (this.previewMapId !== mapId || this.preview !== mount.preview || !isValid(mount.preview, true)) return;
      if (!size) return;
      this.previewBounds = new Rect(0, -size.height, size.width, size.height);
      this.rebuildMarkers();
    } catch {
      /* 静默：TMX 缺 / 坏 → 只显示预览大图，不画标记 */
    }
  }

  /**
   * 挂载弹窗本体（#2213）：只走 prefab 一条路径，prefab 根即整窗
   *
   * prefab 由 Game 场景静态注入（`Game.mapPreviewDialogPrefab` → `MapPreviewBody.setPrefab`）。
   * 未注入或 `@property` 引用残缺直接抛错，只列真正缺的字段 —— 半套 prefab 比没有更难查。
   */
  private mountBody(): BodyMount {
    const prefab = MapPreviewBody.getPrefab();
    if (!prefab) {
      throw new Error("MapPreviewDialog.prefab 未注入：请确认 Game 场景的 mapPreviewDialogPrefab 字段已绑定（#1490/#2213）");
    }
    const body = mountPrefab(prefab);
    const view = body.getComponent(MapPreviewBody);
    const missing = view ? view.missingRefs() : MapPreviewBody.contractFields.slice();
    if (!view || missing.length > 0) {
      body.destroy();
      throw new Error(
        `MapPreviewDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 MapPreviewBody 的 @property`
        + "（closeButton 拖 DialogCloseButton 里的 cc.Button；markerLayer 可留空）",
      );
    }
    view.setHint(getText(this.previewMapId ? "map_preview_readonly_hint" : "map_preview_hint"));
    // 视图变了（缩放/平移/首次装图）：标记按新缩放重建、动态点位下一帧立即重绘
    view.onViewChanged = () => this.onViewChanged();
    return {
      view,
      viewport: view.viewport!,
      preview: view.preview!,
      route: view.routeLayer!,
      dots: view.dotsLayer!,
      // 独立标记层删掉时，标签直接挂 preview（与 small_map_dots 同在 map_preview 下，同坐标系）
      markers: view.markerLayer ?? view.preview!,
    };
  }

  /** 每帧驱动（由 SmallMap.update 带动，内部按刷新间隔节流）：只重绘预览图上的角色点 */
  update() {
    const dialog = this.dialog;
    // 只读预览别的图：人不在那张图，实时点位与路线一律不画
    if (this.previewMapId) return;
    if (!dialog || !isValid(dialog, true) || !this.dotsGraphics) return;
    const now = Date.now();
    if (now - this.lastRefreshAt < smallMapConfig.refreshInterval) return;
    this.lastRefreshAt = now;
    const rolePosition = this.roleDisplay?.getWorldPosition();
    const transform = this.dotsGraphics.node.getComponent(UITransform);
    if (!rolePosition || !transform) return;
    // 世界坐标 -> 预览图本地坐标：地图像素范围等比映射到预览区，范围外夹到边缘
    const toPreview = this.createPreviewMapper(this.dotsGraphics.node);
    if (!toPreview) return;
    // 点位半径按缩放逆缩放（#1506）：预览图被放大 zoom 倍，半径除以 zoom 后屏幕上仍是配置值。
    // 弹窗只画角色点；怪物红点只在常驻小地图 HUD（SmallMap）里显示，这里不再遍历 MonsterManager。
    const zoom = this.currentZoom();
    const roleDot: SmallMapDot = {
      ...toPreview(rolePosition.x, rolePosition.y),
      color: smallMapConfig.roleDotColor,
      radius: smallMapConfig.roleDotRadius / zoom,
    };
    if (this.markerGraphics === this.dotsGraphics) {
      // 新版 prefab 无独立标记层：drawSmallMapDots 会 clear，必须把静态白点、角标与角色点一起重绘
      this.paintMarkers([roleDot]);
    } else {
      GameUiHelper.drawSmallMapDots(this.dotsGraphics, [roleDot]);
    }
    this.updateRoute(toPreview, rolePosition);
  }

  /** 把静态白点 / 刷怪区角标（及合绘模式下的额外点位，如角色点）画到 markerGraphics 上 */
  private paintMarkers(extraDots: SmallMapDot[] = []): void {
    const graphics = this.markerGraphics;
    if (!graphics || !isValid(graphics.node)) return;
    GameUiHelper.drawSmallMapDots(graphics, this.staticDots.concat(extraDots));
    GameUiHelper.drawSpawnAreaCorners(graphics, this.cornerSegments, MARKER_STYLE.spawnCornerColor, this.cornerStroke);
  }

  /**
   * 重绘路线指示线（自动寻路期间）：起点为角色黑点，之后依次是 A* 剩余路点与目标点
   * 与点位共用 createPreviewMapper（同一口径），因此路线与点位/底图严格对齐；
   * 超出地图范围的点由换算器夹到边缘，线不会画出预览区
   */
  private updateRoute(toPreview: (worldX: number, worldY: number) => Vec2, rolePosition: Vec3) {
    const graphics = this.routeGraphics;
    if (!graphics || !isValid(graphics.node)) return;
    const route = AutoBattle.getRoutePoints();
    if (route.length === 0) {
      // 无路线（到达/被打断/已进入范围）：立刻清空，避免残线留在图上
      if (this.routeDrawn) {
        clearGraphics(graphics);
        this.routeDrawn = false;
      }
      return;
    }
    const points: Vec2[] = [toPreview(rolePosition.x, rolePosition.y)];
    route.forEach((point) => points.push(toPreview(point.x, point.y)));
    const style = ROUTE_STYLE;
    GameUiHelper.drawRouteLine(graphics, points, {
      color: style.color,
      dotRadius: style.dotRadius,
      dotGap: style.dotGap,
      endDotRadius: style.endDotRadius,
    });
    this.routeDrawn = true;
  }

  /**
   * 世界坐标 -> 预览图本地坐标的**投影**（以传入节点的中心为原点，尺寸取该节点内容尺寸）
   *
   * 地图像素范围等比映射到预览区，范围外夹到 0~1（点落在边缘）；
   * 地图未就绪 / 尺寸为 0 时返回 null（调用方跳过本次绘制）。
   *
   * `scaleX / scaleY` = 世界单位 → 预览区像素的比例：刷怪区要画**框**（世界坐标的 `w × h`），
   * 只拿到 `at()` 的话就得再猜一次比例 —— 把比例和换算放在同一处，框和点永远不会错位。
   */
  private createPreviewProjection(node: Node): { at: (worldX: number, worldY: number) => Vec2; scaleX: number; scaleY: number } | null {
    const transform = node.getComponent(UITransform);
    if (!transform) return null;
    const size = transform.contentSize;
    if (size.width <= 0 || size.height <= 0) return null;
    // 只读预览用目标图 TMX 头算出的矩形；当前图仍走已加载的 TiledMap（同一口径：左上角原点、y 向下为负）
    const bounds = this.previewMapId ? this.previewBounds : (() => {
      const map = AutoBattle.getMapNode();
      return map ? getMapWorldRect(map) : null;
    })();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      at: (worldX: number, worldY: number): Vec2 => {
        const ratioX = Math.min(1, Math.max(0, (worldX - bounds.x) / bounds.width));
        const ratioY = Math.min(1, Math.max(0, (worldY - bounds.y) / bounds.height));
        return Vec2.ZERO.clone().set((ratioX - 0.5) * size.width, (ratioY - 0.5) * size.height);
      },
      scaleX: bounds.width > 0 ? size.width / bounds.width : 0,
      scaleY: bounds.height > 0 ? size.height / bounds.height : 0,
    };
  }

  /**
   * 只要「世界坐标 → 预览区局部坐标」这一个人函数时的薄包装（点位 / 路线 / 点击命中都用它）
   *
   * 框（刷怪区）需要比例，走 `createPreviewProjection`；两者是同一份换算，不会漂。
   */
  private createPreviewMapper(node: Node): ((worldX: number, worldY: number) => Vec2) | null {
    return this.createPreviewProjection(node)?.at ?? null;
  }

  /**
   * 生成预览图上的静态标记（开窗时 + 视图缩放变化时重建）
   * - NPC：白点画在标记层的 Graphics 上，名称文字贴在白点**正上方**（一个点一个名字）
   * - 传送点：同样一个白点 + 正上方名字，只是名字用**绿色**（#1541 用户口径「绿的文字和白色的点」）
   * - 刷怪区（#1778）：四个 L 形角标标出这块地的范围，区域中心两行字 = 区域名 / 怪物等级
   *   （怪物编号没有配置的跳过，与刷怪生成同一套判据）
   *
   * 数据来源是**服务端快照**（`maps` 的 `npcs` / `teleports` / `spawnAreas`，#672 / #667 / #1502）：
   * 后台把 NPC 或门挪个位置，这张小地图上的点跟着动；从 TMX 读则永远停在美术同学最后一次导出时的位置。
   * 坐标是世界坐标，`toPreview` 直接吃 —— 不再经过 `mapPointToWorld` 那次 y 取反。
   * 坐标一律走 createPreviewMapper（与动态点同一口径），因此标记与红点/黑点位置永远对得上。
   *
   * **逆缩放（#1506）**：预览图被放大 zoom 倍，白点半径要除以 zoom、名称节点要 `scale = 1/zoom`，
   * 屏幕上才是配置里那个大小 —— 放大地图只拉开点距，字不会跟着吹大（否则放大等于没放大）。
   * 名称节点世界缩放正好抵消成 1，所以它的文字尺寸与节点尺寸直接用屏幕口径的配置值。
   *
   * 传送点的白点坐标同时存进 `teleportMarks`（点击命中查这份，#1541）—— 与画出来的是同一份坐标。
   */
  /**
   * 实例化一枚烘好的标记文字（#2213）：只写 string、摆位与逆缩放；
   * 字号 / 颜色 / 描边 / 行高全在对应 prefab，运行时不再 createText 现拼。
   */
  private addMarkerLabel(host: Node, prefab: Prefab, text: string, x: number, y: number, zoom: number, key: string): void {
    const node = mountPrefab(prefab);
    node.name = key;
    const label = node.getComponent(Label);
    if (!label) throw new Error(`[map-preview] 标记文字 prefab 没有 Label 组件：${prefab.name}`);
    label.string = text;
    placeNode(node, x, y, 0);
    // 父层被放大 zoom 倍，标签缩回 1/zoom → 屏幕上字号恒定（几何是数据驱动，不是静态样式）
    scaleNode(node, 1 / zoom, 1 / zoom, 1);
    host.addChild(node);
    this.markerLabels.push(node);
  }

  private buildMarkers(markerLayer: Node) {
    const projection = this.createPreviewProjection(markerLayer);
    if (!projection) return;
    const toPreview = projection.at;
    // 只读预览读目标图的快照配置；当前图仍读 AutoBattle 的当前 id（#2053）
    const config = maps.get(this.previewMapId || AutoBattle.getMapId());
    if (!config) return;
    const marker = MARKER_STYLE;
    const zoom = this.currentZoom();
    const dots: SmallMapDot[] = [];
    /** 一个标记 = 白点 + 贴点正上方的名字（NPC 与传送点共用一套几何，只有颜色/字号不同） */
    type MarkerItem = { key: string; label: string; x: number; y: number };
    const npcMarkers: MarkerItem[] = [];
    // NPC 白点 + 名称（#1489：每个 NPC 显示自己的真名，模板见 marker.npcLabelFormat ——
    // `npcs.get` 只做存在性判据，表里没有的跳过，与 MapObjectSpawner 一致）
    config.npcs.forEach((point) => {
      const npc = npcs.get(point.npcId);
      if (!npc) return;
      const local = toPreview(point.x, point.y);
      dots.push({ x: local.x, y: local.y, color: marker.npcDotColor, radius: marker.npcDotRadius / zoom });
      npcMarkers.push({ key: `npc_name_${point.npcId}`, label: npc.label, x: local.x, y: local.y });
    });
    // 传送点（#1541）：白点 + 绿色名称。`src` 为空的门**既不画也不进命中表** ——
    // 与 MapObjectSpawner 同一判据（没有素材的门在世界上也不存在），看不见的门不该能被点中。
    const teleportMarkers: MarkerItem[] = [];
    this.teleportMarks = [];
    config.teleports.forEach((point) => {
      if (!point.src) return;
      const local = toPreview(point.x, point.y);
      dots.push({ x: local.x, y: local.y, color: marker.teleportDotColor, radius: marker.teleportDotRadius / zoom });
      // 显示名空着就用配置里的兜底模板（带 id，运营一眼能认出「哪个空名字的门」）
      const label = point.label || getText("map_preview_teleport_fallback", { id: `${point.id}` });
      teleportMarkers.push({ key: `teleport_name_${point.id}`, label, x: local.x, y: local.y });
      this.teleportMarks.push({
        id: point.id,
        label,
        wx: point.x,
        wy: point.y,
        x: local.x,
        y: local.y,
        toMapId: point.toMapId,
        toX: point.toX,
        toY: point.toY,
      });
    });
    /**
     * 画一批「白点正上方的名字」（NPC 与传送点共用）
     *
     * 定位（#1506）：一个点一个名字、居中贴白点正上方，**不做避让** —— 挤不挤交给缩放解决。
     * 几何口径与单测共用一份纯函数，见 ui/utils/layout/npcLabelLayout.ts
     */
    const view = this.body;
    if (!view) throw new Error("[map-preview] MapPreviewBody 未挂载，标记无法重建（#2213）");
    const drawNames = (items: MarkerItem[], prefab: Prefab, textSize: number) => {
      const placements: NpcLabelPlacement[] = layoutNpcLabels(
        items.map((item) => ({ x: item.x, y: item.y, label: item.label })),
        marker.npcLabelFormat,
        npcLabelStyle({
          textSize,
          boxWidth: marker.labelSize.width,
          boxHeight: marker.labelSize.height,
          dotRadius: marker.npcDotRadius,
          gap: marker.npcLabelGap,
          outlineWidth: marker.npcLabelOutline.width,
          zoom,
        }),
      );
      placements.forEach((placement, index) => {
        this.addMarkerLabel(markerLayer, prefab, placement.text, placement.x, placement.y, zoom, items[index].key);
      });
    };
    if (!this.markerGraphics) throw new Error("[map-preview] 标记点 / 角标缺少 Graphics（应由 prefab 烘入，#2213）");
    this.staticDots = dots;
    drawNames(npcMarkers, view.npcLabelPrefab!, marker.npcLabelFontSize);
    drawNames(teleportMarkers, view.teleportLabelPrefab!, marker.teleportLabelFontSize);
    /**
     * 刷怪区（#1778）：四个 L 形角标 + 中心两行字（区域名 / 怪物等级）
     *
     * 角标画在**同一张 Graphics** 上、且必须在 `drawSmallMapDots` 之后（它会 clear）；
     * 手臂长度与线宽按 `1 / zoom` 折算 —— 与白点半径同一口径，放大地图只拉开角标、不吹大它们。
     *
     * 区域框的世界尺寸 `w × h` 走投影给的比例换成预览区像素；框比图还大时比例照样成立，
     * 只是角标会落到预览区外（被 Mask 裁掉），与「区域本来就在图边」的观感一致。
     */
    const cornerSegments: SpawnAreaSegment[] = [];
    config.spawnAreas.forEach((area, index) => {
      if (!monsterResource.has(area.monsterKey)) return;
      const local = toPreview(area.cx, area.cy);
      cornerSegments.push(
        ...spawnAreaCornerSegments(
          { cx: local.x, cy: local.y, width: area.w * projection.scaleX, height: area.h * projection.scaleY },
          marker.spawnCornerArm / zoom,
        ),
      );
      // 等级取快照的怪物表（与怪物头顶同一个来源）；缺行按 0，`spawnAreaLabelLines` 会因此省掉第二行
      const lines = spawnAreaLabelLines(
        area.name,
        monsterLabelOf(area.monsterKey),
        monsterRuntime.get(area.monsterKey)?.level ?? 0,
        getText(MARKER_STYLE.monsterLevelKey),
      );
      if (lines.length === 0) return;
      // 两行共用一个 prefab：行高 / 颜色 / 字号已烘进 MapSpawnAreaLabel.prefab，这里只写文案与摆位
      this.addMarkerLabel(markerLayer, view.spawnAreaLabelPrefab!, lines.join("\n"), local.x, local.y, zoom, `monster_area_name_${area.monsterKey}_${index}`);
    });
    this.cornerSegments = cornerSegments;
    this.cornerStroke = marker.spawnCornerWidth / zoom;
    // 一次画完所有静态点 + 角标：合绘模式下角色点由 update 经 paintMarkers 一并带上
    this.paintMarkers();
  }

  /**
   * 装载预览图（`map/<资源目录>/preview/` 下的图片帧；失败只提示，弹窗仍可正常使用）
   *
   * 资源目录取快照 `src`（`mapSrcOf`，#1401）：派生图的 id 不是目录名（id `00001` / 目录 `40`）。
   *
   * 加载完先让本体按**图片自身比例**定尺寸（`fitContain` 到最大框），再按新尺寸重建静态标记 ——
   * 标记的坐标是「预览区局部坐标」，尺寸变了不重建就会错位。重建由 `applyFrame → resetView →
   * onViewChanged` 串起来（applyFrame 内部复位缩放，视图变化回调统一重建），这里不再重复调。
   */
  private loadPreviewImage(mapId: string, mount: BodyMount) {
    if (!mapId) return;
    loadFrameAsync(mapPreviewImage(mapSrcOf(mapId)))
      .then((frame) => {
        // 弹窗可能已被关闭甚至重开过：预览图已不是当初发起加载的那个节点就不再贴图（严格模式判据：当帧销毁也拦得住）
        if (this.preview !== mount.preview || !isValid(mount.preview, true)) return;
        mount.view.applyFrame(frame);
      })
      .catch(() => GameUiHelper.createErrorTip("map_preview_load_error_tip"));
  }

  /** 重建静态标记（预览区尺寸 / 缩放变化后重算；只清自己实例化的文字，不碰 route / dots 层） */
  private rebuildMarkers(): void {
    const layer = this.markerLayer;
    if (!layer || !isValid(layer, true)) return;
    for (const label of this.markerLabels) {
      if (isValid(label, true)) label.destroy();
    }
    this.markerLabels = [];
    this.staticDots = [];
    this.cornerSegments = [];
    clearGraphics(this.markerGraphics);
    // 先清命中表：`buildMarkers` 中途 return（地图还没就绪）时不至于留着上一次的坐标
    this.teleportMarks = [];
    this.buildMarkers(layer);
  }

  /** 当前缩放倍数（降级路径没有本体 → 恒 1，标记按原尺寸画） */
  private currentZoom(): number {
    const view = this.body;
    return view && isValid(view.node, true) ? view.getZoom() : 1;
  }

  /**
   * 视图（缩放/平移）变化：标记按新缩放重建（白点半径、名字尺寸都随 zoom 逆缩放），
   * 动态点位的节流计时清零，下一帧立即重绘（点半径也随缩放变）。
   */
  private onViewChanged(): void {
    this.rebuildMarkers();
    this.lastRefreshAt = 0;
  }

  /**
   * 绑定视口交互（#1506）：点击寻路 / 传送 + 滚轮缩放 + 拖拽平移
   *
   * 点击的优先级（#1541）：**先判传送点**（白点周围 12 屏幕像素内 = 点门，走近换图 / 走远先走过去），
   * 没点中门才按点地处理（左键寻路、右键瞬移）。命中半径很小，门口那一圈地面照旧能寻路。
   *
   * 为什么点击从预览图改绑视口：放大后预览图溢出视口的部分被 Mask 裁掉，若命中还挂在 preview 上，
   * 点标题栏 / 底部空白（视觉上没有图）也会落点；绑视口 + `toWorldPoint` 里「图外不响应」组合起来才准。
   *
   * 拖拽为什么走 touch 通道：鼠标环境引擎会把 MOUSE_* 模拟成 TOUCH_*（见 Pointer 的说明），
   * 一套代码触屏与桌面都能用；而节点上注册 MOUSE_MOVE 会吞掉全局指针追踪（光标样式、按住走路
   * 都会卡住，见 BagGridView 的长注释）。touch 通道还有「按下节点独占整段触摸」的语义，
   * 拖到视口外松手也能正常收尾（引擎会改判成 TOUCH_CANCEL 派发，所以两个都收）。
   */
  private bindViewportInteraction(viewport: Node) {
    /** 本次按压是否已算拖拽（超过阈值后置 true，直到下一次按下才清） */
    let dragged = false;
    /** 按下后累计的位移（判断阈值用；判过一次就不再累加） */
    let pressed = false;
    let accX = 0;
    let accY = 0;
    const handleClick = (button: PointerButton, screenPoint: Vec2) => {
      // 本次按压是拖拽：抬起只是收尾，不当点击（否则拖完地图就顺带寻路/传送一次）
      if (dragged) return;
      // 只读预览别的图（#2053）：人不在那张图上，点图既不寻路也不传送；缩放 / 拖拽照旧
      if (this.previewMapId) return;
      // 点中传送点：门优先于寻路（#1541）。只有左键走门的逻辑 —— 右键在既有口径里是
      // 「地图内原地瞬移」，把它的语义改成换图会让「右键点门口飞过去」变成换地图。
      if (button === "left") {
        const mark = this.pickTeleportAt(screenPoint);
        if (mark) {
          this.useTeleport(mark);
          return;
        }
      }
      const worldPoint = this.toWorldPoint(screenPoint);
      if (!worldPoint) return;
      if (button === "left") {
        if (!AutoBattle.requestMoveTo(worldPoint)) GameUiHelper.createTip("map_move_refuse_tip");
        return;
      }
      this.teleportTo(worldPoint);
    };
    viewport.on(
      Node.EventType.TOUCH_START,
      () => {
        pressed = true;
        dragged = false;
        accX = 0;
        accY = 0;
      },
      this,
    );
    viewport.on(
      Node.EventType.TOUCH_MOVE,
      (event: EventTouch) => {
        if (!pressed) return;
        const delta = event.getUIDelta();
        if (!dragged) {
          accX += delta.x;
          accY += delta.y;
          // 阈值内的抖动仍按点击处理（点一下地图不该让视图偏几像素）
          if (Math.sqrt(accX * accX + accY * accY) < DRAG_THRESHOLD) return;
          dragged = true;
        }
        const view = this.body;
        if (!view || !isValid(view.node, true)) return;
        view.panBy(delta.x, delta.y);
        event.propagationStopped = true;
      },
      this,
    );
    const endPress = () => {
      pressed = false;
    };
    viewport.on(Node.EventType.TOUCH_END, endPress, this);
    viewport.on(Node.EventType.TOUCH_CANCEL, endPress, this);
    if (HAS_MOUSE) {
      // PC 只监听鼠标并按左右键区分（引擎会把鼠标事件模拟成 touch，同一节点两套都监听会重复触发）；
      // 走 bindMousePress：按下起点在视口内才响应这次抬起，抬起的结束一律交还世界侧收尾（见 utils/input/Pointer）
      bindMousePress(
        viewport,
        (event: EventMouse) => {
          const button = getPointerButton(event);
          if (button) handleClick(button, getHitScreenPoint(event));
        },
        this,
      );
      viewport.on(Node.EventType.MOUSE_WHEEL, (event: EventMouse) => this.onWheel(event, viewport), this);
      return;
    }
    viewport.on(Node.EventType.TOUCH_END, (event: EventTouch) => handleClick("left", event.getLocation()), this);
  }

  /** 滚轮：以指针位置为锚缩放（向上滚放大）；滚轮事件不再传给上层 */
  private onWheel(event: EventMouse, viewport: Node): void {
    const view = this.body;
    if (!view || !isValid(view.node, true)) return;
    const scroll = event.getScrollY();
    if (!scroll) return;
    const anchor = this.toViewportPoint(viewport, getHitScreenPoint(event));
    if (!anchor) return;
    view.zoomAt(anchor, scroll > 0 ? 1 + view.zoomStep : 1 / (1 + view.zoomStep));
    event.propagationStopped = true;
  }

  /** 屏幕坐标 -> 视口局部坐标（以视口中心为原点；滚轮缩放的锚点用） */
  private toViewportPoint(viewport: Node, screenPoint: Vec2): Vec2 | null {
    const camera = LayerManager.camera;
    const transform = viewport.getComponent(UITransform);
    if (!camera || !isValid(camera.node) || !transform) return null;
    const worldPoint = camera.screenToWorld(Vec3.ZERO.clone().set(screenPoint.x, screenPoint.y, 0), Vec3.ZERO.clone());
    const local = transform.convertToNodeSpaceAR(worldPoint, Vec3.ZERO.clone());
    return Vec2.ZERO.clone().set(local.x, local.y);
  }

  /**
   * 屏幕点 -> 预览图局部坐标（锚点中心）
   *
   * 本工程的 UI 层容器被主相机直接对齐到主角（LayerManager.move），UI 节点的世界坐标与
   * 世界在同一坐标系，所以先 `screenToWorld` 再 `convertToNodeSpaceAR`（自带缩放/平移）。
   * 点击寻路与传送点命中（#1541）共用这一处换算 —— 两处各写一份迟早会出现「点得中白点、
   * 落点却偏一格」。
   */
  private toPreviewPoint(screenPoint: Vec2): Vec2 | null {
    const camera = LayerManager.camera;
    const transform = this.preview ? this.preview.getComponent(UITransform) : null;
    if (!camera || !isValid(camera.node) || !transform) return null;
    const worldPoint = camera.screenToWorld(Vec3.ZERO.clone().set(screenPoint.x, screenPoint.y, 0), Vec3.ZERO.clone());
    const local = transform.convertToNodeSpaceAR(worldPoint, Vec3.ZERO.clone());
    return Vec2.ZERO.clone().set(local.x, local.y);
  }

  /**
   * 屏幕点击点 -> 地图世界坐标
   * 链路：屏幕坐标 -> 预览图局部坐标（`toPreviewPoint`，自带缩放/平移，放大后落点依然准）
   * -> 相对图心的比例 -> 映射到地图像素范围。
   *
   * **落在图外返回 null**（不响应）：放大后图溢出视口被 Mask 裁掉的那部分、以及图比视口窄时
   * 两侧的空白，都不该把玩家传到地图边缘去（#1506 之前是夹到 0~1 取边界落点）。
   */
  private toWorldPoint(screenPoint: Vec2): Vec2 | null {
    const map = AutoBattle.getMapNode();
    const preview = this.preview;
    const transform = preview ? preview.getComponent(UITransform) : null;
    if (!map || !transform) return null;
    const local = this.toPreviewPoint(screenPoint);
    if (!local) return null;
    const size = transform.contentSize;
    if (size.width <= 0 || size.height <= 0) return null;
    const ratioX = local.x / size.width + 0.5;
    const ratioY = local.y / size.height + 0.5;
    if (ratioX < 0 || ratioX > 1 || ratioY < 0 || ratioY > 1) return null;
    const bounds = getMapWorldRect(map);
    return Vec2.ZERO.clone().set(bounds.x + ratioX * bounds.width, bounds.y + ratioY * bounds.height);
  }

  /**
   * 屏幕点命中的传送点（没点中 / 点在图外 → null，#1541）
   *
   * 命中判定在 `ui/utils/map/teleportHit.ts`（纯函数，单测直接跑）：只认「白点周围
   * `teleportHitRadius` 个屏幕像素」这一小圈 —— 门口的地面照旧可以点地寻路。
   */
  private pickTeleportAt(screenPoint: Vec2): TeleportMark | null {
    if (this.teleportMarks.length === 0) return null;
    const local = this.toPreviewPoint(screenPoint);
    if (!local) return null;
    return pickTeleportMark(this.teleportMarks, local.x, local.y, MARKER_STYLE.teleportHitRadius, this.currentZoom());
  }

  /**
   * 用一扇门（#1541）：走近了**直接换图**，没走近就走过去、进入范围再换
   *
   * 「走近」的口径与 NPC 点击交互同一套（`AutoBattle.requestMoveToNear`）：门有与 NPC 相同的挡位
   * （#1545），寻路会把目标格吸附到门边可走格，角色贴到盒子边上就进圈 ——
   * 玩家在小地图上点它多半就是「想用这扇门」，让他先跑过去再点一次没有意义：
   * 点一下自动走，进圈即换图（静默，不弹「已到达目的地」）。
   *
   * 具体行为在 `ui/utils/map/teleportAction.ts`（#1552 起世界场景点门也走这一份）：
   * 落点用放置行的 `toX / toY`，由 `MapTransition.changeOnMap` 记成待落点、`GameMap` 进图取 ——
   * 位置只有客户端这一处写，不让两端各写一份（`docs/19` §9.13 的重开条件）。
   */
  private useTeleport(mark: TeleportMark) {
    const result = useTeleportTarget(mark, MARKER_STYLE.teleportNearRadius);
    // 受理不了（主角未就绪 / 死亡）才提示，与右键传送同口径；走到门口触发是静默的
    if (result === "refused" && this.roleDisplay.isDead()) GameUiHelper.createTip("map_teleport_dead_tip");
  }

  /**
   * 右键传送：本地先吸附到最近可站立格心，再交服务端按 `map_collisions` 裁决落点
   *
   * 以前 `findWalkablePoint(worldPoint) ?? worldPoint` 在网格未就绪或点击点深处障碍时
   * 会退回原始点直接 `setWorldPositionByTransfer`，所以能飞进碰撞体内。现在：
   * - 本地吸附失败 → 直接拒绝（不退回原始点，也不发请求）；
   * - 本地吸附成功 → 发 `minimapTeleport` 等回执，**收到 ok 才落地**，服务端权威位置同步挪过去；
   * - 回执 seq 对不上 / 超时 / 连接不在 → 一律不落地并提示。
   */
  private teleportTo(worldPoint: Vec2) {
    if (!isValid(this.roleDisplay)) return;
    if (this.roleDisplay.isDead()) {
      GameUiHelper.createTip("map_teleport_dead_tip");
      return;
    }
    const snapped = AutoBattle.findWalkablePoint(worldPoint);
    if (!snapped) {
      GameUiHelper.createTip("map_teleport_blocked_tip");
      return;
    }
    const mapId = StorageManager.findOnlineRole()?.onMap ?? "";
    const seq = mapId ? CombatChannel.requestMinimapTeleport(mapId, snapped) : 0;
    if (seq <= 0) {
      GameUiHelper.createTip("map_teleport_unavailable_tip");
      return;
    }
    this.pendingTeleport = { seq, mapId };
    if (this.teleportTimer !== null) clearTimeout(this.teleportTimer);
    this.teleportTimer = setTimeout(() => {
      if (this.pendingTeleport?.seq !== seq) return;
      this.pendingTeleport = null;
      this.teleportTimer = null;
      GameUiHelper.createTip("map_teleport_unavailable_tip");
    }, MINIMAP_TELEPORT_TIMEOUT_MS);
  }

  /** 服务端裁决回执：只有 ok 才演瞬移；拒绝或过期回执一律不落地 */
  private onTeleportResult(frame: MinimapTeleportResultFrame) {
    const pending = this.pendingTeleport;
    if (!pending || pending.seq !== frame.seq || pending.mapId !== frame.mapId) return;
    this.pendingTeleport = null;
    if (this.teleportTimer !== null) {
      clearTimeout(this.teleportTimer);
      this.teleportTimer = null;
    }
    if (!frame.ok) {
      const blocked = frame.reason === "blocked" || frame.reason === "outOfBounds";
      GameUiHelper.createTip(blocked ? "map_teleport_blocked_tip" : "map_teleport_unavailable_tip");
      return;
    }
    if (!isValid(this.roleDisplay)) return;
    AutoBattle.cancel();
    this.roleDisplay.setWorldPositionByTransfer(Vec3.ZERO.clone().set(frame.x, frame.y, 0));
  }
}
