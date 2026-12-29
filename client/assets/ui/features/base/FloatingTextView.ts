import { _decorator, Canvas, Component, director, isValid, Label, Node, Prefab, UIOpacity } from "cc";
import LayerManager from "../../core/LayerManager";
import { inheritLayer, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 飘字 prefab 的数据接口（#2287）
 *
 * `ui/features/base/FloatingText.prefab` 烘死十种飘字的几何 / 字号 / 配色 / 描边（普通与错误提示、
 * 伤害 / 格挡 / MISS、战力升降、技能、经验、生命回复）；本组件只按数据切一个槽 active、写动态文案、
 * 摆位 / 计时 / 播上浮淡出。缺 prefab 或缺槽一律 fail-fast，不留代码手拼兜底。
 *
 * 十种样式的字号与配色全部在 prefab 里定版，运行时零样式赋值。
 */
export type FloatingTextKind =
  | "tip_message" | "tip_error"
  | "damage" | "damage_blocked" | "damage_miss"
  | "combat_up" | "combat_down"
  | "skill" | "exp" | "heal";

type SlotName =
  | "tipMessageNode" | "tipErrorNode"
  | "damageNode" | "damageBlockedNode" | "damageMissNode"
  | "combatUpNode" | "combatDownNode"
  | "skillNode" | "expNode" | "healNode";

const SLOT_OF: Record<FloatingTextKind, SlotName> = {
  tip_message: "tipMessageNode",
  tip_error: "tipErrorNode",
  damage: "damageNode",
  damage_blocked: "damageBlockedNode",
  damage_miss: "damageMissNode",
  combat_up: "combatUpNode",
  combat_down: "combatDownNode",
  skill: "skillNode",
  exp: "expNode",
  heal: "healNode",
};

@ccclass("FloatingTextView")
export default class FloatingTextView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    FloatingTextView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return FloatingTextView.prefab;
  }

  /** 实例化一份飘字并写数据；返回 View（节点即 `view.node`） */
  public static spawn(kind: FloatingTextKind, text: string): FloatingTextView {
    const prefab = FloatingTextView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[tip-fx] FloatingText.prefab 未注入：请确认场景 floatingTextPrefab 已绑定（#2287 fail-fast）");
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(FloatingTextView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[tip-fx] FloatingText.prefab 缺 FloatingTextView / 飘字槽（九种样式节点）");
    }
    view.apply(kind, text);
    return view;
  }

  /**
   * 跨场景挂载（#2287 从 tip-fx.mountFloatingTip 迁入，逻辑不变）：
   * 游戏场景挂 UI 图层，登录 / 选角 / 加载这类没有图层容器的场景挂场景里的 Canvas。
   * 判据用「容器是否在场景里」而不是「当前是哪个场景」，以后新增场景不必再改这里。
   */
  public static mount(node: Node): void {
    const uiLayer = LayerManager.UILayer;
    if (uiLayer && isValid(uiLayer) && uiLayer.scene) {
      LayerManager.addToUILayer(node);
      return;
    }
    const scene = director.getScene();
    if (!scene || !isValid(scene)) return;
    const host = scene.children.find((child) => !!child.getComponent(Canvas)) ?? scene;
    inheritLayer(node, host);
    host.addChild(node);
  }

  @property({ type: Node }) public tipMessageNode: Node | null = null;
  @property({ type: Node }) public tipErrorNode: Node | null = null;
  @property({ type: Node }) public damageNode: Node | null = null;
  @property({ type: Node }) public damageBlockedNode: Node | null = null;
  @property({ type: Node }) public damageMissNode: Node | null = null;
  @property({ type: Node }) public combatUpNode: Node | null = null;
  @property({ type: Node }) public combatDownNode: Node | null = null;
  @property({ type: Node }) public skillNode: Node | null = null;
  @property({ type: Node }) public expNode: Node | null = null;
  @property({ type: Node }) public healNode: Node | null = null;
  /**
   * 技能提示的伪描边层（8 个偏移 Label，颜色 / 字号 / 偏移全烘在 prefab）：
   * Win32 原生引擎的 strokeText() 是空实现，_enableOutline 在 Windows 包里不画，
   * 所以 skill 槽用多层偏移文字垫底还原描边；这里只同步写同一份动态文本。
   */
  @property({ type: [Label] }) public skillOutlineLabels: Label[] = [];

  private current: Label | null = null;
  private currentKind: FloatingTextKind | null = null;

  public isComplete(): boolean {
    const slots: SlotName[] = [
      "tipMessageNode", "tipErrorNode", "damageNode", "damageBlockedNode", "damageMissNode",
      "combatUpNode", "combatDownNode", "skillNode", "expNode", "healNode",
    ];
    return slots.every((slot) => {
      const node = this[slot];
      return !!node && !!node.getComponent(Label);
    }) && this.skillOutlineLabels.length === 8 && this.skillOutlineLabels.every((label) => !!label);
  }

  /** 按数据选一个槽显示、写文案；几何 / 字号 / 配色 / 描边全在 prefab，不在这里赋值 */
  public apply(kind: FloatingTextKind, text: string): void {
    const slots: SlotName[] = [
      "tipMessageNode", "tipErrorNode", "damageNode", "damageBlockedNode", "damageMissNode",
      "combatUpNode", "combatDownNode", "skillNode", "expNode", "healNode",
    ];
    for (const slot of slots) {
      const node = this[slot]!;
      node.active = slot === SLOT_OF[kind];
    }
    const label = this[SLOT_OF[kind]]!.getComponent(Label)!;
    label.string = text;
    if (kind === "skill") {
      for (const outline of this.skillOutlineLabels) outline.string = text;
    }
    this.current = label;
    this.currentKind = kind;
  }

  /** 合并飘字：只写动态文案，排版策略烘在 prefab */
  public setText(text: string): void {
    if (!this.current) throw new Error("[tip-fx] FloatingTextView 未 apply，不能 setText");
    this.current.string = text;
    if (this.currentKind === "skill") {
      for (const outline of this.skillOutlineLabels) outline.string = text;
    }
  }

  /** 上浮淡出用的透明度组件（烘在 prefab 根节点，运行时只改 opacity 数值） */
  public getOpacity(): UIOpacity {
    const opacity = this.getComponent(UIOpacity);
    if (!opacity) throw new Error("[tip-fx] FloatingText.prefab 根上缺 UIOpacity");
    return opacity;
  }
}
