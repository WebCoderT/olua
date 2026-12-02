import { Node } from "cc";
import { Role } from "../../../entities/Role";
import { ShortcutKeys } from "../../../types/role";
import { SkillId } from "../../../types/skill";
import { skills } from "../../../configs/skill";
import SkillManager from "../../core/SkillManager";
import ShortcutKeySlot from "./ShortcutKeySlot";

/**
 * 技能快捷键栏（#1813：不再 new Node —— 五格外观是 BottomBar.prefab 里
 * ShortcutBar 锚点下的 5 枚嵌套实例，本类只按角色快捷键配置把它们逐个绑上数据与事件）
 * 技能触发统一走 SkillManager（施法上下文由 RoleDisplay 提供）
 */
export default class ShortcutKeyBar {
  /** 各快捷键槽（按按键码索引，键位数量需与 types/role.ShortcutKeys 一致 = 5 格） */
  private slots: { [key in ShortcutKeys]: ShortcutKeySlot | null } = {
    49: null,
    50: null,
    51: null,
    52: null,
    53: null,
  };

  /** @param nodes prefab 里 ShortcutBar 下的 5 格实例（顺序 = role.shortcutKeys） */
  constructor(nodes: Node[], role: Role) {
    role.shortcutKeys.forEach((config, i) => {
      const node = nodes[i];
      if (!node) {
        console.warn(`[shortcut-bar] prefab 缺快捷键实例: shortcut_slot_${config.label}`);
        return;
      }
      const skill = skills.get(config.skillId as SkillId);
      this.slots[config.key] = new ShortcutKeySlot(
        node,
        config.label,
        config.key,
        skill?.icon,
        config.skillId ? () => SkillManager.release(config.skillId as SkillId) : undefined,
        config.skillId as SkillId | undefined,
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
