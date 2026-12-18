import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/** 提示态（战斗 = 金，寻路 = 灰）；两态外观烘在 prefab，运行时只传业务态 */
export type AutoBattleTipMode = "attack" | "path";

/**
 * 「自动战斗中 / 自动寻路中」提示胶囊的固定外观（#1632 批 1，#2301 两态全烘）
 *
 * 结构只有一份在 `ui/prefabs/hud/AutoBattleTip.prefab`：战斗（金）与寻路（灰）两套
 * 底板 / 光晕 / 状态点 / 文字都在 prefab，组件只写动态文本并按 mode 切两态 active。
 */
@ccclass("AutoBattleTipView")
export default class AutoBattleTipView extends Component {
  /** 战斗态底板节点 */
  @property({ type: Node })
  public plateNode: Node | null = null;
  /** 战斗态光晕节点 */
  @property({ type: Node })
  public dotGlowNode: Node | null = null;
  /** 战斗态状态点节点 */
  @property({ type: Node })
  public dotNode: Node | null = null;
  /** 战斗态文字节点 */
  @property({ type: Node })
  public labelNode: Node | null = null;

  /** 寻路态底板节点 */
  @property({ type: Node })
  public platePathNode: Node | null = null;
  /** 寻路态光晕节点 */
  @property({ type: Node })
  public dotGlowPathNode: Node | null = null;
  /** 寻路态状态点节点 */
  @property({ type: Node })
  public dotPathNode: Node | null = null;
  /** 寻路态文字节点 */
  @property({ type: Node })
  public labelPathNode: Node | null = null;

  private get labels(): Label[] {
    return [this.labelNode, this.labelPathNode]
      .map((node) => node?.getComponent(Label) ?? null)
      .filter((label): label is Label => !!label);
  }

  /** 两态四件齐全才做事 */
  public isComplete(): boolean {
    return Boolean(
      this.plateNode && this.dotGlowNode && this.dotNode && this.labelNode &&
      this.platePathNode && this.dotGlowPathNode && this.dotPathNode && this.labelPathNode,
    );
  }

  /** 状态文字（调用处从 configs/texts 取，代码里不写中文） */
  public setText(text: string): void {
    this.labels.forEach((label) => { label.string = text; });
  }

  /** 只切 prefab 两态 active；颜色与版式全由 prefab 决定 */
  public setMode(mode: AutoBattleTipMode): void {
    if (!this.isComplete()) return;
    const attack = mode !== "path";
    this.plateNode!.active = attack;
    this.dotGlowNode!.active = attack;
    this.dotNode!.active = attack;
    this.labelNode!.active = attack;
    this.platePathNode!.active = !attack;
    this.dotGlowPathNode!.active = !attack;
    this.dotPathNode!.active = !attack;
    this.labelPathNode!.active = !attack;
  }
}
