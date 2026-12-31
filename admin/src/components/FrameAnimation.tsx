import { useEffect, useRef, useState } from "react";
import { GAME_RES_ROOT, Lightbox, Zoomable, loadImage } from "./GameImage";
import { drawAtlasFrame } from "./atlasDraw";
import type { PlacedFrame } from "./effectAtlas";
import { loadPlacedAnimation } from "./effectAtlas";
import { contentBounds, type ContentBounds } from "./effectFrameGeometry";
import { framesOfAction } from "./effectAction";

/**
 * 帧动画播放（#732 / 全局统一 #1664）
 *
 * 动画资源的**唯一播放入口**：素材走 `/game-resources` 同源直读 `目录/同名.plist + .png`，
 * 解析全部帧循环播放 —— 首帧判断不了「动起来长什么样」。
 *
 * ## 几何解析不在这里（#1664）
 *
 * 原来这里有一份自己的 plist 解析（`parseAtlasFrames`），只认 format 2 的
 * `spriteSourceSize`：遇到特效图集的 Cocos format 3（`frame` + `sourceColorRect` + `offset`）
 * 会把 trim 偏移当 0，帧间内容位置直接错乱。`effectAtlas.parsePlacedFrames`（#1652）
 * 已经按四种方言算过「原画布 + 内容中心」，这里改成**直接用它**，一份解析两处共用。
 *
 * ## 取景按「所有帧内容的并集」（#1664）
 *
 * 特效是「一张大画布 + 一小块内容」：`effect/skill/1002@0` 原画布 800×700，首帧内容 3×3。
 * 按原画布缩到 44px 的格子里，内容不足 1px —— 播起来仍是一个空框。改成按内容并集取景后，
 * 缩略图填满、落点相对关系不变（只去掉四周空白，见 `contentBounds` 的注释）。
 * 像素素材内容本来就占满画布，观感与旧口径一致。
 *
 * ## 与客户端播放口径对齐
 * - **帧序 = plist 文档序**：Cocos `SpriteAtlas.getSpriteFrames()` 就是这个顺序；
 *   多页图集按页号拼接（`atlasPages.ts`）、页内按文档序；
 * - **空帧过滤**：裁剪面积 ≤ 阈值的占位空图跳过（与客户端同阈值；装备图集 144px²、其余 4px²，见下方常量）；
 * - **帧率 10 fps**：与 `equipmentBorderLayout` / `equipmentDetailBackgroundLayout` 同档；
 *   特效的实际播放速度由记录里的 `duration` 决定（`EffectManager`），选择器里还没有
 *   duration，统一按 10 fps 预览。
 *
 * ## 性能
 * 一屏最多 20 个播放器（清单分页），不各起一条 `requestAnimationFrame`：
 * 模块级一个共享节拍器，组件挂载订阅、卸载退订，最后一个退订时停表。
 * 素材按路径缓存（plist 解析 + 图片解码只做一次，列表翻页来回不打网络）。
 * 选择器那种「一屏几十上百项」的场合传 `lazy`，进视口才加载。
 */

/**
 * 空帧判据（与客户端 configs/animation 同值）：裁剪面积不超过阈值的帧是占位空图
 *
 * 分两档，和客户端一致 —— 占位块尺寸随素材批次不同：
 * · 特效 / 称号 / 战魂 / 传送门等：1×1（偶尔 2×2），但 3×3 / 4×4 是**真实小图**，阈值只能是 4；
 * · 装备外观（`equipment/**` 的图集）：除了 1×1 / 2×2，龙鳞破军那 4 套（武器 015/016、衣服 027/028）
 *   的占位块是 **8×8 = 64px²**，按 4 判漏过 → 预览里武器每轮闪空（#2095，客户端同批修的）。
 */
const BLANK_FRAME_MAX_AREA = 4;
const EQUIP_BLANK_FRAME_MAX_AREA = 144;

/** 按素材域取空帧阈值（装备图集路径里带 `equipment/`，其余一律按特效口径） */
function blankMaxAreaOf(atlasPath: string): number {
  return atlasPath.includes("equipment/") ? EQUIP_BLANK_FRAME_MAX_AREA : BLANK_FRAME_MAX_AREA;
}

