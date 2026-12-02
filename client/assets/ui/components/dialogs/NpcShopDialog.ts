import { Node, instantiate, isValid } from "cc";
import BaseDialog from "./dialog-kit";
import NpcShopBody from "./NpcShopBody";
import NpcShopRow, { NpcShopRowData } from "./NpcShopRow";
import { npcShopDialogLayout } from "../../../configs/hudLayout";

/** 弹窗布局（几何、文案与列表参数统一见 configs/hudLayout.npcShopDialogLayout） */
const layout = npcShopDialogLayout;

/**
 * NPC 商店弹窗（#1820 设计稿）
 *
 * NPC 向玩家售卖物品的窗：余额胶囊 + 商品滚动列表 + 空态。本类只做陈列与开关，
 * 货单从哪来、买了怎么扣款入包都在数据层 —— 数据接口就两条：
 * - `setBalance(text)`：余额文字（调用方按角色账本拼好整段）
 * - `setGoods(rows)`：货单（每条 `{icon, name, price, onBuy}`），空清单自动落空态
 *
 * ## 设计稿边界（#1820）
 *
 * prefab / Body / 行 prefab / 数据接口在本刀落地；真实货单数据（npc_shops 表）、
 * 购买接口（仿 mall-purchase）、npcClicks feature 路由接入留给后续 issue ——
 * 现在 `open()` 打开就是空态，没有数据源可接。
 *
 * **没有代码手拼兜底**（#1787 先例，#1810 之后新弹窗不许再长 `UiHelper.create*`）：
 * prefab 缺注入 / 缺件只 `console.warn`，窗保持空态 —— 修 prefab 比修两套代码便宜。
 */
export default class NpcShopDialog extends BaseDialog {
  /** 本体组件（缺件时为 null：窗保持空态） */
  private view: NpcShopBody | null = null;
  /** 已实例化的行（重建前整批销毁） */
  private rows: Node[] = [];

  /** 打开/关闭弹窗（重复点即关，BaseDialog 统一语义） */
  open() {
    this.openFrame(layout, (dialog) => this.build(dialog));
  }

  /** 余额文字（购买成功后由调用方再调一次刷新） */
  public setBalance(text: string): void {
    if (this.view) this.view.bindGold!.string = text;
  }

  /**
   * 填货单：清空内容容器后按 rowPrefab 逐条实例化
   *
   * 空清单 / 缺件都落空态提示 —— 两者对玩家是同一件事（「暂时没货」），不该让
   * 窗体在两种状态下长得不一样。
   */
  public setGoods(rows: NpcShopRowData[]): void {
    const view = this.view;
    if (!view) return;
    const content = view.listContentNode;
    this.clearRows();
    if (!rows.length || !content) {
      view.emptyTip!.node.active = true;
      return;
    }
    view.emptyTip!.node.active = false;
    this.clearRows();
    for (const data of rows) {
      const node = instantiate(view.rowPrefab!) as Node;
      const row = node.getComponent(NpcShopRow);
      if (!row) {
        console.warn("[npc-shop] 行 prefab 缺 NpcShopRow 组件，跳过这条货");
        node.destroy();
        continue;
      }
      content.addChild(node);
      this.rows.push(node);
      row.setData(data);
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
    const node = instantiate(prefab);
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

  /** 整批清掉已实例化的行（每次 setGoods 前调） */
  private clearRows(): void {
    for (const node of this.rows) {
      if (node && isValid(node)) node.destroy();
    }
    this.rows = [];
  }

  //#endregion
}
