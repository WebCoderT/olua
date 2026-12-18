import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Label, Node, Prefab, Size } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import ToneButton from "../common/ToneButton";
import AutoRecycleBody from "./AutoRecycleBody";
import BaseDialog from "./dialog-kit";
import CheckRow, { appendCheckGrid } from "../panel/CheckRow";
import { summarizeBagRecycleBySelection, type BagRecycleSelection } from "../../../configs/items";
import {
  equipmentBySlot,
  equipmentSlotOrder,
  equipmentSlots,
} from "../../../configs/equipments";
import type { EQUIPMENT_TYPE } from "../../../types/good";
import { getText } from "../../../configs/texts";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";
import { hideStaticPreview } from "../../utils/node/NodeTree";

/**
 * 弹窗骨架与运行时几何（原 configs/layout/dialogs/economy.ts 的 autoRecycleDialogLayout，#1871 内联）
 *
 * 静态件（说明行 / 清单滚动区 / 底部两枚开关 / 勾选行骨架）全部烘进 prefab：
 * `AutoRecycleDialog.prefab` 的内容容器是三列 GRID Layout，`CheckRow.prefab` 烘死整行样式；
 * 这里只剩 openFrame 外壳三样 + 两步确认超时（行为数值）与清单数据。
 */
const AUTO_RECYCLE_FRAME = {
  name: "auto_recycle_dialog",
  title: getText("auto_recycle_title"),
  size: Size.ZERO.clone().set(520, 460),
  /** 「一键回收」两步确认超时（毫秒） */
  confirmTimeout: 3000,
};

/**
 * 自动回收弹窗（#1289 重做；#2139 起只按部位勾选，不再输入等级）
 *
 * 勾选结构（用户拍板）：
 * · 清单**只列装备部位**，一行三列勾选（鞋子 / 武器 / 衣服……按管理端槽位排序）；
 * · 勾了某部位 = 该部位**所有等级**的装备都参与回收（一键回收 / 自动回收同一份勾选）；
 * · **只有装备**：药品 / 升级卷轴等非装备物品不进清单 —— 不能勾选不该回收的东西；
 * · 没有装备数据的部位不出现（勾了也没东西可回收，列出来只会让人困惑）。
 *
 * 底部一排三个控件：
 * · 「一键回收」按当前勾选立即执行（两步确认 —— 回收不可撤销）；
 * · 「自动回收」开关（#1289）：开启后 AutoBagService 在**背包满时**一次性回收符合勾选的装备
 *   （#1373 收敛：不再背包每变一次就扫——挂机时每次拾取都发回收请求；偏好落盘 auto-bag-prefs，按角色分键）；
 * · 「自动穿戴」开关：勾上后背包变化就由 AutoBagService 逐槽位换上更好的装备（同样按角色分键存本机）。
 */
export default class AutoRecycleDialog extends BaseDialog {
  /** 部位勾选行的节点名前缀（`<PREFIX><slot>`，读当前勾选用；部位 key 不含下划线） */
  private static readonly ROW_PREFIX = "auto_recycle_part_";
  /** 一键回收按钮节点（手拼路径：改文案走 `<按钮名>_label` 子节点） */
  private recycleButton: Node | null = null;
  /** 一键回收按钮组件（prefab 路径：改文案走 ToneButton.setText） */
  private recycleTone: ToneButton | null = null;
  /** 清单内容容器（勾选行挂在它下面；两条路径共用，currentSelection 也读它） */
  private listContent: Node | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: AutoRecycleBody | null = null;
  /** 一键回收是否处于待确认态 */
  private recyclePending = false;
  /** 待确认超时定时器 */
  private recycleConfirmTimer: ReturnType<typeof setTimeout> | null = null;

  /** 打开/关闭弹窗（BaseDialog.toggle 语义：开着再点即关） */
  open() {
    this.openFrame(
      {
        name: AUTO_RECYCLE_FRAME.name,
        title: AUTO_RECYCLE_FRAME.title,
        size: AUTO_RECYCLE_FRAME.size,
      },
      (dialog) => this.build(dialog),
    );
  }

