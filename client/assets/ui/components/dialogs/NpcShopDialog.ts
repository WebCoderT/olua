import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Node, Size, isValid } from "cc";
import BaseDialog from "./dialog-kit";
import NpcShopBody from "./NpcShopBody";
import NpcShopCard, { NpcShopCardData } from "./NpcShopCard";
import { getText } from "../../../configs/texts";

/**
 * openFrame 外壳入参（原 configs/layout/dialogs/economy.ts 的 npcShopDialogLayout，#1875 内联）
 *
 * 静态件（余额胶囊 / 滚动列表 / 空态提示）已烘进 `NpcShopDialog.prefab`，
 * 卡片与卡行几何真相在 gen-npc-shop-dialog-prefabs.cjs 的镜像常量 L；
 * 运行时只需要外壳三样：名字、标题（texts.ts 单一真相）、尺寸。
 */
const NPC_SHOP_FRAME = {
  name: "npc_shop_dialog",
  title: getText("npc_shop_dialog_title"),
  size: Size.ZERO.clone().set(600, 460),
};

/** 一行几张卡（原 layout.card.columns；4×130 + 3×12 = 556 与列表等宽，与生成器 L.columns 同源） */
const NPC_SHOP_CARD_COLUMNS = 4;

/**
 * NPC 商店弹窗（#1820 设计稿，#1825 卡片化）
 *
 * NPC 向玩家售卖物品的窗：余额胶囊 + 商品卡片网格（每行 4 卡，可滚动）+ 空态。
 * 本类只做陈列与开关，货单从哪来、买了怎么扣款入包都在数据层 —— 数据接口就两条：
 * - `setBalance(text)`：余额文字（调用方按角色账本拼好整段）
 * - `setGoods(cards)`：货单（每条 `{good, name, price, onBuy}`），空清单自动落空态
 *
 * ## 设计稿边界（#1820）
 *
 * prefab / Body / 卡片与卡行 prefab / 数据接口在本刀落地；真实货单数据（npc_shops 表）、
 * 购买接口（仿 mall-purchase）、npcClicks feature 路由接入留给后续 issue ——
 * 现在 `open()` 打开就是空态，没有数据源可接。
 *
 * **有意放置，不是幽灵代码（#1857 复核）**：本类当前零调用方是设计如此（数据源未落地），
 * 不是漏接线。不要因为「零引用」删掉它 —— 重开条件 = npc_shops 表 + 购买接口落地后，
 * 在 npcClicks 里路由到 `new NpcShopDialog().setBalance(...).setGoods(...)`。
 *
 * **没有代码手拼兜底**（#1787 先例，#1810 之后新弹窗不许再长 `UiHelper.create*`）：
 * prefab 缺注入 / 缺件只 `console.warn`，窗保持空态 —— 修 prefab 比修两套代码便宜。
 */
export default class NpcShopDialog extends BaseDialog {
  /** 本体组件（缺件时为 null：窗保持空态） */
  private view: NpcShopBody | null = null;
  /** 已实例化的卡片行（重建前整批销毁；卡槽烘在行 prefab 里，随行一起销毁） */
  private rows: Node[] = [];

  /** 打开/关闭弹窗（重复点即关，BaseDialog 统一语义） */
  open() {
    this.openFrame(NPC_SHOP_FRAME, (dialog) => this.build(dialog));
  }

  /** 余额文字（购买成功后由调用方再调一次刷新） */
  public setBalance(text: string): void {
    if (this.view) this.view.bindGold!.string = text;
  }

  /**
   * 填货单：清空内容容器后按 cardRowPrefab 每 `card.columns` 枚一行的重建
   *
   * 卡槽烘在行 prefab 里（所见即所得，#1825）：逐槽 `setData` 填数据，超出货单的槽
   * 隐藏。空清单 / 缺件都落空态提示 —— 两者对玩家是同一件事（「暂时没货」），不该让
   * 窗体在两种状态下长得不一样。
   */
  public setGoods(cards: NpcShopCardData[]): void {
    const view = this.view;
    if (!view) return;
    const content = view.listContentNode;
    this.clearRows();
    if (!cards.length || !content) {
      view.emptyTip!.node.active = true;
      return;
    }
    view.emptyTip!.node.active = false;
    for (let index = 0; index < cards.length; index += NPC_SHOP_CARD_COLUMNS) {
      const rowNode = mountPrefab(view.cardRowPrefab!) as Node;
      content.addChild(rowNode);
      this.rows.push(rowNode);
      rowNode.children.forEach((slot, slotIndex) => {
        const card = slot.getComponent(NpcShopCard);
        const data = cards[index + slotIndex];
        if (!card) {
          if (data) console.warn("[npc-shop] 卡槽缺 NpcShopCard 组件，这条货不显示");
          return;
        }
        if (!data) {
          slot.active = false;
          return;
        }
        card.setData(data);
      });
    }
  }

  protected onClose() {
    this.view = null;
    this.rows = [];
  }

  protected reset() {
    this.view = null;
    this.rows = [];
  }

  //#region 组装

  private build(dialog: Node) {
    // prefab 路径：余额胶囊 / 滚动列表 / 空态都是实体节点，只接线；
    // 缺件不退回手拼（#1810 之后新弹窗没有 legacy 路径），窗保持空态并留证据
    if (!this.mountPrefab(dialog)) return;
    // 打开即空态：货单要等数据源接入（npc_shops 表 + 购买接口，后续 issue），
    // 由调用方（npcClicks 路由）在 open() 之后调 setBalance / setGoods
    this.setGoods([]);
  }

  /** 挂本体 prefab 并接字段（缺注入 / 缺件告警后保持空态） */
  private mountPrefab(dialog: Node): boolean {
    const prefab = NpcShopBody.getPrefab();
    if (!prefab) {
      console.warn(`NpcShopDialog: npcShopDialogPrefab 未注入（Game.npcShopDialogPrefab），窗保持空态（#1820）`);
      return false;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(NpcShopBody);
    if (!view || !view.isComplete()) {
      console.warn(`NpcShopDialog: prefab @property 引用不全（${NpcShopBody.contractNames}），窗保持空态（#1820）`);
      node.destroy();
      return false;
    }
    this.view = view;
    dialog.addChild(node);
    return true;
  }

  /** 整批清掉已实例化的卡片行（每次 setGoods 前调） */
  private clearRows(): void {
    for (const node of this.rows) {
      if (node && isValid(node)) node.destroy();
    }
    this.rows = [];
  }

  //#endregion
}
