/**
 * 世界地图总览弹窗（#1423，稿 27-world-map）
 *
 * 三主城体系的全图总览：左区 760×470 画域块色带 / 步行链路 / 62 图节点（名字取配置快照
 * `mapLabelOf`，锁定态按 `mapLevelLocked` 置灰），右栏五张域卡 + 底部「你在 X」条。
 * 摆位与颜色全部来自 `worldMapLayout`，本组件不写坐标字面量。
 *
 * ## 绘制分层（一节点一渲染组件，#1394 教训）
 * area 下每层 Graphics 各占独立节点：blobs → route → glow → dots → labels，叠放顺序即 addChild 顺序。
 *
 * ## 交互
 * - 入口：小地图 rail「世界」按钮 / M 键（Game 全局监听）；重复触发即关闭（BaseDialog toggle）
 * - 点节点：右栏底部条显示「名称 · 等级 / 锁定提示」+「沿链路步行前往」
 * - 点**当前所在图**的节点：直接转开本图预览（MapPreviewDialog，寻路 / 传送能力不丢）
 * - 刻意不做弹窗内直达传送（#1423 拍板「先全部靠走路」，重开条件：用户开口）
 */
import { Color, Graphics, Label, Node, Size, UITransform, Vec2, Vec3 } from "cc";
import { worldMapLayout } from "../../../configs/layout/worldMap";
import { dialogFootLayout } from "../../../configs/layout/dialogs/frame";
import { mapLabelOf, mapLevelLocked, maps } from "../../../configs/game-config";
import StorageManager from "../../core/StorageManager";
import { T } from "../../../configs/layout/tokens";
import { bindPointerAction } from "../../utils/input/Pointer";
import UiHelper from "../../helpers/UiHelper";
import BaseDialog from "./dialog-kit";

/** 带底板 + 子内容的通用小节点（Graphics 画圆角矩形，坐标以中心为原点） */
function cardNode(name: string, size: Size, fill: Color, stroke: Color): Node {
  const node = new Node(name);
  node.addComponent(UITransform).setContentSize(size);
  const g = node.addComponent(Graphics);
  g.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, 6);
  g.fillColor = fill;
  g.fill();
  g.strokeColor = stroke;
  g.lineWidth = 1;
  g.stroke();
  return node;
}

export default class WorldMapDialog extends BaseDialog {
  /** 点「当前所在图」节点时转开本图预览（SmallMap 注入，避免与本弹窗互持） */
  private openPreview: (() => void) | null = null;
  /** 右栏底部条（默认显示当前位置；点节点后显示详情） */
  private hereLabel: Node | null = null;
  private hereGo: Node | null = null;
  /** 选中标记（金色描边圈；换选中即挪动） */
  private selectedMarker: Node | null = null;
  /** 地图区容器（选中标记挂在它下面，坐标系与节点一致） */
  private areaNode: Node | null = null;

  constructor(openPreview: (() => void) | null = null) {
    super();
    this.openPreview = openPreview;
  }

  open() {
    this.openFrame(
      {
        name: worldMapLayout.name,
        title: worldMapLayout.title,
        eyebrow: worldMapLayout.eyebrow,
        size: worldMapLayout.size,
        foot: dialogFootLayout(worldMapLayout.size, 380),
        footTexts: { left: worldMapLayout.foot.left, right: worldMapLayout.foot.right },
      },
      (dialog) => this.build(dialog),
    );
  }

  protected onClose(): void {
    this.hereLabel = null;
    this.hereGo = null;
    this.selectedMarker = null;
    this.areaNode = null;
  }

  // ── 内容构建 ──

  private build(dialog: Node) {
    const area = UiHelper.createGroupNode(worldMapLayout.mapArea.name, worldMapLayout.mapArea.position.clone());
    area.addComponent(UITransform).setContentSize(worldMapLayout.mapArea.size);
    dialog.addChild(area);
    this.areaNode = area;

    this.paintBlobs(area);
    this.paintRoute(area);
    this.paintZoneLabels(area);
    this.paintNodes(area);
    this.buildSide(dialog);
  }

  /** 域块色带：低透明多边形，画在最底层（独立节点，一节点一渲染组件） */
  private paintBlobs(area: Node) {
    const layer = new Node("world_map_blobs");
    layer.addComponent(UITransform);
    const g = layer.addComponent(Graphics);
    for (const blob of worldMapLayout.blobs) {
      const pts = blob.points[0];
      g.fillColor = blob.fill;
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.close();
      g.fill();
    }
    area.addChild(layer);
  }

