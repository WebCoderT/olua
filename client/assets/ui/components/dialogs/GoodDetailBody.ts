import { _decorator, Color, Component, instantiate, isValid, Label, Layout, Node, Prefab, Sprite, UITransform } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import type { AppearanceEffect } from "../../utils/net/ApiModels";

const { ccclass, property } = _decorator;

/**
 * 物品详情弹窗 prefab 的运行时契约
 *
 * 结构在 `ui/prefabs/dialogs/GoodDetailDialog.prefab`：矢量底板 + 图标 + 标题 +
 * 纵向 Layout 内容区。**所有必要标签（等级 / 回收价 / 掉落者 / 怪物 / 掉落于 /
 * 8 种属性名 / 对比标题 / 战斗力 / Ctrl 提示）都烘在 prefab 里**，编辑器里打开就能
 * 看到完整弹窗并直接改样式；运行时本组件只做三件事：填数值、填动态色、按数据显隐行。
 *
 * 属性行的固定顺序与槽位子集由下方 GOOD_DETAIL_ATTRIBUTE_ROWS 定义，prefab 里的节点
 * 名 `attr_<key>` / `compare_<key>` 与之逐字对应（改顺序要同步改生成器）。
 * 这个弹窗没有外壳（自己画底板），由 `Game.goodDetailDialogPrefab` 静态注入。
 */
