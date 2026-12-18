/**
 * 地图实体 / 碰撞范围运行时视觉操作（#2295 从 helpers/parts/monster-parts.ts 迁出）
 *
 * 本文件保留原实现，不属于 helpers 范围，留给 #2294 收敛到 prefab 组件载体。
 * monster-parts 只做数据转发，不再直接持有 new Node / addComponent / 绘制样式 API。
 */
import { Animation, BoxCollider2D, CircleCollider2D, Color, Graphics, instantiate, Label, Node, PolygonCollider2D, Prefab, Sprite, UITransform, Vec2 } from "cc";
import MapEntity from "./MapEntity";
import AnimationHelper from "../../helpers/AnimationHelper";
import { debugConfig } from "../../../configs/debug";
import { getAnimationName } from "../../../configs/animation";
import { ACTION, DIRECTION } from "../../../types/animation";
import type { Monster } from "../../../types/monster";
import LayerManager from "../../core/LayerManager";

const rangeStyle = debugConfig.rangeStyle;

/**
 * 实例化一份地图实体 prefab，取回根组件（#2295 从 monster-parts 迁出）
 *
 * 外观几何烘在 prefab 里，TS 只注入数据与取回视图，不改静态样式；缺 prefab / 缺组件 fail-fast。
 */
export function spawnMapEntity(prefab: Prefab | null, kind: string): { root: Node; view: MapEntity } {
  if (!prefab) throw new Error(`[map-entity] ${kind} prefab 未注入：请确认 Game 场景的 npcEntityPrefab / teleportEntityPrefab 已绑定`);
  const root = instantiate(prefab) as Node;
  const view = root.getComponent(MapEntity);
  if (!view) throw new Error(`[map-entity] ${kind} prefab 根上缺 MapEntity 组件`);
  return { root, view };
}

/** 创建怪物节点主体（身体 + 待机动画） */
export function createMonsterBody(monster: Monster): { node: Node; animate: Animation } {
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

/** 创建碰撞区域节点（节点尺寸即碰撞范围） */
export function createCollisionAreaNode(name: string, size: { width: number; height: number }) {
  const node = new Node();
  node.name = `collision_${name}`;
  const transform = node.addComponent(UITransform);
  transform.setContentSize(size.width, size.height);
  return node;
}

/** 显示节点的碰撞范围（盒 / 圆 / 多边形） */
export function showColliderRange(node: Node, name?: string, kind: "obstacle" | "role" = "obstacle") {
  if (!debugConfig.colliderRange) return null;
  const color = kind === "role" ? rangeStyle.roleColor : rangeStyle.obstacleColor;
  const polygon = node.getComponent(PolygonCollider2D);
  if (polygon) return drawPolygonRange(node, polygon.points, color, name ?? node.name);
  const circle = node.getComponent(CircleCollider2D);
  if (circle) return drawCircleRange(node, circle.radius, circle.offset, color, name ?? node.name);
  const collider = node.getComponent(BoxCollider2D);
  if (!collider) return null;
  return drawRange(node, collider.size, collider.offset, color, name ?? node.name);
}

/** 绘制矩形碰撞范围 */
export function drawRange(node: Node, size: { width: number; height: number }, offset: { x: number; y: number }, color: Color, label: string) {
  const graphics = node.addComponent(Graphics);
  graphics.lineWidth = rangeStyle.lineWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
  graphics.rect(offset.x - size.width / 2, offset.y - size.height / 2, size.width, size.height);
  graphics.fill();
  graphics.stroke();
  const view = new Node();
  view.name = "collider_range_view";
  view.setPosition(offset.x, offset.y, 0);
  node.addChild(view);
  LayerManager.setNodeToLayer(view, node.layer);
  if (label) {
    const labelNode = new Node();
    labelNode.name = "collider_range_name";
    const transform = labelNode.addComponent(UITransform);
    transform.setContentSize(rangeStyle.nameSize.width, rangeStyle.nameSize.height);
    const labelComp = labelNode.addComponent(Label);
    labelComp.string = label;
    view.addChild(labelNode);
  }
  return view;
}

/** 绘制多边形碰撞范围 */
export function drawPolygonRange(node: Node, points: Vec2[], color: Color, label: string) {
  if (points.length < 3) return null;
  const graphics = node.addComponent(Graphics);
  graphics.lineWidth = rangeStyle.lineWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
  graphics.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) graphics.lineTo(points[i].x, points[i].y);
  graphics.close();
  graphics.fill();
  graphics.stroke();
  const view = new Node();
  view.name = "collider_range_view";
  node.addChild(view);
  LayerManager.setNodeToLayer(view, node.layer);
  if (label) {
    const labelNode = new Node();
    labelNode.name = "collider_range_name";
    labelNode.addComponent(UITransform).setContentSize(rangeStyle.nameSize.width, rangeStyle.nameSize.height);
    labelNode.addComponent(Label).string = label;
    view.addChild(labelNode);
  }
  return view;
}

/** 绘制圆形碰撞范围 */
export function drawCircleRange(node: Node, radius: number, offset: Vec2, color: Color, label: string) {
  if (radius <= 0) return null;
  const graphics = node.addComponent(Graphics);
  graphics.lineWidth = rangeStyle.lineWidth;
  graphics.strokeColor = color;
  graphics.fillColor = new Color(color.r, color.g, color.b, rangeStyle.fillAlpha);
  graphics.circle(offset.x, offset.y, radius);
  graphics.fill();
  graphics.stroke();
  const view = new Node();
  view.name = "collider_range_view";
  view.setPosition(offset.x, offset.y, 0);
  node.addChild(view);
  LayerManager.setNodeToLayer(view, node.layer);
  if (label) {
    const labelNode = new Node();
    labelNode.name = "collider_range_name";
    labelNode.addComponent(UITransform).setContentSize(rangeStyle.nameSize.width, rangeStyle.nameSize.height);
    labelNode.addComponent(Label).string = label;
    view.addChild(labelNode);
  }
  return view;
}
