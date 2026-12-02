import { _decorator, Component, instantiate, Node, Prefab } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import ToneButton from "../common/ToneButton";
import MapTeleportCell from "./MapTeleportCell";
import MapTeleportGroupTitle from "./MapTeleportGroupTitle";
import { mapTeleportDialogPrefab } from "../../../configs/layout/dialogs/world";

const { ccclass, property } = _decorator;

/** 一个地图格子要显示的数据（文案 / 等级 / 是否锁定 / 点下去做什么） */
export interface MapCellData {
  mapId: string;
  /** 地图名（按钮文案） */
  label: string;
  /** 等级行文案（「Lv.N」或「不限」，由调用方按快照拼好） */
  levelText: string;
  /** 没达到等级：切到 prefab 预置的锁定态（暗底按钮 + 警告色等级行） */
  locked: boolean;
  /** 点下去做什么（发传送 / 提示差多少级），由弹窗决定 */
  onTap(): void;
}

/** 一个分组：类型码 + 标题 + 该组的地图格 */
export interface MapGroupData {
  type: string;
  label: string;
  cells: MapCellData[];
}

/**
 * 大陆传送官**本体**组件（#1582 批 2b；#1788 改成「prefab 是唯一实现」；#1791 内容件 prefab 化）
 *
 * 本体是 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，由 Game 场景的
 * `Game.mapTeleportDialogPrefab` 静态注入。外壳仍由 `GameUiHelper.createDialog` 复用
 * `DialogFrame.prefab` —— 这里只承载外壳**里面**的内容层。
 *
 * ## prefab 里有什么
 *
 * - `map_teleport_content` 下按服务端分组顺序铺好：3 个分组标题 + 3 个网格 + 8 个地图格
 *   （数据来自配置快照，生成器铺的；打开 prefab 就是一张能看的弹窗）；
 * - 分组标题与地图格是**共用 prefab 的实例**（`groupTitlePrefab` / `cellPrefab`），
 *   名字由生成器写的 `_name` override 定成 `map_group_title_<type>` / `map_cell_<mapId>`；
 * - 网格是**普通节点**（实例没有 `_children`，当不了格子的父容器），构造与 `gridPrefab`
 *   共用 `tools/lib/map-teleport-parts.cjs` 的 `addMapGrid()`；
 * - 每个地图格有**两态**：`map_button` / `map_level`（常态）与
 *   `map_button_locked` / `map_level_locked`（锁定态，prefab 里 inactive）。
 *
 * ## 这个组件只做三件事
 *
 * 1. 把数据写进节点：按钮文案、等级文案、分组标题、`active`（哪一态、哪些格子有图）；
 * 2. 把点击转发出去（`MapCellData.onTap`，业务在弹窗里）；
 * 3. 数据里有 prefab 还没铺过的分组 / 地图时，用三个 `Prefab` 字段实例化兜底 + warn。
 *
 * **不写位置、不写尺寸、不画图、不改颜色** —— 那些都在 prefab 里
 * （`tools/audit-dialog-static.cjs` 的 `TELEPORT_STYLE_FREE` 守点会拦住写回去的代码）。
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
  /** 网格容器（`MapTeleportGrid.prefab`；只在「出现 prefab 没铺过的分组」时实例化） */
  @property({ type: Prefab })
  public gridPrefab: Prefab | null = null;
  /** 地图格（`MapTeleportCell.prefab`；网格里已摆好实例，多出来的图用它实例化） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;

  /** 每个格子当前的数据（节点复用，点击时按节点取回来） */
  private cells = new Map<Node, MapCellData>();
  /** 已经接过点击的格子（复用的节点不能重复 `onTap`，否则点一次发两次传送） */
  private tapped = new Set<Node>();

  protected onLoad() {
    // 滚动区的拖动与点选只在 touch 通道；鼠标通道补一次拦截，区内点击不穿透到世界
    // （旧工厂 UiHelper.createScrollView 同款；prefab 里放不了这行代码，只能在这里接）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个就不打开，避免半残 prefab 露出半张弹窗） */
  public isComplete(): boolean {
    return !!(this.scroll && this.content && this.groupTitlePrefab && this.gridPrefab && this.cellPrefab);
  }

  /**
   * 按数据刷新内容
   *
   * 只写数据：分组名 / 每格的按钮文案与等级文案 / 两态与显隐 —— 文案与两态交给
   * `MapTeleportGroupTitle` / `MapTeleportCell` 两个组件（它们持有子件引用），这里不碰子件。
   * 节点从 prefab 里取（按 `<容器名>_<type>`），缺才用对应的 prefab 实例化兜底。
   *
   * @param groups 已按服务端分组顺序排好的分组（空组会被隐藏）
   */
  public render(groups: MapGroupData[]): void {
    const content = this.content;
    if (!content) return;
    const nodes = mapTeleportDialogPrefab.nodes;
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
      if (show) this.fillCells(grid, group.cells);
    }
  }

  /** 把一个分组里的格子与数据对齐：多的隐藏、缺的用 cellPrefab 实例化兜底 */
  private fillCells(grid: Node, data: MapCellData[]): void {
    const preinstalled = grid.children.length;
    for (let index = 0; index < data.length; index += 1) {
      let cell = grid.children[index];
      if (!cell) {
        cell = this.mount(grid, this.cellPrefab, `map_cell_${data[index].mapId}`) ?? undefined;
        if (!cell) {
          // 开发期日志（audit-config-leak 只豁免 `console.` 同行里的中文）
          console.warn(`MapTeleportDialog: ${grid.name} 里预置的地图格不够（${preinstalled} < ${data.length}），超出的图不显示 —— 请重跑 client/tools/gen-shell-dialog-prefabs.cjs`);
          break;
        }
      }
      cell.active = true;
      this.fillCell(cell, data[index]);
    }
    // prefab 里铺的格子比数据多（运营删了图）：多余的隐藏，Layout 会重排
    for (let index = data.length; index < grid.children.length; index += 1) {
      grid.children[index].active = false;
    }
  }

  /**
   * 写一个格子的数据：文案 + 两态显隐 + 点击
   *
   * 文案与两态归 `MapTeleportCell`（prefab 根组件）—— 这里只把数据交过去，不碰子件。
   */
  private fillCell(cell: Node, data: MapCellData): void {
    cell.getComponent(MapTeleportCell)?.setData({ mapName: data.label, levelText: data.levelText, locked: data.locked });
    this.cells.set(cell, data);
    this.bindTap(cell);
  }

  /** 绑点击（只绑一次；两态按钮都要绑 —— 锁定的按钮点下去要解释原因） */
  private bindTap(cell: Node): void {
    if (this.tapped.has(cell)) return;
    for (const node of cell.getComponent(MapTeleportCell)?.buttons ?? []) {
      node.getComponent(ToneButton)?.onTap(() => this.cells.get(cell)?.onTap());
    }
    this.tapped.add(cell);
  }

  /**
   * 用共用 prefab 实例化一份并挂到父节点
   *
   * 只在「数据里有 prefab 还没铺过的东西」时走到（运营加了图 / 加了分组类型但没重跑生成器）：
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
