import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { isAnimatedEquipmentIcon } from "../api";
import { FrameAnimation } from "./FrameAnimation";
import { gameResUrl } from "./GameImage";
import { Button, Field, Input } from "./ui";

/** 客户端 GoodSlot.prefab 的 good_icon 格子尺寸（设计像素，与 UITransform 48×48 一致） */
export const GOOD_SLOT_SIZE = 48;

/** 物品槽图标对齐参数：原图尺寸居中，再加偏移与缩放（与内外观对齐工作台无关） */
export interface IconSlotAlignValue {
  /** 向右为正（Cocos x） */
  offsetX: number;
  /** 向上为正（Cocos y） */
  offsetY: number;
  /** 1 = 原图尺寸 */
  scale: number;
}

export const DEFAULT_ICON_SLOT_ALIGN: IconSlotAlignValue = { offsetX: 0, offsetY: 0, scale: 1 };

const SCALE_MIN = 0.1;
const SCALE_MAX = 5;
const OFFSET_LIMIT = 4000;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * 把格内预览的 CSS 变换与客户端 `good_icon` 节点的 position / scale 对齐
 *
 * Cocos y 向上、CSS y 向下，所以 offsetY 取负；`translate(-50%, -50%)` 让原图按自身中心
 * 落在 48×48 格中心（对应 GoodSlot 里 good_icon 中心锚点 + Sprite sizeMode=RAW）。
 */
export function iconAlignStyle({ offsetX, offsetY, scale }: IconSlotAlignValue): string {
  return `translate(-50%, -50%) translate(${offsetX}px, ${-offsetY}px) scale(${scale})`;
}

/**
 * 物品槽效果对齐的可视化编辑（48×48 格，原图尺寸居中）
 *
 * 直接在格子里拖拽调偏移、滑杆或数字调缩放，实时预览客户端 GoodSlot 的 good_icon 效果；
 * 动画帧图标按 1:1 原图尺寸播放（与客户端 AnimationHelper 同口径），静态图显示原图尺寸。
 */
export function IconSlotAlignEditor({
  icon,
  value,
  onChange,
  animated = false,
  action = "",
  frameRate = 10,
  title = "物品槽对齐（48×48 · good_icon）",
}: {
  icon: string;
  value: IconSlotAlignValue;
  onChange: (next: IconSlotAlignValue) => void;
  /** 动态图标按帧预览（称号直接用它的 animation 图集，特效按 action 分组取帧） */
  animated?: boolean;
  action?: string;
  frameRate?: number;
  title?: string;
}) {
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, offsetX: value.offsetX, offsetY: value.offsetY };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    onChange({
      ...value,
      offsetX: round2(clamp(start.offsetX + (event.clientX - start.x), -OFFSET_LIMIT, OFFSET_LIMIT)),
      offsetY: round2(clamp(start.offsetY - (event.clientY - start.y), -OFFSET_LIMIT, OFFSET_LIMIT)),
    });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const picture = icon ? (
    animated || isAnimatedEquipmentIcon(icon) ? (
      <FrameAnimation
        atlas={icon}
        size={GOOD_SLOT_SIZE}
        rawSize
        zoomable={false}
        action={action}
        frameRate={frameRate > 0 ? frameRate : 10}
      />
    ) : (
      <img src={gameResUrl(icon)} alt="" draggable={false} className="max-w-none" />
    )
  ) : (
    <span className="text-[10px] text-ink-6">无图</span>
  );

  return (
    <div className="rounded-lg border border-line-strong/60 bg-surface-2/40 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-medium text-ink-2">{title}</p>
        <Button variant="outline" onClick={() => onChange({ ...DEFAULT_ICON_SLOT_ALIGN })}>
          重置
        </Button>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {/* 48×48 预览格：按客户端 GoodSlot 的同尺寸与中心锚点摆原图，直接拖拽调偏移 */}
        <div
          role="application"
          aria-label="拖拽调整物品槽图标偏移"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="relative shrink-0 cursor-move select-none touch-none overflow-hidden rounded border border-gold/60 bg-surface-1"
          style={{ width: GOOD_SLOT_SIZE, height: GOOD_SLOT_SIZE }}
          title="按住拖拽调整偏移（向右 / 向上为正）"
        >
          <div
            className="pointer-events-none absolute left-1/2 top-1/2"
            style={{ transform: iconAlignStyle(value) }}
          >
            {picture}
          </div>
        </div>
        <div className="grid min-w-[240px] flex-1 grid-cols-3 gap-2">
          <Field label="偏移 X" hint="右正">
            <Input
              type="number"
              step="0.5"
              value={String(value.offsetX)}
              onChange={(event) => onChange({ ...value, offsetX: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="偏移 Y" hint="上正">
            <Input
              type="number"
              step="0.5"
              value={String(value.offsetY)}
              onChange={(event) => onChange({ ...value, offsetY: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="缩放" hint="1 = 原图">
            <Input
              type="number"
              min={SCALE_MIN}
              max={SCALE_MAX}
              step="0.05"
              value={String(value.scale)}
              onChange={(event) => onChange({ ...value, scale: clamp(Number(event.target.value) || 1, SCALE_MIN, SCALE_MAX) })}
            />
          </Field>
          <div className="col-span-3 flex items-center gap-2">
            <span className="text-[11px] text-ink-4">缩放</span>
            <input
              type="range"
              min={SCALE_MIN}
              max={3}
              step={0.05}
              value={Math.min(value.scale, 3)}
              className="h-1 w-full accent-gold"
              onChange={(event) => onChange({ ...value, scale: round2(Number(event.target.value)) })}
            />
            <span className="w-8 text-right text-[11px] tabular-nums text-ink-3">{value.scale.toFixed(2)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
