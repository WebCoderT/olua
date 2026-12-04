import { _decorator, Component, instantiate, Label, Node, Prefab, Size } from "cc";
import GlassPanel from "../common/GlassPanel";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property } = _decorator;

/** 行节点名前缀（调试用：zone_select_dialog_row_<zoneId>；#1863 内联，原 zoneSelectLayout.name） */
const ROW_NAME_PREFIX = "zone_select_dialog_row_";

/**
 * 行运行时视觉（#1863 内联，原 configs/layout/dialogs/world.ts 的 zoneSelectLayout.row 运行时用值；
 * 行几何与摆位全在 prefab 模板里，这里只剩「克隆行」要现刷的配色与角标摆位）
 */
const ROW_PAINT = {
  /** 可进入行的底色 */
  fill: T.surface[1],
  /** 进不去的区（维护中 / 已关闭）压暗底色 */
  disabledFill: T.surface[1],
  /** 默认描边 */
  border: T.surface[3],
  /** 当前浏览区的高亮描边（与帮会列表「自己那一行」同一口径） */
  currentBorder: T.gold[4],
  /** 区名（左列） */
  nameColor: T.text[1],
  /** 进不去的区：区名变灰 */
  disabledNameColor: T.text[4],
  /** 角标：从 tagRightX 起往左一个个摆（最多两个：「上次在」「推荐」） */
  tagRightX: 226,
  tagGap: 6,
  tagSize: new Size(56, 20),
};

/**
 * 选服弹窗 prefab 的节点名契约（#1865 内联，原 configs/layout/dialogs/world.ts zoneSelectDialogPrefab）
 *
 * 这个弹窗没有外壳（自己建全屏遮罩 + `VectorPlate` 面板），所以 prefab 是整块弹窗：
 * 第一个子节点必须是遮罩，`editor_preview` 一律不放（再 mock 一层就是两层叠着）。
 * 行与角标是 **inactive 模板**：`zone` 数据来自 `GET /zones`，行数不定，运行时克隆。
 */
export const zoneSelectDialogPrefab = {
  name: "ZoneSelectDialog",
  nodes: {
    mask: "zone_select_mask",
    panel: "zone_select_panel",
    title: "zone_select_title",
    hint: "zone_select_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "zone_select_list",
    content: "zone_select_list_content",
    /** 行模板（inactive）：行底 GlassPanel + 区名 + 状态 + 角标模板 */
    row: "zone_select_row",
    rowName: "zone_select_row_name",
    rowMeta: "zone_select_row_meta",
    tag: "zone_select_tag",
    tagLabel: "zone_select_tag_label",
    close: "zone_select_close_button",
  },
};

/**
 * 克隆出来的一行（文案 / 行底配色 / 角标 / 点击都收口在这里）
 *
 * 调用方不认识 prefab 内部结构：行里有几个子节点、角标怎么往左摆，全在本组件里。
 * 这样 prefab 路径与代码手拼路径（legacy）可以共用同一段「遍历 zones 填行」的循环。
 */
export interface ZoneRowView {
  node: Node;
  /** 区名；`disabled` = 进不去的区（维护中 / 已关闭），名字变灰 */
  setName(text: string, disabled: boolean): void;
  /** 中间那列（状态文案） */
  setMeta(text: string): void;
  /** 行底：可进入 / 维护中 × 当前 / 非当前（GlassPanel 改色后重画） */
  paint(playable: boolean, current: boolean): void;
  /** 追加一枚角标（从右往左排，最多两枚：「上次在」「推荐」） */
  addTag(text: string): void;
  onTap(handler: () => void): void;
}

/**
 * 选服弹窗**本体**组件（#1586 批 2c：与 ConfirmDialogBody / MapTeleportBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/ZoneSelectDialog.prefab`，由 Login 场景的 `Login.zoneSelectDialogPrefab`
 * 静态注入（这个弹窗只在登录页打开）。弹窗**没有外壳**（自己建全屏遮罩 + `VectorPlate` 面板），
 * 所以 prefab 是整块弹窗，没有 `editor_preview`。
 *
 * ## prefab 里有什么
 * - 遮罩（第一个子节点，尺寸 = 设计分辨率）；
 * - 面板 + 眉题 / 标题 / 说明 / 取消按钮；
 * - 滚动视口（Mask + ScrollView）+ 顶对齐的内容容器（纵向 Layout，行距 10）；
 * - 两份 inactive 模板：`zone_select_row`（行底 GlassPanel + 区名 + 状态）与 `zone_select_tag`（角标）。
 *
 * 区数据来自 `GET /zones`（登录前没有令牌），行数不定 —— 模板由数据驱动克隆。
 */
