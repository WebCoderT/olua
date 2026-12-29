/**
 * 世界地图总览弹窗（#1423 稿 27；#1470 起节点与连线配置驱动）
 *
 * 根即整窗：`WorldMapDialog.prefab` 根即底板（741×540，关闭 / Draggable /
 * DialogFocusRaise 全烘在根上），prefabs 里只留一枚 `world_map_area`（660×380）
 * 作为唯一画域。连线、图节点与选中圈都画在它下面，不依赖已移除的静态装饰层 /
 * 底部详情条；坐标口径与管理端画布、服务端 `WORLD_MAP_CANVAS_*` 三端一致。
 *
 * 节点摆位与连线来自快照 `worldMapNodes` / `worldMapEdges`（管理端「世界地图」
 * 编辑器摆的）—— 没摆的图不进世界地图，两段全空就是空画布。地图名取快照
 * `mapLabelOf`、锁定态按 `judgeLevelOf` 判 `mapLevelLocked`，外观取 `tokens.ts`。
 *
 * ## 交互
 * - 入口：小地图弹窗「世界地图」按钮 / NPC `worldmap`；重复触发即关闭（BaseDialog toggle）
 * - 点**未锁定**节点：关掉本窗 → 打开该节点的地图预览（SmallMap 注入的回调）。
 *   当前图 = 可交互预览（寻路 / 传送不丢）；别的图 = 只读预览（只看图 + 快照标记）。
 * - 点**锁定**节点：只飘提示「名称 · 需累计 N 级进入」，不关窗、不打开预览
 * - 刻意不做弹窗内直达传送（#1423 拍板「先全部靠走路」，重开条件：用户开口）
 */
import { Color, Graphics, Label, Node, UITransform } from "cc";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { getText } from "../../../configs/texts";
import { toAreaPoint, WORLD_MAP_ROUTE, WORLD_MAP_HIGH_LEVEL, MAP_NAME_SUFFIXES } from "../../../configs/worldMap";
import { dashSegments, edgeControlPoint, sampleQuadratic } from "../../utils/layout/worldMapCurve";
import { mapLabelOf, mapLevelLocked, maps, worldMapEdges, worldMapNodes } from "../../../configs/game-config";
import StorageManager from "../../core/StorageManager";
import { judgeLevelOf } from "../../core/level-gate";
import { T } from "../../../configs/tokens";
import GameUiHelper from "../../helpers/GameUiHelper";
import { bindPointerAction } from "../../utils/input/Pointer";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import WorldMapBody, { WorldMapNodeData } from "./WorldMapBody";

/** 图节点几何（画布单位；配色全部取 tokens.ts） */
const NODE_RADIUS = 5;
const NODE_HIT_SIZE = 44;
const NODE_LABEL_WIDTH = 120;
const NODE_LABEL_HEIGHT = 18;
const ROUTE_LINE_WIDTH = 1.6;
const SELECTED_LINE_WIDTH = 2;

export default class WorldMapDialog extends BaseDialog {
  /** 点节点时转开该图预览（SmallMap 注入，避免与本弹窗互持） */
  private openPreview: ((mapId: string) => void) | null = null;
  /** prefab 本体（唯一内容来源；只取 mapArea） */
  private bodyView: WorldMapBody | null = null;
  /** 连线层（挂在 mapArea 下） */
  private routeGraphics: Graphics | null = null;
  /** 选中高亮层（挂在 mapArea 下，压在图节点之上） */
  private selectedGraphics: Graphics | null = null;

  constructor(openPreview: ((mapId: string) => void) | null = null) {
    super();
    this.openPreview = openPreview;
  }

  /** 打开 / 关闭（重复点即关闭） */
  open() {
    this.openStaticRoot(() => this.build());
  }

  protected onClose(): void {
    this.bodyView = null;
    this.routeGraphics = null;
    this.selectedGraphics = null;
  }

  // ── 内容构建 ──

