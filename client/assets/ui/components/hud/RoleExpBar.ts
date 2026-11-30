import { Label, Node, Size, Vec2 } from "cc";
import { Role } from "../../../entities/Role";
import { getCurrentLevelExpRate } from "../../../configs/game-config";
import { bottomBarLayout, T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleExpBarView, { mountRoleExpBar } from "./RoleExpBarView";

/**
 * 角色经验条组件（新稿口径：战斗列最下一行 `N 级 [进度条] M%`，与挂机条 / 技能格同宽）
 * 本组件为原点包装节点（位置见 hudLayout.bottomBar.expBar.position），内部三段横排：
 * 等级文字 ｜ 矢量进度条（金填充） ｜ 百分比文字；等级与百分比随 role 数据刷新
 *
 * 版式只有一份在 `ui/prefabs/hud/RoleExpBar.prefab`（#1632 批 2）：三段摆位与文字框在 prefab，
 * 矢量条画在 prefab 的槽位里（`RoleExpBarView` 的 onLoad）。prefab 由 `Game.start` 静态注入；
 * 缺注入或缺件时退回旧的「构造函数现拼」路径，不许半残打开。
 */
export default class RoleExpBar extends Node {
  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: RoleExpBarView | null = null;
  /** 旧路径的外观零件（prefab 未注入 / 缺件时兜底） */
  private parts: { setProgress: (p: number) => void; levelLabel: Label; percentLabel: Label } | null = null;

  constructor(role: Role) {
    super("role_exp_bar");
    this.view = mountRoleExpBar(this);
    if (!this.view) this.mountLegacy();
    this.update(role);
  }

  /**
   * 旧路径：按配置现拼三段（摆位归 prefab 锚点 #1361，这里只用配置里的尺寸算横向排布）
   * prefab 路径下的尺寸与配色同样取自这几项配置 —— 两条路的数字不会各走一套。
   */
  private mountLegacy() {
    const layout = bottomBarLayout.expBar;
    // 三段横排：等级文字贴左、进度条居中、百分比贴右；条宽 = 总宽 − 两端文字 − 两侧间距
    const barWidth = layout.size.width - layout.levelLabel.width - layout.percentLabel.width - layout.gap * 2;
    const leftEdge = -layout.size.width / 2;
    const levelLabel = GameUiHelper.createText(
      "exp_level", "", layout.levelLabel.fontSize,
      new Vec2(leftEdge + layout.levelLabel.width / 2, 0),
      new Size(layout.levelLabel.width, 12),
    ).getComponent(Label)!;
    this.addChild(levelLabel.node);
    const barLeft = leftEdge + layout.levelLabel.width + layout.gap;
    const bar = GameUiHelper.createVectorBar("exp", 0, new Vec2(barLeft + barWidth / 2, 0), new Size(barWidth, layout.size.height), T.gold[3]);
    this.addChild(bar.node);
    const percentLabel = GameUiHelper.createText(
      "exp_percent", "", layout.percentLabel.fontSize,
      new Vec2(leftEdge + layout.size.width - layout.percentLabel.width / 2, 0),
      new Size(layout.percentLabel.width, 12),
    ).getComponent(Label)!;
    this.addChild(percentLabel.node);
    this.parts = { setProgress: bar.setProgress, levelLabel, percentLabel };
  }

  /** 数据变更后刷新等级、经验进度与百分比 */
  update(role: Role) {
    const rate = getCurrentLevelExpRate(role.level, role.exp);
    if (this.view) {
      this.view.setValues(role.level, rate);
      return;
    }
    const parts = this.parts;
    if (!parts) return;
    parts.setProgress(rate);
    parts.levelLabel.string = `${role.level} 级`;
    parts.percentLabel.string = `${Math.round(rate * 100)}%`;
  }
}
