import { instantiate, isValid, Label, Node, Prefab, ScrollView } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import HoverTipManager from "../../core/HoverTipManager";
import StorageManager from "../../core/StorageManager";
import { oeccupationSkills, skills } from "../../../configs/skill";
import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import type { SkillId } from "../../../types/skill";
import BaseDialog from "./dialog-kit";
import SkillShortcutSettingDialog from "./SkillShortcutSettingDialog";
import SkillDetailDialog from "./SkillDetailDialog";
import SkillListBody from "./SkillListBody";
import SkillRow from "./SkillRow";
import { skillListDialogLayout } from "../../../configs/hudLayout";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";

/**
 * 技能列表弹窗
 * 只负责开关与技能数据读取：技能行（未学习置灰、已学习可点击）由 GameUiHelper 零件生成，
 * 点击技能图标打开快捷键设置弹窗（SkillShortcutSettingDialog）；
 * 鼠标悬停技能图标弹出技能详情弹窗（SkillDetailDialog.show，#1718），移出图标即收；
 * 点击名称 / 说明仍按 #1711 开关详情，两条入口互不干扰
 *
 * 开关语义与背包 / 商城 / 任务一致（#738）：**再点一次底栏技能按钮是关闭**，不是再叠一个。
 * 为此必须持有弹窗节点 —— 关闭按钮销毁节点后引用会失效，下次 open 时按 isValid 清理。
 *
 * 技能升级（#828）：顶部一行「技能点：N」，每个已学技能行尾一个「升级」按钮。
 * 点了走服务端（`StorageManager.upgradeSkillOnServer`），成功后**就地重建**技能行并改数字 ——
 * 不重开弹窗：重开会把滚动位置弹回顶部，玩家刚翻到第 8 个技能，升一级又被扔回第 1 个。
 *
 * #1593 批 3a 起内容层优先来自 `ui/prefabs/dialogs/SkillListDialog.prefab`（`SkillListBody`）：
 * 技能点行与滚动区几何在 prefab 里，本类只写数字、重建技能行；
 * prefab 未注入或引用不全时退回原来的「代码手拼」路径（`buildLegacy`）。
 *
 * #1651 起**技能行本身也是 prefab**（`SkillRow.prefab`）：本类只实例化 + 填数据 + 接两个回调，
 * 行的结构 / 图标置灰 / 行高随说明换行都在 `SkillRow` 里 —— 打开弹窗 prefab 看到的就是真实行，
 * 不再是 roundRect 画的示意（改前那三行还带底板，而真实行没有，预览与真实本就不一致）。
 *
 * #1655 起这条引用挂在**本体 prefab 自己身上**（`SkillListBody.rowPrefab`），不再走
 * `Game.skillRowPrefab` 的场景注入：打开 `SkillListDialog.prefab` 选中根节点，属性面板里
 * 就能看到「技能行 Prefab」并跳过去（`TabStrip.tabItemPrefab` 同款）。
 */
export default class SkillListDialog extends BaseDialog {
  /** 快捷键设置弹窗（子弹窗，由本弹窗持有） */
  private shortcutKeySettingDialog = new SkillShortcutSettingDialog();
  /** 技能详情弹窗（#1711 点名称 / 说明；#1718 悬停图标；本弹窗关闭时一并收掉） */
  private skillDetailDialog = new SkillDetailDialog();
  /** 技能点标签（升级成功后改数字用） */
  private pointsLabel: Label | null = null;
  /** 技能列表的滚动内容节点（升级成功后重建行用） */
  private listContent: Node | null = null;
  /** 技能行 prefab（从本体 prefab 的 `SkillListBody.rowPrefab` 取；行结构只在 prefab 里） */
  private rowPrefab: Prefab | null = null;
  /** 正在等服务端回执：防止连点把点数一次花两级（服务端会按余额拒第二个，但界面会闪） */
  private upgrading = false;

