import { Label, Node, Sprite, UITransform } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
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

/** 实时通道状态 → 指示文字的文案 key（#1324；四态颜色见 roleInfoBarPrefab.realtimeColors） */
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
 * 本组件 `extends Node` 的对外契约不变（RoleUIManager 注册 / LayerManager.addToUILayer / dispose），
 * 只把"构造函数拼节点"换成"实例化 prefab + 按节点名绑定动态零件"，并保留两件事：
 * 1. 动态填值（名字 / 等级 / 货币 / 战斗力、实时通道状态文案）—— 只写 string，不碰任何样式（#1359）
 * 2. 动态换图（职业性别头像，数据内容而非样式）
 *
 * 节点名集中在 `roleInfoBarPrefab.nodes`，重命名节点要同步那里；缺节点只警告不让整块 UI 崩。
 */
export default class RoleInfoBar extends Node {
  /** 名字文本 */
  private nameLabel: Label;
  /** 等级文本 */
  private levelLabel: Label;
  /** 绑定元宝数量文本 */
  private bindGoldCountLabel: Label;
  /** 战斗力数值文本 */
  private combatLabel: Label;
  /** 战斗力零件节点（±飘字的挂点） */
  private combatNode: Node;
  /** 头像图（按职业/性别换 spriteFrame） */
  private avatar: Sprite;
  /** 实时通道状态文字（四态换文案；#1359 口径不改色，颜色固定为 prefab 设计） */
  private realtimeLabel: Label | null = null;
  /** 实时通道状态订阅的退订函数（dispose 时先退订，#1188 口径） */
  private offRealtimeStatus: (() => void) | null = null;
  /**
   * 贵族行（#1837 稿：纯文字「贵族 + 档名」）：静态件在 prefab，这里只持档名值的数据出口
   */
  private nobleTierValueLabel: Label | null = null;
  private nobleTierNode: Node | null = null;
  /** 是否为本人信息栏（本人贴左上角，其他玩家固定在屏幕中心） */
  private isSelf: boolean;
  /** 上一次显示的战斗力（变化检测基准；构造时初始化，首次刷新不弹 ±提示） */
  private shownCombat: number;

  constructor(role: Role, barNode: Node) {
    super("role_info_bar");
    this.isSelf = role.relationShip === RELATION_SHIP.SELF;
    // 战力本地现算（2026-12-15）：服务端不再推 combat；构造时先算好做飘字基准
    this.shownCombat = computeLocalCombat(role);

    if (!barNode) {
      console.warn("[role-info-bar] 场景节点未注入：请确认 Game 场景的 roleInfoBarNode 字段已绑定");
      return;
    }
    // 场景里的 prefab 实例（gen-game-scene.cjs 烘进 Game.scene，#1829）：收养子件到本节点
    //（this 就是信息栏根节点，契约不变），壳体收养完即销毁 —— 视觉与旧 instantiate 路径一致
    this.addComponent(UITransform).setContentSize(barNode.getComponent(UITransform)!.contentSize);
    const children = barNode.children.slice();
    for (const child of children) child.setParent(this);
    this.applyFixedPosition(barNode.position);
    barNode.destroy();

    const nodes = roleInfoBarPrefab.nodes;
    // 取用器找不到节点/组件只告警不崩（#1357）：报出具体路径，层级错位一眼定位，
    // 别再出一个无从下手的 `Cannot set properties of null`
    const node = (path: string): Node | null => {
      const found = this.getChildByPath(path);
      if (!found) console.warn(`[role-info-bar] prefab 缺节点: ${path}`);
      return found;
    };
    const sprite = (path: string): Sprite | null => {
      const comp = node(path)?.getComponent(Sprite) ?? null;
      if (!comp) console.warn(`[role-info-bar] 节点缺 Sprite 组件: ${path}`);
      return comp;
    };
    const label = (path: string): Label | null => {
      const comp = node(path)?.getComponent(Label) ?? null;
      if (!comp) console.warn(`[role-info-bar] 节点缺 Label 组件: ${path}`);
      return comp;
    };

    this.nameLabel = label(nodes.name)!;
    this.levelLabel = label(nodes.level)!;
    this.bindGoldCountLabel = label(nodes.currencyValue)!;
    this.combatLabel = label(nodes.combatValue)!;
    this.combatNode = node(nodes.combatValue)!;
    this.avatar = sprite(nodes.avatar)!;

    // 动态填值（颜色字号、位置全部在 prefab，代码不覆写——#1359：Level 摆位听 prefab 的）
    // 等级行统一格式（#2097）：「N转M级[累计T级]」，0 转也写出「0转」
    this.nameLabel.string = role.name;
    this.levelLabel.string = roleLevelText(role);
    this.bindGoldCountLabel.string = role.bindGold.toString();
    this.combatLabel.string = computeLocalCombat(role).toString();
    this.applyAvatar(role);

    // 实时通道状态指示（#1324：仅本人信息栏带；#1359 口径——代码只切文案，点色/字色固定为 prefab 设计）
    if (this.isSelf) {
      this.realtimeLabel = label(nodes.statusText);
      // 注册即以当前状态回调一次，之后每次状态变化跟着变；退订函数留到 dispose
      this.offRealtimeStatus = RealtimeClient.addStatusListener((change) => this.paintRealtimeStatus(change.status));
    }

    // 状态图标条（头像正下方，进行中状态的图标；由 StatusManager 经 RoleUIManager 刷新）
    // 图标直接挂 prefab 的 StatusIcons（#1760：排列交给该节点上的 Layout，中间不留空层）
    const statusRow = node(nodes.statusIcons);
    if (statusRow) RoleUIManager.registerStatusIconBar(new StatusIconBar(statusRow));
    // #1837 稿：贵族行纯文字（「贵族 + 档名」），点整行开角色信息弹窗（原徽记圆的入口职责接管）
    if (this.isSelf) {
      this.nobleTierNode = node(nodes.nobleTier);
      this.nobleTierValueLabel = label(nodes.nobleTierValue);
      if (this.nobleTierNode) bindPointerAction(this.nobleTierNode, () => new RoleInfoDialog().open(), this);
      this.updateNobleInfo(role);
    }
  }

