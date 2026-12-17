import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 底部栏的固定外观（#1813：底部栏 prefab 填满，门面只传数据 / 事件）
 *
 * 结构只有一份在 `ui/prefabs/hud/BottomBar.prefab`：底衬 + 两条竖分隔线 +
 * 六颗功能按钮 + 独立设置按钮 + 经验条 + 血球 / 蓝球 + 五格快捷键 + 挂机开关 +
 * 六颗成长入口，**全部是 prefab 里的嵌套实例**（生成器 `gen-bottom-bar-prefab.cjs` 是唯一来源）。
 *
 * 本组件挂在 prefab 根节点上，用 `@property` 集中持有所有子件节点（#1795：跨 prefab
 * 拿组件要靠 Node，@property 直接指实例内部组件会断链）。门面 `BottomBar` 实例化 prefab
 * 后拿到本组件，只做两件事：给各子件的 View 传数据、绑点击 / 键盘事件 —— 不再 `new`
 * 任何节点、不再 `instantiate` 子 prefab、不再改尺寸 / 位置 / 颜色。
 *
 * 节点数组按配置顺序（`configs/bottomNav.bottomNavItems` 去掉 settings = 6、
 * 成长线入口 6 颗（#1839 稿 .nav-sub + 军阶；kind/文字真相源 = prefab 序列化，#1911 起 configs 不再存 entries）、快捷键固定 10 格），改数量要同步生成器。
 */
@ccclass("BottomBarView")
export default class BottomBarView extends Component {
  /** 六颗主功能按钮（顺序 = bottomNavItems 去掉 settings） */
  @property({ type: [Node] })
  public navButtons: Node[] = [];
  /** 独立的「设置」按钮 */
  @property({ type: Node })
  public settingsButton: Node | null = null;
  /** 经验条行 */
  @property({ type: Node })
  public expBar: Node | null = null;
  /** 血球 */
  @property({ type: Node })
  public hpOrb: Node | null = null;
  /** 蓝球 */
  @property({ type: Node })
  public mpOrb: Node | null = null;
  /** 十格技能快捷键（#1839 稿） */
  @property({ type: [Node] })
  public shortcutSlots: Node[] = [];
  /** 快捷键栏锚点（引导「打怪」那一步指这里 —— 怪会跑，画个洞没意义） */
  @property({ type: Node })
  public shortcutBar: Node | null = null;
  /** 挂机开关 */
  @property({ type: Node })
  public autoFight: Node | null = null;
  /**
   * 成长线入口（#2230 起整体移入角色信息弹窗 entries 容器，底栏不再绑定）。
   * prefab 里的 GrowthEntries 容器保留但 `_active = false`，引用字段留着兼容既有序列化，
   * isComplete / 代码接线都不再依赖它。
   */
  @property({ type: [Node] })
  public growthEntries: Node[] = [];

  /** 缺件判据：任一必需零件没绑就不许半残打开 */
  public isComplete(): boolean {
    return this.navButtons.length === 6 && Boolean(this.settingsButton && this.expBar && this.hpOrb && this.mpOrb && this.autoFight && this.shortcutBar)
      && this.shortcutSlots.length === 10;
  }
}