  /** 步行链路：按 nodes 数组顺序的虚线折线（行进路线；#1423 拍板先全靠走路） */
  private paintRoute(area: Node) {
    const { color, dash, gap } = worldMapLayout.route;
    const layer = new Node("world_map_route");
    layer.addComponent(UITransform);
    const g = layer.addComponent(Graphics);
    g.strokeColor = color;
    g.lineWidth = 1;
    const nodes = worldMapLayout.nodes;
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i].position;
      const b = nodes[i + 1].position;
      const dist = Vec2.distance(a, b);
      const dir = new Vec2(b.x - a.x, b.y - a.y).normalize();
      let walked = 0;
      while (walked < dist) {
        const segEnd = Math.min(walked + dash, dist);
        g.moveTo(a.x + dir.x * walked, a.y + dir.y * walked);
        g.lineTo(a.x + dir.x * segEnd, a.y + dir.y * segEnd);
        g.stroke();
        walked = segEnd + gap;
      }
    }
    area.addChild(layer);
  }

  /** 域名标注：大字域名 + 小字英文 */
  private paintZoneLabels(area: Node) {
    const layer = new Node("world_map_zone_labels");
    layer.addComponent(UITransform);
    for (const zl of worldMapLayout.zoneLabels) {
      layer.addChild(UiHelper.createLabel(`zone_${zl.text}`, zl.text, T.gold[4], worldMapLayout.node.cityFontSize,
        new Vec2(zl.position.x, zl.position.y + 12), new Size(160, 22)));
      layer.addChild(UiHelper.createLabel(`zone_en_${zl.text}`, zl.en, T.text[4], 9,
        new Vec2(zl.position.x, zl.position.y - 2), new Size(200, 12)));
    }
    area.addChild(layer);
  }

  /** 62 图节点：主城金点 + 光环，野外骨白点（Lv.55+ 朱红），名字用快照 label */
  private paintNodes(area: Node) {
    const node = worldMapLayout.node;
    const roleLevel = StorageManager.findOnlineRole()?.level ?? 0;
    for (const entry of worldMapLayout.nodes) {
      const isAnchor = entry.type !== "field";
      const info = maps.get(entry.mapId);
      const level = info?.level ?? 0;
      const locked = mapLevelLocked(level, roleLevel);

      // 主城光环（低透明大圆，独立节点画在最底层之上）
      if (isAnchor) {
        const glow = new Node(`${entry.mapId}_glow`);
        glow.addComponent(UITransform);
        const gg = glow.addComponent(Graphics);
        gg.circle(entry.position.x, entry.position.y, node.glowRadius);
        gg.fillColor = node.glowColor;
        gg.fill();
        area.addChild(glow);
      }

      // 节点本体
      const dot = new Node(`${entry.mapId}_dot`);
      dot.addComponent(UITransform).setContentSize(new Size(node.glowRadius * 2, node.glowRadius * 2));
      dot.setPosition(new Vec3(entry.position.x, entry.position.y, 0));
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
        g.fillColor = locked ? node.fieldLowColor : level >= node.highLevel ? node.fieldHighColor : node.fieldColor;
        g.fill();
      }
      area.addChild(dot);

      // 名字（主城大字在点上方 + 等级行在点下方；野外小字在点下方；锁定态压暗）
      // 节点大字 = 快照 label 剥掉类型后缀（后缀清单在配置，label 真相在快照）
      let title = mapLabelOf(entry.mapId);
      for (const suffix of worldMapLayout.texts.stripSuffixes) title = title.split(suffix).join("");
      if (isAnchor) {
        area.addChild(UiHelper.createLabel(`${entry.mapId}_name`, title, locked ? T.text[4] : node.cityColor,
          node.cityFontSize, new Vec2(entry.position.x, entry.position.y + node.cityRadius + 14), node.cityLabelSize));
        area.addChild(UiHelper.createLabel(`${entry.mapId}_lv`, `Lv.${level} ${entry.type === "hub" ? worldMapLayout.texts.anchorSuffix.hub : worldMapLayout.texts.anchorSuffix.city}`,
          node.cityLvColor, node.cityLvFontSize, new Vec2(entry.position.x, entry.position.y - node.cityRadius - 6), node.cityLvLabelSize));
      } else {
        area.addChild(UiHelper.createLabel(`${entry.mapId}_name`, title, locked ? T.text[4] : node.nameColor,
          node.nameFontSize, new Vec2(entry.position.x, entry.position.y - node.fieldRadius - 7), node.nameLabelSize));
      }

      // 点击热区（盖住圆 + 名字；主城用大热区）
      const hit = new Node(`${entry.mapId}_hit`);
      const hot = isAnchor ? node.glowRadius * 2 : 26;
      hit.addComponent(UITransform).setContentSize(new Size(hot, isAnchor ? hot : 20));
      hit.setPosition(new Vec3(entry.position.x, entry.position.y + (isAnchor ? 0 : -4), 0));
      area.addChild(hit);
      bindPointerAction(hit, () => this.selectNode(entry.mapId), this);
    }
  }

  /** 右栏：五张域卡 + 底部「你在 X」条 */
  private buildSide(dialog: Node) {
    const side = UiHelper.createGroupNode(worldMapLayout.side.name, worldMapLayout.side.position.clone());
    side.addComponent(UITransform).setContentSize(worldMapLayout.side.size);
    dialog.addChild(side);

    const card = worldMapLayout.sideCard;
    const node0 = worldMapLayout.node;
    let y = worldMapLayout.side.size.height / 2 - card.size.height / 2;
    for (const info of worldMapLayout.zoneCards) {
      // 城卡金描边 + 微金底，域卡素底（稿 .domcard / .domcard.city）
      const node = cardNode(`zone_card_${info.title}`, card.size,
        info.city ? node0.zoneCardCityFill : node0.zoneCardFill,
        info.city ? T.gold[3] : T.line[2]);
      node.setPosition(new Vec3(0, y, 0));
      // 城卡不数图（文案固定），域卡只数等级区间内的野外图
      const count = info.city
        ? worldMapLayout.texts.cityCardCount
        : `图 ×${worldMapLayout.nodes.filter((n) => {
            const level = maps.get(n.mapId)?.level ?? 0;
            return n.type === "field"
              && (info.lvMin === undefined || level >= info.lvMin)
              && (info.lvMax === undefined || level <= info.lvMax);
          }).length}`;
      node.addChild(UiHelper.createLabel(`${info.title}_t`, info.title, card.titleColor, card.titleFontSize,
        new Vec2(0, card.size.height / 2 - card.titleSize.height), card.titleSize));
      node.addChild(UiHelper.createLabel(`${info.title}_d`, info.desc, card.descColor, card.descFontSize,
        new Vec2(0, -2), card.descSize));
      node.addChild(UiHelper.createLabel(`${info.title}_c`, count, card.countColor, card.countFontSize,
        new Vec2(0, -card.size.height / 2 + card.countSize.height / 2 + 1), card.countSize));
      side.addChild(node);
      y -= card.size.height + card.gap;
    }

    // 底部「你在 X」条（默认当前位置；点节点后显示详情）
    const hereSize = worldMapLayout.here.size;
    const here = cardNode("world_map_here", hereSize, node0.hereFill, T.line[2]);
    here.setPosition(new Vec3(0, y + card.gap));
    this.hereLabel = UiHelper.createLabel("world_map_here_text", "", worldMapLayout.here.color, worldMapLayout.here.fontSize,
      new Vec2(-4, 0), new Size(hereSize.width - 76, hereSize.height));
    here.addChild(this.hereLabel);
    this.hereGo = UiHelper.createLabel("world_map_here_go", "", T.text.onGold, worldMapLayout.here.goFontSize,
      new Vec2(hereSize.width / 2 - 38, 0), worldMapLayout.here.goSize);
    here.addChild(this.hereGo);
    side.addChild(here);
    this.showHereCurrent();
  }

  /** 底部条默认态：当前位置 */
  private showHereCurrent() {
    const currentMapId = StorageManager.findOnlineRole()?.onMap ?? "";
    this.setHere(`${worldMapLayout.texts.herePrefix} ${mapLabelOf(currentMapId)}`, T.text[2], "");
  }

  /** 底部条详情态：点节点后显示名称 / 等级 / 锁定提示或步行提示 */
  private setHere(text: string, color: Color, goText: string) {
    if (!this.hereLabel || !this.hereGo) return;
    const labelComp = this.hereLabel.getComponent(Label);
    if (labelComp) {
      labelComp.string = text;
      labelComp.color = color;
    }
    const goComp = this.hereGo.getComponent(Label);
    if (goComp) goComp.string = goText;
  }

  /** 点节点：高亮 + 详情；当前图节点直接转开本图预览 */
  private selectNode(mapId: string) {
    this.paintSelected(mapId);
    const currentMapId = StorageManager.findOnlineRole()?.onMap ?? "";
    const level = maps.get(mapId)?.level ?? 0;
    const roleLevel = StorageManager.findOnlineRole()?.level ?? 0;
    if (mapId === currentMapId) {
      this.setHere(`${mapLabelOf(mapId)} · Lv.${level}`, T.gold[4], worldMapLayout.texts.previewText);
      // 当前图节点：转开本图预览（寻路 / 传送在那边）
      this.openPreview?.();
      return;
    }
    if (mapLevelLocked(level, roleLevel)) {
      this.setHere(`${mapLabelOf(mapId)} · ${worldMapLayout.texts.lockedTip.replace("{level}", String(level))}`, T.amber, "");
      return;
    }
    this.setHere(`${mapLabelOf(mapId)} · Lv.${level}`, T.text[2], worldMapLayout.texts.walkTip);
  }

  /** 选中标记：金色描边圈套在节点上（换选中即挪动，销毁随弹窗） */
  private paintSelected(mapId: string) {
    const entry = worldMapLayout.nodes.find((n) => n.mapId === mapId);
    if (!entry) return;
    if (this.selectedMarker && this.selectedMarker.isValid) this.selectedMarker.destroy();
    const marker = new Node(`${mapId}_selected`);
    marker.addComponent(UITransform);
    marker.setPosition(new Vec3(entry.position.x, entry.position.y, 1));
    const g = marker.addComponent(Graphics);
    g.circle(0, 0, worldMapLayout.node.fieldRadius + 4);
    g.strokeColor = worldMapLayout.node.selectedColor;
    g.lineWidth = 1.4;
    g.stroke();
    this.areaNode?.addChild(marker);
    this.selectedMarker = marker;
  }
}
