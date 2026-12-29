import { _decorator, Component, Node, Prefab } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 抽奖结果弹窗的本体契约（#1989）：640×210，一行最多 10 格 + 确定键。
 *
 * 静态件（壳 / 网格容器 / 确定键）烘在 `ui/features/lottery/LotteryResultDialog.prefab`，
 * 几何唯一来源是 `gen-lottery-dialog-prefabs.cjs`；运行时只 instantiate 格子写数据。
 */
export const lotteryResultDialogPrefab = {
  name: "LotteryResultDialog",
  nodes: {
    grid: "lottery_result_grid",
    confirmButton: "lottery_result_confirm_button",
  },
  cell: {
    name: "LotteryItemCell",
  },
};

/** 抽奖结果弹窗本体（壳内组件，由 Game 场景统一注入 prefab） */
@ccclass("LotteryResultFrame")
export default class LotteryResultFrame extends Component {
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    LotteryResultFrame.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return LotteryResultFrame.prefab;
  }

  /** 结果网格容器（cc.Layout GRID 已烘在 prefab；一行最多 10 格） */
  @property({ type: Node })
  public grid: Node | null = null;

  /** 确定键（ToneButton 实例，组件运行时 getComponent 现取） */
  @property({ type: Node })
  public confirmButtonNode: Node | null = null;

  /** 结果格 prefab（与奖池陈列共用；概率文案留空） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;

  protected onLoad() {
    if (this.grid) blockClickThrough(this.grid);
  }

  /** @property 引用齐全（缺一件拒开并抛错暴露配置错误） */
  public isComplete(): boolean {
    return !!(this.grid && this.confirmButtonNode && this.cellPrefab);
  }
}