/**
 * 管理端是否只静态显示第一帧（按这一帧衣服的内容框对齐）
 *
 * 一体时装内观 `fashion/<编号>/inner` 是动态图集，各帧 offset 随动作变化；
 * 按全帧内容并集取景会让首帧衣服偏到一侧、缩得过小，运营配资源时看到的不是「这套衣服」。
 * 这里只取首帧并按首帧内容取景居中，帧间相对位置不再是管理端配置的判据。
 */
function firstFrameOnlyOf(atlasPath: string, explicit?: boolean): boolean {
  return explicit ?? /^fashion\/[^/]+\/inner$/.test(atlasPath.replace(/^\/+|\/+$/g, ""));
}

/**
 * 一帧：取样区 + 内容在原画布里的位置（几何全部来自 `effectAtlas.parsePlacedFrames`）
 *
 * `image` 是这一帧所属的那一页图片 —— 多页图集（`1102@0` / `1102@1`）每页各一张 png。
 */
export type AtlasFrame = PlacedFrame;

export type AtlasAnimation = { image: HTMLImageElement; frames: AtlasFrame[] };

const animationCache = new Map<string, Promise<AtlasAnimation | null>>();

/**
 * 载入一份图集动画（模块级缓存）
 *
 * 帧过滤三件事：
 * - `framePrefix`：只播帧名以它开头的帧（怪物 / 装备的 `stand` 表把 8 个方向挤在一张
 *   图集里，`d0_00 … d7_xx`，不筛就八方向来回翻）；缓存键带前缀，同一图集可同时播多个方向；
 * - `action`：只播指定动作分组（#1731，多动作特效 `2004/casting`、`2004/loop`、
 *   `2004/track` 不筛就按帧号把三组串起来播）；判据与工作台、客户端同一份
 *   （`framesOfAction`）；缓存键带 action，列表里「整包」和「loop」两条不会共用一份帧；
 * - 空帧：裁剪面积 ≤ 阈值的占位图跳过（装备 144px²、其余 4px²，不过滤会夹空白闪帧）。
 *
 * 没有 plist 时退回把 `基名.png` 当一帧整图 —— 与 `GameFrame.loadFirstFrame` 同口径。
 * 否则「选择器里本来能显示的项」换成动画播放器后会变成「无图」。
 */
export function loadAtlasAnimation(
  atlasPath: string,
  framePrefix = "",
  action = "",
  firstFrameOnly = false,
): Promise<AtlasAnimation | null> {
  const base = atlasPath.replace(/^\/+|\/+$/g, "");
  const cacheKey = `${base}#${framePrefix}#${action}${firstFrameOnly ? "#first" : ""}`;
  const cached = animationCache.get(cacheKey);
  if (cached) return cached;
  const task = (async (): Promise<AtlasAnimation | null> => {
    const loaded = await loadPlacedAnimation(base);
    if (loaded) {
      const prefixed = framePrefix ? loaded.frames.filter((frame) => frame.key.startsWith(framePrefix)) : loaded.frames;
      const blankMax = blankMaxAreaOf(base);
      const frames = framesOfAction(prefixed, action).filter((frame) => frame.w * frame.h > blankMax);
      if (frames.length) {
        return { image: frames[0].image ?? loaded.image, frames: firstFrameOnly ? frames.slice(0, 1) : frames };
      }
    }
    if (framePrefix) return null;
    try {
      const image = await loadImage(`${GAME_RES_ROOT}/${base}.png`);
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      const frame: AtlasFrame = {
        key: "",
        x: 0,
        y: 0,
        w: width,
        h: height,
        rotated: false,
        ow: width,
        oh: height,
        cx: 0,
        cy: 0,
        image,
      };
      return { image, frames: [frame] };
    } catch {
      return null;
    }
  })();
  animationCache.set(cacheKey, task);
  return task;
}

//#region 共享节拍器（一个 rAF 派发全部播放器）

