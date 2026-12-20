/**
 * 怪物对齐工作台的素材加载（图集 plist + png）
 *
 * 与 `equipAlign/assets.ts` 同构：本文件静态读取 `/game-resources` 下的 plist / png，
 * 不碰 `/api`、不带令牌，因此在 `tools/audit-api-hardcode.cjs` 的 adminAssets 白名单里单独放行。
 *
 * 怪物外观图集路径与客户端 `AnimationHelper` 一致：
 *   `monster/out/<目录>/<动作>/<动作>.plist`，对齐只用 stand 动作的第 0 帧（d<N>_00）。
 */
import type { Atlas } from "../equipAlign/atlas";
import { parseAtlasPlist } from "../equipAlign/atlas";

/** 服务端明确答复「没有这个文件」——其余失败（连不上 / 5xx）当环境问题，不标缺素材 */
const MISSING_STATUS = new Set([403, 404, 410]);

function joinBase(resRoot: string, subPath: string): string {
  return `${resRoot.replace(/\/+$/, "")}/${subPath.replace(/^\/+/, "")}`;
}

/** 怪物 stand 图集地址：out 形如 `monster/out/<目录>`，拼 `/stand/stand` */
export function monsterStandUrls(resRoot: string, out: string): { plist: string; png: string } {
  const base = `${joinBase(resRoot, out)}/stand/stand`;
  return { plist: `${base}.plist`, png: `${base}.png` };
}

/** 探一张怪物 stand 图集在不在（HEAD 就够；网络错误一律当「有」） */
export async function probeMonsterStand(resRoot: string, out: string): Promise<boolean> {
  if (!out) return false;
  try {
    const response = await fetch(monsterStandUrls(resRoot, out).plist, { method: "HEAD", cache: "no-store" });
    return !MISSING_STATUS.has(response.status);
  } catch {
    return true;
  }
}

/** 加载怪物 stand 图集（plist + png 并行取） */
export async function loadMonsterStand(resRoot: string, out: string): Promise<Atlas> {
  const { plist, png } = monsterStandUrls(resRoot, out);
  const [plistText, image] = await Promise.all([
    fetch(plist).then((response) => {
      if (!response.ok) throw new Error(`读取 ${plist} 失败（HTTP ${response.status}）`);
      return response.text();
    }),
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`读取 ${png} 失败（检查「资源根」是否指到游戏站的 resources）`));
      img.src = png;
    }),
  ]);
  return { image, frames: parseAtlasPlist(plistText), solid: new Map() };
}