export const goodDetailDialogPrefab = {
  name: "GoodDetailDialog",
  nodes: {
    background: "good_detail_background",
    content: "good_detail_content",
    icon: "good_detail_image",
    border: "good_detail_border",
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
    compareHint: "good_detail_compare_hint",
    compareSection: "good_detail_compare_section",
    compareTitle: "good_detail_compare_title",
    combat: "compare_combat",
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
  /** 物品图标资源路径（空串 = 留空槽） */
  icon: string;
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
  /** 按 Ctrl 提示（未按 Ctrl、身上有穿戴时为 true；文案在 prefab） */
  compareHint?: boolean;
  /** 对比段（按住 Ctrl）；段标题「对比 · 身上穿戴」与「战斗力」都在 prefab */
  compare?: {
    rows: GoodDetailAttributeValue[];
    combat: { value: string; color: Color };
  };
  /** 装备详情背景动画（非装备不传） */
  background?: { dir: string; effect: AppearanceEffect; frameRate: number };
  /** 标签宽度参数（tagMinWidth / tagPaddingX，按字数算宽，来自 GOOD_DETAIL.tag） */
  tagMinWidth: number;
  tagPaddingX: number;
}

/** 挂载结果：根节点 + 背景 + 装备边框节点（装帧 / 摆位在 dialog-builder 做） */
export interface GoodDetailMount {
  node: Node;
  background: Node | null;
  border: Node | null;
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
    const node = instantiate(prefab);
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
    return { node: body.node, background: body.backgroundNode, border: body.borderNode };
  }

  @property({ type: Node }) public backgroundNode: Node | null = null;
  @property({ type: Node }) public contentNode: Node | null = null;
  @property({ type: Node }) public iconNode: Node | null = null;
  @property({ type: Node }) public borderNode: Node | null = null;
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
  @property({ type: Node }) public compareHintNode: Node | null = null;
  @property({ type: Node }) public compareSectionNode: Node | null = null;
  @property({ type: Node }) public compareTitleNode: Node | null = null;
  @property({ type: Node }) public combatNode: Node | null = null;
  @property({ type: Node }) public combatValueNode: Node | null = null;
  @property({ type: Node }) public attr_physicalAttackNode: Node | null = null;
  @property({ type: Node }) public attr_magicAttackNode: Node | null = null;
  @property({ type: Node }) public attr_taoistAttackNode: Node | null = null;
  @property({ type: Node }) public attr_maxHpNode: Node | null = null;
  @property({ type: Node }) public attr_physicalDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_magicDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_taoistDefenseNode: Node | null = null;
  @property({ type: Node }) public attr_hpRecoverNode: Node | null = null;
  @property({ type: Node }) public compare_physicalAttackNode: Node | null = null;
  @property({ type: Node }) public compare_magicAttackNode: Node | null = null;
  @property({ type: Node }) public compare_taoistAttackNode: Node | null = null;
  @property({ type: Node }) public compare_maxHpNode: Node | null = null;
  @property({ type: Node }) public compare_physicalDefenseNode: Node | null = null;
  @property({ type: Node }) public compare_magicDefenseNode: Node | null = null;
  @property({ type: Node }) public compare_taoistDefenseNode: Node | null = null;
  @property({ type: Node }) public compare_hpRecoverNode: Node | null = null;

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** 所有节点引用（与 prefab 生成器 refs 一一对应；缺一条就 fail-fast） */
  private references(): (Node | null)[] {
    return [
      this.backgroundNode, this.contentNode, this.iconNode, this.borderNode,
      this.titleEquipNode, this.titlePrefixNode, this.titleNameNode, this.titleSuffixNode, this.titlePlainNode,
      this.infoNode, this.infoValueNode, this.occupationNode, this.occupationValueNode,
      this.recycleNode, this.recycleValueNode, this.boundNode,
      this.originRoleNode, this.originRoleValueNode, this.originMonsterNode, this.originMonsterValueNode,
      this.originTimeNode, this.originTimeValueNode,
      this.tagRowNode, this.tag0Node, this.tag1Node, this.tag2Node, this.descriptionNode,
      this.contentBodyNode, this.compareHintNode, this.compareSectionNode, this.compareTitleNode,
      this.combatNode, this.combatValueNode,
      this.attr_physicalAttackNode, this.attr_magicAttackNode, this.attr_taoistAttackNode, this.attr_maxHpNode,
      this.attr_physicalDefenseNode, this.attr_magicDefenseNode, this.attr_taoistDefenseNode, this.attr_hpRecoverNode,
      this.compare_physicalAttackNode, this.compare_magicAttackNode, this.compare_taoistAttackNode, this.compare_maxHpNode,
      this.compare_physicalDefenseNode, this.compare_magicDefenseNode, this.compare_taoistDefenseNode, this.compare_hpRecoverNode,
    ];
  }

  public isComplete(): boolean {
    return this.references().every((node) => !!node);
  }

  /** 按数据填静态槽：只写数值 / 动态色 / 显隐，不再克隆任何行 */
  public fill(data: GoodDetailData): void {
    const content = this.contentNode!;
    const contentBody = this.contentBodyNode!;
    const compareSection = this.compareSectionNode!;

    const icon = this.iconNode!.getComponent(Sprite);
    if (icon) {
      // 复用同一个窗口：快速划过多件物品时旧图可能后回来，token 拦住迟到回写
      const iconToken = {};
      (icon as Sprite & { __goodDetailIconToken?: object }).__goodDetailIconToken = iconToken;
      if (data.icon) {
        UiHelper.loadSprite(data.icon, (frame) => {
          if ((icon as Sprite & { __goodDetailIconToken?: object }).__goodDetailIconToken !== iconToken) return;
          if (isValid(icon)) icon.spriteFrame = frame;
        });
      } else {
        icon.spriteFrame = null;
      }
    }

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

    // 标签行：3 条静态槽，按字数给宽（空槽隐藏，不留空白）
    const tags = data.tags ?? [];
    this.tagRowNode!.active = tags.length > 0;
    const tagNodes = [this.tag0Node!, this.tag1Node!, this.tag2Node!];
    tagNodes.forEach((node, index) => {
      const text = tags[index] ?? "";
      node.active = !!text;
      if (!text) return;
      const label = this.labelOf(node);
      if (label) {
        label.string = text;
        const transform = label.node.getComponent(UITransform);
        const height = transform?.contentSize.height ?? 18;
        transform?.setContentSize(Math.max(data.tagMinWidth, text.length * label.fontSize + data.tagPaddingX), height);
      }
    });

    this.descriptionNode!.active = !!data.description;
    if (data.description) this.setLabel(this.descriptionNode!, data.description, null);

    // 属性行：按 key 激活对应的静态行，值写进该行的 value 子节点
    contentBody.active = (data.attributes ?? []).length > 0;
    this.fillAttributeRows(data.attributes, false);

    // 对比段：提示行与段标题都是 prefab 静态文案，这里只控制显隐与差值色
    this.compareHintNode!.active = !!data.compareHint;
    compareSection.active = !!data.compare;
    if (data.compare) {
      this.compareTitleNode!.active = true;
      this.fillAttributeRows(data.compare.rows, true);
      this.combatNode!.active = true;
      const valueNode = this.combatNode!.getChildByName("value");
      if (valueNode) this.setLabel(valueNode, data.compare.combat.value, data.compare.combat.color);
    }

    // 装备背景：数据给了就异步装载图集动画（效果 / 比例与 item-parts 同口径）
    if (data.background && this.backgroundNode) {
      const bgNode = this.backgroundNode;
      const bgToken = {};
      (bgNode as Node & { __goodDetailBgToken?: object }).__goodDetailBgToken = bgToken;
      bgNode.active = true;
      AnimationHelper.loadLoopFrames(data.background.dir).then((frames) => {
        // 复用窗口换过物品：上一件的图集迟到就丢弃，不覆盖当前背景
        if ((bgNode as Node & { __goodDetailBgToken?: object }).__goodDetailBgToken !== bgToken) return;
        if (!isValid(bgNode, true) || !frames.length) return;
        const ratio = frames[0].originalSize.width > 0 ? frames[0].originalSize.height / frames[0].originalSize.width : 0;
        const panel = this.node.getComponent(UITransform)?.contentSize;
        if (panel) this.applyBackground(bgNode, data.background!.effect, panel, ratio);
        AnimationHelper.playLoopDir(bgNode.name, bgNode, data.background!.dir, data.background!.frameRate);
      });
    } else if (this.backgroundNode) {
      this.backgroundNode.active = false;
    }

    // 静态行的显隐不会触发父 Layout 重排（CONTAINER 高度还是旧值）：先排两个子容器，再排 content
    contentBody.getComponent(Layout)?.updateLayout(true);
    compareSection.getComponent(Layout)?.updateLayout(true);
    content.getComponent(Layout)?.updateLayout(true);
  }

  /** 背景贴顶缩放（口径与 item-parts.applyBackgroundEffect 一致） */
  private applyBackground(node: Node, effect: { scale: number; x: number; y: number }, panel: { width: number; height: number }, ratio: number) {
    const transform = node.getComponent(UITransform);
    if (!transform) return;
    transform.setAnchorPoint(0.5, 1);
    const width = panel.width * effect.scale;
    const height = ratio > 0 ? width * ratio : panel.height * effect.scale;
    transform.setContentSize(width, height);
    node.setPosition(effect.x, panel.height / 2 + effect.y);
  }

  /** 溯源行：标签在 prefab，这里只写值；没值整行隐藏 */
  private fillOrigin(row: Node, valueNode: Node, text?: string): void {
    row.active = !!text;
    if (text) this.setLabel(valueNode, text, null);
  }

  /** 属性行：按固定顺序显隐 prefab 里的 8 条静态行，名称节点一个都不碰 */
  private fillAttributeRows(rows: GoodDetailAttributeValue[] | undefined, compare: boolean): void {
    const byKey = new Map<string, GoodDetailAttributeValue>((rows ?? []).map((row) => [row.key, row]));
    for (const key of GOOD_DETAIL_ATTRIBUTE_ROWS) {
      const node = compare ? this.compareRows()[key] : this.attributeRows()[key];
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

  private compareRows(): Record<GoodDetailAttributeKey, Node> {
    return {
      physicalAttack: this.compare_physicalAttackNode!,
      magicAttack: this.compare_magicAttackNode!,
      taoistAttack: this.compare_taoistAttackNode!,
      maxHp: this.compare_maxHpNode!,
      physicalDefense: this.compare_physicalDefenseNode!,
      magicDefense: this.compare_magicDefenseNode!,
      taoistDefense: this.compare_taoistDefenseNode!,
      hpRecover: this.compare_hpRecoverNode!,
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
    if (color) label.color = color;
  }
}
