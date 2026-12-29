import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import TabView from "../base/Tab";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 卡片收集窗本体 prefab 的运行时契约
 *
 * 根即整窗：`ui/features/card/CardCollectionDialog.prefab` 根上烘死底板 / 关闭键 /
 * Draggable / DialogFocusRaise，分类页签条走 `Tab.prefab` 实例，卡片槽容器 `content`
 * 是空 Layout —— 8 张卡由 `cardPrefab`（`CardCollectionCard.prefab`）在运行时实例化复用。
 *
 * 所有需要操作的对象全走本组件 `@property` 拖入，运行时不按名翻节点、不套壳、
 * 不代码拼 UI。缺任一引用直接 fail fast，精确报字段名。
 */
@ccclass("CardCollectionBody")
export default class CardCollectionBody extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { CardCollectionBody.prefab = prefab; }
  public static getPrefab(): Prefab | null { return CardCollectionBody.prefab; }

  /** 整窗右上角关闭键（`DialogCloseButton.prefab` 里的 `cc.Button`，编辑器拖入） */
  @property({ type: Button })
  public closeButton: Button | null = null;

  /** 8 张卡片的容器（`content` 空 Layout） */
  @property({ type: Node })
  public contentNode: Node | null = null;
  /** 单张卡片模板（`CardCollectionCard.prefab`，由 Dialog 实例化 10 份） */
  @property({ type: Prefab })
  public cardPrefab: Prefab | null = null;

  /** 分类页签条（`Tab.prefab` 实例根节点；组件在嵌套实例内部，持 Node 现取） */
  @property({ type: Node })
  public tabViewNode: Node | null = null;
  public get tabView(): TabView | null {
    return this.tabViewNode?.getComponent(TabView) ?? null;
  }

  @property({ type: Node })
  public summaryCollectedNode: Node | null = null;
  public get summaryCollected(): Label | null {
    return this.summaryCollectedNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public summaryTotalNode: Node | null = null;
  public get summaryTotal(): Label | null {
    return this.summaryTotalNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public prevButtonNode: Node | null = null;
  public get prevButton(): ToneButton | null {
    return this.prevButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public nextButtonNode: Node | null = null;
  public get nextButton(): ToneButton | null {
    return this.nextButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public pageCurrentNode: Node | null = null;
  public get pageCurrent(): Label | null {
    return this.pageCurrentNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public pageTotalNode: Node | null = null;
  public get pageTotal(): Label | null {
    return this.pageTotalNode?.getComponent(Label) ?? null;
  }

  /** 契约字段名单（fail-fast 文案用，按 @property 声明顺序） */
  public static readonly contractFields = [
    "closeButton",
    "contentNode",
    "cardPrefab",
    "tabViewNode",
    "summaryCollectedNode",
    "summaryTotalNode",
    "prevButtonNode",
    "nextButtonNode",
    "pageCurrentNode",
    "pageTotalNode",
  ] as const;

  /** 缺失的 @property 名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    const missing: string[] = CardCollectionBody.contractFields.filter((key) => !this[key]);
    if (this.tabViewNode && !this.tabView) missing.push("tabViewNode(TabView)");
    if (this.summaryCollectedNode && !this.summaryCollected) missing.push("summaryCollectedNode(Label)");
    if (this.summaryTotalNode && !this.summaryTotal) missing.push("summaryTotalNode(Label)");
    if (this.prevButtonNode && !this.prevButton) missing.push("prevButtonNode(ToneButton)");
    if (this.nextButtonNode && !this.nextButton) missing.push("nextButtonNode(ToneButton)");
    if (this.pageCurrentNode && !this.pageCurrent) missing.push("pageCurrentNode(Label)");
    if (this.pageTotalNode && !this.pageTotal) missing.push("pageTotalNode(Label)");
    return missing;
  }

  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }
}
