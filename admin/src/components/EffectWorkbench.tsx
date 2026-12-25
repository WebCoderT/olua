import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { drawAtlasFrame } from "./atlasDraw";
import { loadPlacedAnimation } from "./effectAtlas";
import type { PlacedAnimation } from "./effectAtlas";
import { framesOfAction } from "./effectAction";
import {
  DEFAULT_ROLE_REFERENCE,
  ROLE_REFERENCE_ACTIONS,
  ROLE_REFERENCES,
  type RoleReferenceAction,
} from "./roleReferences";
import { Button, Field, Input, Select } from "./ui";
import { useRoleAlign } from "./useRoleAlign";
import {
  EFFECT_DIRECTION_LABELS,
  EFFECT_PLAY_MODE_LABELS,
  isDefaultEffectOffsets,
  effectDirectionName,
  type EffectLayer,
  type EffectOffset,
  type EffectPlayMode,
} from "../../../server/src/common/constants/effect";

/**
 * 特效管理工作台（#1656）：摆参考物，逐方向拖特效
 *
 * ## 与 #1652 工作台的区别
 *
 * #1652 只画「朝下站立的裸模」+ 一组偏移，因为它服务的是 `skills/statuses` 里那一条
 * 全局特效；这里要摆的是**八方向各一组**，而且参考物不止一种：
 *
 * | 参考物（下拉自选） | 图集 | 客户端节奏 |
 * | --- | --- | --- |
 * | 站立（默认） | `role/boy/stand` | 1 秒一轮（4 帧，速度倍率 1） |
 * | 近战攻击 | `role/boy/attack_near` | 0.25 秒一轮（6 帧，速度倍率 4） |
 * | 技能攻击 | `role/boy/attack_skill_1` | 1 秒一轮（6 帧，速度倍率 1） |
 * | 施法 | `role/boy/attack_far` | 0.25 秒一轮（6 帧，速度倍率 4） |
 * | 地面点 | 无角色 | — |
 *
 * **参考物是预览选项，不落库**（#1736）：记录上已经没有「类别」，同一条特效可以被任意
 * 槽位引用；配挥砍特效就选「近战攻击」、配施法特效就选「施法」、配地面圈就选「地面点」，
 * 偏移量永远相对选中的那个参考物来拖。选哪个按**技能表的 `action`** 来对（同名同段）。
 *
 * 节奏都取自角色动作倍率的出厂默认（每秒循环数；#2391 起全局配置在管理端「动作速度」页
 * `speed_settings.role_speed_rate`，参考物表里写的是出厂默认值），
 * 不是「随便调一个看得清的帧率」—— 运营判断「特效会不会比动作先结束」靠的就是它。
 * 表本身在 `roleReferences.ts`（含「施法 = `attack_far`、不是 `attack_skill_1`」的来由，#1739）。
 *
 * ## 坐标系（与客户端逐项对齐）
 *
 * - **原点 = 参考物脚底**：攻击 / 技能是角色脚底，区域是地面点；
 * - **角色外观节点位置按方向取**：**读库里的对齐几何**（`equip_aligns` 的 `role:1`，
 *   由「装备对齐」工作台保存），没调过才用客户端 `configs/role.ts` 的出厂值 ——
 *   这两份数据在游戏里是「后者覆盖前者」，抄死一份的后果是运营对着偏了 15px 的裸模
 *   把特效拖到位，进游戏整体错位且不报错（#1656 修）；
 * - **特效节点中心 = 原画布中心**（#1652 已定的口径）：按原画布几何画，不按裁剪内容居中；
 * - **y 向上为正**：与引擎世界坐标一致；画布 y 向下，画和拖的时候翻转。
 *
 * ## 预览节奏
 *
 * - `once`：播一遍 → 停 0.6 秒 → 重播（游戏里只播一遍；这里循环是为了看清全貌）
 * - `loop`：一直循环
 * - `hold_last`：播一遍停在尾帧（护盾那类驻场形态）
 *
 * 「持续时长」不参与预览计时（配 60 秒的驻场特效，预览停 60 秒等于看不到动画）；
 * 它只在游戏里决定特效何时销毁，表单上有独立说明。
 */

