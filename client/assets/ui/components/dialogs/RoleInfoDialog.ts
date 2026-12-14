import { instantiate, isValid, Label, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { EQUIPMENT_TYPE } from "../../../types/good";
import type { AttrPointKey } from "../../../types/role";
import RoleInShowView from "../panel/RoleInShowView";
import { refreshInAlign } from "../../utils/net/ConfigLoader";
import { roleInfoDialogLayout } from "../../../configs/character";
import { getText } from "../../../configs/texts";
import BaseDialog from "./dialog-kit";
import LayerManager from "../../core/LayerManager";
import ConfirmDialog from "./ConfirmDialog";
import RoleInfoBody from "./RoleInfoBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";

/**
 * 角色信息弹窗
 * 内容层 = `ui/prefabs/dialogs/RoleInfoDialog.prefab`（#1512 后续）：13 个装备槽、
 * 10 行基础属性（含道攻 / 道防）与属性加点段（可用点数 / 四行 / 洗点键）都是 prefab 实体节点，代码只填数据；
 * 社交 / 时装 / 转生 / 自动穿戴不在新稿里 —— 前三者走 NPC 入口（configs/npcClicks），
 * 自动穿戴功能整体退役。
 * #1851：属性加点内联进右栏（06 稿 .ri-add），「属 性」入口按钮与独立的
 * AttrAllocateDialog 同批退役 —— 加点 / 洗点就在本弹窗完成，洗点走两步确认。
 * #1856：代码手拼降级路径整段删除 —— prefab 缺失或 @property 引用不全是**编辑器配置错误**，
 * 静默退回旧路径会画出一套样式不同的弹窗（只有 console 一条 warn，玩家看到的是旧样子）。
 * 弹窗外壳复用 prefab 内嵌的 DialogFrame 实例（#1717 嵌套真壳）。
 * 槽位右键 = 脱下装备；槽位角标左键 = 一键换上背包里更好的装备（判定与提示走数据层）
 * 换装后由数据层经 RoleUIManager 调用 updateDialog 刷新对应区块；背包变动经 refreshBag 调用 refreshHints
 */
export default class RoleInfoDialog extends BaseDialog {
  /**
   * 13 槽 + 内观 + 属性行的首次铺开有明显首帧开销：关闭只隐藏、下次打开只按当前角色刷数据，
   * 不再 instantiate 整窗 prefab。场景切换把 UI 层销毁后节点失效，openFrame 仍按老路径重建。
   */
  protected retainDialogOnClose = true;

  /** 内观（衣服 + 武器） */
  private inShowView: RoleInShowView | null = null;
  /** prefab 本体 */
  private bodyView: RoleInfoBody | null = null;
  /** 正在等服务端回执：防止连点把同一笔加点 / 洗点请求发两次 */
  private allocPending = false;
  /** 洗点两步确认框（挂 UI 层，不随弹窗隐藏；关窗要显式收掉） */
  private confirmDialog: ConfirmDialog | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(
      {
        name: roleInfoDialogLayout.name,
        title: roleInfoDialogLayout.title,
        size: roleInfoDialogLayout.size,
      },
      (dialog) => this.build(dialog),
      () => this.reopen(),
    );
  }

  /** 首次打开：建整窗 + 接线 + 铺数据（只在缓存未命中时走一次） */
  private build(dialog: Node) {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.mountBody(dialog, role);
    this.createInShow(role);
    this.refreshHints();
    this.syncInAlign();
  }

  /** 复用缓存弹窗：整窗节点原样留着，只把数据刷成当前角色（不再 instantiate / 重建内观） */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.refreshAll(role);
    this.refreshInShow(role);
    this.refreshHints();
    this.syncInAlign();
  }

  /** 建内观并挂进 prefab 的 in_show_slot（位置由 prefab 承载，层级修复 #1089 保留） */
  private createInShow(role: ReturnType<typeof StorageManager.findOnlineRole>) {
    this.inShowView = new RoleInShowView(role);
    this.inShowView.setPosition(0, 0, 0);
    hideStaticPreview(this.bodyView?.inShowSlot);
    (this.bodyView?.inShowSlot ?? this.dialog)?.addChild(this.inShowView);
  }

  /**
   * 内观刷新：复用已有节点，updateCloth/updateWeapon 自带指纹判重（没换装备/几何没变就不重建）。
   * 首次打开与缓存复用、以及 refreshInAlign 回执都走这里。
   */
  private refreshInShow(role: ReturnType<typeof StorageManager.findOnlineRole>) {
    if (!this.inShowView) {
      this.createInShow(role);
      return;
    }
    this.inShowView.updateCloth(role);
    this.inShowView.updateWeapon(role);
  }

  /**
   * 内观几何「开弹窗就再拉一次」（#527）：玩家保存完的第一反应是再点开这个弹窗看一眼，
   * 那时人还在同一张图里、场景没重载 —— 只靠进图拉一次必然「看不到变化」。
   * 请求照发（用户动作要新鲜数据），回执后由 RoleInShowView 的指纹判重决定是否重建。
   */
  private syncInAlign() {
    void refreshInAlign().then(() => {
      if (!isValid(this.dialog) || !this.dialog?.active) return;
      const latest = StorageManager.findOnlineRole();
      if (latest) this.refreshInShow(latest);
    });
  }

  /**
   * 挂载 prefab 本体（#1512 后续）
   *
   * prefab 由 Game 场景的 `roleInfoDialogPrefab` 静态注入（RoleInfoBody.setPrefab）。
   * #1856：缺 prefab / @property 引用不全直接抛错 —— 这是场景绑定错误，静默降级
   * 会画出第二套样子的弹窗（旧「代码手拼」路径已随 #1851 删除，无路可退）。
   */
  private mountBody(dialog: Node, role: ReturnType<typeof StorageManager.findOnlineRole>): void {
    const prefab = RoleInfoBody.getPrefab();
    if (!prefab) {
      throw new Error("[role-info] RoleInfoDialog.prefab not injected: Game.scene roleInfoDialogPrefab unbound (#1856 fail fast)");
    }
    const root = instantiate(prefab);
    const view = root.getComponent(RoleInfoBody);
    if (!view || !view.isComplete()) {
      root.destroy();
      throw new Error("[role-info] RoleInfoDialog.prefab incomplete: check RoleInfoBody @property / generator refKeys (#1856 fail fast)");
    }
    dialog.addChild(root);
    this.bodyView = view;
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    root.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    view.bind(
      role!,
      {
        unequip: (type) => {
          void StorageManager.unequipToBag(type);
        },
        equipBetter: (type) => {
          void StorageManager.equipBetterFromBag(type);
        },
      },
      {
        allocate: (key) => void this.addPoint(key),
        reset: () => this.confirmReset(),
      },
    );
  }

  /**
   * 加一点（#833；#1851 起在角色信息弹窗内完成）
   *
   * 扣点、属性重算、落库都在服务端；成功后就地重建右栏（基础属性 + 加点段），
   * 不重开弹窗 —— 重开会让玩家丢失「刚点了哪一项」的视觉连续性。
   */
  private async addPoint(key: AttrPointKey): Promise<void> {
    if (this.allocPending) return;
    this.allocPending = true;
    try {
      const ok = await StorageManager.allocateAttrsOnServer(key);
      if (ok) this.refreshAlloc();
    } finally {
      this.allocPending = false;
    }
  }

  /**
   * 洗点（#1851 按 06 稿接回；#1113 曾移除入口，服务端接口与客户端 Api 封装一直在）
   *
   * 洗点是不可逆动作（四维清零、点数全退、扣绑定元宝）：走 ConfirmDialog 两步确认
   * （稿 onote：点「洗点」两步确认后返还）。金额以服务端回执为准，确认框里不写死
   * —— 界面上写「500 绑定元宝」就是第二个真相，运营改 `attrResetCost` 那天它会开始骗人。
   */
  private confirmReset(): void {
    const confirm = new ConfirmDialog({
      title: getText("label_attr_reset_confirm_title"),
      message: getText("label_attr_reset_confirm_message"),
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        this.confirmDialog = null;
        void this.resetAttrs();
      },
      onCancel: () => {
        this.confirmDialog = null;
        /* 取消 = 什么都没动，四维与点数保持原样 */
      },
    });
    this.confirmDialog = confirm;
    LayerManager.addDialogToUILayer(confirm);
  }

  /** 洗点请求（确认框点「确定」后调；成功后就地重建右栏） */
  private async resetAttrs(): Promise<void> {
    if (this.allocPending) return;
    this.allocPending = true;
    try {
      const ok = await StorageManager.resetAttrsOnServer();
      if (ok) this.refreshAlloc();
    } finally {
      this.allocPending = false;
    }
  }

  /** 加点 / 洗点回执后的就地刷新：基础属性 + 加点段一起跟上 */
  private refreshAlloc(): void {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateAttributes(role);
    this.bodyView?.updateAlloc(role);
  }

  /** 装备变更后刷新：对应槽位的装备显示、属性数值与对应部位的内观 */
  updateDialog(equipmentType: EQUIPMENT_TYPE) {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateEquipment(equipmentType, role);
    this.bodyView?.updateAttributes(role);
    // 内观（衣服/武器）
    if (equipmentType === EQUIPMENT_TYPE.CLOTH) this.inShowView?.updateCloth(role);
    if (equipmentType === EQUIPMENT_TYPE.WEAPON) this.inShowView?.updateWeapon(role);
    // 换装会改变背包内容（旧装备回包），所有槽位的提示一起重算
    this.refreshHints();
  }

  /**
   * 属性列表单独刷新（#541：roleUpdate 权威快照到达时调）
   *
   * 与 updateDialog 的差别：不碰装备槽与内观 —— 服务端推的是数值（属性/战斗力/货币），
   * 槽位显示只随装备变化，内观更与数值无关。升级导致的属性变化此前漏刷（只刷了
   * 顶栏与血条，面板开着时数字停在旧值），从这条出口补上。
   * #1851：加点段（可用点数 / 四行）同走这里 —— 另一台设备加点后帧带回也能看到。
   * #1856：updateAlloc 自带 dirty check（战斗中 hp/mp 快照频繁到达，四行没变就不重建）。
   */
  updateAttributes() {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateAttributes(role);
    this.bodyView?.updateAlloc(role);
  }

  /**
   * 按当前背包重算所有槽位的「更好装备」提示（弹窗未打开时忽略）
   * 背包任何变动（拾取/丢弃/回收/整理/换装）都会经 RoleUIManager.refreshBag 走到这里
   */
  refreshHints() {
    if (!this.dialog || !this.dialog.active) return;
    this.bodyView?.refreshHints((type) => !!StorageManager.findBetterEquipmentInBag(type));
  }

  /** 关闭：洗点确认框挂在 UI 层，不随弹窗隐藏，显式收掉（缓存复用时保留 bodyView / inShowView） */
  protected onClose() {
    this.confirmDialog?.destroy();
    this.confirmDialog = null;
  }

  /** 场景切换、弹窗节点已失效时清引用，下次打开按全量重建走 */
  protected reset() {
    this.inShowView = null;
    this.bodyView = null;
    this.allocPending = false;
    this.confirmDialog = null;
  }
}
