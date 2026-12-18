import { plainPoint3, engineVec3 } from "../map/MapPointMath";
import { Node, Vec2, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import ItemFxView from "../../components/common/ItemFxView";
import LayerManager, { Layer } from "../../core/LayerManager";

/**
 * 快捷栏槽「往外拖」的视觉反馈（#快捷栏移除/换位）：跟随指针的幽灵图标 + 落点格高亮。
 *
 * 与 SkillRow 的「技能列表 → 快捷栏」拖拽同一套 helper（createBagDragGhost /
 * createBagDragHighlight / followScreenPoint / alignNodeToNode），两个方向共用一套观感：
 * 幽灵半透明表示「提起来的影子」，高亮只标在命中的快捷栏格上；落到栏外没有高亮 = 移除。
 *
 * 这是纯动态视觉：只在拖拽期间存在，松手 / 取消 / 槽位销毁即 destroy，没有任何静态件，
 * 所以作为动态内容登记在 audit-ui-prefab-only 的 DYNAMIC_CONTENT 白名单（同 SkillRow）。
 * 宿主由调用方给一个有 UITransform 的稳定节点（快捷栏槽的父节点），换算全走 helper；
 * 本类不 new UI、不设尺寸颜色，只调数据接口。
 */
export default class ShortcutSlotDragVisual {
  private ghost: Node | null = null;
  private highlight: Node | null = null;

  /** 进入拖动：建幽灵 + 高亮（先收上一次，避免复用残留） */
  public begin(host: Node, icon: string): void {
    this.end();
    this.ghost = ItemFxView.spawnDragGhost(icon);
    this.highlight = ItemFxView.spawnDragHighlight();
    this.highlight.active = false;
    host.addChild(this.ghost);
    host.addChild(this.highlight);
    // 运行时新建节点 layer 恒 DEFAULT，不挂 UI 层渲染不出来（同 SkillRow）
    LayerManager.setNodeToLayer(this.ghost, Layer.UI);
    LayerManager.setNodeToLayer(this.highlight, Layer.UI);
  }

  /** 拖动中：幽灵跟随屏幕指针，高亮对齐命中的槽（target=null 隐藏 = 落在栏外） */
  public move(point: Vec2, target: Node | null): void {
    if (this.ghost && isValid(this.ghost)) {
      GameUiHelper.followScreenPoint(this.ghost, engineVec3(plainPoint3(point.x, point.y, 0)));
    }
    if (!this.highlight || !isValid(this.highlight)) return;
    if (target && isValid(target)) {
      GameUiHelper.alignNodeToNode(this.highlight, target);
      this.highlight.active = true;
    } else {
      this.highlight.active = false;
    }
  }

  /** 收尾（落子 / 真取消 / 槽位销毁都走它），幂等 */
  public end(): void {
    if (this.ghost && isValid(this.ghost)) this.ghost.destroy();
    if (this.highlight && isValid(this.highlight)) this.highlight.destroy();
    this.ghost = null;
    this.highlight = null;
  }
}
