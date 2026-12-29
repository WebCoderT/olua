import { _decorator, Button, Component, Node, Prefab } from "cc";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { blockClickThrough } from "../../utils/input/UiHit";
import MapTeleportGrid, { type MapGroupData } from "./MapTeleportGrid";
import MapTeleportGroupTitle from "./MapTeleportGroupTitle";

const { ccclass, property } = _decorator;

export type { MapCellData, MapGroupData } from "./MapTeleportGrid";

/**
 * 大陆传送官**本体**组件（根即整窗；#2202 统一形态）
 *
 * 本体是 `ui/features/map-teleport/MapTeleportDialog.prefab`，由 Game 场景的
 * `Game.mapTeleportDialogPrefab` 静态注入。整窗（底板 / 关闭键 / 视口 / 内容容器）
 * 与三份共用模板全从 prefab 的 `@property` 拖入，运行时**不按名字翻节点**、
 * 不写位置 / 尺寸 / 颜色，也不再套 DialogFrame 壳：
 *
 * - `scroll` / `content`：滚动视口与纵向 Layout 内容容器；
 * - `closeButton`：`DialogCloseButton.prefab` 里的 `cc.Button`，走统一关闭广播；
 * - `groupTitlePrefab`：`MapTeleportGroupTitle.prefab`，标题外观与文案子件全在模板里；
 * - `gridPrefab`：`MapTeleportGrid.prefab`，自带 `map_cell_sample` 样板格，格数由
 *   `MapTeleportGrid.setCells` 按数据克隆 / 隐藏，Layout 负责重排。
 *
 * `render()` 只做两件事：按分组顺序把模板实例挂进 `content`，把服务端快照整理出的
 * 标题与格子数据交给对应组件（`setTitle` / `setCells`）。模板缺引用直接 fail-fast，
 * 不在运行时补画任何 UI。
 */
@ccclass("MapTeleportBody")
export default class MapTeleportBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame / MapPreviewBody 同款静态引用） */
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
  /** 内容容器（顶对齐、纵向 Layout；分组标题与网格实例都挂在这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 右上角关闭键（`DialogCloseButton.prefab` 的 cc.Button，编辑器拖入） */
  @property({ type: Button })
  public closeButton: Button | null = null;
  /** 分组标题模板（`MapTeleportGroupTitle.prefab`，编辑器拖入） */
  @property({ type: Prefab })
  public groupTitlePrefab: Prefab | null = null;
  /** 网格模板（`MapTeleportGrid.prefab`，内含样板格，编辑器拖入） */
  @property({ type: Prefab })
  public gridPrefab: Prefab | null = null;

  /** 契约字段名单（fail-fast 文案用，按 @property 声明顺序） */
  public static readonly contractFields = [
    "scroll",
    "content",
    "closeButton",
    "groupTitlePrefab",
    "gridPrefab",
  ] as const;

  /** 缺失的 @property 名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    return MapTeleportBody.contractFields.filter((key) => !this[key]);
  }

  protected onLoad() {
    // 滚动区的拖动与点选只在 touch 通道；鼠标通道补一次拦截，区内点击不穿透到世界
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个就不打开，避免半残 prefab 露出半张弹窗） */
  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }

  /**
   * 按数据刷新内容（重开也会调：先清旧实例再按当前快照重建）
   *
   * 只写「哪一组的标题与格子显示哪份数据」：标题交给 `MapTeleportGroupTitle.setTitle()`，
   * 整组格子交给 `MapTeleportGrid.setCells()`（按样板格克隆 / 隐藏）。没有图的分组不建节点。
   *
   * @param groups 已按服务端分组顺序排好的分组（空组会被跳过）
   */
  public render(groups: MapGroupData[]): void {
    const content = this.content;
    if (!content) return;
    // 旧实例先移除再销毁：避免同一帧内旧组与新组并存，纵向 Layout 把它们一起算进去
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    for (const group of groups) {
      if (group.cells.length === 0) continue;
      if (this.groupTitlePrefab) {
        const title = mountPrefab(this.groupTitlePrefab);
        title.getComponent(MapTeleportGroupTitle)?.setTitle(group.label);
        content.addChild(title);
      }
      if (this.gridPrefab) {
        const grid = mountPrefab(this.gridPrefab);
        content.addChild(grid);
        grid.getComponent(MapTeleportGrid)?.setCells(group.cells);
      }
    }
  }
}
