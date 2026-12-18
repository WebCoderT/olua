import { _decorator, Component, isValid, Node, Prefab, Sprite } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { StatusBadge } from "../../../types/status";
import { setImage, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 状态图标的数据接口（#2287）
 *
 * `ui/prefabs/lib/StatusIcon.prefab` 烘死 26×26 底板（古铜描边 + 深褐填充，圆角）与 20×20 图标槽；
 * 本组件只按状态数据命名节点、异步填图标帧。缺 prefab 或缺件一律 fail-fast。
 */
@ccclass("StatusIconView")
export default class StatusIconView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    StatusIconView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return StatusIconView.prefab;
  }

  public static spawn(badge: StatusBadge): Node {
    const prefab = StatusIconView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[status] StatusIcon.prefab 未注入：请确认 Game 场景 statusIconPrefab 已绑定（#2287 fail-fast）");
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(StatusIconView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[status] StatusIcon.prefab 缺 StatusIconView / 图标 Sprite 槽");
    }
    return view.apply(badge);
  }

  @property({ type: Node }) public plateNode: Node | null = null;
  @property({ type: Node }) public artNode: Node | null = null;

  public isComplete(): boolean {
    return !!(this.plateNode && this.artNode && this.artNode.getComponent(Sprite));
  }

  /** 按状态数据命名并异步填图标帧（几何 / 配色 / 圆角全在 prefab） */
  public apply(badge: StatusBadge): Node {
    this.node.name = `status_icon_${badge.id}`;
    const sprite = this.artNode!.getComponent(Sprite)!;
    setImage(sprite, null);
    UiHelper.loadSprite(badge.icon, (frame) => {
      if (isValid(sprite)) setImage(sprite, frame);
    });
    return this.node;
  }
}