  /** 打开/关闭技能列表弹窗（开关：已开则关） */
  open() {
    const cfg = skillListDialogLayout;
    const opened = this.openFrame(
      { name: cfg.name, title: cfg.title, eyebrow: cfg.eyebrow, size: cfg.size },
      (dialog) => {
        if (!this.mountPrefab(dialog)) this.buildLegacy(dialog);
        this.rebuild();
      },
    );
    // 引导（#402）：「认识技能」那一步就是「打开过技能列表」—— 事件在**真打开**之后发，
    // 切换关闭不该算一次（玩家关窗不该被当成学会了）
    if (opened) GuideStore.notify(GUIDE_EVENT.OPEN_SKILL);
  }

  /**
   * prefab 路径：实例化本体并接管两个引用
   *
   * @returns 成功 true；prefab 未注入 / 引用不全时 false（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): boolean {
    const prefab = SkillListBody.getPrefab();
    if (!prefab) {
      console.warn("SkillListDialog: skillListDialogPrefab 未注入（Game.skillListDialogPrefab），退回代码手拼（#1593）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(SkillListBody);
    if (!view || !view.isComplete()) {
      console.warn("SkillListDialog: prefab @property 引用不全，退回代码手拼（#1593）");
      node.destroy();
      return false;
    }
    this.pointsLabel = view.pointsValue;
    this.listContent = view.listContent;
    this.rowPrefab = view.rowPrefab;
    dialog.addChild(node);
    return true;
  }

  /** 代码手拼路径（prefab 未注入时的兜底）：与改造前逐节点一致 */
  private buildLegacy(dialog: Node) {
    // 技能点（#828）：稿 07-skill 的 .pt-line —— 左标签 + 右数值 + 行底分隔线；
    // 数值是容器里的子节点，改数字只动它（标签是静态文案）
    const pointsNode = GameUiHelper.createSkillPointsLabel();
    dialog.addChild(pointsNode);
    this.pointsLabel = pointsNode.getChildByName(`${skillListDialogLayout.points.name}_value`)?.getComponent(Label) ?? null;
    const skillList = GameUiHelper.createSkillListView();
    this.listContent = skillList.getComponent(ScrollView).content;
    dialog.addChild(skillList);
  }

  /**
   * 重建技能行 + 刷新技能点数字
   *
   * 角色数据（等级 / 技能等级 / 技能点）每次都现读 `StorageManager`：
   * 服务端升级回执已经把新值写进在线角色，所以重建出来就是最新状态。
   */
  private rebuild() {
    const role = StorageManager.findOnlineRole();
    const content = this.listContent;
    if (!role || !content || !isValid(content)) return;
    if (!this.rowPrefab) {
      // 行结构只在 `SkillRow.prefab` 里（#1651 删掉了手拼行，没有第二份）：漏绑 = 空列表 + 这条警告
      console.warn(
        "SkillListDialog: SkillListBody.rowPrefab 未绑定 —— 在 SkillListDialog.prefab 里选中根节点，" +
          "给 SkillListBody 的 rowPrefab 字段绑 SkillRow.prefab（#1655）",
      );
      return;
    }
    if (this.pointsLabel && isValid(this.pointsLabel)) {
      // 点数只显示服务端给的值；老存档没有这个字段时按 0（`ensureRoleDefaults` 已补齐）
      this.pointsLabel.string = `${role.skillPoints}`;
    }
    content.removeAllChildren();
    oeccupationSkills.get(role.occupation).forEach((skillId) => {
      // 该技能绑在哪个键位上（07 稿 .nm 的 .key）：没绑就不显示
      const bound = role.shortcutKeys.find((config) => config.skillId === skillId);
      content.addChild(
        this.createRow(role, skillId, bound ? getText("label_skill_shortcut", { key: bound.label }) : ""),
      );
    });
  }

