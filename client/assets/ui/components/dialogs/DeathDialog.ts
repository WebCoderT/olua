import { Node, Size, UITransform, Vec2, instantiate } from "cc";
import { T } from "../../../configs/tokens";
import UiHelper from "../../helpers/UiHelper";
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
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "death_dialog",
  /** 遮罩颜色（黑色半透明，盖住整个屏幕并挡住世界点击） */
  maskColor: T.surface.scrim,
  /** 主面板（稿 `.death`：560 宽，内容 44/40 内距；这里给固定外框） */
  panel: {
    name: "death_panel",
    position: Vec2.ZERO.clone().set(0, 0),
    size: Size.ZERO.clone().set(560, 260),
    fill: T.surface[0],
    fillTop: T.ember[1],
    fillTopRatio: 0.5,
    border: T.line[2],
    radius: T.radius.r3,
  },
  /** 标题「您已死亡」（稿 38px → 收敛到令牌 f40，不为单屏造新档） */
  title: { text: "您已死亡", position: Vec2.ZERO.clone().set(0, 64), size: Size.ZERO.clone().set(520, 48), fontSize: T.fontSize.f40, color: T.ember[4] },
  /** 标题下的一句说明（复活代价与去处） */
  subtitle: {
    text: "可原地复活（消耗一枚还魂丹），或回到城内安全复活",
    position: Vec2.ZERO.clone().set(0, 20),
    size: Size.ZERO.clone().set(500, 20),
    fontSize: T.fontSize.f12,
    color: T.text[3],
  },
  /** 两个复活按钮（稿 `.acts`：196×46、间距 16、居中 → 中心 ±106） */
  buttonSize: Size.ZERO.clone().set(196, 46),
  reviveInPlaceButton: { name: "revive_in_place_button", text: "原地复活", position: Vec2.ZERO.clone().set(-106, -62) },
  reviveSafeButton: { name: "revive_safe_button", text: "安全复活", position: Vec2.ZERO.clone().set(106, -62) }};


export default class DeathDialog extends Node {
  constructor(callbacks: DeathDialogCallbacks) {
    // 布局与配色见本文件内联 layout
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
    root.name = `${layout.name}_body`;
    this.addChild(root);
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
