import { _decorator, Component, instantiate, isValid, Label, Node, Prefab, Size, Sprite, UITransform } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property } = _decorator;

/**
 * 悬停详情弹窗样式（原 configs/layout/dialogs/economy.ts 的 hoverTipLayout，#1867 内联）
 *
 * 宽度固定、高度由内容自适应；坐标为屏幕中心系。prefab 是视觉真相源，
 * 这里只是代码侧（模板克隆 + 高度估算 + 摆位）还要用到的同一份读数。
 */
export const HOVER_TIP = {
  name: "hover_tip",
  /** 初始尺寸（高度只是占位，Layout 会按内容自适应） */
  size: new Size(240, 40),
  /** 内容区内边距与行间距 */
  padding: 10,
  rowSpacing: 6,
  /** 弹窗与锚点图标的间距（上下两侧通用） */
  anchorGap: 6,
  /** 弹窗距屏幕边缘的最小边距（夹在屏内用） */
  screenMargin: 8,
  /** 标题（名称行，可带图标） */
  title: { fontSize: T.fontSize.f14, iconSize: new Size(28, 28) },
  /** 信息行（「名称：值」单行） */
  row: { fontSize: T.fontSize.f12, size: new Size(220, 16) },
  /** 描述（自动换行，高度按内容自适应） */
  description: { fontSize: T.fontSize.f12, lineHeight: 16, size: new Size(220, 0) },
};

/**
 * 悬停详情 prefab 的运行时契约（#1582 批 2b；原住 configs/layout/dialogs/economy.ts，#1867 迁入）
 *
 * 结构在 `ui/prefabs/dialogs/HoverTipDialog.prefab`（`HoverTipBody` 的 @property 承载引用）。
 * 这个弹窗**没有外壳**（自己挂 `VectorPlate` + 纵向 `Layout`，高度随内容自适应），
 * 所以它没有 `editor_preview` —— 面板本身就是真面板，再 mock 一层就叠两层了。
 */
export const hoverTipDialogPrefab = {
  name: "HoverTipDialog",
  nodes: {
    /** 标题行（可选图标 + 加粗标题） */
    header: "hover_tip_header",
    icon: "hover_tip_icon",
    title: "hover_tip_title",
    /** 模板区（整块 inactive）：信息行与描述各一份，运行时按数据克隆 */
    templates: "hover_tip_templates",
    row: "hover_tip_row",
    description: "hover_tip_description",
  },
};

/**
 * 悬停详情数据（状态与技能共用，由 HoverTipManager 组装）
 */
export interface HoverTipData {
  /** 标题（状态/技能名称） */
  title: string;
  /** 标题旁的图标（状态/技能图标，可选） */
  icon?: string;
  /** 信息行（每行一条「名称：值」静态文案） */
  rows: string[];
  /** 动态行初始文案（剩余时间/冷却剩余，每帧由 HoverTipManager 刷新；不传则没有动态行） */
  dynamicRow?: string;
  /** 描述（自动换行，可缺省） */
  description?: string;
}

/** 挂载结果：根节点 + 动态行标签（每帧刷新用）+ 内容高度估算（摆位依据） */
export interface HoverTipMount {
  node: Node;
  dynamicLabel: Label | null;
  contentHeight: number;
}

/**
 * 悬停详情**本体**组件（#1582 批 2b）
 *
 * 本体是 `ui/prefabs/dialogs/HoverTipDialog.prefab`，由 Game 场景的
 * `Game.hoverTipDialogPrefab` 静态注入（DialogFrame / WorldMapBody 同款）。
 *
 * 这个弹窗与批 2a / 2b 的其它弹窗都不同：它**没有外壳** —— 面板是自己画的
 * （根上挂 `VectorPlate` + 纵向 `Layout`，高度随内容自适应），所以 prefab 里没有
 * `editor_preview`（再 mock 一层就与真面板叠两层了）。
 *
 * 内容全是数据驱动的（信息行 0~N 条、描述可选），所以 prefab 只放三样静态件 +
 * 两份**inactive 模板**（信息行 / 描述），运行时按 `HoverTipData` 克隆：
 * - `hover_tip_header`：标题行（可选图标 + 加粗标题）
 * - `hover_tip_templates`：模板区（整块 inactive，放最后 —— 让克隆出来的行在 Layout 里
 *   排在标题之后、且不参与排版）
 *
 * 摆位（`placeByAnchor`）与每帧刷新（`updateDynamicText`）仍归 `HoverTipDialog`：
 * 本组件只负责「按数据把内容填进 prefab」。
 */
