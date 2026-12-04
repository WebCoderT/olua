import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";
import ScrollArea from "../common/ScrollArea";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 技能列表弹窗**本体**组件（#1593 批 3a：与 SettingsDialogBody 同一套做法）
 *
 * 本体是 `ui/prefabs/dialogs/SkillListDialog.prefab`，由 Game 场景的
 * `Game.skillListDialogPrefab` 静态注入（DialogFrame / SettingsDialogBody 同款，不走 resources.load）。
 * 外壳仍由 `BaseDialog.openFrame` → `DialogFrame.prefab` 提供（页脚 #1673 已整体退役） ——
 * 这里只承载外壳**里面**的两件静态件：
 * - 技能点行（`skill_points`：左「技能点」标签 + 右数值）；
 * - 技能滚动列表的视口与内容容器（`skill_list_scroll` / `skill_list_content`）。
 *
 * 技能行本身是**数据驱动**的：数量与内容来自 `oeccupationSkills` + `role.skills`，
 * 由 `SkillListDialog.createRow()` 实例化 `rowPrefab` 再填数据（升级入口 / 快捷键标注
 * 都随数据变，不烘进 prefab）—— 但**行的结构**是真 prefab（#1651）。
 *
 * `rowPrefab` 是**本体 prefab 里的字段引用**（#1655，`TabStrip.tabItemPrefab` 同款）：
 * 打开 `SkillListDialog.prefab` 选中根节点，右侧属性面板能看到它、点它跳到 `SkillRow.prefab`。
 * 不再由 Game 场景静态注入 —— 一条引用只有一个地方。
 *
 * `editor_preview` 里摆了三行真实的 `SkillRow`（与 `SkillRow.prefab` 同一份构造），
 * 编辑器里看到的就是运行时那三行；运行时整块隐藏，真行由 `SkillListDialog` 往内容容器里铺。
 *
 * 本组件只做两件事：**写技能点数字**与**报完整性**；行的重建归 `SkillListDialog`。
 */
/**
 * 技能列表弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/SkillListDialog.prefab`（`SkillListBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 * 技能行是数据驱动的（`role.skills`），不在契约里。
 */
export const skillListDialogPrefab = {
  name: "SkillListDialog",
  nodes: {
    /** 技能点行（左标签 + 右数值）与行底分隔线 */
    points: "skill_points",
    pointsCaption: "skill_points_caption",
    pointsValue: "skill_points_value",
    pointsRule: "skill_points_rule",
    /**
     * 技能滚动区（`lib/ScrollArea.prefab` 的实例，#1795）
     *
     * 视口与内容容器只在那一份 prefab 里定义；本体不再登记 `content` 节点名 ——
     * 内容容器在实例内部，`SkillListBody.listContent` 从 `ScrollArea.content` 现取。
     */
    list: "skill_list_scroll",
  },
};

@ccclass("SkillListBody")
export default class SkillListBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame / SettingsDialogBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SkillListBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SkillListBody.prefab;
  }

  /** 技能点数值（右对齐；升级成功后只改这一处） */
  @property({ type: Node })
  public pointsValueNode: Node | null = null;
  /** `pointsValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get pointsValue(): Label | null {
    return this.pointsValueNode?.getComponent(Label) ?? null;
  }
  /**
   * 技能列表滚动区（`ui/prefabs/lib/ScrollArea.prefab` 的实例；#1795）
   *
   * **必须持 Node 引用**（#1921）：ScrollArea 组件在 lib prefab 内部，宿主文件里没有
   * 可指的组件条目 —— 组件型 `@property` 序列化成 `{"__id__": <node>}` 后引擎反序列化
   * 原样赋值、不做 Node→组件转换，字段拿到的是 Node，`scroll.content` 恒 undefined，
   * `isComplete()` 恒 false（#1857 fail fast 当场炸）。组件经 `scrollArea` getter 现取。
   */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 滚动区的 `ScrollArea` 组件（在 `ScrollArea.prefab` 内部，只能运行时现取） */
  public get scrollArea(): ScrollArea | null {
    return this.scroll?.getComponent(ScrollArea) ?? null;
  }
  /** 技能列表内容容器（滚动区 prefab 内部的 `ScrollAreaContent`：顶对齐 + 纵向 Layout） */
  public get listContent(): Node | null {
    return this.scrollArea?.content ?? null;
  }
  /**
   * 技能行的 prefab（#1655）：本文件对应的弹窗 prefab 里绑 `ui/prefabs/dialogs/SkillRow.prefab`
   *
   * 之前是 `Game.skillRowPrefab` 在场景里注入 —— 想确认「这个弹窗用哪份行 prefab」得去翻
   * `Game.scene`。搬到这里以后，打开弹窗 prefab 选中根节点就能在属性面板看到并跳转过去。
   * **本字段为空时技能列表建不出行**（行结构只在 prefab 里，手拼路径没有第二份）：
   * `SkillListDialog.rebuild()` 会打警告并留空列表 —— 编辑器里漏绑会当场看见。
   */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  protected onLoad() {
    // 预览块只在编辑器里看；运行时外壳由 DialogFrame 提供，留着会叠一层假底板 / 假标题
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.pointsValue && this.scrollArea?.content);
  }

  /** 写技能点数字（只写 string，样式归 prefab） */
  public setPoints(value: number | string): void {
    if (this.pointsValue) this.pointsValue.string = `${value}`;
  }
}
