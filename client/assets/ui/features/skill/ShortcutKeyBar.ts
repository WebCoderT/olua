import { Node, UITransform, Vec2 } from "cc";
import { getHitWindowId } from "../../utils/input/Pointer";
import { Role } from "../../../entities/Role";
import { ShortcutKeys } from "../../../types/role";
import { SkillId } from "../../../types/skill";
import { skills } from "../../../configs/skill";
import SkillManager from "../../core/SkillManager";
import ShortcutKeySlot from "./ShortcutKeySlot";

/**
 * 技能快捷键栏（外观是 BottomBar.prefab 里 ShortcutBar 锚点下的 10 个
 * `shortcut_<键>` 节点，每格下面挂运行时 GoodSlot 填图标 / 冷却；
 * 本类按角色快捷键配置取节点并绑上数据与事件，不建 UI、不改 Slot 底图）
 * 技能触发统一走 SkillManager（施法上下文由 RoleDisplay 提供）
 */
export default class ShortcutKeyBar {
  /**
   * 快捷键槽节点（顺序 = `role.shortcutKeys`，即 `changeShortcutKey` 的 index 口径）
   *
   * 技能列表的「拖图标设键」要拿这十颗格子做落点命中（#1837 删掉键位弹窗后唯一的设键入口）。
   * 每次构造（进图 / 换角色重建底栏）整体替换 —— 旧场景的节点引用不残留。
   */
  public static dropTargets: Node[] = [];

  /** 屏幕点落在第几个快捷键槽上（没落在任何槽 = -1） */
  public static hitSlot(screenPoint: Vec2): number {
    return this.dropTargets.findIndex((node) => {
      if (!node || !node.isValid) return false;
      return node.getComponent(UITransform)?.hitTest(screenPoint, getHitWindowId()) ?? false;
    });
  }

  /** 各快捷键槽（按按键码索引，键位数量需与 types/role.ShortcutKeys 一致 = 10 格，#1839） */
  private slots: { [key in ShortcutKeys]: ShortcutKeySlot | null } = {
    49: null,
    50: null,
    51: null,
    52: null,
    53: null,
    54: null,
    55: null,
    56: null,
    57: null,
    48: null,
  };

  /** @param barNode prefab 里的 ShortcutBar 锚点（其下 10 个 `shortcut_<键>` 节点，顺序 = role.shortcutKeys） */
  constructor(barNode: Node | null, role: Role) {
    const nodes = role.shortcutKeys.map((config) => barNode?.getChildByName(`shortcut_${config.label}`) ?? null);
    ShortcutKeyBar.dropTargets = nodes.filter(Boolean) as Node[];
    role.shortcutKeys.forEach((config, i) => {
      const node = nodes[i];
      if (!node) {
        console.warn(`[shortcut-bar] prefab 缺快捷键节点: shortcut_${config.label}`);
        return;
      }
      const skill = skills.get(config.skillId as SkillId);
      // 落点解析注入给槽位（本类已 import ShortcutKeySlot，反向 import 会成环）。
      // 返回落点槽下标与节点：与 hitSlot 同一口径（UITransform.hitTest + 指针窗口 id）。
      const resolveDrop = (point: Vec2): { index: number; node: Node } | null => {
        const at = ShortcutKeyBar.hitSlot(point);
        if (at < 0) return null;
        const target = ShortcutKeyBar.dropTargets[at];
        return target ? { index: at, node: target } : null;
      };
      this.slots[config.key] = new ShortcutKeySlot(
        node,
        config.label,
        config.key,
        skill?.icon,
        config.skillId ? () => SkillManager.release(config.skillId as SkillId) : undefined,
        config.skillId as SkillId | undefined,
        i,
        resolveDrop,
      );
    });
  }

  /** 每帧刷新各快捷键槽冷却显示（由组合根驱动） */
  updateCooldowns() {
    for (const key in this.slots) {
      this.slots[key]?.updateCooldown();
    }
  }

  /** 更新指定快捷键槽的图标、回调与绑定技能 */
  updateSlotIcon(key: ShortcutKeys, icon?: string, onClick?: Function, skillId?: SkillId) {
    this.slots[key]?.updateIcon(icon, onClick, skillId);
  }
}
