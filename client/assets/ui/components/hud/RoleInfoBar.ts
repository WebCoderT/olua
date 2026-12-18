import { _decorator, Component, Label, Node } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleUIManager from "../../core/RoleUIManager";
import StatusIconBar from "./StatusIconBar";
import RealtimeClient, { RealtimeStatus } from "../../utils/net/RealtimeClient";
import { Role } from "../../../entities/Role";
import { RELATION_SHIP } from "../../../types/role";
import { getText } from "../../../configs/texts";
import { nobleProgress } from "../../../configs/game-config";
import { bindPointerAction } from "../../utils/input/Pointer";
import RoleInfoDialog from "../dialogs/RoleInfoDialog";
import { roleInfoBarPrefab } from "../../../configs/hud";
import { roleLevelText } from "../../core/role-level-text";
import { computeLocalCombat } from "../../../configs/combat-power";

const { ccclass } = _decorator;

/** 实时通道状态 → 指示文字的文案 key（#1324；四态颜色烘在 prefab） */
const REALTIME_STATUS_TEXTS: Record<RealtimeStatus, string> = {
  [RealtimeStatus.Idle]: "realtime_status_idle",
  [RealtimeStatus.Connecting]: "realtime_status_connecting",
  [RealtimeStatus.Connected]: "realtime_status_connected",
  [RealtimeStatus.Disconnected]: "realtime_status_disconnected",
};

/**
 * 角色信息栏组件（左上角常驻 HUD，#1353 HUD prefab 化样板）
 *
 * 静态外观（底板 / 头像框 / 名字 / 等级 / 货币 / 战斗力 / 通道状态的位置、尺寸、颜色、字号）
 * 全部固化在 `ui/prefabs/hud/RoleInfoBar.prefab`，由 Game 静态注入（同 #1348），
 * 可在 Cocos 编辑器里直接可视化改版式 —— 改版式请改 prefab，别回代码拼节点。
 *
 * #2301 起本类挂在 prefab 实例根上，不再新建外壳、不复制尺寸与位置：只写动态数据
 * （名字 / 等级 / 货币 / 战力 / 通道状态文案）与按资源 key 换头像，不碰任何样式。
 *
 * 节点名集中在 `roleInfoBarPrefab.nodes`，重命名节点要同步那里；缺节点只警告不让整块 UI 崩。
 */
@ccclass("RoleInfoBar")
export default class RoleInfoBar extends Component {
  /** 名字文本 */
  private nameLabel: Label | null = null;
  /** 等级文本 */
  private levelLabel: Label | null = null;
  /** 绑定元宝数量文本 */
  private bindGoldCountLabel: Label | null = null;
  /** 战斗力数值文本 */
  private combatLabel: Label | null = null;
  /** 战斗力零件节点（±飘字的挂点） */
  private combatNode: Node | null = null;
  /** 头像节点（按职业/性别换图，换图交给数据接口） */
  private avatarNode: Node | null = null;
  /** 实时通道状态文字（四态换文案；颜色固定为 prefab 设计） */
  private realtimeLabel: Label | null = null;
  /** 实时通道状态订阅的退订函数（dispose 时先退订，#1188 口径） */
  private offRealtimeStatus: (() => void) | null = null;
  /** 贵族档位值文本 */
  private nobleTierValueLabel: Label | null = null;
  private nobleTierNode: Node | null = null;
  /** 是否为本人信息栏（本人带通道状态与贵族行） */
  private isSelf = true;
  /** 上一次显示的战斗力（变化检测基准；构造时初始化，首次刷新不弹 ±提示） */
  private shownCombat = 0;

