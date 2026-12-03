import {instantiate, Node, UITransform} from "cc";
import UiHelper from "../../helpers/UiHelper";
import {deathDialogLayout} from "../../../configs/hudLayout";
import DeathDialogBody from "./DeathDialogBody";

/** 复活方式回调（由组合根注入，见 ui/Game.reviveRole） */
interface DeathDialogCallbacks {
  /** 原地复活：在死亡的位置复活 */
  onReviveInPlace: () => void;
  /** 安全复活：回到当前地图的复活点 */
  onReviveSafe: () => void;
}

/**
 * 死亡遮罩弹窗（自身即全屏节点，挂 UI 层）
 * 角色死亡后盖住整个屏幕：黑色半透明遮罩 + 居中的「您已死亡」与两个复活按钮（原地复活 / 安全复活）
 * 遮罩节点参与 UI 命中判定（见 utils/input/UiHit），挡住世界点击——死亡期间点不到怪物与掉落物，
 * 按钮自己走 TOUCH_END 节点事件，不受影响
 * 弹窗由组合根在进入死亡流程时创建、复活完成后销毁，不做通用弹窗复用
 *
 * ## prefab 化（#1578）
 * 界面本体是 `ui/prefabs/dialogs/DeathDialog.prefab`（遮罩 / 三层面板 + 描边 / 眉题 / 标题 /
 * 说明 / 两枚复活键），由 `Game.deathDialogPrefab` 注入。本类只剩「全屏节点 + 两个回调」。
 * 未注入或 @property 引用不全时直接抛错（fail fast，#1857 批 2）。
 */
export default class DeathDialog extends Node {
  constructor(callbacks: DeathDialogCallbacks) {
    // 布局与配色见 configs/hudLayout.deathDialogLayout
    const layout = deathDialogLayout;
    super(layout.name);
    const screenSize = UiHelper.getScreenSize();
    this.addComponent(UITransform).setContentSize(screenSize.width, screenSize.height);
    if (!this.mountPrefab(callbacks)) throw new Error("[death] DeathDialog.prefab not injected: Game.scene deathDialogPrefab unbound (#1857 fail fast)");
  }

  /**
   * prefab 路径：实例化本体、写文案、绑两枚复活键
   *
   * @returns true = 走成了；false = 未注入 / 引用不全（调用方退回旧工厂）
   */
  private mountPrefab(callbacks: DeathDialogCallbacks): boolean {
    const prefab = DeathDialogBody.getPrefab();
    if (!prefab) {
      console.warn("[death-dialog] DeathDialog.prefab 未注入：请确认 Game 场景的 deathDialogPrefab 字段已绑定，本次按旧工厂绘制");
      return false;
    }
    const root = instantiate(prefab);
    const view = root.getComponent(DeathDialogBody);
    if (!view || !view.isComplete()) {
      console.warn("[death-dialog] DeathDialog.prefab 引用不全：请检查 DeathDialogBody 的 @property，本次按旧工厂绘制");
      root.destroy();
      return false;
    }
    root.name = `${deathDialogLayout.name}_body`;
    this.addChild(root);
    const layout = deathDialogLayout;
    view.setTexts({
      title: layout.title.text,
      subtitle: layout.subtitle.text,
      reviveInPlace: layout.reviveInPlaceButton.text,
      reviveSafe: layout.reviveSafeButton.text,
    });
    view.reviveInPlaceButton!.onTap(() => callbacks.onReviveInPlace(), this);
    view.reviveSafeButton!.onTap(() => callbacks.onReviveSafe(), this);
    return true;
  }
}
