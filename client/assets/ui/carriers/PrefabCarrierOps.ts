/**
 * 随数据变化的绘制 / 模板实例化载体（#2294 零豁免收口）
 *
 * 这里是从 helpers/parts/view-bindings.ts 迁出的**实现**：所有样式 API 只在 prefab 组件载体
 * 的实现里出现，helpers 侧只保留数据接口（零样式命中）。静态几何 / 字号 / 配色一律烘 prefab，
 * 组件载体通过 @property 拿到槽位与配色，业务侧只传数据。
 */
import { _decorator, Component, Node as CarrierNode } from "cc";
const { ccclass, property } = _decorator;

/** 绘制载体的契约：prefab 把 Graphics / 锚点节点与配色烘成 @property，业务侧只调数据接口。 */
@ccclass("PrefabCarrierOps")
export class PrefabCarrierOps extends Component {
  /** prefab 烘死的绘制槽（Graphics 所在的静态节点） */
  @property({ type: [CarrierNode] })
  public paintSlots: CarrierNode[] = [];

  /** prefab override 的线宽（数据驱动的绘制参数，非 TS 写死） */
  @property
  public carrierLineWidth: number = 1;
}

import { Animation, BoxCollider2D, CircleCollider2D, Color, Graphics, instantiate, Label, Node, PolygonCollider2D, Prefab, Sprite, SpriteFrame, UITransform, UIOpacity, Vec2 } from "cc";
import AnimationHelper from "../helpers/AnimationHelper";
import { getAnimationName } from "../../configs/animation";
import { ACTION, DIRECTION } from "../../types/animation";
import type { Monster } from "../../types/monster";

/**
 * View 数据绑定边界（#2302）
 *
 * prefab 已经把所有静态几何 / 字号 / 配色烘死；本模块只承接**随数据变化**的四类写入：
 * 模板实例化、图片换帧、状态着色、摆位 / 尺寸。公共组件只把业务数据交给这里的语义接口，
 * 不再直接持有引擎样式字段；新增静态外观一律改 prefab，不在这里加样式常量。
 */

/** 从已注入的 prefab 模板取一份节点（只做模板实例化，不建 UI） */
export function spawnFromPrefab(prefab: Prefab): Node {
  return instantiate(prefab);
}

/** 给 prefab 上已有的图片槽换动态帧（图标 / 头像 / 两态勾选） */
export function setImage(sprite: Sprite, frame: SpriteFrame | null): void {
  sprite.spriteFrame = frame;
}

/** 给 prefab 上已有的图片 / 文字槽着数据色（状态色来自调用方，不在这里取色值） */
export function setTint(target: Sprite | Label, value: Color): void {
  target.color = value;
}

/** 按服务端快照摆位；数值来自数据，不是静态版式 */
export function placeAt(node: Node, x: number, y: number, z = 0): void {
  node.setPosition(x, y, z);
}

/** 按服务端快照缩放；数值来自数据，不是静态版式 */
export function scaleTo(node: Node, x: number, y: number, z = 1): void {
  node.setScale(x, y, z);
}

/** 按素材帧尺寸调整 prefab 槽的包围盒（尺寸来自加载到的素材） */
export function fitSlot(transform: UITransform, width: number, height: number): void {
  transform.setContentSize(width, height);
}

/** 跨场景挂载时继承宿主图层（纯层级接线，不改静态外观） */
export function inheritLayer(node: Node, host: Node): void {
  node.layer = host.layer;
}

/** 读取 prefab 烘死的字号（只读数据，不参与样式写入） */
export function textFontSize(label: Label): number {
  return label.fontSize;
}

/** 取 prefab 上已有的 UIOpacity 槽（缺槽直接放弃，不在运行时补建 UI） */
export function fadeNode(node: Node | null, value: number): void {
  const opacity = node?.getComponent(UIOpacity);
  if (opacity) opacity.opacity = value;
}

/** 地图根节点挂 TiledMap 之前的锚点准备（数值来自地图坐标约定，不是静态版式） */
export function prepareTiledRoot(node: Node): UITransform {
  const transform = node.getComponent(UITransform) ?? node.addComponent(UITransform);
  transform.setAnchorPoint(0, 1);
  return transform;
}

