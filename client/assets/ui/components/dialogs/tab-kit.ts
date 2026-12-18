import { Color, Graphics, Node, Size, Vec2 } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

/**
 * 弹窗公共零件（#2216 精简后只剩圆角底板工厂）
 *
 * 页签条（createTabStrip / paintTabStrip）已随 #2216 删除：QuestDialog / PartyDialog 等
 * 多页弹窗早已改用 prefab 的 TabsAnchor + TabItem 实体页签，prefab 未注入即 fail-fast
 * （#1857），不再有 tab-kit 手拼兜底。
 *
 * 圆角底板工厂仍被 PartyDialog 的数据行（成员 / 候选 / 邀请行）与 RoleSelector 的
 * 创角胶囊底使用；待这些调用点全部 prefab 化（#2213 P0 剩余项）后整文件删除。
 */

/**
 * ⚠️ 删除条件：#1422 组件库（GlassPanel.prefab）推广到全部调用点后删除本工厂
 *
 * 圆角底板（行底 / 面板）：填充 + 1px 边（填两块画，**不用 stroke** —— 1px 描边在实机整条不渲染）+ 挡点击穿透；尺寸与配色由调用方给 */
export function createRoundedPanel(name: string, size: Size, fill: Color, border: Color, radius: number): Node {
  const node = UiHelper.createNode(name, new Vec2(), size);
  const graphics = node.addComponent(Graphics);
  graphics.fillColor = border;
  graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, radius);
  graphics.fill();
  graphics.fillColor = fill;
  graphics.roundRect(-size.width / 2 + 1, -size.height / 2 + 1, size.width - 2, size.height - 2, Math.max(0, radius - 1));
  graphics.fill();
  blockClickThrough(node);
  return node;
}
