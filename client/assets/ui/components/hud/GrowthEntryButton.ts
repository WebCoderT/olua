import { _decorator, Color, Component, Graphics, isValid, Node, Sprite, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { uiImages } from "../../../configs/images";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 成长线入口按钮的外观零件（稿 04-hud `.subbtn`：胶囊底 + 金描边 + 图标，#1381/#1394）
 *
 * 静态外观由 prefab 与本组件共担：胶囊底色 / 描边仍由本组件画在自身 Graphics 上
 * （`executeInEditMode`：编辑器里也执行绘制，prefab 所见即运行时所得）；
 * **图标改走图片资源**（#2140）：`ui/icon/growth-*.png` 白色线稿，运行时按 kind 加载并
 * 用 `iconColor` 着色。prefab 里只是一枚空 Sprite 节点，换图不用改组件。
 *
 * 文字（Label）在 prefab 的子节点里，改版式直接改 prefab。
 * 点击行为不在本组件 —— 运行时由 GrowthEntries 按入口 key 接回调。
 *
 * @property kind 图标类型："title" 称号（奖牌）/ "soul" 元神（灵焰）/ "rebirth" 转生（旋转箭头）/
 *                "fashion" 时装（短衫）/ "noble" 贵族（王冠）；其余值不显示图标
 */
@ccclass("GrowthEntryButton")
@executeInEditMode
export default class GrowthEntryButton extends Component {
  /** 图标类型（title / soul / rebirth / fashion / noble；对应 uiImages.growth*Icon） */
  @property
  public kind: string = "title";
  /** 胶囊底色（原 Sprite 调色值，#1394 改由 Graphics 填充；取 glass 令牌 = rgba(25,18,9,.86)） */
  @property
  public bgColor: Color = T.surface.glass.clone();
  /** 胶囊描边（稿 line-2） */
  @property
  public borderColor: Color = T.line[2].clone();
  /** 图标着色（白色线稿 PNG × 该色；稿 gold-3） */
  @property
  public iconColor: Color = T.gold[3].clone();
  /** 图标 Sprite 节点（prefab 里的空 Sprite，运行时填帧） */
  @property({ type: Node })
  public iconNode: Node | null = null;

  /** 上次画板时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  private get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }

  protected onLoad() {
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
    this.repaint();
    this.applyIcon();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 按当前内容尺寸重画胶囊（图标不再画，走 Sprite） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const g = this.graphics;
    g.clear();
    // 胶囊（圆角矩形，半径 = 高度一半压到边内 0.5px）：先填底色再描边（同一条路径）
    const r = height / 2 - 0.5;
    g.fillColor = this.bgColor;
    g.roundRect(-width / 2 + 0.5, -height / 2 + 0.5, width - 1, height - 1, r);
    g.fill();
    g.lineWidth = 1;
    g.strokeColor = this.borderColor;
    g.stroke();
  }

  /** kind → 资源路径（唯一来源：configs/images.uiImages，不在组件里拼字符串） */
  private static iconPathOf(kind: string): string | null {
    switch (kind) {
      case "title": return uiImages.growthTitleIcon;
      case "soul": return uiImages.growthSoulIcon;
      case "rebirth": return uiImages.growthRebirthIcon;
      case "fashion": return uiImages.growthFashionIcon;
      case "noble": return uiImages.growthNobleIcon;
      default: return null;
    }
  }

  /** 按 kind 加载图标帧；PNG 是白色线稿，颜色由 iconColor 统一着色 */
  private applyIcon(): void {
    const sprite = this.icon;
    if (!sprite) return;
    const path = GrowthEntryButton.iconPathOf(this.kind);
    if (!path) {
      sprite.spriteFrame = null;
      return;
    }
    sprite.color = this.iconColor;
    UiHelper.loadSprite(path, (frame) => {
      if (!isValid(this) || !isValid(sprite)) return;
      sprite.spriteFrame = frame;
    });
  }
}
