import { equipAlignsApi, equipInAlignsApi, SKILL_ACTION_LABELS } from "../api";
import catalogJson from "../data/equip-align.catalog.json";
import type { Atlas } from "../pages/equipAlign/atlas";
import { frameBaseOf, hasDualSexFrames } from "../pages/equipAlign/atlas";
import { loadAtlas, loadInImage } from "../pages/equipAlign/assets";
import type { Vec2 } from "../pages/equipAlign/model";
import { contentRect, normalizePositions } from "../pages/equipAlign/model";
import { GAME_RES_ROOT } from "./GameImage";

/**
 * 装备内观 / 外观预览的共享纯逻辑
 *
 * 卡片与两个放大弹窗都从这里取几何、帧序列与绘制函数，保证「卡片上看到的」
 * 与「弹窗里放大的」「游戏里穿上的」是同一套口径：
 *   - 内观：角色弹窗 200×260 显示区，原点 = 框底中点、y 向上，静态裸模 + 静态衣服/武器；
 *   - 外观：客户端 40×70 显示区，内容矩形按 `equipAlign/model.contentRect` 还原，
 *     衣服整表自带身体、不另叠裸模；几何取 `equip_in_aligns` / `equip_aligns` 已保存覆写，
 *     没有则用装备行出厂值。
 */

export type InGeometry = { inScaleX: number; inScaleY: number; inPosition: Vec2 };
export type OutGeometry = { outScale: number; outPositions: Vec2[]; manual: boolean };
export type SavedAligns = { in: Record<string, InGeometry>; out: Record<string, OutGeometry> };

export interface PreviewEquipment {
  id: string;
  slot: string;
  sex: string;
  inAtlas: string;
  outAtlas: string;
  inScaleX: number;
  inScaleY: number;
  inPosX: number;
  inPosY: number;
  outScale: number;
  outPositions: Array<{ x: number; y: number }>;
}

interface CatalogRole {
  id: string;
  label: string;
  atlas: string;
  in: string;
  inScale: [number, number];
  inPosition: Vec2;
  outScale: number;
  outPositions: Vec2[];
  manual: boolean;
}

export const IN_SLOT_WIDTH = 200;
export const IN_SLOT_HEIGHT = 260;
export const BODY_SIZE = catalogJson.body;
export const DIRECTIONS = ["up", "right_up", "right", "right_down", "down", "left_down", "left", "left_up"] as const;

const ROLES = catalogJson.role as unknown as CatalogRole[];

export function roleOf(sex: string): CatalogRole {
  return ROLES.find((entry) => entry.id === (sex === "2" ? "2" : "1")) ?? ROLES[0];
}

/** 装备 sex → 预览性别（1 男 / 2 女；全性别 3 默认按男预览，可手动切女） */
export function previewSexOf(sex: string): "1" | "2" {
  return sex === "2" ? "2" : "1";
}

export { hasDualSexFrames };

/** 内观几何覆写表 */
export async function loadSavedInAligns(): Promise<Record<string, InGeometry>> {
  const result = await equipInAlignsApi.list({ silent: true });
  const saved: Record<string, InGeometry> = {};
  for (const row of result.list) {
    saved[row.id] = {
      inScaleX: row.inScaleX > 0 ? row.inScaleX : 1,
      inScaleY: row.inScaleY > 0 ? row.inScaleY : 1,
      inPosition: [Number(row.inPosition?.x) || 0, Number(row.inPosition?.y) || 0],
    };
  }
  return saved;
}

/** 外观几何覆写表 */
export async function loadSavedOutAligns(): Promise<Record<string, OutGeometry>> {
  const result = await equipAlignsApi.list({ silent: true });
  const saved: Record<string, OutGeometry> = {};
  for (const row of result.list) {
    saved[row.id] = {
      outScale: row.outScale > 0 ? row.outScale : 1,
      outPositions: normalizePositions((row.outPositions ?? []).map((point) => [point.x, point.y] as Vec2)),
      manual: row.outManual === true,
    };
  }
  return saved;
}

/** 一次拉两张对齐覆写表（装备配置卡片页只拉一次，传给所有卡片） */
export async function loadSavedAligns(): Promise<SavedAligns> {
  const [inAligns, outAligns] = await Promise.all([loadSavedInAligns(), loadSavedOutAligns()]);
  return { in: inAligns, out: outAligns };
}

