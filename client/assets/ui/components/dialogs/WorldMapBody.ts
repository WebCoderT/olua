import { _decorator, Color, Component, instantiate, Label, Node, Prefab, UITransform } from "cc";
import { worldMapDialogPrefab, worldMapLayout } from "../../../configs/layout/worldMap";

const { ccclass, property } = _decorator;

/** 右栏一张卡的数据（由 `WorldMapDialog.deriveCards` 按快照推导，本组件只负责摆进 prefab 节点） */
export interface WorldMapCardInfo {
  title: string;
  desc: string;
  count: string;
  /** true = 城卡（金描边模板），false = 野外 / Boss 聚合卡（素底模板） */
  city: boolean;
}

/**
 * 世界地图弹窗**本体**组件（#1572：与 RoleInfoBody / MapPreviewBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/WorldMapDialog.prefab`，由 Game 场景的
 * `Game.worldMapDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 外壳（含页脚）由 `GameUiHelper.createDialog` 实例化 `DialogFrame.prefab` ——
 * 这里只承载「世界地图弹窗独有」的内容层，不复制第二份壳。
 *
 * ## prefab 里能看到什么
 * 编辑器打开 prefab 会看到完整一张世界地图：`editor_preview` 里是真底板 / 标题 / 眉题 /
 * 关闭键 + 一版示意地图（圆点 + 连线 + 名字）与示意右栏（两张卡 + 「你在」条）；
 * 运行时 `onLoad` 整块隐藏（外壳由 DialogFrame 提供）。
 *
 * 真实的静态件全部是**可编辑的实体节点**：
 * - `world_map_area`：地图区容器（连线 / 图节点 / 选中圈运行时画进这里）
 * - `world_map_side`：右栏容器
 * - `zone_card_city` / `zone_card`：城卡 / 聚合卡**模板**（inactive，运行时按快照克隆并填文案）
 * - `world_map_here`：底部「你在 X」条（两个 Label 走 @property 引用，换文案不重建节点）
 *
 * 连线、图节点、光环、选中圈不在这里：数量与坐标都是快照数据，运行时按快照绘制
 * （与改造前一致，见 WorldMapDialog.paintRoute / paintNodes）。
 *
 * ## 与旧代码路径的关系
 * `WorldMapDialog` 优先实例化本 prefab；未注入或 @property 引用不全时退回原来的
 * 「代码手拼」路径（`buildLegacy`），保证弹窗始终能打开。
 */
