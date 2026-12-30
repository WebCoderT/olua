import { mountPrefab, placeNode, tintLabel, fitTransform } from "../../helpers/parts/dialog-primitives";
import { _decorator, Color, Component, isValid, Label, Layout, Node, Prefab, Size, UITransform } from "cc";
import type { AppearanceEffect } from "../../utils/net/ApiModels";
import type { Goods } from "../../../types/good";
import { GOOD_DETAIL_ATTRIBUTE_KEYS, goodDetailRowLabel, isZeroAttributeValue, type GoodDetailRowValue } from "../../../configs/good-detail-rows";
import GoodSlotView, { GOOD_SLOT_NODE_NAME, type GoodSlotIconRef } from "../base/GoodSlotView";
import GoodDetailRowView from "./GoodDetailRowView";
import Slot from "../base/Slot";

const { ccclass, property } = _decorator;

/**
 * 物品详情弹窗 prefab 的运行时契约
 *
 * 结构在 `ui/features/item/GoodDetailDialog.prefab`：矢量底板 + 固定头部 + 属性容器。
 * · 固定头部（顶部，必有）：图标插槽 + 名字（装备三段 / 非装备单段）+ 介绍
 * · 属性容器 `good_detail_content_body`：运行时按 rows 动态挂属性行 prefab（key + value）
 *
 * 编辑器里只需搭这几件固定件和空容器；属性行的文案与顺序写在
 * `configs/good-detail-rows.ts`，行的外观烘在 AttrRow.prefab。运行时本组件
 * 只做三件事：填头部、清空并按数据生成属性行、按最终尺寸摆背景。
 *
 * 这个弹窗没有外壳（自己画底板），由 `Game.goodDetailDialogPrefab` 静态注入。
 */
export const goodDetailDialogPrefab = {
  name: "GoodDetailDialog",
  nodes: {
    background: "good_detail_background",
    content: "good_detail_content",
    titleEquip: "good_detail_title_equip",
    titlePrefix: "good_detail_title_prefix",
    titleName: "good_detail_title_name",
    titleSuffix: "good_detail_title_suffix",
    titlePlain: "good_detail_title_plain",
    description: "good_detail_description",
    contentBody: "good_detail_content_body",
  },
};

/** 装备三段标题（与 titlePlain 二选一；颜色 = 前后缀品质色，动态） */
export interface GoodDetailEquipTitle {
  prefix: string;
  name: string;
  suffix: string;
  prefixColor: Color;
  suffixColor: Color;
}

/** 详情数据：头部三件（图标/名字/介绍）+ 一组动态属性行 */
export interface GoodDetailData {
  /** 物品本体：图标 / 品质边框 / 动画帧 / 物品槽对齐全交给 GoodSlot.prefab 渲染 */
  good: Goods;
  /**
   * 非物品图标的定位信息（称号 / 特效）：详情弹窗内部新建的 GoodSlot 必须拿到同一份
   * iconRef，才能按服务端 iconDisplay 配置播动态帧 / 对齐；物品详情不传。
   */
  iconRef?: GoodSlotIconRef;
  /** 三段标题（装备；与 titlePlain 二选一） */
  titleEquip?: GoodDetailEquipTitle;
  /** 单行标题（非装备；与 titleEquip 二选一） */
  titlePlain?: string;
  /** 介绍（头部固定件） */
  description?: string;
  /** 属性行（key 查文案、value 展示串、color 可选状态色；全部动态生成） */
  rows?: GoodDetailRowValue[];
  /** 装备详情背景动画（非装备不传） */
  background?: { dir: string; effect: AppearanceEffect; frameRate: number };
}

/** 挂载结果：根节点 + 背景节点（装帧 / 摆位在 dialog-builder 做） */
export interface GoodDetailMount {
  node: Node;
  background: Node | null;
}

/**
 * 物品详情弹窗**本体**组件
 *
 * 由 Game 场景的 `Game.goodDetailDialogPrefab` 静态注入（DialogFrame 同款），
 * prefab 未注入 = 场景配置错误，直接抛错暴露（不留代码手拼兜底）。
 */
