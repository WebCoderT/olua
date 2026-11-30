/**
 * 世界地图总览弹窗（#1423 稿 27；#1470 起节点与连线配置驱动；#1478 起无写死装饰）
 *
 * 节点摆位与连线来自快照 `worldMapNodes` / `worldMapEdges`（管理端「世界地图」编辑器
 * 摆的）—— 没摆的图不进世界地图，两段全空就是空画布。左区 760×560 画域：连线
 * （实线 / 虚线）→ 图节点（样式按 maps 的图类型派生：安全图金点 + 光环、野外骨白点、
 * Boss 朱红；名字取快照 `mapLabelOf`、锁定态按 `mapLevelLocked` 置灰），右栏卡片按
 * 快照推导（每张安全图一张城卡 + 野外 / Boss 聚合卡，#1478 起不再写死旧地图的域卡）
 * + 底部「你在 X」条。摆位与颜色全部来自 `worldMapLayout` + 快照，本组件不写坐标字面量。
 *
 * ## 绘制分层（一节点一渲染组件，#1394 教训）
 * area 下每层 Graphics 各占独立节点：route → glow → dots，叠放顺序即 addChild 顺序。
 *
 * ## 交互
 * - 入口：小地图 rail「世界」按钮 / M 键（Game 全局监听）；重复触发即关闭（BaseDialog toggle）
 * - 点节点：右栏底部条显示「名称 · 等级 / 锁定提示」+「沿链路步行前往」
 * - 点**当前所在图**的节点：直接转开本图预览（MapPreviewDialog，寻路 / 传送能力不丢）
 * - 刻意不做弹窗内直达传送（#1423 拍板「先全部靠走路」，重开条件：用户开口）
 */