  /**
   * 其他玩家的信息栏固定屏幕中心（#1859 起为组件常量，原 roleInfoBarLayout.otherPosition
   * 已删 —— 这是功能定位不是视觉样式，本人信息栏位置仍以 prefab 根节点为准）
   */
  private static readonly OTHER_POSITION = { x: 0, y: 0 };

  /** 根节点定位（#1359 口径：prefab 为准）：
   * 本人 = prefab 里设计的根位置原样生效；其他玩家固定屏幕中心（功能定位，避免叠在本人信息栏上）。
   */
  applyFixedPosition(prefabPos: { x: number; y: number }) {
    if (!this.isSelf) {
      this.setPosition(RoleInfoBar.OTHER_POSITION.x, RoleInfoBar.OTHER_POSITION.y, 0);
      return;
    }
    this.setPosition(prefabPos.x, prefabPos.y, 0);
  }

  /** 数据变更后刷新显示（只填值，颜色字号、位置都不动） */
  updateRole(role: Role) {
    this.nameLabel.string = role.name;
    this.levelLabel.string = roleLevelText(role);
    this.bindGoldCountLabel.string = role.bindGold.toString();
    this.updateCombat(computeLocalCombat(role));
    this.applyAvatar(role);
    this.updateNobleInfo(role);
  }

  /**
   * 贵族档位数字（设计稿 04-hud：第三行「贵族 <b>0</b>」）：只给 prefab 传数据，不碰任何样式。
   * 左侧静态标已写「贵族」，这里只写档位 id 的数字（1/2/…），不写完整档名 label ——
   * 否则会显示成「贵族贵族1级」，且 prefab 静态预览的「0」与运行时值格式不一致。
   * 无档位显「0」（prefab 默认值，弱化色）。
   */
  private updateNobleInfo(role: Role): void {
    if (!this.isSelf) return;
    const progress = nobleProgress(role.rechargeTotal);
    if (this.nobleTierValueLabel) {
      this.nobleTierValueLabel.string = progress.current ? String(progress.current.id) : "0";
    }
  }

  /** 职业/性别头像：spriteFrame 从 resources 动态加载（素材随包走，不固化进 prefab） */
  private applyAvatar(role: Role) {
    const path = `ui/avatar/${role.occupation}-${role.sex}`;
    UiHelper.loadSprite(path, (frame) => {
      if (!this.avatar || !this.avatar.isValid) return;
      this.avatar.spriteFrame = frame;
    });
  }

  /**
   * 战斗力数字更新（#732）：真的变了才动文本，并在战斗力旁边弹 ±飘字（上升绿 / 下降红）
   * 飘字颜色属动态色（数据驱动），仍由 tip-fx 运行时绘制，不固化进 prefab。
   */
  private updateCombat(combat: number) {
    if (combat === this.shownCombat) return;
    const delta = combat - this.shownCombat;
    this.shownCombat = combat;
    this.combatLabel.string = combat.toString();
    GameUiHelper.showCombatDelta(this.combatNode, delta);
  }

  /**
   * 实时通道状态的文案（#1324）
   *
   * #1359 口径：代码对信息栏只写文字内容，不碰任何样式 —— 通道状态只切文案，
   * 状态点/文字颜色固定为 prefab 里设计的颜色，运行时不覆盖。
   */
  private paintRealtimeStatus(status: RealtimeStatus) {
    if (!this.realtimeLabel) return;
    this.realtimeLabel.string = getText(REALTIME_STATUS_TEXTS[status]);
  }

  /** 离场清理：先退订静态监听再拆字段（#1188：销毁期 emit 回调摸已销毁字段是崩溃源），由 ui/Game 的场景收尾调用 */
  dispose() {
    this.offRealtimeStatus?.();
    this.offRealtimeStatus = null;
  }
}
