import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabView from "../common/Tab";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 卡片收集窗本体 prefab 的运行时契约
 *
 * 版式、卡片槽、翻页条烘在 `CardCollectionDialog.prefab`；分类页签条走 `lib/Tab` 组件。
 * 运行时只写动态数据：分类筛选、当前页、卡片名称 / 星级 / 收集状态、图片帧、汇总数字。
 * 缺任一引用直接 fail fast，不退回代码拼 UI（用户硬规则 #2142）。
 */
@ccclass("CardCollectionBody")
export default class CardCollectionBody extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { CardCollectionBody.prefab = prefab; }
  public static getPrefab(): Prefab | null { return CardCollectionBody.prefab; }

  /** 分类页签条（lib/Tab.prefab 实例根节点；组件在嵌套实例内部，持 Node 现取） */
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

  /** 固定 10 枚卡片槽（2 行 × 5 张），子件名由 prefab 烘死 */
  @property({ type: [Node] })
  public slots: Node[] = [];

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

  public isComplete(): boolean {
    return !!(
      this.tabView && this.summaryCollected && this.summaryTotal &&
      this.slots.length === 10 && this.slots.every((slot) => !!slot && slot.isValid) &&
      this.prevButton && this.nextButton && this.pageCurrent && this.pageTotal
    );
  }
}