export function inGeometryOf(item: PreviewEquipment, saved: SavedAligns, role: CatalogRole): {
  itemGeo: InGeometry;
  roleGeo: InGeometry;
  isSaved: boolean;
} {
  const key = `${item.slot}:${item.id}`;
  const roleKey = `role:${role.id}`;
  return {
    itemGeo: saved.in[key] ?? {
      inScaleX: item.inScaleX > 0 ? item.inScaleX : 1,
      inScaleY: item.inScaleY > 0 ? item.inScaleY : 1,
      inPosition: [item.inPosX, item.inPosY],
    },
    roleGeo: saved.in[roleKey] ?? {
      inScaleX: role.inScale[0] > 0 ? role.inScale[0] : 1,
      inScaleY: role.inScale[1] > 0 ? role.inScale[1] : 1,
      inPosition: [role.inPosition[0], role.inPosition[1]],
    },
    isSaved: key in saved.in,
  };
}

export function outGeometryOf(item: PreviewEquipment, saved: SavedAligns, role: CatalogRole): {
  geo: OutGeometry;
  roleGeo: OutGeometry;
  path: string;
  fallbackRole: boolean;
  isSaved: boolean;
} {
  const roleKey = `role:${role.id}`;
  const roleGeo = saved.out[roleKey] ?? {
    outScale: role.outScale > 0 ? role.outScale : 1,
    outPositions: normalizePositions(role.outPositions),
    manual: role.manual,
  };
  // 客户端 RoleAppearance：衣服没配外观时才回退该性别裸模
  const fallbackRole = !item.outAtlas && item.slot === "cloth";
  if (fallbackRole) return { geo: roleGeo, roleGeo, path: role.atlas, fallbackRole, isSaved: roleKey in saved.out };
  const key = `${item.slot}:${item.id}`;
  return {
    geo: saved.out[key] ?? {
      outScale: item.outScale > 0 ? item.outScale : 1,
      outPositions: normalizePositions((item.outPositions ?? []).map((point) => [point.x, point.y] as Vec2)),
      manual: true,
    },
    roleGeo,
    path: item.outAtlas,
    fallbackRole,
    isSaved: key in saved.out,
  };
}

/** 按 200×260 显示区几何画一层内观（原点 = 框底中点、y 向上；workScale 为画布缩放） */
export function drawInLayer(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  geo: InGeometry,
  workScale: number,
): void {
  const w = image.naturalWidth * geo.inScaleX;
  const h = image.naturalHeight * geo.inScaleY;
  const left = IN_SLOT_WIDTH / 2 + geo.inPosition[0] - w / 2;
  const top = IN_SLOT_HEIGHT - geo.inPosition[1] - h;
  ctx.drawImage(image, left * workScale, top * workScale, w * workScale, h * workScale);
}

/** 新整表动作段（与客户端 configs/animation.roleWholeAtlasSpecs 同源，0 起；中文名取 SKILL_ACTION_LABELS） */
export const ACTIONS = [
  { key: "stand", label: SKILL_ACTION_LABELS.stand, start: 0, frames: 4, stride: 8 },
  { key: "walk", label: SKILL_ACTION_LABELS.walk, start: 64, frames: 6, stride: 8 },
  { key: "run", label: SKILL_ACTION_LABELS.run, start: 128, frames: 6, stride: 8 },
  { key: "other", label: SKILL_ACTION_LABELS.other, start: 192, frames: 1, stride: 1 },
  { key: "attack_crit", label: SKILL_ACTION_LABELS.attack_crit, start: 200, frames: 6, stride: 8 },
  { key: "attack_normal", label: SKILL_ACTION_LABELS.attack_normal, start: 264, frames: 6, stride: 8 },
  { key: "attack_jump", label: SKILL_ACTION_LABELS.attack_jump, start: 328, frames: 8, stride: 8 },
  { key: "attack_remote", label: SKILL_ACTION_LABELS.attack_remote, start: 392, frames: 6, stride: 8 },
  { key: "crouch", label: SKILL_ACTION_LABELS.crouch, start: 456, frames: 2, stride: 2 },
  { key: "injured", label: SKILL_ACTION_LABELS.injured, start: 472, frames: 3, stride: 8 },
  { key: "die", label: SKILL_ACTION_LABELS.die, start: 536, frames: 4, stride: 8 },
] as const;

function solidFrame(frame: { rect: { w: number; h: number } } | undefined): boolean {
  return !!frame && frame.rect.w * frame.rect.h > 4;
}

