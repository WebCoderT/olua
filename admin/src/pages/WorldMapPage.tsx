import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { mapsApi, worldMapApi, PERMISSION } from "../api";
import type { MapSummary, WorldMapEdge, WorldMapNode } from "../api";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/**
 * 世界地图编辑器（#1470）
 *
 * 画布逻辑坐标 **760×560（原点左上、y 轴向上）** 与客户端弹窗同一口径 —— 存储的 y
 * 在 SVG 里翻转绘制（y′ = 560 − y），提交时把指针坐标除回缩放比再翻回来。
 *
 * 交互四条路（写操作走 upsert / 单点接口，松手即存）：
 * - **摆 / 挪**：右侧清单点「摆上画布」落在画布中心；画布上拖节点挪位，松手 PUT；
 * - **连线**：先选线型（实线 / 虚线），点「连线模式」，依次点两个节点生成一条线；
 *   线是无向的，A→B 与 B→A 是同一条（服务端归一化 + 唯一索引）；
 * - **调弧度**（#1495）：点线选中 → 线上出现橙色控制柄 → 拖它把线拉成弧（二次贝塞尔，
 *   存的是控制点相对中点的垂直偏移 `curve`，节点挪位时线形自动跟随）；工具条「拉直」归零；
 * - **删**：点节点 / 点线选中，工具条给删除动作。删节点会级联删它的连线。
 *
 * 连线 = 传送关系的占位（#1470 拍板先留线，触发逻辑归地图模块后续接）。
 */

/** 画布逻辑尺寸（与服务端 WORLD_MAP_CANVAS_* 同值；唯一来源在服务端，这里只是画图用） */
const CANVAS_W = 760;
const CANVAS_H = 560;

/** 节点半径（画布单位） */
const NODE_R = 9;

/** 弧度上限（与服务端 WORLD_MAP_EDGE_CURVE_LIMIT 同值；两端各写一份是因为不共享代码） */
const CURVE_LIMIT = 400;

/** 拖拽预览（mapId → 拖拽中的逻辑坐标；松手提交后清掉，库里值顶上来） */
type DragPreview = Record<string, { x: number; y: number }>;

/**
 * 连线几何（#1495）——「中点 + 左手法线 × curve」
 *
 * **在画布逻辑坐标里算**（y 向上，与服务端 `curve` 的定义、客户端
 * `ui/utils/layout/worldMapCurve` 同口径），绘制时才把 y 翻成 SVG 的向下。
 * 两边各写一份是因为管理端与客户端不共享代码；公式改一处必须同步另一处。
 */
function edgeGeometry(a: { x: number; y: number }, b: { x: number; y: number }, curve: number) {
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const nx = len > 1e-6 ? -dy / len : 0;
  const ny = len > 1e-6 ? dx / len : 0;
  return { midX, midY, nx, ny, len, cx: midX + nx * curve, cy: midY + ny * curve };
}

/** 二次贝塞尔 path（画布逻辑坐标 → SVG 坐标，y 翻转） */
function edgePath(a: { x: number; y: number }, b: { x: number; y: number }, curve: number): string {
  const g = edgeGeometry(a, b, curve);
  return `M ${a.x} ${CANVAS_H - a.y} Q ${g.cx} ${CANVAS_H - g.cy} ${b.x} ${CANVAS_H - b.y}`;
}

/** 指针位置在法线上的投影 = 新的 curve（直觉：往左手法线方向拖多少，弧就鼓多少） */
function curveFromPoint(
  point: { x: number; y: number },
  geom: { midX: number; midY: number; nx: number; ny: number },
): number {
  const raw = (point.x - geom.midX) * geom.nx + (point.y - geom.midY) * geom.ny;
  return Math.max(-CURVE_LIMIT, Math.min(CURVE_LIMIT, raw));
}

