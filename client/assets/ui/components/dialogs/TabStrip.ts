import { _decorator, Component, EventTouch, Node, UITransform, instantiate } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import Dot from "../common/Dot";
import TabItem from "./TabItem";

const { ccclass, property } = _decorator;

/**
 * 页签条组件（#1417 起；2026-12-15 起全部走静态锚点）
 *
 * 每条页签栏都是各窗 prefab 自己的 **TabsAnchor 静态节点**（ChatBox 同款）：普通节点 +
 * N 颗真实页签（N = 该窗真实页签数，烘在 prefab 里，编辑器可直接删改），本组件挂在锚点上，
 * `slots` 指向这些静态页签。旧的 `lib/TabBar.prefab` 固定 6 槽、运行时建条的版本已删除。
 *
 * ## TS 只做逻辑
 *
 * 本组件**不 instantiate 任何 UI**：页签数量、摆位、两态样式、文案初值都在 prefab 里。
 * `setup({keys, texts, active, onSelect})` 只做三件事：把后台文案写进已有页签、把多余槽位
 * （若后台条目少于静态页签数）隐藏、登记选中回调。选中语义（key → 业务含义）只在调用方。
 *
 * ## 几何
 *
 * 条级几何只有三个数：`itemWidth` / `itemHeight` / `gap`。单颗的配色 / 圆角 / 字号在
 * `TabItem` 组件（由 prefab 烘入；改那一份即全部页签生效）。各窗尺寸不同（96×32 四窗、
 * 84×30 报告、84×26 邮件、105×24 衣柜两窗），由各窗 prefab 的 TabStrip 实例烘值。
 */
@ccclass("TabStrip")
export default class TabStrip extends Component {
  /** 页签间距 */
  @property
  public gap: number = 6;
  /** 单颗页签宽（缺省 = 邮件窗基准 84；各窗按需 override） */
  @property
  public itemWidth: number = 84;
  /** 单颗页签高（缺省 = 邮件窗基准 26） */
  @property
  public itemHeight: number = 26;
  /** 页签字号（缺省 = 邮件窗基准 12；四窗用 14、衣柜两窗用 11，由 prefab 烘值） */
  @property
  public fontSize: number = 12;
  /** prefab 里烘好的静态页签（从左到右；数量 = 该窗页签数） */
  @property({ type: [Node] })
  public slots: Node[] = [];
  /**
   * 页签业务键（顺序 = `slots` 顺序，烘在 prefab 上）
   *
   * 邮件窗用 `bindStatic()` 走这条：文案、顺序、摆位全来自 prefab，代码只按 key 接逻辑。
   * 其他仍由后台数据决定页签的窗沿用 `setup({keys, texts})`，两套入口互不覆盖。
   */
  @property
  public keys: string[] = [];

  /** 槽位 → 页签组件（按槽位缓存，setup 可重复调用） */
  private items = new Map<Node, TabItem>();
  /** 静态页签的 prefab 原文案（bindStatic 时抓一次，动态角标据此拼接，不再读 configs 里的静态中文） */
  private bakedTexts = new Map<string, string>();
  /** 当前页签键顺序（下标 = 槽位下标） */
  private order: string[] = [];
  /** 当前选中键 */
  private activeTab = "";
  /** 本次 setup 的选中回调（槽位只登记一次稳定的转发闭包，见 `wireSlot`） */
  private selectHandler: ((key: string) => void) | null = null;
  /** 动态增槽后的横向滚动：视口宽 / 当前偏移 / 槽位基准 x */
  private viewportWidth = 0;
  private scrollOffset = 0;
  private scrollable = false;
  private slotX: number[] = [];
  private scrollWired = false;

