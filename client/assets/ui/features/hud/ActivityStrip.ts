import { _decorator, Component, Node } from "cc";
import { actStripPrefab } from "../../../configs/hud";
import { bindPointerAction } from "../../utils/input/Pointer";
import LotteryDialog from "../lottery/LotteryDialog";

const { ccclass } = _decorator;

/**
 * 活动入口条（#1958 拆自 SmallMap：右上角小地图上方一行常驻 HUD）
 *
 * 结构（#2161 用户版式）：四颗 `ActEntryButton` 实例（`ActLottery` / `ActBoss` / `ActGuild` /
 * `ActGuild-001`），每颗只有**图标**（`lib/SpriteSlot` 实例，名字已画在图片里）与一颗红点 ——
 * 没有文字。母版是 `ui/features/hud/ActEntryButton.prefab`，换图请在编辑器里选中每颗实例的
 * `Icon` 改 frame。
 *
 * 本类挂 `Game.scene` 里的 prefab 实例根（#2301 起不再新建外壳）：根的尺寸与坐标全由
 * prefab / 场景决定，代码只绑点击与切红点。只有抽奖那颗开 LotteryDialog；其余三颗占位。
 */
@ccclass("ActivityStrip")
export default class ActivityStrip extends Component {
  /** 幸运抽奖弹窗（抽奖那颗的入口；直接 new，自带开关语义） */
  private lotteryDialog = new LotteryDialog();

  /** 场景实例就绪后绑定入口（组合根调用一次） */
  public bind(): void {
    const { lotteryTile } = actStripPrefab.nodes;
    const tile = this.node.getChildByName(lotteryTile);
    if (!tile) {
      // 缺这颗只是点不开抽奖，不拦进游戏（#1857 口径）
      console.warn(`[act-strip] prefab 缺节点: ${lotteryTile}`);
      return;
    }
    bindPointerAction(tile, () => this.lotteryDialog.open(), this);
  }

  /** 幸运抽奖红点显隐（prefab 默认隐藏；有可领奖励时点亮 —— 领奖信号接进来后调用） */
  public setLotteryDot(visible: boolean): void {
    const dot = this.node.getChildByPath(actStripPrefab.nodes.lotteryDot) as Node | null;
    if (dot) dot.active = visible;
  }
}