  private build(dialog: Node) {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    const selection = AutoBagPrefs.getRecycleSelection(role.id);
    this.view = this.mountPrefab(dialog);
    let content: Node | null;
    if (this.view) {
      content = this.view.content;
      // 按钮自带鼠标通道拦穿透（ToneButton.onTap）
      this.view.recycleButton?.onTap(() => this.onRecycleClick(), this);
      this.recycleTone = this.view.recycleButton;
      // 底部两枚开关的样式与文案都在 prefab，这里只回填偏好态并接数据回调
      this.view.autoRecycleToggle?.setChecked(AutoBagPrefs.getAutoRecycle(role.id));
      this.view.autoRecycleToggle?.onToggleChange((checked) => AutoBagPrefs.setAutoRecycle(role.id, checked), this);
      this.view.autoWearToggle?.setChecked(AutoBagPrefs.getAutoWear(role.id));
      this.view.autoWearToggle?.onToggleChange((checked) => AutoBagPrefs.setAutoWear(role.id, checked), this);
    } else {
      throw new Error("[auto-recycle] AutoRecycleDialog.prefab not injected: Game.scene autoRecycleDialogPrefab unbound (#1857 fail fast)");
    }
    if (!content) return;
    hideStaticPreview(content);
    this.listContent = content;
    if (!this.view.checkRowPrefab) throw new Error("[auto-recycle] CheckRow.prefab 未注入（AutoRecycleBody.checkRowPrefab）");
    this.buildList(content, role.id, selection, this.view.checkRowPrefab);
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): AutoRecycleBody | null {
    const prefab = AutoRecycleBody.getPrefab();
    if (!prefab) {
      console.warn("AutoRecycleDialog: autoRecycleDialogPrefab 未注入（Game.autoRecycleDialogPrefab），退回代码手拼（#1599）");
      return null;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(AutoRecycleBody);
    if (!view || !view.isComplete()) {
      console.warn("AutoRecycleDialog: prefab @property 引用不全，退回代码手拼（#1599）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 部位勾选清单（一行一个装备部位，勾中即回收该部位全部等级）
   *
   * 部位按管理端槽位排序，没有装备数据的部位不出现。某部位初始勾选 = 它在偏好部位列表里；
   * 勾选态切换时只改部位列表，没有等级输入。
   */
  private buildList(content: Node, roleId: string, selection: BagRecycleSelection, prefab: Prefab) {
    const slots = Array.from(equipmentSlotOrder.keys())
      .sort((a, b) => (equipmentSlotOrder.get(a) ?? 0) - (equipmentSlotOrder.get(b) ?? 0))
      .filter((slot) => (equipmentBySlot.get(slot as EQUIPMENT_TYPE)?.size ?? 0) > 0);
    // 内容容器已在 prefab 里排成三列 GRID；这里只实例化行 + 填数据（#2213）
    appendCheckGrid(content, {
      namePrefix: AutoRecycleDialog.ROW_PREFIX,
      prefab,
      items: slots.map((slot) => ({
        key: slot,
        text: equipmentSlots.get(slot as EQUIPMENT_TYPE)?.label ?? slot,
        checked: selection.slots.indexOf(slot) !== -1,
      })),
      onToggle: () => this.persist(roleId, this.currentSelection()),
    });
  }

  /**
   * 读滚动清单里当前的部位勾选（行节点名 = `部位`，勾选态在行自己身上）
   *
   * 勾上的部位直接写进部位列表；等级不参与筛选（#2139）。
   */
  private currentSelection(): BagRecycleSelection {
    const slots: string[] = [];
    this.collectRows().forEach((row) => {
      if (!row.isChecked()) return;
      const slot = row.node.name.slice(AutoRecycleDialog.ROW_PREFIX.length);
      if (!slot) return;
      slots.push(slot);
    });
    return { slots };
  }

  /** 收集清单里所有部位勾选行（行 = CheckRow.prefab 实例，组件现取；静态样例 inactive 不参与） */
  private collectRows(): CheckRow[] {
    const rows: CheckRow[] = [];
    const collect = (node: Node) => {
      node.children.forEach((child) => {
        if (!child.active) return;
        const row = child.getComponent(CheckRow);
        if (row) rows.push(row);
        else collect(child);
      });
    };
    if (this.listContent) collect(this.listContent);
    return rows;
  }

  /** 落盘当前勾选（按角色分键存本机） */
  private persist(roleId: string, selection: BagRecycleSelection): void {
    AutoBagPrefs.setRecycleSelection(roleId, selection);
  }

  /**
   * 「一键回收」点击：两步确认（回收不可撤销，与原背包按钮同一套口径）
   * 1. 第一次点击：不改数据，按当前勾选清单报件数与可得绑定元宝，按钮变「确认回收」；
   * 2. 期间再点一次：真的回收（结算在服务端）；
   * 3. 超时或关弹窗：复位。
   */
  private onRecycleClick() {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    if (!this.recyclePending) {
      const summary = summarizeBagRecycleBySelection(role.bag, AutoBagPrefs.getRecycleSelection(role.id));
      if (!summary.count) {
        GameUiHelper.createTip("bag_recycle_empty_tip");
        return;
      }
      this.recyclePending = true;
      this.setRecycleText(getText("label_bag_recycle_confirm"));
      GameUiHelper.createTip("bag_recycle_confirm_tip", { count: summary.count, price: summary.totalPrice });
      this.clearTimer();
      this.recycleConfirmTimer = setTimeout(() => this.resetRecycleButton(), AUTO_RECYCLE_FRAME.confirmTimeout);
      return;
    }
    this.resetRecycleButton();
    void StorageManager.recycleBySelection(AutoBagPrefs.getRecycleSelection(role.id)).then((result) => {
      if (result) GameUiHelper.createTip("bag_recycle_tip", { count: result.count, price: result.total });
    });
  }

  /** 复位按钮文案与待确认态（弹窗已销毁时只清状态不碰节点） */
  private resetRecycleButton() {
    this.clearTimer();
    if (!this.recyclePending) return;
    this.recyclePending = false;
    this.setRecycleText(getText("label_auto_recycle_now"));
  }

  private clearTimer() {
    if (this.recycleConfirmTimer !== null) {
      clearTimeout(this.recycleConfirmTimer);
      this.recycleConfirmTimer = null;
    }
  }

  /** 改一键回收文案（prefab 路径走 ToneButton.setText；手拼路径走 `<按钮名>_label` 子节点） */
  private setRecycleText(text: string) {
    if (this.recycleTone) {
      this.recycleTone.setText(text);
      return;
    }
    if (!this.recycleButton || !this.recycleButton.isValid) return;
    const label = this.recycleButton.getChildByName(`${this.recycleButton.name}_label`)?.getComponent(Label);
    if (label) label.string = text;
  }

  protected onClose() {
    this.resetRecycleButton();
    this.recycleButton = null;
    this.recycleTone = null;
    this.listContent = null;
    this.view = null;
  }
}
