import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import { InputField } from "../common/InputField";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 自动回收弹窗**本体** prefab 的节点契约（#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 结构在 `ui/prefabs/dialogs/AutoRecycleDialog.prefab`（本组件承载引用）；
 * 部位 × 等级段的勾选清单是数据驱动的，底部「自动回收」开关是运行时 CheckRow，都不在契约里。
 */
export const autoRecycleDialogPrefab = {
  name: "AutoRecycleDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 勾选清单示意（运行时 Body.onLoad 整块隐藏） */
    hint: "auto_recycle_dialog_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "auto_recycle_list",
    content: "auto_recycle_list_content",
    recycleButton: "auto_recycle_now_button",
  },
};

/**
 * 自动回收弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/prefabs/dialogs/AutoRecycleDialog.prefab`，由 Game 场景的
 * `Game.autoRecycleDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 顶部说明行（`auto_recycle_dialog_hint`）；
 * - 部位 × 等级段勾选清单的视口与内容容器（`auto_recycle_list` / `auto_recycle_list_content`）；
 * - 底部「一键回收」按钮（`auto_recycle_now_button`，两步确认会改文案）。
 *
 * 清单内容是**数据驱动**的（部位来自装备槽配置、等级段来自 `recycleLevelBands`），
 * 由 `AutoRecycleDialog` 运行时用 `appendCheckGrid` 生成；底部「自动回收」开关是运行时
 * `CheckRow`（自带勾选态），也不进 prefab。`editor_preview` 画了一节标题 + 三列勾选行示意。
 */
@ccclass("AutoRecycleBody")
export default class AutoRecycleBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AutoRecycleBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AutoRecycleBody.prefab;
  }

  /** 顶部说明行 */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 清单滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 清单内容容器（顶对齐 + 纵向 Layout；节标题与勾选网格挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 底部「一键回收」（金键；两步确认时文案变「确认回收」） */
  @property({ type: Node })
  public recycleButtonNode: Node | null = null;
  /** `recycleButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get recycleButton(): ToneButton | null {
    return this.recycleButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** 等级区间快捷行（#2021）：起始 / 结束输入框槽位 + 「勾选区间」按钮节点（均 `InputField` / `ToneButton` 实例，槽位现取组件） */
  @property({ type: Node })
  public rangeStartInputNode: Node | null = null;
  @property({ type: Node })
  public rangeEndInputNode: Node | null = null;
  @property({ type: Node })
  public rangeButtonNode: Node | null = null;

  public get rangeStartInput(): InputField | null {
    return this.rangeStartInputNode?.getComponent(InputField) ?? null;
  }
  public get rangeEndInput(): InputField | null {
    return this.rangeEndInputNode?.getComponent(InputField) ?? null;
  }
  public get rangeButton(): ToneButton | null {
    return this.rangeButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // #2023：Web 端 EditBox 编辑期引擎会藏自绘 Label 改用 DOM 覆盖层显示文字；本项目
    // UILayer 每帧跟主角搬 + 相机跟随，DOM 覆盖层落位不可靠 → 打字看不见、失焦才出现。
    // 两个等级输入框接同一套补救（点亮 Label + DOM 文字透明只留光标 + 中文组词预览），
    // 与登录页账号框 / 举报弹窗同款。密码框不走这套，这里两个框都是非密码。
    for (const input of [this.rangeStartInput, this.rangeEndInput]) {
      const editBox = input?.editBox;
      if (editBox) UiHelper.keepLabelVisibleWhileEditing(editBox.node, editBox);
    }
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(
      this.hint &&
      this.scroll &&
      this.content &&
      this.recycleButton &&
      this.rangeStartInput &&
      this.rangeEndInput &&
      this.rangeButton
    );
  }
}
