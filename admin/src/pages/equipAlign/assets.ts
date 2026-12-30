/**
 * 素材加载（图集 plist + png）
 *
 * ===========================================================================
 * 为什么单独一个文件
 * ===========================================================================
 * 这里要 `fetch` 一个静态文件（`.plist`），而管理端的「请求只能从 api/http.ts 发出」这条
 * 审计规则（`tools/audit-api-hardcode.cjs`）不区分「静态素材」与「接口」。
 * 与其给整个页面开豁免（那以后有人在页面里写接口请求就查不出来了），不如把素材读取收在这一个文件里，
 * **只放行它**：本文件不碰任何 `/api` 路径、不带令牌、不解析业务错误码。
 *
 * 另外它承担「资源根」的拼接：生产走 admin nginx 的 `/game-resources/`（同源反代到 game 容器），
 * 开发走 vite 中间件（`admin/vite.config.ts`），两边是同一个 URL 前缀。
 *
 * 素材三种拼法（2026-12-30 统一武器与衣服的新套装格式后）：
 * - **外观整表**（`equipment/clothes/0000002/out` / `equipment/weapons/<套装>/out`）：
 *   路径本身就是文件基名，直接拼 `.plist` / `.png`，**没有子目录**；
 * - **内观静态单图**（`equipment/<部位>/<套装>/in`）：只有 `in.png`，没有 plist，
 *   由 `loadInImage` / `probeInImage` 走单图通道；
 * - **特效预览的平铺图集**（`loadInAtlas`，`uiEffects/preview.ts` 用）：仍按 `.plist + .png` 读。
 */

import type { Atlas, SolidBox, SpriteFrameInfo } from "./atlas";
import { parseAtlasPlist } from "./atlas";

/** 服务端明确答复「没有这个文件」的三种状态（其它失败一律当环境问题，不标缺素材） */
const MISSING_STATUS = new Set([403, 404, 410]);

function joinBase(resRoot: string, subPath: string): string {
  return `${resRoot.replace(/\/+$/, "")}/${subPath.replace(/^\/+/, "")}`;
}

/**
 * 把资源根与外观整表图集拼成 plist / png 地址
 *
 * 新布局的 `atlasPath` 末尾就是资源基名 `out`（如 `equipment/clothes/0000002/out`），
 * 整张表直接是 `<atlasPath>.{plist,png}`；男女裸模（`role/boy`、`role/girl`）也是一套一目录
 * + `out.{plist,png}`，只是末段是性别名，需补一层 `/out`；
 * 老目录形态的末段是编号时才拼 `/stand/stand`。
 */
const FLAT_ATLAS_LEAVES = new Set(["in", "out"]);

export function atlasUrls(resRoot: string, atlasPath: string): { plist: string; png: string } {
  const joined = joinBase(resRoot, atlasPath);
  const leaf = joined.slice(joined.lastIndexOf("/") + 1);
  const base = FLAT_ATLAS_LEAVES.has(leaf) ? joined : atlasPath.startsWith("role/") ? `${joined}/out` : `${joined}/stand/stand`;
  return { plist: `${base}.plist`, png: `${base}.png` };
}

/**
 * 平铺图集的地址（#523；特效预览 `uiEffects/preview.ts` 用）
 *
 * 一个路径对应一对 `.plist` + `.png`，没有 `stand/stand` 这层目录。
 * 装备内观已改为静态单图，走下面的 `inImageUrl`；这里只服务循环动画图集。
 */
export function inAtlasUrls(resRoot: string, inPath: string): { plist: string; png: string } {
  const base = joinBase(resRoot, inPath);
  return { plist: `${base}.plist`, png: `${base}.png` };
}

/** 内观静态单图的地址（2026-12-30 起内观永远是一张普通 png，无 plist） */
export function inImageUrl(resRoot: string, inPath: string): string {
  return `${joinBase(resRoot, inPath)}.png`;
}

/**
 * 探一张站立图集在不在（列表上的「缺素材」标记）
 *
 * 这件事**不能写进生成的清单**：`client/assets/resources/` 是 gitignore 的（素材走
 * GitHub Release 分发），同一份配置在装了素材的机器上和在 CI 上答案不同 —— 那会让
 * 「重生成 + 逐字节比对」的守点变成必然假红。所以放到运行时，永远反映当前资源根。
 *
 * `HEAD` 就够：只问「有没有」，不要正文。`cache: "no-store"` 是为了切资源根后不读到旧结论。
 *
 * **只有「确实没有」才算缺**：404 / 403 / 410 是服务端明确答复没有这个文件；
 * 连不上、超时、5xx 之类的失败一律当「有」—— 那是环境问题，标成「缺素材」只会
 * 让人去查素材，方向就错了。
 */
export async function probeAtlas(resRoot: string, atlasPath: string): Promise<boolean> {
  if (!atlasPath) return false;
  return probeUrl(atlasUrls(resRoot, atlasPath).plist);
}

/** 探一张平铺图集（特效预览用）在不在，规则同 `probeAtlas` */
export async function probeInAtlas(resRoot: string, inPath: string): Promise<boolean> {
  if (!inPath) return false;
  return probeUrl(inAtlasUrls(resRoot, inPath).plist);
}

/** 探一张内观静态图片在不在（规则同 `probeAtlas`，只探 `.png`） */
export async function probeInImage(resRoot: string, inPath: string): Promise<boolean> {
  if (!inPath) return false;
  return probeUrl(inImageUrl(resRoot, inPath));
}

async function probeUrl(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD", cache: "no-store" });
    return !MISSING_STATUS.has(response.status);
  } catch {
    return true;
  }
}

/** 加载一张站立整表图集（plist 与 png 并行取） */
export async function loadAtlas(resRoot: string, atlasPath: string): Promise<Atlas> {
  return loadAtlasFrom(atlasUrls(resRoot, atlasPath));
}

/** 加载一张平铺循环图集（特效预览用；装备内观已改走 `loadInImage`） */
export async function loadInAtlas(resRoot: string, inPath: string): Promise<Atlas> {
  return loadAtlasFrom(inAtlasUrls(resRoot, inPath));
}

/**
 * 加载一张内观静态图片，包装成单帧 Atlas 供对齐工作台用
 *
 * 单帧几何与 Cocos 里一张普通 `SpriteFrame` 完全一致：rect / canvas 都是整张图尺寸、offset = 0。
 * 这样工作台画出来的衣服 / 武器框与客户端 `resources.load(src, SpriteFrame)` 一致。
 */
export async function loadInImage(resRoot: string, inPath: string): Promise<Atlas> {
  const url = inImageUrl(resRoot, inPath);
  const image = await loadImage(url);
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const name = `${inPath.slice(inPath.lastIndexOf("/") + 1)}.png`;
  const frames = new Map<string, SpriteFrameInfo>([[name, { rect: { x: 0, y: 0, w, h }, canvas: { w, h }, offset: { x: 0, y: 0 } }]]);
  return { image, frames, solid: new Map<string, SolidBox | null>() };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`读取 ${url} 失败（检查「资源根」是否指到游戏站的 resources）`));
    img.src = url;
  });
}

async function loadAtlasFrom({ plist, png }: { plist: string; png: string }): Promise<Atlas> {
  const [plistText, image] = await Promise.all([
    fetch(plist).then((response) => {
      if (!response.ok) throw new Error(`读取 ${plist} 失败（HTTP ${response.status}）`);
      return response.text();
    }),
    loadImage(png),
  ]);
  return { image, frames: parseAtlasPlist(plistText), solid: new Map<string, SolidBox | null>() };
}
