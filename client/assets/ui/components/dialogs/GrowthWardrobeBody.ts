import { _decorator, Node, Prefab } from "cc";
import { GrowthBodyBase } from "./GrowthBodyBase";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;

/** 两个总览窗的 kind（= `GrowthWardrobeConfig.kind`，也是静态 prefab 表的键） */
export type GrowthWardrobeKind = "title" | "soul";

/**
 * 成长总览弹窗**本体**组件（#1607 批 3d → #1689 合并 → #1857 批 1 收进公共基类）
 *
 * 两个总览窗（称号 / 元神）是**同一个引擎** `GrowthWardrobeDialog` 的两份配置，静态件
 * 几何与结构完全一致 —— 所以是**一份 prefab、一个 Body 类**（#1689 前是两份同构 prefab，
 * 只有节点前缀 `title_*` / `soul_*` 与提示行文案不同，那正是重复）。
 *
 * 本体是 `ui/prefabs/dialogs/WardrobeOverviewDialog.prefab`，`Game.start` 注入一次。
 * 外壳仍由 `DialogFrame.prefab` 提供；公共槽位 / 提示行 / 滚动区拦截 / 默认字体
 * 继承 `GrowthBodyBase`，这里只留总览窗专有的页签条与双按钮。
 *
 * 左侧档位卡片、中栏动画、中栏三行文字、右栏属性行仍由 `GrowthWardrobeDialog` 运行时重建
 * （数据来自升级链 / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
@ccclass("GrowthWardrobeBody")
export default class GrowthWardrobeBody extends GrowthBodyBase {
  /** 由 Game 场景在 start 时注入（两窗共用一份；每个 Body 各自一份，不共用基类静态字段） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GrowthWardrobeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GrowthWardrobeBody.prefab;
  }

  /**
   * 页签条（`TabBar.prefab` 实例，#1681）
   *
   * 两颗页签从「各一个实体 `TabItem`」收成一条库 prefab：文案 / 选中态由
   * `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }
  /** 佩戴（外显）按钮 */
  @property({ type: Node })
  public wearButtonNode: Node | null = null;
  /** `wearButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get wearButton(): ToneButton | null {
    return this.wearButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 属性生效按钮 */
  @property({ type: Node })
  public effectiveButtonNode: Node | null = null;
  /** `effectiveButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get effectiveButton(): ToneButton | null {
    return this.effectiveButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** @property 引用是否齐全（公共槽位 + 总览窗专有件） */
  public isComplete(): boolean {
    return this.baseComplete() && !!(this.center && this.tabBar && this.wearButton && this.effectiveButton);
  }
}