  /**
   * 建一行技能：instantiate `SkillRow.prefab` + 填数据（#1651）
   *
   * prefab 来自本体 prefab 的 `SkillListBody.rowPrefab`（#1655：编辑器里可见、可跳转）。
   * 行的结构 / 行高 / 图标置灰都在 `SkillRow` 里，这里只给数据与两个回调。
   * 悬停详情绑在图标上：点图标是「设快捷键」、悬停是「看详情」，两件事共用同一个节点
   * （改前绑在 `item.getChildByName(skillId)` 上，靠「图标节点名 = 技能 id」找它，
   * 现在由 `SkillRow.apply()` 保证节点名，本方法直接用 `row.iconNode`）。
   *
   * #1718：图标上只出 620×560 的详情，不再叠 240×40 的轻量 hover 提示；
   * 移出图标（或行被销毁）只收「悬停打开的那一份」—— 点名称打开的窗照常留着。
   */
  private createRow(role: Role, skillId: SkillId, shortcutText: string): Node {
    const prefab = this.rowPrefab;
    if (!prefab) {
      throw new Error(
        "SkillListDialog: rowPrefab 为空 —— 在 SkillListDialog.prefab 里给根节点 SkillListBody 的 rowPrefab 绑 SkillRow.prefab（#1655）",
      );
    }
    const node = instantiate(prefab);
    const row = node.getComponent(SkillRow);
    if (!row || !row.isComplete()) {
      // 半残 prefab 打开就是一行空白，不如当场报出来（与 LeaderboardRow 同口径）
      node.destroy();
      throw new Error("SkillRow.prefab @property 引用不全：iconNode / 三枚 Label / upgradeButton 都要绑（#1651）");
    }
    row.apply(
      role,
      skillId,
      shortcutText,
      // 基础攻击技能不能放快捷键（#1743）：它是左键普攻，不该占键位 —— 点了只给一句提示
      () => {
        if (skills.get(skillId)?.isBasicAttack) {
          GameUiHelper.createTip("skill_basic_no_shortcut_tip");
          return;
        }
        this.shortcutKeySettingDialog.open(role, skillId);
      },
      () => void this.upgrade(skillId),
      () => this.skillDetailDialog.open(skillId, () => this.rebuild()),
    );
    const icon = row.iconNode;
    if (icon) {
      // 悬停 = 看详情（#1718）：点开的那一份不受 MOUSE_LEAVE 影响，所以走 closeIfHovered
      icon.on(Node.EventType.MOUSE_ENTER, () => {
        HoverTipManager.hide();
        this.skillDetailDialog.show(skillId, () => this.rebuild());
      }, this);
      icon.on(Node.EventType.MOUSE_LEAVE, () => this.skillDetailDialog.closeIfHovered(), this);
      icon.once(Node.EventType.NODE_DESTROYED, () => this.skillDetailDialog.closeIfHovered(), this);
    }
    return node;
  }

  /**
   * 升级一个技能（扣点与等级推进都在服务端）
   *
   * 成功：服务端回执已把 `data.skills` / `data.skillPoints` 写回在线角色 → 就地重建。
   * 失败：请求层按业务码弹提示（20034 升不了 / 20035 点数不足 / 20036 已到顶 / 20006 存档过期），
   * 界面**不动** —— 失败时没有任何本地改动，重开弹窗也是同一份数据。
   */
  private async upgrade(skillId: string): Promise<void> {
    if (this.upgrading) return;
    this.upgrading = true;
    try {
      const ok = await StorageManager.upgradeSkillOnServer(skillId);
      if (ok) {
        this.rebuild();
        // 详情若开着也跟着变（它可能在列表里升的级，也可能自己升的）
        this.skillDetailDialog.refresh();
      }
    } finally {
      this.upgrading = false;
    }
  }

  /** 关闭弹窗（销毁与清引用在 BaseDialog.close）：快捷键子弹窗与悬停提示不随列表销毁，要显式收 */
  protected onClose() {
    this.shortcutKeySettingDialog.close();
    this.skillDetailDialog.close();
    HoverTipManager.hide();
    this.pointsLabel = null;
    this.listContent = null;
    this.rowPrefab = null;
  }
}
