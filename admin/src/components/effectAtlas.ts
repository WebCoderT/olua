import { GAME_RES_ROOT, loadImage } from "./GameImage";
import { atlasCandidates } from "./atlasPages";
import { frameGeometry } from "./effectFrameGeometry";
import { plistBoolIn } from "./plistBool";

/**
 * 特效图集的「原画布几何」（#1652 特效挂点工作台专用）
 *
 * ## 为什么不能复用 FrameAnimation 的解析
 *
 * `FrameAnimation.parseAtlasFrames` 的坐标系是**裁剪后的内容**：把每帧按 `spriteSourceSize`
 * 摆进「全帧最大原始画布」并居中。那套口径对边框 / 背景（每帧几乎同尺寸、offset 全 0）够用，
 * 但技能 / 状态特效的图集是「一张大画布 + 一小块内容 + 每帧不同的 offset」——
 * 比如 `effect/skill/1002@0` 原画布 800×700，首帧内容只有 3×3、offset `{-398.5, 348.5}`。
 * 按内容居中画出来的预览会让观众以为「特效就在角色身上」，而游戏里它其实是飘在左上角的。
 *
 * 所以这里单独算一份：**原画布尺寸 + 内容在原画布里的位置**。客户端 `createSkillEffect`
 * 建的是 `sizeMode = RAW`、`trim = false` 的 Sprite —— 节点中心恒等于原画布中心，
 * 内容按 trim 偏移摆 —— 只有按原画布几何画，管理端看到的落点才和游戏里一致。
 *
 * ## 两套 plist 方言（项目里都有）
 *
 * - **format 2 / 老格式**：`textureRect` + `spriteSourceSize`（4 个数 = 内容在原画布里的
 *   左上角与尺寸，y 向下）+ `sourceSize`（2 个数 = 原画布）；
 * - **Cocos 导出的 format 3**：`frame` + `sourceColorRect`（内容在原画布里的位置与尺寸，
 *   y 向下）+ `offset`（内容中心相对原画布中心的偏移，**y 向上**）+ `size`（纹理尺寸）；
 *   这套不带 `sourceSize`，原画布尺寸要由 `offset` 与 `sourceColorRect` 反解：
 *   `W = 2×(rect.x + rect.w/2 − offset.x)`、`H = 2×(offset.y + rect.y + rect.h/2)`。
 * - **TexturePacker 老格式**：`spriteSize`（裁剪尺寸）+ `spriteOffset`（内容中心相对原画布
 *   中心，y 向上）+ `spriteSourceSize`（只有 2 个数 = 原画布尺寸），裸模 `role/boy/stand` 就是这套。
 */

/** 一帧：图集取样区 + 内容在原画布里怎么摆 */
export type PlacedFrame = {
  /** plist frames 里的帧名（排序 / 分页合并用） */
  key: string;
  /** 图集取样矩形（rotated 帧的 w/h 是未旋转尺寸，见 atlasDraw） */
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
  /** 原画布尺寸（游戏像素） */
  ow: number;
  oh: number;
  /** 内容中心相对原画布中心的偏移（游戏像素，y 向上） */
  cx: number;
  cy: number;
  /** 帧所属的那一页图片（多页特效每页各一张 png；由 loadPlacedAnimation 填） */
  image?: HTMLImageElement;
};

export type PlacedAnimation = { image: HTMLImageElement; frames: PlacedFrame[] };

/**
 * 图集里出现过的「动作分组」（#1726）
 *
 * 帧名形如 `2004/casting/00000.png` → `casting`；没有分组层（`1002/00000.png`）返回空数组。
 * **倒数第二段等于图集基名时不算分组**：素材习惯把图集名也放一层目录（`1002/00000`），
 * 那不是动作 —— 把它列进下拉会让运营选到一个「看起来像动作」的目录名，播出来是整包。
 */
export function atlasActionsOf(frames: readonly PlacedFrame[], atlasPath: string): string[] {
  const base = (atlasPath.split("/").pop() ?? "").split("@")[0];
  const actions = new Set<string>();
  for (const frame of frames) {
    const segments = frame.key.split("/");
    if (segments.length < 3) continue;
    const action = segments[segments.length - 2];
    if (!action || action === base) continue;
    actions.add(action);
  }
  return [...actions].sort();
}

const cache = new Map<string, Promise<PlacedAnimation | null>>();

/** plist dict 里按 key 找兄弟节点（与 FrameAnimation 同一套遍历方式） */
function plistReader() {
  const subDict = (parent: Element, name: string): Element | null => {
    for (const child of Array.from(parent.children)) {
      if (child.tagName === "key" && child.textContent === name) {
        let el = child.nextElementSibling;
        while (el && el.tagName !== "dict") el = el.nextElementSibling;
        return el;
      }
    }
    return null;
  };
  const valueOf = (parent: Element, name: string): string => {
    for (const child of Array.from(parent.children)) {
      if (child.tagName === "key" && child.textContent === name) {
        return child.nextElementSibling?.textContent ?? "";
      }
    }
    return "";
  };
  return { subDict, valueOf };
}