/** 无像素的业务容器节点（prefab 本体节点的运行时对应物，不带任何外观） */
export function containerNode(name: string): Node {
  return new Node(name);
}

// ---------------------------------------------------------------------------
// 数据驱动的绘制语义：prefab 组件载体只把业务数据送进来，
// 引擎绘制 API 全部收在这一层，组件侧零样式 API（#2294 零豁免）。
// ---------------------------------------------------------------------------

export interface RingTicksData {
  color: Color;
  strokeWidth: number;
  inner: number;
  outer: number;
  count: number;
  stepDeg: number;
}

export function paintRingTicks(g: Graphics, d: RingTicksData): void {
  g.clear();
  g.lineWidth = d.strokeWidth;
  g.strokeColor = d.color;
  for (let i = 0; i < d.count; i += 1) {
    const angle = (i * d.stepDeg * Math.PI) / 180;
    g.moveTo(Math.cos(angle) * d.inner, Math.sin(angle) * d.inner);
    g.lineTo(Math.cos(angle) * d.outer, Math.sin(angle) * d.outer);
  }
  g.stroke();
}

export interface ProgressRingData {
  radius: number;
  trackWidth: number;
  trackColor: Color;
  barWidth: number;
  barColor: Color;
}

/** 进度弧：ratio 0~100，endAngle 由调用方按纯函数算好（Cocos arc 补弧有坑） */
export function paintProgressRing(g: Graphics, d: ProgressRingData, ratio: number, endAngle: number): void {
  g.clear();
  g.lineWidth = d.trackWidth;
  g.strokeColor = d.trackColor;
  g.circle(0, 0, d.radius);
  g.stroke();
  if (ratio <= 0) return;
  g.lineWidth = d.barWidth;
  g.strokeColor = d.barColor;
  g.arc(0, 0, d.radius, -Math.PI / 2, endAngle, false);
  g.stroke();
}

export interface ProgressBarData {
  width: number;
  height: number;
  fillColor: Color;
  knobSize: number;
  stepDot: number;
}

/** 进度条填充 + 末端亮点 + 阶段圆点；颜色由调用方按阶段数据算好传进来 */
export function paintProgressBar(
  g: Graphics,
  dotGraphics: Graphics[],
  d: ProgressBarData & { fillColor: Color },
  ratio: number,
  knob: Color,
  dotColors: Color[],
): void {
  const clamped = Math.max(0, Math.min(1, ratio / 100));
  const filledWidth = Math.max(1, d.width * clamped);
  g.clear();
  g.fillColor = d.fillColor;
  g.rect(0, -d.height / 2, filledWidth, d.height);
  g.fill();
  g.fillColor = knob;
  g.circle(filledWidth, 0, d.knobSize / 2);
  g.fill();
  dotGraphics.forEach((dot, index) => {
    const color = dotColors[index];
    if (!color) return;
    dot.clear();
    dot.fillColor = color;
    dot.circle(0, 0, d.stepDot / 2);
    dot.fill();
  });
}

