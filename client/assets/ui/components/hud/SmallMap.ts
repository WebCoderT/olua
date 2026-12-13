import { Graphics, isValid, Label, Mask, Node, Size, Sprite, SpriteFrame, UIOpacity, UITransform, Vec2, Vec3 } from "cc";
import { mapLabelOf, mapSrcOf } from "../../../configs/game-config";
import { getSmallMapScale, smallMapConfig } from "../../../configs/smallMap";
import { T, mapPreviewImage, smallMapPrefab } from "../../../configs/hudLayout";
import AutoBattle from "../../core/AutoBattle";
import MonsterManager from "../../core/MonsterManager";
import StorageManager from "../../core/StorageManager";
import GameUiHelper, { SmallMapDot } from "../../helpers/GameUiHelper";

/** 底图透明度与网格（#1861 内联，原 smallMapLayout.mapView）：动态绘制参数 */
const MAP_VIEW = { imageOpacity: 128, grid: { step: 22, color: T.gold[3], alpha: 26 } };
/** 兜底内容区尺寸（#1861 内联，原 smallMapLayout.contentSize）：主路径读 prefab 的 MapViewAnchor 节点 */
const FALLBACK_CONTENT = new Size(278, 170);
import { loadResourceAsync } from "../../utils/resource/ResourceLoader";
import { bindPointerAction } from "../../utils/input/Pointer";
import { getMapWorldRect } from "../../utils/map/MapPointMath";
import MapPreviewDialog from "../dialogs/MapPreviewDialog";
import WorldMapDialog from "../dialogs/WorldMapDialog";
import type RoleDisplay from "../role/RoleDisplay";

/**
 * 小地图组件（右上角常驻 HUD，自身即容器节点）
 * 结构（逐值对照 design/olua-ui/screens/04-hud.html 的 .map 段；子件坐标以面板中心为原点）：
 * - 活动入口条已拆成独立 prefab（#1958：`ActStrip.prefab` + `ActivityStrip` 组件，单独挂 HUD）
 * - 面板底板：304×256 的玻璃面板（HUD 常驻窗不带铆钉）
 * - 标题条（.map-head）：只留图名（gold-5；#1837 稿删线号副文字与下拉箭头，游戏不分线）
 * - 功能入口 rail（.map-rail）：**已拆成独立 HUD**（#2160：`MapEntryRail.prefab` +
 *   `MapEntryRail` 组件，独立实例挂 Game.scene，不在本节点下；五颗按钮与红点全在 prefab）
 * - 地图区域（.map-view）：278×170 视口 —— 真实底图 preview.jpg（opacity .5）
 *   按「内容区 ↔ 世界视野」等比缩放后随角色平移（缩放见 configs/smallMap.getSmallMapScale）
 * - 底部（.map-foot）：只剩右下角世界坐标 `X 128 Y 96`
 * 位置、尺寸与配色全部来自 configs/hudLayout.smallMap
 * 地图区域上实时绘制坐标点：角色白点（带外环）固定在内容区中心（底图随之平移，故点位下方永远是角色真实所在位置），
 * 怪物红点 = 怪物世界坐标与角色的差值 × 缩放，因此红点落在底图上的位置即怪物真实位置，
 * 视野（内容区覆盖的世界范围）之外的怪物不显示；底图与点位共用同一个缩放比例，换图/调视野都不会错位
 * 自动寻路期间（点击寻路/追怪）还会画上路线指示线（起点为中心的角色黑点，与大地图同一处路线、同一缩放口径）
 * 地图名称与世界坐标文本同样按 smallMapConfig.refreshInterval 节流刷新
 */