/** "{{x,y},{w,h}}" / "{x,y}" 里抠出数字 */
function numbers(text: string): number[] {
  return (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
}

/** 一帧的几何（解析不出原画布时返回 null）；坐标换算本身见 `effectFrameGeometry.ts` */
function parseFrame(node: Element): PlacedFrame | null {
  const { valueOf } = plistReader();
  const rect = numbers(valueOf(node, "textureRect") || valueOf(node, "frame"));
  if (rect.length < 4 || rect[2] <= 0 || rect[3] <= 0) return null;
  const [x, y, w, h] = rect;
  const geometry = frameGeometry({
    w,
    h,
    sourceSize: numbers(valueOf(node, "sourceSize")),
    sourceRect: numbers(valueOf(node, "spriteSourceSize")),
    colorRect: numbers(valueOf(node, "sourceColorRect")),
    offset: numbers(valueOf(node, "offset")),
    spriteOffset: numbers(valueOf(node, "spriteOffset")),
  });
  if (!geometry) return null;
  return {
    key: node.previousElementSibling?.textContent ?? "",
    x,
    y,
    w,
    h,
    rotated: plistBoolIn(node, "textureRotated") || plistBoolIn(node, "rotated"),
    ...geometry,
  };
}

/** 解析一页 plist 的全部帧（文档序；空帧不在这里过滤 —— 空帧也是有位置的，过滤交给调用方） */
export function parsePlacedFrames(xml: string): PlacedFrame[] | null {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.getElementsByTagName("dict")[0];
  if (!root) return null;
  const framesDict = plistReader().subDict(root, "frames");
  if (!framesDict) return null;
  const frames: PlacedFrame[] = [];
  for (const node of Array.from(framesDict.children)) {
    if (node.tagName !== "dict") continue;
    const frame = parseFrame(node);
    if (frame) frames.push(frame);
  }
  return frames.length > 0 ? frames : null;
}

/** 帧序：帧名末尾数字（与客户端 `AnimationHelper.sortFrames` 同口径） */
function frameOrder(key: string): number {
  const matched = /(\d+)(?!.*\d)/.exec(key.replace(/\.png$/i, ""));
  return matched ? Number(matched[1]) : 0;
}

/**
 * 载入一份特效图集（模块级缓存）
 *
 * 分页与客户端同口径：`effect/skill/1002@0` 是第 0 页，同一个动画被切多页时依次拼成
 * 一整条帧序列（`@0`、`@1`…，探到缺页即停）。每页的图片尺寸独立，画的时候各用各的 frame。
 *
 * 候选顺序见 `atlasPages.ts`（与 `FrameAnimation` 共用，不再各写一份）。
 */
export function loadPlacedAnimation(atlasPath: string): Promise<PlacedAnimation | null> {
  const base = atlasPath.replace(/^\/+|\/+$/g, "");
  const cached = cache.get(base);
  if (cached) return cached;
  const task = (async (): Promise<PlacedAnimation | null> => {
    const { pages, plain } = atlasCandidates(base);
    const frames: PlacedFrame[] = [];
    let image: HTMLImageElement | null = null;
    const visited = new Set<string>();
    /** 读一页 plist + 它的 png；这一页不存在 / 解析不出帧返回 false */
    const readPage = async (candidate: string): Promise<boolean> => {
      if (visited.has(candidate)) return false;
      visited.add(candidate);
      let xml: string;
      try {
        const response = await fetch(`${GAME_RES_ROOT}/${candidate}.plist`, { cache: "no-cache" });
        if (!response.ok) return false;
        xml = await response.text();
      } catch {
        return false;
      }
      const parsed = parsePlacedFrames(xml);
      if (!parsed) return false;
      // 每页各自一张 png：帧上记着自己的图，多页特效才不会把第 1 页的帧画到第 0 页的图上
      const pageImage = await loadImage(`${GAME_RES_ROOT}/${candidate}.png`);
      for (const frame of parsed) frame.image = pageImage;
      frames.push(...parsed);
      image = image ?? pageImage;
      return true;
    };
    // 分页族：@0 命中才继续 @1…（缺页即停，普通图集只多一个 404）
    for (const candidate of pages) {
      if (!(await readPage(candidate))) break;
    }
    // 一页都没命中才退回不带页码的形态（命中族之后不再混入，那是另一个资源）
    if (!frames.length) {
      for (const candidate of plain) {
        if (await readPage(candidate)) break;
      }
    }
    if (!frames.length || !image) return null;
    frames.sort((a, b) => frameOrder(a.key) - frameOrder(b.key));
    return { image, frames };
  })();
  cache.set(base, task);
  return task;
}