type Tick = (now: number) => void;
const subscribers = new Set<Tick>();
let rafId = 0;

function onFrame(now: number): void {
  rafId = 0;
  for (const tick of subscribers) tick(now);
  if (subscribers.size > 0) rafId = requestAnimationFrame(onFrame);
}

function subscribe(tick: Tick): () => void {
  subscribers.add(tick);
  if (!rafId) rafId = requestAnimationFrame(onFrame);
  return () => {
    subscribers.delete(tick);
    if (subscribers.size === 0 && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
}

//#endregion

/**
 * 光效图集（effect/border、effect/background）走平滑采样：#1312。
 * 边框 / 背景是软渐变光效（1~2px 发光线），非整数倍缩到 40~56px 时最近邻会把发光线
 * 采成硬像素点，且发光范围逐帧变化 —— 采样点每帧落在不同位置，预览看起来"边框在抖"；
 * 游戏客户端（Cocos）默认线性过滤，同一素材是平滑渐隐的。双线性才与游戏内观感一致。
 * 像素素材（怪物 / 装备站立、称号、战魂、NPC）保持最近邻，见 `frameSmoothOf`。
 */
function frameSmoothOf(atlas: string, explicit?: boolean): boolean {
  return explicit ?? atlas.replace(/^\/+/, "").startsWith("effect/");
}

/** 一次取景：画布尺寸 + 缩放系数 + 内容并集（缩略图与灯箱共用，只差目标方框） */
type Framing = { width: number; height: number; k: number; bounds: ContentBounds };

/**
 * 按「所有帧内容的并集」算画布与缩放（contain 进 `box`）
 *
 * `maxScale` 上限是给灯箱用的：小图（3×3 的帧）放到 60vmin 会糊成一团噪点，限到 3 倍。
 */
function framingOf(frames: AtlasFrame[], box: number, maxScale = Number.POSITIVE_INFINITY): Framing | null {
  const bounds = contentBounds(frames);
  if (!bounds) return null;
  const spanW = Math.max(1, bounds.right - bounds.left);
  const spanH = Math.max(1, bounds.top - bounds.bottom);
  const k = Math.min(box / spanW, box / spanH, maxScale);
  return {
    width: Math.max(1, Math.round(spanW * k)),
    height: Math.max(1, Math.round(spanH * k)),
    k,
    bounds,
  };
}

/**
 * 把一帧画上画布：画布是内容并集（不是原画布），每帧按内容中心在并集里的位置摆 ——
 * 帧与帧的相对位置一格不动。
 *
 * 取样区域宽高互换 + 逆时针摆正见 atlasDraw.ts；这里只管摆在哪。
 */
function drawFrame(
  canvas: HTMLCanvasElement,
  frame: AtlasFrame,
  framing: Framing,
  smooth: boolean,
  fallbackImage: HTMLImageElement,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingEnabled = smooth;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const dw = Math.max(1, Math.round(frame.w * framing.k));
  const dh = Math.max(1, Math.round(frame.h * framing.k));
  // plist 口径 y 向上，画布 y 向下：内容上边 = bounds.top − 内容高度
  const dx = Math.round((frame.cx - frame.w / 2 - framing.bounds.left) * framing.k);
  const dy = Math.round((framing.bounds.top - (frame.cy + frame.h / 2)) * framing.k);
  drawAtlasFrame(ctx, frame.image ?? fallbackImage, frame, dx, dy, dw, dh);
}

/** 加载失败时的占位（与 `GameFrame` 的「无图」同款） */
function NoImage({ size }: { size: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center rounded border border-line bg-surface-2/60 text-[10px] text-ink-6"
      style={{ width: size, height: size }}
    >
      无图
    </span>
  );
}

/**
 * 帧动画播放器：atlas 是 resources 相对目录（同 `GameFrame` 的 atlas 入参）。
 * 默认自动循环播放；点击可在灯箱里播大图（同一份缓存帧，不是把小画布拉大）。
 *
 * `lazy`：进视口才加载。选择器网格一屏几十项（上限 240），一起挂播放器会同时发上百个
 * plist 请求 —— 首次打开时滚动都卡。清单 / 卡片这种一屏十来个的场合不用开。
 */
export function FrameAnimation({
  atlas,
  alt,
  size = 40,
  frameRate = 10,
  frameMs,
  framePrefix,
  action,
  zoomable = true,
  /** 覆盖平滑采样判定（缺省按图集路径：`effect/` 开头 = 光效图集 = 平滑，见 frameSmoothOf） */
  smooth: smoothOverride,
  /** 进视口才加载（选择器网格那种一屏几十项的地方传 true） */
  lazy = false,
  /** 按原图内容像素 1:1 绘制（不 contain 进 size）；物品槽 48×48 对齐预览用 */
  rawSize = false,
  /** 只静态显示第一帧并按首帧内容对齐（默认按路径判定，时装内观自动生效） */
  firstFrameOnly,
}: {
  atlas: string;
  alt?: string;
  /** 显示方框边长（contain；画布取「所有帧内容的并集」，不跳画布） */
  size?: number;
  smooth?: boolean;
  /** 每秒帧数（与客户端同素材的播放帧率保持一致，边框 / 背景都是 10） */
  frameRate?: number;
  /**
   * 每帧毫秒数（直接给定，优先于 frameRate 换算）。
   * 怪物动画弹窗（#1241）把 `speedRate` 当「每帧秒数」传进来 —— 但客户端 `speedRate` 的语义是
   * 「每秒循环几次」（片段总时长 = `1 / rate`），所以那个弹窗的节奏比游戏里慢，见 #1770。
   * 这个入口本身只管「每帧多少毫秒」；比秒还慢的档会被 `1000 / max(1, frameRate)` 的 fps≥1
   * 钳制拉平，所以慢速动画要走这个入口。
   */
  frameMs?: number;
  /** 只播帧名以它开头的帧（怪物 / 装备 stand 表按方向切，见 loadAtlasAnimation） */
  framePrefix?: string;
  /**
   * 只播这个动作分组的帧（#1731；特效 `casting` / `loop` / `track`）。
   * 空串 = 整包；扫不到该分组回落整包（与客户端 `loadFramesForEffect` 同口径）。
   */
  action?: string;
  zoomable?: boolean;
  lazy?: boolean;
  rawSize?: boolean;
  firstFrameOnly?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [mounted, setMounted] = useState(!lazy);
  // 光效图集（边框 / 详情背景）平滑采样，像素素材保持最近邻 —— 判据见 frameSmoothOf
  const smooth = frameSmoothOf(atlas, smoothOverride);
  const still = firstFrameOnlyOf(atlas, firstFrameOnly);

  useEffect(() => {
    if (!lazy || mounted) return;
    const host = hostRef.current;
    if (!host) return;
    // 老浏览器 / jsdom 没有 IntersectionObserver：直接加载，别让预览永远空着
    if (typeof IntersectionObserver === "undefined") {
      setMounted(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setMounted(true);
        observer.disconnect();
      },
      { rootMargin: "160px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
    // 带 atlas：值从空变成有值时占位框才第一次挂上 ref，不重跑就一直等不到观察
  }, [lazy, mounted, atlas]);

  useEffect(() => {
    if (!mounted) return;
    let cancelled = false;
    setFailed(false);
    let animation: AtlasAnimation | null = null;
    let framing: Framing | null = null;
    let unsubscribe: (() => void) | null = null;
    let lastSlot = -1;
    void loadAtlasAnimation(atlas, framePrefix, action, still).then((loaded) => {
      if (cancelled) return;
      if (!loaded) {
        setFailed(true);
        return;
      }
      animation = loaded;
      const canvas = canvasRef.current;
      if (!canvas) return;
      framing = framingOf(loaded.frames, rawSize ? Number.POSITIVE_INFINITY : size, rawSize ? 1 : Number.POSITIVE_INFINITY);
      if (!framing) {
        setFailed(true);
        return;
      }
      canvas.width = framing.width;
      canvas.height = framing.height;
      if (still) {
        drawFrame(canvas, loaded.frames[0], framing, smooth, loaded.image);
        return;
      }
      const ms = frameMs ?? Math.max(1, 1000 / Math.max(1, frameRate));
      const tick: Tick = (now: number) => {
        if (!animation || !framing) return;
        const slot = Math.floor(now / ms) % animation.frames.length;
        if (slot === lastSlot) return; // 帧没换就不重画（一屏 20 个播放器时省一大半绘制）
        lastSlot = slot;
        drawFrame(canvas, animation.frames[slot], framing, smooth, animation.image);
      };
      unsubscribe = subscribe(tick);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [atlas, size, frameRate, frameMs, framePrefix, action, smooth, mounted, still]);

  if (!atlas || failed) return <NoImage size={size} />;

  // 还没进视口：同尺寸空框占位（不拉图、不起播放器），滚到附近再换画布
  if (!mounted) {
    return (
      <span
        ref={hostRef}
        aria-hidden="true"
        className="inline-block shrink-0 rounded border border-line bg-surface-2/60"
        style={{ width: size, height: size }}
      />
    );
  }

  const canvas = (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt ?? ""}
      // `framingOf` 已把内容并集 contain 进 `size`（宽高都 ≤ size），这里再上一道上限：
      // 首帧还没画上来时 canvas 默认是 300×150，宽表里会把「图」列临时撑开、把邻居列
      // 挤窄（#1720）。同 `GameFrame` 的处理，别改成 `max-w-[100%]`。
      className="shrink-0 rounded border border-line bg-surface-2/60"
      style={{
        imageRendering: smooth ? "auto" : "pixelated",
        ...(rawSize ? {} : { maxWidth: size, maxHeight: size }),
      }}
    />
  );
  if (!zoomable) return canvas;
  return (
    <>
      <Zoomable alt={alt} onZoom={() => setZoom(true)}>
        {canvas}
      </Zoomable>
      {zoom ? (
        <AnimationLightbox
          atlas={atlas}
          alt={alt}
          frameRate={frameRate}
          frameMs={frameMs}
          framePrefix={framePrefix}
          action={action}
          smooth={smooth}
          firstFrameOnly={still}
          onClose={() => setZoom(false)}
        />
      ) : null}
    </>
  );
}

/** 灯箱里的大图动画：同一份缓存帧按 60vmin 方框重播（打开时才建播放器，关掉即退订） */
function AnimationLightbox({
  atlas,
  alt,
  frameRate,
  frameMs,
  framePrefix,
  action,
  smooth,
  firstFrameOnly,
  onClose,
}: {
  atlas: string;
  alt?: string;
  frameRate: number;
  frameMs?: number;
  framePrefix?: string;
  action?: string;
  smooth: boolean;
  firstFrameOnly?: boolean;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const still = firstFrameOnlyOf(atlas, firstFrameOnly);
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let lastSlot = -1;
    void loadAtlasAnimation(atlas, framePrefix, action, still).then((loaded) => {
      if (cancelled || !loaded) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const framing = framingOf(loaded.frames, 640, 3);
      if (!framing) return;
      canvas.width = framing.width;
      canvas.height = framing.height;
      if (still) {
        drawFrame(canvas, loaded.frames[0], framing, smooth, loaded.image);
        return;
      }
      const ms = frameMs ?? Math.max(1, 1000 / Math.max(1, frameRate));
      const tick = (now: number) => {
        if (!canvas) return;
        const slot = Math.floor(now / ms) % loaded.frames.length;
        if (slot === lastSlot) return;
        lastSlot = slot;
        drawFrame(canvas, loaded.frames[slot], framing, smooth, loaded.image);
      };
      unsubscribe = subscribe(tick);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [atlas, frameRate, frameMs, framePrefix, action, smooth, still]);
  return (
    <Lightbox alt={alt} onClose={onClose}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={alt ?? ""}
        className="max-h-[60vmin] max-w-[60vmin] rounded border border-line-strong bg-surface-2/60"
        style={{ imageRendering: smooth ? "auto" : "pixelated" }}
      />
    </Lightbox>
  );
}
