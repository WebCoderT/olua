import { _decorator, Color, Component, Graphics, Label, Node, Prefab, Size, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/layout/tokens";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 页签条骨架组件（#1417，WardrobeFrame「骨架 prefab + 代码填内容」先例的延续）
 *
 * 骨架本体是 `ui/prefabs/dialogs/TabStrip.prefab`：根节点只挂本组件 + UITransform，
 * **页签项不在 prefab 里**（各弹窗页签数不同：总览两颗、多页弹窗 2~6 颗），由调用方
 * `build()` 按数量代码建。几何与配色全部是 @property（缺省值 = 稿 25 左栏页签规格），
 * 编辑器里改 prefab 即改样式；文案与选中语义由调用方给，本组件零业务假设。
 *
 * 由 Game 场景的 `Game.tabStripPrefab` 静态注入（DialogFrame / WardrobeFrame 同款，
 * 不走 resources.load）。绘制规则沿用 tab-kit：1px 描边在实机整条不渲染，
 * 未选中页签的边框改成「先填边框色、再内缩 1px 填底」。
 *
 * 推广路径：先在称号总览弹窗验证（#1417 用户拍板「看效果再推广」），
 * 元神总览与六个多页弹窗暂走 tab-kit 的代码路径。
 */
@ccclass("TabStrip")
export default class TabStrip extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    TabStrip.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return TabStrip.prefab;
  }

  /** 单颗页签尺寸 */
  @property({ type: Size })
  public itemSize: Size = new Size(105, 24);
  /** 页签间距 */
  @property
  public gap: number = 6;
  /** 圆角半径 */
  @property
  public radius: number = T.radius.r2;
  /** 页签字号 */
  @property
  public fontSize: number = T.fontSize.f11;
  /** 选中底色（稿 .tab.is-on 的金渐变平涂收敛：gold-3） */
  @property({ type: Color })
  public activeFill: Color = T.gold[3].clone();
  /** 选中文字色（金底配深字） */
  @property({ type: Color })
  public activeText: Color = T.text.onGold.clone();
  /** 未选中底色 */
  @property({ type: Color })
  public idleFill: Color = T.surface.input.clone();
  /** 未选中文字色 */
  @property({ type: Color })
  public idleText: Color = T.text[3].clone();
  /** 未选中边框色 */
  @property({ type: Color })
  public idleBorder: Color = T.line[1].clone();

  /** build 时记下的页签项（paint 重画选中态用；泛型在类字段上擦除为 string） */
  private itemNodes = new Map<string, Node>();
  private itemLabels = new Map<string, Node>();
  private itemTabs: readonly string[] = [];
  private activeTab = "";

  /**
   * 按给定页签建条内容（可重复调用：先清空旧项再建，切换文案计数后重建即全量刷新）
   *
   * @param columns 可选的每颗页签中心 x（相对本条根节点）；缺省 = 条内居中等距排布
   *                （单颗宽 + gap 推进），调用方只需把本条根节点摆到位
   */
  public build<T extends string>(options: {
    tabs: readonly T[];
    texts: readonly string[];
    namePrefix: string;
    onSelect: (tab: T) => void;
    columns?: readonly number[];
  }): { nodes: Map<T, Node>; labels: Map<T, Node> } {
    const { tabs, texts, namePrefix, onSelect, columns } = options;
    this.node.destroyAllChildren();
    this.itemNodes.clear();
    this.itemLabels.clear();
    this.itemTabs = tabs as readonly string[];
    const width = this.itemSize.width;
    const step = width + this.gap;
    // 缺省排布：条内居中（与 ui.css .tabs 的 justify-content:center 同口径）
    const total = tabs.length * width + (tabs.length - 1) * this.gap;
    const nodes = new Map<T, Node>();
    const labels = new Map<T, Node>();
    tabs.forEach((tab, index) => {
      const x = columns ? columns[index] : -total / 2 + width / 2 + index * step;
      const node = UiHelper.createNode(`${namePrefix}_tab_${tab}`, new Vec2(x, 0), this.itemSize);
      node.addComponent(Graphics);
      const label = UiHelper.createLabel(
        `${namePrefix}_tab_${tab}_label`,
        texts[index],
        this.idleText,
        this.fontSize,
        new Vec2(),
        this.itemSize,
      );
      node.addChild(label);
      node.on(Node.EventType.TOUCH_END, () => onSelect(tab));
      // 点击音（#685）：页签也是按钮，与 tab-kit 的代码路径同一处约定
      SoundManager.bindClick(node);
      blockClickThrough(node);
      this.node.addChild(node);
      nodes.set(tab, node);
      labels.set(tab, label);
      this.itemNodes.set(tab, node);
      this.itemLabels.set(tab, label);
    });
    // 条根的内容尺寸随项数走（左栏布局按内容宽对齐用；根节点摆位由调用方给）
    this.getComponent(UITransform)?.setContentSize(total, this.itemSize.height);
    return { nodes, labels };
  }

  /** 重画选中态（选中金底暗字，未选中暗底描边亮字；规则与 tab-kit.paintTabStrip 一字不差） */
  public paint<T extends string>(active: T): void {
    this.activeTab = active as string;
    this.itemTabs.forEach((tab) => {
      const node = this.itemNodes.get(tab);
      const labelNode = this.itemLabels.get(tab);
      if (!node || !node.isValid || !labelNode) return;
      const isActive = tab === this.activeTab;
      const graphics = node.getComponent(Graphics);
      if (graphics) {
        const { width, height } = this.itemSize;
        const left = -width / 2;
        const bottom = -height / 2;
        graphics.clear();
        if (isActive) {
          graphics.fillColor = this.activeFill;
          graphics.roundRect(left, bottom, width, height, this.radius);
          graphics.fill();
        } else {
          // ⚠️ 1px 描边在实机整条不渲染（见 GameUiHelper.drawGlassPlate 的引擎坑注释）：
          // 未选中页签的边框改成「先填边框色、再内缩 1px 填底」，否则一排页签看着是没有边的色块
          graphics.fillColor = this.idleBorder;
          graphics.roundRect(left, bottom, width, height, this.radius);
          graphics.fill();
          graphics.fillColor = this.idleFill;
          graphics.roundRect(left + 1, bottom + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
          graphics.fill();
        }
      }
      const label = labelNode.getComponent(Label);
      if (label) label.color = isActive ? this.activeText : this.idleText;
    });
  }
}
