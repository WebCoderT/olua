/**
 * 世界地图总览弹窗（#1423 稿 27；#1470 起节点与连线配置驱动；#1478 起无写死装饰）
 *
 * 节点摆位与连线来自快照 `worldMapNodes` / `worldMapEdges`（管理端「世界地图」编辑器
 * 摆的）—— 没摆的图不进世界地图，两段全空就是空画布。地图铺满弹窗（稿 27 删右侧
 * 列表）：连线（实线 / 虚线）→ 图节点（样式按 maps 的图类型派生：安全图金点 + 光环、
 * 野外骨白点、Boss 朱红；名字取快照 `mapLabelOf`、锁定态按 `mapLevelLocked` 置灰）；
 * 底部一条横贯详情条显示「你在 X」/ 点节点详情。摆位与颜色全部来自 `worldMapLayout`
 * + 快照，本组件不写坐标字面量。
 *
 * ## 绘制分层（一节点一渲染组件，#1394 教训）
 * area 下每层 Graphics 各占独立节点：route → glow → dots，叠放顺序即 addChild 顺序。
 *
 * ## 交互
 * - 入口：小地图弹窗「世界地图」按钮 / M 键（Game 全局监听）；重复触发即关闭（BaseDialog toggle）
 * - 点**未锁定**节点（#2053）：关掉本窗 → 打开该节点的地图预览（SmallMap 注入的回调）。
 *   当前图 = 可交互预览（寻路 / 传送不丢）；别的图 = 只读预览（只看图 + 快照标记）。
 * - 点**锁定**节点：只在底部详情横条显示「名称 · 需 N 级进入」，不关窗、不打开预览
 * - 刻意不做弹窗内直达传送（#1423 拍板「先全部靠走路」，重开条件：用户开口）
 */
import { Color, Graphics, instantiate, Label, Node, Size, UITransform, Vec2, Vec3 } from "cc";
import { toAreaPoint, worldMapLayout } from "../../../configs/worldMap";
import { dashSegments, edgeControlPoint, sampleQuadratic } from "../../utils/layout/worldMapCurve";
import { mapLabelOf, mapLevelLocked, maps, worldMapEdges, worldMapNodes } from "../../../configs/game-config";
import StorageManager from "../../core/StorageManager";
import { judgeLevelOf } from "../../core/level-gate";
import { T } from "../../../configs/tokens";
import { bindPointerAction } from "../../utils/input/Pointer";
import UiHelper from "../../helpers/UiHelper";
import BaseDialog from "./dialog-kit";
import WorldMapBody from "./WorldMapBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";

export default class WorldMapDialog extends BaseDialog {
  /** 点节点时转开该图预览（SmallMap 注入，避免与本弹窗互持） */
  private openPreview: ((mapId: string) => void) | null = null;
  /** 选中标记（金色描边圈；换选中即挪动） */
  private selectedMarker: Node | null = null;
  /** 地图区容器（选中标记挂在它下面，坐标系与节点一致） */
  private areaNode: Node | null = null;
  /** prefab 本体（唯一内容来源；标题 / 图例 / 底部详情条都在它里面） */
  private bodyView: WorldMapBody | null = null;

  constructor(openPreview: ((mapId: string) => void) | null = null) {
    super();
    this.openPreview = openPreview;
  }

  open() {
    this.openFrame(
      {
        name: worldMapLayout.name,
        title: worldMapLayout.title,
        size: worldMapLayout.size,
      },
      (dialog) => this.mount(dialog),
    );
  }

  protected onClose(): void {
    this.selectedMarker = null;
    this.areaNode = null;
    this.bodyView = null;
  }

  // ── 内容构建 ──

  /**
   * 判门槛用几级（#2047/#2103）：有角色 → **累计等级**（`judgeLevelOf`），没角色 → 0
   *
   * 与传送弹窗同一把尺子。原先两处都直接读角色**当前等级**，转生后当前等级掉回去，
   * 会把服务端其实放行的图在图上置灰（10 转 60 级 = 累计 3360，登月阁 2 层门槛 121）。
   * 返回 0 交给 `mapLevelLocked` 的「角色等级未知不判」口径 —— 未知时宁可放行。
   */
  private static openedRoleLevel(): number {
    const role = StorageManager.findOnlineRole();
    return role ? judgeLevelOf(role) : 0;
  }

