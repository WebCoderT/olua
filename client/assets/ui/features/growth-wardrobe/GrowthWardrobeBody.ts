import { _decorator, Button, Node, Sprite } from "cc";
import { GrowthBodyBase } from "./GrowthBodyBase";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 成长总览弹窗**本体公共基类**（#2178 拆分后只承载两窗共用槽位）
 *
 * 两个总览窗共用同一份引擎 `GrowthWardrobeDialog`，但中栏几何不同（名牌 300×110 /
 * 立绘 300×224、信息行位置不同），所以拆成 `TitleWardrobeDialog.prefab` 与
 * `SoulWardrobeDialog.prefab` 两份，分别由 `TitleWardrobeBody` / `SoulWardrobeBody` 注入。
 *
 * 精简后：页签条 / 卡片样例 / 三态按钮已由 prefab 删除，左侧不再运行时建卡；
 * 属性八行的 name 烘在 prefab，只把八枚 value 节点绑进来由 TS 写数值；
 * 双按钮由 prefab 提供 ToneButton 实例，TS 只改文字 / 置灰，不再切三态节点。
 */
/**
 * 总览窗（称号 / 战魂）prefab 的节点契约（公共前缀模板，保留给生成 / 审计工具）
 */
export const wardrobeOverviewDialogPrefab = {
  name: "WardrobeOverviewDialog",
  nodes: {
    center: "wardrobe_center",
    tabBar: "wardrobe_list_tabs",
    list: "wardrobe_list",
    content: "wardrobe_list_content",
    stageSlot: "wardrobe_animation_slot",
    infoSlot: "wardrobe_info_slot",
    attributeSlot: "wardrobe_attribute_slot",
    actionDivider: "wardrobe_action_divider",
    wearButton: "wardrobe_wear_button",
    effectiveButton: "wardrobe_effective_button",
  },
};

@ccclass("GrowthWardrobeBody")
export default class GrowthWardrobeBody extends GrowthBodyBase {
  /** 佩戴（外显）按钮（prefab 烘的 ToneButton 实例，节点由编辑器绑到 @property） */
  @property({ type: Node })
  public wearButtonNode: Node | null = null;
  /** 佩戴按钮组件（嵌套实例里的组件引用不到，取节点再取组件） */
  public get wearButton(): ToneButton | null {
    return this.wearButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 属性生效按钮（同上） */
  @property({ type: Node })
  public effectiveButtonNode: Node | null = null;
  public get effectiveButton(): ToneButton | null {
    return this.effectiveButtonNode?.getComponent(ToneButton) ?? null;
  }

  /**
   * 属性八行的 value 节点（顺序与 `config.attributeLabels` 一致）。
   * 行名 / 名称子节点烘在 prefab，TS 不再写 name，只按 index 写这几枚 value。
   * 编辑器把每行的 `value` TextLabel 节点依次拖进来即可（列表已清空，暂时放置）。
   */
  @property({ type: [Node] })
  public attributeValueNodes: Node[] = [];

  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，整窗形态由编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键的 cc.Button（DialogCloseButton 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 中栏动画的 Sprite 空槽（与战魂 / 称号升级弹窗同名同型；prefab 烘位置/尺寸，运行时只换帧播动画） */
  @property({ type: Node })
  public animationNode: Node | null = null;

  /** 动画节点上的 Sprite（换帧用；节点样式归 prefab） */
  public get animationSprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }

  /** @property 引用是否齐全：只查引擎真正读取的槽位；列表 / 页签 / 卡片 / 三态按钮 / 动画槽不参与校验 */
  public isComplete(): boolean {
    return !!(
      this.infoNameNode &&
      this.infoDescNode &&
      this.infoCurrentNode &&
      this.attributeTitleNode &&
      this.wearButton &&
      this.effectiveButton
    );
  }
}
