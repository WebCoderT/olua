import { _decorator, Component, Node, Prefab, UITransform, instantiate } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import Dot from "../common/Dot";
import TabItem from "./TabItem";

const { ccclass, property } = _decorator;

/**
 * 页签条组件（#1417 起；#1681 改成「槽位来自 prefab」）
 *
 * 骨架本体是 `ui/prefabs/lib/TabBar.prefab`：根（本组件 + UITransform）+ **6 颗烘好的页签**
 * （每颗是 `TabItem.prefab` 的嵌套实例，自带 `TextLabel` 与 `Dot`）。所以编辑器里能看见整条
 * 是什么样 —— #1681 之前这份 prefab 只是 7 个对象的空骨架，页签全靠 `build()` 运行时
 * instantiate，编辑器里一片空白，改版式只能靠想象。
 *
 * ## 文案为什么不在 prefab 里
 *
 * 各窗页签数（2~6）与文案都不同，而**嵌套实例里第三层的文字改不动**（#1676 实测：宿主 →
 * 实例 → 实例内文字 = 穿透两层，`localID` 不可靠）。所以文案与选中语义一律由调用方
 * `setup({keys, texts, active, onSelect})` 运行时给，prefab 里只烘占位文案「页签」。
 * 这与列表行是同一套口径：**结构与样式进 prefab，数据进运行时**。
 *
 * ## 几何
 *
 * 条级几何只有三个数：`itemWidth` / `itemHeight` / `gap`。单颗的配色 / 圆角 / 字号在
 * `TabItem.prefab`（改那一份即全部页签生效）。各窗尺寸不同（96×32 四窗、84×30 报告、
 * 84×26 邮件、105×24 衣柜两窗），所以由**实例 override 那三个数**，本组件在 `setup()`
 * 里把尺寸写到每颗页签上 —— 视觉零回归，而款式仍是一个来源。
 *
 * 由 Game 场景的 `Game.tabStripPrefab` 静态注入（DialogFrame / ToneButton 同款）。
 */
