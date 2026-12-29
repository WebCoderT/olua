import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { _decorator, Component, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";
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
 * 一组地图格的容器（`ui/features/map-teleport/MapTeleportGrid.prefab` 的根组件；#1793）
 *
 * ## 为什么网格也要有组件
 *
 * 网格是「prefab 定版式、宿主填内容」的容器：朝向 / 行配置 / 间距 / 单元格全在
 * `MapTeleportGrid.prefab` 里（一份定义，三组共用），内容（格子）全部静态烘进
 * `MapTeleportDialog.prefab`。把「按数据对齐格子」的逻辑放在这里，弹窗就只剩
 * 「拿到网格 → 交一组数据」，不再持有格子模板、不在运行时补 UI。
 *
 * ## 格子样式来自 prefab，数量跟服务端数据走
 *
 * 格子模板由 `cellPrefab`（`MapTeleportCell.prefab`，编辑器拖入）提供；网格里若仍预置了
 * 样板格则优先复用它。它决定格子的全部样式与子件结构。服务端后来新增地图 / 传送点导致
 * 格数超过静态值时，直接克隆模板补到网格节点下，由 Layout 重排；数据变少则把多余格子隐藏。
 * 这样运营怎么改地图都不用重烘 prefab。
 *
 * 运行时只 `mountPrefab(模板)` + `addChild`，不写位置、不写尺寸、不画图、不改配色 ——
 * 所有表现仍来自 prefab。
 */
@ccclass("MapTeleportGrid")
export default class MapTeleportGrid extends Component {
  /** 格子模板（`MapTeleportCell.prefab`，编辑器拖入；网格内没有预置样板格时由它克隆） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;

  /** 每个格子当前的数据（节点复用，点击时按节点取回来） */
  private cells = new Map<Node, MapCellData>();
  /** 已经接过点击的格子（复用的节点不能重复 `onTap`，否则点一次发两次传送） */
  private tapped = new Set<Node>();

  /**
   * 当前格子节点（网格里预置的样板格 / 静态格 + 运行时按模板克隆的格）
   *
   * 预置的样板格必须参与填充，否则第一张图会落到第 2 格，顶上留一颗「地图 / Lv.1」的假格。
   */
  private get cellNodes(): Node[] {
    return this.node.children;
  }

  /** 按数据刷新格子：不足时克隆样板格，多出来的隐藏（Layout 负责重排） */
  public setCells(data: MapCellData[]): void {
    this.ensureCells(data.length);
    const preset = this.cellNodes;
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

  /** 格数不足时按模板克隆；样式 / 几何全部继承，不改任何表现字段 */
  private ensureCells(count: number): void {
    const preset = this.cellNodes.find((node) => node && node.isValid && node.getComponent(MapTeleportCell));
    const source: Node | Prefab | null = preset ?? this.cellPrefab;
    if (!source) {
      throw new Error("[map-teleport] 网格里没有样板格：请把 MapTeleportCell.prefab 拖入 MapTeleportGrid 的 cellPrefab @property");
    }
    while (this.node.children.length < count) {
      const cell = mountPrefab(source);
      if (!cell.getComponent(MapTeleportCell)) {
        throw new Error("[map-teleport] 格子模板缺少 MapTeleportCell 组件（应拖入 MapTeleportCell.prefab）");
      }
      cell.active = true;
      this.node.addChild(cell);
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
