import { _decorator, Component, Node, Prefab, UITransform, instantiate } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import TabItem from "./TabItem";

const { ccclass, property } = _decorator;

/**
 * 页签条骨架组件（#1417，WardrobeFrame「骨架 prefab + 代码填内容」先例的延续）
 *
 * 骨架本体是 `ui/prefabs/dialogs/TabStrip.prefab`：根节点只挂本组件 + UITransform。
 * **页签项不在 prefab 里**（各弹窗页签数不同：总览两颗、多页弹窗 2~6 颗），由调用方
 * `build()` 按数量 instantiate `tabItemPrefab`（#1422 起指向 `ui/prefabs/lib/TabItem.prefab`
 * —— 单颗页签的样式全在 TabItem 的 @property，编辑器里改那个 prefab 即全部页签生效）。
 * 本组件只剩条级几何：页签间距 gap + 引用；文案与选中语义由调用方给，零业务假设。
 *
 * 由 Game 场景的 `Game.tabStripPrefab` 静态注入（DialogFrame / WardrobeFrame 同款，
 * 不走 resources.load）。
 *
 * 推广路径：先在称号总览弹窗验证（#1417 用户拍板「看效果再推广」），
 * 元神总览与六个多页弹窗暂走 tab-kit 的代码路径。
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

  /** 页签间距（单颗尺寸归 TabItem 的 UITransform，编辑器里拖） */
  @property
  public gap: number = 6;
  /** 单颗页签 prefab（TabStrip.prefab 里引用；缺 = 场景配置错误，build 时抛错暴露） */
  @property({ type: Prefab })
  public tabItemPrefab: Prefab | null = null;

  /** build 时记下的页签项（paint 重画选中态用；泛型在类字段上擦除为 string） */
  private items = new Map<string, TabItem>();
  private itemTabs: readonly string[] = [];
  private activeTab = "";

  /**
   * 按给定页签建条内容（可重复调用：先清空旧项再建，切换文案计数后重建即全量刷新）
   *
   * 单颗尺寸读自 TabItem 的 UITransform（编辑器里拖那个 prefab 的尺寸框即改）；
   * 缺省排布 = 条内居中等距（与 ui.css .tabs 的 justify-content:center 同口径），
   * 调用方只需把本条根节点摆到位。
   */
  public build<T extends string>(options: {
    tabs: readonly T[];
    texts: readonly string[];
    namePrefix: string;
    onSelect: (tab: T) => void;
  }): void {
    const { tabs, texts, namePrefix, onSelect } = options;
    if (!this.tabItemPrefab) {
      throw new Error("TabStrip.prefab 未引用 TabItem.prefab：请在编辑器里给 TabStrip 组件的 tabItemPrefab 字段绑定（#1422）");
    }
    const itemSize = this.tabItemPrefab.data.getComponent(UITransform)?.contentSize;
    if (!itemSize || itemSize.width <= 0 || itemSize.height <= 0) {
      throw new Error("TabItem.prefab 缺 UITransform 或尺寸为 0：页签条无法排布（#1422）");
    }
    this.node.destroyAllChildren();
    this.items.clear();
    this.itemTabs = tabs as readonly string[];
    const step = itemSize.width + this.gap;
    const total = tabs.length * itemSize.width + (tabs.length - 1) * this.gap;
    tabs.forEach((tab, index) => {
      const node = instantiate(this.tabItemPrefab!);
      node.name = `${namePrefix}_tab_${tab}`;
      node.setPosition(-total / 2 + itemSize.width / 2 + index * step, 0, 0);
      const item = node.getComponent(TabItem)!;
      item.setText(texts[index]);
      node.on(Node.EventType.TOUCH_END, () => onSelect(tab));
      // 点击音（#685）：页签也是按钮，与 tab-kit 的代码路径同一处约定
      SoundManager.bindClick(node);
      blockClickThrough(node);
      this.node.addChild(node);
      this.items.set(tab, item);
    });
    // 条根的内容尺寸随项数走（左栏布局按内容宽对齐用；根节点摆位由调用方给）
    this.getComponent(UITransform)!.setContentSize(total, itemSize.height);
  }

  /** 重画选中态（遍历子 TabItem；两态配色在 TabItem 的 @property） */
  public paint<T extends string>(active: T): void {
    this.activeTab = active as string;
    this.itemTabs.forEach((tab) => {
      const item = this.items.get(tab);
      if (item && item.node.isValid) item.setActive(tab === this.activeTab);
    });
  }
}
