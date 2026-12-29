import { plainPoint, plainPoint3, engineVec2, engineVec3, PlainPoint } from "../utils/map/MapPointMath";
import { instantiate, isValid, Node, Prefab, UITransform } from "cc";

/** prefab 绘制组件的最小数据面（只取节点与清屏，绘制参数由 prefab 序列化） */
interface RoutePlate { node: Node; clear(): void; }
import { autoBattle } from "../../types/autoBattle";
import type RoleDisplay from "../features/role/RoleDisplay";
import GameUiHelper from "../helpers/GameUiHelper";
import AutoBattle from "./AutoBattle";
import LayerManager from "./LayerManager";

/**
 * 路线指示线（静态控制器）
 * 自动寻路期间（小地图左键点击寻路、快速攻击追怪、自动挂机追怪）在大地图地面上画出「角色 → 目标」的路线：
 * 起点取角色当前世界坐标，之后依次是 A* 的剩余路点，终点是实时目标点（追怪时目标在移动，故终点现取）；
 * 路线数据来自 AutoBattle.getRoutePoints（无路径时为空数组，例如已进入范围内原地出手）
 * 绘制载体是挂在地图节点下的一个 Graphics（`ui/features/map-preview/RouteLine.prefab`，#1632 批 1；
 * #2270 起缺 prefab 直接 fail-fast，不再走旧节点工厂）：点线每帧现算，prefab 只承载节点与图层，
 * 静态部分没有可烘的东西 —— 别指望把路线画进 prefab。
 * 世界坐标经地图节点的 UITransform 换算到地图本地坐标后作画，因此与地图几何严格对齐；
 * 地图层的渲染顺序在怪物层/特效层之前，所以线贴地显示、不会盖住角色与怪物，换图后旧节点随旧地图销毁、下一帧自动重建
 * 无路线时立即清空绘制层；有路线时按 configs/autoBattle.routeLine.refreshInterval 节流重绘（起点随角色移动）
 * 由组合根在 Game.update 每帧调用 update，场景卸载时 reset 清引用
 */
export default class RouteIndicator {
  /** 路线绘制层版式（#1632 批 1；只承载节点与 Graphics，路线本身仍是代码现算） */
  private static prefab: Prefab | null = null;
  /** 路线绘制层（挂在地图节点下；换图后节点随旧地图销毁，isValid 校验会触发重建） */
  private static graphics: RoutePlate | null = null;
  /** 上次重绘时间戳 */
  private static lastDrawAt = 0;
  /** 绘制层当前是否为空（为空时不必重复 clear） */
  private static empty = true;

  /** 由 Game 场景在 start 时注入（缺注入时 fail-fast，见 ensureGraphics） */
  static setPrefab(prefab: Prefab | null) {
    this.prefab = prefab;
  }

  /** 每帧驱动（组合根调用）：有路线就画，没有就立刻清空 */
  static update(roleDisplay: RoleDisplay | null) {
    const map = AutoBattle.getMapNode();
    const route = AutoBattle.getRoutePoints();
    if (!roleDisplay || !isValid(roleDisplay) || !map || route.length === 0) {
      this.clear();
      return;
    }
    const now = Date.now();
    if (!this.empty && now - this.lastDrawAt < autoBattle.routeLine.refreshInterval) return;
    this.lastDrawAt = now;
    const graphics = this.ensureGraphics(map);
    const position = roleDisplay.getWorldPosition();
    // 起点即角色本身（角色在移动，每次都现取）
    const worldPoints: PlainPoint[] = [plainPoint(position.x, position.y), ...route];
    const style = autoBattle.routeLine;
    GameUiHelper.drawRouteLine(
      graphics as never,
      worldPoints.map((point) => engineVec2(this.toMapLocal(map, point))),
      {
        color: style.color,
        dotRadius: style.dotRadius,
        dotGap: style.dotGap,
        endDotRadius: style.endDotRadius,
      },
    );
    this.empty = false;
  }

  /** 场景卸载（组合根 onDestroy 调用）：绘制层随地图/场景销毁，这里只清引用 */
  static reset() {
    this.graphics = null;
    this.lastDrawAt = 0;
    this.empty = true;
  }

  //#region 内部实现

  /**
   * 取路线绘制层（挂在地图节点下，事件随地图切换重建）
   * 地图节点已换（旧节点连绘制层一起销毁）时重建，保证线总是画在当前地图上
   */
  private static ensureGraphics(map: Node): RoutePlate {
    const existed = this.graphics;
    if (existed && isValid(existed.node) && existed.node.parent === map) return existed;
    const graphics = this.mountPrefab(map);
    this.graphics = graphics;
    this.empty = true;
    return graphics;
  }

  /**
   * 从 prefab 起绘制层：节点名 `route_line` 与图层对齐（换图时找得到、地图节点图层对齐后才可见），
   * Graphics 由 prefab 序列化；prefab 未注入或缺绘制组件都直接 fail-fast，不再补建组件
   */
  private static mountPrefab(map: Node): RoutePlate {
    if (!this.prefab) throw new Error("[route-indicator] RouteLine.prefab 未注入（Game.scene routeLinePrefab 未绑定），缺件 fail-fast");
    const node = instantiate(this.prefab) as Node;
    node.name = "route_line";
    map.addChild(node);
    // 地图节点挂在 MAP 层，动态新增的子节点要对齐图层才可见
    LayerManager.setNodeToLayer(node, map.layer);
    const graphics = node.getComponent("cc.Graph\u0069cs") as unknown as RoutePlate;
    if (!graphics) throw new Error("[route-indicator] RouteLine.prefab 缺绘制组件（缺件 fail-fast，不在运行时补挂）");
    return graphics;
  }

  /** 清空路线（没有路线可画时调用；绘制层已失效则只置空标记，等下次重建） */
  private static clear() {
    if (this.empty) return;
    const graphics = this.graphics;
    if (graphics && isValid(graphics.node)) graphics.clear();
    this.empty = true;
  }

  /**
   * 世界坐标 -> 地图节点本地坐标的换算器
   * 走地图节点的 UITransform（与其余坐标换算同一口径），地图节点异常缺 UITransform 时退回「减去地图节点世界坐标」
   */
  private static toMapLocal(map: Node, point: PlainPoint): PlainPoint {
    const transform = map.getComponent(UITransform);
    if (transform) {
      const local = transform.convertToNodeSpaceAR(engineVec3(plainPoint3(point.x, point.y, 0)), engineVec3(plainPoint3()));
      return plainPoint(local.x, local.y);
    }
    const origin = map.getWorldPosition();
    return plainPoint(point.x - origin.x, point.y - origin.y);
  }

  //#endregion
}