/** 小地图：地图可视层（入口条已拆出，本类只管底图 / 网格 / 点位 / 路线） */
export default class SmallMap extends Node {
  /** 地图名称文本 */
  private mapNameLabel: Label;
  /** 世界坐标文本 */
  private positionLabel: Label;
  /** 坐标点绘制层 */
  private dotsGraphics: Graphics;
  /** 路线指示线绘制层（自动寻路期间画在小地图上；在视口内，超出内容区的部分被 Mask 裁掉） */
  private routeGraphics: Graphics | null = null;
  /** 底图视口（内容区大小的裁剪容器；底图按视野缩放并在其内平移，底图未就绪时露出下面的占位图） */
  private mapView: Node | null = null;
  /** 小地图底图（当前地图 preview.jpg；真实位置对应关系由它的缩放 + 位置决定） */
  private mapImage: Sprite | null = null;
  /** 底图已装载的地图 id（与当前地图不一致时重新装载，避免换图后仍显示旧地图） */
  private loadedMapId = "";
  /** 主角组件（世界坐标与附近怪物判定的基准） */
  private roleDisplay: RoleDisplay;
  /** 小地图弹窗（整图预览：左键点击寻路 / 右键点击传送；由本组件驱动点位刷新） */
  private mapPreviewDialog: MapPreviewDialog;
  /** 世界地图总览（#1423）：弹窗内「世界地图」入口；点节点转开该图预览（#2053） */
  private worldMapDialog: WorldMapDialog;
  /** 上次刷新时间戳 */
  private lastRefreshAt = 0;
  /** 路线当前是否已画出（无路线时据此决定是否要清空绘制层，避免每帧对空层调用 clear） */
  private routeDrawn = false;

  /**
   * #2160：功能入口条（排行榜 / 成就 / 消息中心 / 设置 / 声音）已拆成独立 HUD
   * （`EntryRail.prefab` + `MapEntryRail` 组件），不再住小地图下、也不在运行时拼网格。
   */
  constructor(roleDisplay: RoleDisplay, mapNode: Node) {
    super("small_map");
    this.roleDisplay = roleDisplay;
    // 小地图弹窗里「世界地图」按钮的回调：开世界地图总览（#1845；#1947 起 M 键改开小地图弹窗）
    this.mapPreviewDialog = new MapPreviewDialog(roleDisplay, () => this.openWorldMapDialog());
    // 世界地图总览：点节点先关总览再开那张图的预览（两窗不叠；#2053）。
    // 目标图是当前图 → 可交互预览；别的图 → 弹窗自行按目标 id 进入只读预览。
    this.worldMapDialog = new WorldMapDialog((mapId) => {
      this.worldMapDialog.close();
      // 总览多半是从小地图弹窗里的「世界地图」按钮进来的：那枚弹窗还开着，
      // 不先关掉，open(mapId) 会被「已打开就跳过」挡回来，看到的还是当前图（#2053 回归）
      this.mapPreviewDialog.close();
      this.mapPreviewDialog.open(mapId);
    });
    if (!mapNode) {
      console.warn("[small-map] 场景节点未注入：请确认 Game 场景的 smallMapNode 字段已绑定");
      return;
    }
    // 场景里的 prefab 实例（gen-game-scene.cjs 烘进 Game.scene，#1829）：收养子件到本节点
    //（#1361：面板/标题/摆位锚点都在 prefab，编辑器可视化改），壳体收养完即销毁
    this.addComponent(UITransform).setContentSize(mapNode.getComponent(UITransform)!.contentSize);
    const children = mapNode.children.slice();
    for (const child of children) child.setParent(this);
    // 根位置以 prefab 为准（#1359 口径）
    this.setPosition(mapNode.position.x, mapNode.position.y, 0);
    mapNode.destroy();
    const paths = smallMapPrefab.nodes;
    const nodeOf = (path: string): Node | null => {
      const found = this.getChildByPath(path);
      if (!found) console.warn(`[small-map] prefab 缺节点: ${path}`);
      return found;
    };
    const labelOf = (path: string): Label | null => {
      const comp = nodeOf(path)?.getComponent(Label) ?? null;
      if (!comp) console.warn(`[small-map] 节点缺 Label 组件: ${path}`);
      return comp;
    };
    this.mapNameLabel = labelOf(paths.mapName)!;
    this.positionLabel = labelOf(paths.positionText)!;
    this.createMapArea(nodeOf(paths.mapView)!);
  }