@ccclass("HoverTipBody")
export default class HoverTipBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    HoverTipBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return HoverTipBody.prefab;
  }

  /** 缺件警告只打一次（悬停是高频路径，每帧刷一条会把控制台冲掉） */
  private static warnedMissing = false;

  /**
   * 实例化 prefab 并按数据填好内容
   *
   * @returns 引用齐全且模板可用时返回挂载结果；否则 `null`（调用方退回代码手拼路径）
   */
  public static mount(data: HoverTipData): HoverTipMount | null {
    const prefab = HoverTipBody.prefab;
    if (!prefab) {
      HoverTipBody.warnMissing();
      return null;
    }
    const node = instantiate(prefab);
    const body = node.getComponent(HoverTipBody);
    if (!body || !body.isComplete()) {
      HoverTipBody.warnMissing();
      node.destroy();
      return null;
    }
    const built = body.build(data);
    return { node, dynamicLabel: built.dynamicLabel, contentHeight: built.contentHeight };
  }

  /** 缺件只报一次（悬停重建频繁，重复警告没有新信息；两条原因合成一句，都是配置问题） */
  private static warnMissing(): void {
    if (HoverTipBody.warnedMissing) return;
    HoverTipBody.warnedMissing = true;
    console.warn("HoverTipBody: hoverTipDialogPrefab 未注入或 @property 引用不全，退回代码手拼（#1582）");
  }

  /** 标题行容器（可选图标 + 标题） */
  @property({ type: Node })
  public header: Node | null = null;
  /** 标题旁图标节点（数据没给图标时整块隐藏） */
  @property({ type: Node })
  public iconNode: Node | null = null;
  /** 图标槽的 Sprite（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }
  /** 标题（加粗） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 信息行模板（inactive，运行时克隆） */
  @property({ type: Node })
  public rowTemplateNode: Node | null = null;
  /** `rowTemplate` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get rowTemplate(): Label | null {
    return this.rowTemplateNode?.getComponent(Label) ?? null;
  }
  /** 描述模板（inactive，换行 + 高度自适应，运行时克隆） */
  @property({ type: Node })
  public descriptionTemplateNode: Node | null = null;
  /** `descriptionTemplate` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get descriptionTemplate(): Label | null {
    return this.descriptionTemplateNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.header && this.title && this.rowTemplate && this.descriptionTemplate);
  }

  /**
   * 按数据填内容（只加不删：本组件实例只服务一次悬停，重复悬停由管理器重建）
   *
   * @returns 动态行标签与内容高度估算（Layout 自适应要到下一帧，摆位先用估算值）
   */
  public build(data: HoverTipData): { dynamicLabel: Label | null; contentHeight: number } {
    // 标题行：图标可选（没图标时标题独占整行，宽度要还回去）
    const iconWidth = data.icon ? HOVER_TIP.title.iconSize.width + 8 : 0;
    const icon = this.icon;
    if (icon) {
      icon.node.active = !!data.icon;
      if (data.icon) {
        UiHelper.loadSprite(data.icon, (frame) => {
          if (isValid(icon)) icon.spriteFrame = frame;
        });
      }
    }
    if (this.title) {
      this.title.string = data.title;
      const transform = this.title.node.getComponent(UITransform) ?? this.title.node.addComponent(UITransform);
      transform.setContentSize(HOVER_TIP.row.size.width - iconWidth, HOVER_TIP.title.iconSize.height);
    }

    // 信息行（含动态行）与描述：全部从模板克隆，顺序即 Layout 的排版顺序
    const rows = data.rows.slice();
    if (data.dynamicRow !== undefined) rows.push(data.dynamicRow);
    let dynamicLabel: Label | null = null;
    for (const text of rows) {
      const label = this.cloneLabel(this.rowTemplate, text);
      if (!label) break;
      // 动态行按「文案相同」认定（与改造前一致：同一份数据里不会出现两条一样的行）
      if (text === data.dynamicRow) dynamicLabel = label;
    }
    if (data.description) this.cloneLabel(this.descriptionTemplate, data.description);

    // 内容高度估算（口径与改造前逐行一致，见 `estimateDescriptionHeight`）
    let contentHeight = HOVER_TIP.padding * 2 + HOVER_TIP.title.iconSize.height;
    rows.forEach(() => {
      contentHeight += HOVER_TIP.row.size.height + HOVER_TIP.rowSpacing;
    });
    if (data.description) contentHeight += this.estimateDescriptionHeight(data.description) + HOVER_TIP.rowSpacing;
    return { dynamicLabel, contentHeight };
  }

  /** 克隆一份模板文本并接到根下（模板 inactive，克隆体要显形；字体在克隆体上补一次） */
  private cloneLabel(template: Label | null, text: string): Label | null {
    if (!template) return null;
    const node = instantiate(template.node);
    const label = node.getComponent(Label);
    if (!label) {
      node.destroy();
      return null;
    }
    label.string = text;
    node.active = true;
    UiHelper.applyDefaultFont(label);
    this.node.addChild(node);
    return label;
  }

  /** 描述高度估算（Layout 自适应前的摆放依据）：按 12px 字宽 ÷ 行宽估算行数，最多 4 行 */
  private estimateDescriptionHeight(text: string) {
    const { fontSize, lineHeight, size } = HOVER_TIP.description;
    const charsPerLine = Math.max(1, Math.floor(size.width / fontSize));
    const lines = Math.min(4, Math.max(1, Math.ceil(text.length / charsPerLine)));
    return lines * lineHeight;
  }
}