/**
 * 取「动作 × 方向」的帧名序列
 *
 * 新整表是纯数字帧名（女款 +600 基准、武器男女合表按 `sex` 选 0 / 600，
 * 按动作段首帧 + 方向 × stride 取）；老布局是 `d<方向>_<帧>.png`，按该方向帧号升序播。
 */
export function framesForOut(atlas: Atlas, actionKey: string, directionIndex: number, sex?: string): string[] {
  const byNumber = new Map<number, string>();
  const byLegacy = new Map<number, Map<number, string>>();
  for (const name of atlas.frames.keys()) {
    const flat = /^(\d+)\.png$/i.exec(name);
    if (flat) {
      byNumber.set(Number(flat[1]), name);
      continue;
    }
    const legacy = /^d(\d+)_(\d+)\.png$/i.exec(name);
    if (legacy) {
      const dir = Number(legacy[1]);
      const map = byLegacy.get(dir) ?? new Map<number, string>();
      map.set(Number(legacy[2]), name);
      byLegacy.set(dir, map);
    }
  }
  if (byNumber.size > 0) {
    const spec = ACTIONS.find((item) => item.key === actionKey) ?? ACTIONS[0];
    const base = frameBaseOf(atlas, sex);
    const result: string[] = [];
    for (let i = 0; i < spec.frames; i++) {
      const name = byNumber.get(base + spec.start + directionIndex * spec.stride + i);
      if (name && solidFrame(atlas.frames.get(name))) result.push(name);
    }
    if (result.length) return result;
  }
  const legacyDir = byLegacy.get(directionIndex);
  if (legacyDir) {
    return Array.from(legacyDir.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, name]) => name)
      .filter((name) => solidFrame(atlas.frames.get(name)));
  }
  return Array.from(atlas.frames.keys())
    .sort()
    .filter((name) => solidFrame(atlas.frames.get(name)));
}

/** 按外观几何画一帧 + 40×70 显示区虚线框（画在图像之上） */
export function drawOutFrame(
  ctx: CanvasRenderingContext2D,
  atlas: Atlas,
  frameName: string,
  geo: OutGeometry,
  direction: number,
  origin: Vec2,
  k: number,
): void {
  const frame = atlas.frames.get(frameName);
  if (frame) {
    const rect = contentRect(frame, origin, geo.outPositions[direction] ?? [0, 0], geo.outScale, k);
    ctx.drawImage(atlas.image, frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h, rect.x, rect.y, rect.w, rect.h);
  }
  // 画布参考色（数据色，不属 UI token；与装备对齐工作台同一口径）
  if (BODY_SIZE.width > 0 && BODY_SIZE.height > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(150,170,200,0.45)";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 3]);
    ctx.strokeRect(origin[0] - (BODY_SIZE.width * k) / 2, origin[1] - BODY_SIZE.height * k, BODY_SIZE.width * k, BODY_SIZE.height * k);
    ctx.restore();
  }
}

/** 静态素材读取缓存（按路径去重，翻页/切动作不打重复网络请求） */
const atlasCache = new Map<string, Promise<Atlas | null>>();
const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

export function cachedAtlas(path: string): Promise<Atlas | null> {
  if (!path) return Promise.resolve(null);
  const key = `${GAME_RES_ROOT}|${path}`;
  const hit = atlasCache.get(key);
  if (hit) return hit;
  const task = loadAtlas(GAME_RES_ROOT, path).catch(() => null);
  atlasCache.set(key, task);
  return task;
}

export function cachedImage(path: string): Promise<HTMLImageElement | null> {
  if (!path) return Promise.resolve(null);
  const key = `${GAME_RES_ROOT}|${path}`;
  const hit = imageCache.get(key);
  if (hit) return hit;
  const task = loadInImage(GAME_RES_ROOT, path).then((atlas) => atlas.image).catch(() => null);
  imageCache.set(key, task);
  return task;
}

/** 模块级共享节拍器：一屏几十张卡片共用一条定时器，卸载即退订 */
const TICK_MS = 100;
const subscribers = new Set<(now: number) => void>();
let timerId = 0;

function onTick(): void {
  const now = Date.now();
  for (const fn of subscribers) fn(now);
}

export function subscribeAnimation(fn: (now: number) => void): () => void {
  subscribers.add(fn);
  if (!timerId) timerId = window.setInterval(onTick, TICK_MS);
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timerId) {
      window.clearInterval(timerId);
      timerId = 0;
    }
  };
}
