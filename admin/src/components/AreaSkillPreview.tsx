import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Effect } from "../api";
import { findEffectById } from "./effect-library";
import { loadPlacedAnimation, type PlacedFrame } from "./effectAtlas";
import { framesOfAction } from "./effectAction";
import { drawAtlasFrame } from "./atlasDraw";
import {
  AOE_DEFAULT_RADIUS,
  AOE_MAX_TARGETS,
  AOE_TARGETS_HARD_CAP,
} from "../../../server/src/common/constants/game-config";

/**
 * 区域技能落点预览（#2216 续）：把「伤害半径圈」与「关联的目标伴随特效」放进**同一张画布**比对
 *
 * 为什么需要它：半径与特效是两条独立配置（半径在技能行、特效在特效管理行），以前分开看
 * 根本不知道「这个特效画出来到底比伤害圈大还是小」。这里按客户端 `EffectManager.playTargetAt`
 * 的真实口径把两者叠在一起，运营一眼就能看出覆盖范围是否匹配。
 *
 * ## 与客户端同一套几何口径
 * - 落点 = 鼠标点下去的那块地（`skillAttack` 报给服务端的 `cast.x/y`）——画布上的火色十字，
 *   **可点击 / 拖动移动**：点哪儿砸哪儿，圈与特效一起跟着走（相对关系不变，直观演示落点语义）；
 * - 伤害圈 = 以落点为圆心、`aoeRadius`（0 → 沿用 `distance`，都为 0 → 默认 200）为半径；
 *   与服务端 `areaSpotOf` 同一份回退，圈画多大就打多大；
 * - 目标伴随特效 = 按记录 `scale` 缩放、取「下」方向偏移（客户端 `playTargetAt` 固定
 *   `DIRECTION.DOWN`）、以**原画布几何**摆放（RAW / trim = false，节点中心 = 原画布中心，
 *   内容按 trim 偏移 `cx/cy` 摆）——不能按内容并集取景，否则偏移被抹掉，与游戏里错位；
 * - 两者共用一个 zoom（游戏像素 → 画布像素），所以「特效画得比圈大 / 小」是可信的。
 *
 * 动画循环播放（与 `FrameAnimation` 同 10 fps），预览的是「特效播放时的样子」，不是首帧。
 * 真实播放形态（once / loop / hold_last）在「特效管理」页维护，这里只做覆盖范围的比对。
 */

/** 空帧判据：与 FrameAnimation / 客户端同档（特效 4px²） */
const BLANK_MAX_AREA = 4;
/** `configs/animation.directions` = 上 / 右上 / 右 / 右下 / **下** / 左下 / 左 / 左上；目标特效固定取「下」 */
const DOWN_DIRECTION_INDEX = 4;
const CANVAS_W = 520;
const CANVAS_H = 400;
/** 画布留白（画布像素）：特效内容 + 伤害圈一起按视野居中装进来 */
const MARGIN = 28;
/** 预览帧率（毫秒/帧），与 FrameAnimation 的 10 fps 一致 */
const FRAME_MS = 100;

type Geometry = { frames: PlacedFrame[]; fallbackImage: HTMLImageElement | null };

/**
 * 只算 zoom（游戏像素 → 画布像素）：先把伤害圈装进画布，再把特效每一帧的内容包围盒
 * （含方向偏移与 scale）并进视野，取能同时装下两者的缩放。落点是画布上的自由锚点，
 * 不在这里算 —— 拖动落点只是平移，圈与特效相对关系不变，zoom 不用重算。
 */
