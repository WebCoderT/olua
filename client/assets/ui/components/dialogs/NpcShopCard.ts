import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { Goods } from "../../../types/good";
import GoodSlotView from "../common/GoodSlotView";

const { ccclass, property } = _decorator;

/**
 * 商品卡 prefab 的运行时契约（#1825 卡片化；#1877 迁自 configs/layout/dialogs/economy.ts，
 * 本文件即单一真相）
 *
 * 卡结构在 `ui/prefabs/dialogs/NpcShopCard.prefab`（本组件承载引用）：
 * 静态底板 + 图标槽 + 名称 + 价格；图标 / 名称 / 价格 / 悬停详情 / 购买回调由
 * `setData` 运行时填。图标槽下挂 GoodSlot，图标渲染 + 悬停详情统一走 GoodSlot
 * 内建链路（与背包格 / 商城卡同一入口），卡自己不再单独绑 hover。
 * 卡行容器（`NpcShopCardRow.prefab`）是纯布局件，没有组件。
 */
export const npcShopCardPrefab = {
  name: "NpcShopCard",
  nodes: {
    iconSlot: "npc_shop_card_icon",
    name: "npc_shop_card_name",
    price: "npc_shop_card_price",
  },
};

/** `setData` 的入参：一件货的展示数据 + 购买回调 */
export interface NpcShopCardData {
  /** 物品数据：图标帧取 `good.icon`，悬停详情弹窗直接吃它（与背包格同一套详情零件，#1825） */
  good: Goods;
  /** 物品名 */
  name: string;
  /** 价格文字（含货币口径，调用方拼好整段） */
  price: string;
  /** 点卡片时的回调（扣款 / 入包 / 提示都在数据层，卡只管把意图交出去） */
  onBuy: () => void;
}

/**
 * NPC 商店商品卡（#1825 卡片化）
 *
 * 结构在 `ui/prefabs/dialogs/NpcShopCard.prefab`（底板 / 图标槽 / 文字全是 lib 件的
 * 嵌套实例，#1810 静态件只在 prefab）：竖排三行 —— 图标 / 名称 / 价格。本组件只承载
 * @property 引用与数据接口 `setData`：文字是数据（`label.string`）、图标是数据（空
 * 图标槽运行时挂 GoodSlot 填帧 + 出详情）、购买是事件（点整卡，不设购买按钮 ——
 * 与背包「点格子即操作」同口径）。
 *
 * 卡不单独实例化：`NpcShopCardRow.prefab` 里烘了 4 个卡槽（所见即所得），
 * 货单接入后由调用方按货单逐槽填数据，超出货单的槽隐藏。
 */
@ccclass("NpcShopCard")
export default class NpcShopCard extends Component {
  /** 图标槽（宿主 Slot 由 prefab 拥有，运行时在它下面挂一枚 GoodSlot 填帧 + 出详情） */
  @property({ type: Node })
  public iconSlotNode: Node | null = null;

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

  protected onLoad() {
  }

  /** @property 引用是否齐全（缺一个就不能填数据） */
  public isComplete(): boolean {
    return [this.iconSlotNode, this.nameLabel, this.priceLabel].every((field) => !!field);
  }

  /** 填一张卡的数据（图标缺失只 `console.warn`，文字照常 —— 缺图不该吞掉整卡） */
  public setData(data: NpcShopCardData): void {
    if (!this.isComplete()) {
      console.warn(`[npc-shop-card] prefab @property 引用不全（${Object.keys(npcShopCardPrefab.nodes).join(" / ")}），本卡不填数据`);
      return;
    }
    this.nameLabel!.string = data.name;
    this.priceLabel!.string = data.price;
    this.fillIcon(data.good);
    // 点击整卡购买（组件自身即按钮：命中拦截 + 声音，与导航按钮同口径）
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, data.onBuy, this);
  }

  /**
   * 图标槽：宿主 Slot 由 prefab 拥有，代码只在它下面挂一枚 GoodSlot。
   * 传完整商品、不传 handlers —— 图标填帧 + 悬停详情全走 GoodSlot 内建链路，
   * 与背包格 / 商城卡同一份弹窗、同一套定位与收起规则；卡自己不再绑 hover。
   */
  private fillIcon(good: Goods): void {
    const slot = this.iconSlotNode;
    if (!slot) return;
    let view = slot.getComponentInChildren(GoodSlotView);
    if (!view) {
      const node = GoodSlotView.instantiate();
      slot.addChild(node);
      view = node.getComponent(GoodSlotView)!;
    }
    view.apply({ good });
  }
}
