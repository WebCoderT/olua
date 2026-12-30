import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { PageHeader } from "../components/PageHeader";
import { Button, Card, Field, Input, Spinner } from "../components/ui";
import catalogJson from "../data/equip-align.catalog.json";
import type { Atlas } from "./equipAlign/atlas";
import { firstFrameName, measureSolid } from "./equipAlign/atlas";
import { loadInImage, probeInImage } from "./equipAlign/assets";
import { useLibraryEquipments } from "./equipAlign/equipment-source";
import { useLibraryFashions } from "./equipAlign/fashion-source";
import type { DisplayRect, InGeometry, InItem, NormalizedPoint, Vec2 } from "./equipAlignIn/model";
import {
  boxToScreen,
  contentBox,
  fitWeaponToBody,
  fromScreen,
  isDirty,
  itemsFromCatalog,
  itemsFromFashions,
  itemsFromRoles,
  nudge as nudgeGeometry,
  pointToNormalized,
  pointsToWorkbench,
  round2,
  scaleBy,
  viewOfDisplayRect,
} from "./equipAlignIn/model";
import type { InGuides, InLayer } from "./equipAlignIn/render";
import { drawInShow, hitPoint, layerSolid } from "./equipAlignIn/render";
import { useInAlignStore } from "./equipAlignIn/saved";
import { makeAlignWorkbenchActions } from "./equipAlign/workbench-actions";

/**
 * 内观对齐工作台（#523）
 *
 * ===========================================================================
 * 这个页面解决什么
 * ===========================================================================
 * 角色信息弹窗里的那套内观（衣服 + 武器）只有两种摆法，都不准：
 * 衣服的 `inPosition` 是手写常量（画布 212×375 ~ 420×420，写死一个值只能对上一件）；
 * 武器的 `inPosition` 干脆是死字段 —— `RoleInShowView` 每次按**当前穿的衣服**现算，
 * 换件衣服武器就换落点。
 *
 * 所以这里把判断权交回人眼，并且**规定了三个基准**（这是用户定的，不是实现挑的）：
 * - **对着 200×260 的 `in_show_slot` 框调**：工作台原点就是**框底中点**（`in_show_slot` 锚点 (0.5, 0)），
 *   `no_cloth_in_show` / `cloth_in_show` / `weapon_in_show` 锚点也在**底边中点 (0.5, 0)**，
 *   所以保存的 `inPosition` 就是「图片底边中点」相对框底中点的坐标（prefab 默认 (0, 0)）；
 * - **通用点位（手 / 头 / 脚等，数量与名字随用户定）**：全局一份，跟随客户端显示区，
 *   完全由用户指定位置，**不按衣服轮廓算、不随选中装备变**；
 * - **裸模内观也进对齐表**：男女裸模（`role:1` / `role:2`）各有静态 `in.png`，
 *   与衣服 / 武器 / 时装一样调缩放与位置，存进 `equip_in_aligns`；
 * - **衣服内观自动匹配同性别裸模**：衣服带 `sex` 时自动匹配 `role:2`（女）或 `role:1`（男），
 *   未标性别 / 全性别时才回退顶栏手动指定的裸模；武器与时装不按性别自动切换，沿用顶栏选择。
 *
 * 视图只画基准框、真实轮廓与通用点位：不画弹窗背景、圆盘、画布框、裁剪框。
 *
 * ===========================================================================
 * 与外观工作台的关系
 * ===========================================================================
 * 同一套路（三份真相 + 保存直连服务端）：
 *   页面临时改动（localStorage）> 服务端已保存 > **库里的 `equipments` 行**（出厂几何，#1614）
 * 但**数据与接口完全独立**（`equip_in_aligns` 表 / `adminEquipInAlign`）：
 * 重置内观不该顺手把外观也清掉。
 *
 * 内观**没有导出 / 导入 JSON**：每件只有三个数（缩放 x/y + 位置），出厂值就在库里，
 * 没必再维护一条导入链路。
 */

interface CatalogInShow {
  /**
   * 客户端 RoleInfoDialog.prefab 的 in_show_slot：内观实际显示区域（200×260）
   *
   * 工作台坐标原点取这个框的底边中点（in_show_slot 锚点 (0.5, 0)），框中心在 (0, 130)；
   * 内观节点锚点也在底边中点 (0.5, 0)，所以页面上的 X / Y 就是 `inPosition`（图片底边中点的位置），拖到哪就存哪。
   */
  displayRect?: DisplayRect;
  /** 通用点位默认清单（手 / 头 / 脚等，归一化坐标，跟随显示区） */
  points: NormalizedPoint[];
}

/** 静态清单：只留客户端常量（裸模内观 + 通用点位；衣服 / 武器的清单与出厂几何改读 `equipments` 表） */
interface Catalog {
  generatedBy: string;
  directions: string[];
  inShow: CatalogInShow;
  role: Array<{
    id: string;
    label: string;
    in?: string;
    inScale: [number, number];
    inPosition: [number, number];
  }>;
}

