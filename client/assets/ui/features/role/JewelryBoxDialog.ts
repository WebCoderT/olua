import { isValid, Node } from "cc";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import StorageManager from "../../core/StorageManager";
import JewelryBoxBody from "./JewelryBoxBody";

/**
 * 首饰盒弹窗控制器（本体组件 `JewelryBoxBody` 挂在 `JewelryBoxDialog.prefab` 根节点上）
 *
 * 由 Game 场景的 `jewelryBoxDialogPrefab` 静态注入给 `JewelryBoxBody`；
 * 打开/关闭由角色信息弹窗的 `jewelry_box` 入口按钮驱动（重复点击即切换），
 * 关闭按钮与 ESC 关顶窗事件同样关闭本窗。
 *
 * 根即整窗：`DialogCloseButton` / `Draggable` / `DialogFocusRaise` 与十个 `holy_*` 槽位
 * 全烘在 prefab 里，本体组件逐项 `@property` 引用；本控制器只负责挂本体、
 * 走公共 `openStaticRoot` / `bindRootCloseButton` 接管输入与关闭、播背景与刷数据。
 */
export default class JewelryBoxDialog extends BaseDialog {
  /** 点首饰盒按钮：开着就关，关着就开 */
  public toggle(): void {
    if (this.dialog && isValid(this.dialog) && this.dialog.active) this.close();
    else this.open();
  }

  /** 打开弹窗（整窗 prefab 本体，不再套 DialogFrame / DialogHost 壳） */
  public open(): void {
    this.openStaticRoot(() => this.build(), () => this.refresh());
  }

  /** 挂本体 prefab 并接管整窗关闭键（缺 prefab / @property 引用不全直接 fail-fast） */
  private build(): Node {
    const prefab = JewelryBoxBody.getPrefab();
    if (!prefab) {
      throw new Error("[jewelry-box] JewelryBoxDialog.prefab 未注入（Game.scene jewelryBoxDialogPrefab 未绑定）");
    }
    const root = mountPrefab(prefab);
    const view = root.getComponent(JewelryBoxBody);
    if (!view || !view.isComplete() || !view.closeButton) {
      const missing = view ? view.missingRefs() : ["JewelryBoxBody 组件缺失"];
      root.destroy();
      throw new Error(`[jewelry-box] JewelryBoxDialog.prefab 引用不全，请逐项拖入 JewelryBoxBody 的 @property：${missing.join(" / ")}`);
    }
    bindRootCloseButton(view.closeButton, root);
    return root;
  }

  /** 进入 UI 层后再播背景帧动画并铺十个槽位（同步帧动画早播会取不到 spriteFrame） */
  protected onOpen(): void {
    const view = this.dialog?.getComponent(JewelryBoxBody);
    if (!view) return;
    view.playBackground();
    this.refresh();
  }

  /** 角色装备变更时由 RoleInfoDialog 调用：弹窗开着就重刷十个槽位 */
  public refresh(): void {
    if (!this.dialog || !isValid(this.dialog) || !this.dialog.active) return;
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    this.dialog.getComponent(JewelryBoxBody)?.refresh(role);
  }
}
