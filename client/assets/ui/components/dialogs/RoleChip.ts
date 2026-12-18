import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 选角左栏的一枚属性 chip（`ui/prefabs/dialogs/RoleChip.prefab` 的组件）
 *
 * 底板两态（普通 / 空态）、三枚职业色点、文字的几何 / 配色 / 字号全烘在 prefab 里。
 * `apply()` 只写动态文本并按数据切底板 / 色点 active —— 不 new 节点、不画 Graphics、
 * 不写 `.color` / `fontSize` / 几何（#1810 用户硬规则）。
 */
@ccclass("RoleChip")
export default class RoleChip extends Component {
  /** 动态文本（职业名 / 性别 / 等级 / 空态提示） */
  @property({ type: Node })
  public textNode: Node | null = null;
  /** 普通底板 */
  @property({ type: Node })
  public normalBgNode: Node | null = null;
  /** 空态底板（虚化描边，与普通底板互斥） */
  @property({ type: Node })
  public emptyBgNode: Node | null = null;
  /** 职业色点：三档烘死，运行时只切 active */
  @property({ type: Node })
  public warriorDotNode: Node | null = null;
  @property({ type: Node })
  public mageDotNode: Node | null = null;
  @property({ type: Node })
  public taoistDotNode: Node | null = null;

  public get label(): Label | null {
    return this.textNode?.getComponent(Label) ?? null;
  }

  /** `@property` 引用是否齐全（缺一件由调用方 fail-fast） */
  public isComplete(): boolean {
    return this.textNode != null && this.normalBgNode != null && this.emptyBgNode != null
      && this.warriorDotNode != null && this.mageDotNode != null && this.taoistDotNode != null;
  }

  /**
   * 填一枚 chip：文本是唯一动态内容；`dotKey` 取职业色点 key（warrior / mage / taoist），
   * 空串表示不带色点；`empty` 表示空态底板。全是 prefab 静态件的显隐切换。
   */
  public apply(text: string, dotKey: string = "", empty: boolean = false): void {
    if (this.label) this.label.string = text;
    if (this.normalBgNode) this.normalBgNode.active = !empty;
    if (this.emptyBgNode) this.emptyBgNode.active = empty;
    if (this.warriorDotNode) this.warriorDotNode.active = dotKey === "warrior";
    if (this.mageDotNode) this.mageDotNode.active = dotKey === "mage";
    if (this.taoistDotNode) this.taoistDotNode.active = dotKey === "taoist";
  }
}
