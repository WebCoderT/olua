import { _decorator, Button, Component, Node, Prefab } from "cc";

const { ccclass, property } = _decorator;

/** 图节点运行时数据 —— 全部来自后端快照，客户端不写死数值/名字/坐标 */
export interface WorldMapNodeData {
  /** 快照画布坐标换算后的画域局部落点（toAreaPoint；纯数字，不构造 cc.Vec2） */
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
 * 世界地图弹窗**本体**组件（根即整窗）
 *
 * 本体是 `ui/features/map-preview/WorldMapDialog.prefab`，由 Game 场景的
 * `Game.worldMapDialogPrefab` 静态注入（不走 resources.load）。底板 / 关闭 /
 * Draggable / DialogFocusRaise 都烘在根节点，prefabs 里只留一枚 `world_map_area`
 * —— 世界地图的连线与图节点全部画在这块区域内，不再有独立的静态连线层、
 * 高亮圈、图例或底部详情条。
 */
@ccclass("WorldMapBody")
export default class WorldMapBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WorldMapBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WorldMapBody.prefab;
  }

  /** 唯一画域（连线 / 图节点 / 选中圈都画在它下面） */
  @property({ type: Node })
  public mapArea: Node | null = null;

  /** 右上角关闭键（`DialogCloseButton.prefab` 实例根节点，组件现取） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** @property 契约字段（缺件 fail-fast，只列真正缺的字段） */
  public static readonly contractFields = ["mapArea", "closeButtonNode", "closeButton"] as const;

  public missingRefs(): string[] {
    return WorldMapBody.contractFields.filter((key) => !this[key as keyof WorldMapBody]);
  }

  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }
}