  /** 打开世界地图总览（#1423：全图总览；点节点后由上面的回调进入那张图的地图预览） */
  private openWorldMapDialog() {
    this.worldMapDialog.open();
  }

  /** Tab 键开关小地图弹窗（Game 全局监听转发；开着就关，关着就开） */
  toggleMapPreview() {
    if (this.mapPreviewDialog.isOpen()) this.mapPreviewDialog.close();
    else this.mapPreviewDialog.open();
  }

  /** 内容区尺寸（真相源 = prefab 的 MapViewAnchor 节点；缺节点时退兜底常量） */
  private get contentArea(): Size {
    const anchor = this.getChildByPath(smallMapPrefab.nodes.mapView);
    const size = anchor?.getComponent(UITransform)?.contentSize;
    return size && size.width > 0 ? size : FALLBACK_CONTENT;
  }

  /**
   * 中部：地图内容区（稿 .map-view：底图视口 + 网格 + 坐标点）
   *
   * #1471：静态视觉层烘进 prefab；#1475 起按用户编辑后的版本接线 ——
   * 视口 / 底图 / 网格 / 路线层 / 坐标点层在 prefab 里（底图默认绑 smallmap-placeholder.jpg，
   * 运行时按当前地图换图），占位径向底 / 薄纱 / 视口发丝框 / 内暗角四层已删。
   * 这里只做「接线 + 兜底」（#1436 降级范式）：按 smallMapPrefab.nodes 查节点复用，
   * 查不到（旧 prefab / 缺件）才走旧工厂重建；**prefab 为唯一来源，用户删掉的层不在运行时加回来**。
   * 动态数据照旧由 update 系列逐帧写入：底图 spriteFrame / 尺寸 / 缩放 / 位置、坐标点、路线。
   */
  private createMapArea(anchor: Node) {
    const paths = smallMapPrefab.nodes;
    const of = (path: string): Node | null => {
      const found = this.getChildByPath(path);
      if (!found) console.warn(`[small-map] prefab 缺节点: ${path}（走旧工厂兜底）`);
      return found;
    };
    // 真实小地图：内容区大小的视口（Mask 裁剪）+ 底图（尺寸/缩放/位置由 updateMapImage 逐帧按真实坐标设置）。
    // Mask 组件仍由代码补挂：prefab 只烘节点，不猜引擎的 Mask 默认类型枚举
    const viewNode = of(paths.view);
    if (viewNode) {
      this.mapView = viewNode;
    } else {
      this.mapView = GameUiHelper.createSmallMapMapView(new Vec2(), FALLBACK_CONTENT);
      anchor.addChild(this.mapView);
    }
    if (!this.mapView.getComponent(Mask)) this.mapView.addComponent(Mask);
    const imageNode = of(paths.image);
    if (imageNode) {
      this.mapImage = imageNode.getComponent(Sprite);
      // 底图压暗到稿的水平（`.map-view .terrain{opacity:.5}`）：prefab 已带 UIOpacity，缺才补
      const opacity = imageNode.getComponent(UIOpacity) ?? imageNode.addComponent(UIOpacity);
      opacity.opacity = MAP_VIEW.imageOpacity;
    } else {
      const mapImage = GameUiHelper.createSmallMapMapImage(FALLBACK_CONTENT);
      this.mapImage = mapImage.getComponent(Sprite);
      mapImage.addComponent(UIOpacity).opacity = MAP_VIEW.imageOpacity;
      this.mapView.addChild(mapImage);
    }
    // 22px 网格：画在底图之上（见 createSmallMapGrid 注释）
    if (!of(paths.grid)) {
      this.mapView.addChild(GameUiHelper.createSmallMapGrid("small_map_grid", new Vec2(), FALLBACK_CONTENT, MAP_VIEW.grid));
    }
    // 路线指示线层：放在视口内 → 超出内容区的路线被 Mask 裁掉；在底图之上、坐标点之下
    const routeNode = of(paths.route);
    this.routeGraphics = routeNode?.getComponent(Graphics) ?? GameUiHelper.createSmallMapRouteLayer(new Vec2(), FALLBACK_CONTENT);
    if (!routeNode) this.mapView.addChild(this.routeGraphics.node);
    // 坐标点绘制层（角色白点/怪物红点画在内容区尺寸的矩形内，中心与地图中心一致；在视口之上，故点位永远盖在底图上）
    const dotsNode = of(paths.dots);
    this.dotsGraphics = dotsNode?.getComponent(Graphics) ?? GameUiHelper.createSmallMapDotLayer(new Vec2(), FALLBACK_CONTENT);
    if (!dotsNode) anchor.addChild(this.dotsGraphics.node);
    else if (!dotsNode.getComponent(Graphics)) dotsNode.addComponent(Graphics);
    // 点击地图区域打开小地图弹窗（#1845 用户口径：整图预览直达，左键寻路 / 右键传送；
    // 世界地图总览 = 弹窗内「世界地图」按钮 / rail「世界」入口 —— #1837 稿的「点地图面板开总览」被本轮推翻）
    bindPointerAction(this.dotsGraphics.node, () => this.mapPreviewDialog.open(), this);
  }