export function WorldMapPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);

  const [nodes, setNodes] = useState<WorldMapNode[] | null>(null);
  const [edges, setEdges] = useState<WorldMapEdge[] | null>(null);
  const [catalog, setCatalog] = useState<MapSummary[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [keyword, setKeyword] = useState("");
  const [connectMode, setConnectMode] = useState(false);
  const [edgeStyle, setEdgeStyle] = useState<"solid" | "dashed">("solid");
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<number | null>(null);
  const [removingNodeId, setRemovingNodeId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview>({});
  /** 弧度拖拽预览（edgeId → 拖拽中的 curve；松手提交后清掉，库里值顶上来） */
  const [curvePreview, setCurvePreview] = useState<Record<number, number>>({});
  const svgRef = useRef<SVGSVGElement | null>(null);
  /** 拖拽中的一笔（只记起点，跟手坐标进 dragPreview；松手才提交） */
  const dragRef = useRef<{ mapId: string; origin: { x: number; y: number } } | null>(null);
  /** 正在拖的弧度控制柄（记这条线的中点与法线，指针投影成新 curve） */
  const curveDragRef = useRef<{ edgeId: number; midX: number; midY: number; nx: number; ny: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const world = await worldMapApi.get();
      setNodes(world.nodes);
      setEdges(world.edges);
    } catch {
      /* 错误已由请求层统一提示 */
    }
  }, []);

  useEffect(() => {
    void load();
    void (async () => {
      try {
        const page = await mapsApi.list();
        setCatalog(page.list);
      } catch {
        /* 错误已由请求层统一提示 */
      } finally {
        setCatalogLoading(false);
      }
    })();
  }, [load]);

  const mapLabel = useCallback(
    (mapId: string) => catalog.find((m) => m.id === mapId)?.label ?? mapId,
    [catalog],
  );

  /** 节点当前画在哪（拖拽预览优先，库里值兜底） */
  const nodeOf = useCallback(
    (mapId: string) => dragPreview[mapId] ?? nodes?.find((n) => n.mapId === mapId) ?? null,
    [nodes, dragPreview],
  );

  const placedIds = useMemo(() => new Set((nodes ?? []).map((n) => n.mapId)), [nodes]);
  const filteredCatalog = useMemo(() => {
    const kw = keyword.trim();
    if (!kw) return catalog;
    return catalog.filter((m) => m.id.includes(kw) || m.label.includes(kw));
  }, [catalog, keyword]);

  /** 提交一笔摆位（松手 / 落点时调用；成败都清预览，库值或错误提示顶上来） */
  const commitNode = useCallback(
    async (mapId: string, x: number, y: number, successTip?: string) => {
      setDragPreview((prev) => {
        const next = { ...prev };
        delete next[mapId];
        return next;
      });
      try {
        await worldMapApi.upsertNode(mapId, { x, y });
        await load();
        if (successTip) toastSuccess(successTip);
      } catch {
        await load();
      }
    },
    [load],
  );

  /** 摆上画布（画布中心落点；已在画布上的图不给这个按钮） */
  const placeAtCenter = useCallback(
    async (map: MapSummary) => {
      await commitNode(map.id, CANVAS_W / 2, CANVAS_H / 2, `已把「${map.label}」摆上画布，拖到合适的位置`);
    },
    [commitNode],
  );

  /** 指针事件 → 画布逻辑坐标（除回缩放比 + 翻转 y；已钳在画布内） */
  const toCanvasPoint = useCallback((event: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / CANVAS_W || 1;
    const x = Math.min(Math.max((event.clientX - rect.left) / scale, 0), CANVAS_W);
    const displayY = Math.min(Math.max((event.clientY - rect.top) / scale, 0), CANVAS_H);
    return { x, y: CANVAS_H - displayY };
  }, []);

  const startDrag = useCallback(
    (event: ReactPointerEvent, node: WorldMapNode) => {
      if (!canWrite || connectMode) return;
      event.stopPropagation();
      (event.target as Element).setPointerCapture?.(event.pointerId);
      dragRef.current = { mapId: node.mapId, origin: { x: node.x, y: node.y } };
      setDragPreview((prev) => ({ ...prev, [node.mapId]: { x: node.x, y: node.y } }));
      setSelectedNodeId(node.mapId);
      setSelectedEdgeId(null);
    },
    [canWrite, connectMode],
  );

  /** 按下弧度控制柄：记这条线的中点与法线，之后指针位置投影成新 curve（#1495） */
  const startCurveDrag = useCallback(
    (event: ReactPointerEvent, edge: WorldMapEdge, geom: { midX: number; midY: number; nx: number; ny: number }) => {
      if (!canWrite || connectMode) return;
      event.stopPropagation();
      (event.target as Element).setPointerCapture?.(event.pointerId);
      curveDragRef.current = { edgeId: edge.id, midX: geom.midX, midY: geom.midY, nx: geom.nx, ny: geom.ny };
      setSelectedEdgeId(edge.id);
      setSelectedNodeId(null);
    },
    [canWrite, connectMode],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      // 拖弧度控制柄：只更新这一条线的 curve 预览
      const curveDrag = curveDragRef.current;
      if (curveDrag) {
        const point = toCanvasPoint(event);
        if (!point) return;
        setCurvePreview((prev) => ({ ...prev, [curveDrag.edgeId]: curveFromPoint(point, curveDrag) }));
        return;
      }
      const drag = dragRef.current;
      if (!drag) return;
      const point = toCanvasPoint(event);
      if (!point) return;
      setDragPreview((prev) => ({ ...prev, [drag.mapId]: point }));
    },
    [toCanvasPoint],
  );

  /** 提交弧度（松手调用；成败都清预览，库值或错误提示顶上来） */
  const commitCurve = useCallback(
    async (edgeId: number, curve: number) => {
      setCurvePreview((prev) => {
        const next = { ...prev };
        delete next[edgeId];
        return next;
      });
      try {
        await worldMapApi.updateEdge(String(edgeId), { curve });
        await load();
      } catch {
        await load();
      }
    },
    [load],
  );

  const endDrag = useCallback(() => {
    const curveDrag = curveDragRef.current;
    if (curveDrag) {
      curveDragRef.current = null;
      const next = curvePreviewRef.current[curveDrag.edgeId];
      if (next !== undefined) void commitCurve(curveDrag.edgeId, next);
      return;
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const preview = dragRefPreviewOf(drag.mapId);
    if (!preview) return;
    const moved = Math.abs(preview.x - drag.origin.x) > 0.5 || Math.abs(preview.y - drag.origin.y) > 0.5;
    if (!moved) {
      // 只是点了一下（没拖动）：清预览即可，位置就是库里的
      setDragPreview((prev) => {
        const next = { ...prev };
        delete next[drag.mapId];
        return next;
      });
      return;
    }
    void commitNode(drag.mapId, preview.x, preview.y, `「${mapLabel(drag.mapId)}」已挪位`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragPreview, commitNode, commitCurve, mapLabel]);

  /** endDrag 里读当前预览（dragPreview 闭包快照；拖拽期间每帧都在变） */
  function dragRefPreviewOf(mapId: string) {
    return dragPreviewRef.current[mapId] ?? null;
  }
  const dragPreviewRef = useRef<DragPreview>({});
  dragPreviewRef.current = dragPreview;
  const curvePreviewRef = useRef<Record<number, number>>({});
  curvePreviewRef.current = curvePreview;

  /** 点节点：普通模式 = 选中（看删除动作）；连线模式 = 依次点两个节点生成一条线 */
  const onNodeClick = useCallback(
    async (mapId: string) => {
      if (!canWrite) return;
      if (connectMode) {
        if (!connectFrom) {
          setConnectFrom(mapId);
          return;
        }
        if (connectFrom === mapId) {
          setConnectFrom(null);
          return;
        }
        try {
          await worldMapApi.createEdge({ fromMapId: connectFrom, toMapId: mapId, style: edgeStyle });
          toastSuccess(`已连线：${mapLabel(connectFrom)} ↔ ${mapLabel(mapId)}（${edgeStyle === "solid" ? "实线" : "虚线"}）`);
          await load();
        } catch {
          /* 错误已由请求层统一提示 */
        }
        setConnectFrom(null);
        return;
      }
      setSelectedNodeId(mapId);
      setSelectedEdgeId(null);
    },
    [canWrite, connectMode, connectFrom, edgeStyle, load, mapLabel],
  );

  const toggleEdgeStyle = useCallback(
    async (edge: WorldMapEdge) => {
      if (!canWrite) return;
      const next = edge.style === "solid" ? "dashed" : "solid";
      try {
        await worldMapApi.updateEdge(String(edge.id), { style: next });
        toastSuccess(`线型已切为${next === "solid" ? "实线" : "虚线"}`);
        await load();
      } catch {
        /* 错误已由请求层统一提示 */
      }
    },
    [canWrite, load],
  );

  const removeEdge = useCallback(
    async (edge: WorldMapEdge) => {
      if (!canWrite) return;
      try {
        await worldMapApi.removeEdge(String(edge.id));
        toastSuccess("已删掉这条连线");
        setSelectedEdgeId(null);
        await load();
      } catch {
        /* 错误已由请求层统一提示 */
      }
    },
    [canWrite, load],
  );

  const removeNode = useCallback(async () => {
    const mapId = removingNodeId;
    if (!mapId || !canWrite) return;
    try {
      const result = await worldMapApi.removeNode(mapId);
      toastSuccess(
        result.removedEdges > 0
          ? `已拿掉「${mapLabel(mapId)}」，连带删了 ${result.removedEdges} 条连线`
          : `已拿掉「${mapLabel(mapId)}」`,
      );
      setRemovingNodeId(null);
      setSelectedNodeId(null);
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    }
  }, [canWrite, load, mapLabel, removingNodeId]);

  const loading = nodes === null;
  const selectedEdge = (edges ?? []).find((e) => e.id === selectedEdgeId) ?? null;
  const selectedNode = selectedNodeId ? (nodes ?? []).find((n) => n.mapId === selectedNodeId) ?? null : null;
  /** 这条线现在该按多大弧度画（拖拽预览优先，库里值兜底） */
  const curveOf = (edge: WorldMapEdge) => curvePreview[edge.id] ?? edge.curve ?? 0;

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4">
      <PageHeader
        title="世界地图"
        description="把库里的地图摆上世界地图画布、图与图之间连线（线 = 传送关系，传送逻辑后续接）；实线 / 虚线两种线型，选中线拖中点控制柄可调弧度，保存即下发客户端世界地图弹窗。"
      />

      <div className="flex flex-col gap-4 xl:flex-row">
        <Card
          title="画布（760×560）"
          className="xl:flex-1"
          description={canWrite ? undefined : "当前角色没有写权限，页面只读。"}
          actions={loading ? <Spinner /> : null}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button
              variant={connectMode ? "primary" : "ghost"}
              disabled={!canWrite || loading}
              onClick={() => {
                setConnectMode((prev) => !prev);
                setConnectFrom(null);
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
              }}
            >
              {connectMode ? "连线中（点两个节点）" : "连线模式"}
            </Button>
            <Select
              className="w-28"
              value={edgeStyle}
              disabled={!canWrite}
              onChange={(event) => setEdgeStyle(event.target.value === "dashed" ? "dashed" : "solid")}
            >
              <option value="solid">实线</option>
              <option value="dashed">虚线</option>
            </Select>
            {connectMode ? (
              <Badge tone="jade">{connectFrom ? `起点：${mapLabel(connectFrom)}，再点一个节点` : "先点起点节点"}</Badge>
            ) : null}
            {selectedEdge ? (
              <>
                <Badge tone="gold">
                  线 {selectedEdge.fromMapId} ↔ {selectedEdge.toMapId}（{selectedEdge.style === "solid" ? "实线" : "虚线"} ·{" "}
                  {curveOf(selectedEdge) === 0 ? "直线" : `弧度 ${Math.round(curveOf(selectedEdge))}`}）
                </Badge>
                <Button variant="ghost" disabled={!canWrite} onClick={() => void toggleEdgeStyle(selectedEdge)}>
                  切换线型
                </Button>
                <Button
                  variant="ghost"
                  disabled={!canWrite || curveOf(selectedEdge) === 0}
                  onClick={() => void commitCurve(selectedEdge.id, 0)}
                >
                  拉直
                </Button>
                <Button variant="ghost" disabled={!canWrite} onClick={() => void removeEdge(selectedEdge)}>
                  删线
                </Button>
              </>
            ) : null}
            {selectedNode ? (
              <>
                <Badge tone="gold">节点 {mapLabel(selectedNode.mapId)}</Badge>
                <Button variant="ghost" disabled={!canWrite} onClick={() => setRemovingNodeId(selectedNode.mapId)}>
                  拿下画布
                </Button>
              </>
            ) : null}
          </div>

          <div className="overflow-x-auto">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
              className="w-full min-w-[560px] touch-none select-none"
              style={{ background: "var(--color-surface-2)", border: "1px solid var(--color-line)" }}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onClick={() => {
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
              }}
            >
              {/* 网格（十分格，帮眼睛对齐） */}
              <g>
                {Array.from({ length: 9 }, (_, i) => (
                  <line
                    key={`v${i}`}
                    x1={(i + 1) * (CANVAS_W / 10)}
                    y1={0}
                    x2={(i + 1) * (CANVAS_W / 10)}
                    y2={CANVAS_H}
                    stroke="var(--color-line)"
                    strokeWidth={1}
                  />
                ))}
                {Array.from({ length: 9 }, (_, i) => (
                  <line
                    key={`h${i}`}
                    x1={0}
                    y1={(i + 1) * (CANVAS_H / 10)}
                    x2={CANVAS_W}
                    y2={(i + 1) * (CANVAS_H / 10)}
                    stroke="var(--color-line)"
                    strokeWidth={1}
                  />
                ))}
              </g>

              {/* 连线（画在节点下面；二次贝塞尔，curve = 0 时退化成直线；点热区用一条透明的宽线盖在上面） */}
              <g>
                {(edges ?? []).map((edge) => {
                  const a = nodeOf(edge.fromMapId);
                  const b = nodeOf(edge.toMapId);
                  if (!a || !b) return null;
                  const selected = edge.id === selectedEdgeId;
                  return (
                    <path
                      key={`e${edge.id}`}
                      d={edgePath(a, b, curveOf(edge))}
                      fill="none"
                      stroke={selected ? "var(--color-ember-hi)" : "var(--color-gold-dim)"}
                      strokeWidth={selected ? 2.5 : 1.6}
                      strokeDasharray={edge.style === "dashed" ? "7 5" : undefined}
                    />
                  );
                })}
              </g>
              <g>
                {(edges ?? []).map((edge) => {
                  const a = nodeOf(edge.fromMapId);
                  const b = nodeOf(edge.toMapId);
                  if (!a || !b) return null;
                  return (
                    <path
                      key={`eh${edge.id}`}
                      d={edgePath(a, b, curveOf(edge))}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      style={{ cursor: canWrite && !connectMode ? "pointer" : "default" }}
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedEdgeId(edge.id);
                        setSelectedNodeId(null);
                      }}
                    />
                  );
                })}
              </g>

              {/* 节点（拖拽预览优先，库里值兜底） */}
              <g>
                {(nodes ?? []).map((node) => {
                  const pos = nodeOf(node.mapId) ?? node;
                  const selected = node.mapId === selectedNodeId;
                  const isFrom = node.mapId === connectFrom;
                  return (
                    <g
                      key={node.mapId}
                      style={{ cursor: canWrite && !connectMode ? "grab" : "pointer" }}
                      onPointerDown={(event) => startDrag(event, node)}
                      onClick={(event) => {
                        event.stopPropagation();
                        void onNodeClick(node.mapId);
                      }}
                    >
                      <circle
                        cx={pos.x}
                        cy={CANVAS_H - pos.y}
                        r={NODE_R + (isFrom ? 4 : 0)}
                        fill="var(--color-gold)"
                        stroke={isFrom ? "var(--color-jade-hi)" : selected ? "var(--color-gold-hi)" : "var(--color-gold-dim)"}
                        strokeWidth={isFrom || selected ? 2 : 1.2}
                      />
                      <text
                        x={pos.x}
                        y={CANVAS_H - pos.y - NODE_R - 5}
                        textAnchor="middle"
                        fontSize={11}
                        fill={selected || isFrom ? "var(--color-gold-hi)" : "var(--color-ink-2)"}
                        style={{ pointerEvents: "none" }}
                      >
                        {mapLabel(node.mapId)}
                      </text>
                    </g>
                  );
                })}
              </g>

              {/*
                弧度控制柄（#1495）：选中一条线后出现在线上（curve = 0 时就是中点）。
                横向拖拽 = 在法线方向投影出新 curve；控制柄永远压在节点层之上，避免被圆点盖住点不中。
              */}
              {(() => {
                // 只读角色不显示控制柄：拖不动却看得见，只会让人以为页面卡了
                if (!canWrite || !selectedEdge) return null;
                const a = nodeOf(selectedEdge.fromMapId);
                const b = nodeOf(selectedEdge.toMapId);
                if (!a || !b) return null;
                const geom = edgeGeometry(a, b, curveOf(selectedEdge));
                const handleY = CANVAS_H - geom.cy;
                return (
                  <g
                    style={{ cursor: canWrite && !connectMode ? "grab" : "pointer" }}
                    onPointerDown={(event) => startCurveDrag(event, selectedEdge, geom)}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <circle cx={geom.cx} cy={handleY} r={13} fill="transparent" />
                    <circle
                      cx={geom.cx}
                      cy={handleY}
                      r={5}
                      fill="var(--color-ember-hi)"
                      stroke="var(--color-surface-1)"
                      strokeWidth={1.5}
                    />
                  </g>
                );
              })()}

              {/* 空画布提示 */}
              {(nodes ?? []).length === 0 ? (
                <text x={CANVAS_W / 2} y={CANVAS_H / 2} textAnchor="middle" fontSize={14} fill="var(--color-ink-5)">
                  画布还是空的 —— 从右侧清单挑一张图摆上来
                </text>
              ) : null}
            </svg>
          </div>
          <p className="mt-2 text-xs text-ink-5">
            坐标口径：原点左上、y 轴向上（760×560）。实线 / 虚线只是线型；选中一条线后拖它身上的橙色控制柄可以调弧度（拖回中点附近 = 直线）。
            连线表示两图之间有传送关系，踩点传送归地图模块（后续接）。
          </p>
        </Card>

        <Card title="地图清单（库里全部地图）" className="xl:w-80" actions={catalogLoading ? <Spinner /> : null}>
          <Input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="按 id 或名字过滤" />
          <div className="mt-3 max-h-[560px] overflow-y-auto">
            {filteredCatalog.length === 0 ? (
              <EmptyState title="没有匹配的地图" description="换个关键字，或先去「地图管理」建图。" />
            ) : (
              <ul className="flex flex-col gap-1">
                {filteredCatalog.map((map) => (
                  <li
                    key={map.id}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-surface-4/40"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm text-ink-1">{map.label}</div>
                      <div className="text-xs text-ink-5">
                        {map.id} · {map.typeLabel}
                        {map.level > 0 ? ` · Lv.${map.level}` : ""}
                      </div>
                    </div>
                    {placedIds.has(map.id) ? (
                      <Badge tone="jade">已摆</Badge>
                    ) : (
                      <Button
                        variant="ghost"
                        className="shrink-0 px-2 py-1 text-xs"
                        disabled={!canWrite || loading}
                        onClick={() => void placeAtCenter(map)}
                      >
                        摆上画布
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={removingNodeId !== null}
        title={`把「${removingNodeId ? mapLabel(removingNodeId) : ""}」从画布上拿掉？`}
        description="它的全部连线会一起删掉；地图本身不受影响，随时可以再摆回来。"
        confirmText="拿下"
        onConfirm={() => void removeNode()}
        onCancel={() => setRemovingNodeId(null)}
      />
    </div>
  );
}
