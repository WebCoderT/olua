import { _decorator, Color, Component, isValid, Label, Node, Sprite } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { trackUiPress } from "../../utils/input/Pointer";

const { ccclass, property } = _decorator;

/** 一张商城卡的动态数据（静态外观 / 几何 / 字号全烘在 MallCard.prefab） */
export interface MallCardData {
  /** 商品 id：事件回调按槽位现取，不闭包捕获旧商品 */
  goodId: string;
  /** 图标资源路径（随快照下发，空串表示不显示） */
  icon: string;
  /** 名称（装备是三段拼好的名字，调用方负责） */
  name: string;
  /** 名称色：装备品质色来自快照（数据驱动状态色）；非装备传 null，沿用 prefab 烘好的字色 */
  nameColor: Color | null;
  /** 类别 / 品质行文案（调用方拼好） */
  kind: string;
  /** 类别 / 品质行色：同上；非装备传 null */
  kindColor: Color | null;
  /** 限购 / 库存行（空串时整行隐藏） */
  stats: string;
  /** 价格（贵族折扣由调用方算好） */
  price: string;
  /** 购买按钮文案（等级不足 / 售罄 / 买满时由调用方换字） */
  buttonText: string;
  /** 锁定态：切 prefab 里烘好的压暗底板 + disabled 按钮，不运行时改 opacity / color */
  locked: boolean;
}

/** 卡片回调（业务在 MallDialog，卡片不认识商品表） */
export interface MallCardHandlers {
  onBuy: () => void;
  onHover?: () => void;
}

/**
 * 商城商品卡（`ui/prefabs/dialogs/MallCard.prefab` 的组件）
 *
 * 改前 `MallDialog.buildCard` 运行时建卡片：Graphics 画底、`UiHelper.createLabel` 排四行文字、
 * `createToneButton` 建购买键、再靠 UIOpacity 压暗锁定态 —— 编辑器里只有空区域，
 * 看到的与运行时是两套外观（#2213 P0）。
 *
 * 现在底板两态 / 图标槽 / 名称 / 类别 / 限购 / 价格 / 购买键全烘进 prefab：
 * `apply()` 只写动态文本、切两态 `active`、绑一次点击 / 悬停，不碰几何 / 字号 / 静态配色。
 *
 * 唯一保留的 `.color =` 是装备前缀 / 类别色：颜色值来自服务端配置快照（品质档位可由运营改），
 * 属于「数据驱动的状态色」，不是界面静态样式；其余颜色一律走 prefab 与 ToneButton 的档位。
 */
@ccclass("MallCard")
export default class MallCard extends Component {
  @property({ type: Node })
  public bgNode: Node | null = null;
  @property({ type: Node })
  public bgLockedNode: Node | null = null;
  @property({ type: Node })
  public iconNode: Node | null = null;
  @property({ type: Node })
  public nameNode: Node | null = null;
  @property({ type: Node })
  public kindNode: Node | null = null;
  @property({ type: Node })
  public statsNode: Node | null = null;
  @property({ type: Node })
  public priceNode: Node | null = null;
  @property({ type: Node })
  public buyNode: Node | null = null;

  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  public get kindLabel(): Label | null {
    return this.kindNode?.getComponent(Label) ?? null;
  }
  public get statsLabel(): Label | null {
    return this.statsNode?.getComponent(Label) ?? null;
  }
  public get priceLabel(): Label | null {
    return this.priceNode?.getComponent(Label) ?? null;
  }
  public get iconSprite(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }
  public get buy(): ToneButton | null {
    return this.buyNode?.getComponent(ToneButton) ?? null;
  }

  private iconPath = "";
  private buyHandler: (() => void) | null = null;
  private hoverHandler: (() => void) | null = null;
  private bound = false;

  /** `@property` 是否齐全（缺一件就由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgNode &&
      this.bgLockedNode &&
      this.iconSprite &&
      this.nameLabel &&
      this.kindLabel &&
      this.statsLabel &&
      this.priceLabel &&
      this.buy
    );
  }

  /** 只写动态数据 / 切 active / 绑一次事件 */
  public apply(data: MallCardData, handlers: MallCardHandlers): void {
    this.ensureBound();
    this.buyHandler = handlers.onBuy;
    this.hoverHandler = handlers.onHover ?? null;

    // 两态底板：prefab 各烘一份，运行时只切 active
    if (this.bgNode) this.bgNode.active = !data.locked;
    if (this.bgLockedNode) this.bgLockedNode.active = data.locked;

    // 图标只在路径真的变了时才重新加载；同一次翻页切回来不再走资源加载
    const sprite = this.iconSprite;
    if (sprite && this.iconPath !== data.icon) {
      this.iconPath = data.icon;
      if (!data.icon) {
        sprite.spriteFrame = null;
      } else {
        const path = data.icon;
        UiHelper.loadSprite(path, (frame) => {
          if (!isValid(this.node) || !isValid(sprite)) return;
          if (this.iconPath !== path) return;
          sprite.spriteFrame = frame;
        });
      }
    }

    if (this.nameLabel) {
      this.nameLabel.string = data.name;
      // 装备品质色来自快照，不是静态 UI 样式（见类注释）；非装备沿用 prefab 字色
      if (data.nameColor) this.nameLabel.color = data.nameColor;
    }
    if (this.kindLabel) {
      this.kindLabel.string = data.kind;
      if (data.kindColor) this.kindLabel.color = data.kindColor;
    }
    if (this.statsNode) {
      this.statsNode.active = Boolean(data.stats);
      if (this.statsLabel) this.statsLabel.string = data.stats;
    }
    if (this.priceLabel) this.priceLabel.string = data.price;
    if (this.buy) {
      this.buy.setText(data.buttonText);
      // disabled 档配色与 cc.Button 交互都由组件按 prefab 档位处理，调用方不写颜色 / opacity
      this.buy.setInteractable(!data.locked);
    }
  }

  /** 点击与悬停只绑一次；回调存字段，翻页换数据时只换字段不重绑 */
  private ensureBound(): void {
    if (this.bound) return;
    this.bound = true;
    if (this.buyNode && this.buy) {
      this.buy.onTap(() => this.buyHandler?.(), this);
    }
    if (this.iconNode) {
      trackUiPress(this.iconNode);
      this.iconNode.on(Node.EventType.MOUSE_ENTER, () => this.hoverHandler?.(), this);
    }
  }
}