@ccclass("ZoneSelectBody")
export default class ZoneSelectBody extends Component {
  /** 由 Login 场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ZoneSelectBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ZoneSelectBody.prefab;
  }

  /** 标题（文案来自 texts.ts，prefab 里是编辑器占位） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 说明行（同上） */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 滚动视口（Mask + ScrollView；拦穿透在 onLoad 里接） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 内容容器（顶对齐、纵向 Layout） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 行模板（inactive） */
  @property({ type: Node })
  public rowTemplate: Node | null = null;
  /** 角标模板（inactive） */
  @property({ type: Node })
  public tagTemplate: Node | null = null;
  /** 取消按钮 */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get closeButton(): ToneButton | null {
    return this.closeButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 滚动区的拖动与点选只在 touch 通道；鼠标通道补一次拦截，区内点击不穿透到登录页的输入框
    // （旧工厂 UiHelper.createScrollView 同款；prefab 里放不了这行代码，只能在这里接）
    if (this.list) blockClickThrough(this.list);
    // prefab 里的 Label 是系统字体：运行时补一次全局默认字体（#1407 同一口径）
    this.node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.title && this.hint && this.list && this.content && this.rowTemplate && this.tagTemplate && this.closeButton);
  }

  /** 写标题与说明（文案的唯一真相在 texts.ts，prefab 里只是编辑器占位） */
  public setTexts(title: string, hint: string): void {
    if (this.title) this.title.string = title;
    if (this.hint) this.hint.string = hint;
  }

  /** 克隆一行（`zoneId` 只进节点名，便于调试时对上是哪个区） */
  public createRow(zoneId: number): ZoneRowView | null {
    const node = this.cloneTemplate(this.rowTemplate);
    if (!node) return null;
    const nodes = zoneSelectDialogPrefab.nodes;
    const panel = node.getComponent(GlassPanel);
    const nameLabel = node.getChildByName(nodes.rowName)?.getComponent(Label) ?? null;
    const metaLabel = node.getChildByName(nodes.rowMeta)?.getComponent(Label) ?? null;
    if (!panel || !nameLabel || !metaLabel) {
      // 模板缺件：宁可少一行也不能半边残（prefab 与契约不同步时这条会先炸）
      node.destroy();
      return null;
    }
    node.name = `${ROW_NAME_PREFIX}${zoneId}`;
    const row = ROW_PAINT;
    /** 已加了几枚角标（决定下一枚的 x） */
    let tagCount = 0;
    return {
      node,
      setName: (text, disabled) => {
        nameLabel.string = text;
        nameLabel.color = disabled ? row.disabledNameColor : row.nameColor;
      },
      setMeta: (text) => {
        metaLabel.string = text;
      },
      paint: (playable, current) => {
        // 与旧工厂 createRoundedPanel 同源：GlassPanel 就是「先填边框色、再内缩 1px 填底」
        panel.fill = playable ? row.fill : row.disabledFill;
        panel.border = current ? row.currentBorder : row.border;
        panel.repaint();
      },
      addTag: (text) => {
        const tag = this.cloneTemplate(this.tagTemplate);
        if (!tag) return;
        const label = tag.getChildByName(nodes.tagLabel)?.getComponent(Label);
        if (label) label.string = text;
        // 从右往左摆：第一枚贴 tagRightX，之后各往左挪「宽 + 间距」
        const x = row.tagRightX - row.tagSize.width / 2 - tagCount * (row.tagSize.width + row.tagGap);
        tag.setPosition(x, 0, 0);
        node.addChild(tag);
        tagCount += 1;
      },
      onTap: (handler) => {
        // 整行是一个点击目标：鼠标通道要独占（否则一次点击会穿透到下面的账号输入框）
        blockClickThrough(node);
        // 行不是 createButton 建的：点击音按项目口径自己贴（旧代码同一行）
        SoundManager.bindClick(node);
        node.on(Node.EventType.TOUCH_END, handler);
      },
    };
  }

  /** 克隆模板并置显形（模板本身在 prefab 里是 inactive，克隆体不会自动激活） */
  private cloneTemplate(template: Node | null): Node | null {
    if (!template) return null;
    const node = instantiate(template);
    node.active = true;
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    return node;
  }
}
