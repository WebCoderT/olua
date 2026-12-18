import { plainPoint } from "./MapPointMath";

import StorageManager from "../../core/StorageManager";
import AutoBattle from "../../core/AutoBattle";
import { isNearTeleport } from "./teleportHit";
import type { MapId } from "../../../types/map";

/**
 * 一扇门的「用一下」参数（世界坐标 + 换图参数）
 *
 * 两个调用点的字段名不同，各自挑出来传进来，这里不做任何换算：
 * - 世界场景：`MapObjectSpawner.interactTeleport`（快照 `maps[].teleports[]` 的放置行）
 * - 小地图弹窗：`MapPreviewDialog.useTeleport`（标记表 `TeleportMark`）
 *
 * 两边必须走同一份实现（#1552）：走近判定、走过去再触发、落点参数只要有一边单独写，
 * 迟早出现「弹窗里点一下能过去、世界里点一下没反应」这种解释不清的差异。
 */
export interface TeleportTarget {
  /** 门脚下：**世界坐标**（快照 `x / y`；名字条 / 立绘偏移不影响它） */
  wx: number;
  wy: number;
  /** 目标图 id（放置行 `toMapId`） */
  toMapId: string;
  /** 进门后的落点（放置行 `toX / toY`；由 `MapTransition` 记成待落点，`GameMap` 进图取） */
  toX: number;
  toY: number;
}

/**
 * 用一扇门的结果（调用方据此决定要不要提示）
 *
 * - `fired`：已在走近半径内，当场发起换图；
 * - `walking`：受理了「走过去再换」，角色正在路上（中途手动移动 / 新寻路会取消，与 NPC 同一条路径）；
 * - `refused`：主角未就绪（死亡 / 寻路不可用），什么都没发生 —— 只有这里值得给一句提示。
 */
export type TeleportUseResult = "fired" | "walking" | "refused";

/**
 * 用一扇门（#1541 弹窗点击 / #1552 世界点击共用）
 *
 * 行为与点 NPC 完全同构（`MapObjectSpawner.interactNpc`）：
 * 1. 角色离门脚下 ≤ `nearRadius` → **直接换图**（不必先跑到门口再点一次）；
 * 2. 否则自动寻路到门脚下，进入范围再换图 —— 门有 100×60 挡位（#1545），
 *    A* 会把目标格吸附到门边可走格，角色贴到盒子边上就进圈。
 *
 * 落点只有这一处来源：`changeOnMap(toMapId, {x: toX, y: toY})`，不接受调用方另写一份位置。
 *
 * @param target     门（世界坐标 + 换图参数）
 * @param nearRadius 走近半径（**世界像素**；世界里与 NPC 点击同一个 120，弹窗读配置同值）
 * @returns 结果见 `TeleportUseResult`
 */
export function useTeleport(target: TeleportTarget, nearRadius: number): TeleportUseResult {
  const fire = () => StorageManager.changeOnMap(target.toMapId as MapId, { x: target.toX, y: target.toY });
  const me = AutoBattle.getRolePosition();
  if (me && isNearTeleport(me.x, me.y, target, nearRadius)) {
    fire();
    return "fired";
  }
  // 走过去：目标点 = 门脚下（格子被门的挡位占住时 A* 会吸附到门边可走格，进范围即触发）；
  // 玩家手动移动 / 新寻路都会取消它
  const accepted = AutoBattle.requestMoveToNear(plainPoint(target.wx, target.wy), plainPoint(target.wx, target.wy), nearRadius, fire);
  return accepted ? "walking" : "refused";
}
