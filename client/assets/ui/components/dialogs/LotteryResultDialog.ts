import { instantiate, isValid, Label, Size } from "cc";
import { getText } from "../../../configs/texts";
import { getItem } from "../../../configs/items";
import { getGoodDisplayName } from "../../core/storage/shared";
import { clearChildren } from "../../utils/node/NodeTree";
import UiHelper from "../../helpers/UiHelper";
import type { LotteryDrawResult } from "../../utils/net/ApiModels";
import BaseDialog from "./dialog-kit";
import LotteryResultFrame from "./LotteryResultFrame";
import LotteryItemCell from "./LotteryItemCell";
import ToneButton from "../common/ToneButton";

/** 独立抽奖结果弹窗（#1989）：640×210，一行最多 10 格，确定关闭 */
const RESULT_FRAME = {
  name: "lottery_result_dialog",
  title: getText("lottery_result_heading"),
  size: new Size(640, 210),
};

/**
 * 抽奖获得物品的独立展示弹窗（#1989）
 *
 * 开奖成功后另开本窗，原 LotteryDialog 永远停在奖池页 —— 不在原窗切「本次获得 / 返回」。
 * 结果来自服务端回执，格子复用 LotteryItemCell（概率文案留空）。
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
    this.openFrame(RESULT_FRAME, () => this.build());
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

  private build() {
    const prefab = LotteryResultFrame.getPrefab();
    if (!prefab) throw new Error("LotteryResultDialog.prefab 未注入（#1989）");
    const node = instantiate(prefab);
    const frame = node.getComponent(LotteryResultFrame);
    if (!frame || !frame.isComplete()) {
      throw new Error("LotteryResultDialog: prefab @property 引用不全（#1989）");
    }
    this.frame = frame;
    this.body!.addChild(node);
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    frame.confirmButtonNode?.getComponent(ToneButton)?.onTap(() => this.close(), this);
    this.render();
  }

  private render() {
    const frame = this.frame;
    const grid = frame?.grid;
    const cellPrefab = frame?.cellPrefab;
    if (!grid || !isValid(grid) || !cellPrefab) return;
    this.results = Array.from(this.prizes);
    clearChildren(grid);
    for (const prize of this.results) {
      const good = getItem(prize.goodId);
      const cell = instantiate(cellPrefab);
      cell.name = `lottery_result_cell_${prize.goodId}`;
      cell.getComponent(LotteryItemCell)!.apply(
        good?.icon ?? "",
        good ? getGoodDisplayName(good) : prize.goodId,
        getText("lottery_count_suffix", { count: prize.count }),
        "",
      );
      grid.addChild(cell);
    }
  }
}
