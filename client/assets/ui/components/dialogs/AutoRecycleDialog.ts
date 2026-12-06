import {instantiate, Label, Node, Size, Vec2} from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import ToneButton from "../common/ToneButton";
import AutoRecycleBody from "./AutoRecycleBody";
import BaseDialog from "./dialog-kit";
import CheckRow, { appendCheckGrid } from "../panel/CheckRow";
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
 * - 清单几何：节标题行与勾选网格由 `appendCheckGrid` 运行时生成，宽 / 行高 / 列网格照旧；
 * - 底部「自动回收」开关：运行时 CheckRow（不进 prefab），几何也在这里。
 */
const AUTO_RECYCLE_FRAME = {
  name: "auto_recycle_dialog",
  title: getText("auto_recycle_title"),
  size: new Size(520, 460),
  /** 部位 × 等级段清单（内容宽 = width − padding×2；一行三列 #1304；滚动区四边留 padding 防首行贴裁剪线） */
  list: { width: 478, padding: 3, columns: 3, columnGap: 6, rowHeight: 24, fontSize: T.fontSize.f12, color: T.text[1] },
  /** 部位节标题行（标题 = 部位名，勾选行都归在它下面） */
  sectionTitle: { height: 26, fontSize: T.fontSize.f13, color: T.gold[3] },
  /** 「自动回收」开关：开启后背包满时一次性回收勾选的装备（按钮在左、开关在右） */
  toggle: { name: "auto_recycle_toggle_row", position: new Vec2(120, -207), width: 140, height: 36, fontSize: T.fontSize.f12, color: T.text[1] },
  /** 「一键回收」两步确认超时（毫秒） */
  confirmTimeout: 3000,
};

/**
 * 自动回收弹窗（#1289 重做；原 #1278 的「全部装备 + 可卖物品清单」下线）
 *
 * 勾选结构 = **部位 × 等级段**（用户拍板）：
 * · 每个装备部位一节，标题就是部位名（鞋子 / 武器 / 衣服……按管理端槽位排序）；
 * · 标题下方是该部位的等级段选项：`1-10级`、`11-15级`、`16-20级`……（段规则固定，见 recycleLevelBands）；
 * · **只有装备**：药品 / 升级卷轴等非装备物品不进清单 —— 不能勾选不该回收的东西；
 * · 没有装备数据的部位不出现（勾了也没东西可回收，列出来只会让人困惑）。
 *
 * 底部一排两个控件：
 * · 「一键回收」按当前勾选立即执行（两步确认 —— 回收不可撤销）；
 * · 「自动回收」开关（#1289）：开启后 AutoBagService 在**背包满时**一次性回收符合勾选的装备
 *   （#1373 收敛：不再背包每变一次就扫——挂机时每次拾取都发回收请求；偏好落盘 auto-bag-prefs，按角色分键）。
 */
export default class AutoRecycleDialog extends BaseDialog {
  /** 勾选行的节点名前缀（`<PREFIX><slot>_<bandMin>`，读当前勾选用；部位 key 不含下划线） */
  private static readonly ROW_PREFIX = "auto_recycle_band_";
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
      // #2021：等级区间快捷勾选（起始 / 结束输入框 + 「勾选区间」按钮）
      this.view.rangeButton?.onTap(() => this.onRangeSelect(), this);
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
   * 部位 × 等级段清单（数据驱动，两条路径共用）
   *
   * 部位按管理端槽位排序，没有装备数据的部位不出现；节标题独占一行，节内等级段一行三列（#1304）。
   */
  private buildList(content: Node, roleId: string, selection: BagRecycleSelection) {
    const bands = recycleLevelBands();
    const slots = Array.from(equipmentSlotOrder.keys())
      .sort((a, b) => (equipmentSlotOrder.get(a) ?? 0) - (equipmentSlotOrder.get(b) ?? 0))
      .filter((slot) => (equipmentBySlot.get(slot as EQUIPMENT_TYPE)?.size ?? 0) > 0);
    for (const slot of slots) {
      const slotLabel = equipmentSlots.get(slot as EQUIPMENT_TYPE)?.label ?? slot;
      content.addChild(
        UiHelper.createLabel(
          `${AutoRecycleDialog.ROW_PREFIX}title_${slot}`,
          slotLabel,
          AUTO_RECYCLE_FRAME.sectionTitle.color,
          AUTO_RECYCLE_FRAME.sectionTitle.fontSize,
          new Vec2(0, 0),
          new Size(AUTO_RECYCLE_FRAME.list.width - AUTO_RECYCLE_FRAME.list.padding * 2, AUTO_RECYCLE_FRAME.sectionTitle.height),
        ),
      );
      // 一行三列（#1304）：节标题仍独占一行，节内的等级段按三列铺开
      appendCheckGrid(content, {
        namePrefix: AutoRecycleDialog.ROW_PREFIX,
        rowPrefix: `${AutoRecycleDialog.ROW_PREFIX}grid_${slot}`,
        items: bands.map((band) => ({
          key: `${slot}_${band.min}`,
          text: getText("auto_recycle_band", { min: band.min, max: band.max }),
          checked: (selection.slots[slot] ?? []).indexOf(band.min) !== -1,
        })),
        spec: {
          width: AUTO_RECYCLE_FRAME.list.width - AUTO_RECYCLE_FRAME.list.padding * 2,
          columns: AUTO_RECYCLE_FRAME.list.columns,
          columnGap: AUTO_RECYCLE_FRAME.list.columnGap,
          rowHeight: AUTO_RECYCLE_FRAME.list.rowHeight,
          fontSize: AUTO_RECYCLE_FRAME.list.fontSize,
          color: AUTO_RECYCLE_FRAME.list.color,
        },
        onToggle: () => this.persist(roleId, this.currentSelection()),
      });
    }
  }

