import { _decorator, Component, Graphics, isValid, Label, Mask, Node, Size, Sprite, SpriteFrame, UIOpacity, UITransform, Vec2, Vec3 } from "cc";
import { mapLabelOf, mapSrcOf } from "../../../configs/game-config";
import { getSmallMapScale, smallMapConfig } from "../../../configs/smallMap";
import { mapPreviewImage, smallMapPrefab } from "../../../configs/hudLayout";
import AutoBattle from "../../core/AutoBattle";
import MonsterManager from "../../core/MonsterManager";
import StorageManager from "../../core/StorageManager";
import GameUiHelper, { SmallMapDot } from "../../helpers/GameUiHelper";
const { ccclass } = _decorator;
import { loadResourceAsync } from "../../utils/resource/ResourceLoader";
import { bindPointerAction } from "../../utils/input/Pointer";
import { getMapWorldRect } from "../../utils/map/MapPointMath";
import MapPreviewDialog from "../dialogs/MapPreviewDialog";
import WorldMapDialog from "../dialogs/WorldMapDialog";
import type RoleDisplay from "../role/RoleDisplay";

/**
 * 小地图组件（右上角常驻 HUD，挂在 Game.scene 里的 SmallMap.prefab 实例根节点上）
 *
 * #2264：静态件唯一真相 = prefab —— 根 UITransform / 视口 Mask / 底图 UIOpacity /
 * 网格 / 路线层 / 点位层 Graphics 全烘在 `ui/prefabs/hud/SmallMap.prefab`，本类**只读引用**，
 * 缺件直接 throw，不再 addComponent 补静态件、不再从场景壳体复制根尺寸/位置、不再走旧工厂兜底。
 * 本类从 `extends Node` 改为 `extends Component`（#2174 RoleDisplay 同款：逻辑挂 prefab 根）：
 * 根的尺寸与位置由 prefab / Game.scene 决定，代码不写；`update` 改名 `tick` 避免被 Component 双驱动。
 *
 * 结构（逐值对照 design/olua-ui/screens/04-hud.html 的 .map 段；子件坐标以面板中心为原点）：
 * - 活动入口条已拆成独立 prefab（#1958：`ActStrip.prefab` + `ActivityStrip` 组件，单独挂 HUD）
 * - 面板底板：304×256 的玻璃面板（HUD 常驻窗不带铆钉）
 * - 标题条（.map-head）：只留图名（gold-5；#1837 稿删线号副文字与下拉箭头，游戏不分线）
 * - 功能入口 rail（.map-rail）：**已拆成独立 HUD**（#2160：`MapEntryRail.prefab` +
 *   `MapEntryRail` 组件，独立实例挂 Game.scene，不在本节点下；五颗按钮与红点全在 prefab）
 * - 地图区域（.map-view）：278×170 视口 —— 真实底图 preview.jpg（prefab 烘 opacity .5）
 *   按「内容区 ↔ 世界视野」等比缩放后随角色平移（缩放见 configs/smallMap.getSmallMapScale）
 * - 底部（.map-foot）：只剩右下角世界坐标 `X 128 Y 96`
 * 位置、尺寸与配色全部来自 prefab（实例在 Game.scene，模板在 SmallMap.prefab）
 * 地图区域上实时绘制坐标点：角色白点（带外环）固定在内容区中心（底图随之平移，故点位下方永远是角色真实所在位置），
 * 怪物红点 = 怪物世界坐标与角色的差值 × 缩放，因此红点落在底图上的位置即怪物真实位置，
 * 视野（内容区覆盖的世界范围）之外的怪物不显示；底图与点位共用同一个缩放比例，换图/调视野都不会错位
 * 自动寻路期间（点击寻路/追怪）还会画上路线指示线（起点为中心的角色黑点，与大地图同一处路线、同一缩放口径）
 * 地图名称与世界坐标文本同样按 smallMapConfig.refreshInterval 节流刷新
 *
 * 允许保留的动态逻辑（数据驱动，非静态外观）：底图按 `getMapWorldRect(map)` 算 setContentSize /
 * setScale / setPosition 并随角色平移，点位 / 路线走 Graphics 逐帧重绘，文本节流刷新，点击开弹窗。
 */
