import { Color, instantiate, Label, Node, Prefab, UITransform } from "cc";
import { bottomBarLayout, T } from "../../../configs/hudLayout";
import AutoBattle from "../../core/AutoBattle";
import SoundManager from "../../core/SoundManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import AutoFightButtonView from "./AutoFightButtonView";

/**
 * 自动挂机开关按钮（自身即按钮，战斗列顶行的细长横条，见 hudLayout.bottomBar.autoFight）
 *
 * 版式只有一份在 `ui/prefabs/hud/AutoFightButton.prefab`（#1632 批 1）：底板 / 开启态外圈 /
 * 图标槽 / 文字都是 prefab 里的实体节点，代码只切状态（开 = 金、关 = 灰）。
 * prefab 由 `Game.start` 静态注入；缺注入或缺件时退回旧的「样式工厂现拼」路径，不许半残打开。
 *
 * 点击切换 AutoBattle 的挂机状态；外观随状态切换由 AutoBattle 回调同步
 * （挂机在别处被关闭时也能刷新）。
 */
export default class AutoFightButton extends Node {
  /** 由 Game 场景在 start 时注入（同 GrowthEntryButton / MapEntryButton 口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AutoFightButton.prefab = prefab;
  }

  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: AutoFightButtonView | null = null;
  /** 旧路径的外观零件（prefab 未注入 / 缺件时兜底） */
  private parts: { plate: Node; ring: Node; label: Label; setIconColor: (color: Color) => void } | null = null;

  constructor() {
    super("auto_fight_button");
    this.mount();
    this.on(Node.EventType.TOUCH_END, this.onToggle, this);
    // 点击音（#685）：挂机开关也是按钮
    SoundManager.bindClick(this);
    // 场景销毁时注销状态回调，避免残留对已销毁按钮的引用
    this.once(Node.EventType.NODE_DESTROYED, () => AutoBattle.setHangStateListener(null));
    this.refresh(AutoBattle.isHangEnabled());
    AutoBattle.setHangStateListener((enabled) => this.refresh(enabled));
  }

  /** 挂 prefab（优先）或退回旧样式工厂；点击拦截两条路都要登记 */
  private mount() {
    const prefab = AutoFightButton.prefab;
    if (prefab) {
      const instance = instantiate(prefab) as Node;
      const view = instance.getComponent(AutoFightButtonView);
      if (view && view.isComplete()) {
        const prefabSize = instance.getComponent(UITransform)?.contentSize ?? bottomBarLayout.autoFight.size;
        const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
        transform.setContentSize(prefabSize);
        this.addChild(instance);
        this.view = view;
        blockClickThrough(this);
        return;
      }
      console.warn("[auto-fight] prefab 缺 AutoFightButtonView 或零件未绑，退回代码绘制");
      instance.destroy();
    }
    // 旧路径：样式（尺寸/位置/底板/「挂机」文字）由 GameUiHelper 零件施加（含 blockClickThrough）
    this.parts = GameUiHelper.applyAutoFightButtonStyle(this);
  }

  /** 点击：切换挂机开关（状态与外观由 AutoBattle 回调统一刷新） */
  private onToggle() {
    AutoBattle.setHangEnabled(!AutoBattle.isHangEnabled());
  }

  /** 按挂机状态切换外观：底板边框与图标/文字颜色开 = 金、关 = 灰；开启态再亮出外圈金晕（#1085） */
  private refresh(enabled: boolean) {
    if (this.view) {
      this.view.setEnabled(enabled);
      return;
    }
    const parts = this.parts;
    if (!parts) return;
    const skin = bottomBarLayout.autoFight;
    GameUiHelper.restyleGlassPlate(parts.plate, skin.size, T.radius.r2, enabled ? skin.onBorder : T.line[2]);
    parts.ring.active = enabled;
    parts.label.color = enabled ? skin.onColor : T.text[2];
    parts.setIconColor(enabled ? skin.onColor : T.text[2]);
  }
}
