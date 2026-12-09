/**
 * 从 TMX 原文头解析整图像素尺寸（#2053）
 *
 * 用途：世界地图点节点 → 只读预览**非当前地图**时，那张图没被加载成 TiledMap 组件，
 * 拿不到 `getMapWorldRect(map)`。但 `TiledMapAsset.tmxXmlStr` 里有 `<map width=… height=…
 * tilewidth=… tileheight=…>`，四个属性就够算出整图像素范围（格数 × 单格尺寸），
 * 与当前图那条路完全同口径 —— 点位因此不会因为「预览别人的图」而漂。
 *
 * 为什么解析原文而不是下发快照：`maps` 的 DTO 只带玩法配置（名 / 类型 / 等级 / 点位），
 * 几何是资源侧的事，TMX 才是它的唯一真相；加载资源本来就是预览图的必经之路，
 * 顺手读一次头比扩一份跨端 DTO 干净。
 *
 * 纯函数、零依赖（不 import cc），沙箱单测可直接编。解析失败返回 null，调用方
 * 宁可不画标记，也不拿一份猜出来的尺寸把点位画到错误的地方。
 */

export interface MapPixelSize {
  /** 整图像素宽 = width × tilewidth */
  width: number;
  /** 整图像素高 = height × tileheight */
  height: number;
}

/** 从一个属性列表里取正整数属性；缺 / 非数字 / 0 → NaN */
function positiveAttr(attrs: string, name: string): number {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, "i").exec(attrs);
  if (!match) return NaN;
  const value = Number(match[1]);
  return value > 0 ? value : NaN;
}

/**
 * 解析 TMX 的 `<map>` 开标签，返回整图像素尺寸
 *
 * 只认标准 `<map …>` 头（大小写 / 属性顺序不敏感，单双引号都吃）；infinite 图或
 * 尺寸非法的坏文件返回 null。分数格宽（极罕见）按 Math.round 收敛到整像素。
 */
export function mapPixelSizeFromTmx(xml: string): MapPixelSize | null {
  if (!xml || typeof xml !== "string") return null;
  const open = /<map\b([^>]*)>/i.exec(xml);
  if (!open) return null;
  const cols = positiveAttr(open[1], "width");
  const rows = positiveAttr(open[1], "height");
  const tileW = positiveAttr(open[1], "tilewidth");
  const tileH = positiveAttr(open[1], "tileheight");
  if (![cols, rows, tileW, tileH].every((value) => Number.isFinite(value))) return null;
  const width = Math.round(cols * tileW);
  const height = Math.round(rows * tileH);
  return width > 0 && height > 0 ? { width, height } : null;
}
