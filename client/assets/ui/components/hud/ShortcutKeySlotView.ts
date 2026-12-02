import { _decorator, Component, Label, Node, Sprite } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 技能快捷键格的固定外观（#1632 批 2）
 *
 * 结构只有一份在 `ui/prefabs/hud/ShortcutKeySlot.prefab`：
 * 根（本组件）+ 底板 `SlotPlate`（GlassPanel）+ 图标 `SlotIcon`（Sprite，空帧）
 * + 空槽占位 `ShortcutEmpty` + 按键名 `ShortcutKeyLabel` + 冷却倒计时 `ShortcutCooldown`（常态隐藏）。
 *
 * 五格（1~5）共用这一份：图标与按键名在调用处给，冷却显隐 / 置灰仍由门面每帧刷。
 * 图标是运行时从技能表加载的 SpriteFrame，prefab 里只给空 Sprite（`updateNodeIcon` 填帧）。
 */
@ccclass("ShortcutKeySlotView")
@executeInEditMode
export default class ShortcutKeySlotView extends Component {
  /** 技能图标节点（#1795：SpriteSlot 实例，组件从节点上取） */
  @property({ type: Node })
  public iconNode: Node | null = null;
  /** 技能图标 Sprite（冷却置灰改它，不动底板） */
  public get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }
  /** 空槽占位字（未绑技能时显示，绑上后隐藏） */
  @property({ type: Node })
  public emptyLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get emptyLabel(): Label | null {
    return this.emptyLabelNode?.getComponent(Label) ?? null;
  }
  /** 按键名（1~5） */
  @property({ type: Node })
  public keyLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get keyLabel(): Label | null {
    return this.keyLabelNode?.getComponent(Label) ?? null;
  }
  /** 冷却倒计时（最多两位小数） */
  @property({ type: Node })
  public cooldownLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get cooldownLabel(): Label | null {
    return this.cooldownLabelNode?.getComponent(Label) ?? null;
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.icon && this.emptyLabel && this.keyLabel && this.cooldownLabel);
  }

  /** 按键名（配置里的快捷键显示名） */
  public setKeyLabel(text: string): void {
    if (this.keyLabel) this.keyLabel.string = text;
  }
}
