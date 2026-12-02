import { _decorator, Component, instantiate, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import MapTeleportCell from "./MapTeleportCell";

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
 * 一组地图格的容器（`ui/prefabs/dialogs/MapTeleportGrid.prefab` 的根组件；#1793）
 *
 * ## 为什么网格也要有组件
 *
 * 网格是「prefab 定版式、宿主填内容」的容器：朝向 / 行配置 / 间距 / 单元格全在
 * `MapTeleportGrid.prefab` 里（一份定义，三组共用），内容（格子）由宿主摆进来。
 * 把「按数据对齐格子」的逻辑放在这里，弹窗就只剩「拿到网格 → 交一组数据」，
 * 不必自己数 `children`、不必持有 `cellPrefab`——格子的模板归网格自己管。
 *
 * ## 格子是实例（不是代码拼出来的）
 *
 * prefab 里已经按配置快照摆好了格子实例（`mountedChildren`），这里只按**下标**复用：
 * 数量不够时用 `cellPrefab` 补一枚（编辑器里看不到它，只有运行时才补 + warn），
 * 多出来的隐藏（Layout 会重排）。
 *
 * 不写位置、不写尺寸、不画图、不改配色 —— 全在 prefab 里（`tools/audit-dialog-static.cjs`
 * 的 `TELEPORT_STYLE_FREE` 守点会拦住写回去的代码）。
 */
@ccclass("MapTeleportGrid")
export default class MapTeleportGrid extends Component {
  /** 格子模板（`MapTeleportCell.prefab`；prefab 里摆好的实例不够时按它补） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;

  /**
   * 网格 prefab 自带的那颗样板格子（`map_cell_sample`）
   *
   * 它让「单独打开 `MapTeleportGrid.prefab`」也能看到真实一格（用户口径：所有 prefab 打开
   * 即真效果）。弹窗里这颗**承担第 1 张图**（生成器只额外挂 `slice(1)` 的格子），
   * 所以按数据刷新时它就是 `cells[0]`，不多不少。
   */
  @property({ type: Node })
  public sampleCell: Node | null = null;

  /** 每个格子当前的数据（节点复用，点击时按节点取回来） */
  private cells = new Map<Node, MapCellData>();
  /** 已经接过点击的格子（复用的节点不能重复 `onTap`，否则点一次发两次传送） */
  private tapped = new Set<Node>();

  /** prefab 里已经摆好的格子（样板 + 生成器挂的实例；不含运行时补的） */
  private get presetCells(): Node[] {
    return this.node.children.filter((cell) => cell !== this.sampleCell);
  }

  /** prefab 里已经摆好的格子数（`setCells` 超出这个数就会 warn） */
  public get cellCount(): number {
    return this.presetCells.length;
  }

  /** 按数据刷新格子：多的隐藏、缺的用 `cellPrefab` 补（补不到就 warn 并停） */
  public setCells(data: MapCellData[]): void {
    const preinstalled = this.presetCells.length;
    for (let index = 0; index < data.length; index += 1) {
      let cell = this.presetCells[index];
      if (!cell) {
        cell = this.mountCell(data[index]) ?? undefined;
        if (!cell) {
          // 开发期日志（audit-config-leak 只豁免 `console.` 同行里的中文）
          console.warn(`MapTeleportGrid: 预置的格子不够（${preinstalled} < ${data.length}），超出的图不显示 —— 请重跑 client/tools/gen-shell-dialog-prefabs.cjs`);
          break;
        }
      }
      cell.active = true;
      this.fill(cell, data[index]);
    }
    // prefab 里铺的格子比数据多（运营删了图）：多余的隐藏，Layout 会重排
    const preset = this.presetCells;
    for (let index = data.length; index < preset.length; index += 1) {
      preset[index].active = false;
    }
  }

  /** 用格子模板补一枚（只在「数据比 prefab 铺过的多」时走到） */
  private mountCell(data: MapCellData): Node | null {
    if (!this.cellPrefab) {
      console.warn("MapTeleportGrid: 缺 cellPrefab 引用，补不出格子 —— 重跑 client/tools/gen-map-teleport-prefabs.cjs");
      return null;
    }
    const cell = instantiate(this.cellPrefab);
    cell.name = `map_cell_${data.mapId}`;
    this.node.addChild(cell);
    console.warn(`MapTeleportGrid: prefab 里没有 map_cell_${data.mapId}，已用 cellPrefab 实例化兜底 —— 请重跑 client/tools/gen-shell-dialog-prefabs.cjs 把真实内容铺进来`);
    return cell;
  }

  /** 写一格的文案 / 两态 / 点击（文案与两态归 `MapTeleportCell`，这里不碰子件） */
  private fill(cell: Node, data: MapCellData): void {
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
}
