import { EventMouse, EventTouch, Graphics, instantiate, isValid, Label, Node, Size, Sprite, SpriteFrame, UITransform, Vec2, Vec3 } from "cc";
import { mapLabelOf, mapSrcOf, maps } from "../../../configs/game-config";import { monsterLabelOf, monsterResource } from "../../../configs/game-config";
import { npcs } from "../../../configs/game-config";
import { mapPreviewImage, mapPreviewDialogLayout } from "../../../configs/hudLayout";
import { smallMapConfig } from "../../../configs/smallMap";
import AutoBattle from "../../core/AutoBattle";
import LayerManager from "../../core/LayerManager";
import MonsterManager from "../../core/MonsterManager";
import StorageManager from "../../core/StorageManager";
import GameUiHelper, { SmallMapDot } from "../../helpers/GameUiHelper";
import MapPreviewBody from "./MapPreviewBody";
import { getMapWorldRect } from "../../utils/map/MapPointMath";
import { bindMousePress, getHitScreenPoint, getPointerButton, HAS_MOUSE, PointerButton } from "../../utils/input/Pointer";
import { layoutNpcLabels } from "../../utils/layout/npcLabelLayout";
import type { NpcLabelPlacement } from "../../utils/layout/npcLabelLayout";
import { loadResourceAsync } from "../../utils/resource/ResourceLoader";
import type RoleDisplay from "../role/RoleDisplay";

/**
 * 小地图弹窗（当前地图的整图预览）
 * 打开方式：点击右上角小地图的地图区域或「世界」入口按钮（见 components/hud/SmallMap，本类只负责弹窗本身）
 * 预览图为当前地图文件夹下的 preview.jpg（取图见 configs/layout/images.mapPreviewImage），
 * **按图片自身比例**等比缩放（contain）后居中放进内容区的最大框（#1490：铺满固定框会把图横拉竖压）;
 * 本体的静态件（预览图 + 路线/点位/标记三层 + 提示行）来自 `ui/prefabs/dialogs/MapPreviewDialog.prefab`
 * （`MapPreviewBody` 组件，Game 场景注入），外壳与页脚复用 DialogFrame / DialogFoot 两份 prefab;
 * 点击按「预览区 ↔ 地图像素范围」的等比映射换算成世界坐标：
 * - 左键：委托 AutoBattle.requestMoveTo 自动寻路走过去（玩家手动移动即打断，到达/放弃有提示）
 * - 右键：落点吸附到最近可站立位置后直接传送（setWorldPositionByTransfer，与复活传送同一套入口）
 * 预览图上实时绘制角色黑点与全图怪物红点（颜色/半径口径沿用 configs/smallMap，刷新频率同 refreshInterval）；
 * 自动寻路期间还会画出路线指示线（角色 → A* 剩余路点 → 目标，与大地图、常驻小地图同一处路线，样式见 layout.route）
 * 另有**静态文字标记层**（开窗时按地图对象组一次性生成，几何见 layout.marker）：
 * - 每个 NPC 一个白点，白点上方显示该 NPC 的真名（`npcs` 表的 `label`，与世界场景头顶同一来源；
 *   #1489 起不再统一叫「传送官」）；十几个 NPC 挤在同一片广场时，名字排成左右两列 +
 *   细引线连回各自的白点，整块排版夹在预览图内（#1494，见 utils/layout/npcLabelLayout）
 * - 每个刷怪区中心显示该区怪物名称
 * 弹窗由 SmallMap 持有并驱动 update（内部按刷新间隔节流）；关闭按钮销毁节点，引用失效自动清理，可反复打开
 */
/** 本体挂载结果：prefab 路径与降级路径都交同一份句柄（view 为空 = 降级，尺寸不按图比例算） */
type BodyMount = {
  view: MapPreviewBody | null;
  preview: Node;
  route: Graphics;
  dots: Graphics;
  markers: Node;
};

export default class MapPreviewDialog {
  /** 弹窗节点（open 时创建，关闭后失效，重开重建） */
  private dialog: Node | null = null;
  /** 主角（角色黑点数据来源；右键传送的执行者） */
  private roleDisplay: RoleDisplay;
  /** 预览图节点（贴图装载、点击换算的载体） */
  private preview: Node | null = null;
  /** 静态标记层（NPC 白点/名称、刷怪区名称；预览区尺寸变了要按新尺寸重建） */
  private markerLayer: Node | null = null;
  /** 点位绘制层（预览图的子节点，盖在图上） */
  private dotsGraphics: Graphics | null = null;
  /** 路线指示线绘制层（预览图的子节点；在点位层之下，自动寻路期间画） */
  private routeGraphics: Graphics | null = null;
  /** 路线当前是否已画出（无路线时据此决定是否要清空绘制层） */
  private routeDrawn = false;
  /** 上次点位重绘时间戳 */
  private lastRefreshAt = 0;

