import { Node, UITransform } from "cc";
import { actStripPrefab } from "../../../configs/hud";
import { bindPointerAction } from "../../utils/input/Pointer";
import LotteryDialog from "../dialogs/LotteryDialog";

/**
 * 活动入口条（#1958 拆自 SmallMap：右上角小地图上方一行常驻 HUD，自身即容器节点）
 *
 * 结构（#2161 用户版式）：四颗 `ActEntryButton` 实例（`ActLottery` / `ActBoss` / `ActGuild` /
 * `ActGuild-001`），每颗只有**图标**（`lib/SpriteSlot` 实例，名字已画在图片里）与一颗红点 ——
 * 没有文字。母版是 `ui/prefabs/hud/ActEntryButton.prefab`，换图请在编辑器里选中每颗实例的
 * `Icon` 改 frame。
 *
 * 代码只接线（#2161 用户口径）：**只有抽奖那颗**（`ActLottery`）开 LotteryDialog；
 * 其余三颗是占位 —— 点了不做任何事，也不弹「暂未开放」。
 */
export default class ActivityStrip extends Node {
  /** 幸运抽奖弹窗（抽奖那颗的入口；直接 new，自带开关语义） */
  private lotteryDialog = new LotteryDialog();

  constructor(anchor: Node) {
    super("act_strip");
    if (!anchor) {
      console.warn("[act-strip] 场景节点未注入：请确认 Game 场景的 actStripNode 字段已绑定");
      return;
    }
    // 场景里的 prefab 实例（gen-game-scene.cjs 烘进 Game.scene）：收养子件到本节点，
    // 根位置以 prefab 为准（#1359 口径），壳体收养完即销毁
    this.addComponent(UITransform).setContentSize(anchor.getComponent(UITransform)!.contentSize);
    const children = anchor.children.slice();
    for (const child of children) child.setParent(this);
    this.setPosition(anchor.position.x, anchor.position.y, 0);
    anchor.destroy();

    const { lotteryTile } = actStripPrefab.nodes;
    const tile = this.getChildByName(lotteryTile);
    if (!tile) {
      // 缺这颗只是点不开抽奖，不拦进游戏（#1857 口径）
      console.warn(`[act-strip] prefab 缺节点: ${lotteryTile}`);
      return;
    }
    bindPointerAction(tile, () => this.lotteryDialog.open(), this);
  }

  /** 幸运抽奖红点显隐（prefab 默认隐藏；有可领奖励时点亮 —— 领奖信号接进来后调用） */
  setLotteryDot(visible: boolean) {
    const dot = this.getChildByPath(actStripPrefab.nodes.lotteryDot);
    if (dot) dot.active = visible;
  }
}
