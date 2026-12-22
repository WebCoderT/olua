import { mountPrefab, placeNode, tintLabel, fitTransform } from "../../helpers/parts/dialog-primitives";
import { _decorator, Color, Component, isValid, Label, Layout, Node, Prefab, Size, UITransform } from "cc";
import type { AppearanceEffect } from "../../utils/net/ApiModels";
import type { Goods } from "../../../types/good";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../common/GoodSlotView";
import Slot from "../common/Slot";

const { ccclass, property } = _decorator;

/**
 * 物品详情弹窗 prefab 的运行时契约
 *
 * 结构在 `ui/prefabs/dialogs/GoodDetailDialog.prefab`：矢量底板 + 图标 + 标题 +
 * 纵向 Layout 内容区。**所有必要标签（等级 / 回收价 / 掉落者 / 怪物 / 掉落于 /
 * 8 种属性名）都烘在 prefab 里**，编辑器里打开就能看到完整弹窗并直接改样式；
 * 运行时本组件只做三件事：填数值、填动态色、按数据显隐行。
 *
 * 属性行的固定顺序与槽位子集由下方 GOOD_DETAIL_ATTRIBUTE_ROWS 定义，prefab 里的节点
 * 名 `attr_<key>` 与之逐字对应（改顺序要同步改生成器）。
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
    info: "good_detail_info",
    occupation: "good_detail_occupation",
    recycle: "good_detail_recycle",
    bound: "good_detail_bound",
    originRole: "good_detail_origin_role",
    originMonster: "good_detail_origin_monster",
    originTime: "good_detail_origin_time",
    tagRow: "good_detail_tag_row",
    description: "good_detail_description",
    contentBody: "good_detail_content_body",
  },
};

/** 8 种属性行的固定顺序；每个槽位只是它的子集（攻击 3 行 / 防御 5 行 / 衣服 8 行） */
export const GOOD_DETAIL_ATTRIBUTE_ROWS = [
  "physicalAttack", "magicAttack", "taoistAttack",
  "maxHp", "physicalDefense", "magicDefense", "taoistDefense", "hpRecover",
] as const;
export type GoodDetailAttributeKey = (typeof GOOD_DETAIL_ATTRIBUTE_ROWS)[number];

/** 属性值（名称已烘进 prefab，这里只给 key + 值 + 可选差值色） */
export interface GoodDetailAttributeValue {
  key: GoodDetailAttributeKey;
  value: string;
  color?: Color;
}

/** 溯源三段（标签已烘进 prefab，这里只给原始值，缺哪项少显示一行） */
export interface GoodDetailOriginValues {
  role?: string;
  monster?: string;
  time?: string;
}

/** 装备详情数据（dialog-builder 组装好，Body 只填静态槽） */
export interface GoodDetailData {
  /** 物品本体：图标 / 品质边框 / 动画帧 / 物品槽对齐全交给 GoodSlot.prefab 渲染 */
  good: Goods;
  /** 三段标题（装备；与 titlePlain 二选一；颜色 = 前后缀品质色，动态） */
  titleEquip?: { prefix: string; name: string; suffix: string; prefixColor: Color; suffixColor: Color };
  /** 单行标题（非装备；与 titleEquip 二选一） */
  titlePlain?: string;
  /** 等级值（「等级」标签在 prefab） */
  level?: string;
  /** 部位名（装备专属） */
  slotLabel?: string;
  /** 职业文字（「职业」标签在 prefab；从装备名后缀剥出，全职业装备无此项 → 整行隐藏） */
  occupation?: string;
  /** 回收价数值（「回收价」「绑定元宝」在 prefab） */
  recyclePrice?: string;
  /** 是否绑定（整行文案「已绑定 · 不可交易」在 prefab） */
  bound?: boolean;
  /** 掉落溯源（掉落者 / 怪物 / 掉落于 三个标签在 prefab） */
  origins?: GoodDetailOriginValues;
  /** 标签行（装备专属，最多 3 条） */
  tags?: string[];
  description?: string;
  /** 属性列表（装备按槽位，key 决定显示哪几条静态行） */
  attributes?: GoodDetailAttributeValue[];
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
 * 由 Game 场景的 `Game.goodDetailDialogPrefab` 静态注入（DialogFrame / HoverTipBody 同款），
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
  @property({ type: Node }) public infoNode: Node | null = null;
  @property({ type: Node }) public infoValueNode: Node | null = null;
  @property({ type: Node }) public occupationNode: Node | null = null;
  @property({ type: Node }) public occupationValueNode: Node | null = null;
  @property({ type: Node }) public recycleNode: Node | null = null;
  @property({ type: Node }) public recycleValueNode: Node | null = null;
  @property({ type: Node }) public boundNode: Node | null = null;
  @property({ type: Node }) public originRoleNode: Node | null = null;
  @property({ type: Node }) public originRoleValueNode: Node | null = null;
  @property({ type: Node }) public originMonsterNode: Node | null = null;
  @property({ type: Node }) public originMonsterValueNode: Node | null = null;
  @property({ type: Node }) public originTimeNode: Node | null = null;
  @property({ type: Node }) public originTimeValueNode: Node | null = null;
  @property({ type: Node }) public tagRowNode: Node | null = null;
  @property({ type: Node }) public tag0Node: Node | null = null;
  @property({ type: Node }) public tag1Node: Node | null = null;
  @property({ type: Node }) public tag2Node: Node | null = null;
  @property({ type: Node }) public descriptionNode: Node | null = null;
  @property({ type: Node }) public contentBodyNode: Node | null = null;
  @property({ type: Node }) public attr_physicalAttackNode: Node | null = null;
  @property({ type: Node }) public attr_magicAttackNode: Node | null = null;
  @property({ type: Node }) public attr_taoistAttackNode: Node | null = null;
  @property({ type: Node }) public attr_maxHpNode: Node | null = null;
  @property({ type: Node }) public attr_physicalDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_magicDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_taoistDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_hpRecoverNode: Node | null = null;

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