@ccclass("TabStrip")
export default class TabStrip extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    TabStrip.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return TabStrip.prefab;
  }

  /** 页签间距 */
  @property
  public gap: number = 6;
  /** 单颗页签宽（缺省 = 邮件窗基准 84；各窗按需 override） */
  @property
  public itemWidth: number = 84;
  /** 单颗页签高（缺省 = 邮件窗基准 26） */
  @property
  public itemHeight: number = 26;
  /** 页签字号（缺省 = 邮件窗基准 12；四窗用 14、衣柜两窗用 11，由实例 override） */
  @property
  public fontSize: number = 12;
  /** prefab 里烘好的页签槽位（从左到右；数量 = 上限，超出才 instantiate 补） */
  @property({ type: [Node] })
  public slots: Node[] = [];
  /** 槽位不够时的补充模板（`TabItem.prefab`；缺 = 该窗页签数超上限，setup 时抛错暴露） */
  @property({ type: Prefab })
  public tabItemPrefab: Prefab | null = null;

  /** 槽位 → 页签组件（按槽位缓存，setup 可重复调用） */
  private items = new Map<Node, TabItem>();
  /** 当前页签键顺序（下标 = 槽位下标） */
  private order: string[] = [];
  /** 当前选中键 */
  private activeTab = "";
  /** 本次 setup 的选中回调（槽位只登记一次稳定的转发闭包，见 `wireSlot`） */
  private selectHandler: ((key: string) => void) | null = null;
  /** 运行期为「超出槽位数」补出来的节点（下次 setup 先清掉） */
  private extras: Node[] = [];

  /**
   * 按给定页签建条内容（可重复调用：先复位旧项再重建，切换文案计数后重建即全量刷新）
   *
   * @param opt.keys 页签键（顺序即页签顺序）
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
  }): void {
    const { keys, texts } = opt;
    if (keys.length !== texts.length) {
      throw new Error(`TabStrip.setup: keys ${keys.length} 个、texts ${texts.length} 个，数量不一致`);
    }
    if (!keys.length) throw new Error("TabStrip.setup: 页签数为 0（至少要一颗）");
    const width = opt.itemWidth ?? this.itemWidth;
    const height = opt.itemHeight ?? this.itemHeight;
    const gap = opt.gap ?? this.gap;
    if (width <= 0 || height <= 0) throw new Error(`TabStrip.setup: 页签尺寸非法 ${width}x${height}`);
    this.selectHandler = opt.onSelect as (key: string) => void;
    this.order = keys.slice() as string[];
    this.activeTab = opt.active ?? keys[0];
    this.pruneExtras();
    this.ensureSlots(keys.length);

    const columns = opt.columns;
    const total = keys.length * width + (keys.length - 1) * gap;
    for (let i = 0; i < this.slots.length; i += 1) {
      const node = this.slots[i];
      if (!node || !node.isValid) continue;
      if (i >= keys.length) {
        // 多余的槽位整块藏起来：留着 active 会吃掉点击（页签行居中排布，右边的空槽位
        // 正好压在右侧同排的按钮上，能挡住「一键领取」）
        node.active = false;
        continue;
      }
      node.active = true;
      if (opt.namePrefix) node.name = `${opt.namePrefix}_tab_${keys[i]}`;
      const item = this.itemOf(node);
      item.setText(texts[i]);
      item.setDot(null);
      item.fontSize = opt.fontSize ?? this.fontSize;
      const x = columns && columns[i] != null ? columns[i] : -total / 2 + width / 2 + i * (width + gap);
      node.setPosition(x, 0, 0);
      const transform = node.getComponent(UITransform);
      if (transform) transform.setContentSize(width, height);
      this.wireSlot(i, node);
    }
    const self = this.getComponent(UITransform);
    if (self) self.setContentSize(total, height);
    this.paint(this.activeTab as T);
  }

  /**
   * 旧口径入口（#1417 的 `build()`；衣柜两窗与排行榜仍在调）
   *
   * 差别只有一处：单颗尺寸取 `tabItemPrefab` 的 UITransform，而不是本组件的 `itemWidth`
   * —— 那几窗的页签是 105×24 / 96×32，几何在各自 `layout.tabs` 里，条根按 columns 中点摆位。
   * 语义等价于 `setup()`，保留这个名字只是不想让调用点跟着改（#1681 收口时已确认摆位结果不变）。
   */
  public build<T extends string>(opt: {
    tabs: readonly T[];
    texts: readonly string[];
    namePrefix: string;
    onSelect: (tab: T) => void;
    active?: T;
  }): void {
    if (!this.tabItemPrefab) {
      throw new Error("TabStrip.build: 本 prefab 未引用 TabItem.prefab（槽位数不够时需要它补页签）");
    }
    const itemSize = this.tabItemPrefab.data.getComponent(UITransform)?.contentSize;
    if (!itemSize || itemSize.width <= 0 || itemSize.height <= 0) {
      throw new Error("TabItem.prefab 缺 UITransform 或尺寸为 0：页签条无法排布（#1422）");
    }
    this.setup({
      keys: opt.tabs,
      texts: opt.texts,
      active: opt.active,
      onSelect: opt.onSelect,
      namePrefix: opt.namePrefix,
      itemWidth: itemSize.width,
      itemHeight: itemSize.height,
    });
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

  /** 槽位不够就从 tabItemPrefab 补（只补差额，多出来的留到下次复用） */
  private ensureSlots(need: number): void {
    while (this.slots.length < need) {
      if (!this.tabItemPrefab) {
        throw new Error(`TabStrip.setup: 需要 ${need} 颗页签、prefab 只有 ${this.slots.length} 个槽位，且未引用 TabItem.prefab`);
      }
      const node = instantiate(this.tabItemPrefab);
      node.name = `tab_${this.slots.length}`;
      this.node.addChild(node);
      this.slots.push(node);
      this.extras.push(node);
    }
  }

  /** 清掉上次 setup 补出来的槽位（避免越攒越多） */
  private pruneExtras(): void {
    if (!this.extras.length) return;
    const gone = this.extras;
    this.extras = [];
    this.slots = this.slots.filter((node) => gone.indexOf(node) < 0);
    for (const node of gone) {
      this.items.delete(node);
      if (node.isValid) node.destroy();
    }
  }

  /** 取（并缓存）槽位上的页签组件；缺组件 = prefab 配错，立刻抛错暴露 */
  private itemOf(node: Node): TabItem {
    const cached = this.items.get(node);
    if (cached && cached.isValid) return cached;
    const item = node.getComponent(TabItem);
    if (!item) throw new Error(`TabStrip: 槽位 ${node.name} 上没有 TabItem 组件（TabBar.prefab 被改坏了？）`);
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
