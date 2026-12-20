import { mountPrefab, placeNode } from "../../helpers/parts/dialog-primitives";
import { isValid, Node } from "cc";
import FashionDialog from "./FashionDialog";
import TitleWardrobeDialog from "./TitleWardrobeDialog";
import SoulWardrobeDialog from "./SoulWardrobeDialog";
import RankUpgradeDialog from "./RankUpgradeDialog";
import RebirthDialog from "./RebirthDialog";
import NobleDialog from "./NobleDialog";
import CardCollectionDialog from "./CardCollectionDialog";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import StorageManager from "../../core/StorageManager";

import { EQUIPMENT_TYPE } from "../../../types/good";
import RoleInShowView from "../panel/RoleInShowView";
import { refreshInAlign } from "../../utils/net/ConfigLoader";
import { roleInfoDialogLayout } from "../../../configs/character";
import BaseDialog from "./dialog-kit";
import RoleInfoBody from "./RoleInfoBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";

/**
 * 角色信息弹窗
 * 内容层 = `ui/prefabs/dialogs/RoleInfoDialog.prefab`（#1512 后续）：13 个装备槽、
 * 10 行基础属性（含道攻 / 道防）是 prefab 实体节点，代码只填数据；
 * 社交 / 时装 / 转生 / 自动穿戴不在新稿里 —— 前三者走 NPC 入口（configs/npcClicks），
 * 自动穿戴功能整体退役。
 * 2026-12-16：属性加点 / 洗点功能已删除（服务端接口与客户端 UI 一并移除）；
 * prefab 里的加点段节点是历史遗留，不再被代码引用。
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
  /** 角色弹窗内的成长线入口弹窗（原底栏六颗 + 时装，统一收进 entries 容器，#2230） */
  private entryDialogs: Record<string, { open: () => void }> = {
    fashion: new FashionDialog(),
    title: new TitleWardrobeDialog(),
    warsoul: new SoulWardrobeDialog(),
    rank: new RankUpgradeDialog(),
    rebirth: new RebirthDialog(),
    noble: new NobleDialog(),
  };
  /** 卡片总览需要角色 id（构造时注入，缓存复用弹窗随用随建） */
  private cardDialog: CardCollectionDialog | null = null;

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
    // 复用 prefab 里的 cloth_in_show / weapon_in_show 静态节点（编辑器可见）；
    // 引用不全是编辑器配置错误，fail-fast（#1856 口径）。
    const clothNode = this.bodyView?.clothInShowNode;
    const weaponNode = this.bodyView?.weaponInShowNode;
    if (!clothNode || !weaponNode) {
      throw new Error("[role-info] RoleInfoDialog.prefab 缺 cloth_in_show / weapon_in_show 引用（#1856 fail-fast）");
    }
    this.inShowView = new RoleInShowView(role, clothNode, weaponNode);
    placeNode(this.inShowView, 0, 0, 0);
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
    const root = mountPrefab(prefab);
    const view = root.getComponent(RoleInfoBody);
    if (!view || !view.isComplete()) {
      root.destroy();
      throw new Error("[role-info] RoleInfoDialog.prefab incomplete: check RoleInfoBody @property / generator refKeys (#1856 fail fast)");
    }
    dialog.addChild(root);
    this.bodyView = view;
    // 成长线入口按钮（#2179 → #2230）：prefab 里 entries/<key> 节点，按名字取件接线（不动 prefab 组件序列化）
    this.cardDialog = new CardCollectionDialog(role.id);
    this.bindEntries(view);
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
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
    );
  }

  /**
   * 成长线入口按钮接线（#2179 → #2230）：prefab 里 `entries/<key>`（含 cc.Button + 图标），
   * 按节点名取件 —— 不改 prefab 的组件引用。七个同级按钮由 entries 的 Layout 自动排列，
   * 点击 = 开对应弹窗；接线口径与底栏成长入口一致（blockClickThrough + 点击音 + TOUCH_END）。
   */
  private bindEntries(view: RoleInfoBody): void {
    const entries = view.node.getChildByName("entries");
    if (!entries) return;
    // 弹窗对象是 { open }，这里要的是「点击回调」本身 —— 不能直接把对象塞进 .on()，
    // 否则 Cocos 派发时对对象调 callback.call 就报 "callback.call is not a function"。
    const openers: Record<string, () => void> = { card: () => this.cardDialog?.open() };
    for (const key of Object.keys(this.entryDialogs)) {
      const dialog = this.entryDialogs[key];
      openers[key] = () => dialog.open();
    }
    for (const key of Object.keys(openers)) {
      const open = openers[key];
      const entry = entries.getChildByName(key);
      if (!entry) {
        console.warn(`[role-info] 缺成长入口实例: entries/${key}`);
        continue;
      }
      blockClickThrough(entry);
      SoundManager.bindClick(entry);
      entry.on(Node.EventType.TOUCH_END, open, this);
    }
  }

  /**
   * 背包任何变动（拾取/丢弃/回收/整理/换装）都会经 RoleUIManager.refreshBag 走到这里
   */
  refreshHints() {
    if (!this.dialog || !this.dialog.active) return;
    this.bodyView?.refreshHints((type) => !!StorageManager.findBetterEquipmentInBag(type));
  }

  /** 装备变更后刷新：对应槽位的装备显示、属性数值与对应部位的内观 */
  updateDialog(equipmentType: EQUIPMENT_TYPE) {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateEquipment(equipmentType, role);
    this.bodyView?.updateAttributes(role);
    if (equipmentType === EQUIPMENT_TYPE.CLOTH) this.inShowView?.updateCloth(role);
    if (equipmentType === EQUIPMENT_TYPE.WEAPON) this.inShowView?.updateWeapon(role);
    this.refreshHints();
  }

  /** roleUpdate 权威快照到达时刷新面板数值（不碰装备槽与内观） */
  updateAttributes() {
    if (!this.dialog || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.bodyView?.updateAttributes(role);
  }

  /** 场景切换、弹窗节点已失效时清引用，下次打开按全量重建走 */
  protected reset() {
    this.inShowView = null;
    this.bodyView = null;
  }
}