  /**
   * 按给定页签刷新条内容（可重复调用；只写已有静态页签，不建节点）
   *
   * @param opt.keys 页签键（顺序即页签顺序；数量不得超过 prefab 静态页签数）
   * @param opt.texts 每颗页签的文案（长度须与 keys 一致）
   * @param opt.active 初始选中键（缺省 = 第一颗）
   * @param opt.onSelect 点击回调（收到的是 key）
   * @param opt.namePrefix 节点名前缀（缺省不改名；调试与单测按名字找节点时给）
   * @param opt.columns 显式 x 坐标表（给了就照用，否则条内居中等距）
   * @param opt.fontSize 页签字号（缺省读 @property）
   * @param opt.itemWidth / opt.itemHeight / opt.gap 覆盖条级几何（缺省读 @property）
   */
  public setup<T extends string>(opt: {
    keys: readonly T[];
    texts: readonly string[];
    active?: T;
    onSelect: (key: T) => void;
    namePrefix?: string;
    columns?: readonly number[];
    fontSize?: number;
    itemWidth?: number;
    itemHeight?: number;
    gap?: number;
    /** 后端条目多于 prefab 静态槽时，是否按首颗页签的样式运行时克隆 */
    grow?: boolean;
  }): void {
    const { keys, texts } = opt;
    if (keys.length !== texts.length) {
      throw new Error(`TabStrip.setup: keys ${keys.length} 个、texts ${texts.length} 个，数量不一致`);
    }
    if (!keys.length) throw new Error("TabStrip.setup: 页签数为 0（至少要一颗）");
    if (keys.length > this.slots.length) {
      if (!opt.grow) {
        throw new Error(`TabStrip.setup: 需要 ${keys.length} 颗页签，prefab 只有 ${this.slots.length} 颗静态页签（请先在 prefab 里补）`);
      }
      this.growSlots(keys.length);
    }
    const width = opt.itemWidth ?? this.itemWidth;
    const height = opt.itemHeight ?? this.itemHeight;
    const gap = opt.gap ?? this.gap;
    if (width <= 0 || height <= 0) throw new Error(`TabStrip.setup: 页签尺寸非法 ${width}x${height}`);
    const selfTransform = this.getComponent(UITransform);
    if (!this.viewportWidth) this.viewportWidth = selfTransform?.contentSize.width ?? 0;
    this.selectHandler = opt.onSelect as (key: string) => void;
    this.order = keys.slice() as string[];
    this.activeTab = opt.active ?? keys[0];
    this.scrollOffset = 0;

    const columns = opt.columns;
    const total = keys.length * width + (keys.length - 1) * gap;
    const maxScroll = Math.max(0, total - this.viewportWidth);
    this.scrollable = !!opt.grow && maxScroll > 0;
    this.slotX = [];
    for (let i = 0; i < this.slots.length; i += 1) {
      const node = this.slots[i];
      if (!node || !node.isValid) continue;
      if (i >= keys.length) {
        // prefab 烘的页签比本次数据多：整块藏起来（active 切换属于逻辑，不建 UI）
        node.active = false;
        continue;
      }
      node.active = true;
      if (opt.namePrefix) node.name = `${opt.namePrefix}_tab_${keys[i]}`;
      const item = this.itemOf(node);
      item.setText(texts[i]);
      item.setDot(null);
      item.fontSize = opt.fontSize ?? this.fontSize;
      this.slotX[i] = columns && columns[i] != null ? columns[i] : -total / 2 + width / 2 + i * (width + gap);
      const transform = node.getComponent(UITransform);
      if (transform) transform.setContentSize(width, height);
      this.wireSlot(i, node);
    }
    if (selfTransform) selfTransform.setContentSize(this.scrollable ? this.viewportWidth : total, height);
    this.wireScroll();
    this.applyScroll();
    this.paint(this.activeTab as T);
  }

  /** 重画选中态（遍历槽位；两态配色在 TabItem 的 @property） */
  public paint<T extends string>(active: T): void {
    this.activeTab = active as string;
    this.order.forEach((key, i) => {
      const node = this.slots[i];
      if (!node || !node.isValid || !node.active) return;
      this.itemOf(node).setActive(key === this.activeTab);
    });
  }

  /** 取第 i 颗页签（越界 / 未启用 → null） */
  public itemAt(index: number): TabItem | null {
    const node = this.slots[index];
    if (!node || !node.isValid || !node.active) return null;
    return this.itemOf(node);
  }

  /** 取第 i 颗页签右上角的红点（`Dot` 由 `TabItem` 现取） */
  public dotAt(index: number): Dot | null {
    return this.itemAt(index)?.dot ?? null;
  }

  /** 第 i 颗页签当前的键（越界 → null） */
  public keyAt(index: number): string | null {
    return this.order[index] ?? null;
  }

  /**
   * 静态页签绑定（文案 / 顺序 / 摆位全在 prefab；代码只接业务键与回调）
   *
   * 邮件窗五枚页签永远不随数据增减，文案与顺序属于界面静态内容 —— 不再由
   * `configs/mail.ts` 传进来覆盖。槽位上的 TabItem 与 TextLabel 保持 prefab 原值。
   */
  public bindStatic<T extends string>(opt: {
    active: T;
    onSelect: (key: T) => void;
    namePrefix?: string;
  }): void {
    const keys = this.keys as T[];
    if (!keys.length) throw new Error("TabStrip.bindStatic: prefab has no baked keys");
    if (keys.length > this.slots.length) {
      throw new Error(`TabStrip.bindStatic: ${keys.length} keys but ${this.slots.length} static slots`);
    }
    this.selectHandler = opt.onSelect as (key: string) => void;
    this.order = keys.slice() as string[];
    this.activeTab = opt.active;
    for (let i = 0; i < keys.length; i += 1) {
      const node = this.slots[i];
      if (!node || !node.isValid) continue;
      node.active = true;
      if (opt.namePrefix) node.name = `${opt.namePrefix}_tab_${keys[i]}`;
      const item = this.itemOf(node);
      this.bakedTexts.set(keys[i], item.label?.string ?? "");
      item.setDot(null);
      this.wireSlot(i, node);
    }
    this.paint(opt.active);
  }