  /**
   * 读滚动清单里当前的勾选（行节点名编码了 `部位_段下界`，勾选态在行自己身上）
   *
   * #1304 起清单是「行容器 → 三个勾选行」的网格，勾选行不再直接挂在 content 下，
   * 所以要往下走一层把 CheckRow 全捞出来（节标题是 Label 节点，自然不会被当成勾选行）。
   */
  private currentSelection(): BagRecycleSelection {
    const slots: Record<string, number[]> = {};
    this.collectRows().forEach((row) => {
      if (!row.isChecked()) return;
      const rest = row.name.slice(AutoRecycleDialog.ROW_PREFIX.length);
      const split = rest.lastIndexOf("_");
      if (split <= 0) return;
      const slot = rest.slice(0, split);
      const bandMin = Number(rest.slice(split + 1));
      if (!slot || !Number.isInteger(bandMin) || bandMin <= 0) return;
      (slots[slot] ??= []).push(bandMin);
    });
    return { slots };
  }

  /**
   * 收集清单里所有勾选行（节标题 / 行容器是普通节点，递归下钻）
   *
   * 清单内容容器由 build 记下（prefab 路径下 list 不是弹窗的直属子节点，
   * 改造前用 getChildByName 取 —— prefab 化后会取不到，#1599）。
   */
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

  /**
   * #2021：等级区间一键勾选 —— 起始 / 结束输入框解析成闭区间，
   * **所有等级段只要与区间有交集就勾上**（追加语义：`setChecked(true)` 只勾不清，
   * 不碰区间外与已勾的；`CheckRow.setChecked` 不触发 onToggle，末尾统一 persist）。
   *
   * 行节点名编码 `部位_段下界`（见 ROW_PREFIX），段下界 → 段范围查 recycleLevelBands，
   * 「有交集」= 段.max >= 区间下界 且 段.min <= 区间上界 —— 保证区间内装备一件不漏。
   */
  private onRangeSelect(): void {
    const startText = (this.view?.rangeStartInput?.editBox?.string ?? "").trim();
    const endText = (this.view?.rangeEndInput?.editBox?.string ?? "").trim();
    const start = Number(startText);
    const end = Number(endText);
    const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;
    if (!startText || !endText || !isPositiveInt(start) || !isPositiveInt(end) || start > end) {
      GameUiHelper.createTip("auto_recycle_range_invalid_tip");
      return;
    }
    const bands = recycleLevelBands();
    // 命中段下界集合：段范围与 [start, end] 有交集
    const hitMin = new Set<number>(
      bands.filter((band) => band.max >= start && band.min <= end).map((band) => band.min),
    );
    let changed = 0;
    this.collectRows().forEach((row) => {
      if (row.isChecked()) return;
      const rest = row.name.slice(AutoRecycleDialog.ROW_PREFIX.length);
      const split = rest.lastIndexOf("_");
      if (split <= 0) return;
      const bandMin = Number(rest.slice(split + 1));
      if (!hitMin.has(bandMin)) return;
      row.setChecked(true);
      changed += 1;
    });
    const role = StorageManager.findOnlineRole();
    if (role) this.persist(role.id, this.currentSelection());
    GameUiHelper.createTip("auto_recycle_range_selected_tip", { count: changed });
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
