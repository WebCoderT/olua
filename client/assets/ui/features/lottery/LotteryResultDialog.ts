import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node } from "cc";
import { getItem } from "../../../configs/items";
import { clearChildren } from "../../utils/node/NodeTree";

import type { LotteryDrawResult } from "../../utils/net/ApiModels";
import BaseDialog from "../shell/dialog-kit";
import LotteryResultFrame from "./LotteryResultFrame";
import GoodSlotView from "../base/GoodSlotView";
import Slot from "../base/Slot";
import ToneButton from "../base/ToneButton";

/**
 * 独立抽奖结果弹窗（#1989）：根即整窗（640×210），一行最多 10 格，确定关闭。
 *
 * 开奖成功后另开本窗，原 LotteryDialog 永远停在奖池页 —— 不在原窗切「本次获得 / 返回」。
 * 结果来自服务端回执；格子底图由编辑器传入的 `Slot.prefab`（`LotteryResultFrame.cellPrefab`）
 * 提供，物品内容走 `GoodSlotView`，与奖池展示同口径。
 */
export default class LotteryResultDialog extends BaseDialog {
  private static current: LotteryResultDialog | null = null;

  private frame: LotteryResultFrame | null = null;
  private results: LotteryDrawResult[] = [];

  /** 打开结果窗（同一时刻只保留一枚；连点十连时旧的先关，避免叠窗） */
  public static show(results: LotteryDrawResult[]): void {
    if (!LotteryResultFrame.getPrefab()) {
      throw new Error("LotteryResultDialog.prefab 未注入：请确认 Game 场景 lotteryResultDialogPrefab 已绑定（#1989）");
    }
    if (LotteryResultDialog.current) LotteryResultDialog.current.close();
    const dialog = new LotteryResultDialog(results);
    LotteryResultDialog.current = dialog;
    dialog.open();
  }

  private constructor(private readonly prizes: LotteryDrawResult[]) {
    super();
  }

  private open() {
    this.openStaticRoot(() => this.build());
  }

  protected onClose() {
    this.frame = null;
    this.results = [];
    if (LotteryResultDialog.current === this) LotteryResultDialog.current = null;
  }

  protected reset() {
    this.frame = null;
    this.results = [];
  }

  /** 首次建窗：挂整窗本体 prefab + 绑确定键 + 按回执铺结果格 */
  private build(): Node {
    const prefab = LotteryResultFrame.getPrefab();
    if (!prefab) throw new Error("LotteryResultDialog.prefab 未注入（#1989）");
    const node = mountPrefab(prefab);
    const frame = node.getComponent(LotteryResultFrame);
    if (!frame || !frame.isComplete()) {
      node.destroy();
      throw new Error("LotteryResultDialog: prefab @property 引用不全（#1989）");
    }
    this.frame = frame;
    frame.confirmButtonNode?.getComponent(ToneButton)?.onTap(() => this.close(), this);
    this.render();
    return node;
  }

  /** 结果格：底图取编辑器传入的 Slot.prefab，内容由 GoodSlotView 填入（物品与数量均来自服务端回执） */
  private render() {
    const frame = this.frame;
    const grid = frame?.grid;
    const cellPrefab = frame?.cellPrefab;
    if (!grid || !isValid(grid) || !cellPrefab) return;
    this.results = Array.from(this.prizes);
    clearChildren(grid);
    for (const prize of this.results) {
      const good = getItem(prize.goodId);
      const cell = mountPrefab(cellPrefab);
      cell.name = `lottery_result_cell_${prize.goodId}`;
      cell.getComponent(Slot)?.setEmpty(false);
      const goodSlot = GoodSlotView.instantiate();
      cell.addChild(goodSlot);
      goodSlot.getComponent(GoodSlotView)?.apply({ good, count: prize.count });
      grid.addChild(cell);
    }
  }
}