  /** prefab 上烘好的静态键顺序（顺序即槽位下标） */
  public get boundKeys(): readonly string[] {
    return this.keys;
  }

  /**
   * 取静态页签在 prefab 烘好的原文案
   *
   * 聊天 / 社交 / 任务 / 队伍这类页签会带「·N」角标：运行时只该拿 prefab 原文案去拼数字，
   * 不该再读一遍 configs 里的静态中文（那是第二真相，编辑器改 prefab 不生效）。
   */
  public bakedText(key: string): string {
    return this.bakedTexts.get(key) ?? "";
  }

  /** 按 key 写未读红点（`null` / 空串 = 没有未读，整块藏起来） */
  public setDot<T extends string>(key: T, text: string | null): void {
    const index = this.order.indexOf(key);
    if (index < 0) return;
    this.itemAt(index)?.setDot(text);
  }

  /** 清空全部红点（切频道 / 重进时调） */
  public clearDots(): void {
    this.order.forEach((_key, i) => this.itemAt(i)?.setDot(null));
  }

  /** 当前选中键 */
  public get active(): string {
    return this.activeTab;
  }

  /** 页签数（= 当前 keys 长度） */
  public get count(): number {
    return this.order.length;
  }

  /** 数据比 prefab 静态槽多时，按第一颗页签克隆同款槽位（不改 prefab、不改样式） */
  private growSlots(count: number): void {
    const template = this.slots.find((node) => node && node.isValid);
    const parent = template?.parent;
    if (!template || !parent) throw new Error("TabStrip.growSlots: 没有可用的静态页签模板");
    while (this.slots.length < count) {
      const clone = instantiate(template);
      clone.name = `${template.name}_clone_${this.slots.length}`;
      clone.active = true;
      const wired = clone as Node & { __tabStripWired?: boolean };
      wired.__tabStripWired = false;
      parent.addChild(clone);
      clone.setSiblingIndex(this.slots.length);
      this.slots.push(clone);
    }
  }

  /** 横向滚动只在动态增长溢出时挂一次；拖拽改偏移，不改页签样式与点击语义 */
  private wireScroll(): void {
    if (this.scrollWired) return;
    this.scrollWired = true;
    this.node.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      if (!this.scrollable) return;
      const total = this.slotX.length > 0
        ? Math.max(...this.slotX) - Math.min(...this.slotX) + (this.itemWidth || 0)
        : 0;
      const maxScroll = Math.max(0, total - this.viewportWidth);
      this.scrollOffset = Math.max(0, Math.min(maxScroll, this.scrollOffset - event.getDelta().x));
      this.applyScroll();
    }, this);
  }

  /** 把缓存的槽位 x 减去滚动偏移后写回；静态页签（scrollable=false）偏移恒为 0 */
  private applyScroll(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const node = this.slots[i];
      if (!node || !node.isValid || !node.active || this.slotX[i] == null) continue;
      node.setPosition(this.slotX[i] - this.scrollOffset, 0, 0);
    }
  }

  /** 取（并缓存）槽位上的页签组件；缺组件 = prefab 配错，立刻抛错暴露 */
  private itemOf(node: Node): TabItem {
    const cached = this.items.get(node);
    if (cached && cached.isValid) return cached;
    const item = node.getComponent(TabItem);
    if (!item) throw new Error(`TabStrip: 槽位 ${node.name} 上没有 TabItem 组件（prefab 被改坏了？）`);
    this.items.set(node, item);
    return item;
  }

  /**
   * 给槽位登记点击转发（**每个槽位只登记一次**）
   *
   * 不能每次 `setup()` 都 `on(TOUCH_END)` 再 `off()` 重来：点击音是
   * `SoundManager.bindClick()` 挂在同一个事件上的，`off` 会连它一起摘掉，而
   * `bindClick` 内部有 `clickBound` 去重集合 —— 摘掉之后再也绑不回去（表现是
   * 「页签点着不响」）。所以这里登记一个**稳定的转发闭包**，靠 `this.order` /
   * `this.selectHandler` 在调用时才取值。
   */
  private wireSlot(index: number, node: Node): void {
    const wired = node as Node & { __tabStripWired?: boolean };
    if (wired.__tabStripWired) return;
    wired.__tabStripWired = true;
    this.itemOf(node).onTap(() => {
      const key = this.order[index];
      if (key && this.selectHandler) this.selectHandler(key);
    });
    SoundManager.bindClick(node);
    blockClickThrough(node);
  }
}
