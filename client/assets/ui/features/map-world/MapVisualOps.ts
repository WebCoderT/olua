/**
 * 地图实体 / 碰撞范围运行时视觉操作（#2295 从 helpers/parts/monster-parts.ts 迁出）
 *
 * #2294 零豁免：所有节点/绘制 API 已收进 `helpers/parts/view-bindings.ts` 的数据接口，
 * 本文件只把业务数据（Monster 快照、碰撞体尺寸、调试配色）转交给那个边界，
 * 自身不再持有 new Node / addComponent / setPosition / Graphics 样式 API。
 */
import { Animation, Color, Node, Prefab, Vec2, instantiate } from "cc";
import MapEntity from "./MapEntity";
import { debugConfig } from "../../../configs/debug";
import type { Monster } from "../../../types/monster";
import {
  paintColliderRange,
  paintRangeBox,
  paintRangeCircle,
  paintRangePolygon,
  spawnCollisionArea,
  spawnMonsterBody,
} from "../../helpers/parts/view-bindings";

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

/** 创建怪物节点主体（身体 + 待机动画；视图骨架由数据接口一次生成） */
export function createMonsterBody(monster: Monster): { node: Node; animate: Animation } {
  return spawnMonsterBody(monster);
}

/** 创建碰撞区域节点（节点尺寸即碰撞范围） */
export function createCollisionAreaNode(name: string, size: { width: number; height: number }) {
  return spawnCollisionArea(name, size);
}

/** 显示节点的碰撞范围（盒 / 圆 / 多边形；样式来自 debugConfig 快照） */
export function showColliderRange(node: Node, name?: string, kind: "obstacle" | "role" = "obstacle") {
  if (!debugConfig.colliderRange) return null;
  const color = kind === "role" ? rangeStyle.roleColor : rangeStyle.obstacleColor;
  return paintColliderRange(node, name ?? node.name, kind, rangeStyle, color);
}

/** 绘制矩形碰撞范围 */
export function drawRange(node: Node, size: { width: number; height: number }, offset: { x: number; y: number }, color: Color, label: string) {
  return paintRangeBox(node, size, offset, color, label, rangeStyle);
}

/** 绘制多边形碰撞范围 */
export function drawPolygonRange(node: Node, points: Vec2[], color: Color, label: string) {
  return paintRangePolygon(node, points, color, label, rangeStyle);
}

/** 绘制圆形碰撞范围 */
export function drawCircleRange(node: Node, radius: number, offset: Vec2, color: Color, label: string) {
  return paintRangeCircle(node, radius, offset, color, label, rangeStyle);
}
