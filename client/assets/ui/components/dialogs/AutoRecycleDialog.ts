import {EditBox, instantiate, Label, Node, Size, Vec2} from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import ToneButton from "../common/ToneButton";
import AutoRecycleBody from "./AutoRecycleBody";
import BaseDialog from "./dialog-kit";
import CheckRow from "../panel/CheckRow";
import { summarizeBagRecycleBySelection, type BagRecycleSelection } from "../../../configs/items";
import {
  equipmentBySlot,
  equipmentSlotOrder,
  equipmentSlots,
  recycleLevelBands,
} from "../../../configs/equipments";
import type { EQUIPMENT_TYPE } from "../../../types/good";
import { getText } from "../../../configs/texts";
import { T } from "../../../configs/tokens";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";

/**
 * 弹窗骨架与运行时几何（原 configs/layout/dialogs/economy.ts 的 autoRecycleDialogLayout，#1871 内联）
 *
 * 静态件（说明行 / 清单滚动区 / 一键回收键）已全部烘进 `AutoRecycleDialog.prefab`
 * （几何真相在 gen-grid-dialog-prefabs.cjs 的快照常量），这里只剩三类运行时值：
 * - openFrame 外壳三样 + 两步确认超时（行为数值）；
 * - 清单几何：部位勾选行由 `CheckRow` 运行时生成（单列，#2029 简化），宽 / 行高照旧；
 * - 底部「自动回收」开关：运行时 CheckRow（不进 prefab），几何也在这里。
 */
const AUTO_RECYCLE_FRAME = {
  name: "auto_recycle_dialog",
  title: getText("auto_recycle_title"),
  size: new Size(520, 460),
  /** 部位勾选清单（内容宽 = width − padding×2；单列一行一个部位；滚动区四边留 padding 防首行贴裁剪线） */
  list: { width: 478, padding: 3, rowHeight: 26, fontSize: T.fontSize.f12, color: T.text[1] },
  /** 「自动回收」开关：开启后背包满时一次性回收勾选的装备（按钮在左、开关在右） */
  toggle: { name: "auto_recycle_toggle_row", position: new Vec2(120, -207), width: 140, height: 36, fontSize: T.fontSize.f12, color: T.text[1] },
  /** 「一键回收」两步确认超时（毫秒） */
  confirmTimeout: 3000,
};

/** 等级区间解析结果（#2045：区间与命中段同源 —— 落盘用 start/end，勾选写 bands） */
interface RecycleRangeHit {
  /** 起始等级（正整数） */
  start: number;
  /** 结束等级（正整数，>= start） */
  end: number;
  /** 与区间有交集的等级段下界集合（段表为空时为空数组） */
  bands: number[];
}

