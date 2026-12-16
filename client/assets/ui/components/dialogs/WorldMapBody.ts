import { _decorator, Color, Component, Graphics, instantiate, Label, Node, Prefab } from "cc";
import { bindPointerAction } from "../../utils/input/Pointer";

const { ccclass, property } = _decorator;

/** 图节点运行时数据 —— 全部来自后端快照，客户端不写死数值/名字/坐标 */
export interface WorldMapNodeData {
  /** 快照画布坐标换算后的弹窗局部落点（toAreaPoint；纯数字，不构造 cc.Vec2） */
  point: { x: number; y: number };
  /** 图名（快照 mapLabelOf，已剥类型后缀） */
  name: string;
  /** 图等级（快照 maps.level） */
  level: number;
  /** 视觉分支：主城（安全图）/ 野外 / 高段（Boss 或等级达标） */
  kind: "city" | "field" | "high";
  /** 是否锁定（累计等级未达门槛） */
  locked: boolean;
  /** 点节点回调（弹窗注入，本组件不认识业务） */
  onClick: () => void;
}

/**
 * 世界地图弹窗**本体**组件（#1572：与 RoleInfoBody / MapPreviewBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/WorldMapDialog.prefab`，由 Game 场景的
 * `Game.worldMapDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 外壳由 `GameUiHelper.createDialog` 实例化 `DialogFrame.prefab` —— 这里只承载
 * 「世界地图弹窗独有」的内容层，不复制第二份壳。
 *
 * 稿 27 新版（删右侧列表）：prefab 里只有三块静态内容 —— 铺满的地图区容器、
 * 左上标题 + 右下角图例（纯展示）、底部贯穿的详情横条（两段文案由本组件换字）。
 * 卡片模板 / 右栏容器已整体退役；**连线层 / 选中圈是 prefab 常驻节点**（样式烘进
 * prefab，见 gen-worldmap-static.cjs），运行时只切显隐 / 摆位 / 按数据画几何。
 * 图节点的数量与坐标是快照数据，仍按 WorldMapDialog.paintNodes 生成。
 */