  /** 所有节点引用（与 prefab 生成器 refs 一一对应；缺一条就 fail-fast） */
  private references(): (Node | null)[] {
    return [
      this.backgroundNode, this.contentNode,
      this.titleEquipNode, this.titlePrefixNode, this.titleNameNode, this.titleSuffixNode, this.titlePlainNode,
      this.infoNode, this.infoValueNode, this.occupationNode, this.occupationValueNode,
      this.recycleNode, this.recycleValueNode, this.boundNode,
      this.originRoleNode, this.originRoleValueNode, this.originMonsterNode, this.originMonsterValueNode,
      this.originTimeNode, this.originTimeValueNode,
      this.tagRowNode, this.tag0Node, this.tag1Node, this.tag2Node, this.descriptionNode,
      this.contentBodyNode,
      this.attr_physicalAttackNode, this.attr_magicAttackNode, this.attr_taoistAttackNode, this.attr_maxHpNode,
      this.attr_physicalDefenseNode, this.attr_magicDefenseNode, this.attr_taoistDefenseNode, this.attr_hpRecoverNode,
    ];
  }

  public isComplete(): boolean {
    return this.references().every((node) => !!node);
  }

  /** 按数据填静态槽：只写数值 / 动态色 / 显隐，不再克隆任何行 */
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
    this.goodSlotView.apply({ good: data.good }, { onHover: () => {} });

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

    // 固定行：标签写死在 prefab，这里只填值；没值的行整行隐藏
    const infoText = [data.level, data.slotLabel].filter((part) => !!part).join(" · ");
    this.infoNode!.active = !!infoText;
    if (infoText) this.setLabel(this.infoValueNode!, infoText, null);

    // 职业行：紧跟等级下方；全职业装备没剥出后缀 → 整行隐藏
    this.occupationNode!.active = !!data.occupation;
    if (data.occupation) this.setLabel(this.occupationValueNode!, data.occupation, null);

    this.recycleNode!.active = !!data.recyclePrice;
    if (data.recyclePrice) this.setLabel(this.recycleValueNode!, data.recyclePrice, null);

    this.boundNode!.active = !!data.bound;
    this.fillOrigin(this.originRoleNode!, this.originRoleValueNode!, data.origins?.role);
    this.fillOrigin(this.originMonsterNode!, this.originMonsterValueNode!, data.origins?.monster);
    this.fillOrigin(this.originTimeNode!, this.originTimeValueNode!, data.origins?.time);

    // 标签行：3 条静态槽，宽度交给 prefab 的横向 Layout + TextLabel 自适应；空槽隐藏
    const tags = data.tags ?? [];
    this.tagRowNode!.active = tags.length > 0;
    const tagNodes = [this.tag0Node!, this.tag1Node!, this.tag2Node!];
    tagNodes.forEach((node, index) => {
      const text = tags[index] ?? "";
      node.active = !!text;
      if (!text) return;
      const label = this.labelOf(node);
      if (label) label.string = text;
    });

    this.descriptionNode!.active = !!data.description;
    if (data.description) this.setLabel(this.descriptionNode!, data.description, null);

    // 属性行：按 key 激活对应的静态行，值写进该行的 value 子节点
    contentBody.active = (data.attributes ?? []).length > 0;
    this.fillAttributeRows(data.attributes);

    // 装备背景：前后缀特殊背景的代码与素材保留，但详情不再使用；
    // 背景统一由 prefab 根节点的九宫格 Sprite 承担，根节点尺寸跟随内容。
    this.backgroundEffect = null;

    // 静态行的显隐不会触发父 Layout 重排（CONTAINER 高度还是旧值）：先排内容子容器，再排 content
    contentBody.getComponent(Layout)?.updateLayout(true);
    content.getComponent(Layout)?.updateLayout(true);
  }

  /** 溯源行：标签在 prefab，这里只写值；没值整行隐藏 */
  private fillOrigin(row: Node, valueNode: Node, text?: string): void {
    row.active = !!text;
    if (text) this.setLabel(valueNode, text, null);
  }

  /** 属性行：按固定顺序显隐 prefab 里的 8 条静态行，名称节点一个都不碰 */
  private fillAttributeRows(rows: GoodDetailAttributeValue[] | undefined): void {
    const byKey = new Map<string, GoodDetailAttributeValue>((rows ?? []).map((row) => [row.key, row]));
    const nodes = this.attributeRows();
    for (const key of GOOD_DETAIL_ATTRIBUTE_ROWS) {
      const node = nodes[key];
      const entry = byKey.get(key);
      node.active = !!entry;
      if (!entry) continue;
      const valueNode = node.getChildByName("value");
      if (valueNode) this.setLabel(valueNode, entry.value, entry.color ?? null);
    }
  }

  private attributeRows(): Record<GoodDetailAttributeKey, Node> {
    return {
      physicalAttack: this.attr_physicalAttackNode!,
      magicAttack: this.attr_magicAttackNode!,
      taoistAttack: this.attr_taoistAttackNode!,
      maxHp: this.attr_maxHpNode!,
      physicalDefense: this.attr_physicalDefenseNode!,
      magicDefense: this.attr_magicDefenseNode!,
      taoistDefense: this.attr_taoistDefenseNode!,
      hpRecover: this.attr_hpRecoverNode!,
    };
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
