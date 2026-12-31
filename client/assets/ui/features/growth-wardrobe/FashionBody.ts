import { _decorator, Animation, Button, Component, Label, Node, Prefab, Sprite, SpriteAtlas, isValid, resources } from "cc";

import AnimationHelper from "../../helpers/AnimationHelper";
import { placeAt, scaleTo } from "../../carriers/PrefabCarrierOps";
import { blockClickThrough } from "../../utils/input/UiHit";
import { loadSpriteFrame } from "../base/SpriteResourceOps";

const { ccclass, property } = _decorator;

/**
 * 时装弹窗**本体**组件（#1599 批 3b 引入；#2222 卡片网格 prefab 化）
 *
 * 本体是 `ui/features/growth-wardrobe/FashionDialog.prefab`，由 Game 场景的 `Game.fashionDialogPrefab`
 * 静态注入。整窗形态（根即整窗 + 内嵌 `DialogCloseButton`），这里承载静态件：
 * - 右上角关闭键（`closeButtonNode`，编辑器拖入 `DialogCloseButton` 实例）；
 * - 顶部「当前穿戴」行（`fashion_current`）；
 * - 左侧当前穿戴预览节点（`cloth_show`，装服务端下发的时装内观图与对齐几何）；
 * - 卡片滚动区的视口与内容容器（`fashion_list` / `fashion_list_content`）。
 *
 * 内容容器自身带 Grid Layout（4 列字典序从左到右、换行往下），运行时只把
 * `FashionCard.prefab` 的实例 addChild 进去，网格位置交引擎，TS 不写坐标。
 * 卡片是数据驱动的（20 套时装来自快照，拥有 / 穿戴状态来自 `StorageManager`），
 * 结构全烘在 `FashionCard.prefab`；容器里一枚 `_static_` 嵌套样例供编辑器所见即所得，
 * 运行时由 `hideStaticPreview` 隐藏。
 */

/**
 * 时装弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/features/growth-wardrobe/FashionDialog.prefab`（`FashionBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；卡片结构在 `FashionCard.prefab`，不在契约里。
 */
export const fashionDialogPrefab = {
  name: "FashionDialog",
  nodes: {
    /** 顶部「当前穿戴」行（穿脱后只改这一处文案） */
    currentLabel: "fashion_current",
    /** 左侧当前穿戴预览节点（内观图由服务端快照下发） */
    clothShow: "cloth_show",
    /** 卡片滚动视口（Mask + ScrollView） */
    list: "fashion_list",
    /** 滚动内容容器（同时是 Grid Layout 的网格容器，卡片实例挂这里） */
    content: "fashion_list_content",
    /** 卡片网格容器（与 content 同一节点，运行时按它隐藏 `_static_` 样例） */
    cardGrid: "fashion_list_content",
  },
};

/** 穿戴预览用到的内观对齐几何（与 `FashionDataEntry` 同字段，由服务端 `equip_in_aligns` 下发） */
export interface ClothPreviewAlign {
  inScaleX?: number;
  inScaleY?: number;
  inPosition?: { x: number; y: number } | null;
}

@ccclass("FashionBody")
export default class FashionBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    FashionBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return FashionBody.prefab;
  }

  /** 右上角关闭键（编辑器把根下 DialogCloseButton 实例拖进来，不按节点名查找） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButtonNode` 上的 cc.Button（`DialogCloseButton.prefab` 烘死） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
  /** 顶部「当前穿戴」行（文案随穿脱变） */
  @property({ type: Node })
  public currentLabelNode: Node | null = null;
  /** `currentLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get currentLabel(): Label | null {
    return this.currentLabelNode?.getComponent(Label) ?? null;
  }
  /** 左侧当前穿戴预览节点（编辑器把 `cloth_show` 拖进来） */
  @property({ type: Node })
  public clothShowNode: Node | null = null;
  /** 卡片滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 滚动内容容器（顶对齐，自身带 Grid Layout；卡片实例挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 卡片网格容器（运行时只 addChild / hideStaticPreview，不写坐标） */
  @property({ type: Node })
  public cardGridNode: Node | null = null;
  /** 时装卡骨架（运行时 instantiate，缺件 fail-fast） */
  @property({ type: Prefab })
  public cardPrefab: Prefab | null = null;

  /** 当前预览指纹（资源路径 + 内观对齐几何；异步加载回调据此丢弃过期加载） */
  private clothPreviewKey = "";

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(
      this.closeButton &&
      this.currentLabel &&
      this.clothShowNode &&
      this.scroll &&
      this.content &&
      this.cardGridNode &&
      this.cardPrefab
    );
  }

  /** 写顶部「当前穿戴」文案 */
  public setCurrent(text: string): void {
    if (this.currentLabel) this.currentLabel.string = text;
  }

  /**
   * 左侧穿戴预览：装当前穿戴时装的内观（路径与对齐几何都来自服务端配置，空 = 没穿 → 隐藏节点）
   *
   * - 几何取管理端「内观对齐」工作台保存的 `inScaleX / inScaleY / inPosition`
   *   （`equip_in_aligns`，经 `applyFashionInAlignRows` 覆写到 `fashionData`），
   *   与 `RoleInShowView` 同一口径：`placeAt` / `scaleTo` 只落数据，不写静态版式；
   * - 一体时装的内观是动态图集（`fashion/<编号>/inner.plist`），按 12 FPS 循环播放；
   *   老静态内观单图仍走 `loadSpriteFrame` 兼容；
   * - 快速穿脱 / 配置热更新时用路径 + 几何指纹丢弃过期回调。
   */
  public setClothPreview(src: string | null | undefined, align?: ClothPreviewAlign | null): void {
    const node = this.clothShowNode;
    if (!node) return;
    const path = src || "";
    const sx = align?.inScaleX ?? 1;
    const sy = align?.inScaleY ?? 1;
    const pos = align?.inPosition;
    const key = JSON.stringify([path, sx, sy, pos?.x ?? 0, pos?.y ?? 0]);
    if (this.clothPreviewKey === key) return;
    this.clothPreviewKey = key;
    const animate = node.getComponent(Animation);
    if (!path) {
      if (animate) animate.stop();
      node.active = false;
      return;
    }
    node.active = true;
    scaleTo(node, sx, sy, 1);
    placeAt(node, pos?.x ?? 0, pos?.y ?? 0, 0);
    if (animate) animate.stop();
    if (resources.getInfoWithPath(path, SpriteAtlas)) {
      AnimationHelper.playLoopAtlas("cloth_preview", node, path, 12);
      return;
    }
    const sprite = node.getComponent(Sprite);
    if (!sprite) return;
    loadSpriteFrame(path, (frame) => {
      if (this.clothPreviewKey !== key || !isValid(node, true)) return;
      sprite.spriteFrame = frame;
    });
  }
}
