import { _decorator, Component, EditBox, instantiate, Label, Node, Prefab } from "cc";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { reportCategories, reportTexts } from "../../../configs/social";

const { ccclass, property } = _decorator;

/**
 * 举报弹窗**本体** prefab 的节点契约（#1586 批 2c；#1885 自 configs/layout/dialogs/social.ts 迁入）
 *
 * 形态同确认框：整块弹窗（全屏遮罩 + `VectorPlate` 面板），不要 `editor_preview`。
 * 四个类别按钮是 `TabItem` 载体（选中金底 / 未选中暗底两态由组件画，运行时 `setActive`）；
 * 补充说明的 `EditBox` **不在 prefab 里**（引擎自建 Label + DOM 覆盖层的既有坑），
 * prefab 只给 `reasonSlot` 槽位，运行时 `UiHelper.createInputBox` 建进去。
 *
 * `categories` 的顺序必须与组件里 `CATEGORIES`（服务端 `REPORT_CATEGORIES` 同集）一致。
 */
export const reportDialogPrefab = {
  name: "ReportDialog",
  nodes: {
    mask: "report_dialog_mask",
    panel: "report_panel",
    title: "report_title",
    hint: "report_hint",
    // #1681：四颗类别按钮收成一条 `TabsAnchor` 静态页签条（文案 / 选中态走 `TabStrip`；
    // 类别值与 `reportCategories` 一一对应，错位就是「界面上写外挂、提交的却是骚扰」）
    tabBar: "report_dialog_categories",
    reasonSlot: "report_reason_slot",
    submit: "report_submit_button",
    cancel: "report_cancel_button",
  },
};

/** 补充说明输入框（#1863 内联，原 reportDialogLayout.reason：单行，200 字上限在服务端 DTO 里） */

/** 举报弹窗要回调给门面的两件事（门面负责发请求与销毁自己） */
export interface ReportHooks {
  /** 点「提交举报」：类别值（服务端枚举）与补充说明（已 trim） */
  onSubmit(category: string, reason: string): void;
  /** 点「取消」 */
  onCancel(): void;
}

/** prefab 挂载结果（`node` 是整块弹窗的根） */
export interface ReportMount {
  node: Node;
  body: ReportDialogBody;
}

/**
 * 举报弹窗**本体**组件（#1586 批 2c）
 *
 * 本体是 `ui/prefabs/dialogs/ReportDialog.prefab`，由 Game 场景的 `Game.reportDialogPrefab`
 * 静态注入。弹窗**没有外壳**（自己建全屏遮罩 + 面板），所以 prefab 是整块弹窗，没有 `editor_preview`。
 *
 * ## 与选服 / 选线不同的两处
 * - **类别按钮用 `TabItem`**：旧代码手画 Graphics 的两态（选中金底深字 / 未选中暗底 + 1px 边框）
 *   正是这个组件的画法，现在序列化在 prefab 里，运行时只 `setActive`；
 * - **输入框不在 prefab 里**：`cc.EditBox` 由引擎自建 `TEXT_LABEL` / `PLACEHOLDER_LABEL`，Web 端还有
 *   DOM 覆盖层的既有坑（`UiHelper.keepLabelVisibleWhileEditing`）。prefab 只给 `report_reason_slot`，
 *   这里用同一个工厂 `UiHelper.createInputBox` 建进去 —— 观感与旧路径零差异。
 *
 * 状态（选中类别 / 输入框引用）都在本组件里；门面 `ReportDialog` 只负责「建 / 挂 / 发请求 / 销毁」。
 */
