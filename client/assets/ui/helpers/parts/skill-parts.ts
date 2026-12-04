/**
 * 技能零件：技能点行 / 技能列表滚动区
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 *
 * **技能行不在这里**（#1651）：`createSkillItem` 已删，改由 `components/dialogs/SkillRow.ts`
 * 实例化 `ui/prefabs/dialogs/SkillRow.prefab` —— 行结构要能在编辑器里看到，代码拼不出来。
 * 这两个函数只剩「SkillListBody.prefab 未注入时的手拼兜底」在用（`buildLegacy`）。
 */


import { Graphics, Label, Node, Size, Vec2 } from "cc";
import UiHelper from ".././UiHelper";
import { getText } from "../../../configs/texts";
import { skillListDialogLayout } from "../../../configs/character";

/**
   * 创建技能点行（#828，稿 07-skill 的 `.pt-line`）：左标签「技能点」+ 右数值 + 行底通栏分隔线
   *
   * 返回**容器节点**，数值是它的子节点 `skill_points_value`（调用方按名字取 Label 改数字）——
   * 升级成功后只改这一行 + 重建技能行，不重开弹窗（重开会把滚动位置弹回顶部）。
   */
export function createSkillPointsLabel(): Node {
    const cfg = skillListDialogLayout.points;
    const container = UiHelper.createNode(cfg.name, new Vec2(), new Size(cfg.label.width + cfg.value.width, cfg.height));
    container.addChild(
      UiHelper.createLabel(
        `${cfg.name}_caption`,
        getText("label_skill_points"),
        cfg.label.color,
        cfg.label.fontSize,
        new Vec2(cfg.label.x, cfg.y),
        new Size(cfg.label.width, cfg.height),
        Label.HorizontalAlign.LEFT,
      ),
    );
    container.addChild(
      UiHelper.createLabel(
        `${cfg.name}_value`,
        "",
        cfg.value.color,
        cfg.value.fontSize,
        new Vec2(cfg.value.x, cfg.y),
        new Size(cfg.value.width, cfg.height),
        Label.HorizontalAlign.RIGHT,
      ),
    );
    const ruleWidth = skillListDialogLayout.list.size.width;
    const rule = UiHelper.createNode(`${cfg.name}_rule`, new Vec2(0, cfg.rule.y), new Size(ruleWidth, 1));
    const graphics = rule.addComponent(Graphics);
    graphics.fillColor = cfg.rule.color;
    graphics.rect(-ruleWidth / 2, -0.5, ruleWidth, 1);
    graphics.fill();
    container.addChild(rule);
    return container;
  }

  /** 创建技能列表滚动区（几何见 configs/character.ts 的 skillListDialogLayout.list） */
export function createSkillListView(): Node {
    const list = skillListDialogLayout.list;
    return UiHelper.createScrollView(list.name, list.position, list.size);
  }