  /**
   * 挂本体（#1572）：内容层优先来自 `ui/prefabs/dialogs/WorldMapDialog.prefab`
   *
   * prefab 由 Game 场景静态注入（`Game.worldMapDialogPrefab` → `WorldMapBody.setPrefab`）。
   * 没注入、或 prefab 里 @property 引用有缺（改坏了）时直接抛错（fail fast，#1857 批 2）——
   * 与角色信息弹窗同口径：绑定缺失必须暴露，不再画第二套地图几何。
   */
  private mount(dialog: Node) {
    const prefab = WorldMapBody.getPrefab();
    if (!prefab) {
      throw new Error("[world-map] WorldMapDialog.prefab not injected: Game.scene worldMapDialogPrefab unbound (#1857 fail fast)");
    }
    const root = instantiate(prefab);
    dialog.addChild(root);
    const view = root.getComponent(WorldMapBody);
    const mapArea = view?.mapArea ?? null;
    if (!view || !view.isComplete() || !mapArea) {
      root.destroy();
      throw new Error("[world-map] WorldMapDialog.prefab not injected: Game.scene worldMapDialogPrefab unbound (#1857 fail fast)");
    }
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    root.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    this.bodyView = view;
    this.areaNode = mapArea;
    hideStaticPreview(mapArea);
    this.paintRoute(mapArea);
    this.paintNodes(mapArea);
    this.showHereCurrent();
  }

  /** 连线（#1470）：快照 worldMapEdges —— 实线照画、虚线按 dash/gap 断续（层名沿用 route 分层）。
   *  #1495：`curve` 非 0 时走二次贝塞尔（控制点 = 中点 + 法线 × curve，公式在 worldMapCurve），
   *  虚线沿曲线按弧长切段（以前按两点直线距离切，曲线上会跨过弧顶）。 */
  private paintRoute(area: Node) {
    const { color, width, dash, gap } = worldMapLayout.route;
    const { sampleStep } = worldMapLayout.curve;
    const layer = new Node("world_map_route");
    layer.addComponent(UITransform);
    const g = layer.addComponent(Graphics);
    g.strokeColor = color;
    g.lineWidth = width;
    const positionOf = new Map(worldMapNodes.map((n) => [n.mapId, n]));
    const centerOf = (mapId: string) => {
      const node = positionOf.get(mapId);
      if (!node) return null;
      return toAreaPoint(node.x, node.y);
    };
    for (const edge of worldMapEdges) {
      const a = centerOf(edge.fromMapId);
      const b = centerOf(edge.toMapId);
      if (!a || !b) continue; // 端点没画出来（理论不可达，服务端保证两端都有节点）：少画一条线比崩好
      const curve = edge.curve ?? 0;
      const control = edgeControlPoint(a, b, curve);
      if (edge.style === "solid") {
        // 实线：一笔到底（有弧度就贝塞尔）
        g.moveTo(a.x, a.y);
        if (curve) g.quadraticCurveTo(control.x, control.y, b.x, b.y);
        else g.lineTo(b.x, b.y);
        g.stroke();
        continue;
      }
      if (edge.style === "dashed") {
        // 虚线：先离散成折线（直线就是两点），再按弧长切段
        const points = curve ? sampleQuadratic(a, control, b, sampleStep) : [a, b];
        for (const [from, to] of dashSegments(points, dash, gap)) {
          g.moveTo(from.x, from.y);
          g.lineTo(to.x, to.y);
        }
        g.stroke();
        continue;
      }
    }
    area.addChild(layer);
  }