/** 特效挂点限界（与服务端 `EFFECT_PLACEMENT_LIMITS` 同口径；UI 先拦、服务端再校验） */
const OFFSET_MAX = 2000;
const SCALE_MIN = 0.1;
const SCALE_MAX = 10;

/** 裸模画布尺寸（BOY：150×132）—— 用于预览取景，不是碰撞体尺寸 */
const ROLE_CANVAS = { width: 150, height: 132 };

/**
 * 参考物下拉的选项（#1736 起由运营自选，不再从记录的「类别」推；#1739 起键名与客户端
 * `ACTION` 逐字一致）—— 角色动作段来自 `roleReferences.ts`，这里只补一个「地面点」。
 */
const REFERENCE_OPTIONS = [
  ...ROLE_REFERENCE_ACTIONS.map((action) => ({ value: action, label: ROLE_REFERENCES[action].label })),
  { value: "ground", label: "地面点" },
];

type WorkbenchReference = RoleReferenceAction | "ground";

/** 有裸模的参考物（`ground` 只画地面点） */
function isBodyReference(value: WorkbenchReference): value is RoleReferenceAction {
  return value !== "ground";
}

/** 特效预览帧率（与状态特效的 12fps 同档） */
const EFFECT_FPS = 12;
/** once 预览的间隔（秒）：播完停一下再重播，否则「播一次」看不出节奏 */
const ONCE_GAP_SECONDS = 0.6;

