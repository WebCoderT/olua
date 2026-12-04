import { _decorator, Component, instantiate, Node, Prefab } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import MapTeleportGrid, { type MapGroupData } from "./MapTeleportGrid";
import MapTeleportGroupTitle from "./MapTeleportGroupTitle";

const { ccclass, property } = _decorator;

export type { MapCellData, MapGroupData } from "./MapTeleportGrid";

/**
 * 大陆传送官 prefab 的节点名契约（#1865 内联，原 configs/layout/dialogs/world.ts mapTeleportDialogPrefab）
 *
 * 结构在 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，内容件是三份共用 prefab
 * （`MapTeleportGroupTitle` / `MapTeleportGrid` / `MapTeleportCell`，由本组件的两份
 * 分组级 `@property({type: Prefab})` + 网格组件自己的 `cellPrefab` 承载，编辑器里可见可跳）。
 * 这里登记**固定节点名**：单测按它解析 prefab，组件按名字在 content 里取分组。
 *
 * ## 命名规则（`MapTeleportBody.render` 按它找节点）
 *
 * - 内容区里的分组：`map_group_title_<type>` / `map_grid_<type>`（`type` = 服务端地图类型码）
 *   —— 两个都是共用 prefab 的**实例**（`_name` override 定名）；网格是实例，所以
 *   朝向 / 行配置 / 间距 / 单元格只有 `MapTeleportGrid.prefab` 一份，改一次三组同时变
 * - 内容区里的格子：`map_cell_<mapId>`（`MapTeleportCell.prefab` 的实例，生成器按快照定名，
 *   挂在**网格实例的 `mountedChildren`** 上 —— 展开时由引擎挂回网格节点）
 * - 下面 `button` / `level` / `buttonLocked` / `levelLocked` / `titleText` 是**内容件 prefab
 *   内部**的节点名：`MapTeleportCell` / `MapTeleportGroupTitle` 两个组件在生成器里按它们绑定，
 *   运行时 `MapTeleportBody` 只调组件的 `setTitle` / `MapTeleportGrid.setCells`，
 *   `MapTeleportGrid` 再调格子的 `setData` —— 谁都不按名字翻别人的子件
 *
 * 增删改名都要同步这里 —— 守点 `client/tools/test-shell-dialog-prefabs.cjs` 按它逐项断言。
 */
export const mapTeleportDialogPrefab = {
  name: "MapTeleportDialog",
  nodes: {
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    scroll: "map_teleport_scroll",
    content: "map_teleport_content",
    /** 分组标题与网格（都是实例）的前缀；运行时拼 `<前缀>_<type>` 取名 */
    groupTitle: "map_group_title",
    grid: "map_grid",
    /** 分组标题里的文字节点（在 `MapTeleportGroupTitle.prefab` 内部，由组件持有） */
    titleText: "map_group_title_text",
    /** 地图格（实例）的名字前缀；运行时拼 `map_cell_<mapId>` */
    cell: "map_cell",
    /**
     * 地图格内的四个子件（两态各一套，运行时只切 `active`）
     *
     * 锁定态**不做代码压暗**（#1788：那等于代码决定效果），
     * 而是 prefab 里预置一套 disabled 档按钮 + 警告色等级行，切过去即可。
     */
    button: "map_button",
    level: "map_level",
    buttonLocked: "map_button_locked",
    levelLocked: "map_level_locked",
    /** 当前所在地图态（稿 35：金键 + 键内「当前」角标） */
    buttonCurrent: "map_button_current",
    badgeCurrent: "map_current_badge",
  },
};

/**
 * 从 `<分组前缀>_<type>` 的节点名里取回分组 type（不是分组节点就返回 null）
 *
 * 前缀只有 `mapTeleportDialogPrefab.nodes` 一份来源（`map_group_title` / `map_grid`），
 * 这里不另写字符串。
 */
function groupTypeOf(name: string, nodes: { groupTitle: string; grid: string }): string | null {
  for (const prefix of [nodes.groupTitle, nodes.grid]) {
    if (name.startsWith(`${prefix}_`)) return name.slice(prefix.length + 1);
  }
  return null;
}

/**
 * 大陆传送官**本体**组件（#1582 批 2b；#1788 prefab 是唯一实现；#1793 内容件全实例化）
 *
 * 本体是 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，由 Game 场景的
 * `Game.mapTeleportDialogPrefab` 静态注入。外壳仍由 `GameUiHelper.createDialog` 复用
 * `DialogFrame.prefab` —— 这里只承载外壳**里面**的内容层。
 *
 * ## prefab 里有什么
 *
 * - `map_teleport_content` 下按服务端分组顺序铺好：每组「标题实例 + 网格实例」，
 *   格子实例挂在网格实例的 `mountedChildren` 上（数据来自配置快照，生成器铺的）；
 * - 三件都是**共用 prefab 的实例**：`MapTeleportGroupTitle` / `MapTeleportGrid` /
 *   `MapTeleportCell`（路径与根组件登记在 `tools/lib/map-teleport-parts.cjs`）。
 *   所以「网格怎么排」只有 `MapTeleportGrid.prefab` 一份定义 —— 改一次三组同时变。
 *
 * ## 这个组件只做两件事
 *
 * 1. 按分组把数据交给两个组件：`MapTeleportGroupTitle.setTitle()` / `MapTeleportGrid.setCells()`；
 *    哪组没有图就把「标题 + 网格」一起隐藏；
 * 2. 数据里有 prefab 还没铺过的分组时，用两份 `Prefab` 字段实例化兜底 + warn。
 *
 * **不碰格子、不写位置/尺寸/颜色** —— 格子的复用与两态在 `MapTeleportGrid` /
 * `MapTeleportCell` 里，外观在 prefab 里（`tools/audit-dialog-static.cjs` 的
 * `TELEPORT_STYLE_FREE` 守点会拦住写回去的代码）。
 */