  /** 场景实例就绪后绑定（组合根调用一次） */
  public bind(role: Role): void {
    this.isSelf = role.relationShip === RELATION_SHIP.SELF;
    this.shownCombat = computeLocalCombat(role);
    const nodes = roleInfoBarPrefab.nodes;
    const node = (path: string): Node | null => {
      const found = this.node.getChildByPath(path);
      if (!found) console.warn(`[role-info-bar] prefab 缺节点: ${path}`);
      return found;
    };
    const label = (path: string): Label | null => {
      const comp = node(path)?.getComponent(Label) ?? null;
      if (!comp) console.warn(`[role-info-bar] 节点缺 Label 组件: ${path}`);
      return comp;
    };

    this.nameLabel = label(nodes.name);
    this.levelLabel = label(nodes.level);
    this.bindGoldCountLabel = label(nodes.currencyValue);
    this.combatLabel = label(nodes.combatValue);
    this.combatNode = node(nodes.combatValue);
    this.avatarNode = node(nodes.avatar);

    this.nameLabel!.string = role.name;
    this.levelLabel!.string = roleLevelText(role);
    this.bindGoldCountLabel!.string = role.bindGold.toString();
    this.combatLabel!.string = computeLocalCombat(role).toString();
    this.applyAvatar(role);

    if (this.isSelf) {
      this.realtimeLabel = label(nodes.statusText);
      this.offRealtimeStatus = RealtimeClient.addStatusListener((change) => this.paintRealtimeStatus(change.status));
    }

    const statusRow = node(nodes.statusIcons);
    if (statusRow) RoleUIManager.registerStatusIconBar(new StatusIconBar(statusRow));
    if (this.isSelf) {
      this.nobleTierNode = node(nodes.nobleTier);
      this.nobleTierValueLabel = label(nodes.nobleTierValue);
      if (this.nobleTierNode) bindPointerAction(this.nobleTierNode, () => new RoleInfoDialog().open(), this);
      this.updateNobleInfo(role);
    }
  }

  /** 数据变更后刷新显示（只填值，颜色字号、位置都不动） */
  public updateRole(role: Role) {
    if (this.nameLabel) this.nameLabel.string = role.name;
    if (this.levelLabel) this.levelLabel.string = roleLevelText(role);
    if (this.bindGoldCountLabel) this.bindGoldCountLabel.string = role.bindGold.toString();
    this.updateCombat(computeLocalCombat(role));
    this.applyAvatar(role);
    this.updateNobleInfo(role);
  }

  /**
   * 贵族档位数字（设计稿 04-hud）：左侧静态标已写「贵族」，这里只写档位 id 的数字。
   * 无档位显「0」（prefab 默认值，弱化色）。
   */
  private updateNobleInfo(role: Role): void {
    if (!this.isSelf) return;
    const progress = nobleProgress(role.rechargeTotal);
    if (this.nobleTierValueLabel) {
      this.nobleTierValueLabel.string = progress.current ? String(progress.current.id) : "0";
    }
  }

  /** 职业/性别头像：资源 key 交给数据接口，节点与几何只在 prefab */
  private applyAvatar(role: Role) {
    if (!this.avatarNode) return;
    GameUiHelper.updateNodeIcon(this.avatarNode, `ui/avatar/${role.occupation}-${role.sex}`);
  }

  /** 战斗力数字更新（真的变了才动文本，并在旁边弹 ±飘字） */
  private updateCombat(combat: number) {
    if (combat === this.shownCombat) return;
    const delta = combat - this.shownCombat;
    this.shownCombat = combat;
    if (this.combatLabel) this.combatLabel.string = combat.toString();
    if (this.combatNode) GameUiHelper.showCombatDelta(this.combatNode, delta);
  }

  /** 实时通道状态的文案（状态色烘在 prefab，代码只切文案） */
  private paintRealtimeStatus(status: RealtimeStatus) {
    if (!this.realtimeLabel) return;
    this.realtimeLabel.string = getText(REALTIME_STATUS_TEXTS[status]);
  }

  /** 离场清理：先退订静态监听再拆字段（#1188 口径） */
  public dispose() {
    this.offRealtimeStatus?.();
    this.offRealtimeStatus = null;
  }
}