import { Color, Graphics, instantiate, Label, Node, Size, UITransform, Vec2, Vec3 } from "cc";
import { toAreaPoint, worldMapLayout } from "../../../configs/layout/worldMap";
import { dashSegments, edgeControlPoint, sampleQuadratic } from "../../utils/layout/worldMapCurve";
import { dialogFootLayout } from "../../../configs/layout/dialogs/frame";
import { mapLabelOf, mapLevelLocked, maps, worldMapEdges, worldMapNodes } from "../../../configs/game-config";
import StorageManager from "../../core/StorageManager";
import { T } from "../../../configs/layout/tokens";
import { bindPointerAction } from "../../utils/input/Pointer";
import UiHelper from "../../helpers/UiHelper";
import BaseDialog from "./dialog-kit";
import WorldMapBody from "./WorldMapBody";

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
  /** prefab 本体（有值 = 走 prefab 路径；卡片 / 「你在」条由它承载） */
  private bodyView: WorldMapBody | null = null;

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
      (dialog) => this.mount(dialog),
    );
  }

  protected onClose(): void {
    this.hereLabel = null;
    this.hereGo = null;
    this.selectedMarker = null;
    this.areaNode = null;
    this.bodyView = null;
  }

  // ── 内容构建 ──

  /**
   * 挂本体（#1572）：内容层优先来自 `ui/prefabs/dialogs/WorldMapDialog.prefab`
   *
   * prefab 由 Game 场景静态注入（`Game.worldMapDialogPrefab` → `WorldMapBody.setPrefab`）。
   * 没注入、或 prefab 里 @property 引用有缺（改坏了）时退回代码手拼 —— 与角色信息弹窗同口径，
   * 不让一份没绑好的 prefab 把世界地图弹窗变成打不开。
   */
  private mount(dialog: Node) {
    const prefab = WorldMapBody.getPrefab();
    if (!prefab) {
      console.warn("[world-map] WorldMapDialog.prefab 未注入：请确认 Game 场景的 worldMapDialogPrefab 字段已绑定，本次按旧工厂绘制");
      this.buildLegacy(dialog);
      return;
    }
    const root = instantiate(prefab);
    dialog.addChild(root);
    const view = root.getComponent(WorldMapBody);
    const mapArea = view?.mapArea ?? null;
    if (!view || !view.isComplete() || !mapArea) {
      console.warn("[world-map] WorldMapDialog.prefab 引用不全：请检查 WorldMapBody 的 @property，本次按旧工厂绘制");
      root.destroy();
      this.buildLegacy(dialog);
      return;
    }
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    root.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    this.bodyView = view;
    this.areaNode = mapArea;
    this.paintRoute(mapArea);
    this.paintNodes(mapArea);
    view.buildCards(this.deriveCards());
    this.showHereCurrent();
  }

  /** 旧路径：代码手拼地图区与右栏（prefab 缺失时的降级，行为与改造前一致） */
  private buildLegacy(dialog: Node) {
    const area = UiHelper.createGroupNode(worldMapLayout.mapArea.name, worldMapLayout.mapArea.position.clone());
    area.addComponent(UITransform).setContentSize(worldMapLayout.mapArea.size);
    dialog.addChild(area);
    this.areaNode = area;

    this.paintRoute(area);
    this.paintNodes(area);
    this.buildSideLegacy(dialog);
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
    const roleLevel = StorageManager.findOnlineRole()?.level ?? 0;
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

  /** 右栏卡片推导（#1478）：域卡不再写死 —— 每张安全图（type "0"）一张城卡 + 野外 / Boss 各一张聚合卡，
   *  内容全部按快照统计（只统计摆上画布的图，maps 表里有但没摆的不算）。 */
  private deriveCards(): { title: string; desc: string; count: string; city: boolean }[] {
    const texts = worldMapLayout.texts;
    // babel loose 下 `[...map.values()]` 不展开迭代器（#471）—— 一律 Array.from / for 循环
    const placed: { label: string; type: string; level: number }[] = [];
    for (const entry of worldMapNodes) {
      const info = maps.get(entry.mapId);
      if (!info) continue; // 图没进 maps 表（理论不可达，服务端保证节点引用真实图）：少一张卡比崩好
      placed.push({ label: info.label, type: info.type, level: info.level });
    }
    const cards: { title: string; desc: string; count: string; city: boolean }[] = [];
    // 城卡：每张安全图一张（名字剥类型后缀，等级行随快照）
    for (const info of placed) {
      if (info.type !== "0") continue;
      let title = info.label;
      for (const suffix of texts.stripSuffixes) title = title.split(suffix).join("");
      cards.push({
        title,
        desc: texts.levelRange.replace("{min}", String(info.level)).replace("{max}", String(info.level)),
        count: texts.cityCardCount,
        city: true,
      });
    }
    // 野外 / Boss 聚合卡：计数为 0 不画
    const aggregate = (type: string, title: string) => {
      const group = placed.filter((info) => info.type === type);
      if (group.length === 0) return;
      const levels = group.map((info) => info.level);
      const min = Math.min(...levels);
      const max = Math.max(...levels);
      const range = min === max ? `Lv.${min}` : texts.levelRange.replace("{min}", String(min)).replace("{max}", String(max));
      cards.push({ title, desc: range, count: `图 ×${group.length}`, city: false });
    };
    aggregate("1", texts.fieldCardTitle);
    aggregate("2", texts.bossCardTitle);
    return cards;
  }

  /** 右栏（旧路径）：按快照推导的卡片 + 底部「你在 X」条（prefab 路径由 WorldMapBody.buildCards 建） */
  private buildSideLegacy(dialog: Node) {
    const side = UiHelper.createGroupNode(worldMapLayout.side.name, worldMapLayout.side.position.clone());
    side.addComponent(UITransform).setContentSize(worldMapLayout.side.size);
    dialog.addChild(side);

    const card = worldMapLayout.sideCard;
    const node0 = worldMapLayout.node;
    const hereSize = worldMapLayout.here.size;
    const maxCards = Math.floor((worldMapLayout.side.size.height - hereSize.height) / (card.size.height + card.gap));
    const cards = this.deriveCards().slice(0, maxCards);
    let y = worldMapLayout.side.size.height / 2 - card.size.height / 2;
    for (const info of cards) {
      // 城卡金描边 + 微金底，聚合卡素底（稿 .domcard / .domcard.city）
      const node = cardNode(`zone_card_${info.title}`, card.size,
        info.city ? node0.zoneCardCityFill : node0.zoneCardFill,
        info.city ? T.gold[3] : T.line[2]);
      node.setPosition(new Vec3(0, y, 0));
      node.addChild(UiHelper.createLabel(`${info.title}_t`, info.title, card.titleColor, card.titleFontSize,
        new Vec2(0, card.size.height / 2 - card.titleSize.height), card.titleSize));
      node.addChild(UiHelper.createLabel(`${info.title}_d`, info.desc, card.descColor, card.descFontSize,
        new Vec2(0, -2), card.descSize));
      node.addChild(UiHelper.createLabel(`${info.title}_c`, info.count, card.countColor, card.countFontSize,
        new Vec2(0, -card.size.height / 2 + card.countSize.height / 2 + 1), card.countSize));
      side.addChild(node);
      y -= card.size.height + card.gap;
    }

    // 底部「你在 X」条（默认当前位置；点节点后显示详情）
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
    // prefab 路径：Label 在 WorldMapBody 里，换文案不重建节点
    if (this.bodyView) {
      this.bodyView.setHere(text, color, goText);
      return;
    }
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