  /** 图节点（#1470）：快照 worldMapNodes —— 样式按 maps 的图类型派生：
   *  安全图 = 主城金点 + 光环 + 大字名，野外骨白点（Boss 朱红），名字用快照 label */
  private paintNodes(area: Node) {
    const node = worldMapLayout.node;
    const roleLevel = WorldMapDialog.openedRoleLevel();
    for (const entry of worldMapNodes) {
      const info = maps.get(entry.mapId);
      const mapType = info?.type ?? "";
      // 主城样式 = 安全图（type "0"，#1177 起类型码的字面量口径）；Boss（"2"）走高段朱红
      const isAnchor = mapType === "0";
      const isBoss = mapType === "2";
      // 快照画布坐标（原点左上、y 轴向上）→ 弹窗画域（平移半格，不翻转 —— toAreaPoint）
      const local = toAreaPoint(entry.x, entry.y);
      const x = local.x;
      const y = local.y;
      const level = info?.level ?? 0;
      const locked = mapLevelLocked(level, roleLevel);

      // 主城光环（低透明大圆，独立节点画在最底层之上）
      if (isAnchor) {
        const glow = new Node(`${entry.mapId}_glow`);
        glow.addComponent(UITransform);
        const gg = glow.addComponent(Graphics);
        gg.circle(x, y, node.glowRadius);
        gg.fillColor = node.glowColor;
        gg.fill();
        area.addChild(glow);
      }

      // 节点本体
      const dot = new Node(`${entry.mapId}_dot`);
      dot.addComponent(UITransform).setContentSize(new Size(node.glowRadius * 2, node.glowRadius * 2));
      dot.setPosition(new Vec3(x, y, 0));
      const g = dot.addComponent(Graphics);
      if (isAnchor) {
        g.circle(0, 0, node.cityRadius);
        g.fillColor = node.cityDotColor;
        g.fill();
        g.strokeColor = node.cityStroke;
        g.lineWidth = 1.4;
        g.stroke();
      } else {
        g.circle(0, 0, node.fieldRadius);
        g.fillColor = locked ? node.fieldLowColor : isBoss || level >= node.highLevel ? node.fieldHighColor : node.fieldColor;
        g.fill();
      }
      area.addChild(dot);

      // 名字（主城大字在点上方 + 等级行在点下方；野外小字在点下方；锁定态压暗）
      // 节点大字 = 快照 label 剥掉类型后缀（后缀清单在配置，label 真相在快照）
      let title = mapLabelOf(entry.mapId);
      for (const suffix of worldMapLayout.texts.stripSuffixes) title = title.split(suffix).join("");
      if (isAnchor) {
        area.addChild(UiHelper.createLabel(`${entry.mapId}_name`, title, locked ? T.text[4] : node.cityColor,
          node.cityFontSize, new Vec2(x, y + node.cityRadius + 14), node.cityLabelSize));
        // 等级行只有 `Lv.N`（#1503）：原先还拼了「主城 / 中立区」的类型后缀，那是配置里写死的词、
        // 不是数据 —— 用户看图时既对不上自己的地图名，也分不清它从哪来，直接不要。
        area.addChild(UiHelper.createLabel(`${entry.mapId}_lv`, `Lv.${level}`,
          node.cityLvColor, node.cityLvFontSize, new Vec2(x, y - node.cityRadius - 6), node.cityLvLabelSize));
      } else {
        area.addChild(UiHelper.createLabel(`${entry.mapId}_name`, title, locked ? T.text[4] : node.nameColor,
          node.nameFontSize, new Vec2(x, y - node.fieldRadius - 7), node.nameLabelSize));
      }

      // 点击热区（盖住圆 + 名字；主城用大热区）
      const hit = new Node(`${entry.mapId}_hit`);
      const hot = isAnchor ? node.glowRadius * 2 : 26;
      hit.addComponent(UITransform).setContentSize(new Size(hot, isAnchor ? hot : 20));
      hit.setPosition(new Vec3(x, y + (isAnchor ? 0 : -4), 0));
      area.addChild(hit);
      bindPointerAction(hit, () => this.selectNode(entry.mapId), this);
    }
  }

  /** 底部详情横条默认态：当前位置 */
  private showHereCurrent() {
    const currentMapId = StorageManager.findOnlineRole()?.onMap ?? "";
    this.setHere(`${worldMapLayout.texts.herePrefix} ${mapLabelOf(currentMapId)}`, T.text[2], "");
  }

  /** 底部详情横条详情态：点节点后显示名称 / 等级 / 锁定提示或步行提示 */
  private setHere(text: string, color: Color, goText: string) {
    // prefab 是唯一路径（#1857 fail fast）：Label 在 WorldMapBody 里，只换文案不重建节点
    this.bodyView!.setHere(text, color, goText);
  }

  /**
   * 点节点（#2053）：高亮 + 详情 → 关本窗、开该图预览
   *
   * 锁定节点只提示不打开；未锁定节点一律转给 SmallMap 的回调（它负责先关世界地图再开预览，
   * 两窗不叠）。目标图是当前图时回调里的预览仍是可交互那份，寻路 / 传送能力不丢。
   */
  private selectNode(mapId: string) {
    this.paintSelected(mapId);
    const level = maps.get(mapId)?.level ?? 0;
    const roleLevel = WorldMapDialog.openedRoleLevel();
    if (mapLevelLocked(level, roleLevel)) {
      this.setHere(`${mapLabelOf(mapId)} · ${worldMapLayout.texts.lockedTip.replace("{level}", String(level))}`, T.amber, "");
      return;
    }
    this.setHere(`${mapLabelOf(mapId)} · Lv.${level}`, T.gold[4], worldMapLayout.texts.previewText);
    this.openPreview?.(mapId);
  }

  /** 选中标记：金色描边圈套在节点上（换选中即挪动，销毁随弹窗） */
  private paintSelected(mapId: string) {
    const entry = worldMapNodes.find((n) => n.mapId === mapId);
    if (!entry) return;
    if (this.selectedMarker && this.selectedMarker.isValid) this.selectedMarker.destroy();
    const marker = new Node(`${mapId}_selected`);
    marker.addComponent(UITransform);
    const local = toAreaPoint(entry.x, entry.y);
    marker.setPosition(new Vec3(local.x, local.y, 1));
    const g = marker.addComponent(Graphics);
    g.circle(0, 0, worldMapLayout.node.fieldRadius + 4);
    g.strokeColor = worldMapLayout.node.selectedColor;
    g.lineWidth = 1.4;
    g.stroke();
    this.areaNode?.addChild(marker);
    this.selectedMarker = marker;
  }
}