export function EffectWorkbench({
  atlas,
  action,
  playMode,
  layer,
  offsets,
  scale,
  onChange,
  readOnly = false,
  hint,
}: {
  /** 特效图集路径（分页自动合并） */
  atlas: string;
  /** 动作分组（#1726）：只预览这一组帧；空 = 整包 */
  action?: string;
  playMode: EffectPlayMode;
  layer: EffectLayer;
  /** 8 方向偏移（定长，下标同 directions） */
  offsets: EffectOffset[];
  scale: number;
  onChange?: (next: { offsets?: EffectOffset[]; scale?: number }) => void;
  readOnly?: boolean;
  hint?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [direction, setDirection] = useState(4); // 默认朝下（与运营最常见的视角一致）
  // 参考物（#1736）：不落库，纯预览选项；默认待机
  const [reference, setReference] = useState<WorkbenchReference>(DEFAULT_ROLE_REFERENCE);
  const [body, setBody] = useState<PlacedAnimation | null>(null);
  const [effect, setEffect] = useState<PlacedAnimation | null>(null);
  const [failed, setFailed] = useState(false);
  const [hideBody, setHideBody] = useState(false);
  const [replayToken, setReplayToken] = useState(0);
  const dragRef = useRef<{ lastX: number; lastY: number } | null>(null);

  /** 裸模几何：库里的对齐值优先（见文件头），八方向一起取 */
  const roleAlign = useRoleAlign("1");
  const rolePositions = roleAlign.positions;
  const current = offsets[direction] ?? { x: 0, y: 0 };

  // 画布尺寸：所有方向的角色包围盒 + 特效跨度（固定布局，切方向不跳尺寸）
  const layout = useMemo(() => {
    let minX = -ROLE_CANVAS.width / 2;
    let maxX = ROLE_CANVAS.width / 2;
    let minY = -ROLE_CANVAS.height / 2;
    let maxY = ROLE_CANVAS.height / 2;
    for (const [x, y] of rolePositions) {
      minX = Math.min(minX, x - ROLE_CANVAS.width / 2);
      maxX = Math.max(maxX, x + ROLE_CANVAS.width / 2);
      minY = Math.min(minY, y - ROLE_CANVAS.height / 2);
      maxY = Math.max(maxY, y + ROLE_CANVAS.height / 2);
    }
    for (const frame of effect?.frames ?? []) {
      minX = Math.min(minX, frame.cx - frame.w / 2);
      maxX = Math.max(maxX, frame.cx + frame.w / 2);
      minY = Math.min(minY, frame.cy - frame.h / 2);
      maxY = Math.max(maxY, frame.cy + frame.h / 2);
    }
    const span = Math.max(maxX - minX, maxY - minY, 260) * 1.12;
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
  }, [effect, rolePositions]);

  // 参考物图集：按方向前缀只留这一条（图集里 8 个方向挤在一张表）
  useEffect(() => {
    let cancelled = false;
    setBody(null);
    if (!isBodyReference(reference)) return;
    const prefix = `d${direction}_`;
    void loadPlacedAnimation(ROLE_REFERENCES[reference].atlas).then((loaded) => {
      if (cancelled || !loaded) return;
      const frames = loaded.frames.filter((frame) => frame.key.startsWith(prefix));
      setBody(frames.length ? { image: loaded.image, frames } : null);
    });
    return () => {
      cancelled = true;
    };
  }, [reference, direction]);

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
      // 动作分组（#1726 / #1731）：判据在 `effectAction.framesOfAction`，与列表卡片 /
      // 客户端同一个写法；扫不到就回落整包 —— 素材换过 / 分组名写错时，
      // 预览宁可整包也不该一片空白
      // directional 模式按当前选中的方向取 d<direction>，切方向时播对应方向的帧
      const frames = framesOfAction(loaded.frames, action, direction);
      setEffect(frames.length ? { image: loaded.image, frames } : loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [atlas, action, direction]);

  const draw = useCallback(
    (frameIndex: { body: number; effect: number }) => {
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

      // 参考物选「地面点」时：一个小椭圆 + 朝向箭头，表明「这里是地面」
      if (!isBodyReference(reference)) {
        ctx.save();
        ctx.strokeStyle = "rgba(56,189,248,0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 34 * zoom, 14 * zoom, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy - 26 * zoom);
        ctx.stroke();
        ctx.restore();
      }

      /** 把一帧按「节点中心」摆到画布上（节点中心 + 内容偏移 → 内容中心） */
      const drawLayer = (animation: PlacedAnimation, index: number, nodeX: number, nodeY: number, scaleValue: number) => {
        const frame = animation.frames[index % animation.frames.length];
        if (!frame) return;
        const contentX = nodeX + frame.cx * scaleValue;
        const contentY = nodeY + frame.cy * scaleValue;
        const w = frame.w * scaleValue * zoom;
        const h = frame.h * scaleValue * zoom;
        ctx.imageSmoothingEnabled = true;
        drawAtlasFrame(ctx, frame.image ?? animation.image, frame, cx + contentX * zoom - w / 2, cy - contentY * zoom - h / 2, w, h);
      };

      // 特效原画布虚线框（缩放过的大画布很容易把内容淹掉，给个边界才好判断拖了多远）
      if (effectCanvas.width > 1) {
        const boxW = effectCanvas.width * scale * zoom;
        const boxH = effectCanvas.height * scale * zoom;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "rgba(148,163,184,0.45)";
        ctx.strokeRect(cx + current.x * zoom - boxW / 2, cy - current.y * zoom - boxH / 2, boxW, boxH);
        ctx.restore();
      }

      const drawEffect = () => {
        if (effect) drawLayer(effect, frameIndex.effect, current.x, current.y, scale);
      };
      const drawBody = () => {
        if (!body || hideBody) return;
        const [x, y] = rolePositions[direction] ?? [0, 0];
        // 缩放也取库里的（对齐工作台能改裸模大小），不然参考物与游戏里差一圈
        drawLayer(body, frameIndex.body, x, y, roleAlign.outScale);
      };

      // 层级：人物下方（地面圈）先画特效，人物上方后画
      if (layer === "under") drawEffect();
      drawBody();
      if (layer === "over") drawEffect();
    },
    [layout, body, effect, hideBody, scale, current.x, current.y, direction, layer, reference, rolePositions, roleAlign.outScale],
  );

  // 共享节拍：角色按动作速度（每秒循环数）走，特效按 12 fps；停尾帧的那条播完冻在尾帧
  const drawRef = useRef(draw);
  const animRef = useRef({ body, effect, playMode });
  const framesRef = useRef({ body: 0, effect: 0 });
  useEffect(() => {
    drawRef.current = draw;
    animRef.current = { body, effect, playMode };
  }, [draw, body, effect, playMode]);

  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    let painted = { body: -1, effect: -1 };
    const tick = (now: number) => {
      const { body, effect, playMode } = animRef.current;
      const elapsed = (now - start) / 1000;
      const bodyIndex =
        body && isBodyReference(reference)
          ? Math.floor(elapsed / (ROLE_REFERENCES[reference].cycle / body.frames.length))
          : 0;
      let effectIndex = 0;
      if (effect) {
        const raw = Math.floor(elapsed * EFFECT_FPS);
        if (playMode === "hold_last") {
          effectIndex = Math.min(raw, effect.frames.length - 1);
        } else if (playMode === "loop") {
          effectIndex = raw % effect.frames.length;
        } else {
          // once：播一遍 + 间隔，然后重播
          const cycle = effect.frames.length / EFFECT_FPS + ONCE_GAP_SECONDS;
          const phase = elapsed % cycle;
          effectIndex = Math.min(Math.floor(phase * EFFECT_FPS), effect.frames.length - 1);
        }
      }
      if (bodyIndex !== painted.body || effectIndex !== painted.effect) {
        painted = { body: bodyIndex, effect: effectIndex };
        framesRef.current = { body: bodyIndex, effect: effectIndex };
        drawRef.current(framesRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // replayToken：重播按钮改它，重新起表；direction：切方向时对应方向从第 0 帧起播
    // （其余输入走 animRef，不重建节拍）
  }, [replayToken, reference, direction]);

  // 改了偏移 / 缩放立刻用**当前帧**重画（不等下一拍，拖起来才跟手）
  useEffect(() => {
    drawRef.current(framesRef.current);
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
    const next = offsets.map((offset, index) =>
      index === direction
        ? {
            x: clampOffset(round2(offset.x + dx)),
            // 画布 y 向下、配置 y 向上：往上拖要加 y
            y: clampOffset(round2(offset.y - dy)),
          }
        : offset,
    );
    onChange({ offsets: next });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const updateCurrent = (patch: Partial<EffectOffset>) => {
    if (!onChange) return;
    const next = offsets.map((offset, index) => (index === direction ? { ...offset, ...patch } : offset));
    onChange({ offsets: next });
  };

  return (
    <div className="flex flex-col gap-3">
      {hint ? <p className="text-xs text-ink-5">{hint}</p> : null}

      {/* 方向切换：攻击 / 技能类八个方向的重心不同，只调一个方向就以为全对了是最常见的坑 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-ink-4">方向</span>
        {EFFECT_DIRECTION_LABELS.map((label, index) => (
          <button
            key={label}
            type="button"
            onClick={() => setDirection(index)}
            className={
              index === direction
                ? "rounded-md bg-gold/15 px-2 py-1 text-xs font-medium text-gold ring-1 ring-gold/40"
                : "rounded-md px-2 py-1 text-xs text-ink-4 ring-1 ring-line hover:text-ink-2"
            }
            title={`${label}（d${index}）`}
          >
            {label}
            {isDefaultEffectOffsets(offsets, index) ? null : <span className="ml-0.5 text-[10px] text-gold">·</span>}
          </button>
        ))}
        <span className="ml-auto text-xs text-ink-5">
          {readOnly ? "只读预览" : `当前：${effectDirectionName(direction)}（拖画布改这一组）`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-4">
        <label className="flex items-center gap-1.5">
          参考物
          <Select
            className="w-56"
            value={reference}
            onChange={(event) => setReference(event.target.value as WorkbenchReference)}
          >
            {REFERENCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        <span>
          蓝十字 = 脚底（挂点原点）· 虚线框 = 特效原画布 ·{" "}
          <span className="text-ink-3">层级：{layer === "under" ? "人物下方" : "人物上方"}</span>
          {isBodyReference(reference) ? (
            <>
              {" "}
              · 裸模位置：
              <span className={roleAlign.adjusted ? "text-ink-3" : "text-ink-5"}>
                {roleAlign.adjusted ? "库里已调（装备对齐）" : "出厂值"}
              </span>
            </>
          ) : null}
        </span>
        {isBodyReference(reference) ? (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={hideBody} onChange={(event) => setHideBody(event.target.checked)} />
            只看特效
          </label>
        ) : null}
        <span className="text-ink-5">{EFFECT_PLAY_MODE_LABELS[playMode]}</span>
        <Button variant="ghost" onClick={() => setReplayToken((token) => token + 1)}>
          重播
        </Button>
      </div>

      <div className="flex justify-center rounded border border-line-strong/60 bg-surface-2/40 p-2">
        {failed ? (
          <p className="py-16 text-sm text-ink-5">
            {atlas ? "特效图集加载失败（路径不对，或素材还没导出？）" : "还没有选特效资源。"}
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
          当前方向挂点：<span className="text-ink-3">{describeDirectionOffset(current)}</span>
        </p>
      ) : (
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto]">
          <Field label="水平偏移 x（像素，右为正）">
            <Input
              type="number"
              value={String(current.x)}
              onChange={(event) => updateCurrent({ x: clampOffset(round2(Number(event.target.value) || 0)) })}
            />
          </Field>
          <Field label="垂直偏移 y（像素，上为正）">
            <Input
              type="number"
              value={String(current.y)}
              onChange={(event) => updateCurrent({ y: clampOffset(round2(Number(event.target.value) || 0)) })}
            />
          </Field>
          <Field label={`缩放 scale（八方向共用；当前 ×${scale}）`}>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={SCALE_MIN}
                max={3}
                step={0.05}
                value={Math.min(scale, 3)}
                className="h-1 w-full accent-gold"
                onChange={(event) => onChange?.({ scale: clampScale(Number(event.target.value)) })}
              />
              <Input
                type="number"
                className="w-20"
                min={SCALE_MIN}
                max={SCALE_MAX}
                step={0.05}
                value={String(scale)}
                onChange={(event) => onChange?.({ scale: clampScale(Number(event.target.value) || 1) })}
              />
            </div>
          </Field>
          <Button variant="ghost" disabled={isDefaultEffectOffsets(offsets, direction)} onClick={() => updateCurrent({ x: 0, y: 0 })}>
            重置本方向
          </Button>
        </div>
      )}
    </div>
  );
}

/** 单方向挂点摘要（列表 / 只读预览用） */
function describeDirectionOffset(offset: EffectOffset): string {
  if (offset.x === 0 && offset.y === 0) return "默认（居中）";
  const parts: string[] = [];
  if (offset.x !== 0) parts.push(`x ${offset.x > 0 ? "+" : ""}${offset.x}`);
  if (offset.y !== 0) parts.push(`y ${offset.y > 0 ? "+" : ""}${offset.y}`);
  return parts.join(" · ");
}

const clampOffset = (value: number): number => Math.min(Math.max(round2(value), -OFFSET_MAX), OFFSET_MAX);
const clampScale = (value: number): number => Math.min(Math.max(round2(value), SCALE_MIN), SCALE_MAX);
const round2 = (value: number): number => Math.round(value * 100) / 100;
