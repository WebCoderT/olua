import { _decorator, Component, Node, Prefab, isValid } from "cc";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import TabItem from "./TabItem";

const { ccclass, property } = _decorator;

/**
 * 页签条组件库零件（`lib/Tab.prefab` 的组件）
 *
 * 一条页签栏 = 空锚点根节点（UITransform + 横向 Layout）+ 本组件；单颗页签是
 * `lib/TabItem.prefab`（内含 PrimaryButton 按钮），由 `itemPrefab` 引用，运行时按数据实例化。
 * 这就是「Web 组件库」式引用：尺寸 / 配色 / 字号全烘在 prefab，要改就在 prefab 里改或写 override。
 *
 * TS 只做逻辑：按数据建/复用页签、写动态文案、切选中态（选中 255 / 未选中透明度 140）、写红点、绑点击；
 * 不写几何 / 字号 / 颜色，不 new Node，不实例化非 prefab 模板。
 */
@ccclass("TabView")
export default class Tab extends Component {
  /** 单颗页签 prefab（`lib/TabItem.prefab`；Inspector 可见，运行时按数据 instantiate N 份） */
  @property({ type: Prefab })
  public itemPrefab: Prefab | null = null;

  /** 当前页签实例（顺序 = setup 的 keys 顺序） */
  private items: TabItem[] = [];
  /** 当前业务键顺序 */
  private order: string[] = [];
  /** 当前选中键 */
  private activeKey = "";
  /** 本次 setup 的选中回调 */
  private selectHandler: ((key: string) => void) | null = null;

  public isComplete(): boolean {
    return !!this.itemPrefab;
  }

  /**
   * 按数据铺页签（可重复调用；数量变化才重建，否则只刷新文字 / 选中态）
   *
   * @param opt.keys 业务键（顺序即页签顺序）
   * @param opt.texts 每颗文案（长度须与 keys 一致）
   * @param opt.active 选中键（缺省 = 第一颗）
   * @param opt.onSelect 点击回调（收到 key）
   */
  public setup<T extends string>(opt: {
    keys: readonly T[];
    texts: readonly string[];
    active?: T;
    onSelect: (key: T) => void;
  }): void {
    const { keys, texts } = opt;
    if (keys.length !== texts.length) {
      throw new Error(`Tab.setup: keys ${keys.length} 个、texts ${texts.length} 个，数量不一致`);
    }
    if (!keys.length) throw new Error("Tab.setup: 页签数为 0（至少要一颗）");
    if (!this.itemPrefab) throw new Error("Tab.setup: itemPrefab 未绑定");

    this.selectHandler = opt.onSelect as (key: string) => void;
    this.order = keys.slice() as string[];
    this.activeKey = opt.active ?? keys[0];

    this.ensureItems(keys.length);
    this.items.forEach((item, i) => {
      item.setText(texts[i]);
      item.setActive(keys[i] === this.activeKey);
      this.wireItem(item, i);
    });
  }

  /**
   * 使用 prefab 里已经挂好的固定子页签（编辑器直接把 TabItem 实例放进 Tab 根节点下）
   *
   * 与 setup 的差别：不实例化 itemPrefab、不写文案（文案以 prefab 为准），
   * 只按子节点顺序认领既有 TabItem，接点击并刷新选中态。
   *
   * @param opt.keys 业务键（顺序 = 根节点下 TabItem 子节点顺序）
   * @param opt.active 选中键（缺省 = 第一颗）
   * @param opt.onSelect 点击回调（收到 key）
   */
  public setupMounted<T extends string>(opt: {
    keys: readonly T[];
    active?: T;
    onSelect: (key: T) => void;
  }): void {
    const { keys } = opt;
    if (!keys.length) throw new Error("Tab.setupMounted: 页签数为 0（至少要一颗）");
    const items = this.node.children
      .map((child) => child.getComponent(TabItem))
      .filter((item): item is TabItem => item != null);
    if (items.length !== keys.length) {
      throw new Error(`Tab.setupMounted: 已挂 TabItem ${items.length} 颗、keys ${keys.length} 个，数量不一致`);
    }
    this.selectHandler = opt.onSelect as (key: string) => void;
    this.order = keys.slice() as string[];
    this.activeKey = opt.active ?? keys[0];
    this.items = items;
    this.items.forEach((item, i) => {
      item.setActive(this.order[i] === this.activeKey);
      this.wireItem(item, i);
    });
  }

  /** 点击只绑一次：回调按槽位现取当前 key，重复 setup 不重复注册事件 */
  private wireItem(item: TabItem, index: number): void {
    const wired = item.node as Node & { __tabViewWired?: boolean };
    if (wired.__tabViewWired) return;
    wired.__tabViewWired = true;
    item.onTap(() => {
      const key = this.order[index];
      if (key && this.selectHandler) this.selectHandler(key);
    }, this);
  }

  /** 重画选中态（只切不透明度 255 / 140，不重建） */
  public paint<T extends string>(active: T): void {
    this.activeKey = active as string;
    this.items.forEach((item, i) => item.setActive(this.order[i] === this.activeKey));
  }

  /** 按 key 写红点（null / 空串 = 隐藏） */
  public setDot<T extends string>(key: T, text: string | null): void {
    const index = this.order.indexOf(key);
    if (index >= 0) this.items[index]?.setDot(text);
  }

  /** 当前选中键 */
  public get active(): string {
    return this.activeKey;
  }

  /** 当前页签数 */
  public get count(): number {
    return this.order.length;
  }

  /** 数量变化才重建页签实例（翻页 / 切池复用同一批） */
  private ensureItems(count: number): void {
    if (this.items.length === count && this.items.every((item) => isValid(item.node))) return;
    this.items.forEach((item) => {
      if (isValid(item.node)) item.node.destroy();
    });
    const prefab = this.itemPrefab!;
    this.items = Array.from({ length: count }, () => {
      const node = mountPrefab(prefab);
      const item = node.getComponent(TabItem);
      if (!item || !item.isComplete()) {
        node.destroy();
        throw new Error("Tab: itemPrefab 缺 TabItem 组件或 ToneButton 图片底 / Label 子件");
      }
      this.node.addChild(node);
      return item;
    });
  }
}
