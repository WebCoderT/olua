import type { MapCollision } from "../../api";

/**
 * 碰撞多边形剪贴板（#1560）
 *
 * ## 为什么存在
 *
 * `maps.src_map_id`（#1401）允许「一张客户端 TMX → 多张服务端地图」：同一个地图文件复用出
 * 好几张图，几何完全一样。但碰撞盒（`map_collisions`）挂在 `map_id` 上，每张派生图都得把
 * 同一套墙重画一遍 —— 一张图几十到两百多块，纯重复劳动，漏一块就是「这张图能穿墙」。
 *
 * 于是给「复制本图全部 / 粘贴到本图」：复制一次，粘到所有复用同一份 TMX 的图。
 *
 * ## 为什么存 localStorage 而不是服务端
 *
 * 剪贴板是**本机操作态**，不是配置：它没有「谁都能看见」的语义，也不该占一张表。
 * 存 localStorage 的好处是跨图跳转、刷新页面、甚至关掉标签页再回来都还在 ——
 * 运营的真实节奏是「复制 A → 翻列表找 B → 粘 → 再找 C → 粘」，中间会跳好几次页面。
 *
 * ## 结构校验为什么这么啰嗦
 *
 * localStorage 是用户和插件都能改的地方。坏数据（被截断的 JSON、手改出来的 `"polygons": [1,2]`）
 * 如果直接进画布，报错会出现在很难定位的地方。读取时一律「结构不对就当没有」，
 * 让按钮退回「不可粘贴」，而不是让页面崩在一个跟剪贴板无关的位置。
 */
export type CollisionClipboard = {
  /** 来源地图 id（提示里说「来自 #xx」） */
  fromMapId: string;
  /** 来源地图名称（运营认名字比认 id 快） */
  fromLabel: string;
  /** 来源图的像素尺寸：与目标图不同就提示「坐标可能对不上」 */
  width: number;
  height: number;
  /** 顶点序列（世界坐标，与 `map_collisions.points` / 接口同构，不做任何换算） */
  polygons: number[][][];
  /** 复制时间（毫秒），提示里显示「几分钟前复制的」 */
  copiedAt: number;
};

/** 存储键（统一前缀，避免与同域其它应用撞车） */
const STORAGE_KEY = "olua.mapCollisionClipboard";

/** 一份顶点序列是否是「至少 3 个 [数字, 数字]」——只做结构检查，语义校验交给服务端 */
function isPoints(value: unknown): value is number[][] {
  if (!Array.isArray(value) || value.length < 3) return false;
  return value.every(
    (point) => Array.isArray(point) && point.length === 2 && point.every((n) => typeof n === "number" && Number.isFinite(n)),
  );
}

/** 读剪贴板；没有 / 坏数据 / 空清单一律当「没有」 */
export function readCollisionClipboard(): CollisionClipboard | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CollisionClipboard>;
    if (
      typeof parsed?.fromMapId !== "string" ||
      typeof parsed.fromLabel !== "string" ||
      !Array.isArray(parsed.polygons) ||
      parsed.polygons.length === 0 ||
      !parsed.polygons.every(isPoints)
    ) {
      return null;
    }
    return {
      fromMapId: parsed.fromMapId,
      fromLabel: parsed.fromLabel,
      width: typeof parsed.width === "number" ? parsed.width : 0,
      height: typeof parsed.height === "number" ? parsed.height : 0,
      polygons: parsed.polygons,
      copiedAt: typeof parsed.copiedAt === "number" ? parsed.copiedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * 把一张图的全部碰撞写进剪贴板
 *
 * `detail` 只取需要的四样：id / 名称 / 像素尺寸 / 碰撞清单 —— 传整个 `MapDetail` 也行，
 * 这样调用方不用先拼一个子对象。
 *
 * 空清单返回 `null`（不写剪贴板）：复制一张没有碰撞的图应该提示「本图没有碰撞」，
 * 而不是把上一次的剪贴板覆盖成空的 —— 后者会让「好不容易复制好的那批」凭空消失。
 */
export function copyMapCollisions(detail: {
  id: string;
  label: string;
  width: number;
  height: number;
  collisions: MapCollision[];
}): CollisionClipboard | null {
  if (detail.collisions.length === 0) return null;
  const clip: CollisionClipboard = {
    fromMapId: detail.id,
    fromLabel: detail.label,
    width: detail.width,
    height: detail.height,
    polygons: detail.collisions.map((box) => box.points.map(([x, y]) => [x, y])),
    copiedAt: Date.now(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clip));
  } catch {
    // 配额满 / 隐私模式禁写：剪贴板本来就是便利功能，写不进去不该影响页面（本次会话仍可用）
  }
  return clip;
}
