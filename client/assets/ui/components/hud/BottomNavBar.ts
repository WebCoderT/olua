import { Node } from "cc";
import { Role } from "../../../entities/Role";
import { BottomNavBarButton } from "../../helpers/GameUiHelper";
import BottomNavButton from "./BottomNavButton";

/**
 * 底部栏功能按键区（#1813：不再 new Node —— 按钮外观是 BottomBar.prefab 里
 * NavBar 锚点下的 6 枚嵌套实例，本类只按入口顺序把它们逐个绑上数据与事件）
 * 入口清单见 configs/bottomNav.bottomNavItems（去掉 settings，设置独立一颗）
 */
export default class BottomNavBar {
  /** 入口 key → 按钮控制器（引导要高亮某个入口时按 key 取，见 GuideOverlay 的 spotProvider） */
  private buttons = new Map<string, BottomNavButton>();

  /**
   * @param items 入口清单（含点击回调，见 BottomBar.bottomNavBarButtons；settings 已摘除）
   * @param nodes prefab 里对应的按钮实例（顺序与 items 一致）
   */
  constructor(items: BottomNavBarButton[], nodes: Node[], role: Role) {
    items.forEach((item, i) => {
      const node = nodes[i];
      if (!node) {
        console.warn(`[bottom-nav-bar] prefab 缺按钮实例: bottom_nav_${item.key}`);
        return;
      }
      this.buttons.set(item.key, new BottomNavButton(node, item, role));
    });
  }

  /** 按入口 key 取按钮节点（不存在返回 null —— 引导据此退化为只显示气泡） */
  nodeOf(key: string): Node | null {
    return this.buttons.get(key)?.node ?? null;
  }

  /** 角色数据变化后刷新各入口的解锁态（升级跨过门槛即时解锁，见 BottomNavButton.refreshLock） */
  refreshLocks(role: Role) {
    this.buttons.forEach((button) => button.refreshLock(role));
  }
}