  constructor(roleDisplay: RoleDisplay) {
    this.roleDisplay = roleDisplay;
  }

  /** 打开弹窗（已打开时跳过） */
  open() {
    if (this.dialog && isValid(this.dialog, true)) return;
    const layout = mapPreviewDialogLayout;
    const role = StorageManager.findOnlineRole();
    // 标题用当前地图名（configs/map.ts 登记），没读到数据时退回兜底文案
    const dialog = GameUiHelper.createDialog(layout.name, role ? mapLabelOf(role.onMap) : layout.title, new Vec2(), layout.size, layout.eyebrow);
    // 页脚（稿 19-map 的 .panel-foot）
    dialog.addChild(
      GameUiHelper.createDialogFoot("map_preview_foot", layout.size.width, layout.foot, layout.footTexts.left, layout.footTexts.right),
    );
    this.dialog = dialog;
    // 本体（预览图 + 三层绘制层 + 提示行）：prefab 化（#1490）；prefab 未注入或引用残缺时按旧工厂降级
    const mount = this.mountBody(dialog);
    this.preview = mount.preview;
    this.routeGraphics = mount.route;
    this.dotsGraphics = mount.dots;
    this.markerLayer = mount.markers;
    this.routeDrawn = false;
    this.buildMarkers(mount.markers);
    LayerManager.addDialogToUILayer(dialog);
    // 装载预览图：加载完按图比例定尺寸（层跟着走），再按新尺寸重建静态标记
    this.loadPreviewImage(role ? role.onMap : "", mount);
    this.bindPreviewClick(mount.preview);
  }

  /**
   * 挂载弹窗本体（#1490）：优先实例化 `ui/prefabs/dialogs/MapPreviewDialog.prefab`
   *
   * prefab 由 Game 场景静态注入（`Game.mapPreviewDialogPrefab` → `MapPreviewBody.setPrefab`）。
   * 没注入、或 prefab 里六个 @property 引用有缺（改坏了）时退回工厂绘制 —— 与改造前表现一致，
   * 不至于因为一份 prefab 没绑就让小地图弹窗打不开（外壳 DialogFrame 的抛错口径不适用于业务弹窗）。
   */
  private mountBody(dialog: Node): BodyMount {
    const prefab = MapPreviewBody.getPrefab();
    if (prefab) {
      const body = instantiate(prefab);
      dialog.addChild(body);
      const view = body.getComponent(MapPreviewBody);
      if (view && view.preview && view.routeLayer && view.dotsLayer && view.markerLayer) {
        view.setHint(mapPreviewDialogLayout.hint.text);
        return {
          view,
          preview: view.preview,
          route: view.routeLayer,
          dots: view.dotsLayer,
          markers: view.markerLayer,
        };
      }
      console.warn("[map-preview] MapPreviewDialog.prefab 引用不全：请检查 MapPreviewBody 的六个 @property（#1490），本次按旧工厂降级绘制");
      body.destroy();
    } else {
      console.warn("[map-preview] prefab 未注入：请确认 Game 场景的 mapPreviewDialogPrefab 字段已绑定（#1490），本次按旧工厂降级绘制");
    }
    return this.mountBodyFallback(dialog);
  }

  /** 旧工厂降级路径（prefab 不可用时）：铺满最大框，不按图比例缩放 —— 与 #1490 之前的观感一致 */
  private mountBodyFallback(dialog: Node): BodyMount {
    const layout = mapPreviewDialogLayout;
    const preview = GameUiHelper.createImage(layout.preview.name, "", layout.preview.position, layout.preview.maxSize);
    dialog.addChild(preview);
    const route = GameUiHelper.createSmallMapRouteLayer(new Vec2(), layout.preview.maxSize);
    preview.addChild(route.node);
    const dots = GameUiHelper.createSmallMapDotLayer(new Vec2(), layout.preview.maxSize);
    preview.addChild(dots.node);
    const markers = GameUiHelper.createSmallMapMarkerLayer(new Vec2(), layout.preview.maxSize);
    preview.addChild(markers);
    // 提示行贴图底边内侧（降级路径不按比例缩图，图就是最大框，底边 = 中心 y - 半高）
    const hintY = layout.preview.position.y - layout.preview.maxSize.height / 2 + layout.hint.inset;
    dialog.addChild(
      GameUiHelper.createText("map_preview_hint", layout.hint.text, layout.hint.fontSize, new Vec2(0, hintY), layout.hint.size, layout.hint.color),
    );
    return { view: null, preview, route, dots, markers };
  }

