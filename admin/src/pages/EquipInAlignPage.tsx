import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { PageHeader } from "../components/PageHeader";
import { Button, Card, Field, Input, Spinner } from "../components/ui";
import catalogJson from "../data/equip-align.catalog.json";
import type { Atlas } from "./equipAlign/atlas";
import { firstFrameName, measureSolid } from "./equipAlign/atlas";
import { loadInAtlas, probeInAtlas } from "./equipAlign/assets";
import { useLibraryEquipments } from "./equipAlign/equipment-source";
import { useLibraryFashions } from "./equipAlign/fashion-source";
import type { InGeometry, InItem, Vec2 } from "./equipAlignIn/model";
import {
  boxToScreen,
  contentBox,
  fitWeaponToBody,
  handAnchorOf,
  isDirty,
  itemsFromCatalog,
  itemsFromFashions,
  nudge as nudgeGeometry,
  round2,
  scaleBy,
  snapFeetToPlate,
  viewOfBackground,
} from "./equipAlignIn/model";
import type { InGuides, InLayer } from "./equipAlignIn/render";
import { drawInShow, layerSolid } from "./equipAlignIn/render";
import { useInAlignStore } from "./equipAlignIn/saved";
import { makeAlignWorkbenchActions } from "./equipAlign/workbench-actions";

/**
 * 内观对齐工作台（#523）
 *
 * ===========================================================================
 * 这个页面解决什么
 * ===========================================================================
 * 角色信息弹窗里的那套内观（衣服 + 武器站在圆盘上）只有两种摆法，都不准：
 * 衣服的 `inPosition` 是手写常量（画布 212×375 ~ 420×420，写死一个值只能对上一件）；
 * 武器的 `inPosition` 干脆是死字段 —— `RoleInShowView` 每次按**当前穿的衣服**现算，
 * 换件衣服武器就换落点。
 *
 * 所以这里把判断权交回人眼，并且**规定了两个基准**（这是用户定的，不是实现挑的）：
 * - **衣服对着圆盘调**：底图就是弹窗背景（`ui/common/personal-information-bg`），圆盘中心
 *   就是「脚该踩的地方」；
 * - **武器对着第一件衣服调**：参照系固定为清单里的第一件衣服（`inShow.baseClothKey`），
 *   19 把武器共用同一个参照，不跟当前选中的衣服漂 —— 这样运行时它们才不会跟着换装跳动。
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
  background: { image: string; position: Vec2; size: [number, number] };
  plate: { center: Vec2; radius: number };
  /** 客户端 RoleInfoDialog.prefab 的 in_show_slot：内观实际显示区域（弹窗坐标） */
  displayRect?: { center: Vec2; size: [number, number] };
  /**
   * 参照衣服的 key（#1614 起可能为空）
   *
   * 库里的装备 id 由管理端决定（`clothes_00001`），静态清单里写死的 key 自然悬空 ——
   * 空串 / 找不到时退「第一件有内观素材的衣服」，与 `baseCloth` 的兜底同一条。
   */
  baseClothKey: string;
}

/** 静态清单只留客户端常量（#1614：衣服 / 武器的清单与出厂几何改读 `equipments` 表） */
interface Catalog {
  generatedBy: string;
  directions: string[];
  inShow: CatalogInShow;
}

const CATALOG = catalogJson as unknown as Catalog;
const IN_SHOW = CATALOG.inShow;

/**
 * 视图外扩：视图按底座（清单 `inShow.background`）外扩这么多的边距取景。
 *
 * 底座有两种形态（静态清单 `inShow` 里写死，页面不自算；生成器已不存在，见 #1614）：
 * - 立绘视口（#1089 时代）：216×396 那会儿取 64 是为了圆盘（半径 90、圆心在视口底沿
 *   之下 31.5）不被裁出画布；
 * - 弹窗全幅（#1231 起客户端移除立绘视口 / 背景板，#1272 起清单缺失时退化为
 *   `roleInfoDialogLayout.size`，660×520）：圆盘本来就在窗内，64 纯粹留个呼吸边。
 */
const IN_VIEW_MARGIN = 64;

/**
 * 条目：衣服与武器的 `manual` 缺省值不同（衣服恒为绝对位置，武器出厂是「自动算」），
 * 所以分两次生成，不能一次生成后按 kind 改。
 *
 * 数据源是 `equipments` 表（#1614）：`itemsFromCatalog` 会滤掉 `in` 为空的条目 ——
 * 没有内观素材的装备本来就摆不上圆盘，不该出现在列表里。构造挪进组件（清单是异步来的）。
 */

const KIND_LABELS = { cloth: "衣服", weapon: "武器", fashion: "时装" } as const;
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
  background: true,
  plate: true,
  displayRect: true,
  canvas: false,
  content: false,
  solid: true,
  hands: true,
  origin: false,
};

interface Prefs {
  resRoot: string;
  guides: InGuides;
}

const DEFAULT_PREFS: Prefs = { resRoot: "/game-resources", guides: DEFAULT_GUIDES };

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch {
    return fallback;
  }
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
        const task = loadInAtlas(resRoot, inPath)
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