  //#endregion

  //#region 实时刷新

  /** 每帧驱动（由组合根调用）：内部按 refreshInterval 节流，只定期重绘文本与坐标点；并带动小地图弹窗的点位刷新 */
  update() {
    const now = Date.now();
    if (now - this.lastRefreshAt < smallMapConfig.refreshInterval) return;
    this.lastRefreshAt = now;
    const rolePosition = this.roleDisplay?.getWorldPosition();
    if (!rolePosition) return;
    this.updateLabels(rolePosition);
    this.updateMapImage(rolePosition);
    this.updateRoute(rolePosition);
    this.updateDots(rolePosition);
    // 小地图弹窗开着时重绘其上的全图点位（弹窗未打开时内部直接跳过；关闭后引用失效自动清理）
    this.mapPreviewDialog.update();
  }

  /** 刷新地图名称、线号副文字与世界坐标文本 */
  private updateLabels(rolePosition: Vec3) {
    const role = StorageManager.findOnlineRole();
    // 图名是纯名字（#1837 稿：标题条只留图名，无线号副文字）
    this.mapNameLabel.string = role ? mapLabelOf(role.onMap) : "";
    // 稿 .map-foot .coord 的格式：`X 128 Y 96`
    this.positionLabel.string = `X ${Math.round(rolePosition.x)} Y ${Math.round(rolePosition.y)}`;
  }

  /**
   * 刷新真实小地图底图：换图时装载当前地图的 preview.jpg，
   * 按「地图像素尺寸 × 小地图缩放」设置底图显示尺寸，并把角色真实位置平移到底图视口中心
   * （角色在地图上往哪走，底图就往反方向移，于是中心黑点下方永远是对应的真实地貌）
   */
  private updateMapImage(rolePosition: Vec3) {
    const image = this.mapImage;
    const map = AutoBattle.getMapNode();
    const role = StorageManager.findOnlineRole();
    if (!image || !map || !role) return;
    const transform = image.node.getComponent(UITransform);
    if (!transform) return;
    // 换图才重新装载（异步；装载完成前保持上一张底图，首张未就绪时露出占位底图）
    if (this.loadedMapId !== role.onMap) {
      this.loadedMapId = role.onMap;
      this.loadMapImage(role.onMap, image);
    }
    // 地图在世界里的矩形（#566：原点在左上角，左下角 = 原点 - H）
    const bounds = getMapWorldRect(map);
    if (bounds.width <= 0 || bounds.height <= 0) return;
    // 比例由固定的内容区宽度反推（与 updateDots 同一入口，底图与点位不会各算一套）
    const scale = getSmallMapScale(this.contentArea.width);
    // 底图节点尺寸 = 地图像素尺寸（1 像素对 1 单位），再整体乘缩放 → 与坐标点换算同一个比例
    transform.setContentSize(bounds.width, bounds.height);
    image.node.setScale(scale, scale, 1);
    // 角色相对地图中心的世界偏移 × 缩放 = 角色在底图上的本地坐标，反向平移使角色落在视口中心
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    image.node.setPosition(-(rolePosition.x - centerX) * scale, -(rolePosition.y - centerY) * scale, 0);
  }