@ccclass("WorldMapBody")
export default class WorldMapBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WorldMapBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WorldMapBody.prefab;
  }

  /** 仅编辑器可见的预览块（真底板 / 标题 / 示意地图与右栏）；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 地图区容器（760×560；连线 / 图节点 / 选中圈都画在它下面） */
  @property({ type: Node })
  public mapArea: Node | null = null;
  /** 右栏容器（192×560） */
  @property({ type: Node })
  public side: Node | null = null;
  /** 底部「你在 X」条（位置由卡片数量决定，运行时重排） */
  @property({ type: Node })
  public hereBar: Node | null = null;
  /** 「你在 X」正文 */
  @property({ type: Node })
  public hereLabelNode: Node | null = null;
  /** `hereLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hereLabel(): Label | null {
    return this.hereLabelNode?.getComponent(Label) ?? null;
  }
  /** 「你在 X」右侧动作文字（步行前往 / 本图预览） */
  @property({ type: Node })
  public hereGoNode: Node | null = null;
  /** `hereGo` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hereGo(): Label | null {
    return this.hereGoNode?.getComponent(Label) ?? null;
  }
  /** 城卡模板（inactive；金描边 + 微金底） */
  @property({ type: Node })
  public cityCardTemplate: Node | null = null;
  /** 野外 / Boss 聚合卡模板（inactive；素底） */
  @property({ type: Node })
  public fieldCardTemplate: Node | null = null;

  /** 本次打开的卡片（重排时先销毁，避免重复克隆） */
  private cards: Node[] = [];

  protected onLoad() {
    // 预览块只在编辑器里看；运行时外壳由 DialogFrame 提供，留着会叠一层假底板 / 假标题
    if (this.editorPreview) this.editorPreview.active = false;
    // 「你在」条在 prefab 里是 inactive 的（编辑器里由示意右栏那一份代替，避免两条叠在一起），
    // 运行时必须显形 —— 位置由 buildCards 按卡片数量重排
    if (this.hereBar) this.hereBar.active = true;
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.mapArea && this.side && this.hereBar && this.hereLabel && this.hereGo && this.cityCardTemplate && this.fieldCardTemplate);
  }

  /**
   * 按快照推导出的卡片重建右栏，并把「你在」条接在最后一张卡下面
   *
   * 几何口径与改造前**逐行一致**：卡片从右栏顶部往下排（居中 x），间距取
   * `worldMapLayout.sideCard.gap`；超出右栏可用高度的卡片截断（防止摆太多主城撑爆），
   * 「你在」条落在最后一张卡下方一个 gap 处。
   *
   * @param list 已按顺序排好的卡片（城卡在前，野外 / Boss 聚合卡在后）
   */
  public buildCards(list: WorldMapCardInfo[]): void {
    const side = this.side;
    if (!side) return;
    this.clearCards();
    const sideHeight = this.sizeOf(side, worldMapLayout.side.size.height);
    const cardHeight = this.cardHeight();
    const gap = worldMapLayout.sideCard.gap;
    // 底部要留出「你在」条的位置，放不下的卡片直接不画（改造前同口径）
    const maxCards = Math.max(0, Math.floor((sideHeight - worldMapLayout.here.size.height) / (cardHeight + gap)));
    let y = sideHeight / 2 - cardHeight / 2;
    for (const info of list.slice(0, maxCards)) {
      const template = info.city ? this.cityCardTemplate : this.fieldCardTemplate;
      if (!template) continue;
      const card = instantiate(template);
      card.name = `${worldMapDialogPrefab.nodes.zoneCard}_${info.title}`;
      card.active = true;
      card.setPosition(0, y, 0);
      this.fillCard(card, info);
      side.addChild(card);
      this.cards.push(card);
      y -= cardHeight + gap;
    }
    if (this.hereBar) {
      this.hereBar.setPosition(0, y + gap, 0);
      // 卡片是后 addChild 的，把「你在」条压回最后一个兄弟，避免后加的卡盖住它
      this.hereBar.setSiblingIndex(side.children.length - 1);
    }
  }

  /** 底部条的两种状态：当前位置 / 点节点后的详情（文案与配色由弹窗决定） */
  public setHere(text: string, color: Color, goText: string): void {
    if (this.hereLabel) {
      this.hereLabel.string = text;
      this.hereLabel.color = color;
    }
    if (this.hereGo) this.hereGo.string = goText;
  }

  /** 销毁本次打开的卡片（弹窗关闭由整个 prefab 实例销毁兜底，这里只服务重建） */
  private clearCards(): void {
    for (const card of this.cards) {
      if (card.isValid) card.destroy();
    }
    this.cards = [];
  }

  /** 卡片模板的高度（两张模板同高；缺失时退回配置值） */
  private cardHeight(): number {
    const template = this.cityCardTemplate ?? this.fieldCardTemplate;
    if (!template) return worldMapLayout.sideCard.size.height;
    return this.sizeOf(template, worldMapLayout.sideCard.size.height);
  }

  /** 节点高度（取 UITransform；没有就退回配置值） */
  private sizeOf(node: Node, fallback: number): number {
    return node.getComponent(UITransform)?.contentSize.height ?? fallback;
  }

  /** 把一张卡的三段文案写进模板克隆体（节点名见 worldMapDialogPrefab.nodes 契约） */
  private fillCard(card: Node, info: WorldMapCardInfo): void {
    const nodes = worldMapDialogPrefab.nodes;
    this.setLabel(card.getChildByName(nodes.cardTitle), info.title);
    this.setLabel(card.getChildByName(nodes.cardDesc), info.desc);
    this.setLabel(card.getChildByName(nodes.cardCount), info.count);
  }

  private setLabel(node: Node | null, text: string): void {
    const label = node?.getComponent(Label);
    if (label) label.string = text;
  }
}