@ccclass("ReportDialogBody")
export default class ReportDialogBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ReportDialogBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ReportDialogBody.prefab;
  }

  /**
   * 实例化 prefab 并装配好（标题 / 输入框 / 类别点击 / 两个按钮）
   *
   * @returns 引用齐全时返回挂载结果；否则 `null`（调用方退回代码手拼路径）
   */
  public static mount(targetName: string, hooks: ReportHooks): ReportMount | null {
    const prefab = ReportDialogBody.prefab;
    if (!prefab) {
      console.warn("ReportDialogBody: reportDialogPrefab 未注入（Game.reportDialogPrefab），退回代码手拼（#1586）");
      return null;
    }
    const node = instantiate(prefab);
    const body = node.getComponent(ReportDialogBody);
    if (!body || !body.isComplete()) {
      console.warn("ReportDialogBody: prefab @property 引用不全，退回代码手拼（#1586）");
      node.destroy();
      return null;
    }
    body.build(targetName, hooks);
    return { node, body };
  }

  /** 标题（「举报「{name}」」，prefab 里是编辑器占位） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 提示行（「举报只提交给管理端人工处理」） */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 四个类别按钮（顺序 = `reportCategories`） */
  /**
   * 类别页签条（`TabsAnchor` 实例，#1681）
   *
   * 四颗类别从「一个 `TabItem` 数组」收成一条库 prefab：文案 / 选中态由
   * `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }
  /** 补充说明的槽位（EditBox 运行时建进去） */
  @property({ type: Node })
  public reasonSlot: Node | null = null;
  /** 提交 / 取消 */
  @property({ type: Node })
  public submitButtonNode: Node | null = null;
  /** `submitButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get submitButton(): ToneButton | null {
    return this.submitButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public cancelButtonNode: Node | null = null;
  /** `cancelButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get cancelButton(): ToneButton | null {
    return this.cancelButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** 当前选中的类别下标（默认第一项，玩家不用先点再交） */
  private selected = 0;
  /** 补充说明输入框（`build` 建好） */
  private reasonBox: EditBox | null = null;
  /** 回调（`build` 写入） */
  private hooks: ReportHooks | null = null;

  protected onLoad() {
    // 弹窗下面是可点的游戏世界（附近列表 / 地图寻路），鼠标通道命中即中断
    blockClickThrough(this.node);
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return !!(this.title && this.hint && this.tabBar && this.reasonSlot && this.submitButton && this.cancelButton);
  }

  /** 装配：文案 / 输入框 / 点击（只跑一次，`mount` 里调） */
  public build(targetName: string, hooks: ReportHooks): void {
    this.hooks = hooks;
    if (this.title) this.title.string = reportTexts.title.split("{name}").join(targetName);
    if (this.hint) this.hint.string = reportTexts.hint;
    if (this.reasonSlot) {
      // #2295：输入框改为 prefab 静态件，运行时只取 EditBox 并写动态占位文案。
      const reason = this.reasonSlot.getChildByName("report_reason");
      if (!reason) throw new Error("[report-dialog] prefab missing report_reason (fail fast)");
      UiHelper.keepLabelVisibleWhileEditing(reason, reason.getComponent(EditBox)!);
      this.reasonBox = reason.getComponent(EditBox);
      if (this.reasonBox) this.reasonBox.placeholderLabel.string = reportTexts.reasonPlaceholder;
    }
    // 类别页签（#1681）：一条 静态页签条，文案 / 选中 / 回调一次交全
    // 页签名与顺序烘在 ReportDialog.prefab 的 TabStrip.keys；reportCategories 只作业务映射
    this.tabBar?.bindStatic({
      active: reportCategories[this.selected],
      namePrefix: "report_dialog",
      onSelect: (key: string) => this.selectCategory(reportCategories.indexOf(key)),
    });
    if (this.submitButton) {
      this.submitButton.setText(reportTexts.submit);
      this.submitButton.onTap(() => this.submit(), this);
    }
    if (this.cancelButton) {
      this.cancelButton.setText(reportTexts.cancel);
      this.cancelButton.onTap(() => this.hooks?.onCancel(), this);
    }
  }

  /** 切类别（选中态由 TabItem 自己画） */
  private selectCategory(index: number): void {
    if (this.selected === index) return;
    this.selected = index;
    this.tabBar?.paint(reportCategories[index]);
  }

  /** 提交：类别必选（默认已选第一项），说明可空 —— 校验与失败处理都在门面（请求层） */
  private submit(): void {
    const reason = (this.reasonBox?.string ?? "").trim();
    this.hooks?.onSubmit(reportCategories[this.selected], reason);
  }
}