  /**
   * 装载指定地图的小地图底图（`map/<资源目录>/preview`；失败只提示，小地图退化为占位底图）
   *
   * 路径走 `mapSrcOf(mapId)`（#1401）：派生图的 id 没有同名目录，资源目录由快照 `src` 给。
   */
  private loadMapImage(mapId: string, image: Sprite) {
    if (!mapId) return;
    loadResourceAsync<SpriteFrame>(`${mapPreviewImage(mapSrcOf(mapId))}/spriteFrame`, SpriteFrame)
      .then((spriteFrame) => {
        // 装载期间可能已换图或组件已销毁：底图不是当初那张 / 已切到别的地图时丢弃
        if (this.mapImage !== image || this.loadedMapId !== mapId || !isValid(image, true)) return;
        image.spriteFrame = spriteFrame;
      })
      .catch(() => console.warn(`[SmallMap] 小地图底图加载失败：${mapId}`));
  }

  /**
   * 重绘路线指示线（自动寻路期间）：起点是内容区中心的角色黑点，之后依次为 A* 剩余路点与目标点
   * 与底图/坐标点同一缩放口径（getSmallMapScale），所以线走的正是底图上的真实路线；
   * 超出内容区的部分由视口的 Mask 裁掉，无需手工剔除
   */
  private updateRoute(rolePosition: Vec3) {
    const graphics = this.routeGraphics;
    if (!graphics || !isValid(graphics.node)) return;
    const route = AutoBattle.getRoutePoints();
    if (route.length === 0) {
      // 无路线（到达/被打断/已进入范围）：立刻清空，避免残线留在地图上
      if (this.routeDrawn) {
        graphics.clear();
        this.routeDrawn = false;
      }
      return;
    }
    const scale = getSmallMapScale(this.contentArea.width);
    const points: Vec2[] = [new Vec2()];
    route.forEach((point) => points.push(new Vec2((point.x - rolePosition.x) * scale, (point.y - rolePosition.y) * scale)));
    GameUiHelper.drawRouteLine(graphics, points, {
      color: smallMapConfig.routeColor,
      dotRadius: smallMapConfig.routeDotRadius,
      dotGap: smallMapConfig.routeDotGap,
      endDotRadius: smallMapConfig.routeEndDotRadius,
    });
    this.routeDrawn = true;
  }

  /**
   * 重绘坐标点：角色黑点固定在内容区中心，视野内怪物按真实相对位置画红点
   * 换算比例与底图完全一致（getSmallMapScale），因此红点落在底图上的位置就是怪物真实所在位置
   */
  private updateDots(rolePosition: Vec3) {
    const halfWidth = this.contentArea.width / 2;
    const halfHeight = this.contentArea.height / 2;
    const scale = getSmallMapScale(this.contentArea.width);
    const dots: SmallMapDot[] = [
      { x: 0, y: 0, color: smallMapConfig.roleDotColor, radius: smallMapConfig.roleDotRadius, ringRadius: smallMapConfig.roleDotRingRadius },
    ];
    MonsterManager.getMonsterMap().forEach((monster, node) => {
      if (!isValid(node) || monster.hp <= 0) return;
      const monsterPosition = node.getWorldPosition();
      const x = (monsterPosition.x - rolePosition.x) * scale;
      const y = (monsterPosition.y - rolePosition.y) * scale;
      // 视野（内容区覆盖的世界范围）之外的怪物不显示
      if (Math.abs(x) > halfWidth || Math.abs(y) > halfHeight) return;
      dots.push({ x, y, color: smallMapConfig.monsterDotColor, radius: smallMapConfig.monsterDotRadius });
    });
    GameUiHelper.drawSmallMapDots(this.dotsGraphics, dots);
  }

  //#endregion
}
