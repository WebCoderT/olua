import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { drawAtlasFrame } from "./atlasDraw";
import { loadPlacedAnimation } from "./effectAtlas";
import type { PlacedAnimation } from "./effectAtlas";
import { Button, Field, Input } from "./ui";
import { useRoleAlign } from "./useRoleAlign";

/**
 * 特效挂点工作台（#1652）：**拖特效对齐到人物身上**，改的是技能 / 状态行的偏移与缩放
 *
 * ## 为什么要专门做一个
 *
 * 技能 / 状态特效的落点以前写死在代码里（全局 0 偏移、1 倍），管理端连「几倍大」都看不到：
 * 护体神盾在技能页特效是空的，游戏里却有一圈光 —— 运营既不知道它从哪来，也没法把盾从脚下挪到胸口。
 *
 * ## 坐标系（与客户端逐项对齐，别改成「看着差不多」）
 *
 * - **原点 = 角色脚底**：客户端把特效节点的世界坐标设成 `角色节点坐标 + 偏移`，
 *   而角色节点锚点是 (0.5, 0)（见 `RoleDisplay.createBody`）—— 即脚底；
 * - **特效节点中心 = 原画布中心**：客户端特效是 `sizeMode = RAW`、`trim = false` 的 Sprite，
 *   内容按 trim 偏移摆在大画布里（见 `createSkillEffect`）；所以这里按**原画布几何**画，
 *   而不是像边框预览那样按裁剪后的内容居中 —— 否则 800×700 的画布会被当成 96×62 的画布，
 *   运营拖出来的位置与游戏里差出几百像素；
 * - **y 向上为正**：与引擎世界坐标一致；画布 y 向下，画和拖的时候翻转；
 * - **1 游戏像素 = zoom 画布像素**：拖拽位移先按画布的 CSS 缩放折回画布像素，再除 zoom。
 *
 * ## 人物
 *
 * 背景播 `role/boy/stand` 的**朝下**站立（图集里 8 个方向挤在一张表，按帧名前缀 `d0_` 筛）。
 * 站姿位置 / 缩放**读库里的对齐几何**（`equip_aligns` 的 `role:1`，由「装备对齐」工作台保存），
 * 没调过才用客户端出厂值 —— 游戏里就是「库里的值覆盖 `role.ts`」，抄死一份会让参考物
 * 与游戏差十几像素，拖得再准也是错的（#1656 修）。帧速 1 秒/帧是客户端
 * `defaultRoleSpeedRate` 的 STAND 值；看着慢是游戏里本来就慢。
 *
 * ## 特效播放
 *
 * - 技能特效：循环播（游戏里按施法动作时长播一次，这里循环是为了看全貌）；
 * - 状态特效：`effectHoldLast` 播一遍停在尾帧（护体神盾这类驻场形态），否则循环；
 * - 播的是**真实图集**（分页 `@0/@1` 自动合并，帧序按帧名末尾数字，见 effectAtlas）。
 */

/** effect 数值限界（与服务端 `EFFECT_PLACEMENT_LIMITS` 同口径；UI 先拦、服务端再校验） */
const OFFSET_MAX = 2000;
const SCALE_MIN = 0.1;
const SCALE_MAX = 10;

/** 裸模站立画布尺寸（BOY：150×132）—— 只用于取景，位置与缩放取库里的对齐几何 */
const ROLE_CANVAS = { width: 150, height: 132 };
/** 正面 = 朝向表下标 4（up / right_up / right / right_down / **down** / …） */
const FRONT_DIRECTION = 4;
/** 裸模站立图集与帧名前缀（朝向下方） */
const ROLE_STAND_ATLAS = "role/boy/stand";
const ROLE_STAND_PREFIX = "d0_";
/** 角色站立每帧时长（秒）：`defaultRoleSpeedRate[STAND] = 1` */
const ROLE_FRAME_SECONDS = 1;
/** 技能 / 状态特效的预览帧率（与 statusEffect.frameRate 同档） */
const EFFECT_FPS = 12;

export type EffectPlacementValue = { x: number; y: number; scale: number };

export const DEFAULT_PLACEMENT: EffectPlacementValue = { x: 0, y: 0, scale: 1 };

export function isDefaultPlacement(value: EffectPlacementValue | undefined | null): boolean {
  if (!value) return true;
  return value.x === 0 && value.y === 0 && value.scale === 1;
}