@ccclass("GoodDetailBody")
export default class GoodDetailBody extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GoodDetailBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GoodDetailBody.prefab;
  }

  /**
   * 只实例化 prefab 并校验引用，不填数据（悬停详情复用同一份实例，换物品时只调 fill）
   */
  public static createEmpty(): GoodDetailBody {
    const prefab = GoodDetailBody.prefab;
    if (!prefab) {
      throw new Error("GoodDetailDialog.prefab 未注入：请确认 Game 场景 Game 组件的 goodDetailDialogPrefab 字段已绑定");
    }
    const node = mountPrefab(prefab);
    const body = node.getComponent(GoodDetailBody);
    if (!body || !body.isComplete()) {
      node.destroy();
      throw new Error("GoodDetailDialog.prefab 的 @property 引用不全，检查 prefab 结构是否与 GoodDetailBody 对齐");
    }
    return body;
  }

  /** 实例化 prefab 并按数据填好内容（一次性弹窗用；悬停场景走 createEmpty + fill 复用） */
  public static mount(data: GoodDetailData): GoodDetailMount {
    const body = GoodDetailBody.createEmpty();
    body.fill(data);
    return { node: body.node, background: body.backgroundNode };
  }

  @property({ type: Node }) public backgroundNode: Node | null = null;
  @property({ type: Node }) public contentNode: Node | null = null;
  @property({ type: Node }) public titleEquipNode: Node | null = null;
  @property({ type: Node }) public titlePrefixNode: Node | null = null;
  @property({ type: Node }) public titleNameNode: Node | null = null;
  @property({ type: Node }) public titleSuffixNode: Node | null = null;
  @property({ type: Node }) public titlePlainNode: Node | null = null;
  @property({ type: Node }) public descriptionNode: Node | null = null;
  @property({ type: Node }) public contentBodyNode: Node | null = null;

  protected onLoad() {
  }

  /**
   * 详情里的物品格：运行时实例化 GoodSlot.prefab 挂进 `good_detail_image` 插槽并复用
   * （悬停窗口全应用一份、换物品只 fill，不能每帧 instantiate）。
   */
  private goodSlotView: GoodSlotView | null = null;

  /** 当前背景显示效果（fill 时记录，供宿主尺寸变化后重算；帧比例未知时 ratio 传 0） */
  private backgroundEffect: AppearanceEffect | null = null;

  /**
   * 按最终面板尺寸摆背景（数据驱动：顶边贴面板顶、宽度 × scale、高度按帧比例）
   * 节点几何烘在 GoodDetailDialog.prefab，这里只按本次数据算位置 / 尺寸。
   */
  public applyBackground(panel: Size, ratio: number): void {
    const node = this.backgroundNode;
    const effect = this.backgroundEffect;
    if (!node || !effect || !isValid(node)) return;
    const transform = node.getComponent(UITransform);
    if (!transform) return;
    const width = panel.width * effect.scale;
    fitTransform(transform, width, ratio > 0 ? width * ratio : panel.height * effect.scale, 0.5, 1);
    placeNode(node, effect.x, panel.height / 2 + effect.y);
  }

  /**
   * 图标插槽：prefab 的 header 下摆了一个 Slot.prefab 实例（带 cc.Sprite 底图）。
   * 嵌套 prefab 实例的 _name 序列化里是 undefined，靠组件类型找，不靠节点名。
   */
  private iconSlotOf(): Node {
    const header = this.contentNode?.getChildByName("header");
    const slot = header?.children.find((child) => !!child.getComponent(Slot));
    if (!slot) {
      throw new Error("[good-detail] header 下缺 Slot 图标插槽实例（prefab 配置错误）");
    }
    return slot;
  }

  /** 固定头部节点引用（与 prefab 生成器 refs 一一对应；缺一条就 fail-fast） */
  private references(): (Node | null)[] {
    return [
      this.backgroundNode, this.contentNode,
      this.titleEquipNode, this.titlePrefixNode, this.titleNameNode, this.titleSuffixNode, this.titlePlainNode,
      this.descriptionNode, this.contentBodyNode,
    ];
  }

  public isComplete(): boolean {
    return this.references().every((node) => !!node);
  }

  /** 按数据填：固定头部（图标/名字/介绍）+ 动态属性行 */
  public fill(data: GoodDetailData): void {
    const content = this.contentNode!;
    const contentBody = this.contentBodyNode!;

    // 插槽是插槽、物品是物品：header 下的 Slot 实例只作图标插槽底图，
    // 物品四件（图标 / 品质边框 / 角标 / 冷却）由 GoodSlot.prefab 实例统一渲染。
    // 详情弹窗自己就是详情，GoodSlot 的移入详情要禁掉，否则悬停图标会递归弹详情。
    if (!this.goodSlotView) {
      const host = this.iconSlotOf();
      let view = host.getChildByName(GOOD_SLOT_NODE_NAME)?.getComponent(GoodSlotView);
      if (!view) {
        const goodSlot = GoodSlotView.instantiate();
        goodSlot.name = GOOD_SLOT_NODE_NAME;
        host.addChild(goodSlot);
        view = goodSlot.getComponent(GoodSlotView)!;
      }
      this.goodSlotView = view;
    }
    this.goodSlotView.apply(
      { good: data.good, ...(data.iconRef ? { iconRef: data.iconRef } : {}) },
      { onHover: () => {} },
    );

    // ── 固定头部（顶部，必有）：名字（装备三段 / 非装备单段）+ 介绍 ──
    const equipTitle = !!data.titleEquip;
    this.titleEquipNode!.active = equipTitle;
    this.titlePlainNode!.active = !equipTitle;
    if (data.titleEquip) {
      this.setLabel(this.titlePrefixNode!, data.titleEquip.prefix, data.titleEquip.prefixColor);
      this.setLabel(this.titleNameNode!, data.titleEquip.name, data.titleEquip.prefixColor);
      this.setLabel(this.titleSuffixNode!, data.titleEquip.suffix, data.titleEquip.suffixColor);
    } else {
      this.setLabel(this.titlePlainNode!, data.titlePlain ?? "", null);
    }
    this.descriptionNode!.active = !!data.description;
    if (data.description) this.setLabel(this.descriptionNode!, data.description, null);

    // ── 属性区：清空上一次的行，按本次 rows 动态挂一行一 prefab（数值全为 0 的属性词条不显示） ──
    for (const child of contentBody.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    const visibleRows = (data.rows ?? []).filter(
      (row) => !(GOOD_DETAIL_ATTRIBUTE_KEYS.has(row.key) && isZeroAttributeValue(row.value)),
    );
    for (const row of visibleRows) {
      const node = GoodDetailRowView.instantiate();
      node.getComponent(GoodDetailRowView)!.apply(goodDetailRowLabel(row.key), row.value, row.color);
      contentBody.addChild(node);
    }
    contentBody.active = visibleRows.length > 0;

    // 装备背景：前后缀特殊背景的代码与素材保留，但详情不再使用；
    // 背景统一由 prefab 根节点的九宫格 Sprite 承担，根节点尺寸跟随内容。
    this.backgroundEffect = null;

    // 静态行的显隐不会触发父 Layout 重排（CONTAINER 高度还是旧值）：先排内容子容器，再排 content
    contentBody.getComponent(Layout)?.updateLayout(true);
    content.getComponent(Layout)?.updateLayout(true);
  }

  /**
   * 只改某条属性行的 value（不重建行节点、不触发布局重排）
   *
   * 找不到 key 或节点已失效时静默跳过。
   */
  public updateRowValue(key: string, value: string): void {
    const contentBody = this.contentBodyNode;
    if (!contentBody || !isValid(contentBody)) return;
    const label = goodDetailRowLabel(key);
    for (const child of contentBody.children) {
      if (!isValid(child)) continue;
      const row = child.getComponent(GoodDetailRowView);
      if (row?.isComplete() && row.keyLabel?.string === label) {
        row.valueLabel!.string = value;
        return;
      }
    }
  }

  private labelOf(node: Node): Label | null {
    return node.getComponent(Label) ?? node.getComponentInChildren(Label);
  }

  /** 设文案与颜色（颜色为空则保留 prefab 默认色 → 编辑器改色生效） */
  private setLabel(node: Node, text: string, color: Color | null): void {
    const label = this.labelOf(node);
    if (!label) return;
    label.string = text;
    if (color) tintLabel(label, color);
  }
}
