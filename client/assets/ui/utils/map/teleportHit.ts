/**
 * 小地图弹窗上「点中了哪扇传送门」与「走近了没有」（纯函数，无引擎依赖）
 *
 * 单测见 `client/tools/test-map-teleports.cjs`（F 段）。
 *
 * 为什么单独抽出来：命中判定同时吃两套坐标（**屏幕像素**的命中半径 / **预览图局部坐标**的标记点），
 * 还要随视图缩放折算，写在 UI 类里只能靠读代码确认。这里两个函数各回答一个问题：
 * 「这一下点的是哪扇门」与「人走到门口了没有」。
 *
 * 口径：
 * - 命中半径按 `1/zoom` 折算 —— 标记层被放大 zoom 倍，屏幕上 12px 在局部坐标里只有 12/zoom；
 * - 只判**平面距离**（`Math.hypot`），门脚下就是快照里的 `x / y`（与节点锚点同口径）；
 * - 「走近」只是体验判断，**不是安全边界**：换图门槛仍由服务端 `mapEnter` 按等级 / 战力校验，
 *   `MapTeleportDialog` 本来就能在任意位置切任意图。
 */

/** 一扇门在小地图上的全部信息（世界坐标用于走近判定，局部坐标用于命中判定） */
export interface TeleportMark {
  /** 放置行 id（快照 `maps[].teleports[].id`，服务端分配；节点名与排查都用它） */
  id: string;
  /** 显示名（放置行 `label`，如「桃源山脉」） */
  label: string;
  /** 门脚下：**世界坐标**（快照 `x / y`，触发点；名字条的偏移不影响它） */
  wx: number;
  wy: number;
  /** 白点在预览图上的**局部坐标**（与标记层同一坐标系，锚点中心） */
  x: number;
  y: number;
  /** 目标图与落点（换图参数，原样来自快照） */
  toMapId: string;
  toX: number;
  toY: number;
}

/**
 * 点中了哪扇门（取最近的一扇；都不在命中半径内返回 null）
 *
 * @param marks     本图全部门的标记（局部坐标）
 * @param x         点击点在预览图上的局部 x
 * @param y         点击点在预览图上的局部 y
 * @param hitRadius 命中半径（**屏幕像素**，配置 `marker.teleportHitRadius`）
 * @param zoom      当前视图缩放：标记层被放大 zoom 倍，屏幕半径折回局部坐标要除以它
 */
export function pickTeleportMark(marks: TeleportMark[], x: number, y: number, hitRadius: number, zoom: number): TeleportMark | null {
  if (!marks.length) return null;
  const radius = zoom > 0 ? hitRadius / zoom : hitRadius;
  let picked: TeleportMark | null = null;
  let best = radius;
  for (const mark of marks) {
    const distance = Math.hypot(mark.x - x, mark.y - y);
    // `<= best`：后出现的更近就顶掉前一个 —— 两扇门挤在一起时点谁近算谁
    if (distance <= best) {
      best = distance;
      picked = mark;
    }
  }
  return picked;
}

/**
 * 角色是否已经走近这扇门（世界像素）
 *
 * 只用到门的 `wx / wy`，所以参数类型收窄成这两项 —— 世界场景的门点位（`maps[].teleports[]`
 * 放置行）与弹窗的 `TeleportMark` 都能直接传，走近口径只有这一份实现（#1552）。
 *
 * @param roleX  角色世界 x
 * @param roleY  角色世界 y
 * @param mark   门（用它的 `wx / wy`）
 * @param radius 走近半径（世界像素，配置 `marker.teleportNearRadius`）
 */
export function isNearTeleport(roleX: number, roleY: number, mark: { wx: number; wy: number }, radius: number): boolean {
  return Math.hypot(mark.wx - roleX, mark.wy - roleY) <= radius;
}
