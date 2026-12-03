import { instantiate, isValid, Label, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { EQUIPMENT_TYPE } from "../../../types/good";
import { getEquipment, wornIdOf } from "../../../configs/items";
import type { AttrPointKey } from "../../../types/role";
import EquipmentSlotGroup, { EQUIPMENT_SLOT_SIDES } from "../panel/EquipmentSlotGroup";
import RoleAttributeList from "../panel/RoleAttributeList";
import RoleInShowView from "../panel/RoleInShowView";
import { refreshInAlign } from "../../utils/net/ConfigLoader";
import { roleInfoDialogLayout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import BaseDialog from "./dialog-kit";
import LayerManager from "../../core/LayerManager";
import ConfirmDialog from "./ConfirmDialog";
import RoleInfoBody from "./RoleInfoBody";

/**
 * 角色信息弹窗
 * 内容层优先来自 `ui/prefabs/dialogs/RoleInfoDialog.prefab`（#1512 后续）：13 个装备槽、
 * 8 行基础属性与属性加点段（可用点数 / 四行 / 洗点键）都是 prefab 实体节点，代码只填数据；
 * 社交 / 时装 / 转生 / 自动穿戴不在新稿里 —— 前三者走 NPC 入口（configs/npcClicks），
 * 自动穿戴功能整体退役。
 * #1851：属性加点内联进右栏（06 稿 .ri-add），「属 性」入口按钮与独立的
 * AttrAllocateDialog 同批退役 —— 加点 / 洗点就在本弹窗完成，洗点走两步确认。
 * 弹窗外壳复用 prefab 内嵌的 DialogFrame 实例（#1717 嵌套真壳）。
 * prefab 未注入或引用不全时退回旧的「代码手拼」路径，保证弹窗始终能打开。
 * 槽位右键 = 脱下装备；槽位角标左键 = 一键换上背包里更好的装备（判定与提示走数据层）
 * 换装后由数据层经 RoleUIManager 调用 updateDialog 刷新对应区块；背包变动经 refreshBag 调用 refreshHints
 */
export default class RoleInfoDialog extends BaseDialog {
  /** 装备槽分组（左/右/底；仅旧路径使用，prefab 路径由 RoleInfoBody 直接持有槽位节点） */
  private equipmentGroups: EquipmentSlotGroup[] = [];
  /** 属性列表（仅旧路径；prefab 路径由 RoleInfoBody 填属性行） */
  private attributeList: RoleAttributeList | null = null;
  /** 内观（衣服 + 武器；两条路径共用） */
  private inShowView: RoleInShowView | null = null;
  /** prefab 本体（有值 = 走 prefab 路径） */
  private bodyView: RoleInfoBody | null = null;
  /** 正在等服务端回执：防止连点把同一笔加点 / 洗点请求发两次 */
  private allocPending = false;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(
      {
        name: roleInfoDialogLayout.name,
        title: roleInfoDialogLayout.title,
        eyebrow: roleInfoDialogLayout.eyebrow,
        size: roleInfoDialogLayout.size,
      },
      (dialog) => {
        const role = StorageManager.findOnlineRole();
        // 内观（衣服与武器，未装备时容器为空）—— 最先挂：装备槽、属性、加点段等兄弟后建，
        // 自然画在立绘之上，底部三格不被特效压住（#1089 的层级修复保留）。
        // 优先挂进 prefab 的 in_show_slot（位置由 prefab 承载）；旧路径仍按原点包装节点摆在 (-40, 53)。
        const mounted = this.mountBody(dialog, role);
        if (!mounted) this.buildLegacy(dialog, role);
        this.mountInShow(mounted ? this.bodyView?.inShowSlot ?? dialog : dialog, role, mounted);
        // 各槽位的「更好装备」提示按当前背包点亮
        this.refreshHints();
        // 内观几何「开弹窗就再拉一次」（#527）：玩家保存完的第一反应是再点开这个弹窗看一眼，
        // 那时人还在同一张图里、场景没重载 —— 只靠进图拉一次必然「看不到变化」。
        // 先把弹窗按当前配置建出来（不卡交互），拉到新值后再就地重建内观节点。
        void refreshInAlign().then(() => {
          if (!isValid(this.dialog) || !this.dialog?.active) return;
          const latest = StorageManager.findOnlineRole();
          if (!latest) return;
          this.inShowView?.updateCloth(latest);
          this.inShowView?.updateWeapon(latest);
        });
      },
    );
  }

  /**
   * 挂载 prefab 本体（#1512 后续）：成功返回 true，失败返回 false 由调用方走旧路径
   *
   * prefab 由 Game 场景的 `roleInfoDialogPrefab` 静态注入（RoleInfoBody.setPrefab）。
   * 与 MapPreviewDialog 同口径：缺 prefab / @property 引用不全时不让弹窗打不开，
   * 只 console.warn 并退回代码手拼（旧路径保留）。
   */
  private mountBody(dialog: Node, role: ReturnType<typeof StorageManager.findOnlineRole>): boolean {
    const prefab = RoleInfoBody.getPrefab();
    if (!prefab) {
      console.warn("[role-info] RoleInfoDialog.prefab 未注入：请确认 Game 场景的 roleInfoDialogPrefab 字段已绑定，本次按旧工厂绘制");
      return false;
    }
    const root = instantiate(prefab);
    const view = root.getComponent(RoleInfoBody);
    if (!view || !view.isComplete()) {
      console.warn("[role-info] RoleInfoDialog.prefab 引用不全：请检查 RoleInfoBody 的 @property，本次按旧工厂绘制");
      root.destroy();
      return false;
    }
    dialog.addChild(root);
    this.bodyView = view;
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    root.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    view.bind(
      role,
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
    return true;
  }

  /** 旧路径：代码手拼装备槽 / 属性列表（prefab 缺失时的降级，行为与改造前一致；加点段不进降级路径） */
  private buildLegacy(dialog: Node, role: ReturnType<typeof StorageManager.findOnlineRole>): void {
    // 装备槽分组（左/右/底三个方向），右键槽位脱下装备、左键角标一键换更好的
    this.equipmentGroups = EQUIPMENT_SLOT_SIDES.map((side) =>
      new EquipmentSlotGroup(
        side,
        role.equipments,
        (type) => {
          void StorageManager.unequipToBag(type);
        },
        (type) => {
          void StorageManager.equipBetterFromBag(type);
        },
      ),
    );
    this.equipmentGroups.forEach((group) => dialog.addChild(group));
    // 角色属性列表
    this.attributeList = new RoleAttributeList(role);
    dialog.addChild(this.attributeList);
  }

  /** 内观：prefab 路径挂进 in_show_slot（0,0），旧路径按改造前的位置 (-40, 53) 直接挂弹窗 */
  private mountInShow(parent: Node, role: ReturnType<typeof StorageManager.findOnlineRole>, prefabPath: boolean): void {
    this.inShowView = new RoleInShowView(role);
    if (prefabPath) this.inShowView.setPosition(0, 0, 0);
    else this.inShowView.setPosition(-40, 53, 0);
    parent.addChild(this.inShowView);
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
        void this.resetAttrs();
      },
      onCancel: () => {
        /* 取消 = 什么都没动，四维与点数保持原样 */
      },
    });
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
    if (this.bodyView) {
      this.bodyView.updateEquipment(equipmentType, role);
      this.bodyView.updateAttributes(role);
    } else {
      // 槽位显示（不在本分组内的槽位会被忽略；槽位存 { id, bound?, from? }（#816），显示前取 id 实时解析）
      this.equipmentGroups.forEach((group) => group.updateSlot(equipmentType, getEquipment(wornIdOf(role.equipments[equipmentType]))));
      // 属性与战斗力随装备变化
      this.attributeList?.update(role);
    }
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
   */
  updateAttributes() {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateAttributes(role);
    this.bodyView?.updateAlloc(role);
    this.attributeList?.update(role);
  }

  /**
   * 按当前背包重算所有槽位的「更好装备」提示（弹窗未打开时忽略）
   * 背包任何变动（拾取/丢弃/回收/整理/换装）都会经 RoleUIManager.refreshBag 走到这里
   */
  refreshHints() {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    if (this.bodyView) {
      this.bodyView.refreshHints((type) => !!StorageManager.findBetterEquipmentInBag(type));
      return;
    }
    (Object.keys(role.equipments) as EQUIPMENT_TYPE[]).forEach((type) => {
      const better = StorageManager.findBetterEquipmentInBag(type);
      this.equipmentGroups.forEach((group) => group.updateUpgradeHint(type, !!better));
    });
  }

  /** 释放子组件引用 */
  protected reset() {
    this.equipmentGroups = [];
    this.attributeList = null;
    this.inShowView = null;
    this.bodyView = null;
    this.allocPending = false;
  }
}
