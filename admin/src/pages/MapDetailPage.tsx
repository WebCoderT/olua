import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field as FormField, Input, Select, Spinner } from "../components/ui";
import { MapCanvas, worldBoxOf, type CanvasMode, type DrawBox, type DrawPoint, type MapLayerVisibility } from "../components/map/MapCanvas";
import {
  applyCells,
  applyRect,
  borderCells,
  cellsToPolygons,
  cellsToRects,
  polygonsToCells,
  type CellRect,
  type CellSet,
  type CollisionGridSpec,
} from "../components/map/collisionGrid";
import { MapMonitorDialog } from "../components/map/MapMonitor";
import { MapRulesDialog, ReloadWorldDialog } from "../components/map/MapOps";
import { MapInstancesDialog } from "../components/map/MapInstances";
import { NpcPointFormDialog } from "../components/map/NpcPointForm";
import { outOfBoundsCount, pointsOutOfBounds } from "../components/map/bounds";
import { SpawnAreaFormDialog } from "../components/map/SpawnAreaForm";
import { TeleportPlacementFormDialog } from "../components/map/TeleportForm";
import {
  CollisionsDialog,
  LayersDialog,
  NpcPointsDialog,
  SourcesDialog,
  SpawnAreasDialog,
  TeleportsDialog,
  WorldMonstersDialog,
} from "../components/map/MapDialogs";
import { mapsApi, refreshMapCatalog } from "../api";
import type { MapDetail, MapNpc, MapResourceItem, MapSpawnArea, MapSummary, MapTeleport, MapTypeGroup, SaveMapConfig } from "../api";
import { toastError, toastSuccess } from "../store/toast";

/** 类型码（服务端生成的字面量联合："0" 安全 / "1" 野外 / "2" Boss；#1177 收敛 + #1435 补 Boss） */
type MapTypeCode = SaveMapConfig["type"];

/**
 * 画布暂存的一笔改动（#1221）
 *
 * 拖拽挪位 / 改尺寸 / 碰撞顶点增删挪 / 设清复活点**不再松手即请求**：先记成一笔暂存
 * （画布本地即时反映），点「保存改动」才逐项提交。同一个对象连续改多笔只保留最后一笔
 * （key 覆盖），所以暂存数 ≤ 改过的对象数；复活点是单值，set / clear 后写的覆盖前写的。
 */
type PendingOp =
  | { kind: "npc"; id: number; npcId: string; cx: number; cy: number }
  | {
      kind: "area";
      id: number;
      name: string;
      monsterKey: string;
      /** 最少 / 最多只数（#1559；整份覆盖，挪框时原样带上） */
      min: number;
      count: number;
      /** 刷新间隔（秒；#1559） */
      refreshSec: number;
      cx: number;
      cy: number;
      w: number;
      h: number;
    }
  | { kind: "collision-grid"; cells: CellSet }
  | {
      kind: "teleport";
      id: number;
      x: number;
      y: number;
      /** 进门站位（#1587）：不传 = 不动它（拖门时只报 x / y） */
      landX?: number;
      landY?: number;
    }
  | { kind: "revive-set"; cx: number; cy: number }
  | { kind: "revive-clear" };

/** 复活点在暂存里的固定 key（一张图只有一个复活点，set / clear 后写的覆盖前写的） */
const REVIVE_OP_KEY = "revive";
/** 整张图的碰撞格子作为一笔暂存（连刷多少下都只留最后一版） */
const COLLISION_GRID_KEY = "collision-grid";
/** 批量写碰撞的接口硬限（`POST .../collisions/batch` 一次最多 500 块），超了必 400 */
const COLLISION_MAX_BLOCKS = 500;

/** 暂存改动的一行短标签（保存失败的提示里点名哪一项没存上） */
function opLabel(op: PendingOp): string {
  switch (op.kind) {
    case "npc":
      return `NPC 点位 #${op.id}`;
    case "area":
      return `刷怪区 #${op.id}「${op.name}」`;
    case "collision-grid":
      return "碰撞格子";
    case "teleport":
      return `传送点 #${op.id}`;
    case "revive-set":
    case "revive-clear":
      return "复活点";
  }
}

/** 编辑表单的形状（= 服务端 `SaveMapConfigDto` 的字段；门槛只剩等级，#1177） */
interface MapForm {
  label: string;
  type: MapTypeCode;
  level: string;
  /** 是否出现在传送 NPC 的地图传送弹窗里 */
  allowTeleport: boolean;
}

/** 打开中的观测弹窗（页面主视图只留配置 + 地图，其余按需打开） */
type DialogKey =
  | "layers"
  | "points"
  | "spawn"
  | "teleports"
  | "collisions"
  | "monsters"
  | "sources"
  | "monitor"
  | "reload"
  | "rules"
  | "instances"
  | null;

/** 叠加层的默认开关：碰撞盒数量大（每图上百个），默认关；其余默认开 */
const DEFAULT_LAYERS: MapLayerVisibility = { spawn: true, npc: true, revive: true, teleport: true, collision: false };

/**
 * 地图详情（二级编辑页，#1441）：玩法配置 + 画布工作台，从列表页整页迁来
 *
 * ## 这一页能改什么、不能改什么
 *
 * 按三端边界（用户 2026-11-01 口径）：
 * - **客户端**只保存资源的真实对象 —— TMX 瓦片、底图、预览图；
 * - **服务端**存「对这份资源的整理结果」；
 * - **管理端**可视化地改服务端的整理结果。
 *
 * | 块 | 能不能改 | 改了怎么生效 |
 * |---|---|---|
 * | 名称 / 类型 / 进入等级 | **能改**（`PATCH /admin/maps/:id`；门槛只剩等级，#1177） | 点「保存」立即生效（服务端进图校验读同一张表；客户端下次进游戏拉快照） |
 * | 刷怪区 / NPC 点位 / 复活点 / 碰撞盒 | **能改**（图上拖框 / 点放 / 拖拽微调） | 画布微调先**本地暂存**（#1221），点「保存改动」批量入库；客户端下次进游戏拉快照 |
 * | 图层 / 场上怪物 | 只读 | 改 TMX → 跑导入工具 → 重打包客户端 |
 *
 * ## 两套坐标在图上同时画（页面里最容易看错的地方）
 *
 * 刷怪区 / NPC 点位 / 复活点 / 碰撞盒是**世界坐标**（原点 = 地图左上角、y 轴向上，故 cy 为负）。
 * 画布是 Tiled 口径（左上角、y 向下），所以「读库 → 画」只做一次 `y = -cy`、提交时反过来。
 * 换算只在 `MapCanvas` 的 `tiledBoxOf` / `worldBoxOf` 两处，别在页面里再手算一遍。
 */
