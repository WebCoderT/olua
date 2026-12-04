import { _decorator, Component, isValid, Label, Node, Sprite } from "cc";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { bindGoodHoverDetail } from "../../helpers/parts/dialog-builder";
import { Goods } from "../../../types/good";

const { ccclass, property } = _decorator;

/**
 * 商品卡 prefab 的运行时契约（#1825 卡片化；#1877 迁自 configs/layout/dialogs/economy.ts，
 * 本文件即单一真相）
 *
 * 卡结构在 `ui/prefabs/dialogs/NpcShopCard.prefab`（本组件承载引用）：
 * 玻璃底板 + 图标槽 + 名称 + 价格；图标 / 名称 / 价格 / 悬停详情 / 购买回调由
 * `setData` 运行时填。卡行容器（`NpcShopCardRow.prefab`）是纯布局件，没有组件。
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
 * Sprite 运行时填帧）、悬停是封装件（`bindGoodHoverDetail`，与背包格 / 商城卡同一
 * 入口）、购买是事件（点整卡，不设购买按钮 —— 与背包「点格子即操作」同口径）。
 *
 * 卡不单独实例化：`NpcShopCardRow.prefab` 里烘了 4 个卡槽（所见即所得），
 * `NpcShopDialog.setGoods` 按货单逐槽填数据，超出货单的槽隐藏。
 */
@ccclass("NpcShopCard")
export default class NpcShopCard extends Component {
  /** 图标槽（`lib/SpriteSlot.prefab` 实例：空 Sprite，运行时按 `good.icon` 填帧；悬停锚点） */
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

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就不能填数据） */
  public isComplete(): boolean {
    return [this.iconSlot, this.nameLabel, this.priceLabel].every((field) => !!field);
  }

  /** 填一张卡的数据（图标缺失只 `console.warn`，文字照常 —— 缺图不该吞掉整卡） */
  public setData(data: NpcShopCardData): void {
    if (!this.isComplete()) {
      console.warn(`[npc-shop-card] prefab @property 引用不全（${Object.keys(npcShopCardPrefab.nodes).join(" / ")}），本卡不填数据`);
      return;
    }
    this.nameLabel!.string = data.name;
    this.priceLabel!.string = data.price;
    UiHelper.loadSprite(data.good.icon, (spriteFrame) => {
      if (!isValid(this.node)) return;
      this.iconSlot!.spriteFrame = spriteFrame;
    });
    // 悬停图标出物品详情（#1825 封装：背包格 / 商城卡 / 本卡三处共用一条链）；
    // 卡销毁时监听随节点一起销毁，无需手动解绑
    bindGoodHoverDetail(this.iconSlotNode!, data.good);
    // 点击整卡购买（组件自身即按钮：命中拦截 + 声音，与导航按钮同口径）
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, data.onBuy, this);
  }
}
