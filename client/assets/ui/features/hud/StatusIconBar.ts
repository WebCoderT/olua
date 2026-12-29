import { Node } from "cc";
import { StatusBadge } from "../../../types/status";
import HoverTipManager from "../../core/HoverTipManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import { clearChildren } from "../../utils/node/NodeTree";
import { trackUiPress } from "../../utils/input/Pointer";

/**
 * 状态图标条（角色信息栏头像下方）
 * 展示当前进行中的状态图标（图标与顺序来自 StatusManager 的徽标列表）：
 * 重建式刷新（每次全量重建图标），数量少（几个到十几个）开销可忽略
 *
 * 图标**直接挂在** `RoleInfoBar.prefab` 的 `StatusIcons` 节点下（#1760：此前还套着
 * 「门面节点 + StatusIconBar.prefab 根」两层空节点，纯属负担）：
 * 该节点自带 `cc.Layout`（网格 / 起始轴水平 / 约束 NONE）—— 从左往右填，超出容器宽度换行，
 * 容器高 3 行（26×3 + 4×2 = 86）；锚点 x = 0，所以图标从节点位置向右长。
 * 排列 / 尺寸 / 间距只有 prefab 一份，改版式请改 prefab，别回代码拼节点。
 *
 * 图标本身仍是运行时生成（数量与顺序随状态增删变），本类只负责「清空 + 重挂 + 绑悬停」。
 * 鼠标悬停图标弹出统一详情弹窗（GoodDetailDialog，经 HoverTipManager.bindStatusHover），
 * 图标重建时旧详情随图标销毁自动收起
 */
export default class StatusIconBar {
  /** 图标行容器（prefab 的 `StatusIcons` 节点，子节点由本类重建） */
  private row: Node;

  constructor(row: Node) {
    this.row = row;
  }

  /** 状态增删后全量重建图标（StatusManager 经 RoleUIManager 调用），并给每个图标绑定悬停详情 */
  updateStatuses(badges: StatusBadge[]) {
    clearChildren(this.row);
    badges.forEach((badge) => {
      const icon = GameUiHelper.createStatusIcon(badge);
      // 悬停详情的事件 / 摆位 / 点击穿透由 bindGoodHoverDetail 统一绑（移出立即收起）；
      // 每个图标各自解绑自己的监听，图标销毁时再清一次管理器的刷新状态
      const detachHover = HoverTipManager.bindStatusHover(badge, icon);
      icon.once(Node.EventType.NODE_DESTROYED, () => {
        detachHover();
        HoverTipManager.hide();
      }, this);
      // 图标只注册了悬停事件，而它这条链上（状态条 → 角色信息栏）没有别的「按压起点记录点」，
      // 所以这里自己登记一次：按下图标时把起点记下来，抬起判定才不会拿到上一次按压的旧起点
      // （见 utils/input/Pointer.trackUiPress）
      trackUiPress(icon);
      this.row.addChild(icon);
    });
  }
}