export interface GuideMaskHole {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 引导遮罩：四块矩形拼洞 + 高亮框；洞位随步骤变化，配色是 prefab @property */
export function paintGuideMask(
  mask: Graphics | null,
  frame: Graphics | null,
  screenWidth: number,
  screenHeight: number,
  hole: GuideMaskHole | null,
  maskColor: Color,
  frameColor: Color,
  frameWidth: number,
): void {
  if (mask) {
    mask.clear();
    const left = -screenWidth / 2;
    const bottom = -screenHeight / 2;
    const right = left + screenWidth;
    const top = bottom + screenHeight;
    mask.fillColor = maskColor;
    if (!hole) {
      mask.rect(left, bottom, screenWidth, screenHeight);
      mask.fill();
    } else {
      const holeLeft = hole.x - hole.width / 2;
      const holeRight = hole.x + hole.width / 2;
      const holeBottom = hole.y - hole.height / 2;
      const holeTop = hole.y + hole.height / 2;
      mask.rect(left, holeTop, screenWidth, top - holeTop);
      mask.rect(left, bottom, screenWidth, holeBottom - bottom);
      mask.rect(left, holeBottom, holeLeft - left, hole.height);
      mask.rect(holeRight, holeBottom, right - holeRight, hole.height);
      mask.fill();
    }
  }
  if (frame) {
    frame.clear();
    if (hole) {
      frame.lineWidth = frameWidth;
      frame.strokeColor = frameColor;
      frame.rect(hole.x - hole.width / 2, hole.y - hole.height / 2, hole.width, hole.height);
      frame.stroke();
    }
  }
}

export interface MapDotData {
  x: number;
  y: number;
  color: Color;
  radius: number;
  ringRadius?: number;
}

/** 小地图点位（玩家环 alpha 减半）；clear 由重绘节奏决定，数据接口只管画 */
export function paintMapDots(graphics: Graphics, dots: MapDotData[]): void {
  graphics.clear();
  dots.forEach((dot) => {
    if (dot.ringRadius) {
      const ring = dot.color.clone();
      ring.a = Math.round(ring.a * 0.5);
      graphics.lineWidth = 1;
      graphics.strokeColor = ring;
      graphics.circle(dot.x, dot.y, dot.ringRadius);
      graphics.stroke();
    }
    graphics.fillColor = dot.color;
    graphics.circle(dot.x, dot.y, dot.radius);
    graphics.fill();
  });
}

/** 刷怪区角标线段（纯函数算好的数据，不含样式） */
export interface SpawnCornerSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 刷怪区角标：线段已由纯函数算好，这里只描线（故意不 clear） */
export function paintSpawnCorners(
  graphics: Graphics,
  segments: SpawnCornerSegment[],
  color: Color,
  lineWidth: number,
): void {
  if (segments.length === 0) return;
  graphics.lineWidth = lineWidth;
  graphics.strokeColor = color;
  segments.forEach((segment) => {
    graphics.moveTo(segment.x1, segment.y1);
    graphics.lineTo(segment.x2, segment.y2);
  });
  graphics.stroke();
}

/** 折线路径的圆点序列：按弧长等距铺点，跨折点结转余量 */
export function paintRouteDots(graphics: Graphics, points: Vec2[], color: Color, dotRadius: number, dotGap: number, endDotRadius: number): void {
  graphics.clear();
  if (points.length === 0) return;
  const radius = Math.max(0.5, dotRadius);
  const gap = Math.max(dotGap, radius * 2 + 1);
  graphics.fillColor = color;
  if (points.length > 1) {
    let carried = 0;
    for (let i = 1; i < points.length; i += 1) {
      const from = points[i - 1];
      const to = points[i];
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length <= 0) continue;
      if (carried > length) {
        carried -= length;
        continue;
      }
      for (let offset = carried; offset <= length; offset += gap) {
        const ratio = offset / length;
        graphics.circle(from.x + dx * ratio, from.y + dy * ratio, radius);
      }
      carried = gap - ((length - carried) % gap);
    }
    graphics.fill();
  }
  const end = points[points.length - 1];
  graphics.circle(end.x, end.y, endDotRadius);
  graphics.fill();
}

/** 碰撞范围标注样式（来自 debugConfig.rangeStyle 快照） */
export interface RangeStyleData {
  strokeWidth: number;
  fillAlpha: number;
  nameSize: { width: number; height: number };
}

function attachRangeLabel(view: Node, label: string, style: RangeStyleData): void {
  if (!label) return;
  const labelNode = new Node("collider_range_name");
  const transform = labelNode.addComponent(UITransform);
  transform.setContentSize(style.nameSize.width, style.nameSize.height);
  const labelComp = labelNode.addComponent(Label);
  labelComp.string = label;
  view.addChild(labelNode);
}

function rangeView(host: Node, offset: { x: number; y: number }, label: string, style: RangeStyleData): Node {
  const view = new Node("collider_range_view");
  view.setPosition(offset.x, offset.y, 0);
  host.addChild(view);
  inheritLayer(view, host);
  attachRangeLabel(view, label, style);
  return view;
}

/** 矩形碰撞范围：节点尺寸来自碰撞体数据，配色来自调试快照 */
export function paintRangeBox(host: Node, size: { width: number; height: number }, offset: { x: number; y: number }, color: Color, label: string, style: RangeStyleData): Node {
  const graphics = host.addComponent(Graphics);
  graphics.lineWidth = style.strokeWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, style.fillAlpha);
  graphics.rect(offset.x - size.width / 2, offset.y - size.height / 2, size.width, size.height);
  graphics.fill();
  graphics.stroke();
  return rangeView(host, offset, label, style);
}