/**
 * 自动回收弹窗（#1289 重做；原 #1278 的「全部装备 + 可卖物品清单」下线）
 *
 * 勾选结构（#2029 简化，用户拍板）：
 * · 清单**只列装备部位**，一行一个勾选（鞋子 / 武器 / 衣服……按管理端槽位排序）；
 * · 等级由上方两个输入框统一指定（`起始-结束`，输入即生效，命中段见 recycleLevelBands；
 *   合法区间落本机偏好，重开弹窗回显 —— #2045）；
 * · **只有装备**：药品 / 升级卷轴等非装备物品不进清单 —— 不能勾选不该回收的东西；
 * · 没有装备数据的部位不出现（勾了也没东西可回收，列出来只会让人困惑）。
 *
 * 底部一排两个控件：
 * · 「一键回收」按当前勾选立即执行（两步确认 —— 回收不可撤销）；
 * · 「自动回收」开关（#1289）：开启后 AutoBagService 在**背包满时**一次性回收符合勾选的装备
 *   （#1373 收敛：不再背包每变一次就扫——挂机时每次拾取都发回收请求；偏好落盘 auto-bag-prefs，按角色分键）。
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
      // #2045：先把上次输入的等级区间写回两个框，再绑事件（回显不依赖「写 string 不派发 TEXT_CHANGED」）
      this.restoreRange(role.id);
      // #2029：等级区间输入即生效 —— 两个输入框内容变化都重算命中段并落到已勾部位
      this.bindRangeInput(this.view.rangeStartInput?.editBox);
      this.bindRangeInput(this.view.rangeEndInput?.editBox);
      this.recycleTone = this.view.recycleButton;
    } else {
      throw new Error("[auto-recycle] AutoRecycleDialog.prefab not injected: Game.scene autoRecycleDialogPrefab unbound (#1857 fail fast)");
    }
    if (!content) return;
    this.listContent = content;
    this.buildList(content, role.id, selection);
    // 底部「自动回收」开关（运行时 CheckRow：自带勾选态与点击切换，不进 prefab）
    const toggleRow = new CheckRow(
      AUTO_RECYCLE_FRAME.toggle.name,
      getText("label_bag_auto_recycle"),
      AutoBagPrefs.getAutoRecycle(role.id),
      {
        width: AUTO_RECYCLE_FRAME.toggle.width,
        height: AUTO_RECYCLE_FRAME.toggle.height,
        fontSize: AUTO_RECYCLE_FRAME.toggle.fontSize,
        color: AUTO_RECYCLE_FRAME.toggle.color,
      },
      (checked) => AutoBagPrefs.setAutoRecycle(role.id, checked),
    );
    toggleRow.setPosition(AUTO_RECYCLE_FRAME.toggle.position.x, AUTO_RECYCLE_FRAME.toggle.position.y, 0);
    dialog.addChild(toggleRow);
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
    const node = instantiate(prefab);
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
   * 部位勾选清单（#2029 简化：一行一个装备部位，等级段由区间输入框统一指定）
   *
   * 部位按管理端槽位排序，没有装备数据的部位不出现。某部位初始勾选 = 它已有任意段被勾过
   * （`selection.slots[slot]` 非空）；勾选态切换时把当前区间命中段写进 / 移出该部位。
   */
  private buildList(content: Node, roleId: string, selection: BagRecycleSelection) {
    const slots = Array.from(equipmentSlotOrder.keys())
      .sort((a, b) => (equipmentSlotOrder.get(a) ?? 0) - (equipmentSlotOrder.get(b) ?? 0))
      .filter((slot) => (equipmentBySlot.get(slot as EQUIPMENT_TYPE)?.size ?? 0) > 0);
    const width = AUTO_RECYCLE_FRAME.list.width - AUTO_RECYCLE_FRAME.list.padding * 2;
    for (const slot of slots) {
      const slotLabel = equipmentSlots.get(slot as EQUIPMENT_TYPE)?.label ?? slot;
      const row = new CheckRow(
        `${AutoRecycleDialog.ROW_PREFIX}${slot}`,
        slotLabel,
        (selection.slots[slot] ?? []).length > 0,
        {
          width,
          height: AUTO_RECYCLE_FRAME.list.rowHeight,
          fontSize: AUTO_RECYCLE_FRAME.list.fontSize,
          color: AUTO_RECYCLE_FRAME.list.color,
        },
        () => this.persist(roleId, this.currentSelection()),
      );
      content.addChild(row);
    }
  }

  /**
   * 读滚动清单里当前的部位勾选（行节点名 = `部位`，勾选态在行自己身上）
   *
   * 每个勾上的部位都写入**当前区间命中的段集合**（区间决定段、勾选决定部位）；
   * 区间非法 / 两框未填时命中段为空 —— 此时勾部位不会误回收任何装备。
   */
  private currentSelection(): BagRecycleSelection {
    const slots: Record<string, number[]> = {};
    const hitMin = AutoRecycleDialog.parseRange(
      this.view?.rangeStartInput?.editBox?.string,
      this.view?.rangeEndInput?.editBox?.string,
    )?.bands ?? [];
    this.collectRows().forEach((row) => {
      if (!row.isChecked()) return;
      const slot = row.name.slice(AutoRecycleDialog.ROW_PREFIX.length);
      if (!slot) return;
      slots[slot] = Array.from(hitMin);
    });
    return { slots };
  }

  /** 收集清单里所有部位勾选行（content 的直接子节点就是 CheckRow） */
  private collectRows(): CheckRow[] {
    const rows: CheckRow[] = [];
    const collect = (node: Node) => {
      node.children.forEach((child) => {
        if (child instanceof CheckRow) rows.push(child);
        else collect(child);
      });
    };
    if (this.listContent) collect(this.listContent);
    return rows;
  }

  /** 给一个等级输入框绑「输入即生效」：改动即重算命中段并落到已勾部位（非法输入静默忽略） */
  private bindRangeInput(editBox: EditBox | null): void {
    editBox?.node.on(EditBox.EventType.TEXT_CHANGED, () => this.onRangeInput(), this);
  }

  /**
   * #2029：等级区间输入即生效 —— 起始 / 结束输入框解析成闭区间，
   * **所有等级段只要与区间有交集就命中**（段.max >= start && 段.min <= end），
   * 命中段覆盖写到**所有已勾部位**（覆盖语义：区间是唯一的段来源，不再逐段勾选）。
   *
   * 输入是逐字符触发的：中途的非法态（空 / 非正整数 / 倒序）静默忽略，不弹提示、不清空
   * 已有配置 —— 只有两框都合法时才落地，避免打字过程中反复骚扰与误清空。
   */
  private onRangeInput(): void {
    const hit = AutoRecycleDialog.parseRange(
      this.view?.rangeStartInput?.editBox?.string,
      this.view?.rangeEndInput?.editBox?.string,
    );
    if (!hit) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    // #2045：区间本身先落盘（即便一个部位都没勾，下次重开弹窗也要看到上次填的等级）
    AutoBagPrefs.setRecycleRange(role.id, { start: hit.start, end: hit.end });
    // 段表为空（服务端空表不回落，#1704）→ 没有可写的段，保留已有勾选
    if (hit.bands.length === 0) return;
    this.persist(role.id, this.currentSelection());
  }

  /**
   * 回显上次输入的等级区间（#2045）
   *
   * `EditBox.string` 的 setter 不派发 `TEXT_CHANGED`（引擎 `_updateString` 只刷 Label 与
   * placeholder 显隐），所以写值不会反过来触发 `onRangeInput` 再落一次盘；调用点仍放在
   * 绑事件之前，免得依赖引擎这个细节。没有记录 / 坏数据时保持空框（placeholder 照常显示）。
   */
  private restoreRange(roleId: string): void {
    const range = AutoBagPrefs.getRecycleRange(roleId);
    if (!range) return;
    const startBox = this.view?.rangeStartInput?.editBox;
    const endBox = this.view?.rangeEndInput?.editBox;
    if (startBox) startBox.string = String(range.start);
    if (endBox) endBox.string = String(range.end);
  }

  /**
   * 解析两个等级输入框 → 区间 + 命中段下界集合（合法闭区间才返回，非法返回 null）
   *
   * 正整数 + start <= end；段范围与 [start, end] 有交集即命中（端点相接 / 部分重叠都算），
   * 保证区间内装备一件不漏。null 同时表示「输入未完成」，调用方据此静默忽略。
   */
  private static parseRange(startText: string | undefined, endText: string | undefined): RecycleRangeHit | null {
    const start = Number((startText ?? "").trim());
    const end = Number((endText ?? "").trim());
    const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;
    if (!(startText ?? "").trim() || !(endText ?? "").trim() || !isPositiveInt(start) || !isPositiveInt(end) || start > end) {
      return null;
    }
    const bands = recycleLevelBands()
      .filter((band) => band.max >= start && band.min <= end)
      .map((band) => band.min);
    return { start, end, bands };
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
