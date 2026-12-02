import { instantiate, isValid, Label, Node, Vec2 } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import { EQUIPMENT_TYPE } from "../../../types/good";
import { getEquipment, wornIdOf } from "../../../configs/items";
import EquipmentSlotGroup, { EQUIPMENT_SLOT_SIDES } from "../panel/EquipmentSlotGroup";
import RoleAttributeList from "../panel/RoleAttributeList";
import RoleInShowView from "../panel/RoleInShowView";
import { refreshInAlign } from "../../utils/net/ConfigLoader";
import { roleInfoDialogLayout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import FashionDialog from "./FashionDialog";
import BaseDialog from "./dialog-kit";
import CheckRow from "../panel/CheckRow";
import SocialDialog from "./SocialDialog";
import AttrAllocateDialog from "./AttrAllocateDialog";
import RoleInfoBody from "./RoleInfoBody";
import ConfirmDialog from "./ConfirmDialog";
import LayerManager from "../../core/LayerManager";
import GrowthService from "../../core/storage/growth-service";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";

/**
 * 角色信息弹窗
 * 内容层优先来自 `ui/prefabs/dialogs/RoleInfoDialog.prefab`（#1512 后续）：13 个装备槽、
 * 8 行基础属性、属性/社交/时装三个入口按钮都是 prefab 实体节点，代码只填数据；
 * 弹窗外壳仍复用 DialogFrame.prefab（与 MapPreviewDialog 同口径，不复制第二份壳）。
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
  /** 属性加点弹窗（#833；持有实例，「再点一次属性按钮 = 关闭」靠它） */
  private attrDialog = new AttrAllocateDialog();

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
        // 内观（衣服与武器，未装备时容器为空）—— 最先挂：装备槽、属性、入口等兄弟后建，
        // 自然画在立绘之上，底部三格不被特效压住（#1089 的层级修复保留）。
        // 优先挂进 prefab 的 in_show_slot（位置由 prefab 承载）；旧路径仍按原点包装节点摆在 (-40, 53)。
        const mounted = this.mountBody(dialog, role);
        if (!mounted) this.buildLegacy(dialog, role);
        this.mountInShow(mounted ? this.bodyView?.inShowSlot ?? dialog : dialog, role, mounted);
        // 「自动穿戴」开关（#1278）：衣服槽正下方 —— 勾上后自动换上背包里更好的装备
        // （判定复用一键换装 findBetterEquipmentInBag；触发在 RoleUIManager.refreshBag 汇聚点）
        this.mountAutoWear(mounted ? this.bodyView?.node ?? dialog : dialog, role);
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
        attr: () => this.attrDialog.open(),
        social: () => new SocialDialog().open(),
        fashion: () => new FashionDialog().open(),
        rebirth: () => this.openRebirthConfirm(),
        attrText: roleInfoDialogLayout.attrButton.text,
        socialText: roleInfoDialogLayout.socialButton.text,
        fashionText: roleInfoDialogLayout.fashionButton.text,
        rebirthText: getText("rebirth_entry_button"),
      },
      {
        unequip: (type) => {
          void StorageManager.unequipToBag(type);
        },
        equipBetter: (type) => {
          void StorageManager.equipBetterFromBag(type);
        },
      },
    );
    return true;
  }

  /**
   * 转生确认框（#1781）
   *
   * 为什么走确认框而不是点一下就转：等级、经验、属性倍率三样一起变，且**不可撤销**
   * （服务端没有「反悔」接口），属于典型的「一次性动作、没有可以再点的对象」。
   *
   * 正文必须把两件事说清楚：
   * - 门槛判的是**当前等级**，转完掉回去重练（这是转生的代价）；
   * - 累计等级（当前 + 历次扣掉的）不变，所以原图进得去、原装备穿得上、原等级的怪照样给经验
   *   —— 不说这句，玩家会以为掉级等于自废武功。
   *
   * 门槛 / 倍率的唯一来源是服务端下发的 `role.nextRebirth`，客户端不读配置表：
   * 转生门槛在管理端随时能改，本地再存一份就是第二个真相。
   */
  private openRebirthConfirm(): void {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    const next = role.nextRebirth;
    if (!next) {
      GameUiHelper.createTip("rebirth_closed_tip");
      return;
    }
    if (role.level < next.levelNeed) {
      GameUiHelper.createTip("rebirth_level_tip", { gap: next.levelNeed - role.level, need: next.levelNeed });
      return;
    }
    // 只在客户端做**显示**用的预览：真正的扣减以接口回执为准（服务端还会夹到 1 级）
    const after = Math.max(1, role.level - next.levelNeed);
    const confirm = new ConfirmDialog({
      title: getText("rebirth_confirm_title"),
      message: getText("rebirth_confirm_message", {
        times: next.times,
        need: next.levelNeed,
        level: role.level,
        after,
        rate: next.attrRate,
        reborn: role.reborn,
        total: role.totalLevel,
      }),
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        void GrowthService.rebirth();
      },
      onCancel: () => {
        /* 取消 = 什么都没动，等级 / 经验 / 倍率保持原样 */
      },
    });
    // 确认框自身是全屏模态（盖住整个屏幕并独占输入）：挂在 UI 层顶层
    LayerManager.addDialogToUILayer(confirm);
  }

  /** 旧路径：代码手拼装备槽 / 属性列表 / 三个入口按钮（prefab 缺失时的降级，行为与改造前一致） */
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
    // 「属性」「社交」「时装」入口按钮（右侧竖排相邻三格，几何见 roleInfoDialogLayout）
    // 入口固定在这里，点击打开各自弹窗，角色信息弹窗保持打开。
    // 属性加点（#833）用**持有的实例**而不是每次 new：它自己维护「再点一次是关闭」的开关语义
    // 与四行的重建引用，每次新建会让连点叠出两层弹窗
    const entryButtons: { layout: { name: string; text: string; position: Vec2 }; open: () => void }[] = [
      { layout: roleInfoDialogLayout.attrButton, open: () => this.attrDialog.open() },
      { layout: roleInfoDialogLayout.socialButton, open: () => new SocialDialog().open() },
      { layout: roleInfoDialogLayout.fashionButton, open: () => new FashionDialog().open() },
    ];
    entryButtons.forEach(({ layout, open }) => {
      // 稿的入口是窄的 ghost 键（84×32），不是中号金属键 —— 一列三枚排下来要够紧凑
      const button = GameUiHelper.createToneButton(
        layout.name,
        layout.text,
        layout.position,
        roleInfoDialogLayout.entryButton.size,
        roleInfoDialogLayout.entryButton.fontSize,
        "ghost",
      );
      button.on(Node.EventType.TOUCH_END, open, this);
      dialog.addChild(button);
    });
  }

  /** 内观：prefab 路径挂进 in_show_slot（0,0），旧路径按改造前的位置 (-40, 53) 直接挂弹窗 */
  private mountInShow(parent: Node, role: ReturnType<typeof StorageManager.findOnlineRole>, prefabPath: boolean): void {
    this.inShowView = new RoleInShowView(role);
    if (prefabPath) this.inShowView.setPosition(0, 0, 0);
    else this.inShowView.setPosition(-40, 53, 0);
    parent.addChild(this.inShowView);
  }

  /** 「自动穿戴」勾选行（两条路径共用；prefab 里同名位置有预览行，运行时预览块已整体隐藏） */
  private mountAutoWear(parent: Node, role: ReturnType<typeof StorageManager.findOnlineRole>): void {
    const autoWearRow = new CheckRow(
      roleInfoDialogLayout.autoWearRow.name,
      getText("label_auto_wear"),
      AutoBagPrefs.getAutoWear(role.id),
      {
        width: roleInfoDialogLayout.autoWearRow.width,
        height: roleInfoDialogLayout.autoWearRow.height,
        fontSize: roleInfoDialogLayout.autoWearRow.fontSize,
        color: roleInfoDialogLayout.autoWearRow.hintColor,
      },
      (checked) => AutoBagPrefs.setAutoWear(role.id, checked),
    );
    autoWearRow.setPosition(roleInfoDialogLayout.autoWearRow.position.x, roleInfoDialogLayout.autoWearRow.position.y, 0);
    parent.addChild(autoWearRow);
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
   */
  updateAttributes() {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateAttributes(role);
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

  /** 关闭弹窗时连属性加点子弹窗一起收掉（销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    this.attrDialog.close();
  }

  /** 释放子组件引用 */
  protected reset() {
    this.equipmentGroups = [];
    this.attributeList = null;
    this.inShowView = null;
    this.bodyView = null;
  }
}