export function MapDetailPage() {
  const { id = "" } = useParams();
  const [types, setTypes] = useState<MapTypeGroup[]>([]);
  const [detail, setDetail] = useState<MapDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [form, setForm] = useState<MapForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [layers, setLayers] = useState<MapLayerVisibility>(DEFAULT_LAYERS);
  const [dialog, setDialog] = useState<DialogKey>(null);
  const [focusArea, setFocusArea] = useState<number | undefined>(undefined);
  const [focusNpc, setFocusNpc] = useState<number | undefined>(undefined);
  const [focusCollision, setFocusCollision] = useState<number | undefined>(undefined);
  /** 放大地图（内嵌画布已占满卡片宽度，弹窗再按视口高度给一版更大的，看密集标签用） */
  const [zoomed, setZoomed] = useState(false);
  /** 画布模式：看 / 画刷怪区 / 放 NPC / 设复活点（#672 从「绘制开关」扩成四态） */
  const [mode, setMode] = useState<CanvasMode>("view");
  /** 刚画出来的框（Tiled 口径）—— 有它就打开新建刷怪区表单 */
  const [draft, setDraft] = useState<DrawBox | null>(null);
  /** 正在编辑的刷怪区（有它就打开编辑表单）；与 draft 互斥 */
  const [editArea, setEditArea] = useState<MapSpawnArea | null>(null);
  /** 刚点出来的 NPC 落点（Tiled 口径）—— 有它就打开「放哪个 NPC」表单 */
  const [npcDraft, setNpcDraft] = useState<DrawPoint | null>(null);
  /** 正在编辑的 NPC 点位；与 npcDraft 互斥 */
  const [editNpc, setEditNpc] = useState<MapNpc | null>(null);
  /**
   * 碰撞格子（#1570）：进页面时把 `detail.collisions` 的多边形栅格化得到，之后由画布刷格
   * 直接改它；`null` = 详情还没到（画布此时不画碰撞层）。
   */
  const [collisionCells, setCollisionCells] = useState<CellSet | null>(null);
  /** 刚点出来的传送点**入口**（Tiled 口径）—— 有它就打开「用哪套传送点、通向哪里」表单 */
  const [teleportDraft, setTeleportDraft] = useState<DrawPoint | null>(null);
  /** 正在编辑的传送点；与 teleportDraft 互斥 */
  const [editTeleport, setEditTeleport] = useState<MapTeleport | null>(null);
  /** 传送点表单里选中的模板 id（画布上高亮用） */
  const [selectedTeleportId, setSelectedTeleportId] = useState<number | undefined>(undefined);
  /** 画布暂存改动（key → op，#1221）：保存前不发请求，画布本地即时反映 */
  const [pending, setPending] = useState<Map<string, PendingOp>>(new Map());
  /** 「保存改动」批量提交中 */
  const [savingEdits, setSavingEdits] = useState(false);
  /** map 目录可选资源清单（#1446：换 TMX / 预览图下拉的数据源，进页拉一次） */
  const [tmxOptions, setTmxOptions] = useState<MapResourceItem[]>([]);
  /** 换资源草稿（两下拉都可选；空 = 不换那一项） */
  const [resDraft, setResDraft] = useState<{ tmxId: string; previewFrom: string }>({ tmxId: "", previewFrom: "" });
  /** 换资源提交中 */
  const [savingResources, setSavingResources] = useState(false);

  /** map 目录资源清单（#1446）：每次现扫，部署侧新放的 TMX 也能被选到 */
  useEffect(() => {
    mapsApi
      .resources()
      .then((data) => setTmxOptions(data.list))
      .catch(() => setTmxOptions([]));
  }, []);

  /** 类型下拉的选项（列表接口顺手带回；只取 types，不留在页面上） */
  useEffect(() => {
    mapsApi
      .list()
      .then((data) => setTypes(data.types ?? []))
      .catch(() => {
        /* 错误已由请求层统一提示；下拉空了只影响「改类型」 */
      });
  }, []);

  const loadDetail = useCallback(() => {
    if (!id) return Promise.resolve();
    setLoading(true);
    setLoadError(false);
    setPending(new Map());
    return mapsApi
      .detail(id)
      .then((data) => {
        setDetail(data);
        setForm(formOf(data));
        // 碰撞：库里的多边形 → 格子（#1570 起画布只认格子；只读不写，保存才回写库）
        setCollisionCells(polygonsToCells(data.collisions.map((c) => c.points), gridSpecOf(data)));
      })
      .catch(() => {
        setLoadError(true);
      })
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  /** 保存玩法配置（整份覆盖；提交这四个字段） */
  const save = async () => {
    if (!form || !detail || saving) return;
    setSaving(true);
    try {
      const saved = await mapsApi.save(detail.id, {
        label: form.label.trim(),
        type: form.type,
        level: toInt(form.level),
        allowTeleport: form.allowTeleport,
      });
      setDetail((prev) => (prev ? { ...prev, ...saved } : prev));
      setForm(formOf(saved));
      // 类型改成安全地图之后不能再画刷怪区（#1157）：保存成功就把绘制模式退掉，
      // 免得画布还停在「拖框 = 建区」的状态、拖一下换一个服务端 400
      if (saved.type === "0" && mode === "spawn") setMode("view");
      // 角色详情 / 实体选择器读的是本地名录缓存，保存成功要让它重新拉一次
      void refreshMapCatalog();
      toastSuccess(`「${saved.label}」的玩法配置已保存（服务端立即生效，客户端下次进游戏拉取）`);
    } catch {
      /* 错误已由请求层统一提示（400 的字段级消息也在里面） */
    } finally {
      setSaving(false);
    }
  };

  /**
   * 换资源（#1446）：换 TMX（几何重算，越界对象保留标红）与换预览图（复制覆盖）
   * 两项各选各的，空 = 不换；成功后重拉详情（几何 / 图层 / 计数以服务端为准）。
   */
  const saveResources = async () => {
    if (!detail || savingResources) return;
    const body: { tmxId?: string; previewFrom?: string } = {};
    if (resDraft.tmxId) body.tmxId = resDraft.tmxId;
    if (resDraft.previewFrom) body.previewFrom = resDraft.previewFrom;
    if (Object.keys(body).length === 0) return;
    setSavingResources(true);
    try {
      const result = await mapsApi.changeResources(detail.id, body);
      setResDraft({ tmxId: "", previewFrom: "" });
      await refreshDetail();
      void refreshMapCatalog();
      toastSuccess(
        `资源已更换（${result.applied.includes("tmx") ? `TMX → ${result.src}` : ""}${result.applied.includes("tmx") && result.applied.includes("preview") ? "；" : ""}${result.applied.includes("preview") ? "预览图已覆盖" : ""}）—— 客户端下次进游戏生效`,
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSavingResources(false);
    }
  };

  /** 切换画布模式（再点一次同一个模式 = 回到查看；换模式时把上一个模式的草稿清掉） */  const switchMode = (next: CanvasMode) => {
    // 安全地图不允许配怪（#1157）：「绘制刷怪区」按钮已置灰，这里再兜一层
    // （同一个入口将来若被快捷键 / 脚本调到，也不该绕过）
    if (next === "spawn" && detail?.type === "0") return;
    setMode((current) => (current === next ? "view" : next));
    setDraft(null);
    setEditArea(null);
    setNpcDraft(null);
    setEditNpc(null);
    // 传送点表单也一起收（切换模式时手上那个「刚点出来的入口」没有意义了）
    setTeleportDraft(null);
    setEditTeleport(null);
    setSelectedTeleportId(undefined);
    // 进碰撞模式顺手点亮碰撞层（#1196）：该层默认关是「数量大不糊图」的取舍，
    // 但「点绘封闭 → 保存 → 图上没有」会被当成没存上 —— 回显必须跟着模式走。
    if (next === "collision" || next === "lasso") setLayers((current) => ({ ...current, collision: true }));
    // 传送点图层默认是开的，但被手动关掉后再进这个模式同样会「放下就消失」
    if (next === "teleport") setLayers((current) => ({ ...current, teleport: true }));
  };

  /** 从图上点刷怪区 → 直接打开编辑表单（列表弹窗仍然保留，用来总览与删） */
  const openArea = (area: MapSpawnArea) => {
    setDraft(null);
    setEditArea(area);
  };

  /** 画布上拖完一个框 → 打开新建表单（框已经带位置尺寸，只差「刷什么、几只」） */
  const onDrawBox = (box: DrawBox) => {
    setEditArea(null);
    setDraft(box);
  };

  /** `npc` 模式点空白 → 打开「放哪个 NPC」（落点已定，只差「是谁」） */
  const onPlaceNpc = (point: DrawPoint) => {
    setEditNpc(null);
    setNpcDraft(point);
  };

  /** 把一笔改动记进暂存（#1221；同一对象后写覆盖前写，所以暂存数 ≤ 改过的对象数） */
  const stage = (key: string, op: PendingOp) =>
    setPending((prev) => {
      const next = new Map(prev);
      next.set(key, op);
      return next;
    });

  /** 画布微调的本地落地（#1221）：只改 detail 让画布即时反映，不发请求 */
  const applyDetail = (updater: (d: MapDetail) => MapDetail) => setDetail((prev) => (prev ? updater(prev) : prev));

  /**
   * `npc` 模式拖完一个已有的点 → 暂存新落点（#1221）
   *
   * 保存时 `npcId` 原样带回（只改坐标）；画布立刻挪到位，不弹提示不刷新。
   */
  const onMoveNpc = (point: MapNpc, to: DrawPoint) => {
    const cx = round2(to.x);
    const cy = round2(-to.y);
    stage(`npc:${point.id}`, { kind: "npc", id: point.id, npcId: point.npcId, cx, cy });
    applyDetail((d) => ({
      ...d,
      npcPoints: d.npcPoints.map((n) => (n.id === point.id ? { ...n, cx, cy, inBounds: pointInBounds(d, cx, cy) } : n)),
    }));
  };

  /**
   * `teleport` 模式拖完一处已有的门 → 暂存新入口坐标（#1535，与 NPC 同口径）
   *
   * 接口是**部分更新**，只报 x / y：模板、目标图、显示名都原样不动。
   */
  const onMoveTeleport = (row: MapTeleport, to: DrawPoint) => {
    const x = round2(to.x);
    const y = round2(-to.y);
    stage(`teleport:${row.id}`, { kind: "teleport", id: row.id, x, y });
    applyDetail((d) => ({
      ...d,
      teleports: d.teleports.map((item) => (item.id === row.id ? { ...item, x, y, inBounds: pointInBounds(d, x, y) } : item)),
    }));
  };

  /**
   * `teleport` 模式拖完门旁的「进门站位」小圈 → 暂存新站位（#1587）
   *
   * 门的位置取**画布上这一刻**的值（同一次编辑里可能刚拖过门，不能把它按旧坐标报回去）；
   * 站位是别的图传到这扇门时的落点，对面那张图的详情下次打开就会显示新值。
   */
  const onMoveTeleportLand = (row: MapTeleport, to: DrawPoint) => {
    const landX = round2(to.x);
    const landY = round2(-to.y);
    const current = detail?.teleports.find((item) => item.id === row.id) ?? row;
    stage(`teleport:${row.id}`, { kind: "teleport", id: row.id, x: current.x, y: current.y, landX, landY });
    applyDetail((d) => ({
      ...d,
      teleports: d.teleports.map((item) =>
        item.id === row.id
          ? { ...item, landX, landY, standInBounds: pointInBounds(d, landX, landY) }
          : item,
      ),
    }));
  };

  /** `spawn` 模式拖完已有区域（挪位 / 改尺寸共用）→ 暂存新框；其余字段原样保留（接口是整份覆盖） */
  const stageAreaBox = (area: MapSpawnArea, box: { cx: number; cy: number; w: number; h: number }) => {
    stage(`area:${area.id}`, {
      kind: "area",
      id: area.id,
      name: area.name,
      monsterKey: area.monsterKey,
      min: area.min,
      count: area.max,
      refreshSec: area.refreshSec,
      ...box,
    });
    applyDetail((d) => ({
      ...d,
      spawnAreas: d.spawnAreas.map((a) => (a.id === area.id ? { ...a, ...box, ...areaBounds(d, box) } : a)),
    }));
  };

  /** `spawn` 模式拖完一个已有区域 → 暂存新中心（#1219 的拖拽挪位，#1221 起先暂存） */
  const onMoveArea = (area: MapSpawnArea, to: DrawPoint) => stageAreaBox(area, { cx: round2(to.x), cy: round2(-to.y), w: area.w, h: area.h });

  /**
   * `spawn` 模式拖完四角手柄 → 暂存新尺寸（#1219；#1221 起先暂存）
   *
   * 手柄给出的是 Tiled 口径的新框，`worldBoxOf` 换算回世界坐标（页面不手算几何，
   * 换算只在 MapCanvas 的 tiled/world 两兄弟函数里）。
   */
  const onResizeArea = (area: MapSpawnArea, box: DrawBox) => stageAreaBox(area, worldBoxOf(box));

  /**
   * 刷了一片格子（collision 模式松手）
   *
   * 画布只报「起止两点覆盖的格子矩形」，合并进整套 `collisionCells` 与暂存都在这儿：
   * 一笔暂存键固定（`collision-grid`），连刷十下只留最后一版 —— 保存时一次整组替换。
   */
  const onPaintCollision = (rect: CellRect, erase: boolean) => {
    if (!detail) return;
    const next = applyRect(collisionCells ?? new Set<string>(), rect, erase);
    setCollisionCells(next);
    stage(COLLISION_GRID_KEY, { kind: "collision-grid", cells: next });
  };

  /**
   * 圈选填充画完一圈（lasso 模式松手 / 闭合，#2065）
   *
   * 与刷格子同一条落点：并进 `collisionCells` 再暂存。画布给的是「圈内的格子集合」，
   * 页面不关心它是不是矩形 —— 合并成矩形、转多边形都在保存那一步。
   */
  const onPaintCells = (cells: CellSet, erase: boolean) => {
    if (!detail) return;
    const next = applyCells(collisionCells ?? new Set<string>(), cells, erase);
    setCollisionCells(next);
    stage(COLLISION_GRID_KEY, { kind: "collision-grid", cells: next });
  };

  /** 一键外墙：沿地图外沿刷一圈（厚度 1 格）—— 四面围墙本来就画在图外 */
  const drawBorderCells = () => {
    if (!detail) return;
    const next = new Set<string>([...(collisionCells ?? []), ...borderCells(gridSpecOf(detail), 1)]);
    setCollisionCells(next);
    stage(COLLISION_GRID_KEY, { kind: "collision-grid", cells: next });
  };

  /** 清空这张图的碰撞（暂存；保存后才真正清库） */
  const clearCollisionCells = () => {
    if (!detail) return;
    const next = new Set<string>();
    setCollisionCells(next);
    stage(COLLISION_GRID_KEY, { kind: "collision-grid", cells: next });
  };

  /** `revive` 模式点空白 → 暂存新复活点（不需要表单：位置就是全部信息） */
  const onPlaceRevive = (point: DrawPoint) => {
    const cx = round2(point.x);
    const cy = round2(-point.y);
    stage(REVIVE_OP_KEY, { kind: "revive-set", cx, cy });
    applyDetail((d) => ({ ...d, revivePoint: { cx, cy, inBounds: pointInBounds(d, cx, cy) } }));
  };

  /** 清掉复活点（暂存；入库后玩家死在这张图会退回上一处——保存前随时可「放弃」还原） */
  const clearRevivePoint = () => {
    stage(REVIVE_OP_KEY, { kind: "revive-clear" });
    applyDetail((d) => ({ ...d, revivePoint: null }));
  };

  /**
   * 只刷新当前这张图（#1221）：详情重拉。
   * 故意不动玩法配置表单 `form`：画布改动与名称/类型/等级无关，重拉不该覆盖还没保存的输入。
   */
  const refreshDetail = useCallback(() => {
    if (!id) return Promise.resolve();
    return mapsApi
      .detail(id)
      .then((data) => {
        setDetail(data);
        setCollisionCells(polygonsToCells(data.collisions.map((c) => c.points), gridSpecOf(data)));
      })
      .catch(() => {
        /* 错误已由请求层统一提示 */
      });
  }, [id]);

  /** 放弃全部画布暂存：本地还原到服务端最后确认的状态（只拉当前图） */
  const discardEdits = () => {
    setPending(new Map());
    void refreshDetail();
  };

  /**
   * 「保存改动」：把暂存逐项提交（#1221）
   *
   * 失败项保留在暂存里（可再点保存重试），成功项清掉；无论成败都重拉当前图——
   * 入库后的 `inBounds` / 计数以服务端为准，本地预览口径让位。逐条串行而不是并发：
   * 同一张图的写接口幂等且互不依赖，串行只是让失败名单和提交顺序一致，量级（≤ 改过的对象数）撑得住。
   */
  const saveEdits = async () => {
    if (!detail || pending.size === 0 || savingEdits) return;
    setSavingEdits(true);
    const ops = [...pending.values()];
    // 碰撞格子先合并一次：块数超上限就整批不提交（接口硬限 500，提交必 400，
    // 而 400 的提示说不清「为什么我的格子存不上」）
    const gridOp = ops.find((op) => op.kind === "collision-grid");
    if (gridOp && gridOp.kind === "collision-grid") {
      const blocks = cellsToRects(gridOp.cells).length;
      if (blocks > COLLISION_MAX_BLOCKS) {
        toastError(`碰撞格子被拆成 ${blocks} 块，超过接口上限 ${COLLISION_MAX_BLOCKS} —— 把零散的格子连成片再保存`);
        return;
      }
    }
    const failed: PendingOp[] = [];
    for (const op of ops) {
      try {
        switch (op.kind) {
          case "npc":
            await mapsApi.updateNpc(detail.id, String(op.id), { npcId: op.npcId, cx: op.cx, cy: op.cy });
            break;
          case "area":
            await mapsApi.updateSpawnArea(detail.id, String(op.id), {
              name: op.name,
              monsterKey: op.monsterKey,
              min: op.min,
              count: op.count,
              refreshSec: op.refreshSec,
              cx: op.cx,
              cy: op.cy,
              w: op.w,
              h: op.h,
            });
            break;
          case "collision-grid": {
            // 整组替换：格子合并成矩形 → 4 点多边形，一次写完整张图（服务端事务内清空重写）
            const polygons = cellsToPolygons(op.cells, gridSpecOf(detail));
            await mapsApi.createCollisions(detail.id, { mode: "replace", polygons });
            break;
          }
          case "teleport":
            // 部分更新：只报坐标，模板 / 目标图 / 名字原样不动
            await mapsApi.updateTeleport(detail.id, String(op.id), {
              x: op.x,
              y: op.y,
              ...(op.landX !== undefined && op.landY !== undefined ? { landX: op.landX, landY: op.landY } : {}),
            });
            break;
          case "revive-set":
            await mapsApi.setRevivePoint(detail.id, { cx: op.cx, cy: op.cy });
            break;
          case "revive-clear":
            await mapsApi.clearRevivePoint(detail.id);
            break;
        }
      } catch {
        failed.push(op);
      }
    }
    setPending(new Map(failed.map((op) => [keyOf(op), op])));
    setSavingEdits(false);
    await refreshDetail();
    if (failed.length === 0) toastSuccess(`${ops.length} 项画布改动已保存`);
    else toastError(`${failed.length} 项没存上：${failed.map(opLabel).join("、")}（已保留在暂存里，可再点「保存改动」重试）`);
  };

  /** 从图上点 NPC → 打开该点位的编辑表单 */
  const openNpc = (point: MapNpc) => {
    setNpcDraft(null);
    setEditNpc(point);
    // 顺手记下焦点：之后打开点位清单时那一行会被高亮（从图上认人 → 去表里核对的路径）
    setFocusNpc(point.id);
  };

  /** `teleport` 模式点空白 → 打开「用哪套传送点、通向哪里」（入口已定，只差模板与去向） */
  const onPlaceTeleport = (point: DrawPoint) => {
    setEditTeleport(null);
    setTeleportDraft(point);
  };

  /** 从图上点已有传送点 → 打开编辑表单（位置 / 模板 / 目标图都能改） */
  const openTeleport = (row: MapTeleport) => {
    setTeleportDraft(null);
    setEditTeleport(row);
    setSelectedTeleportId(row.id);
  };

  /**
   * 查看模式点复活点 → 切到复活点模式
   *
   * 复活点没有表单可填（位置就是全部信息），所以「点它」的下一步应该是「能拖它」，
   * 而不是弹一个只有两个数字的框再让人关掉。
   */
  const openRevive = () => {
    setMode("revive");
    setDraft(null);
    setEditArea(null);
    setNpcDraft(null);
    setEditNpc(null);
  };

  const dirty = !!form && !!detail && !sameForm(form, formOf(detail));
  /** 越界数（区域 + 点位；服务端判，0 时页面保持安静，>0 才出红色徽标） */
  const outOfBounds = detail ? outOfBoundsCount(detail.spawnAreas) + pointsOutOfBounds(detail) : 0;

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        back={{ to: "/maps", label: "地图列表" }}
        title={detail ? `${detail.label || `（未命名 #${detail.id}）`}（#${detail.id}）` : `地图 #${id}`}
        description="玩法配置、刷怪区、NPC、复活点与碰撞盒都在这张图上改；画布微调先暂存，攒完一次入库（#1221）。"
        actions={
          <>
            {outOfBounds > 0 && <Badge tone="ember">越界 {outOfBounds}</Badge>}
            {dirty && <Badge tone="warn">配置未保存</Badge>}
            <Button variant="ghost" onClick={() => void loadDetail()}>
              刷新
            </Button>
            <Button variant="ghost" onClick={() => setForm(formOf(detail!))} disabled={!detail || !dirty || saving}>
              还原
            </Button>
            <Button onClick={() => void save()} disabled={!detail || !dirty || saving || !form?.label.trim()}>
              {saving ? "保存中…" : "保存配置"}
            </Button>
          </>
        }
      />

      {loading ? (
        <Card>
          <div className="flex items-center gap-2 py-10 text-xs text-ink-5">
            <Spinner /> 加载地图详情…
          </div>
        </Card>
      ) : loadError || !detail || !form ? (
        <Card>
          <EmptyState title="地图不存在" description={`没有 id 为「${id}」的地图配置行，可能已被删除——回列表看看`} />
        </Card>
      ) : (
        <>
          <Card
            title="玩法配置"
            description="保存即生效：服务端进图校验读这张表，客户端下次进游戏拉取新配置"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <FormField label="地图名称">
                <Input value={form.label} maxLength={24} placeholder="如：卧龙城" onChange={(event) => setForm({ ...form, label: event.target.value })} />
              </FormField>
              <FormField label="类型（决定传送弹窗分组）">
                <Select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as MapTypeCode })}>
                  {types.map((type) => (
                    <option key={type.type} value={type.type}>
                      {type.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="进入等级（0 = 不限）">
                {/* 上限与服务端 MAP_ENTER_LIMITS.level.max 同值（#2101 起 700：登月阁末层 601） */}
                <Input type="number" min={0} max={700} value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value })} />
              </FormField>
              <FormField label="传送 NPC 可传送">
                <label className="flex items-center gap-2 pb-1.5 text-xs text-ink-3">
                  <input
                    type="checkbox"
                    checked={form.allowTeleport}
                    onChange={(event) => setForm({ ...form, allowTeleport: event.target.checked })}
                    className="size-3.5 accent-gold"
                  />
                  勾选后这张图才出现在传送弹窗
                </label>
              </FormField>
            </div>
            <p className="mt-2 text-[11px] text-ink-5">
              数值 <code className="text-ink-4">0</code> 表示<b>不限制</b>（安全地图就是 0）。门槛只剩等级一项（#1177 删了战斗力 / 战魂阶）；已经在图里的玩家不受影响，新门槛从下一次进游戏开始生效。
              <br />
              类型选<b>安全地图</b>的图<b>不允许配刷怪区</b>（服务端会拒）：要在这张图上刷怪，类型必须是野外 / Boss 地图；反过来，图里还有刷怪区时也改不回安全地图。
              <br />
              <b>传送 NPC 可传送</b>只管这张图<b>是否出现在传送弹窗里</b>；取消勾选后玩家看不到这张图，但世界里的传送点 / 直接换图不受影响。
            </p>
          </Card>

          <Card
            title="地图资源"
            description={
              <>
                资源来自资源根 <code className="text-ink-4">map/</code> 目录（#1446）：换 TMX 会<b>重算几何与图层</b>并把资源目录指过去
                （越界的刷怪区 / 碰撞盒不删除，图上继续红色越界提示，自己调整）；换预览图是把选中的{" "}
                <code className="text-ink-4">preview.jpg</code> 复制覆盖到本图资源目录 —— <b>会影响共用该目录的其它派生图</b>。
              </>
            }
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <FormField label="当前资源目录">
                <Input value={detail.src || "—"} disabled />
              </FormField>
              <FormField label="换 TMX 文件" hint="清单来自服务端扫描 map/ 目录；换完几何 / 图层 / 尺寸立即变化">
                <Select value={resDraft.tmxId} onChange={(event) => setResDraft({ ...resDraft, tmxId: event.target.value })}>
                  <option value="">不换</option>
                  {tmxOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}（{item.width}×{item.height}px{item.id === (detail.src?.split("/")[1] ?? "") ? " · 当前" : ""}）
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="换预览图（map/ 目录）" hint="不选 = 不换；选中后把那份 preview.jpg 复制覆盖过来">
                <Select value={resDraft.previewFrom} onChange={(event) => setResDraft({ ...resDraft, previewFrom: event.target.value })}>
                  <option value="">不换</option>
                  {tmxOptions
                    .filter((item) => item.hasPreview)
                    .map((item) => (
                      <option key={item.id} value={item.id}>{item.id} / preview.jpg</option>
                    ))}
                </Select>
              </FormField>
            </div>
            <div className="mt-3">
              <Button
                onClick={() => void saveResources()}
                disabled={savingResources || (!resDraft.tmxId && !resDraft.previewFrom)}
              >
                {savingResources ? "保存中…" : "保存资源"}
              </Button>
              {tmxOptions.length === 0 ? (
                <span className="ml-2 text-[11px] text-warn-hi">
                  map 目录扫不到可选 TMX —— 确认部署侧把地图资源放进了资源根的 map/ 子目录
                </span>
              ) : null}
            </div>
          </Card>

          <Card
            title="地图"
            description={
              <>
                刷怪区、NPC、复活点、碰撞都在**这张图上改**（#667 / #672 / #676 起 TMX 不再是它们的来源）：
                拖框 / 点放建新对象在表单里确认即入库；**拖拽挪位、改尺寸、刷碰撞格子、设清复活点先暂存在画布上**，
                攒完点右上「保存改动」一次入库（#1221）。
                <br />
                区域与点位必须落在图内：越界的那块会被画布裁掉，所以越界的区域描成红色虚线、越界的点位画成红圈虚线 —— 新建时越界会被服务端直接拒。
                **碰撞是格子**（#1570）：进「碰撞」模式后拖框涂、右键拖擦，四面围墙用「一键外墙」刷一圈（画在图外，允许越界）。
                <br />
                资源 {detail.src || "—"} · {detail.cols}×{detail.rows} 格（{detail.width}×{detail.height} px）· 图层 {detail.layerCount} · NPC{" "}
                {detail.npcPoints.length} · 复活点 {detail.revivePoint ? "已设" : "未设"} · 传送点 {detail.teleports.length} ·
                刷怪区 {detail.spawnAreaCount} · 碰撞 {collisionCells?.size ?? 0} 格 · 场上怪物 {detail.worldMonsterCount}
              </>
            }
            actions={
              <>
                {/* 画布暂存（#1221）：有改动才出现，保存 / 放弃都在这一排 */}
                {pending.size > 0 && <Badge tone="warn">画布改动 {pending.size} 未保存</Badge>}
                {pending.size > 0 && (
                  <Button variant="ghost" onClick={discardEdits} disabled={savingEdits}>
                    放弃改动
                  </Button>
                )}
                {pending.size > 0 && (
                  <Button onClick={() => void saveEdits()} disabled={savingEdits}>
                    {savingEdits ? "保存中…" : "保存改动"}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setZoomed(true)}>
                  放大
                </Button>
                <Button variant="ghost" onClick={() => setLayers(DEFAULT_LAYERS)}>
                  重置图层
                </Button>
              </>
            }
          >
            <LayerLegend visible={layers} onChange={setLayers} />
            <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-5">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm border-2 border-dashed" style={{ borderColor: "var(--color-ember)" }} />
              红色虚线 = 越出地图边界的区域 / 点位（超出部分被画布裁掉，图上只剩缺角）；碰撞格子不参与越界计数 —— 四面围墙本来就刷在图外
            </p>
            <div className="mt-2">
              <MapCanvas
                detail={detail}
                visible={layers}
                onPickArea={openArea}
                onPickNpc={openNpc}
                onPickRevive={openRevive}
                mode={mode}
                selectedAreaId={editArea?.id}
                selectedNpcId={editNpc?.id}
                onDrawBox={onDrawBox}
                collisionCells={collisionCells ?? undefined}
                onPaintCollision={onPaintCollision}
                onPaintCells={onPaintCells}
                onPlaceNpc={onPlaceNpc}
                onMoveNpc={onMoveNpc}
                onMoveTeleport={onMoveTeleport}
                onMoveTeleportLand={onMoveTeleportLand}
                onPlaceRevive={onPlaceRevive}
                onPlaceTeleport={onPlaceTeleport}
                onPickTeleport={openTeleport}
                selectedTeleportId={selectedTeleportId}
                onMoveArea={onMoveArea}
                onResizeArea={onResizeArea}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ModeSwitch mode={mode} onChange={switchMode} spawnBlocked={detail.type === "0"} />
              {/* 安全地图不刷怪（#1157）：按钮置灰，旁边再说一句「怎么才能画」 */}
              {detail.type === "0" ? (
                <span className="text-[11px] text-warn-hi">安全地图不刷怪：要画刷怪区，先把「类型」改成野外 / Boss 地图</span>
              ) : null}
              {/* 复活点是单值：有就允许清，没有就不显示（一个点了没反应的按钮比没有更糟） */}
              {detail.revivePoint ? (
                <Button variant="ghost" onClick={clearRevivePoint}>
                  清除复活点
                </Button>
              ) : null}
              <Button
                variant="ghost"
                onClick={() => {
                  setFocusArea(undefined);
                  setDialog("spawn");
                }}
              >
                刷怪区（{detail.spawnAreas.length}）
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setFocusNpc(undefined);
                  setDialog("points");
                }}
              >
                NPC / 复活点（{detail.npcPoints.length + (detail.revivePoint ? 1 : 0)}）
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSelectedTeleportId(undefined);
                  setDialog("teleports");
                }}
              >
                传送点（{detail.teleports.length}）
              </Button>
              <Button variant="ghost" onClick={() => setDialog("monsters")}>
                场上怪物（{detail.worldMonsterCount}）
              </Button>
              <Button variant="ghost" onClick={() => setDialog("monitor")}>
                实时监控
              </Button>
              <Button variant="ghost" onClick={() => setDialog("reload")}>
                重载世界
              </Button>
              <Button variant="ghost" onClick={() => setDialog("rules")}>
                玩法规则
              </Button>
              <Button variant="ghost" onClick={() => setDialog("instances")}>
                副本
              </Button>
              <Button variant="ghost" onClick={() => setDialog("layers")}>
                图层（{detail.layerCount}）
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setFocusCollision(undefined);
                  setDialog("collisions");
                }}
              >
                碰撞清单（{detail.collisions.length}）
              </Button>
              {/* 刷格子 / 圈选时的两个便利动作：只在碰撞类模式下出现（别的模式下按了也不会看到效果） */}
              {mode === "collision" || mode === "lasso" ? (
                <>
                  <Button variant="ghost" onClick={drawBorderCells}>
                    一键外墙
                  </Button>
                  <Button variant="ghost" onClick={clearCollisionCells} disabled={(collisionCells?.size ?? 0) === 0}>
                    清空碰撞
                  </Button>
                  <span className="text-[11px] text-ink-5">已涂 {collisionCells?.size ?? 0} 格</span>
                </>
              ) : null}
              <Button variant="ghost" onClick={() => setDialog("sources")}>
                数据来源
              </Button>
            </div>
          </Card>
        </>
      )}

      <Modal
        open={zoomed}
        title={`${detail?.label ?? ""}（#${detail?.id ?? ""}）· 放大地图`}
        hint="与页面上是同一份数据，只是画得更大；密集的图在这里看标签与区域边界"
        size="xl"
        onClose={() => setZoomed(false)}
      >
        {detail ? (
          <MapCanvas
            detail={detail}
            visible={layers}
            maxWidth="min(100%, 72vh)"
            onPickArea={() => undefined}
            onPickNpc={() => undefined}
          />
        ) : null}
      </Modal>

      {detail ? (
        <SpawnAreaFormDialog
          open={!!draft || !!editArea}
          mapId={detail.id}
          detail={detail}
          area={editArea}
          draft={draft}
          onClose={() => {
            setDraft(null);
            setEditArea(null);
          }}
          onSaved={() => void refreshDetail()}
        />
      ) : null}
      {detail ? (
        <NpcPointFormDialog
          open={!!npcDraft || !!editNpc}
          mapId={detail.id}
          detail={detail}
          point={editNpc}
          draft={npcDraft}
          onClose={() => {
            setNpcDraft(null);
            setEditNpc(null);
          }}
          onSaved={() => void refreshDetail()}
        />
      ) : null}
      {detail ? (
        <TeleportPlacementFormDialog
          open={!!teleportDraft || !!editTeleport}
          mapId={detail.id}
          detail={detail}
          row={editTeleport}
          draft={teleportDraft}
          onClose={() => {
            setTeleportDraft(null);
            setEditTeleport(null);
            // 关掉表单就取消画布高亮：表单不在时还亮着一个点，看起来像「选中了但没响应」
            setSelectedTeleportId(undefined);
          }}
          onSaved={() => void refreshDetail()}
        />
      ) : null}
      <TeleportsDialog
        open={dialog === "teleports"}
        detail={detail}
        onEdit={(row) => {
          setDialog(null);
          openTeleport(row);
        }}
        onClose={() => setDialog(null)}
      />
      <SpawnAreasDialog
        open={dialog === "spawn"}
        detail={detail}
        focusId={focusArea}
        onEdit={(area) => {
          setDialog(null);
          openArea(area);
        }}
        onClose={() => setDialog(null)}
      />
      <NpcPointsDialog
        open={dialog === "points"}
        detail={detail}
        focusId={focusNpc}
        onEdit={(point) => {
          setDialog(null);
          openNpc(point);
        }}
        onEditRevive={() => {
          setDialog(null);
          setMode("revive");
        }}
        onClose={() => setDialog(null)}
      />
      <WorldMonstersDialog open={dialog === "monsters"} detail={detail} onClose={() => setDialog(null)} />
      {detail ? (
        <MapMonitorDialog
          open={dialog === "monitor"}
          mapId={detail.id}
          mapLabel={detail.label}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {detail ? (
        <ReloadWorldDialog
          open={dialog === "reload"}
          mapId={detail.id}
          mapLabel={detail.label}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {detail ? (
        <MapRulesDialog
          open={dialog === "rules"}
          mapId={detail.id}
          mapLabel={detail.label}
          mapType={detail.type}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {detail ? (
        <MapInstancesDialog
          open={dialog === "instances"}
          mapId={detail.id}
          mapLabel={detail.label}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <LayersDialog open={dialog === "layers"} detail={detail} onClose={() => setDialog(null)} />
      <CollisionsDialog
        open={dialog === "collisions"}
        detail={detail}
        focusId={focusCollision}
        onEdit={() => {
          // 碰撞清单里的「编辑」现在只负责把画布切进刷格模式 —— 具体位置在图上刷
          setDialog(null);
          switchMode("collision");
        }}
        onChanged={() => void refreshDetail()}
        onClose={() => setDialog(null)}
      />
      <SourcesDialog open={dialog === "sources"} detail={detail} onClose={() => setDialog(null)} />
    </div>
  );
}

/**
 * 模式切换（查看 / 画刷怪区 / 放 NPC / 设复活点 / 放传送点 / 刷碰撞 / 圈选填充）
 *
 * 一组分段按钮而不是一排独立按钮：它们是**互斥状态**，用互斥的样式说出来（当前那个高亮）。
 * 再点一次当前模式 = 回查看 —— 编辑态是「临时借用的画布」，用完该能一键还回去。
 *
 * `spawnBlocked`：安全地图（类型 = 安全地图）不允许配怪（#1157），「绘制刷怪区」直接置灰。
 */
function ModeSwitch({
  mode,
  onChange,
  spawnBlocked,
}: {
  mode: CanvasMode;
  onChange: (next: CanvasMode) => void;
  spawnBlocked: boolean;
}) {
  const items: Array<{ key: CanvasMode; label: string; active: string; disabled?: boolean; hint?: string }> = [
    {
      key: "spawn",
      label: "绘制刷怪区",
      active: "bg-warn/20 text-warn-hi",
      disabled: spawnBlocked,
      hint: "安全地图不刷怪：先把「类型」改成野外 / Boss 地图",
    },
    { key: "collision", label: "刷碰撞格子", active: "bg-ember/20 text-ember-hi" },
    { key: "lasso", label: "圈选填充", active: "bg-ember/20 text-ember-hi" },
    { key: "npc", label: "放置 NPC", active: "bg-gold/20 text-gold-hi" },
    { key: "revive", label: "设复活点", active: "bg-jade/20 text-jade-hi" },
    { key: "teleport", label: "放置传送点", active: "bg-gold-veil-strong text-gold-hi" },
  ];
  return (
    <div className="flex overflow-hidden rounded-lg border border-line">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          disabled={item.disabled}
          onClick={() => onChange(item.key)}
          className={`px-2.5 py-1.5 text-xs font-medium transition ${
            item.disabled
              ? "cursor-not-allowed text-ink-5 opacity-50"
              : mode === item.key
                ? item.active
                : "text-ink-3 hover:bg-surface-4/60"
          }`}
          // 再点一次退出：提示写在 title 里，不给按钮换字（换字会让四个按钮宽度跳变）
          title={item.disabled ? item.hint : mode === item.key ? "再点一次退出该模式" : undefined}
        >
          {item.label}
        </button>
      ))}
      {mode !== "view" ? (
        <button
          type="button"
          onClick={() => onChange("view")}
          className="border-l border-line px-2.5 py-1.5 text-xs text-ink-4 transition hover:bg-surface-4/60"
        >
          退出
        </button>
      ) : null}
    </div>
  );
}

/** 叠加层图例 + 开关（色块与 MapCanvas 的描边同一套颜色，靠 label 对上而不是靠记忆） */
function LayerLegend({ visible, onChange }: { visible: MapLayerVisibility; onChange: (next: MapLayerVisibility) => void }) {
  const items: Array<{ key: keyof MapLayerVisibility; label: string; color: string; dash?: boolean }> = [
    { key: "spawn", label: "刷怪区（服务端）", color: "var(--color-gold)" },
    { key: "npc", label: "NPC", color: "var(--color-jade)" },
    { key: "revive", label: "复活点", color: "var(--color-warn)" },
    { key: "teleport", label: "传送点", color: "var(--color-gold-hi)" },
    { key: "collision", label: "碰撞盒", color: "var(--color-ember-hi)" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {items.map((item) => (
        <label key={item.key} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-4">
          <input
            type="checkbox"
            checked={visible[item.key]}
            onChange={(event) => onChange({ ...visible, [item.key]: event.target.checked })}
            className="h-3 w-3 accent-gold"
          />
          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: item.dash ? "transparent" : item.color, border: `2px ${item.dash ? "dashed" : "solid"} ${item.color}` }} />
          {item.label}
        </label>
      ))}
    </div>
  );
}

/** 详情 → 表单（数字转字符串：输入框里「0」与空串是两件事） */
function formOf(row: MapSummary): MapForm {
  return {
    label: row.label,
    type: row.type as MapTypeCode,
    level: String(row.level),
    allowTeleport: row.allowTeleport,
  };
}

/** 表单 → 整数（空串 / 非法值按 0 = 不限制；服务端还会再校验一次范围） */
function toInt(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** 两份表单是否等价（数字按数值比：`"10"` 与 `"010"` 存进去是同一个值） */
function sameForm(a: MapForm, b: MapForm): boolean {
  return a.label.trim() === b.label.trim() && a.type === b.type && toInt(a.level) === toInt(b.level) && a.allowTeleport === b.allowTeleport;
}

/** 与画布像素对齐到两位小数（拖动 / 点按算出来的 1234.5678 进库没有意义，也让 e2e 能直接对数字） */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 暂存改动 → Map key（stage 与保存后「只留失败项」用同一把钥匙，才覆盖得到同一笔） */
function keyOf(op: PendingOp): string {
  switch (op.kind) {
    case "npc":
      return `npc:${op.id}`;
    case "area":
      return `area:${op.id}`;
    case "collision-grid":
      return COLLISION_GRID_KEY;
    case "teleport":
      return `teleport:${op.id}`;
    case "revive-set":
    case "revive-clear":
      return REVIVE_OP_KEY;
  }
}

/**
 * 本地越界判定（#1221 暂存预览专用）
 *
 * `bounds.ts` 的口径是「判据不在管理端」——那说的是**库里那行的红绿**。画布上还没保存的
 * 拖拽没有服务端行可读，只能本地粗判一遍让红虚线跟着挪；容差取 1px 与服务端一致，
 * 保存（或放弃）之后 detail 重新从服务端拉，这里的结果即被权威值覆盖。
 */
const LOCAL_EDGE_TOLERANCE = 1;

/** MapDetail → 碰撞格子规格（`collisionGrid.ts` 只认这四个数，别在调用点各取各的） */
function gridSpecOf(detail: MapDetail): CollisionGridSpec {
  // 兜底 1：tile 尺寸为 0 会让格子索引变成 Infinity，宁可把整张图当一格
  return {
    cols: detail.cols,
    rows: detail.rows,
    tileW: Math.max(1, detail.tileWidth),
    tileH: Math.max(1, detail.tileHeight),
  };
}

/** 点位（NPC / 复活点）是否在图内：世界坐标 `[0, W] × [-H, 0]`，容差 1px */
function pointInBounds(detail: MapDetail, cx: number, cy: number): boolean {
  return (
    cx >= -LOCAL_EDGE_TOLERANCE && cx <= detail.width + LOCAL_EDGE_TOLERANCE && cy <= LOCAL_EDGE_TOLERANCE && cy >= -detail.height - LOCAL_EDGE_TOLERANCE
  );
}

/** 区域框的本地越界标记（inBounds + 四边超出量，口径同上） */
function areaBounds(detail: MapDetail, box: { cx: number; cy: number; w: number; h: number }): Pick<MapSpawnArea, "inBounds" | "overflow"> {
  const overflow = {
    left: overEdge(-(box.cx - box.w / 2)),
    right: overEdge(box.cx + box.w / 2 - detail.width),
    top: overEdge(box.cy + box.h / 2),
    bottom: overEdge(-box.cy - box.h / 2 - detail.height),
  };
  return { inBounds: overflow.left === 0 && overflow.right === 0 && overflow.top === 0 && overflow.bottom === 0, overflow };
}

/** 单边超出量：容差内算 0（四舍五入成整数，与列表里的红字宽度读法一致） */
function overEdge(amount: number): number {
  return amount > LOCAL_EDGE_TOLERANCE ? Math.round(amount) : 0;
}

/**
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   missing   地图不存在：EmptyState
 *   filled    玩法配置表单 + 画布 + 模式切换 + 观测入口按钮齐全
 */
