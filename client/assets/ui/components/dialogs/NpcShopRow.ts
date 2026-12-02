import { _decorator, Component, isValid, Label, Node, Sprite } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { npcShopRowPrefab } from "../../../configs/hudLayout";

const { ccclass, property } = _decorator;

/** `setData` 的入参：一件货的展示数据 + 购买回调（图标是 resources 相对路径） */
export interface NpcShopRowData {
  /** 物品图标（resources 相对路径，如 `item/consumable/drugs/drug-hp-1`） */
  icon: string;
  /** 物品名 */
  name: string;
  /** 价格文字（含货币口径，调用方拼好整段） */
  price: string;
  /** 点「购买」时的回调（扣款 / 入包 / 提示都在数据层，行只管把意图交出去） */
  onBuy: () => void;
}

/**
 * NPC 商店商品行（#1820 设计稿）
 *
 * 结构在 `ui/prefabs/dialogs/NpcShopRow.prefab`（底板 / 图标槽 / 文字 / 按钮全是
 * lib 件的嵌套实例，#1810 静态件只在 prefab）；本组件只承载 @property 引用与
 * 数据接口 `setData` —— 名称 / 价格是数据（`label.string`），图标是数据（空
 * Sprite 运行时填帧），点击是事件（`ToneButton.onTap`），没有任何样式代码。
 *
 * 行由 `NpcShopDialog.setGoods` 按 `rowPrefab` 逐条实例化（货单变了整批重建），
 * 编辑器里看到的样板行文案只是示意（`npcShopDialogLayout.row.sample`）。
 */
@ccclass("NpcShopRow")
export default class NpcShopRow extends Component {
  /** 图标槽（`lib/SpriteSlot.prefab` 实例：空 Sprite，运行时填帧） */
  @property({ type: Node })
  public iconSlotNode: Node | null = null;
  public get iconSlot(): Sprite | null {
    return this.iconSlotNode?.getComponent(Sprite) ?? null;
  }

  /** 物品名（`TextLabel.prefab` 实例，Label 现取；不叫 `name` —— 那是 `Component.name`） */
  @property({ type: Node })
  public nameNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }

  /** 价格文字（`TextLabel.prefab` 实例，Label 现取） */
  @property({ type: Node })
  public priceNode: Node | null = null;
  public get priceLabel(): Label | null {
    return this.priceNode?.getComponent(Label) ?? null;
  }

  /** 购买按钮（`lib/ToneButton.prefab` 实例：组件不能被宿主 @property 引，现取） */
  @property({ type: Node })
  public buyButtonNode: Node | null = null;
  public get buyButton(): ToneButton | null {
    return this.buyButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就不能填数据） */
  public isComplete(): boolean {
    return [this.iconSlot, this.nameLabel, this.priceLabel, this.buyButton].every((field) => !!field);
  }

  /** 填一行货的数据（图标缺失只 `console.warn`，文字照常 —— 缺图不该吞掉整行） */
  public setData(data: NpcShopRowData): void {
    if (!this.isComplete()) {
      console.warn(`[npc-shop-row] prefab @property 引用不全（${Object.keys(npcShopRowPrefab.nodes).join(" / ")}），本行不填数据`);
      return;
    }
    this.nameLabel!.string = data.name;
    this.priceLabel!.string = data.price;
    UiHelper.loadSprite(data.icon, (spriteFrame) => {
      if (!isValid(this.node)) return;
      this.iconSlot!.spriteFrame = spriteFrame;
    });
    this.buyButton!.onTap(data.onBuy, this);
  }
}