  /** 每帧驱动（由 SmallMap.update 带动，内部按刷新间隔节流）：重绘预览图上的角色黑点与全图怪物红点 */
  update() {
    const dialog = this.dialog;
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
    const dots: SmallMapDot[] = [{ ...toPreview(rolePosition.x, rolePosition.y), color: smallMapConfig.roleDotColor, radius: smallMapConfig.roleDotRadius }];
    MonsterManager.getMonsterMap().forEach((monster, node) => {
      if (!isValid(node) || monster.hp <= 0) return;
      const position = node.getWorldPosition();
      dots.push({ ...toPreview(position.x, position.y), color: smallMapConfig.monsterDotColor, radius: smallMapConfig.monsterDotRadius });
    });
    GameUiHelper.drawSmallMapDots(this.dotsGraphics, dots);
    this.updateRoute(toPreview, rolePosition);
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
        graphics.clear();
        this.routeDrawn = false;
      }
      return;
    }
    const points: Vec2[] = [toPreview(rolePosition.x, rolePosition.y)];
    route.forEach((point) => points.push(toPreview(point.x, point.y)));
    const style = mapPreviewDialogLayout.route;
    GameUiHelper.drawRouteLine(graphics, points, {
      color: style.color,
      dotRadius: style.dotRadius,
      dotGap: style.dotGap,
      endDotRadius: style.endDotRadius,
    });
    this.routeDrawn = true;
  }

  /**
   * 世界坐标 -> 预览图本地坐标的换算器（以传入节点的中心为原点，尺寸取该节点内容尺寸）
   * 地图像素范围等比映射到预览区，范围外夹到 0~1（点落在边缘）；
   * 地图未就绪 / 尺寸为 0 时返回 null（调用方跳过本次绘制）
   */
  private createPreviewMapper(node: Node): ((worldX: number, worldY: number) => Vec2) | null {
    const map = AutoBattle.getMapNode();
    const transform = node.getComponent(UITransform);
    if (!map || !transform) return null;
    const size = transform.contentSize;
    if (size.width <= 0 || size.height <= 0) return null;
    // 地图在世界里的矩形（#566：原点在左上角，左下角 = 原点 - H）；比例 = (世界 - 左下角) / 尺寸
    const bounds = getMapWorldRect(map);
    return (worldX: number, worldY: number): Vec2 => {
      const ratioX = Math.min(1, Math.max(0, (worldX - bounds.x) / bounds.width));
      const ratioY = Math.min(1, Math.max(0, (worldY - bounds.y) / bounds.height));
      return new Vec2((ratioX - 0.5) * size.width, (ratioY - 0.5) * size.height);
    };
  }

  /**
   * 生成预览图上的静态文字标记（开窗时一次性建好，随地图数据固定不变）
   * - NPC：白点画在标记层的 Graphics 上，名称文字紧贴在白点正上方
   * - 刷怪区：区域中心显示该区怪物名称（怪物编号没有配置的跳过，与刷怪生成同一套判据）
   *
   * 数据来源是**服务端快照**（`maps` 的 `npcs` / `spawnAreas`，#672 / #667）：后台把 NPC 挪个位置，
   * 这张小地图上的白点跟着动；从 TMX 读则永远停在美术同学最后一次导出时的位置。
   * 坐标是世界坐标，`toPreview` 直接吃 —— 不再经过 `mapPointToWorld` 那次 y 取反。
   * 坐标一律走 createPreviewMapper（与动态点同一口径），因此标记与红点/黑点位置永远对得上
   */
  private buildMarkers(markerLayer: Node) {
    const map = AutoBattle.getMapNode();
    if (!map) return;
    const transform = markerLayer.getComponent(UITransform);
    const toPreview = this.createPreviewMapper(markerLayer);
    if (!transform || !toPreview) return;
    const size = transform.contentSize;
    const config = maps.get(AutoBattle.getMapId());
    if (!config) return;
    const marker = mapPreviewDialogLayout.marker;
    const npcDots: SmallMapDot[] = [];
    // NPC 白点 + 名称（#1489：每个 NPC 显示自己的真名，模板见 marker.npcLabelFormat ——
    // `npcs.get` 只做存在性判据，表里没有的跳过，与 MapObjectSpawner 一致）
    const npcMarkers: { npcId: string; label: string; x: number; y: number }[] = [];
    config.npcs.forEach((point) => {
      const npc = npcs.get(point.npcId);
      if (!npc) return;
      const local = toPreview(point.x, point.y);
      npcDots.push({ x: local.x, y: local.y, color: marker.npcDotColor, radius: marker.npcDotRadius });
      npcMarkers.push({ npcId: point.npcId, label: npc.label, x: local.x, y: local.y });
    });
    // 排版（#1494）：独立 NPC 贴白点正上方；十几个 NPC 挤在同一片广场时左右排成两列 +
    // 引线连回自己的白点 —— 整块排版夹在预览图内，不再无上限往上顶出图外。
    // 几何口径与单测共用一份纯函数，见 ui/utils/layout/npcLabelLayout.ts
    const placements = layoutNpcLabels(npcMarkers, marker.npcLabelFormat, {
      fontSize: marker.npcLabelFontSize,
      boxWidth: marker.labelSize.width,
      boxHeight: marker.labelSize.height,
      dotRadius: marker.npcDotRadius,
      gap: marker.npcLabelGap,
      outlineWidth: marker.npcLabelOutline.width,
      columnGap: marker.callout.columnGap,
      rowGap: marker.callout.rowGap,
    }, { width: size.width, height: size.height, margin: marker.edgeMargin });
    const graphics = markerLayer.getComponent(Graphics) ?? markerLayer.addComponent(Graphics);
    // 白点先画：引线随后叠上去，线头从点边缘起步，点本身不被线压住
    GameUiHelper.drawSmallMapDots(graphics, npcDots);
    placements.forEach((placement, index) => {
      const labelPosition = new Vec2(placement.x, placement.y);
      const labelNode = GameUiHelper.createText(`npc_name_${npcMarkers[index].npcId}`, placement.text, marker.npcLabelFontSize, labelPosition, new Size(placement.width, placement.height), marker.npcLabelColor);
      // 深色描边：红字在任何底图（亮石板/暗地）上都读得清
      const labelComp = labelNode.getComponent(Label)!;
      labelComp.enableOutline = true;
      labelComp.outlineWidth = marker.npcLabelOutline.width;
      labelComp.outlineColor = marker.npcLabelOutline.color;
      markerLayer.addChild(labelNode);
    });
    this.drawNpcLeaders(graphics, placements);
    // 刷怪区中心的怪物名称（#588：数值走运行时表，快照没到或缺行显示 key）
    config.spawnAreas.forEach((area, index) => {
      if (!monsterResource.has(area.monsterKey)) return;
      const local = toPreview(area.cx, area.cy);
      markerLayer.addChild(
        GameUiHelper.createText(`monster_area_name_${area.monsterKey}_${index}`, monsterLabelOf(area.monsterKey), marker.monsterLabelFontSize, local, marker.labelSize, marker.monsterLabelColor),
      );
    });
  }

  /**
   * 画 NPC 名称的引线（#1494）：从白点边缘起笔，终点落在名字框靠簇那一侧的边中点
   *
   * 只给**排进引线列**的名字画（独立 NPC 的名字就贴在自己白点上方，多一根线反而乱）。
   * 线画在同层 Graphics 上（名字是它的子节点，自然压在线上），起点让开一个白点半径，
   * 免得把白点盖成实心块。
   */
  private drawNpcLeaders(graphics: Graphics, placements: NpcLabelPlacement[]) {
    const leaders = placements.filter((placement) => placement.leader);
    if (leaders.length === 0) return;
    const marker = mapPreviewDialogLayout.marker;
    graphics.lineWidth = marker.callout.lineWidth;
    graphics.strokeColor = marker.callout.lineColor;
    leaders.forEach((placement) => {
      const edgeX = placement.x < placement.dotX ? placement.x + placement.width / 2 : placement.x - placement.width / 2;
      const dx = edgeX - placement.dotX;
      const dy = placement.y - placement.dotY;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length <= marker.npcDotRadius) return;
      graphics.moveTo(placement.dotX + (dx / length) * marker.npcDotRadius, placement.dotY + (dy / length) * marker.npcDotRadius);
      graphics.lineTo(edgeX, placement.y);
    });
    graphics.stroke();
  }

  /**
   * 装载预览图（`map/<资源目录>/preview/spriteFrame`；失败只提示，弹窗仍可正常使用）
   *
   * 资源目录取快照 `src`（`mapSrcOf`，#1401）：派生图的 id 不是目录名（id `00001` / 目录 `40`）。
   *
   * 加载完先让本体按**图片自身比例**定尺寸（`fitContain` 到最大框），再按新尺寸重建静态标记 ——
   * 标记的坐标是「预览区局部坐标」，尺寸变了不重建就会错位。
   */
  private loadPreviewImage(mapId: string, mount: BodyMount) {
    if (!mapId) return;
    loadResourceAsync<SpriteFrame>(`${mapPreviewImage(mapSrcOf(mapId))}/spriteFrame`, SpriteFrame)
      .then((spriteFrame) => {
        // 弹窗可能已被关闭甚至重开过：预览图已不是当初发起加载的那个节点就不再贴图（严格模式判据：当帧销毁也拦得住）
        if (this.preview !== mount.preview || !isValid(mount.preview, true)) return;
        if (mount.view && isValid(mount.view.node, true)) {
          mount.view.applyFrame(spriteFrame);
          this.rebuildMarkers();
          return;
        }
        const sprite = mount.preview.getComponent(Sprite);
        if (sprite) sprite.spriteFrame = spriteFrame;
      })
      .catch(() => GameUiHelper.createErrorTip("map_preview_load_error_tip"));
  }

  /** 重建静态标记层（预览区尺寸变化后按新尺寸重算；旧标记与旧白点一并清掉） */
  private rebuildMarkers(): void {
    const layer = this.markerLayer;
    if (!layer || !isValid(layer, true)) return;
    layer.destroyAllChildren();
    const graphics = layer.getComponent(Graphics);
    if (graphics) graphics.clear();
    this.buildMarkers(layer);
  }

  /** 绑定预览图点击：左键寻路 / 右键传送（触屏环境没有右键，统一按左键寻路处理） */
  private bindPreviewClick(preview: Node) {
    const handleClick = (button: PointerButton, screenPoint: Vec2) => {
      const worldPoint = this.toWorldPoint(preview, screenPoint);
      if (!worldPoint) return;
      if (button === "left") {
        if (!AutoBattle.requestMoveTo(worldPoint)) GameUiHelper.createTip("map_move_refuse_tip");
        return;
      }
      this.teleportTo(worldPoint);
    };
    if (HAS_MOUSE) {
      // PC 只监听鼠标并按左右键区分（引擎会把鼠标事件模拟成 touch，同一节点两套都监听会重复触发）；
      // 走 bindMousePress：按下起点在预览图上才响应这次抬起，抬起的结束一律交还世界侧收尾（见 utils/input/Pointer）
      bindMousePress(
        preview,
        (event: EventMouse) => {
          const button = getPointerButton(event);
          if (button) handleClick(button, getHitScreenPoint(event));
        },
        this,
      );
      return;
    }
    preview.on(Node.EventType.TOUCH_END, (event: EventTouch) => handleClick("left", event.getLocation()), this);
  }

  /**
   * 预览图上的屏幕点击点 -> 地图世界坐标
   * 链路：屏幕坐标（主相机 screenToWorld）-> 世界坐标 -> 相对预览图中心的比例 -> 映射到地图像素范围。
   * 本工程的 UI 层容器被主相机直接对齐到主角（LayerManager.move），UI 节点的世界坐标与世界在同一坐标系且无缩放，
   * 因此可以直接用「比例 × 地图像素范围」换算，不需要经过 UI 相机
   */
  private toWorldPoint(preview: Node, screenPoint: Vec2): Vec2 | null {
    const camera = LayerManager.camera;
    const map = AutoBattle.getMapNode();
    const transform = preview.getComponent(UITransform);
    if (!camera || !isValid(camera.node) || !map || !transform) return null;
    const worldPoint = camera.screenToWorld(new Vec3(screenPoint.x, screenPoint.y, 0), new Vec3());
    const center = preview.getWorldPosition();
    const size = transform.contentSize;
    if (size.width <= 0 || size.height <= 0) return null;
    // 点击点相对预览图中心的比例（点在预览图边缘外时夹到 0~1，取边界落点）
    const ratioX = Math.min(1, Math.max(0, (worldPoint.x - center.x) / size.width + 0.5));
    const ratioY = Math.min(1, Math.max(0, (worldPoint.y - center.y) / size.height + 0.5));
    const bounds = getMapWorldRect(map);
    return new Vec2(bounds.x + ratioX * bounds.width, bounds.y + ratioY * bounds.height);
  }

  /** 右键传送：落点吸附到最近可站立位置后直接飞过去（与复活传送同一套入口），并停掉正在进行的自动移动 */
  private teleportTo(worldPoint: Vec2) {
    if (!isValid(this.roleDisplay)) return;
    if (this.roleDisplay.isDead()) {
      GameUiHelper.createTip("map_teleport_dead_tip");
      return;
    }
    const snapped = AutoBattle.findWalkablePoint(worldPoint) ?? worldPoint;
    AutoBattle.cancel();
    this.roleDisplay.setWorldPositionByTransfer(new Vec3(snapped.x, snapped.y, 0));
  }
}
