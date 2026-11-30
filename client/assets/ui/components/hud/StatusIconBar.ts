import { instantiate, Node, Prefab, UITransform, Vec2 } from "cc";
import { roleInfoBarLayout } from "../../../configs/hudLayout";
import { StatusBadge } from "../../../types/status";
import HoverTipManager from "../../core/HoverTipManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import { clearChildren } from "../../utils/node/NodeTree";
import { trackUiPress } from "../../utils/input/Pointer";
import StatusIconBarView from "./StatusIconBarView";

/**
 * 状态图标条（角色信息栏头像下方）
 * 展示当前进行中的状态图标（横向布局，图标与顺序来自 StatusManager 的徽标列表）：
 * 重建式刷新（每次全量重建图标），数量少（几个到十几个）开销可忽略
 *
 * 行容器（横向 Layout 的间距 / 方向 / 对齐）只有一份在 `ui/prefabs/hud/StatusIconBar.prefab`
 * （#1632 批 3），**图标本身仍运行时生成**（数量与顺序随状态增删变）。缺注入或缺件时退回旧路径。
 *
 * 位置/尺寸/图标尺寸见 configs/hudLayout 的 roleInfoBarLayout.statusBar
 * 鼠标悬停图标弹出状态详情（HoverTipManager），图标重建时旧详情随图标销毁自动收起
 */
export default class StatusIconBar extends Node {
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    StatusIconBar.prefab = prefab;
  }

  /** 图标排列容器（横向 Layout） */
  private row: Node;

  constructor() {
    super("status_icon_bar");
    const layout = roleInfoBarLayout.statusBar;
    this.addComponent(UITransform).setContentSize(layout.size);
    // 位置不自己定（#1359）：挂在 prefab 的 StatusIcons 锚点下，摆位由 prefab 设计决定，这里保持原点
    // prefab 路径：行容器（含 Layout）在 prefab 里；旧路径：现拼一行
    const view = StatusIconBar.mount(this);
    if (view) {
      this.row = view.row!;
      return;
    }
    // 行容器取单图标尺寸：横向 Layout 从容器左边界起排，首个图标中心正好落在容器原点（头像正下方），后续图标向右排开
    this.row = GameUiHelper.createRow("status_icons", layout.spacing, new Vec2(), layout.iconSize);
    this.addChild(this.row);
  }

  /** 挂 prefab（优先）；缺注入 / 缺件返回 null，由调用方退回旧拼装 */
  private static mount(host: Node): StatusIconBarView | null {
    const prefab = StatusIconBar.prefab;
    if (!prefab) {
      console.warn("[status-icon-bar] prefab 未注入：请确认 Game 场景的 statusIconBarPrefab 字段已绑定");
      return null;
    }
    const instance = instantiate(prefab) as Node;
    const view = instance.getComponent(StatusIconBarView);
    if (!view || !view.isComplete()) {
      console.warn("[status-icon-bar] prefab 缺 StatusIconBarView 或行容器未绑，退回代码绘制");
      instance.destroy();
      return null;
    }
    host.addChild(instance);
    return view;
  }

  /** 状态增删后全量重建图标（StatusManager 经 RoleUIManager 调用），并给每个图标绑定悬停详情 */
  updateStatuses(badges: StatusBadge[]) {
    clearChildren(this.row);
    badges.forEach((badge) => {
      const icon = GameUiHelper.createStatusIcon(badge);
      // MOUSE_ENTER/MOUSE_LEAVE 是 DOM 式 enter/leave 语义：移入图标即显示，移出或图标被销毁即收起
      icon.on(Node.EventType.MOUSE_ENTER, () => HoverTipManager.showStatus(badge, icon), this);
      icon.on(Node.EventType.MOUSE_LEAVE, () => HoverTipManager.hide(), this);
      icon.once(Node.EventType.NODE_DESTROYED, () => HoverTipManager.hide(), this);
      // 图标只注册了悬停事件，而它这条链上（状态条 → 角色信息栏）没有别的「按压起点记录点」，
      // 所以这里自己登记一次：按下图标时把起点记下来，抬起判定才不会拿到上一次按压的旧起点
      // （见 utils/input/Pointer.trackUiPress）
      trackUiPress(icon);
      this.row.addChild(icon);
    });
  }
}
