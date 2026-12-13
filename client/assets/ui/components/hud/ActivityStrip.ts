import { Node, UITransform } from "cc";
import { actStripPrefab } from "../../../configs/hud";
import GameUiHelper from "../../helpers/GameUiHelper";
import { bindPointerAction } from "../../utils/input/Pointer";
import LotteryDialog from "../dialogs/LotteryDialog";

/**
 * 活动入口条（#1958 拆自 SmallMap：右上角小地图上方一行常驻 HUD，自身即容器节点）
 *
 * 结构（#2161 用户版式）：三颗 `ActEntryButton` 实例（`ActLottery` / `ActBoss` / `ActGuild`），
 * 每颗只有**图标**（`lib/SpriteSlot` 实例，名字已画在图片里）与一颗默认隐藏的红点 —— 没有文字。
 * 母版是 `ui/prefabs/hud/ActEntryButton.prefab`，换图请在编辑器里选中每颗实例的 `Icon` 改 frame。
 *
 * 代码只接线（#1810）：第一砖「幸运抽奖」开 LotteryDialog（BottomBar 同款直接 new，
 * 自带开关语义）；其余砖稿里就是锁定态 —— 点了弹「暂未开放」，不静默也不假装能点。
 * 新增真活动 = prefab 加一颗实例 + 这里接线。
 */
export default class ActivityStrip extends Node {
  /** 幸运抽奖弹窗（第一砖入口；直接 new，自带开关语义） */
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
    const { tiles, lotteryDot } = actStripPrefab.nodes;
    tiles.forEach((tileName, index) => {
      const tile = this.getChildByName(tileName);
      if (!tile) {
        console.warn(`[act-strip] 活动砖缺节点: ${tileName}`);
        return;
      }
      if (index === 0) {
        // 第一砖 = 幸运抽奖（稿 act--hot：发光金描边那颗）
        bindPointerAction(tile, () => this.lotteryDialog.open(), this);
      } else {
        bindPointerAction(tile, () => GameUiHelper.createTip("act_locked_tip"), this);
      }
    });
    // 红点节点 fail-fast 核对（#1857 口径）：prefab 缺它只是少个红点，不拦进游戏
    if (!this.getChildByPath(lotteryDot)) console.warn(`[act-strip] prefab 缺节点: ${lotteryDot}`);
  }

  /** 幸运抽奖红点显隐（prefab 默认隐藏；有可领奖励时点亮 —— 领奖信号接进来后调用） */
  setLotteryDot(visible: boolean) {
    const dot = this.getChildByPath(actStripPrefab.nodes.lotteryDot);
    if (dot) dot.active = visible;
  }
}
