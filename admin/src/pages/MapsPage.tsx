import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { hasPermission } from "../store/session";
import { PERMISSION } from "../api";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { FilterBar } from "../components/FilterBar";
import { Badge, Button, Card, EmptyState, Field as FormField, Input, Select, Spinner } from "../components/ui";
import { gameResUrl } from "../components/GameImage";
import { mapsApi, mapPreview, refreshMapCatalog } from "../api";
import type { CreateMap, MapInitial, MapResourceItem, MapSummary, MapTypeGroup } from "../api";
import { toastSuccess } from "../store/toast";

/** 类型徽标的 tone（安全 = 中性 / 野外 = 主色 / Boss = 注意；#1435 三类型） */
function typeBadgeTone(type: string): "muted" | "gold" | "warn" {
  if (type === "0") return "muted";
  if (type === "2") return "warn";
  return "gold";
}

/**
 * 列表筛选（#1179）：清单全量在前端，纯客户端过滤、输入即生效。
 * 有 / 无 三态字段用 "yes" / "no" / "all"，与下拉选项一一对应。
 */
interface MapFilters {
  /** 名称 / id 模糊匹配（空 = 不过滤） */
  keyword: string;
  /** 类型码；"all" = 全部 */
  type: string;
  /** 进入门槛：none 无门槛 / level 等级 / all（#1177 后只剩等级一项门槛） */
  gate: "all" | "none" | "level";
  spawn: "all" | "yes" | "no";
  npc: "all" | "yes" | "no";
  revive: "all" | "yes" | "no";
  collision: "all" | "yes" | "no";
  /** 是否出现在传送 NPC 的传送弹窗（读 MapSummary.allowTeleport） */
  teleport: "all" | "yes" | "no";
}

const EMPTY_FILTERS: MapFilters = { keyword: "", type: "all", gate: "all", spawn: "all", npc: "all", revive: "all", collision: "all", teleport: "all" };

/** 有 / 无 两态下拉的公共选项（刷怪区 / NPC / 复活点 / 碰撞盒四列共用） */
const HAS_OPTIONS: Array<{ value: MapFilters["spawn"]; label: string }> = [
  { value: "all", label: "全部" },
  { value: "yes", label: "有" },
  { value: "no", label: "无" },
];

/** 首屏画多少张卡（#1441：372 张图的预览图一次全画会卡，筛选变化后从头数） */
const PAGE_STEP = 40;

/**
 * 地图管理 · 列表页（#1441 卡片化改版）
 *
 * 每张地图一张卡（预览图 + 名称 + 类型徽章 + 门槛与计数），点卡片进二级页
 * `/maps/:id`（玩法配置 + 画布工作台，见 `MapDetailPage`）。这一页只负责「挑一张图」：
 * 筛选全在前端（#1179 清单全量下发），新建 / 删除也在这里（都不需要先加载某张图）。
 *
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     筛选无结果：EmptyState
 *   filled    卡片网格：预览图、类型徽章、计数齐全
 */