const CATALOG = catalogJson as unknown as Catalog;
const IN_SHOW = CATALOG.inShow;
const DISPLAY_RECT: DisplayRect = IN_SHOW.displayRect ?? { center: [0, 130], size: [200, 260] };

/** 视图外扩：按 200×260 的 in_show_slot 基准框四边各扩这么多游戏单位取景 */
const IN_VIEW_MARGIN = 100;

/**
 * 条目：衣服与武器的 `manual` 缺省值不同（衣服恒为绝对位置，武器出厂是「自动算」），
 * 所以分两次生成，不能一次生成后按 kind 改。
 *
 * 数据源是 `equipments` 表（#1614）+ 静态清单的裸模段：`itemsFromCatalog` / `itemsFromRoles`
 * 会滤掉 `in` 为空的条目 —— 没有内观素材的本来就摆不进内观，不该出现在列表里。
 */

const KIND_LABELS = { role: "裸模", cloth: "衣服", weapon: "武器", fashion: "时装" } as const;
type Kind = keyof typeof KIND_LABELS;

/** 清单为空时的占位：下游（几何计算 / 素材请求）拿到合法对象，页面走空态分支不渲染 */
const EMPTY_ITEM: InItem = {
  id: "",
  kind: "cloth",
  key: "",
  label: "",
  inPath: "",
  base: { inScaleX: 1, inScaleY: 1, inPosition: [0, 0], manual: false },
};

const DRAFT_KEY = "olua.equipInAlign.drafts.v1";
const PREFS_KEY = "olua.equipInAlign.prefs.v1";

const DEFAULT_GUIDES: InGuides = {
  displayRect: true,
  solid: true,
  points: true,
  origin: false,
};

interface Prefs {
  resRoot: string;
  guides: InGuides;
  /** 用户指定的通用点位（归一化坐标，跟随客户端显示区） */
  points: NormalizedPoint[];
  /** 武器 / 时装及未标性别衣服的参考裸模（role:1 男 / role:2 女） */
  baseRoleId: string;
}

const DEFAULT_PREFS: Prefs = { resRoot: "/game-resources", guides: DEFAULT_GUIDES, points: IN_SHOW.points, baseRoleId: "1" };

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch {
    return fallback;
  }
}

/** 读取工作台偏好，并迁移旧版的「手位」勾选 */
function readPrefs(): Prefs {
  const prefs = readJson<Prefs>(PREFS_KEY, DEFAULT_PREFS);
  const rawGuides = prefs.guides as unknown as Record<string, boolean>;
  const guides: InGuides = { ...DEFAULT_GUIDES, ...prefs.guides };
  if (!("points" in rawGuides) && "hands" in rawGuides) guides.points = rawGuides.hands;
  return {
    ...prefs,
    guides,
    points: Array.isArray(prefs.points) ? prefs.points : DEFAULT_PREFS.points,
  };
}

/** 内观图集缓存（Atlas 是几 MB 的 Image，不进 React state；用 version 触发重绘） */
function useInAtlases(resRoot: string) {
  const cache = useRef(new Map<string, Atlas>());
  const pending = useRef(new Map<string, Promise<void>>());
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<Record<string, string>>({});

  useEffect(() => {
    cache.current.clear();
    pending.current.clear();
    setFailed({});
    setVersion((value) => value + 1);
  }, [resRoot]);

  const request = useCallback(
    (inPath: string | null): Atlas | null => {
      if (!inPath) return null;
      const key = `${resRoot}|${inPath}`;
      const hit = cache.current.get(key);
      if (hit) return hit;
      if (!pending.current.has(key)) {
        const task = loadInImage(resRoot, inPath)
          .then((atlas) => {
            cache.current.set(key, atlas);
          })
          .catch((error: unknown) => {
            setFailed((prev) => ({ ...prev, [key]: error instanceof Error ? error.message : String(error) }));
          })
          .then(() => {
            pending.current.delete(key);
            setVersion((value) => value + 1);
          });
        pending.current.set(key, task);
      }
      return null;
    },
    [resRoot],
  );

  return { request, version, failed };
}