@ccclass("SmallMap")
export default class SmallMap extends Component {
  /** 地图名称文本 */
  private mapNameLabel: Label;
  /** 世界坐标文本 */
  private positionLabel: Label;
  /** 坐标点绘制层（prefab 烘 Graphics） */
  private dotsGraphics: Graphics;
  /** 路线指示线绘制层（自动寻路期间画在小地图上；在视口内，超出内容区的部分被 Mask 裁掉） */
  private routeGraphics: Graphics | null = null;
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
   *
   * Component 形态下由 Game 组合根：`smallMapNode.addComponent(SmallMap)` 后调本方法注入依赖；
   * `this.node` 就是 prefab 实例根，子件全部从 prefab 现成的层级里按路径取（不再收养壳体）。
   */
  bind(roleDisplay: RoleDisplay) {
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
    const paths = smallMapPrefab.nodes;
    const nodeOf = (path: string): Node => {
      const found = this.node.getChildByPath(path);
      if (!found) throw new Error(`[small-map] prefab 缺节点: ${path}（SmallMap.prefab 与 configs/hudLayout.smallMapPrefab.nodes 不同步）`);
      return found;
    };
    const labelOf = (path: string): Label => {
      const comp = nodeOf(path).getComponent(Label);
      if (!comp) throw new Error(`[small-map] 节点缺 Label 组件: ${path}（标签应烘在 SmallMap.prefab）`);
      return comp;
    };
    this.mapNameLabel = labelOf(paths.mapName);
    this.positionLabel = labelOf(paths.positionText);
    this.createMapArea();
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

  /** 内容区尺寸（真相源 = prefab 的 MapViewAnchor 节点 UITransform；缺件 fail-fast） */
  private get contentArea(): Size {
    const anchor = this.node.getChildByPath(smallMapPrefab.nodes.mapView);
    const size = anchor?.getComponent(UITransform)?.contentSize;
    if (!size || size.width <= 0 || size.height <= 0) {
      throw new Error("[small-map] MapViewAnchor 缺 UITransform 或内容区尺寸非法（应烘在 SmallMap.prefab）");
    }
    return size;
  }

  /**
   * 中部：地图内容区（稿 .map-view：底图视口 + 网格 + 坐标点）
   *
   * #2264：静态件全部来自 prefab，缺件直接 throw ——
   * 视口（Mask）/ 底图（Sprite + UIOpacity，opacity 烘在 prefab）/ 网格 / 路线层 / 点位层
   * （后两者各挂 Graphics）都烘在 `SmallMap.prefab`，模板路径见 `smallMapPrefab.nodes`。
   * 代码只读引用：不再 addComponent 补 Mask/UIOpacity/Graphics、不再走 GameUiHelper 旧工厂重建，
   * 也不写底图 opacity 这类静态外观。动态数据照旧由 tick 系列逐帧写入：底图 spriteFrame /
   * 尺寸 / 缩放 / 位置、坐标点、路线指示线 —— 它们是运行时状态，不是可烘焙的静态外观。
   */
  private createMapArea() {
    const paths = smallMapPrefab.nodes;
    const of = (path: string): Node => {
      const found = this.node.getChildByPath(path);
      if (!found) throw new Error(`[small-map] prefab 缺节点: ${path}（应烘在 SmallMap.prefab）`);
      return found;
    };
    const requireComponent = <T extends Component>(path: string, ctor: new (...args: any[]) => T, name: string): T => {
      const comp = of(path).getComponent(ctor);
      if (!comp) throw new Error(`[small-map] 节点缺 ${name} 组件: ${path}（应烘在 SmallMap.prefab）`);
      return comp;
    };
    // 真实小地图：内容区大小的视口（Mask 裁剪已烘在 prefab 的 small_map_view 节点上）
    requireComponent(paths.view, Mask, "Mask");
    // 底图（尺寸/缩放/位置由 updateMapImage 逐帧按真实坐标设置）；opacity 已烘在 prefab，代码不覆写
    this.mapImage = requireComponent(paths.image, Sprite, "Sprite");
    requireComponent(paths.image, UIOpacity, "UIOpacity");
    // 网格层是 prefab 的静态件（缺节点即抛，代码不再补画）
    of(paths.grid);
    // 路线指示线层放在视口内 → 超出内容区的路线被 Mask 裁掉；在底图之上、坐标点之下
    this.routeGraphics = requireComponent(paths.route, Graphics, "Graphics");
    // 坐标点绘制层（角色白点/怪物红点画在内容区尺寸的矩形内，中心与地图中心一致；在视口之上，故点位永远盖在底图上）
    this.dotsGraphics = requireComponent(paths.dots, Graphics, "Graphics");
    // 点击地图区域打开小地图弹窗（#1845 用户口径：整图预览直达，左键寻路 / 右键传送；
    // 世界地图总览 = 弹窗内「世界地图」按钮 / rail「世界」入口 —— #1837 稿的「点地图面板开总览」被本轮推翻）
    bindPointerAction(this.dotsGraphics.node, () => this.mapPreviewDialog.open(), this);
  }

  //#endregion

  //#region 实时刷新

  /** 每帧驱动（由组合根调用）：内部按 refreshInterval 节流，只定期重绘文本与坐标点；并带动小地图弹窗的点位刷新 */
  tick() {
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
    const points: Vec2[] = [Vec2.ZERO.clone()];
    route.forEach((point) => points.push(Vec2.ZERO.clone().set((point.x - rolePosition.x) * scale, (point.y - rolePosition.y) * scale)));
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
