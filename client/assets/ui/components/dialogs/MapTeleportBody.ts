import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import { blockClickThrough } from "../../utils/input/UiHit";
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
 * 大陆传送官**本体**组件（#1582 批 2b；#1788 改成「prefab 是唯一实现」）
 *
 * 本体是 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，由 Game 场景的
 * `Game.mapTeleportDialogPrefab` 静态注入。外壳仍由 `GameUiHelper.createDialog` 复用
 * `DialogFrame.prefab` —— 这里只承载外壳**里面**的内容层。
 *
 * ## prefab 里有什么（#1788）
 *
 * - `map_teleport_content` 下是**真实内容**：按服务端分组顺序铺好的分组标题 + 网格 + 地图格
 *   （数据来自配置快照，生成器铺的；打开 prefab 就是一张能看的弹窗）；
 * - 每个地图格有**两态**：`map_button` / `map_level`（常态）与
 *   `map_button_locked` / `map_level_locked`（锁定态，prefab 里 inactive）；
 * - `map_templates`（inactive）：三份模板，只在「数据比 prefab 铺的格子多」时兜底克隆。
 *
 * ## 这个组件只做三件事
 *
 * 1. 把数据写进节点：按钮文案、等级文案、`active`（哪一态、哪些格子有图）；
 * 2. 把点击转发出去（`MapCellData.onTap`，业务在弹窗里）；
 * 3. 数据比 prefab 多时克隆模板兜底 + warn（提示重跑生成器）。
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
  /** 分组标题模板（inactive；prefab 里没这个分组时兜底） */
  @property({ type: Node })
  public groupTitleTemplate: Node | null = null;
  /** 网格模板（inactive；prefab 里没这个分组时兜底） */
  @property({ type: Node })
  public gridTemplate: Node | null = null;
  /** 地图格模板（inactive；数据比 prefab 铺的格子多时兜底） */
  @property({ type: Node })
  public cellTemplate: Node | null = null;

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
    return !!(this.scroll && this.content && this.groupTitleTemplate && this.gridTemplate && this.cellTemplate);
  }

  /**
   * 按数据刷新内容
   *
   * 只写数据：分组标题文案 / 分组显隐 / 每格的按钮文案、等级文案、两态 `active`。
   * 节点从 prefab 里取（按 `<容器名>_<type>`），不够才克隆模板兜底。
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
      if (show && !title) title = this.cloneAs(content, this.groupTitleTemplate, `${nodes.groupTitle}_${group.type}`);
      if (show && !grid) grid = this.cloneAs(content, this.gridTemplate, `${nodes.grid}_${group.type}`);
      if (title) {
        title.active = show;
        this.setLabel(title, group.label);
      }
      if (!grid) continue;
      grid.active = show;
      if (show) this.fillCells(grid, group.cells);
    }
  }

  /** 把一个分组里的格子与数据对齐：多的隐藏、缺的克隆模板兜底 */
  private fillCells(grid: Node, data: MapCellData[]): void {
    const preinstalled = grid.children.length;
    for (let index = 0; index < data.length; index += 1) {
      let cell = grid.children[index];
      if (!cell) {
        cell = this.cloneAs(grid, this.cellTemplate, `map_cell_${data[index].mapId}`) ?? undefined;
        if (!cell) {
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

  /** 写一个格子的数据：文案 + 两态显隐 + 点击 */
  private fillCell(cell: Node, data: MapCellData): void {
    const nodes = mapTeleportDialogPrefab.nodes;
    const normalButton = cell.getChildByName(nodes.button);
    const normalLevel = cell.getChildByName(nodes.level);
    const lockedButton = cell.getChildByName(nodes.buttonLocked);
    const lockedLevel = cell.getChildByName(nodes.levelLocked);
    if (normalButton) normalButton.active = !data.locked;
    if (normalLevel) normalLevel.active = !data.locked;
    if (lockedButton) lockedButton.active = data.locked;
    if (lockedLevel) lockedLevel.active = data.locked;
    // 两态的文案写同一份（切回来时不需要再补写），等级行同理
    this.setButtonText(normalButton, data.label);
    this.setButtonText(lockedButton, data.label);
    this.setLabel(normalLevel, data.levelText);
    this.setLabel(lockedLevel, data.levelText);
    this.cells.set(cell, data);
    this.bindTap(cell);
  }

  /** 绑点击（只绑一次；两态按钮都要绑 —— 锁定的按钮点下去要解释原因） */
  private bindTap(cell: Node): void {
    if (this.tapped.has(cell)) return;
    const nodes = mapTeleportDialogPrefab.nodes;
    for (const name of [nodes.button, nodes.buttonLocked]) {
      const button = cell.getChildByName(name)?.getComponent(ToneButton);
      if (button) button.onTap(() => this.cells.get(cell)?.onTap());
    }
    this.tapped.add(cell);
  }

  /** 克隆一份模板并挂到父节点（prefab 里没有的组 / 数据比预置多时的兜底） */
  private cloneAs(parent: Node, template: Node | null, name: string): Node | null {
    if (!template) {
      console.warn(`MapTeleportDialog: 缺「${name}」的模板，补不出来 —— 重跑 client/tools/gen-shell-dialog-prefabs.cjs`);
      return null;
    }
    const node = instantiate(template);
    node.name = name;
    node.active = true;
    parent.addChild(node);
    console.warn(`MapTeleportDialog: prefab 里没有「${name}」，已克隆模板兜底 —— 请重跑 client/tools/gen-shell-dialog-prefabs.cjs 把真实内容铺进来`);
    return node;
  }

  /** 按钮文案（`ToneButton` 内部同时更新 `text` 与 Label） */
  private setButtonText(node: Node | null, text: string): void {
    node?.getComponent(ToneButton)?.setText(text);
  }

  /** 文字节点的文案（`TextLabel` 实例根上就是 Label） */
  private setLabel(node: Node | null, text: string): void {
    const label = node?.getComponent(Label);
    if (label) label.string = text;
  }
}