export function EquipInAlignPage() {
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const [drafts, setDrafts] = useState<Record<string, InGeometry>>(() => readJson(DRAFT_KEY, {} as Record<string, InGeometry>));
  const [kind, setKind] = useState<Kind>("cloth");
  const [activeId, setActiveId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  /** 当前选中的通用点位（拖拽 / 改数值 / 点画布指定都针对它） */
  const [selectedPoint, setSelectedPoint] = useState<string | null>(() => readPrefs().points[0]?.name ?? null);
  /** 点画布指定模式：点画布任意处把选中点位放到那里 */
  const [picking, setPicking] = useState(false);
  const [newPointName, setNewPointName] = useState("");

  const {
    saved,
    loading: loadingSaved,
    error: savedError,
    pending,
    save: saveAlign,
    reset: resetAlign,
    reload: reloadSaved,
    clearError,
  } = useInAlignStore();

  const { request, version, failed } = useInAtlases(prefs.resRoot);

  /**
   * 裸模来自静态清单，衣服 / 武器 / 时装来自 `equipments` 与 `fashions` 表（#1614）
   *
   * 衣服的 `manual` 恒 true（绝对位置），武器出厂是 false（运行时按当前衣服现算）——
   * 所以分两次构造，不能一次生成后按 kind 改。
   */
  const library = useLibraryEquipments();
  const fashions = useLibraryFashions();
  const itemsByKind = useMemo(() => {
    const cloth = library.items.filter((item) => item.slot === "cloth");
    const weapon = library.items.filter((item) => item.slot === "weapon");
    const built = itemsFromCatalog({ clothes: cloth, weapons: [] }, true);
    const builtWeapons = itemsFromCatalog({ clothes: [], weapons: weapon }, false);
    return {
      role: itemsFromRoles(CATALOG.role),
      cloth: built.clothes,
      weapon: builtWeapons.weapons,
      fashion: itemsFromFashions(fashions.items),
    };
  }, [library.items, fashions.items]);
  const allItems = useMemo(
    () => [...itemsByKind.role, ...itemsByKind.cloth, ...itemsByKind.weapon, ...itemsByKind.fashion],
    [itemsByKind],
  );

  /** `activeId` 落在不存在的条目上时（首屏未加载 / 刚删掉这件）落到当前分类第一项 */
  useEffect(() => {
    if (activeId && allItems.some((item) => item.id === activeId)) return;
    const first = allItems.find((item) => item.kind === kind) ?? allItems[0];
    setActiveId(first ? first.id : "");
  }, [allItems, activeId, kind]);

  /** 「缺素材」只在列表上打标记：`resources/` 是 gitignore 的，不能写进生成的清单 */
  const [missing, setMissing] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let cancelled = false;
    setMissing(new Set());
    const paths = [...new Set(allItems.map((item) => item.inPath).filter(Boolean))];
    void (async () => {
      const gone: string[] = [];
      for (const inPath of paths) {
        if (cancelled) return;
        if (!(await probeInImage(prefs.resRoot, inPath))) gone.push(inPath);
      }
      if (!cancelled) setMissing(new Set(gone));
    })();
    return () => {
      cancelled = true;
    };
    // 清单是异步来的（#1614）：依赖里少了 allItems，装备读回来之后不会补探测
  }, [prefs.resRoot, allItems]);

  // ---- 持久化 ----
  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);
  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts));
  }, [drafts]);

  const items = itemsByKind[kind];
  const visibleItems = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter((item) => item.key.toLowerCase().includes(keyword) || item.label.toLowerCase().includes(keyword));
  }, [items, search]);

  const activeItem = useMemo(
    () => allItems.find((item) => item.id === activeId) ?? allItems[0] ?? EMPTY_ITEM,
    [allItems, activeId],
  );

  /**
   * 参考裸模：衣服与武器都按装备性别自动匹配（sex 2 → 女 role:2，sex 1 → 男 role:1）；
   * 全性别（3）/ 未标性别的装备，以及时装，都用顶栏手动指定的裸模。
   */
  const matchedRole = useMemo(() => {
    if (activeItem.kind !== "cloth" && activeItem.kind !== "weapon") return null;
    const roleKey = activeItem.sex === "2" ? "2" : activeItem.sex === "1" ? "1" : "";
    return roleKey ? itemsByKind.role.find((item) => item.key === roleKey) ?? null : null;
  }, [activeItem.kind, activeItem.sex, itemsByKind.role]);
  const baseRole =
    matchedRole ?? itemsByKind.role.find((item) => item.key === prefs.baseRoleId) ?? itemsByKind.role[0] ?? null;

  /** 基线：服务端存过就用服务端的，否则用库里的出厂几何 */
  const baseOf = useCallback((item: InItem): InGeometry => saved[item.id] ?? item.base, [saved]);

  const geometry = drafts[activeItem.id] ?? baseOf(activeItem);
  const unsaved = isDirty(geometry, baseOf(activeItem));

  const baseGeometry = baseRole ? drafts[baseRole.id] ?? baseOf(baseRole) : null;
  const itemAtlas = request(activeItem.inPath);
  const baseAtlas = baseRole ? request(baseRole.inPath) : null;

  const dirtyCount = useMemo(
    () => allItems.filter((item) => isDirty(drafts[item.id] ?? saved[item.id] ?? item.base, item.base)).length,
    [allItems, drafts, saved],
  );
  const unsavedIds = useMemo(
    () => allItems.filter((item) => isDirty(drafts[item.id] ?? saved[item.id] ?? item.base, saved[item.id] ?? item.base)).map((item) => item.id),
    [allItems, drafts, saved],
  );

  const patchGeometry = useCallback(
    (updater: (current: InGeometry) => InGeometry) => {
      setDrafts((prev) => {
        const current = prev[activeItem.id] ?? baseOf(activeItem);
        return { ...prev, [activeItem.id]: updater(current) };
      });
      clearError();
    },
    [activeItem, baseOf, clearError],
  );

  /**
   * 人动过 = 你在给**绝对值**：武器顺手把「手调」打开
   *
   * 不这么做的话，拖完点保存，服务端存下的是一份**客户端根本不会读**的数字 ——
   * `inManual = false` 时 `RoleInShowView.alignWeapon()` 仍按当前衣服的内容 bbox 现算，
   * 症状就是「保存了但内观没动」，而且从页面到接口都看不出哪里错（#527 的起因）。
   * 衣服没有运行时算法，`manual` 对它无意义，所以只对武器生效。
   */
  const patchUserGeometry = useCallback(
    (updater: (current: InGeometry) => InGeometry) => {
      patchGeometry((current) => {
        const next = updater(current);
        return activeItem.kind === "weapon" && next.manual !== true ? { ...next, manual: true } : next;
      });
    },
    [patchGeometry, activeItem.kind],
  );

  // ---- 画布 ----
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(720);
  const drag = useRef<
    | { mode: "item"; startX: number; startY: number; pos: Vec2 }
    | { mode: "point"; name: string }
    | null
  >(null);

  useLayoutEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);

  const view = useMemo(() => viewOfDisplayRect(DISPLAY_RECT, IN_VIEW_MARGIN), []);
  /** 1 游戏单位 = 多少像素（视图宽度铺满容器） */
  const k = width / view.width;
  const canvasHeight = view.height * k;

  /** 通用点位：归一化存盘 → 按客户端显示区换算到工作台坐标 */
  const workbenchPoints = useMemo(
    () => pointsToWorkbench(DISPLAY_RECT, prefs.points),
    [prefs.points],
  );
  /** 改某个通用点位（入参为工作台坐标，存归一化值） */
  const setPointAt = useCallback((name: string, pos: Vec2) => {
    setPrefs((prev) => ({
      ...prev,
      points: prev.points.map((point) => (point.name === name ? { ...point, pos: pointToNormalized(DISPLAY_RECT, pos) } : point)),
    }));
    setSelectedPoint(name);
  }, []);

  const itemFrameName = useMemo(() => (itemAtlas ? firstFrameName(itemAtlas) : ""), [itemAtlas]);
  const baseFrameName = useMemo(() => (baseAtlas ? firstFrameName(baseAtlas) : ""), [baseAtlas]);

  const itemLayer: InLayer | null = useMemo(
    () => (itemAtlas && itemFrameName ? { atlas: itemAtlas, frameName: itemFrameName, geometry } : null),
    [itemAtlas, itemFrameName, geometry],
  );
  const baseLayer: InLayer | null = useMemo(
    () =>
      (activeItem.kind === "weapon" || activeItem.kind === "cloth") && baseAtlas && baseFrameName && baseGeometry
        ? { atlas: baseAtlas, frameName: baseFrameName, geometry: baseGeometry, alpha: 0.5 }
        : null,
    [activeItem.kind, baseAtlas, baseFrameName, baseGeometry],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(canvasHeight * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${canvasHeight}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, canvasHeight);
    // 像素风素材：放大时不要平滑，边缘才锐利（也更容易看出位移）
    ctx.imageSmoothingEnabled = false;

    drawInShow({
      ctx,
      width,
      height: canvasHeight,
      view,
      k,
      displayRect: DISPLAY_RECT,
      guides: prefs.guides,
      points: workbenchPoints,
      activePoint: picking ? selectedPoint : null,
      base: baseLayer,
      item: itemLayer,
    });
  }, [width, canvasHeight, view, k, prefs.guides, workbenchPoints, picking, selectedPoint, baseLayer, itemLayer, version]);

  /** 屏幕坐标（相对 canvas） */
  const localPoint = (event: { clientX: number; clientY: number }): Vec2 => {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  /** 当前对象的内容框（屏幕矩形）—— 拖动只从这里开始，避免整块画布都能拖 */
  const itemContentRect = useMemo(() => {
    if (!itemAtlas || !itemFrameName) return null;
    const frame = itemAtlas.frames.get(itemFrameName);
    if (!frame) return null;
    return boxToScreen(view, k, contentBox(frame, geometry));
  }, [itemAtlas, itemFrameName, geometry, view, k]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const screen = localPoint(event);
    const hit = hitPoint({ view, k, guides: prefs.guides, points: workbenchPoints }, screen);
    if (hit) {
      drag.current = { mode: "point", name: hit };
      setSelectedPoint(hit);
      setPicking(false);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    // 指定模式：点画布哪里，选中的通用点位就定在哪里
    if (picking && selectedPoint) {
      setPointAt(selectedPoint, fromScreen(view, k, screen));
      setPicking(false);
      return;
    }
    const content = itemContentRect;
    if (!content) return;
    const inside = screen[0] >= content.x && screen[0] <= content.x + content.w && screen[1] >= content.y && screen[1] <= content.y + content.h;
    if (!inside) return;
    drag.current = { mode: "item", startX: screen[0], startY: screen[1], pos: [geometry.inPosition[0], geometry.inPosition[1]] };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = drag.current;
    if (!active) return;
    const screen = localPoint(event);
    if (active.mode === "point") {
      setPointAt(active.name, fromScreen(view, k, screen));
      return;
    }
    const dx = (screen[0] - active.startX) / k;
    const dy = (screen[1] - active.startY) / k;
    patchUserGeometry((current) => ({
      ...current,
      inPosition: [round2(active.pos[0] + dx), round2(active.pos[1] - dy)],
    }));
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    patchUserGeometry((current) => scaleBy(current, -Math.sign(event.deltaY) * 0.02));
  };

  // ---- 键盘 ----
  const stepItem = useCallback(
    (delta: number) => {
      const index = allItems.findIndex((item) => item.id === activeItem.id);
      const next = allItems[(index + delta + allItems.length) % allItems.length];
      setActiveId(next.id);
      setKind(next.kind);
    },
    [activeItem.id],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      const step = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
      const actions: Record<string, () => void> = {
        Escape: () => setPicking(false),
        ArrowLeft: () => patchUserGeometry((current) => nudgeGeometry(current, -step, 0)),
        ArrowRight: () => patchUserGeometry((current) => nudgeGeometry(current, step, 0)),
        ArrowUp: () => patchUserGeometry((current) => nudgeGeometry(current, 0, step)),
        ArrowDown: () => patchUserGeometry((current) => nudgeGeometry(current, 0, -step)),
        "[": () => stepItem(-1),
        "]": () => stepItem(1),
        "-": () => patchUserGeometry((current) => scaleBy(current, -0.02)),
        "=": () => patchUserGeometry((current) => scaleBy(current, 0.02)),
      };
      const action = actions[event.key];
      if (action) {
        action();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [patchUserGeometry, stepItem]);

  // ---- 操作 ----
  const dropDraft = (id: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  /** 保存 / 还原 / 批量保存（与外观工作台共用的流程，差异只在生效文案与落库 API） */
  const workbench = makeAlignWorkbenchActions<InGeometry, InItem>({
    pending,
    save: saveAlign,
    reset: resetAlign,
    saved,
    drafts,
    baseOf,
    dropDraft,
    setNotice,
    effectHint: "客户端重开角色信息弹窗即生效",
  });
  const saveActive = () => workbench.saveActive(activeItem, geometry);
  const resetItem = () => workbench.resetItem(activeItem);
  const saveAll = () => workbench.saveAll(allItems, unsavedIds);

  /**
   * 衣服 / 时装：把底边中点锚点放回 in_show_slot 底边（0, 0）
   * 与客户端 prefab 的默认落点一致，作为重调时的起点。
   */
  const dropToSlotBottom = () => {
    const bottomY = DISPLAY_RECT.center[1] - DISPLAY_RECT.size[1] / 2;
    patchGeometry((current) => ({ ...current, inPosition: [0, bottomY] }));
    setNotice(`已把底边锚点放到框底中点（0, ${bottomY}），再微调到顺眼`);
  };

  /**
   * 武器：按**裸模**的高度给一个初值（缩放到它高度的 1.15 倍、贴到用户指定的通用手位）
   *
   * 手位不按裸模轮廓算 —— 用户定在哪里就贴在哪里；缩放参照当前选中的裸模。
   * 同时把 `manual` 打开，不打开的话运行时还是自动算，这几步就白调了。
   */
  const fitToBaseRole = () => {
    if (!itemAtlas || !itemFrameName) return;
    const frame = itemAtlas.frames.get(itemFrameName);
    const solid = measureSolid(itemAtlas, itemFrameName);
    if (!frame || !solid) {
      setNotice("量不到武器轮廓（素材缺帧？）");
      return;
    }
    if (!baseLayer) {
      setNotice("没有参照裸模（角色内观素材缺失），先补素材");
      return;
    }
    const bodySolid = layerSolid(baseLayer);
    if (!bodySolid) {
      setNotice("量不到参照裸模的轮廓（素材缺帧？）");
      return;
    }
    const hand = workbenchPoints.find((point) => point.name.includes("手")) ?? workbenchPoints[0];
    if (!hand) {
      setNotice("先在「通用点位」里加一个「手」点位，再给武器初值");
      return;
    }
    const fitted = fitWeaponToBody(bodySolid, frame, solid, hand.pos);
    patchGeometry((current) => ({ ...current, ...fitted, manual: true }));
    setNotice(`已按裸模「${baseRole?.label ?? ""}」高度 + 通用点位「${hand.name}」给出初值（并打开手调），再微调到顺眼`);
  };

  // ---- 通用点位（手 / 头 / 脚等）：全局一份，跟随客户端显示区 ----
  const renamePoint = (oldName: string, nextName: string) => {
    const name = nextName.trim();
    if (!name || name === oldName) return;
    if (prefs.points.some((point) => point.name === name)) {
      setNotice(`点位「${name}」已存在，换个名字`);
      return;
    }
    setPrefs((prev) => ({
      ...prev,
      points: prev.points.map((point) => (point.name === oldName ? { ...point, name } : point)),
    }));
    setSelectedPoint((current) => (current === oldName ? name : current));
  };

  const removePoint = (name: string) => {
    setPrefs((prev) => ({ ...prev, points: prev.points.filter((point) => point.name !== name) }));
    setSelectedPoint((current) => (current === name ? null : current));
    if (picking && selectedPoint === name) setPicking(false);
  };

  const addPoint = () => {
    const name = newPointName.trim();
    if (!name) {
      setNotice("先填点位名字（如 手 / 头 / 脚 / 肩）");
      return;
    }
    if (prefs.points.some((point) => point.name === name)) {
      setNotice(`点位「${name}」已存在`);
      return;
    }
    setPrefs((prev) => ({ ...prev, points: [...prev.points, { name, pos: [0, 0] }] }));
    setSelectedPoint(name);
    setPicking(true);
    setNewPointName("");
    setNotice(`已新增「${name}」点位，点击画布指定它的位置（Esc 取消）`);
  };

  const resetPoints = () => {
    setPrefs((prev) => ({ ...prev, points: IN_SHOW.points }));
    setSelectedPoint(IN_SHOW.points[0]?.name ?? null);
    setPicking(false);
    setNotice("已恢复清单默认通用点位");
  };

  const failures = Object.values(failed);
  const currentPos = geometry.inPosition;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="内观对齐"
        description="对照 200×260 的 in_show_slot 框摆位：裸模、衣服、武器、时装都能单独调内观；锚点在图片底边中点，X/Y 即该点相对框底中点（prefab 默认 0, 0）的坐标；手/头/脚等通用点位由你指定、跟随显示区且不随装备变。衣服内观自动按装备性别匹配对应裸模作参考；武器与时装沿用顶栏指定的参考裸模；改完点「保存全部」落库。"
      />

      {/* 顶部：资源根 + 基准 + 保存 */}
      <Card dense>
        <div className="flex flex-wrap items-end gap-2">
        <Field label="资源根（指向游戏站的 resources）">
          <div className="w-64">
            <Input
              value={prefs.resRoot}
              onChange={(event) => setPrefs((prev) => ({ ...prev, resRoot: event.target.value }))}
              placeholder="/game-resources"
            />
          </div>
        </Field>
        <Field width="w-44" label="内观锚点">
          <div className="rounded-lg border border-line-strong bg-surface-2/70 px-3 py-2 text-sm text-ink-3">
            底边中点 (0.5, 0)
          </div>
        </Field>
        <Field width="w-56" label="参考裸模（武器 / 时装；衣服自动分男女）">
          <select
            value={prefs.baseRoleId}
            onChange={(event) => setPrefs((prev) => ({ ...prev, baseRoleId: event.target.value }))}
            className="w-full rounded-lg border border-line-strong bg-surface-2 px-3 py-2 text-sm text-ink-2"
          >
            {itemsByKind.role.map((item) => (
              <option key={item.id} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-5">
            已保存 {Object.keys(saved).length} 件 · 调过 {dirtyCount} / {allItems.length}
            {unsavedIds.length ? <span className="ml-1 text-warn">· {unsavedIds.length} 件未保存</span> : null}
          </span>
          <Button variant="primary" onClick={saveAll} loading={Boolean(pending)} disabled={!unsavedIds.length || loadingSaved}>
            {`保存全部${unsavedIds.length ? `（${unsavedIds.length}）` : ""}`}
          </Button>
          <Button variant="outline" onClick={reloadSaved} disabled={loadingSaved || Boolean(pending)}>
            重新读取
          </Button>
        </div>
        </div>
      </Card>

      {savedError ? (
        <div className="flex items-start gap-3 rounded-xl border border-ember/40 bg-ember/10 px-4 py-3 text-xs text-ember-hi">
          <span className="flex-1">{savedError}</span>
          <button className="shrink-0 underline" onClick={clearError}>
            知道了
          </button>
        </div>
      ) : null}

      {library.error ? (
        <div className="flex items-start gap-3 rounded-xl border border-ember/40 bg-ember/10 px-4 py-3 text-xs text-ember-hi">
          <span className="flex-1">{library.error}</span>
          <button className="shrink-0 underline" onClick={library.reload}>
            重试
          </button>
        </div>
      ) : null}

      {loadingSaved || library.loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-2/40 px-4 py-2 text-xs text-ink-4">
          <Spinner className="h-3 w-3" />
          {loadingSaved ? "正在读取服务端已保存的内观几何…" : "正在读取装备清单…"}
        </div>
      ) : null}

      {failures.length ? (
        <div className="rounded-xl border border-ember/40 bg-ember/10 px-4 py-3 text-xs text-ember-hi">
          {failures.slice(0, 3).map((message) => (
            <div key={message}>{message}</div>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 xl:flex-row">
        {/* 左栏：条目 */}
        <aside className="w-full shrink-0 xl:w-52">
          <Card>
            <div className="mb-2 flex gap-1">
              {(["role", "cloth", "weapon", "fashion"] as Kind[]).map((value) => (
                <button
                  key={value}
                  onClick={() => {
                    setKind(value);
                    const first = itemsByKind[value][0];
                    if (first) setActiveId(first.id);
                  }}
                  className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                    kind === value ? "bg-gold text-surface-0" : "bg-surface-4/60 text-ink-3 hover:bg-surface-4"
                  }`}
                >
                  {KIND_LABELS[value]}
                </button>
              ))}
            </div>
            <Input placeholder="搜索名称 / key" value={search} onChange={(event) => setSearch(event.target.value)} />
            <div className="mt-2 max-h-[560px] overflow-auto">
              {items.length === 0 ? (
                <p className="px-2 py-3 text-xs leading-relaxed text-ink-4">
                  {library.loading || (kind === "fashion" && fashions.loading)
                    ? "正在读取清单…"
                    : kind === "fashion"
                      ? "时装库里还没有带内观素材的时装 —— 先去「时装配置」填上内观图集，回来就能调。"
                      : `装备库里还没有带内观素材的${KIND_LABELS[kind]} —— 先去「装备管理」填上内观图集，回来就能调。`}
                </p>
              ) : null}
              {visibleItems.map((item) => {
                const base = saved[item.id] ?? item.base;
                const geo = drafts[item.id] ?? base;
                const active = item.id === activeItem.id;
                const dirtyLocal = isDirty(geo, base);
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveId(item.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                      active ? "bg-gold/20 text-gold-hi" : "text-ink-3 hover:bg-surface-4/60"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                      <span className="ml-1 text-ink-5">{item.key}</span>
                    </span>
                    {missing.has(item.inPath) ? <span className="text-warn">缺素材</span> : null}
                    {dirtyLocal ? <span className="text-warn" title="有未保存的改动">●</span> : null}
                    {isDirty(geo, item.base) ? <span className="text-jade">调过</span> : null}
                  </button>
                );
              })}
            </div>
          </Card>
        </aside>

        {/* 中间：弹窗视图 */}
        <div className="min-w-0 flex-1">
          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-ink-4">
              <span className="font-medium text-ink-2">
                {KIND_LABELS[activeItem.kind]} · {activeItem.label}
              </span>
              <span className="text-ink-5">{activeItem.inPath}</span>
              {baseLayer ? (
                <span className="rounded bg-jade/10 px-1.5 py-0.5 text-jade-hi">
                  {`参考裸模：${baseRole?.label ?? "—"}（${matchedRole ? "按装备性别自动匹配" : "手动默认"}）`}
                </span>
              ) : null}
              {!itemAtlas ? (
                <span className="flex items-center gap-1 text-warn">
                  <Spinner className="h-3 w-3" /> 素材加载中
                </span>
              ) : null}
              <span className="ml-auto">
                {picking && selectedPoint ? (
                  <span className="text-warn">点击画布指定「{selectedPoint}」点位（Esc 取消）</span>
                ) : (
                  "拖动物品或点位十字 / 方向键微调 / 滚轮改缩放 / [ ] 切件"
                )}
              </span>
            </div>
            <div ref={wrapRef} className="w-full">
              <canvas
                ref={canvasRef}
                className={`block w-full touch-none rounded-xl bg-surface-0 ${picking ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onWheel={onWheel}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-5">
              {(["displayRect", "solid", "points", "origin"] as (keyof InGuides)[]).map((key) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prefs.guides[key]}
                    onChange={(event) => setPrefs((prev) => ({ ...prev, guides: { ...prev.guides, [key]: event.target.checked } }))}
                  />
                  {{
                    displayRect: "客户端显示区（200×260）",
                    solid: "轮廓框",
                    points: "通用点位（手/头/脚等）",
                    origin: "框底原点与锚点",
                  }[key]}
                </label>
              ))}
            </div>
          </Card>
        </div>

        {/* 右栏：当前装备数值 + 通用点位 */}
        <aside className="flex w-full shrink-0 flex-col gap-3 xl:w-64">
          <Card>
            <div className="mb-3 text-sm font-semibold text-ink-1">
              {KIND_LABELS[activeItem.kind]} · {activeItem.label}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="X">
                <Input
                  aria-label="内观X"
                  type="number"
                  step="0.1"
                  value={currentPos[0]}
                  onChange={(event) =>
                    patchUserGeometry((current) => ({ ...current, inPosition: [Number(event.target.value) || 0, current.inPosition[1]] }))
                  }
                />
              </Field>
              <Field label="Y">
                <Input
                  aria-label="内观Y"
                  type="number"
                  step="0.1"
                  value={currentPos[1]}
                  onChange={(event) =>
                    patchUserGeometry((current) => ({ ...current, inPosition: [current.inPosition[0], Number(event.target.value) || 0] }))
                  }
                />
              </Field>
              <Field label="缩放 X">
                <Input
                  aria-label="内观缩放X"
                  type="number"
                  step="0.02"
                  value={geometry.inScaleX}
                  onChange={(event) =>
                    patchUserGeometry((current) => ({ ...current, inScaleX: Math.max(0.05, Number(event.target.value) || 1) }))
                  }
                />
              </Field>
              <Field label="缩放 Y">
                <Input
                  aria-label="内观缩放Y"
                  type="number"
                  step="0.02"
                  value={geometry.inScaleY}
                  onChange={(event) =>
                    patchUserGeometry((current) => ({ ...current, inScaleY: Math.max(0.05, Number(event.target.value) || 1) }))
                  }
                />
              </Field>
            </div>

            <div className="mt-2 text-[11px] leading-relaxed text-ink-5">
              X / Y = 图片底边中点锚点相对 200×260 框底中点（in_show_slot 锚点 0.5, 0）的坐标（prefab 默认 0, 0）。手 / 头 / 脚等通用点位在下方单独指定。
            </div>

            {activeItem.kind === "weapon" ? (
              <label className="mt-3 flex items-start gap-2 rounded-lg bg-surface-4/40 p-2 text-xs text-ink-3">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={geometry.manual}
                  onChange={(event) => patchGeometry((current) => ({ ...current, manual: event.target.checked }))}
                />
                <span>
                  使用手调的绝对位置
                  <span className="block text-ink-5">
                    拖动 / 改数值会自动勾上。没勾时客户端按当前衣服的内容 bbox 自动算 —— 这里的位置不生效（保存也会按手调存）。
                  </span>
                  <span className="block text-ink-5">
                    想彻底回到自动算：用「还原本件」删掉这行，别只把勾去掉。
                  </span>
                </span>
              </label>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" onClick={saveActive} loading={pending === activeItem.id} disabled={Boolean(pending) || loadingSaved}>
                保存本件{unsaved ? " ●" : ""}
              </Button>
              {activeItem.kind !== "weapon" ? (
                <Button variant="outline" onClick={dropToSlotBottom}>
                  落到框底中点
                </Button>
              ) : (
                <Button variant="outline" onClick={fitToBaseRole}>
                  按裸模给初值
                </Button>
              )}
              <Button variant="outline" onClick={resetItem} disabled={Boolean(pending) || loadingSaved}>
                还原本件
              </Button>
            </div>

            <div className="mt-2 text-[11px] leading-relaxed text-ink-5">
              {unsaved ? "有未保存的改动 —— 按「保存本件」才写进服务端。" : "已与服务端一致；改动会实时存浏览器，刷新不丢。"}
            </div>

            {notice ? <div className="mt-3 rounded-lg bg-jade/10 px-2 py-1.5 text-[11px] text-jade-hi">{notice}</div> : null}
          </Card>

          <Card>
            <div className="mb-1 text-sm font-semibold text-ink-1">通用点位</div>
            <div className="mb-3 text-[11px] leading-relaxed text-ink-5">
              手 / 头 / 脚等由你指定，全局通用、不按衣服显示；坐标跟随 200×260 客户端显示区。拖画布十字，或点「指定」后点画布任意处即可。
            </div>
            <div className="flex flex-col gap-2">
              {workbenchPoints.map((point) => (
                <div
                  key={point.name}
                  className={`rounded-lg border p-2 ${selectedPoint === point.name ? "border-gold/60 bg-gold/5" : "border-line bg-surface-2/50"}`}
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label={`点位名称-${point.name}`}
                      value={point.name}
                      onChange={(event) => renamePoint(point.name, event.target.value)}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      variant={picking && selectedPoint === point.name ? "primary" : "outline"}
                      size="xs"
                      onClick={() => {
                        setSelectedPoint(point.name);
                        setPicking((prev) => !(prev && selectedPoint === point.name));
                      }}
                    >
                      指定
                    </Button>
                    <Button variant="outline" size="xs" onClick={() => removePoint(point.name)} title="删除点位">
                      ×
                    </Button>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    <Input
                      aria-label={`${point.name}点位X`}
                      type="number"
                      step="0.1"
                      value={point.pos[0]}
                      onChange={(event) => setPointAt(point.name, [Number(event.target.value) || 0, point.pos[1]])}
                    />
                    <Input
                      aria-label={`${point.name}点位Y`}
                      type="number"
                      step="0.1"
                      value={point.pos[1]}
                      onChange={(event) => setPointAt(point.name, [point.pos[0], Number(event.target.value) || 0])}
                    />
                  </div>
                </div>
              ))}
              {workbenchPoints.length === 0 ? (
                <div className="text-[11px] text-ink-5">还没有点位，在下方新增一个（如 手 / 头 / 脚）。</div>
              ) : null}
            </div>
            <div className="mt-3 flex gap-1.5">
              <Input
                aria-label="新点位名称"
                placeholder="点位名，如 脚 / 肩"
                value={newPointName}
                onChange={(event) => setNewPointName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addPoint();
                }}
              />
              <Button size="xs" variant="outline" onClick={addPoint}>
                新增
              </Button>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11px] text-ink-5">共 {workbenchPoints.length} 个点位</span>
              <Button size="xs" variant="outline" onClick={resetPoints}>
                恢复默认
              </Button>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