export function MapsPage() {
  const navigate = useNavigate();
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [creating, setCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState<CreateMap>({ id: "", label: "", type: "0", level: 0, tmxId: "" });
  /** map 目录可选资源清单（#1446：TMX / 预览图下拉的数据源，打开弹窗时现扫） */
  const [tmxOptions, setTmxOptions] = useState<MapResourceItem[]>([]);
  const [deleting, setDeleting] = useState<MapSummary | null>(null);
  const [list, setList] = useState<MapSummary[]>([]);
  const [types, setTypes] = useState<MapTypeGroup[]>([]);
  /**
   * 新角色落地地图（#1449）
   *
   * `initial` 是服务端当前生效值（没设置过时是兜底的 0 号图，`configured=false`）；
   * `initialDraft` 是下拉里正在选的那一项，点保存才写库。两者分开是因为
   * 「切换落地图」不是筛选那种无副作用的事 —— 它决定下一个新号建在哪。
   */
  const [initial, setInitial] = useState<MapInitial | null>(null);
  const [initialDraft, setInitialDraft] = useState("");
  const [savingInitial, setSavingInitial] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<MapFilters>(EMPTY_FILTERS);
  /** 当前画到第几张（「再显示 N 张」的分段渲染，#1441） */
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      // 落地图单独 catch：这条读失败不该把整张地图列表拖成空页
      const [data, initialData] = await Promise.all([mapsApi.list(), mapsApi.initial().catch(() => null)]);
      setList(data.list);
      setTypes(data.types ?? []);
      if (initialData) {
        setInitial(initialData);
        setInitialDraft(initialData.id);
      }
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  /** 筛选变化从头画（不然「再显示」滚到的位置会错位） */
  useEffect(() => {
    setVisibleCount(PAGE_STEP);
  }, [filters]);

  /** 新建：trim 后提交，成功后进新图的详情页（id 撞车 / TMX 不在清单由请求层中文提示，保持弹窗） */
  const submitCreate = async () => {
    if (!createDraft.id.trim() || !createDraft.label.trim() || !createDraft.tmxId) return;
    try {
      const created = await mapsApi.create({
        ...createDraft,
        id: createDraft.id.trim(),
        label: createDraft.label.trim(),
        previewFrom: createDraft.previewFrom || undefined,
      });
      toastSuccess(`地图「${created.id} · ${created.label}」已新建（资源 map/${createDraft.tmxId}/${createDraft.tmxId}，下次进游戏生效）`);
      setCreating(false);
      setCreateDraft({ id: "", label: "", type: "0", level: 0, tmxId: "" });
      await loadList();
      void refreshMapCatalog();
      navigate(`/maps/${encodeURIComponent(created.id)}`);
    } catch {
      /* 保持弹窗打开 */
    }
  };

  /** 删除：有引用服务端 409（中文点名哪类引用），保持确认弹窗打开 */
  const submitDelete = async () => {
    if (!deleting) return;
    try {
      await mapsApi.delete(deleting.id);
      toastSuccess(`地图「${deleting.id} · ${deleting.label}」已删除（客户端 TMX 资源未动）`);
      setDeleting(null);
      await loadList();
      void refreshMapCatalog();
    } catch {
      /* 保持弹窗打开 */
    }
  };

  /**
   * 落地图可选项（#1449）：只列安全图且进入等级 ≤ 1 —— 新角色恒 1 级，
   * 落到有门槛的图上等于「刚建号就进不去」。服务端保存口同样会拦一次，这里先别让人选出来。
   */
  const landingOptions = list.filter((item) => item.type === "0" && item.level <= 1);

  /** 保存落地图：成功后重新拉列表（`isInitial` 徽标跟着变） */
  const saveInitial = async () => {
    if (!initialDraft || initialDraft === initial?.id) return;
    setSavingInitial(true);
    try {
      const saved = await mapsApi.setInitial({ mapId: initialDraft });
      setInitial(saved);
      toastSuccess(`新角色落地地图已改为「${saved.id} · ${saved.label}」—— 下一次建号落在这一张`);
      await loadList();
    } catch {
      /* 错误已由请求层提示，下拉保持原值让人改 */
    } finally {
      setSavingInitial(false);
    }
  };

  /**
   * 筛选后的列表（#1179）。纯前端过滤：清单本来就一次全量下发；
   * 门槛二选一互相独立（level > 0 = 配了等级门槛），与类型筛选可叠加。
   */
  const filteredList = list.filter((item) => {
    const keyword = filters.keyword.trim().toLowerCase();
    if (keyword && !item.label.toLowerCase().includes(keyword) && !item.id.includes(keyword)) return false;
    if (filters.type !== "all" && item.type !== filters.type) return false;
    if (filters.gate === "none" && item.level > 0) return false;
    if (filters.gate === "level" && item.level <= 0) return false;
    if (filters.spawn !== "all" && (item.spawnAreaCount > 0) !== (filters.spawn === "yes")) return false;
    if (filters.npc !== "all" && (item.npcPointCount > 0) !== (filters.npc === "yes")) return false;
    if (filters.revive !== "all" && item.hasRevivePoint !== (filters.revive === "yes")) return false;
    if (filters.collision !== "all" && (item.collisionCount > 0) !== (filters.collision === "yes")) return false;
    if (filters.teleport !== "all" && item.allowTeleport !== (filters.teleport === "yes")) return false;
    return true;
  });

  /** 有条件在生效（决定「清空」按钮与标题里的 `n/m` 计数样式） */
  const filterActive = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);

  /** 一键回到「不筛选」 */
  const clearFilters = () => setFilters(EMPTY_FILTERS);

  /** 有 / 无 三态下拉的统一 onChange（key 限定在五个 has 类字段上） */
  const setHasFilter = (key: "spawn" | "npc" | "revive" | "collision" | "teleport", value: string) =>
    setFilters({ ...filters, [key]: value as MapFilters["spawn"] });

  const visibleList = filteredList.slice(0, visibleCount);
  const hasMore = filteredList.length > visibleCount;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="地图管理"
        description={`玩法配置、刷怪区、NPC、复活点与碰撞盒在每张图的详情页里改，保存即生效；点卡片进入。共 ${list.length} 张。`}
        actions={
          <>
            <Badge tone="gold">可编辑玩法配置</Badge>
            <Button
              disabled={!canWrite}
              onClick={() => {
                setCreateDraft({ id: "", label: "", type: "0", level: 0, tmxId: "" });
                // 清单每次现扫（#1446）：部署侧新放进 map 目录的 TMX 也能立刻被选到
                void mapsApi
                  .resources()
                  .then((data) => setTmxOptions(data.list))
                  .catch(() => setTmxOptions([]));
                setCreating(true);
              }}
            >
              新建地图
            </Button>
            <Button variant="ghost" onClick={() => void loadList()}>
              刷新
            </Button>
          </>
        }
      />

      {/* 新角色落地地图（#1449）：新号建号落点 = 服务端「还没有位置记录只准进这张」的准入闸 */}
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[12px] font-medium tracking-[.06em] text-ink-2">新角色落地地图</span>
          <Select
            className="w-64"
            aria-label="新角色落地地图"
            value={initialDraft}
            disabled={!canWrite || savingInitial || landingOptions.length === 0}
            onChange={(event) => setInitialDraft(event.target.value)}
          >
            {/* 当前值不在可选项里（图被删 / 还不是安全图）时也要显示出来，否则下拉会显示成第一项骗人 */}
            {initialDraft && !landingOptions.some((item) => item.id === initialDraft) ? (
              <option value={initialDraft}>
                {initialDraft} · {initial?.label ?? "当前值"}
              </option>
            ) : null}
            {landingOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id} · {item.label}
              </option>
            ))}
          </Select>
          <Button
            onClick={() => void saveInitial()}
            disabled={!canWrite || savingInitial || !initialDraft || initialDraft === initial?.id}
          >
            {savingInitial ? "保存中…" : "保存"}
          </Button>
          {initial ? (
            initial.configured ? (
              <Badge tone="jade">已设置</Badge>
            ) : (
              <Badge tone="warn">未设置 · 按 {initial.id} 号图兜底</Badge>
            )
          ) : null}
          <span className="ml-auto text-[11.5px] leading-relaxed text-ink-4">
            新号建号落在这里；只列安全图且无等级门槛的图，改完下一次建号生效。
          </span>
        </div>
      </Card>

      {/* 筛选（#1179）：清单全量在前端，输入即过滤，所以没有「查询」按钮，只有清空 */}
      {!loading ? (
        <FilterBar onReset={filterActive ? clearFilters : undefined} hint={`显示 ${filteredList.length}${filterActive ? `/${list.length}` : ""} 张${hasMore ? "，往下翻页加载更多" : ""}`}>
          <FormField width="w-44" label="名称 / id">
            <Input
              value={filters.keyword}
              placeholder="模糊匹配"
              onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
            />
          </FormField>
          <FormField width="w-36" label="类型">
            <Select value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value })}>
              <option value="all">全部</option>
              {types.map((group) => (
                <option key={group.type} value={group.type}>
                  {group.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField width="w-36" label="进入门槛">
            <Select value={filters.gate} onChange={(event) => setFilters({ ...filters, gate: event.target.value as MapFilters["gate"] })}>
              <option value="all">全部</option>
              <option value="none">无门槛</option>
              <option value="level">有等级门槛</option>
            </Select>
          </FormField>
          <FormField width="w-28" label="传送展示">
            <Select value={filters.teleport} onChange={(event) => setHasFilter("teleport", event.target.value)}>
              <option value="all">全部</option>
              <option value="yes">可传送</option>
              <option value="no">不可传送</option>
            </Select>
          </FormField>
          <FormField width="w-28" label="刷怪区">
            <Select value={filters.spawn} onChange={(event) => setHasFilter("spawn", event.target.value)}>
              {HAS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField width="w-28" label="NPC 点位">
            <Select value={filters.npc} onChange={(event) => setHasFilter("npc", event.target.value)}>
              {HAS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField width="w-28" label="复活点">
            <Select value={filters.revive} onChange={(event) => setHasFilter("revive", event.target.value)}>
              {HAS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField width="w-28" label="碰撞盒">
            <Select value={filters.collision} onChange={(event) => setHasFilter("collision", event.target.value)}>
              {HAS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
        </FilterBar>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 py-10 text-xs text-ink-5">
          <Spinner /> 加载地图清单…
        </div>
      ) : filteredList.length === 0 ? (
        <Card>
          <EmptyState title="没有匹配的地图" description="换个筛选条件试试；也可能是清单还没加载出来，点右上「刷新」" />
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {visibleList.map((item) => (
            <MapCard
              key={item.id}
              item={item}
              canWrite={canWrite}
              onOpen={() => navigate(`/maps/${encodeURIComponent(item.id)}`)}
              onDelete={() => setDeleting(item)}
            />
          ))}
        </div>
      )}

      {hasMore ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setVisibleCount((count) => count + PAGE_STEP)}>
            再显示 {Math.min(PAGE_STEP, filteredList.length - visibleCount)} 张（共 {filteredList.length} 张）
          </Button>
        </div>
      ) : null}

      {creating ? (
        <Modal
          open
          title="新建地图配置"
          hint="从资源根 map/ 目录里选一份 TMX：几何与图层从 TMX 即时解析，预览图默认用同目录的 preview.jpg（可另选复制覆盖）。"
          size="md"
          onClose={() => setCreating(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setCreating(false)}>取消</Button>
              <Button onClick={() => void submitCreate()} disabled={!createDraft.id.trim() || !createDraft.label.trim() || !createDraft.tmxId}>
                新建
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="地图 id" hint="唯一；字母 / 数字 / 下划线 / 短横线，1~32 位">
              <Input value={createDraft.id} placeholder="如 0-2" onChange={(event) => setCreateDraft({ ...createDraft, id: event.target.value })} />
            </FormField>
            <FormField label="地图名称">
              <Input value={createDraft.label} maxLength={24} placeholder="如 新手村·修行" onChange={(event) => setCreateDraft({ ...createDraft, label: event.target.value })} />
            </FormField>
            <FormField label="类型">
              <Select value={createDraft.type} onChange={(event) => setCreateDraft({ ...createDraft, type: event.target.value as CreateMap["type"] })}>
                {types.map((type) => (
                  <option key={type.type} value={type.type}>{type.label}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="进入等级（0 = 不限）">
              {/* 上限与服务端 MAP_ENTER_LIMITS.level.max 同值（#2101 起 700：登月阁末层 601） */}
              <Input type="number" min={0} max={700} value={createDraft.level} onChange={(event) => setCreateDraft({ ...createDraft, level: Number(event.target.value) })} />
            </FormField>
            <FormField label="地图 TMX 文件（map/ 目录）" hint="清单来自服务端扫描 map/ 目录，只列带 <id>.tmx 的目录；几何 / 图层从 TMX 即时解析">
              <Select value={createDraft.tmxId} onChange={(event) => setCreateDraft({ ...createDraft, tmxId: event.target.value })}>
                <option value="">请选择</option>
                {tmxOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.id}（{item.width}×{item.height}px{item.hasPreview ? " · 有预览图" : " · 无预览图"}）
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="地图预览图（map/ 目录）" hint="不选 = 跟随 TMX 目录自带的 preview.jpg；另选则把那一份复制过来覆盖（影响共用目录的派生图）">
              <Select value={createDraft.previewFrom ?? ""} onChange={(event) => setCreateDraft({ ...createDraft, previewFrom: event.target.value || undefined })}>
                <option value="">跟随 TMX 目录</option>
                {tmxOptions
                  .filter((item) => item.hasPreview)
                  .map((item) => (
                    <option key={item.id} value={item.id}>{item.id} / preview.jpg</option>
                  ))}
              </Select>
            </FormField>
          </div>
          <p className="mt-2 text-[11px] text-ink-5">
            新图不带复活点、刷怪区与 NPC 点位 —— 建好后在它的详情页画布上单独配。TMX / 预览图清单为空时，先确认部署侧把地图资源放进了 map/ 目录。
          </p>
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          open
          title="删除地图配置"
          hint="只删库里的地图行，客户端 TMX / 底图 / 预览图资源不动（要动资源得重新打包客户端）。"
          size="sm"
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setDeleting(null)}>取消</Button>
              <Button variant="danger" onClick={() => void submitDelete()}>确认删除</Button>
            </>
          }
        >
          <p className="text-sm text-ink-2">
            确认删除地图「{deleting.id} · {deleting.label}」？有刷怪区 / NPC 点位 / 碰撞盒 / 副本 / 派生图等引用时会被服务端拒绝（提示先去对应页清理）；此操作不可撤销。
          </p>
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * 一张地图卡（#1441）：预览图 + 名称 + 类型徽章 + 门槛与计数。
 *
 * 预览图走 `gameResUrl(mapPreview(item.src), "jpg")` 同源口径（与 `MapCanvas` / `MapMonitor`
 * 同一个来源）：目录取接口下发的 `src` 而不是卡片上的 id（#1493，派生图 id `00001` / 目录 `40`），
 * `loading="lazy"` + 分段渲染扛 372 张的量。
 */
function MapCard({
  item,
  canWrite,
  onOpen,
  onDelete,
}: {
  item: MapSummary;
  canWrite: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-surface-2/40 transition hover:border-line-strong">
      <button type="button" onClick={onOpen} className="block w-full text-left" title={`进入「${item.label || item.id}」的编辑页`}>
        <div className="h-28 w-full bg-surface-0/60">
          <img
            src={gameResUrl(mapPreview(item.src), "jpg")}
            alt=""
            loading="lazy"
            className="h-full w-full object-contain"
          />
        </div>
        <div className="px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm text-ink-1">{item.label || `（未命名 #${item.id}）`}</span>
            <span className="legend-num shrink-0 text-xs text-ink-5">#{item.id}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={typeBadgeTone(item.type)}>{item.typeLabel}</Badge>
            {/* 落地图徽标（#1449）：一眼看出新号会从哪张图开始 */}
            {item.isInitial ? <Badge tone="jade">新角色落地</Badge> : null}
            <span className="legend-num text-[11px] text-ink-4">{item.level > 0 ? `Lv.${item.level}` : "无门槛"}</span>
            <span className="text-[11px] text-ink-5">
              {item.cols}×{item.rows}
            </span>
            {/* 有无小标签（#1565）：与复活点同款（同字号、同一行），只换颜色 ——
                372 张卡的网格里，下面那行灰字计数扫不动「哪张配了怪 / 哪张有墙」。
                颜色跟画布走：刷怪区金、碰撞盒火，复活点玉（既有）。 */}
            {item.spawnAreaCount > 0 ? <span className="text-[11px] text-gold/70">刷怪区</span> : null}
            {item.collisionCount > 0 ? <span className="text-[11px] text-ember-hi/70">碰撞盒</span> : null}
            {item.hasRevivePoint ? <span className="text-[11px] text-jade/70">复活点</span> : null}
            {/* 传送弹窗可见（与上面同款小标签）；只标显示的，隐藏的不打标以免满屏灰字 */}
            {item.allowTeleport ? <span className="text-[11px] text-ink-3/70">可传送</span> : null}
          </div>
          <div className="mt-1 text-[11px] text-ink-5">
            刷怪区 {item.spawnAreaCount} · NPC {item.npcPointCount} · 碰撞 {item.collisionCount}
          </div>
        </div>
      </button>
      {/* 删除只删库里的配置行，客户端 TMX 资源不动（#1401）；有引用服务端 409 中文提示 */}
      <button
        type="button"
        aria-label={`删除地图 ${item.id}`}
        title="只删库里的配置行，客户端地图资源不动；有引用会提示先清理"
        disabled={!canWrite}
        onClick={onDelete}
        className="absolute right-1.5 top-1.5 rounded bg-surface-0/70 px-1.5 py-0.5 text-[11px] text-ink-4 transition hover:bg-ember/10 hover:text-ember disabled:cursor-not-allowed disabled:opacity-40"
      >
        删
      </button>
    </div>
  );
}