function zoomOf(geometry: Geometry | null, effect: Effect | null, radius: number): number {
  const scale = effect?.scale ?? 1;
  const offset = effect?.offsets?.[DOWN_DIRECTION_INDEX] ?? { x: 0, y: 0 };
  const offX = Number(offset.x) || 0;
  const offY = Number(offset.y) || 0;
  let minX = -radius;
  let maxX = radius;
  let minY = -radius;
  let maxY = radius;
  for (const frame of geometry?.frames ?? []) {
    const centerX = offX + frame.cx * scale;
    const centerY = offY + frame.cy * scale;
    const halfW = (frame.w * scale) / 2;
    const halfH = (frame.h * scale) / 2;
    minX = Math.min(minX, centerX - halfW);
    maxX = Math.max(maxX, centerX + halfW);
    minY = Math.min(minY, centerY - halfH);
    maxY = Math.max(maxY, centerY + halfH);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  return Math.min((CANVAS_W - MARGIN * 2) / spanX, (CANVAS_H - MARGIN * 2) / spanY);
}

export function AreaSkillPreview({
  effectId,
  aoeRadius,
  distance,
  maxTargets,
}: {
  /** 目标伴随特效 id（与技能表单同一来源；"0" / 空 = 不选） */
  effectId: string;
  /** 表单里的伤害半径（字符串承载，空 / 非法 = 走回退） */
  aoeRadius: string;
  /** 表单里的施法距离（伤害半径回退用） */
  distance: string;
  /** 表单里的最大目标数（只用于图例标注） */
  maxTargets: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ pointerId: number } | null>(null);
  const [effect, setEffect] = useState<Effect | null>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  /** 落点（画布像素坐标）：null = 居中；点 / 拖画布把落点移到指针处 */
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);

  // 半径 / 上限口径与服务端 areaSpotOf、castAreaSkill 一致，不另写一套数字
  const configuredRadius = Number(aoeRadius);
  const configuredDistance = Number(distance);
  const radius =
    Number.isFinite(configuredRadius) && configuredRadius > 0
      ? configuredRadius
      : Number.isFinite(configuredDistance) && configuredDistance > 0
        ? configuredDistance
        : AOE_DEFAULT_RADIUS;
  const radiusSource =
    Number.isFinite(configuredRadius) && configuredRadius > 0
      ? "伤害半径"
      : Number.isFinite(configuredDistance) && configuredDistance > 0
        ? "施法距离（伤害半径 = 0）"
        : `默认 ${AOE_DEFAULT_RADIUS}（两项都为 0）`;
  const configuredMax = Number(maxTargets);
  const maxCount =
    Number.isFinite(configuredMax) && configuredMax > 0
      ? Math.min(configuredMax, AOE_TARGETS_HARD_CAP)
      : AOE_MAX_TARGETS;

  // 按选中的特效 id 取完整记录（candidate 不带 scale / offsets，必须回表）
  useEffect(() => {
    let cancelled = false;
    setGeometry(null);
    setEffect(null);
    if (!effectId || effectId === "0") {
      setStatus("idle");
      return;
    }
    setStatus("loading");
    void findEffectById(effectId)
      .then(async (record) => {
        if (cancelled) return;
        if (!record || !record.resource) {
          setStatus("error");
          return;
        }
        const animation = await loadPlacedAnimation(record.resource);
        if (cancelled) return;
        if (!animation) {
          setStatus("error");
          return;
        }
        // action 过滤 + 空帧过滤，与 FrameAnimation 同口径；不在此处取景（要看原画布偏移）
        const frames = framesOfAction(animation.frames, record.action || "").filter(
          (frame) => frame.w * frame.h > BLANK_MAX_AREA,
        );
        if (!frames.length) {
          setStatus("error");
          return;
        }
        setEffect(record);
        setGeometry({ frames, fallbackImage: animation.image });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [effectId]);

  const zoom = useMemo(() => zoomOf(geometry, effect, radius), [geometry, effect, radius]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let lastSlot = -1;

    const draw = (slot: number) => {
      const landingX = anchor?.x ?? CANVAS_W / 2;
      const landingY = anchor?.y ?? CANVAS_H / 2;
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      // 淡网格：只是给眼睛一个尺度参照，不参与任何计算
      ctx.save();
      ctx.strokeStyle = "rgba(148,163,184,0.10)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= CANVAS_W; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, CANVAS_H);
        ctx.stroke();
      }
      for (let y = 0; y <= CANVAS_H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(CANVAS_W, y + 0.5);
        ctx.stroke();
      }
      ctx.restore();

      // 伤害圈：半透明填充 + 虚线边，圆心 = 落点
      const circleR = radius * zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(landingX, landingY, circleR, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(201,162,77,0.12)";
      ctx.fill();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "rgba(201,162,77,0.95)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // 目标伴随特效：按客户端口径摆在落点上（原画布几何 + scale + 下方向偏移）
      const frame = geometry?.frames[slot];
      if (frame && effect) {
        const scale = effect.scale ?? 1;
        const offset = effect.offsets?.[DOWN_DIRECTION_INDEX] ?? { x: 0, y: 0 };
        const offX = Number(offset.x) || 0;
        const offY = Number(offset.y) || 0;
        const contentCenterX = offX + frame.cx * scale;
        const contentCenterY = offY + frame.cy * scale;
        const drawW = frame.w * scale * zoom;
        const drawH = frame.h * scale * zoom;
        ctx.save();
        ctx.imageSmoothingEnabled = true; // 光效图集平滑采样，与游戏内一致
        drawAtlasFrame(
          ctx,
          frame.image ?? geometry?.fallbackImage ?? (null as unknown as CanvasImageSource),
          frame,
          landingX + contentCenterX * zoom - drawW / 2,
          landingY - contentCenterY * zoom - drawH / 2,
          drawW,
          drawH,
        );
        ctx.restore();
      }

      // 鼠标落点十字：区域技能往这块地砸；圈与特效都以它为锚，拖动 = 整体平移
      ctx.save();
      ctx.strokeStyle = "rgba(228,116,58,0.95)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(landingX - 10, landingY);
      ctx.lineTo(landingX + 10, landingY);
      ctx.moveTo(landingX, landingY - 10);
      ctx.lineTo(landingX, landingY + 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(landingX, landingY, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(228,116,58,0.95)";
      ctx.fill();
      ctx.fillStyle = "rgba(228,116,58,0.95)";
      ctx.font = "11px sans-serif";
      ctx.fillText("落点", landingX + 12, landingY - 8);
      ctx.restore();
    };

    const tick = (now: number) => {
      const length = geometry?.frames.length ?? 0;
      const slot = length > 0 ? Math.floor(now / FRAME_MS) % length : 0;
      if (slot !== lastSlot) {
        lastSlot = slot;
        draw(slot);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [geometry, effect, zoom, radius, anchor]);

  /** 画布坐标：clientX/Y → canvas 内部像素（CSS 可能缩放，按比例折算） */
  const pointOf = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: Math.round(((event.clientX - rect.left) / rect.width) * CANVAS_W),
      y: Math.round(((event.clientY - rect.top) / rect.height) * CANVAS_H),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = pointOf(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId };
    setAnchor(point);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    const point = pointOf(event);
    if (point) setAnchor(point);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const hint =
    status === "idle"
      ? "未选择目标伴随特效 —— 只画出伤害圈。选一条特效后可与圈叠放比对覆盖范围。"
      : status === "loading"
        ? "正在装载目标伴随特效帧…"
        : status === "error"
          ? "目标伴随特效的资源 / 动作组读不出来，只画出伤害圈。请到「特效管理」页检查这条记录。"
          : "";

  return (
    <div className="rounded-xl border border-line bg-surface-0/40 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs font-medium text-ink-3">区域落点预览</span>
        <span className="text-[11px] text-ink-5">
          伤害半径 {radius}（{radiusSource}）· 命中上限 {maxCount}
        </span>
      </div>
      <div className="flex justify-center rounded border border-line-strong/60 bg-surface-2/30 p-2">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          role="img"
          aria-label={`区域技能落点预览：伤害半径 ${radius}，目标伴随特效${effect ? ` ${effect.name}` : "未选择"}`}
          className="cursor-crosshair touch-none rounded bg-surface-0/80"
          style={{ maxWidth: "100%", height: "auto", imageRendering: "auto" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      </div>
      {hint ? <p className="mt-2 text-[11px] text-ink-5">{hint}</p> : null}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-5">
        <span>
          <span className="text-gold-hi">虚线金圈</span> = 伤害半径（{radius} 游戏像素）
        </span>
        <span>
          <span className="text-ember-hi">火色十字</span> = 鼠标落点（点 / 拖画布移动）
        </span>
        <span>
          <span className="text-ink-2">动画</span> = 目标伴随特效{effect ? `「${effect.name}」` : "（未选择）"}
          {effect ? ` · 缩放 ${effect.scale} · ${effect.action || "整包"}` : ""}
        </span>
        <span>三者同一缩放；特效按记录的「下」方向偏移与原画布几何摆放，与客户端一致</span>
      </div>
    </div>
  );
}