  /**
   * 判门槛用几级（#2047/#2103）：有角色 → **累计等级**（`judgeLevelOf`），没角色 → 0
   *
   * 与传送弹窗同一把尺子。返回 0 交给 `mapLevelLocked` 的「角色等级未知不判」口径。
   */
  private static openedRoleLevel(): number {
    const role = StorageManager.findOnlineRole();
    return role ? judgeLevelOf(role) : 0;
  }

  /** 实例化根即整窗本体 prefab；缺注入或 @property 不全直接 fail-fast */
  private build(): Node {
    const prefab = WorldMapBody.getPrefab();
    if (!prefab) {
      throw new Error("[world-map] WorldMapDialog.prefab 未注入：请确认 Game.scene worldMapDialogPrefab 已绑定（#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(WorldMapBody);
    const missing = view ? view.missingRefs() : WorldMapBody.contractFields.slice();
    if (!view || missing.length > 0) {
      node.destroy();
      throw new Error(
        `[world-map] WorldMapDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 WorldMapBody 的 @property（#1857 fail fast）`,
      );
    }
    this.bodyView = view;
    bindRootCloseButton(view.closeButton!, node);
    this.paintRoute();
    this.paintNodes();
    this.createSelectedLayer();
    return node;
  }

  /** 在唯一画域 `world_map_area` 下建一枚动态绘制层（地图数据图形，非静态 UI 件） */
  private createLayer(name: string, color: Color, lineWidth: number): Graphics {
    const area = this.bodyView!.mapArea!;
    const layer = new Node(name);
    const transform = layer.addComponent(UITransform);
    const areaSize = area.getComponent(UITransform)?.contentSize;
    if (areaSize) transform.setContentSize(areaSize);
    const g = layer.addComponent(Graphics);
    g.strokeColor = color.clone();
    g.lineWidth = lineWidth;
    area.addChild(layer);
    return g;
  }

  /** 连线（#1470）：快照 worldMapEdges —— 实线照画、虚线沿弧长切段（#1495 贝塞尔） */
  private paintRoute() {
    const { dash, gap, sampleStep } = WORLD_MAP_ROUTE;
    this.routeGraphics = this.createLayer("world_map_route", T.line[3], ROUTE_LINE_WIDTH);
    const g = this.routeGraphics;
    const positionOf = new Map(worldMapNodes.map((n) => [n.mapId, n]));
    const centerOf = (mapId: string) => {
      const node = positionOf.get(mapId);
      if (!node) return null;
      return toAreaPoint(node.x, node.y);
    };
    for (const edge of worldMapEdges) {
      const a = centerOf(edge.fromMapId);
      const b = centerOf(edge.toMapId);
      if (!a || !b) continue; // 端点没画出来（理论不可达）：少画一条线比崩好
      const curve = edge.curve ?? 0;
      const control = edgeControlPoint(a, b, curve);
      if (edge.style === "solid") {
        g.moveTo(a.x, a.y);
        if (curve) g.quadraticCurveTo(control.x, control.y, b.x, b.y);
        else g.lineTo(b.x, b.y);
        g.stroke();
        continue;
      }
      if (edge.style === "dashed") {
        const points = curve ? sampleQuadratic(a, control, b, sampleStep) : [a, b];
        for (const [from, to] of dashSegments(points, dash, gap)) {
          g.moveTo(from.x, from.y);
          g.lineTo(to.x, to.y);
        }
        g.stroke();
      }
    }
  }

  /**
   * 图节点（#1470 数据 / #2157 外观）：快照决定「画哪些、画在哪、叫什么、几级」；
   * 画在 `world_map_area` 里，配色取 tokens，点击回调转给 `selectNode`。
   */
  private paintNodes() {
    const roleLevel = WorldMapDialog.openedRoleLevel();
    for (const entry of worldMapNodes) {
      const info = maps.get(entry.mapId);
      const mapType = info?.type ?? "";
      // 主城 = 安全图（type "0"）；Boss（"2"）或等级达标 → 高段（阈值来自快照 level）
      const isCity = mapType === "0";
      const isHigh = mapType === "2" || (info?.level ?? 0) >= WORLD_MAP_HIGH_LEVEL;
      const level = info?.level ?? 0;
      const locked = mapLevelLocked(level, roleLevel);

      // 名字 = 快照 label 剥掉类型后缀（后缀清单是纯数据，label 真相在快照）
      let name = mapLabelOf(entry.mapId);
      for (const suffix of MAP_NAME_SUFFIXES) name = name.split(suffix).join("");

      const data: WorldMapNodeData = {
        point: toAreaPoint(entry.x, entry.y),
        name,
        level,
        kind: isCity ? "city" : isHigh ? "high" : "field",
        locked,
        onClick: () => this.selectNode(entry.mapId),
      };
      this.drawNode(data);
    }
  }

  /** 在画域里画一枚图节点（圆点 + 名字 + 点击热区） */
  private drawNode(data: WorldMapNodeData) {
    const dot = new Node(`wm_node_${data.name}`);
    const transform = dot.addComponent(UITransform);
    transform.setContentSize(NODE_HIT_SIZE, NODE_HIT_SIZE);
    dot.setPosition(data.point.x, data.point.y, 0);
    this.bodyView!.mapArea!.addChild(dot);

    const g = dot.addComponent(Graphics);
    const fill = data.locked
      ? T.text[4]
      : data.kind === "city"
        ? T.gold[4]
        : data.kind === "high"
          ? T.ember[2]
          : T.text[1];
    g.fillColor = fill.clone();
    g.circle(0, 0, NODE_RADIUS);
    g.fill();
    if (!data.locked && data.kind !== "field") {
      g.strokeColor = (data.kind === "city" ? T.gold[2] : T.ember[4]).clone();
      g.lineWidth = 1.5;
      g.circle(0, 0, NODE_RADIUS + 4);
      g.stroke();
    }

    const labelNode = new Node("wm_node_name");
    const labelTransform = labelNode.addComponent(UITransform);
    labelTransform.setContentSize(NODE_LABEL_WIDTH, NODE_LABEL_HEIGHT);
    labelNode.setPosition(0, NODE_RADIUS + 11, 0);
    const label = labelNode.addComponent(Label);
    label.string = data.name;
    label.fontSize = 11;
    label.lineHeight = NODE_LABEL_HEIGHT;
    label.color = (data.locked ? T.text[4] : T.text[1]).clone();
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    dot.addChild(labelNode);

    bindPointerAction(dot, () => data.onClick(), this);
  }

  /** 选中高亮层（压在图节点之上，只按数据摆位画圈） */
  private createSelectedLayer() {
    this.selectedGraphics = this.createLayer("world_map_selected", T.gold[4], SELECTED_LINE_WIDTH);
  }

  /**
   * 点节点（#2053）：高亮 + 判定 → 关本窗、开该图预览
   *
   * 锁定节点只飘提示不打开；未锁定节点一律转给 SmallMap 的回调（它负责先关世界地图再开预览）。
   */
  private selectNode(mapId: string) {
    this.paintSelected(mapId);
    const level = maps.get(mapId)?.level ?? 0;
    const roleLevel = WorldMapDialog.openedRoleLevel();
    if (mapLevelLocked(level, roleLevel)) {
      GameUiHelper.createTipText(getText("world_map_node_locked", { map: mapLabelOf(mapId), level }));
      return;
    }
    this.openPreview?.(mapId);
  }

  /** 选中标记：高亮圈只在画域里按数据重画 */
  private paintSelected(mapId: string) {
    const g = this.selectedGraphics;
    if (!g) return;
    g.clear();
    const entry = worldMapNodes.find((n) => n.mapId === mapId);
    if (!entry) return;
    const point = toAreaPoint(entry.x, entry.y);
    g.circle(point.x, point.y, NODE_RADIUS + 8);
    g.stroke();
  }
}