/** 弹窗背景图（一张大图，单独缓存；路径拼法与内观图集一致） */
function useBackgroundImage(resRoot: string, image: string): HTMLImageElement | null {
  const url = image ? `${resRoot.replace(/\/+$/, "")}/${image.replace(/^\/+/, "")}.png` : "";
  const [loaded, setLoaded] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setLoaded({ url, image: img });
    };
    img.onerror = () => {
      if (!cancelled) setLoaded(null);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);
  return loaded && loaded.url === url ? loaded.image : null;
}

export function EquipInAlignPage() {
  const [prefs, setPrefs] = useState<Prefs>(() => readJson(PREFS_KEY, DEFAULT_PREFS));
  const [drafts, setDrafts] = useState<Record<string, InGeometry>>(() => readJson(DRAFT_KEY, {} as Record<string, InGeometry>));
  const [kind, setKind] = useState<Kind>("cloth");
  const [activeId, setActiveId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");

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
  const backgroundImage = useBackgroundImage(prefs.resRoot, IN_SHOW.background.image);

  /**
   * 清单来自 `equipments` 表（#1614）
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
      cloth: built.clothes,
      weapon: builtWeapons.weapons,
      fashion: itemsFromFashions(fashions.items),
    };
  }, [library.items, fashions.items]);
  const allItems = useMemo(
    () => [...itemsByKind.cloth, ...itemsByKind.weapon, ...itemsByKind.fashion],
    [itemsByKind],
  );

  /** 参照衣服：先按 `inShow.baseClothKey` 找，找不到退「第一件有内观素材的衣服」 */
  const baseCloth = useMemo(
    () => itemsByKind.cloth.find((item) => item.key === IN_SHOW.baseClothKey) ?? itemsByKind.cloth[0] ?? null,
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
        if (!(await probeInAtlas(prefs.resRoot, inPath))) gone.push(inPath);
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

  /** 基线：服务端存过就用服务端的，否则用库里的出厂几何 */
  const baseOf = useCallback((item: InItem): InGeometry => saved[item.id] ?? item.base, [saved]);

  const geometry = drafts[activeItem.id] ?? baseOf(activeItem);
  const unsaved = isDirty(geometry, baseOf(activeItem));

  const baseGeometry = baseCloth ? drafts[baseCloth.id] ?? baseOf(baseCloth) : null;
  const itemAtlas = request(activeItem.inPath);
  const baseAtlas = baseCloth ? request(baseCloth.inPath) : null;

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
  const drag = useRef<{ startX: number; startY: number; pos: Vec2 } | null>(null);

  useLayoutEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);

  const view = useMemo(() => viewOfBackground(IN_SHOW.background, IN_VIEW_MARGIN), []);
  /** 1 游戏单位 = 多少像素（视图宽度铺满容器） */
  const k = width / view.width;
  const canvasHeight = view.height * k;

  const itemFrameName = useMemo(() => (itemAtlas ? firstFrameName(itemAtlas) : ""), [itemAtlas]);
  const baseFrameName = useMemo(() => (baseAtlas ? firstFrameName(baseAtlas) : ""), [baseAtlas]);

  const itemLayer: InLayer | null = useMemo(
    () => (itemAtlas && itemFrameName ? { atlas: itemAtlas, frameName: itemFrameName, geometry } : null),
    [itemAtlas, itemFrameName, geometry],
  );
  const baseLayer: InLayer | null = useMemo(
    () =>
      activeItem.kind === "weapon" && baseAtlas && baseFrameName && baseGeometry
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
      backgroundImage,
      background: IN_SHOW.background,
      plate: IN_SHOW.plate,
      displayRect: IN_SHOW.displayRect ?? null,
      guides: prefs.guides,
      base: baseLayer,
      item: itemLayer,
    });
  }, [width, canvasHeight, view, k, backgroundImage, prefs.guides, baseLayer, itemLayer, version]);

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
    const point = localPoint(event);
    const content = itemContentRect;
    if (!content) return;
    const inside = point[0] >= content.x && point[0] <= content.x + content.w && point[1] >= content.y && point[1] <= content.y + content.h;
    if (!inside) return;
    drag.current = { startX: point[0], startY: point[1], pos: [geometry.inPosition[0], geometry.inPosition[1]] };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = drag.current;
    if (!active) return;
    const point = localPoint(event);
    const dx = (point[0] - active.startX) / k;
    const dy = (point[1] - active.startY) / k;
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

  /** 衣服：把可见轮廓的底边中点按到圆盘中心（换素材 / 改缩放后按一下，比手算靠谱） */
  const snapToPlate = () => {
    if (!itemLayer) return;
    const solid = layerSolid(itemLayer);
    if (!solid) {
      setNotice("量不到轮廓（素材缺帧？）");
      return;
    }
    patchGeometry((current) => {
      const box = layerSolid({ ...itemLayer, geometry: current });
      return box ? snapFeetToPlate(current, box, IN_SHOW.plate.center) : current;
    });
    setNotice("已把轮廓底边按到圆盘中心，再微调到顺眼");
  };

  /**
   * 武器：按**第一件衣服**的轮廓给一个初值（缩放到它高度的 1.15 倍、贴到左手位）
   *
   * 与客户端 `placeInShowWeapon` 同口径，但用轮廓而不是裁剪框（影子不参与）。
   * 这是「对着第一件衣服调」的起点，剩下的靠人眼收；同时把 `manual` 打开 ——
   * 不打开的话运行时还是自动算，这三步就白调了。
   */
  const fitToBaseCloth = () => {
    if (!itemAtlas || !itemFrameName) return;
    const frame = itemAtlas.frames.get(itemFrameName);
    const solid = measureSolid(itemAtlas, itemFrameName);
    if (!frame || !solid) {
      setNotice("量不到武器轮廓（素材缺帧？）");
      return;
    }
    if (!baseLayer) {
      setNotice("没有参照衣服（清单里第一件衣服缺内观素材），先补素材");
      return;
    }
    const bodySolid = layerSolid(baseLayer);
    if (!bodySolid) {
      setNotice("量不到参照衣服的轮廓（素材缺帧？）");
      return;
    }
    const fitted = fitWeaponToBody(bodySolid, frame, solid, true);
    patchGeometry((current) => ({ ...current, ...fitted, manual: true }));
    setNotice("已按第一件衣服给出初值（并打开手调），再微调到顺眼");
  };

  /** 当前对象的轮廓底边相对圆盘中心的偏移（正 = 悬空，负 = 陷进盘里） */
  const feetDelta = useMemo(() => {
    if (!itemLayer) return null;
    const solid = layerSolid(itemLayer);
    return solid ? solid.cy - solid.h / 2 - IN_SHOW.plate.center[1] : null;
  }, [itemLayer]);

  const handPoint = useMemo(() => {
    const layer = baseLayer ?? itemLayer;
    if (!layer) return null;
    const solid = layerSolid(layer);
    return solid ? handAnchorOf(solid, true) : null;
  }, [baseLayer, itemLayer]);

  const failures = Object.values(failed);
  const currentPos = geometry.inPosition;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="内观对齐"
        description="弹窗里的圆盘与角色：衣服对圆盘、武器对第一件衣服。左侧挑条目，中间看点位。改完点「保存全部」落库。"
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
        <Field width="w-40" label="衣服基准">
          <div className="rounded-lg border border-line-strong bg-surface-2/70 px-3 py-2 text-sm text-ink-3">
            弹窗圆盘（背景图）
          </div>
        </Field>
        <Field width="w-40" label="武器基准">
          <div className="rounded-lg border border-line-strong bg-surface-2/70 px-3 py-2 text-sm text-ink-3">
            第一件衣服 · {baseCloth ? baseCloth.label : "（缺素材）"}
          </div>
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
              {(["cloth", "weapon", "fashion"] as Kind[]).map((value) => (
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
              {!itemAtlas ? (
                <span className="flex items-center gap-1 text-warn">
                  <Spinner className="h-3 w-3" /> 素材加载中
                </span>
              ) : null}
              <span className="ml-auto">拖动 / 方向键微调 / 滚轮改缩放 / [ ] 切件</span>
            </div>
            <div ref={wrapRef} className="w-full">
              <canvas
                ref={canvasRef}
                className="block w-full cursor-grab touch-none rounded-xl bg-surface-0 active:cursor-grabbing"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onWheel={onWheel}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-5">
              {(["background", "plate", "displayRect", "canvas", "content", "solid", "hands", "origin"] as (keyof InGuides)[]).map((key) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prefs.guides[key]}
                    onChange={(event) => setPrefs((prev) => ({ ...prev, guides: { ...prev.guides, [key]: event.target.checked } }))}
                  />
                  {{
                    background: "背景 / 圆盘图",
                    plate: "圆盘参考",
                    displayRect: "客户端显示区",
                    canvas: "画布框",
                    content: "裁剪框",
                    solid: "轮廓框",
                    hands: "手位",
                    origin: "弹窗原点",
                  }[key]}
                </label>
              ))}
            </div>
          </Card>
        </div>

        {/* 右栏：数值 */}
        <aside className="w-full shrink-0 xl:w-64">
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
              脚底相对圆盘中心：
              <span className={feetDelta != null && Math.abs(feetDelta) > 2 ? "text-warn" : "text-ink-3"}>
                {feetDelta == null ? "量不到轮廓" : `${feetDelta > 0 ? "+" : ""}${feetDelta.toFixed(1)}`}
              </span>
              {feetDelta != null ? <span className="ml-1">（正 = 悬空、负 = 陷进盘里）</span> : null}
              {handPoint ? <div>手位（参照衣服）：{handPoint[0].toFixed(1)}, {handPoint[1].toFixed(1)}</div> : null}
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
                <Button variant="outline" onClick={snapToPlate}>
                  脚踩圆盘
                </Button>
              ) : (
                <Button variant="outline" onClick={fitToBaseCloth}>
                  按第一件衣服给初值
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
        </aside>
      </div>
    </div>
  );
}