@ccclass("WorldMapBody")
export default class WorldMapBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WorldMapBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WorldMapBody.prefab;
  }

  /** 地图区容器（铺满；连线 / 图节点 / 选中圈都画在它下面） */
  @property({ type: Node })
  public mapArea: Node | null = null;

  /**
   * 连线层（prefab 常驻节点，#worldmap-static）
   *
   * Graphics 的 `_strokeColor` / `_lineWidth` 烘在 prefab 里，运行时只读它画几何
   * （世界地图的线随快照连线变，但线色/线宽是固定样式，不许运行时写）。
   */
  @property({ type: Node })
  public routeNode: Node | null = null;
  public get routeGraphics(): Graphics | null {
    return this.routeNode?.getComponent(Graphics) ?? null;
  }

  /**
   * 选中高亮圈（prefab 常驻节点，#worldmap-static）
   *
   * 描边色 / 线宽烘在 prefab 的 Graphics 上，半径烘在 selectedRadius；
   * 本组件只按 prefab 样式画一次圈、按数据切 active + 摆位，不写任何样式值。
   */
  @property({ type: Node })
  public selectedNode: Node | null = null;
  @property
  public selectedRadius: number = 7;

  /**
   * 图节点模板（prefab 克隆源，#2157；gen-worldmap-nodes.cjs 烘入）
   *
   * 光环 / 三色圆点 / 三态名字 / 等级行的颜色、直径、字号、相对偏移全烘在模板子件里；
   * renderNode 只 instantiate + 切 active + 填文字 + 摆快照落点，不写任何样式与静态位置。
   */
  @property({ type: Node })
  public nodeTemplate: Node | null = null;

  /** 底部详情横条（贯穿地图宽度） */
  @property({ type: Node })
  public hereBar: Node | null = null;
  /** 详情正文 */
  @property({ type: Node })
  public hereLabelNode: Node | null = null;
  /** `hereLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hereLabel(): Label | null {
    return this.hereLabelNode?.getComponent(Label) ?? null;
  }
  /** 详情右侧动作文字（步行前往 / 本图预览） */
  @property({ type: Node })
  public hereGoNode: Node | null = null;
  /** `hereGo` 的 Label */
  public get hereGo(): Label | null {
    return this.hereGoNode?.getComponent(Label) ?? null;
  }

  /** @property 引用是否齐全（缺一件就抛错暴露，不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(
      this.mapArea && this.hereBar && this.hereLabel && this.hereGo &&
      this.routeNode && this.routeGraphics && this.selectedNode && this.selectedRadius > 0 &&
      this.nodeTemplate
    );
  }

  /**
   * 按后端快照数据渲染一枚图节点（#2157：View 数据接口，样式全在 prefab 模板）
   *
   * 切 active 组合出四种视觉状态（主城 / 野外 / 高段 / 锁定），只填名字与等级文字、
   * 摆快照落点 —— 颜色 / 半径 / 字号 / 相对偏移一律不碰，改样式请改 prefab 模板。
   * 模板子件用 `getChildByName`，与静态字段行 `sd_v_*` 同构（TextLabel 实例 stub）。
   */
  public renderNode(data: WorldMapNodeData): Node | null {
    if (!this.nodeTemplate || !this.mapArea) return null;
    const node = instantiate(this.nodeTemplate);
    node.active = true;
    const active = (name: string, on: boolean) => {
      const child = node.getChildByName(name);
      if (child) child.active = on;
    };
    const setText = (name: string, value: string) => {
      const label = node.getChildByName(name)?.getComponent(Label);
      if (label) label.string = value;
    };

    const isCity = data.kind === "city";
    // 圆点：主城金点（外圈+内圈）/ 高段朱红 / 野外骨白 / 锁定低透明
    active("wm_glow", isCity);
    active("wm_dot_city_out", isCity && !data.locked);
    active("wm_dot_city", isCity && !data.locked);
    active("wm_dot_field", !isCity && !data.locked && data.kind === "field");
    active("wm_dot_high", !isCity && !data.locked && data.kind === "high");
    active("wm_dot_locked", data.locked);
    // 名字：锁定统一压暗字；主城用大字（上方），野外/高段用小字（下方）
    setText("wm_name_city", data.name);
    setText("wm_name_field", data.name);
    setText("wm_name_locked", data.name);
    active("wm_name_city", isCity && !data.locked);
    active("wm_name_field", !isCity && !data.locked);
    active("wm_name_locked", data.locked);
    if (isCity) setText("wm_lv", `Lv.${data.level}`);
    active("wm_lv", isCity);

    node.setPosition(data.point.x, data.point.y, 0);
    this.mapArea.addChild(node);
    bindPointerAction(node, data.onClick, this);
    return node;
  }

  /**
   * 选中高亮圈：切显隐 + 摆位（#2204 坑：原生 JSB 下 active=false→true 只换材质、不补几何，
   * 所以每次显示时按 prefab 样式重画一次圈；描边色 / 线宽只读 prefab 的 Graphics，不写）
   */
  public showSelectedAt(point: { x: number; y: number }): void {
    if (!this.selectedNode) return;
    const g = this.selectedNode.getComponent(Graphics);
    if (g) {
      g.clear();
      g.circle(0, 0, this.selectedRadius);
      g.stroke();
    }
    this.selectedNode.active = true;
    this.selectedNode.setPosition(point.x, point.y, 1);
  }

  /** 隐藏高亮圈（关窗 / 无数据时） */
  public hideSelected(): void {
    if (this.selectedNode) this.selectedNode.active = false;
  }

  /** 详情条的两种状态：当前位置 / 点节点后的详情（文案与配色由弹窗决定） */
  public setHere(text: string, color: Color, goText: string): void {
    if (this.hereLabel) {
      this.hereLabel.string = text;
      this.hereLabel.color = color;
    }
    if (this.hereGo) this.hereGo.string = goText;
  }
}