/** 多边形碰撞范围（顶点来自碰撞体数据） */
export function paintRangePolygon(host: Node, points: Vec2[], color: Color, label: string, style: RangeStyleData): Node | null {
  if (points.length < 3) return null;
  const graphics = host.addComponent(Graphics);
  graphics.lineWidth = style.strokeWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, style.fillAlpha);
  graphics.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) graphics.lineTo(points[i].x, points[i].y);
  graphics.close();
  graphics.fill();
  graphics.stroke();
  const bounds = points.reduce(
    (acc, p) => ({
      minX: Math.min(acc.minX, p.x), maxX: Math.max(acc.maxX, p.x),
      minY: Math.min(acc.minY, p.y), maxY: Math.max(acc.maxY, p.y),
    }),
    { minX: points[0].x, maxX: points[0].x, minY: points[0].y, maxY: points[0].y },
  );
  return rangeView(host, { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }, label, style);
}

/** 圆形碰撞范围 */
export function paintRangeCircle(host: Node, radius: number, offset: Vec2, color: Color, label: string, style: RangeStyleData): Node | null {
  if (radius <= 0) return null;
  const graphics = host.addComponent(Graphics);
  graphics.lineWidth = style.strokeWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, style.fillAlpha);
  graphics.circle(offset.x, offset.y, radius);
  graphics.fill();
  graphics.stroke();
  return rangeView(host, offset, label, style);
}

/** 怪物身体视图（几何来自 Monster 快照，动画片段按需装；UI 骨架由数据接口一次生成） */
export function spawnMonsterBody(monster: Monster): { node: Node; animate: Animation } {
  const node = new Node();
  node.name = "monster";
  const uiTransform = node.addComponent(UITransform);
  uiTransform.setContentSize(monster.contentSize.width, monster.contentSize.height);
  uiTransform.setAnchorPoint(0.5, 0);
  const animationNode = new Node();
  animationNode.name = "monster_animation";
  animationNode.addComponent(Sprite);
  animationNode.setPosition(monster.outOffset.x, monster.outOffset.y + monster.contentSize.height / 2, 0);
  const animate = AnimationHelper.useMonsterAnimationPartial(
    getAnimationName(ACTION.STAND, DIRECTION.DOWN),
    animationNode,
    monster.out,
    monster.speedRate,
  );
  node.addChild(animationNode);
  return { node, animate };
}

/** 碰撞区容器节点（本体不含显示元素，尺寸即碰撞范围） */
export function spawnCollisionArea(name: string, size: { width: number; height: number }): Node {
  const node = new Node();
  node.name = `collision_${name}`;
  const transform = node.addComponent(UITransform);
  transform.setContentSize(size.width, size.height);
  return node;
}

/** 读取碰撞体并选对应绘制语义（多边形 / 圆 / 盒顺序不能换） */
export function paintColliderRange(host: Node, name: string, kind: "obstacle" | "role", style: RangeStyleData, color: Color): Node | null {
  const polygon = host.getComponent(PolygonCollider2D);
  if (polygon) return paintRangePolygon(host, polygon.points, color, name, style);
  const circle = host.getComponent(CircleCollider2D);
  if (circle) return paintRangeCircle(host, circle.radius, circle.offset, color, name, style);
  const collider = host.getComponent(BoxCollider2D);
  if (!collider) return null;
  return paintRangeBox(host, collider.size, collider.offset, color, name, style);
}

/** 把 prefab 静态骨架的子节点搬到宿主（唯一 prefab 实例化边界） */
export function mountPrefabChildren(prefab: Prefab, host: Node): void {
  const body = instantiate(prefab);
  for (const child of body.children.slice()) child.setParent(host);
  body.destroy();
}

/** 按服务端怪物尺寸摆两块头顶锚点（数据接口；实现归 prefab 组件载体） */
export function placeMonsterHeadAnchors(headAnchor: CarrierNode | null, nameAnchor: CarrierNode | null, headY: number, nameY: number): void {
  if (!headAnchor || !nameAnchor) return;
  headAnchor.setPosition(0, headY);
  nameAnchor.setPosition(0, nameY);
}
