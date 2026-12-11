import { instantiate, isValid, Label, Node, Prefab } from "cc";
import HoverTipManager from "../../core/HoverTipManager";
import StorageManager from "../../core/StorageManager";
import { oeccupationSkills } from "../../../configs/skill";
import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import type { SkillId } from "../../../types/skill";
import BaseDialog from "./dialog-kit";
import SkillDetailDialog from "./SkillDetailDialog";
import SkillListBody from "./SkillListBody";
import SkillRow from "./SkillRow";
import { skillListDialogLayout } from "../../../configs/character";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";

/**
 * 技能列表弹窗
 * 只负责开关与技能数据读取：技能行（未学习置灰、已学习可点击）由 GameUiHelper 零件生成，
 * 技能图标**拖到底部快捷栏**即设键（#1837：键位弹窗已删，拖拽在 SkillRow 内实现）；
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
 * #1857 起 prefab 未注入或引用不全**直接抛错**（编辑器绑定错误 fail fast）——
 * 旧 buildLegacy 只建空壳、技能行仍只在 SkillRow.prefab，降级后列表永远空，是假兜底。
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
      { name: cfg.name, title: cfg.title, size: cfg.size },
      (dialog) => {
        this.mountPrefab(dialog);
        this.rebuild();
      },
    );
    // 引导（#402）：「认识技能」那一步就是「打开过技能列表」—— 事件在**真打开**之后发，
    // 切换关闭不该算一次（玩家关窗不该被当成学会了）
    if (opened) GuideStore.notify(GUIDE_EVENT.OPEN_SKILL);
  }

  /**
   * 实例化本体 prefab 并接管三个引用（#1857 fail fast）。
   * prefab 未注入 / @property 不全是编辑器配置错误，静默返回空列表更糟。
   */
  private mountPrefab(dialog: Node): void {
    const prefab = SkillListBody.getPrefab();
    if (!prefab) {
      throw new Error("[skill-list] skillListDialogPrefab not injected: Game.scene skillListDialogPrefab unbound (#1857 fail fast)");
    }
    const node = instantiate(prefab);
    const view = node.getComponent(SkillListBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[skill-list] prefab incomplete: check SkillListBody @property / generator refKeys (#1857 fail fast)");
    }
    this.pointsLabel = view.pointsValue;
    this.listContent = view.listContent;
    this.rowPrefab = view.rowPrefab;
    dialog.addChild(node);
  }

  /**
   * 外部刷新入口（#2129：拖拽设键成功后由 `RoleUIManager.refreshSkillList` 调用）
   *
   * 列表没打开 / 节点已销毁时 `rebuild` 内部就是 no-op（`listContent` 为空或被 `isValid` 判掉），
   * 所以调用方不必先判开没开。
   */
  public refresh(): void {
    this.rebuild();
  }

  /**
   *
   * 角色数据（等级 / 技能等级 / 技能点）每次都现读 `StorageManager`：
   * 服务端升级回执已经把新值写进在线角色，所以重建出来就是最新状态。
   */
  private rebuild() {
    const role = StorageManager.findOnlineRole();
    const content = this.listContent;
    if (!role || !content || !isValid(content)) return;
    if (!this.rowPrefab) {
      // #1857：行结构只在 SkillRow.prefab 里（#1651 删了手拼行），漏绑 = 空列表。
      // 编辑器绑定错误 fail fast —— 旧 warn + return 让玩家看到空窗却毫无提示。
      throw new Error("[skill-list] SkillListBody.rowPrefab unbound: bind SkillRow.prefab in SkillListDialog.prefab (#1857 fail fast)");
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
      // 拖拽设键已在 SkillRow 内实现（#1837 键位弹窗已删）。基础攻击也能绑（#2125）——
      // 原先这里还有一条「基础攻击被拖到键位只弹提示」的回调位，随口径放开一起删了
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

  /** 关闭弹窗（销毁与清引用在 BaseDialog.close）：悬停提示不随列表销毁，要显式收 */
  protected onClose() {
    this.skillDetailDialog.close();
    HoverTipManager.hide();
    this.pointsLabel = null;
    this.listContent = null;
    this.rowPrefab = null;
  }
}
