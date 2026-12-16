import { _decorator, Node } from "cc";
import { GrowthBodyBase } from "./GrowthBodyBase";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;


/**
 * 成长总览弹窗**本体公共基类**（#2178 拆分后只承载两窗共用槽位）
 *
 * 两个总览窗仍共用同一份引擎 `GrowthWardrobeDialog`，但中栏几何不同（名牌 300×110 /
 * 立绘 300×224、信息行位置不同），所以拆成 `TitleWardrobeDialog.prefab` 与
 * `SoulWardrobeDialog.prefab` 两份，分别由 `TitleWardrobeBody` / `SoulWardrobeBody` 注入。
 * 这里只放两窗都有的页签条、双按钮、动画槽、卡片样例；样式全部烘在各自 prefab。
 *
 * 左侧档位卡片按卡片样例克隆一次，中栏动画在固定槽上换帧，信息 / 属性行只写文本。
 */
/**
 * 总览窗（称号 / 元神）prefab 的节点契约（公共前缀模板，保留给生成 / 审计工具）
 *
 * #2178 起两窗各自一份 prefab，节点前缀分别是 `title_wardrobe_*` / `soul_wardrobe_*`；
 * 这份模板保留公共语义名，工具按对应 Body 的 `xxxWardrobeDialogPrefab` 解析实际节点。
 */
export const wardrobeOverviewDialogPrefab = {
  name: "WardrobeOverviewDialog",
  nodes: {
    /** 中栏容器（深底 + 1px 边，垫在动画与文字之下） */
    center: "wardrobe_center",
    /** 左列表之上的页签条（#1681：`TabsAnchor` 实例，内含两颗页签） */
    tabBar: "wardrobe_list_tabs",
    /** 左侧列表视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "wardrobe_list",
    content: "wardrobe_list_content",
    /** 中栏动画槽位 / 名称·描述·来源槽位 */
    stageSlot: "wardrobe_animation_slot",
    infoSlot: "wardrobe_info_slot",
    /** 右栏属性对比槽位 */
    attributeSlot: "wardrobe_attribute_slot",
    /** 右栏动作区分隔线 + 佩戴 / 生效双按钮 */
    actionDivider: "wardrobe_action_divider",
    wearButton: "wardrobe_wear_button",
    effectiveButton: "wardrobe_effective_button",
  },
};

@ccclass("GrowthWardrobeBody")
export default class GrowthWardrobeBody extends GrowthBodyBase {
  /**
   * 页签条（`TabsAnchor` 实例，#1681）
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
  /** 佩戴按钮的「已佩戴」态（prefab 静态按钮，默认 active=false） */
  @property({ type: Node })
  public wearButtonWornNode: Node | null = null;
  /** 佩戴按钮的「隐藏名牌 / 灵体」态（prefab 静态按钮，默认 active=false） */
  @property({ type: Node })
  public wearButtonHideNode: Node | null = null;
  /** 生效按钮的「生效中」态（prefab 静态按钮，默认 active=false） */
  @property({ type: Node })
  public effectiveButtonOnNode: Node | null = null;

  /**
   * 中栏展示槽里的动画节点（#2178 两窗拆分后上收公共）：prefab 烘位置 / 尺寸 / Sprite，
   * 运行时只在这枚节点上换帧或清尾帧，不新建、不写几何。
   */
  @property({ type: Node })
  public animationNode: Node | null = null;
  /** 左侧卡片样例（运行时按它克隆一次；样式全来自 prefab） */
  @property({ type: Node })
  public cardSampleNode: Node | null = null;

  /** @property 引用是否齐全（公共槽位 + 总览窗专有件） */
  public isComplete(): boolean {
    return this.baseComplete() && !!(
      this.center &&
      this.tabBar &&
      this.wearButton &&
      this.effectiveButton &&
      this.animationNode &&
      this.cardSampleNode
    );
  }
}