@ccclass("MapTeleportBody")
export default class MapTeleportBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MapTeleportBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return MapTeleportBody.prefab;
  }

  /** 滚动视口（Mask + ScrollView；拦穿透在 onLoad 里接） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 内容容器（顶对齐、纵向 Layout；分组标题与网格都挂在这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 分组标题（`ui/prefabs/dialogs/MapTeleportGroupTitle.prefab`；内容区里已摆好实例） */
  @property({ type: Prefab })
  public groupTitlePrefab: Prefab | null = null;
  /** 网格（`MapTeleportGrid.prefab`；内容区里已摆好实例，缺分组时按它补） */
  @property({ type: Prefab })
  public gridPrefab: Prefab | null = null;

  protected onLoad() {
    // 滚动区的拖动与点选只在 touch 通道；鼠标通道补一次拦截，区内点击不穿透到世界
    // （旧工厂 UiHelper.createScrollView 同款；prefab 里放不了这行代码，只能在这里接）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个就不打开，避免半残 prefab 露出半张弹窗） */
  public isComplete(): boolean {
    return !!(this.scroll && this.content && this.groupTitlePrefab && this.gridPrefab);
  }

  /**
   * 按数据刷新内容
   *
   * 只写「哪个组件显示哪份数据」：分组名交给 `MapTeleportGroupTitle`，整组格子交给
   * `MapTeleportGrid`（它自己复用 / 补 / 隐藏子节点）。节点从 prefab 里取
   * （按 `<容器名>_<type>`），缺才用对应的 prefab 实例化兜底。
   *
   * 开头先把 prefab 里铺过的组**整组收掉**，再按数据开：数据里没有的分组（运营删光了某类图 /
   * 老 prefab 多铺了一组）不该顶着预置的格子留在屏幕上 —— 下面只对「数据里有的组」赋 active，
   * 没人提到的组不会有人关它。
   *
   * @param groups 已按服务端分组顺序排好的分组（空组会被隐藏）
   */
  public render(groups: MapGroupData[]): void {
    const content = this.content;
    if (!content) return;
    const nodes = mapTeleportDialogPrefab.nodes;
    const shown = new Set(groups.filter((group) => group.cells.length > 0).map((group) => group.type));
    // 先按数据把 prefab 里铺过的组收掉（`slice()` 快照：遍历中不改 children 本身）
    for (const child of content.children.slice()) {
      const type = groupTypeOf(child.name, nodes);
      if (type !== null) child.active = shown.has(type);
    }
    for (const group of groups) {
      const show = group.cells.length > 0;
      let title = content.getChildByName(`${nodes.groupTitle}_${group.type}`);
      let grid = content.getChildByName(`${nodes.grid}_${group.type}`);
      if (show && !title) title = this.mount(content, this.groupTitlePrefab, `${nodes.groupTitle}_${group.type}`);
      if (show && !grid) grid = this.mount(content, this.gridPrefab, `${nodes.grid}_${group.type}`);
      if (title) {
        title.active = show;
        // 文案走标题 prefab 根组件的 props（实例内部的 TextLabel 是第二层，改不进去）
        title.getComponent(MapTeleportGroupTitle)?.setTitle(group.label);
      }
      if (!grid) continue;
      grid.active = show;
      if (show) grid.getComponent(MapTeleportGrid)?.setCells(group.cells);
    }
  }

  /**
   * 用共用 prefab 实例化一份并挂到父节点
   *
   * 只在「数据里有 prefab 还没铺过的分组」时走到（运营加了图 / 加了分组类型但没重跑生成器）：
   * 补出来的效果与重跑生成器一致，但会 warn —— 编辑器里看不到它，只有运行时才补。
   */
  private mount(parent: Node, prefab: Prefab | null, name: string): Node | null {
    if (!prefab) {
      console.warn(`MapTeleportDialog: 缺「${name}」的 prefab 引用，补不出来 —— 重跑 client/tools/gen-shell-dialog-prefabs.cjs`);
      return null;
    }
    const node = instantiate(prefab);
    node.name = name;
    parent.addChild(node);
    console.warn(`MapTeleportDialog: prefab 里没有「${name}」，已用 ${prefab.name} 实例化兜底 —— 请重跑 client/tools/gen-shell-dialog-prefabs.cjs 把真实内容铺进来`);
    return node;
  }
}
