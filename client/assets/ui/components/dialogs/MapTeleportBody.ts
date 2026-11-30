import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { mapTeleportDialogPrefab } from "../../../configs/layout/dialogs/world";

const { ccclass, property } = _decorator;

/** 一个克隆出来的地图格（按钮拿来绑点击、等级行拿来换文案与配色） */
export interface MapTeleportCell {
  node: Node;
  button: ToneButton;
  level: Label;
}

/**
 * 大陆传送官**本体**组件（#1582 批 2b：与 WorldMapBody / RoleInfoBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，由 Game 场景的
 * `Game.mapTeleportDialogPrefab` 静态注入。外壳仍由 `GameUiHelper.createDialog` 复用
 * `DialogFrame.prefab` —— 这里只承载外壳**里面**的内容层。
 *
 * ## prefab 里有什么
 * - `editor_preview`：真外壳 + 一版内容示意（两块分组 × 每行 4 格），只给编辑器看，运行时隐藏；
 * - `map_teleport_scroll`：580×430 的滚动视口（Mask + ScrollView），内容容器顶对齐、纵向 Layout；
 * - `map_templates`（整块 inactive）：`map_group_title` / `map_grid` / `map_cell` 三份模板。
 *
 * 分组、地图格的数量与文案全部来自服务端配置快照（#573），所以模板必须由数据驱动克隆 ——
 * 这也是这个弹窗 prefab 化后仍然「运行时建节点」的原因：prefab 给的是**几何与样式**，
 * 不是那 62 张图的按钮本身。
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

  /** 仅编辑器可见的外壳 + 内容示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 滚动视口（Mask + ScrollView；拦穿透在 onLoad 里接） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 内容容器（顶对齐、纵向 Layout；分组标题与网格依次往下排） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 分组标题模板（inactive） */
  @property({ type: Node })
  public groupTitleTemplate: Node | null = null;
  /** 网格模板（inactive；Layout GRID） */
  @property({ type: Node })
  public gridTemplate: Node | null = null;
  /** 地图格模板（inactive；按钮 + 等级行） */
  @property({ type: Node })
  public cellTemplate: Node | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区的拖动与点选只在 touch 通道；鼠标通道补一次拦截，区内点击不穿透到世界
    // （旧工厂 UiHelper.createScrollView 同款；prefab 里放不了这行代码，只能在这里接）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.content && this.groupTitleTemplate && this.gridTemplate && this.cellTemplate);
  }

  /** 克隆一份分组标题（文案来自服务端配置的 `mapTypeGroups.label`） */
  public createGroupTitle(text: string): Node | null {
    const node = this.cloneTemplate(this.groupTitleTemplate);
    const label = node?.getComponent(Label);
    if (label) label.string = text;
    return node;
  }

  /** 克隆一份网格容器（每行 4 个，由 Grid 的 cellSize + 容器宽度决定） */
  public createGrid(): Node | null {
    return this.cloneTemplate(this.gridTemplate);
  }

  /**
   * 克隆一份地图格并填好文案
   *
   * @param name 地图名（按钮文案）
   * @param levelText 等级行文案（「Lv.N」或「不限」，由调用方按快照拼好）
   */
  public createCell(name: string, levelText: string): MapTeleportCell | null {
    const node = this.cloneTemplate(this.cellTemplate);
    if (!node) return null;
    const buttonNode = node.getChildByName(mapTeleportDialogPrefab.nodes.button);
    const levelNode = node.getChildByName(mapTeleportDialogPrefab.nodes.level);
    const button = buttonNode?.getComponent(ToneButton) ?? null;
    const level = levelNode?.getComponent(Label) ?? null;
    if (!button || !level) {
      // 模板缺件：宁可少一格也不能半边残（prefab 与契约不同步时这条会先炸）
      node.destroy();
      return null;
    }
    button.setText(name);
    level.string = levelText;
    return { node, button, level };
  }

  /** 克隆模板并置显形（模板本身在 prefab 里是 inactive，克隆体不会自动激活） */
  private cloneTemplate(template: Node | null): Node | null {
    if (!template) return null;
    const node = instantiate(template);
    node.active = true;
    // 克隆体带着模板的 Label（系统字体）：运行时补一次全局默认字体（#1407 同一口径）
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    return node;
  }
}