/** 挂点摘要（列表 / 弹窗里的单行说明；默认显示「默认（居中 · 1 倍）」） */
export function describePlacement(value: EffectPlacementValue | undefined | null): string {
  if (!value || isDefaultPlacement(value)) return "默认（居中 · 1 倍）";
  const parts: string[] = [];
  if (value.x !== 0) parts.push(`x ${value.x > 0 ? "+" : ""}${value.x}`);
  if (value.y !== 0) parts.push(`y ${value.y > 0 ? "+" : ""}${value.y}`);
  if (value.scale !== 1) parts.push(`×${value.scale}`);
  return parts.join(" · ");
}

export function EffectPlacementWorkbench({
  atlas,
  value,
  onChange,
  holdLast = false,
  readOnly = false,
  hint,
}: {
  /** 特效图集路径（`effect/skill/1001@0` 这种，分页自动合并） */
  atlas: string;
  value: EffectPlacementValue;
  onChange?: (next: EffectPlacementValue) => void;
  /** 播一遍停在尾帧（状态行的 effectHoldLast） */
  holdLast?: boolean;
  /** 只读预览（如技能弹窗里看「挂载的那个状态」的挂点）：不响应拖拽、不显示数值输入 */
  readOnly?: boolean;
  hint?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [body, setBody] = useState<PlacedAnimation | null>(null);
  const [effect, setEffect] = useState<PlacedAnimation | null>(null);
  const [failed, setFailed] = useState(false);
  const [hideBody, setHideBody] = useState(false);
  const [replayToken, setReplayToken] = useState(0);
  const dragRef = useRef<{ lastX: number; lastY: number } | null>(null);

  /** 裸模几何：库里的对齐值优先（与技能特效工作台同源，见文件头） */
  const roleAlign = useRoleAlign("1");
  const [roleX, roleY] = roleAlign.positions[FRONT_DIRECTION] ?? [0, 0];

  // 画布尺寸由特效内容的实际跨度决定（不随拖动变，拖起来不会突然缩放）
  const layout = useMemo(() => {
    let minX = ROLE_CANVAS.width / -2;
    let maxX = ROLE_CANVAS.width / 2;
    let minY = roleY - ROLE_CANVAS.height / 2;
    let maxY = roleY + ROLE_CANVAS.height / 2;
    for (const frame of effect?.frames ?? []) {
      minX = Math.min(minX, frame.cx - frame.w / 2);
      maxX = Math.max(maxX, frame.cx + frame.w / 2);
      minY = Math.min(minY, frame.cy - frame.h / 2);
      maxY = Math.max(maxY, frame.cy + frame.h / 2);
    }
    const span = Math.max(maxX - minX, maxY - minY, 240) * 1.12;
    const zoom = Math.min(2.4, 520 / span);
    return {
      zoom,
      width: Math.round(span * zoom),
      height: Math.round(span * zoom),
      /** 特效原画布尺寸（画虚线框用） */
      effectCanvas: {
        width: Math.max(1, ...(effect?.frames ?? []).map((frame) => frame.ow)),
        height: Math.max(1, ...(effect?.frames ?? []).map((frame) => frame.oh)),
      },
    };
  }, [effect, roleY]);

  // 人物与特效各自加载（一个失败不影响另一个）
  useEffect(() => {
    let cancelled = false;
    void loadPlacedAnimation(ROLE_STAND_ATLAS).then((loaded) => {
      if (cancelled || !loaded) return;
      // 图集里 8 个方向挤在一张表：只留朝下那一条，否则八向来回翻
      const frames = loaded.frames.filter((frame) => frame.key.startsWith(ROLE_STAND_PREFIX));
      setBody(frames.length ? { image: loaded.image, frames } : null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setEffect(null);
    setFailed(false);
    if (!atlas) {
      setFailed(true);
      return;
    }
    void loadPlacedAnimation(atlas).then((loaded) => {
      if (cancelled) return;
      if (!loaded) {
        setFailed(true);
        return;
      }
      setEffect(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [atlas]);

  const draw = useCallback(
    (frameIndex: { body: number; effect: number }, effectHeld: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const { width, height, zoom, effectCanvas } = layout;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const cx = width / 2;
      const cy = height / 2;
      ctx.clearRect(0, 0, width, height);

      // 地面网格（每 40 游戏像素一条）：看偏移量有个参照，不是装饰
      ctx.save();
      ctx.strokeStyle = "rgba(148,163,184,0.18)";
      ctx.lineWidth = 1;
      const step = 40 * zoom;
      for (let x = cx % step; x < width; x += step) {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, height);
        ctx.stroke();
      }
      for (let y = cy % step; y < height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(width, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.restore();

      // 脚底十字：挂点原点的唯一参照
      ctx.save();
      ctx.strokeStyle = "rgba(56,189,248,0.85)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy);
      ctx.lineTo(cx + 10, cy);
      ctx.moveTo(cx, cy - 10);
      ctx.lineTo(cx, cy + 10);
      ctx.stroke();
      ctx.restore();

      /** 把一帧按「节点中心」摆到画布上（节点中心 + 内容偏移 → 内容中心） */
      const drawLayer = (animation: PlacedAnimation, index: number, nodeX: number, nodeY: number, scale: number, smooth: boolean) => {
        const frame = animation.frames[index % animation.frames.length];
        if (!frame) return;
        const contentX = nodeX + frame.cx * scale;
        const contentY = nodeY + frame.cy * scale;
        const w = frame.w * scale * zoom;
        const h = frame.h * scale * zoom;
        ctx.imageSmoothingEnabled = smooth;
        drawAtlasFrame(ctx, frame.image ?? animation.image, frame, cx + contentX * zoom - w / 2, cy - contentY * zoom - h / 2, w, h);
      };

      // 特效原画布虚线框（缩放过的大画布很容易把内容淹掉，给个边界才好判断拖了多远）
      if (effectCanvas.width > 1) {
        const scale = value.scale;
        const boxW = effectCanvas.width * scale * zoom;
        const boxH = effectCanvas.height * scale * zoom;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = effectHeld ? "rgba(251,191,36,0.55)" : "rgba(148,163,184,0.45)";
        ctx.strokeRect(cx + value.x * zoom - boxW / 2, cy - value.y * zoom - boxH / 2, boxW, boxH);
        ctx.restore();
      }

      if (body && !hideBody) drawLayer(body, frameIndex.body, roleX, roleY, roleAlign.outScale, false);
      if (effect) drawLayer(effect, frameIndex.effect, value.x, value.y, value.scale, true);
    },
    [layout, body, effect, hideBody, value.x, value.y, value.scale, roleX, roleY, roleAlign.outScale],
  );

  // 共享节拍：人物按 1 秒/帧（客户端 STAND 速度），特效按 12 fps；停尾帧的那条播完就冻在尾帧
  //
  // 节拍里读的是 ref（不是闭包里的 state）：拖拽每动一下 value 都会变，闭包化会让计时器
  // 重建、特效从第 0 帧重播 —— 拖着拖着动画就在抖。
  const drawRef = useRef(draw);
  const animRef = useRef({ body, effect, holdLast });
  const framesRef = useRef({ body: 0, effect: 0, held: false });
  useEffect(() => {
    drawRef.current = draw;
    animRef.current = { body, effect, holdLast };
  }, [draw, body, effect, holdLast]);

  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    let painted = { body: -1, effect: -1 };
    const tick = (now: number) => {
      const { body, effect, holdLast } = animRef.current;
      const elapsed = (now - start) / 1000;
      const bodyIndex = body ? Math.floor(elapsed / ROLE_FRAME_SECONDS) : 0;
      const rawEffect = effect ? Math.floor(elapsed * EFFECT_FPS) : 0;
      const held = Boolean(effect && holdLast && rawEffect >= effect.frames.length - 1);
      const effectIndex = held ? effect!.frames.length - 1 : rawEffect;
      if (bodyIndex !== painted.body || effectIndex !== painted.effect) {
        painted = { body: bodyIndex, effect: effectIndex };
        framesRef.current = { body: bodyIndex, effect: effectIndex, held };
        drawRef.current({ body: bodyIndex, effect: effectIndex }, held);
      }
      // 一直挂着：人物呼吸与特效循环都要连续；停尾帧那条靠上面的 held 冻住，不重画
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // replayToken：重播按钮改它，重新起表（其余输入走 animRef，不重建节拍）
  }, [replayToken]);

  // 改了偏移 / 缩放立刻用**当前帧**重画（不等下一拍，拖起来才跟手）
  useEffect(() => {
    drawRef.current({ body: framesRef.current.body, effect: framesRef.current.effect }, framesRef.current.held);
  }, [draw]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { lastX: event.clientX, lastY: event.clientY };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || !onChange) return;
    const canvas = event.currentTarget;
    // CSS 缩放（窄屏时画布被 max-width 压小）要折回画布像素，否则拖 1px 走 2px
    const ratio = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
    const dx = ((event.clientX - drag.lastX) * ratio) / layout.zoom;
    const dy = ((event.clientY - drag.lastY) * ratio) / layout.zoom;
    dragRef.current = { lastX: event.clientX, lastY: event.clientY };
    onChange({
      x: clampOffset(round2(value.x + dx)),
      // 画布 y 向下、配置 y 向上：往上拖要加 y
      y: clampOffset(round2(value.y - dy)),
      scale: value.scale,
    });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div className="flex flex-col gap-3">
      {hint ? <p className="text-xs text-ink-5">{hint}</p> : null}
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-4">
        <span>
          参照：<span className="text-ink-3">蓝十字 = 角色脚底（挂点原点）</span> · 虚线框 = 特效原画布 · 裸模位置：
          <span className={roleAlign.adjusted ? "text-ink-3" : "text-ink-5"}>
            {roleAlign.adjusted ? "库里已调（装备对齐）" : "出厂值"}
          </span>
        </span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={hideBody} onChange={(event) => setHideBody(event.target.checked)} />
          只看特效
        </label>
        {holdLast ? (
          <Button variant="ghost" onClick={() => setReplayToken((token) => token + 1)}>
            重播
          </Button>
        ) : null}
        <span className="ml-auto text-ink-5">{readOnly ? "只读预览" : "按住画布拖动特效"}</span>
      </div>
      <div className="flex justify-center rounded border border-line-strong/60 bg-surface-2/40 p-2">
        {failed ? (
          <p className="py-16 text-sm text-ink-5">
            {atlas ? "特效图集加载失败（路径不对，或素材还没导出？）" : "这个技能 / 状态没有配特效，没有可摆的东西。"}
          </p>
        ) : (
          <canvas
            ref={canvasRef}
            className={readOnly ? "rounded bg-surface-0/80" : "cursor-move touch-none rounded bg-surface-0/80"}
            style={{ imageRendering: "auto", maxWidth: "100%" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        )}
      </div>
      {readOnly ? (
        <p className="text-xs text-ink-4">
          当前挂点：<span className="text-ink-3">{describePlacement(value)}</span>
        </p>
      ) : (
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto]">
          <Field label="水平偏移 x（像素，右为正）">
            <Input
              type="number"
              value={String(value.x)}
              onChange={(event) => onChange?.({ ...value, x: clampOffset(round2(Number(event.target.value) || 0)) })}
            />
          </Field>
          <Field label="垂直偏移 y（像素，上为正）">
            <Input
              type="number"
              value={String(value.y)}
              onChange={(event) => onChange?.({ ...value, y: clampOffset(round2(Number(event.target.value) || 0)) })}
            />
          </Field>
          <Field label={`缩放 scale（${describePlacement(value)}）`}>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={SCALE_MIN}
                max={3}
                step={0.05}
                value={Math.min(value.scale, 3)}
                className="h-1 w-full accent-gold"
                onChange={(event) => onChange?.({ ...value, scale: clampScale(Number(event.target.value)) })}
              />
              <Input
                type="number"
                className="w-20"
                min={SCALE_MIN}
                max={SCALE_MAX}
                step={0.05}
                value={String(value.scale)}
                onChange={(event) => onChange?.({ ...value, scale: clampScale(Number(event.target.value) || 1) })}
              />
            </div>
          </Field>
          <Button variant="ghost" disabled={isDefaultPlacement(value)} onClick={() => onChange?.({ ...DEFAULT_PLACEMENT })}>
            重置
          </Button>
        </div>
      )}
    </div>
  );
}

const clampOffset = (value: number): number => Math.min(Math.max(round2(value), -OFFSET_MAX), OFFSET_MAX);
const clampScale = (value: number): number => Math.min(Math.max(round2(value), SCALE_MIN), SCALE_MAX);
const round2 = (value: number): number => Math.round(value * 100) / 100;
