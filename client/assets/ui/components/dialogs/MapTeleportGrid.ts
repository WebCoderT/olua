import { _decorator, Component, Node } from "cc";
import ToneButton from "../common/ToneButton";
import MapTeleportCell from "./MapTeleportCell";

const { ccclass } = _decorator;

/** 一个地图格子要显示的数据（文案 / 等级 / 是否锁定 / 点下去做什么） */
export interface MapCellData {
  mapId: string;
  /** 地图名（按钮文案） */
  label: string;
  /** 等级行文案（「Lv.N」或「不限」，由调用方按快照拼好） */
  levelText: string;
  /** 没达到等级：切到 prefab 预置的锁定态（暗底按钮 + 警告色等级行） */
  locked: boolean;
  /** 当前所在地图：切到 prefab 预置的「当前」态（金键 + 键内角标） */
  current: boolean;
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
 * 一组地图格的容器（`ui/prefabs/dialogs/MapTeleportGrid.prefab` 的根组件；#1793）
 *
 * ## 为什么网格也要有组件
 *
 * 网格是「prefab 定版式、宿主填内容」的容器：朝向 / 行配置 / 间距 / 单元格全在
 * `MapTeleportGrid.prefab` 里（一份定义，三组共用），内容（格子）全部静态烘进
 * `MapTeleportDialog.prefab`。把「按数据对齐格子」的逻辑放在这里，弹窗就只剩
 * 「拿到网格 → 交一组数据」，不再持有格子模板、不在运行时补 UI。
 *
 * ## 格子是静态实例（不是代码拼出来的）
 *
 * prefab 里已经按配置快照摆好了全部格子实例：`children[0]` 是网格自带的样板格
 * （承担第 1 张图），其余是挂载的格子。这里只按**下标**复用，多出来的隐藏（Layout 会重排）；
 * 缺格直接报错 —— 不在运行时实例化，避免生成出编辑器里看不到、也没有静态契约的 UI。
 *
 * 不写位置、不写尺寸、不画图、不改配色 —— 全在 prefab 里（`tools/audit-dialog-static.cjs`
 * 的 `TELEPORT_STYLE_FREE` 守点会拦住写回去的代码）。
 */
@ccclass("MapTeleportGrid")
export default class MapTeleportGrid extends Component {

  /** 每个格子当前的数据（节点复用，点击时按节点取回来） */
  private cells = new Map<Node, MapCellData>();
  /** 已经接过点击的格子（复用的节点不能重复 `onTap`，否则点一次发两次传送） */
  private tapped = new Set<Node>();

  /**
   * prefab 里已经摆好的格子（**样板格也算第 1 格**）
   *
   * 网格 prefab 自带一颗样板格（`map_cell_sample`），生成器只额外挂 `slice(1)` 的格子 ——
   * 所以 `children[0]` 就是本组第 1 张图，`setCells` 从下标 0 起写，不多不少。
   *
   * 不能把样板排除在外：一排除就从第 2 格开始填，样板留着它的样板文案（「地图 / Lv.1」）
   * 顶在最前面，再给第 1 张图补一颗新格 —— 弹窗里就多出一格假数据。
   */
  private get presetCells(): Node[] {
    return this.node.children;
  }

  /** 按数据刷新静态格子：多的隐藏；prefab 少铺了格子直接报错，不运行时生成 */
  public setCells(data: MapCellData[]): void {
    const preset = this.presetCells;
    if (preset.length < data.length) {
      throw new Error(`[map-teleport] 静态格子不足（${preset.length} < ${data.length}），请先补齐 MapTeleportDialog.prefab（禁止运行时生成格子）`);
    }
    for (let index = 0; index < data.length; index += 1) {
      const cell = preset[index];
      cell.active = true;
      this.fill(cell, data[index]);
    }
    // prefab 里铺的格子比数据多（运营删了图）：多余的隐藏，Layout 会重排
    for (let index = data.length; index < preset.length; index += 1) {
      preset[index].active = false;
    }
  }

  /** 写一格的文案 / 两态 / 点击（文案与两态归 `MapTeleportCell`，这里不碰子件） */
  private fill(cell: Node, data: MapCellData): void {
    cell.getComponent(MapTeleportCell)?.setData({
      mapName: data.label,
      levelText: data.levelText,
      locked: data.locked,
      current: data.current,
    });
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
}
