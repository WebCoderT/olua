import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { PageHeader } from "../components/PageHeader";
import { Button, Card, Field, Input, Notice, Spinner } from "../components/ui";
import { ApiError, monstersApi } from "../api";
import type { AdminMonster } from "../api";
import { monsterOut } from "../api/gameData";
import { loadMonsterStand, probeMonsterStand } from "./monsterAlign/assets";
import {
  DIRECTIONS,
  DIRECTION_LABELS,
  adjustedDirections,
  clampPosition,
  geometryFromPresentation,
  isDirty,
  layoutCells,
  normalizePositions,
  round2,
  snap,
  toPresentationPatch,
} from "./monsterAlign/model";
import type { MonsterGeometry, Vec2 } from "./monsterAlign/model";
import { drawAll, frameOfDirection, hitFrame } from "./monsterAlign/render";

/**
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     没有表现行 / 没有素材：Notice 完整
 *   filled    8 向画布 + 参数面板 + 保存条齐全
 *   dirty     拖拽后有未保存改动：保存条亮起
 *
 * 怪物对齐工作台（#2343）
 *
 * 把「8 向动画偏移 / 缩放 / 可选中尺寸」从表单数字改成**画布拖拽**：每只怪 stand 的
 * 8 个方向各一格，拖动画帧改该方向 offset，根节点虚线框就是游戏里的可选中节点。
 * 摆位口径逐句照客户端 `MonsterBodyView.applyDirection`，页面与单测都读 `monsterAlign/model.ts`，
 * 免得「页面看着对、游戏里不对」。保存走 PATCH /admin/monsters/{id} 的 presentation 段，
 * 重进地图生效。
 */

const RES_ROOT = "/game-resources";
const VIEW_SPAN = 200; // 一格的视野跨度（游戏单位），决定 k = cellSize / VIEW_SPAN

interface DragState {
  index: number;
  startX: number;
  startY: number;
  pos: Vec2;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

export function MonsterAlignPage() {
  const [monsters, setMonsters] = useState<AdminMonster[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selectedId, setSelectedId] = useState("");

  const [draft, setDraft] = useState<MonsterGeometry | null>(null);
  const [base, setBase] = useState<MonsterGeometry | null>(null);
  const [direction, setDirection] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [atlas, setAtlas] = useState<Awaited<ReturnType<typeof loadMonsterStand>> | null>(null);
  const [atlasLoading, setAtlasLoading] = useState(false);
  const [atlasError, setAtlasError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  const [wrapWidth, setWrapWidth] = useState(760);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<DragState | null>(null);

  // ---- 怪物清单 ----
  useEffect(() => {
    let alive = true;
    const fetchAll = async () => {
      const first = await monstersApi.list({ size: 100, page: 1 }, { silent: true });
      const all = [...first.list];
      const pages = Math.ceil(first.total / 100);
      for (let page = 2; page <= pages; page++) {
        const result = await monstersApi.list({ size: 100, page }, { silent: true });
        all.push(...result.list);
      }
      return all;
    };
    fetchAll()
      .then((all) => {
        if (!alive) return;
        const list = all.filter((row) => row.presentation?.out);
        setMonsters(list);
        if (list.length) setSelectedId((prev) => prev || list[0].id);
      })
      .catch((reason: unknown) => alive && setListError(`读取怪物列表失败：${errorText(reason)}`))
      .then(() => alive && setListLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const selected = useMemo(() => monsters.find((row) => row.id === selectedId) ?? null, [monsters, selectedId]);

  // ---- 选中怪 → 基线几何 + 图集 ----
  useEffect(() => {
    if (!selected) {
      setDraft(null);
      setBase(null);
      return;
    }
    const fallback = selected.presentation?.contentSize ?? { width: 0, height: 0 };
    const geometry = geometryFromPresentation(selected.presentation, fallback);
    setDraft(geometry);
    setBase(geometry);
    setDirection(0);
    setNotice("");

    const out = monsterOut(selected.id);
    if (!out) {
      setAtlas(null);
      setAtlasError("这只怪没有表现行（presentation），先在怪物管理里保存一次生成外观目录。");
      return;
    }
    let alive = true;
    setAtlasLoading(true);
    setAtlasError("");
    probeMonsterStand(RES_ROOT, out).then((exists) => {
      if (!alive) return;
      if (!exists) {
        setAtlas(null);
        setAtlasError(`缺素材：${out}/stand/stand.plist（检查资源根是否指到游戏站的 resources）`);
        setAtlasLoading(false);
        return;
      }
      loadMonsterStand(RES_ROOT, out)
        .then((loaded) => {
          if (!alive) return;
          setAtlas(loaded);
          // 缺段兜底：图集里没有 d0_* 也别让页面崩，渲染会画「无图」
          if (!frameOfDirection(loaded, 0) && !frameOfDirection(loaded, 4)) {
            setAtlasError("图集缺 d<N>_* 站立帧，8 向格子可能显示「无图」。");
          }
        })
        .catch((reason: unknown) => alive && setAtlasError(`素材加载失败：${errorText(reason)}`))
        .then(() => alive && setAtlasLoading(false));
    });
    return () => {
      alive = false;
    };
  }, [selected]);

  // ---- 画布尺寸 ----
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWrapWidth(Math.max(360, el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => layoutCells(wrapWidth), [wrapWidth]);
  const k = layout.cellSize / VIEW_SPAN;

  // ---- 绘制 ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !draft) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(wrapWidth * dpr));
    canvas.height = Math.max(1, Math.floor(layout.height * dpr));
    canvas.style.width = `${wrapWidth}px`;
    canvas.style.height = `${layout.height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawAll(ctx, layout.cells, { atlas, geometry: draft, direction, hovered }, k, DIRECTION_LABELS_ORDER);
  }, [wrapWidth, layout, k, atlas, draft, direction, hovered]);

  // ---- 拖拽 ----
  const localPoint = (event: { clientX: number; clientY: number }): Vec2 => {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const setPosition = useCallback((index: number, x: number, y: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const positions = normalizePositions(prev.positions);
      positions[index] = [x, y];
      return { ...prev, positions };
    });
  }, []);

  /** 方向键微调当前方向的偏移，固定 0.1 游戏单位（y 向上为正，与客户端一致） */
  const nudge = useCallback(
    (dx: number, dy: number) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const positions = normalizePositions(prev.positions);
        const cur = positions[direction] ?? [0, 0];
        positions[direction] = [round2(cur[0] + dx), round2(cur[1] + dy)];
        return { ...prev, positions };
      });
    },
    [direction],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!draft) return;
      const step = 0.1;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => nudge(-step, 0),
        ArrowRight: () => nudge(step, 0),
        ArrowUp: () => nudge(0, step),
        ArrowDown: () => nudge(0, -step),
      };
      const action = keys[event.key];
      if (action) {
        action();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [nudge, draft]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const point = localPoint(event);
    const index = layout.cells.findIndex(
      (cell) => point[0] >= cell.x && point[0] <= cell.x + cell.w && point[1] >= cell.y && point[1] <= cell.y + cell.h,
    );
    if (index < 0) return;
    setDirection(index);
    const cell = layout.cells[index];
    // 内容还看得见时必须点中帧才拖；整帧飞出格子时允许点格子拖回来
    if (hitFrame(point, cell, index, { atlas, geometry: draft, direction, hovered }, k)) {
      const pos = draft.positions[index] ?? [0, 0];
      drag.current = { index, startX: point[0], startY: point[1], pos: [pos[0], pos[1]] };
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = localPoint(event);
    const active = drag.current;
    if (!active) {
      const index = layout.cells.findIndex(
        (cell) => point[0] >= cell.x && point[0] <= cell.x + cell.w && point[1] >= cell.y && point[1] <= cell.y + cell.h,
      );
      setHovered(index >= 0 ? index : null);
      return;
    }
    const dx = (point[0] - active.startX) / k;
    const dy = (point[1] - active.startY) / k;
    setPosition(
      active.index,
      clampPosition(snap(active.pos[0] + dx), VIEW_SPAN),
      clampPosition(snap(active.pos[1] - dy), VIEW_SPAN),
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    event.preventDefault();
    const next = Math.min(10, Math.max(0.1, round2(draft.scaleX - Math.sign(event.deltaY) * 0.05)));
    setDraft({ ...draft, scaleX: next, scaleY: next });
  };

  // ---- 参数编辑 ----
  const patchPosition = (field: 0 | 1, value: string) => {
    if (!draft) return;
    const num = Number(value);
    if (!Number.isFinite(num)) return;
    const current = draft.positions[direction] ?? [0, 0];
    setPosition(direction, field === 0 ? num : current[0], field === 1 ? num : current[1]);
  };

  const dirty = !!(draft && base && isDirty(draft, base));
  const adjusted = draft && base ? adjustedDirections(draft, base) : 0;

  // ---- 保存 / 还原 ----
  const save = async () => {
    if (!selected || !draft || pending) return;
    setPending(true);
    setNotice("");
    try {
      const updated = await monstersApi.update(selected.id, { presentation: toPresentationPatch(draft) });
      const nextBase = geometryFromPresentation(updated.presentation, updated.presentation?.contentSize ?? draft.selectSize);
      setBase(nextBase);
      setDraft(nextBase);
      setNotice(`已保存「${selected.label}」—— 重进地图生效。`);
    } catch (reason) {
      setNotice(`保存失败：${errorText(reason)}`);
    } finally {
      setPending(false);
    }
  };

  const reset = () => {
    if (!base) return;
    setDraft(base);
    setNotice("已还原到服务端已保存的值。");
  };

  const zeroAll = () => {
    if (!draft) return;
    setDraft({ ...draft, positions: normalizePositions([]) });
    setNotice("已把 8 向偏移清零（尚未保存）。");
  };

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="怪物对齐"
        description="8 向拖拽调整怪物动画偏移 / 缩放 / 可选中尺寸；摆位口径与游戏一致，保存后重进地图生效。"
        actions={
          <Button variant="outline" onClick={() => setSelectedId("")} disabled={pending}>
            重新选择
          </Button>
        }
      />

      <Notice tone="warn" title="生效方式">
        这里改的是表现参数（偏移 / 缩放 / 尺寸），保存后需重进地图 / 重刷怪物才能看到；几何（可见身体尺寸）由素材量出，仍只读。
      </Notice>

      {listLoading ? (
        <Card dense title="怪物对齐">
          <div className="flex items-center gap-2 py-10 text-sm text-ink-4">
            <Spinner /> 正在读取怪物清单…
          </div>
        </Card>
      ) : listError ? (
        <Card dense title="怪物对齐">
          <Notice tone="ember" title="读取失败">
            {listError}
          </Notice>
        </Card>
      ) : !monsters.length ? (
        <Card dense title="怪物对齐">
          <Notice tone="muted" title="没有可调的怪">
            还没有带表现行的怪物。先在「怪物管理」里保存一只怪生成外观目录，再回来对齐。
          </Notice>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
          {/* 左：选择 + 参数 */}
          <div className="flex flex-col gap-3">
            <Card dense title="选择怪物" description="按名称 / key 挑一只已配外观的怪">
              <Field label="怪物">
                <select
                  className="w-full rounded border border-line-strong bg-surface-0 px-2.5 py-1.5 text-sm text-ink-1"
                  value={selectedId}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  {monsters.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.label} · {row.id}
                    </option>
                  ))}
                </select>
              </Field>
              {selected && (
                <p className="mt-2 text-xs text-ink-5">
                  可见身体 {selected.presentation?.contentSize?.width ?? 0} × {selected.presentation?.contentSize?.height ?? 0} px · 外观目录 {monsterOut(selected.id)}
                </p>
              )}
            </Card>

            <Card dense title="当前方向" description={draft ? `${DIRECTION_LABELS[DIRECTIONS[direction]]}（d${direction}）` : "—"}>
              {draft ? (
                <div className="flex flex-col gap-2">
                  <Field label="偏移 X" hint="向右为正（游戏单位）">
                    <Input type="number" step={0.1} value={draft.positions[direction]?.[0] ?? 0} onChange={(e) => patchPosition(0, e.target.value)} />
                  </Field>
                  <Field label="偏移 Y" hint="向上为正（游戏单位）">
                    <Input type="number" step={0.1} value={draft.positions[direction]?.[1] ?? 0} onChange={(e) => patchPosition(1, e.target.value)} />
                  </Field>
                  <p className="text-xs text-ink-5">也可在右侧画布拖动画帧；方向键微调当前方向偏移（每次 0.1），滚轮等比调横纵缩放。</p>
                </div>
              ) : (
                <p className="text-xs text-ink-5">先选一只怪。</p>
              )}
            </Card>

            {draft && (
              <Card dense title="整体参数" description="与人物外观同口径">
                <div className="flex flex-col gap-2">
                  <Field label="缩放 X">
                    <Input type="number" min={0.1} max={10} step={0.05} value={draft.scaleX} onChange={(e) => setDraft({ ...draft, scaleX: Number(e.target.value) || draft.scaleX })} />
                  </Field>
                  <Field label="缩放 Y">
                    <Input type="number" min={0.1} max={10} step={0.05} value={draft.scaleY} onChange={(e) => setDraft({ ...draft, scaleY: Number(e.target.value) || draft.scaleY })} />
                  </Field>
                  <Field label={`可选中宽（${DIRECTION_LABELS[DIRECTIONS[direction]]}方向）`} hint="当前方向 prefab 根节点宽度">
                    <Input type="number" min={0} step={1} value={draft.selectSizes[direction]?.width ?? draft.selectSize.width} onChange={(e) => {
                      const width = Number(e.target.value) || 0;
                      setDraft({ ...draft, selectSizes: draft.selectSizes.map((s, i) => (i === direction ? { ...s, width } : s)) });
                    }} />
                  </Field>
                  <Field label={`可选中高（${DIRECTION_LABELS[DIRECTIONS[direction]]}方向）`} hint="当前方向 prefab 根节点高度">
                    <Input type="number" min={0} step={1} value={draft.selectSizes[direction]?.height ?? draft.selectSize.height} onChange={(e) => {
                      const height = Number(e.target.value) || 0;
                      setDraft({ ...draft, selectSizes: draft.selectSizes.map((s, i) => (i === direction ? { ...s, height } : s)) });
                    }} />
                  </Field>
                </div>
              </Card>
            )}
          </div>

          {/* 右：画布 */}
          <Card
            dense
            title="8 向画布"
            description={draft ? `已调 ${adjusted}/8 个方向 · 金框 = 可选中节点（底边贴脚底线），横线 = 脚底锚点（客户端锚点在正下方）` : "—"}
            actions={
              draft ? (
                <div className="flex flex-wrap gap-1.5">
                  <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={zeroAll} disabled={pending}>
                    偏移清零
                  </Button>
                  <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={reset} disabled={pending || !dirty}>
                    还原
                  </Button>
                  <Button variant="primary" className="px-2.5 py-1 text-xs" onClick={save} disabled={pending || !dirty}>
                    {pending ? "保存中…" : "保存"}
                  </Button>
                </div>
              ) : null
            }
          >
            {atlasError ? (
              <Notice tone="muted" title="素材不可用">
                {atlasError}
              </Notice>
            ) : atlasLoading ? (
              <div className="flex items-center gap-2 py-16 text-sm text-ink-4">
                <Spinner /> 正在读取怪物图集…
              </div>
            ) : draft ? (
              <div ref={wrapRef} className="w-full">
                <canvas
                  ref={canvasRef}
                  className="block touch-none"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onPointerLeave={() => setHovered(null)}
                  onWheel={onWheel}
                />
              </div>
            ) : (
              <p className="py-16 text-center text-sm text-ink-5">先选一只怪。</p>
            )}
            {notice && (
              <p className={`mt-2 text-xs ${notice.startsWith("保存失败") ? "text-ember-hi" : "text-jade"}`}>{notice}</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/** 方向文案（与 model.DIRECTIONS 同序，给画布格子左上角的标签） */
const DIRECTION_LABELS_ORDER = DIRECTIONS.map((key) => DIRECTION_LABELS[key]);
