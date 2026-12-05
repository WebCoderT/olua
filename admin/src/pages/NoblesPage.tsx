import { useCallback, useEffect, useState } from "react";
import { formatTime, noblesApi, PERMISSION, statusesApi, titlesApi } from "../api";
import type { CreateNoble, Noble, NoblePage, Status, Title, UpdateNoble } from "../api";
import { NOBLE_DISCOUNT_MAX, nobleDiscountLabel } from "../../../server/src/common/constants/nobles";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { AssociationField, AssociationMultiField } from "../components/entity/AssociationPicker";
import type { AssociationCandidate, AssociationLoader } from "../components/entity/AssociationPicker";
import { EntityImage } from "../components/entity/EntityImage";
import { effectAssociationLoader, resolveEffectById } from "../components/effect-library";
import { Badge, Button, Card, EmptyState, Field, Input, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 阈值上限（与服务端 `NOBLE_THRESHOLD_MAX` 对齐，只做输入框提示） */
const THRESHOLD_MAX = 1_000_000_000;

/** 单档最多挂的状态数（与服务端 `NOBLE_STATUS_IDS_MAX` 一致；超出前端先拦） */
const STATUS_IDS_MAX = 20;

/** 副标题截短：太长会把关联卡片撑破 */
function brief(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat;
}

/** 称号行 → 关联候选（动画整段循环播，与玩家头顶看到的同源） */
function titleCandidateOf(row: Title): AssociationCandidate {
  return {
    id: String(row.id),
    label: row.label || `称号 #${row.id}`,
    note: brief(row.description),
    image: row.animation ? { frame: row.animation, animate: true } : undefined,
  };
}

/** 称号候选源：服务端翻页 + 关键字（名称 / 描述模糊匹配），不再翻页拉全量填下拉（#1964） */
const titleAssociationLoader: AssociationLoader = async (page, size, keyword) => {
  const result = await titlesApi.list({ page, size, keyword: keyword || undefined });
  return { list: result.list.map(titleCandidateOf), total: result.total };
};

/* ===========================================================================
 * 生效状态候选源（#1968 可视化多选）
 *
 * 贵族档挂的是**角色状态**（owner=role）：弹窗里逐条预览的是它**身上特效**的动画
 * （关联「特效管理」记录，与状态列表「特效」列同源）；没配特效回落状态图标静帧，
 * 都没有才是虚线方块。浏览走服务端翻页 + 关键字；已保存 id 的解析走下面的模块级
 * 全量缓存（角色状态量级小，翻页拉一次就够 —— 与 effect-library 同一套做法）。
 * =========================================================================== */

/** 状态行 → 关联候选（弹窗网格与字段预览共用同一个映射，长得必然一致） */
function statusCandidateOf(row: Status): AssociationCandidate {
  const effect = row.effect;
  return {
    id: row.id,
    label: row.label || `状态 ${row.id}`,
    note: brief([`持续 ${row.duration}s`, effect ? `特效：${effect.name}` : "仅图标"].join(" · ")),
    image: effect?.resource
      ? { frame: effect.resource, animate: true, action: effect.action || "" }
      : row.icon
        ? { icon: row.icon }
        : undefined,
  };
}

/** 状态候选源：服务端翻页 + 关键字（id / 状态名模糊匹配），只出角色状态 */
const statusAssociationLoader: AssociationLoader = async (page, size, keyword) => {
  const result = await statusesApi.list({ owner: "role", page, size, keyword: keyword || undefined });
  return { list: result.list.map(statusCandidateOf), total: result.total };
};

/** 角色状态模块级缓存（失败不缓存：下一次解析自动重拉，能拿到最新记录） */
let statusCache: Status[] | null = null;

/** 翻页拉满角色状态（size=100 是接口上限，超出按 total 继续翻） */
async function fetchAllRoleStatuses(): Promise<Status[]> {
  const rows: Status[] = [];
  for (let page = 1; page <= 100; page += 1) {
    const result = await statusesApi.list({ owner: "role", page, size: 100 });
    rows.push(...result.list);
    if (rows.length >= result.total || result.list.length === 0) return rows;
  }
  return rows;
}

/**
 * 取角色状态清单（模块级缓存；失败不缓存，下一次解析自动重拉，能拿到最新记录）
 *
 * 缓存在本页不主动失效：状态在「状态配置」页改名 / 换图标后，本页刷新一次就按新数据渲染。
 */
async function loadRoleStatuses(): Promise<Status[]> {
  if (!statusCache) statusCache = await fetchAllRoleStatuses();
  return statusCache;
}

/** 把已保存的状态 id 解析回候选（走模块级缓存；查不到 = null，字段照实显示 id 标黄） */
async function resolveStatusById(id: string): Promise<AssociationCandidate | null> {
  const rows = await loadRoleStatuses();
  const row = rows.find((item) => item.id === id);
  return row ? statusCandidateOf(row) : null;
}

/**
 * 列表「生效状态」列：每个状态一枚「图标 + 名称」芯片（#1970）
 *
 * 用户口径：「将能显示的全部显示出来，不要点进编辑页面才能看到」。
 * 名称 / 图标走模块级状态缓存（与编辑弹窗候选预览同一份）；id 查不到照实显示 id。
 * 芯片用**静态图标**不播动画：一行最多 20 枚播放器会把列表拖垮，动画进编辑弹窗看。
 */
function StatusChips({ ids }: { ids: string[] }) {
  const [statuses, setStatuses] = useState<Record<string, Status> | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadRoleStatuses()
      .then((rows) => {
        if (cancelled) return;
        const map: Record<string, Status> = {};
        for (const row of rows) map[row.id] = row;
        setStatuses(map);
      })
      .catch(() => {
        if (!cancelled) setStatuses({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex max-w-[320px] flex-wrap gap-1">
      {ids.length === 0 ? <span className="text-xs text-ink-6">—</span> : null}
      {ids.map((id) => {
        const row = statuses?.[id];
        const label = row?.label || `状态 ${id}`;
        return (
          <span
            key={id}
            title={[`${label}（#${id}）`, row?.effect ? `特效：${row.effect.name}` : ""].filter(Boolean).join("\n")}
            className="flex items-center gap-1 rounded border border-line bg-surface-2/60 px-1.5 py-0.5 text-[10px] text-ink-3"
          >
            {row?.icon ? <GameIcon path={row.icon} alt={label} size={20} zoomable={false} /> : null}
            <span className="max-w-[120px] truncate">{row ? label : `#${id}`}</span>
          </span>
        );
      })}
    </div>
  );
}

/** 弹窗里编辑的字段（新建 / 编辑共用；id 由服务端分配，两边都不填） */
type NobleForm = {
  label: string;
  description: string;
  icon: string;
  threshold: number;
  /** 该档生效的状态 id 清单（勾选即加入，按勾选顺序） */
  statusIds: string[];
  /** 商城折扣倍率（0.9 = 9 折；0 = 不打折；#1957 真实参与结算） */
  discount: number;
  /** 该档自动获得的称号 id（0 = 不配；#1957） */
  titleId: number;
  /** 该档自动获得的特效 id（0 = 不配；#1957） */
  effectId: number;
};

function emptyForm(): NobleForm {
  return { label: "", description: "", icon: "", threshold: 0, statusIds: [], discount: 0, titleId: 0, effectId: 0 };
}

/** 数字带千分位 */
function yuanText(value: number): string {
  return value.toLocaleString("zh-CN");
}

/**
 * 贵族等级配置（#1798 / #1957）
 *
 * 贵族是「角色累计充值额度」读时现算的**永久状态**：取所有 `threshold <= 额度`
 * 里最高的一档，把它挂的状态并入角色状态（**只激活最高档，低档不叠加**）。
 * 没有「激活记录」表 —— 改阈值 / 改状态清单，玩家下一次读状态就换档。
 *
 * #1957 起每档还能真关联**自动获得的称号**（`titleId`）与**特效**（`effectId`）：
 * 额度达到阈值称号进收藏（属性仍由玩家在称号总览激活）、特效自动常驻播放；
 * **称号达过就永久拥有**（#1993：升到 2 级不会回收 1 级配的称号，两个都能佩戴 / 激活，
 * 只是属性仍按玩家选的那一个生效槽算）；`discount` 是商城折扣**数字倍率**（0.9 = 9 折），
 * 服务端结算按它乘价。
 *
 * `id` 由服务端按 `max(id)+1` 分配（同称号 #1727 的纪律，不与手填 level 的战魂 / 军衔混）；
 * 删除只删配置行，玩家下一次读状态自动落到剩余的最高档。
 */
export function NoblesPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<NoblePage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在编辑的行（null = 弹窗没开） */
  const [editing, setEditing] = useState<Noble | null>(null);
  /** 正在新建（弹窗没开 = false） */
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<NobleForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  /** 待删除的行（二次确认弹窗） */
  const [removing, setRemoving] = useState<Noble | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await noblesApi.list({ page, size, keyword: keyword || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
  };

  const resetSearch = () => {
    setDraftKeyword("");
    setKeyword("");
    setPage(1);
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openCreate = () => {
    setCreating(true);
    setForm(emptyForm());
  };

  const openEdit = (item: Noble) => {
    setEditing(item);
    setForm({
      label: item.label,
      description: item.description,
      icon: item.icon,
      threshold: item.threshold,
      statusIds: [...item.statusIds],
      discount: item.discount ?? 0,
      titleId: item.titleId ?? 0,
      effectId: item.effectId ?? 0,
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  /** 新建：状态清单没勾 → 按钮禁用（服务端也要求 1 ~ N 个） */
  const submitCreate = async () => {
    const body: CreateNoble = {
      label: form.label.trim(),
      threshold: form.threshold,
      statusIds: form.statusIds,
    };
    if (form.description.trim()) body.description = form.description.trim();
    if (form.icon.trim()) body.icon = form.icon.trim();
    if (form.discount > 0) body.discount = form.discount;
    if (form.titleId > 0) body.titleId = form.titleId;
    if (form.effectId > 0) body.effectId = form.effectId;
    setSaving(true);
    try {
      const created = await noblesApi.create(body);
      toastSuccess(`贵族档「${created.label}」已创建（id：${created.id}）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  /** 编辑（部分更新：`statusIds` 传了就是整份替换；id 不可改） */
  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateNoble = {
      label: form.label.trim(),
      icon: form.icon,
      threshold: form.threshold,
      statusIds: form.statusIds,
      discount: form.discount,
      titleId: form.titleId,
      effectId: form.effectId,
    };
    if (form.description.trim()) body.description = form.description.trim();
    setSaving(true);
    try {
      await noblesApi.update(String(editing.id), body);
      toastSuccess(`贵族档「${form.label}」已更新（玩家下一次读状态就按新档生效）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      const result = await noblesApi.delete(String(removing.id));
      toastSuccess(result.removed > 0 ? `已删除「${removing.label}」` : "这条刚被别人删掉了");
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setRemovingBusy(false);
    }
  };

  const dialogOpen = creating || editing !== null;
  /** 名称必填 + 状态至少 1 个（省一次 400） */
  const submitInvalid = !form.label.trim() || form.statusIds.length === 0;

  /** 保存过的称号从编辑行内嵌的 `title` 解析预览；刚挑的走字段内缓存（#1964） */
  const resolveTitle = useCallback(
    (id: string): AssociationCandidate | null => {
      const row = editing?.title;
      return row && String(row.id) === id ? titleCandidateOf(row) : null;
    },
    [editing],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="贵族等级"
        description={
          <>
            角色的累计充值额度（元，红包使用时累进）达到某档阈值 → **自动激活那一档**：
            取所有满足阈值的最高档，把它挂的状态并入角色状态（永久生效、不写进角色状态表）。
            **只激活最高档，低档不叠加**；没有激活记录 —— 改阈值 / 改状态清单，下一次读状态就换档。
            #1957 起每档还可关联**自动获得的称号 / 特效**与**商城折扣倍率**（0.9 = 9 折，结算真实生效）。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建贵族档
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="名称 / 描述">
            <Input
              value={draftKeyword}
              placeholder="支持模糊匹配"
              onChange={(event) => setDraftKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSearch();
              }}
            />
          </Field>
          <Button onClick={submitSearch}>查询</Button>
          <Button variant="outline" onClick={resetSearch}>
            重置
          </Button>
        </div>
      </Card>

      <Card
        title="贵族档列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>档位名</th>
                <th className={thClass}>激活阈值（元）</th>
                <th className={thClass}>生效状态</th>
                <th className={thClass}>商城折扣</th>
                <th className={thClass}>自动称号</th>
                <th className={thClass}>自动特效</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <GameIcon path={item.icon} alt={item.label} />
                  </td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.label}</span>
                    <span className="mt-0.5 block max-w-[320px] truncate text-xs text-ink-5" title={item.description}>
                      {item.description || "—"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <Badge tone="gold">{yuanText(item.threshold)} 元</Badge>
                  </td>
                  <td className={tdClass}>
                    <StatusChips ids={item.statusIds} />
                  </td>
                  {/* #1970：折扣 / 称号 / 特效各占一列（挤在一格里看不清）；预览与编辑弹窗同源 */}
                  <td className={tdClass}>
                    {item.discount > 0 ? (
                      <Badge tone="gold">{nobleDiscountLabel(item.discount)}</Badge>
                    ) : (
                      <span className="text-xs text-ink-6">—</span>
                    )}
                  </td>
                  <td className={tdClass}>
                    {item.title ? (
                      <span
                        className="flex items-center gap-1.5"
                        title={item.title.description ? `${item.title.label}：${item.title.description}` : `称号：${item.title.label}`}
                      >
                        <EntityImage
                          image={item.title.animation ? { frame: item.title.animation, animate: true } : {}}
                          alt={item.title.label}
                          size={32}
                          lazy
                        />
                        <span className="max-w-[130px] truncate text-xs text-ink-5">{item.title.label || `#${item.title.id}`}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-ink-6">—</span>
                    )}
                  </td>
                  <td className={tdClass}>
                    {item.effect ? (
                      <span className="flex items-center gap-1.5" title={`特效：${item.effect.name}`}>
                        <EntityImage
                          image={
                            item.effect.resource
                              ? { frame: item.effect.resource, animate: true, action: item.effect.action || "" }
                              : {}
                          }
                          alt={item.effect.name}
                          size={32}
                          lazy
                        />
                        <span className="max-w-[130px] truncate text-xs text-ink-5">{item.effect.name}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-ink-6">—</span>
                    )}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(item)}>
                        编辑
                      </Button>
                      <Button variant="danger" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setRemoving(item)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState title="还没有贵族档" description="点右上角「新建贵族档」，从最低的阈值开始往上开" />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建贵族档" : <>编辑贵族档 · {editing?.id}</>}
          hint={
            creating
              ? "id 由服务端按最大档位 +1 分配。阈值按「元」填（与角色累计充值额度同单位）；状态清单至少勾 1 个 —— 玩家额度达到阈值就自动激活这一档。"
              : "部分更新：状态清单传了就是整份替换（不传不改）。改完不需要重新激活 —— 玩家下一次读状态就按新档生效。"
          }
          size="lg"
          /* Esc 先到编辑弹窗：选择器开着时不能把编辑弹窗一起关掉（改了一半的内容会丢） */
          onClose={() => {
            if (!anyPickerOpen()) closeDialog();
          }}
          footer={
            <>
              <Button variant="outline" onClick={closeDialog} disabled={saving}>
                取消
              </Button>
              <Button disabled={saving || submitInvalid} loading={saving} onClick={() => void (creating ? submitCreate() : submitEdit())}>
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="档位名" hint="如「青铜贵族」；必填">
            <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <Field label="描述" hint="运营文案；可空">
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <IconField
            label="图标"
            hint="resources 相对路径，不带扩展名；空串 = 不显示图标"
            rootDir="item"
            value={form.icon}
            onChange={(path) => setForm({ ...form, icon: path })}
          />
          <Field label="激活阈值（元）" hint={`角色累计充值额度 ≥ 该值就激活这一档；0 ~ ${yuanText(THRESHOLD_MAX)}`}>
            <Input
              type="number"
              min={0}
              max={THRESHOLD_MAX}
              value={String(form.threshold)}
              onChange={(event) => setForm({ ...form, threshold: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
            />
          </Field>

          <Field
            label="商城折扣倍率"
            hint={`0.9 = 9 折（结算真实生效）；0 = 不打折；范围 0 ~ ${NOBLE_DISCOUNT_MAX}，最多两位小数。客户端展示「9 折」由数字现算`}
          >
            <Input
              type="number"
              min={0}
              max={NOBLE_DISCOUNT_MAX}
              step={0.05}
              value={String(form.discount)}
              onChange={(event) => {
                const value = Number(event.target.value);
                setForm({ ...form, discount: Number.isFinite(value) ? Math.min(NOBLE_DISCOUNT_MAX, Math.max(0, value)) : 0 });
              }}
            />
          </Field>

          <Field
            label="自动获得的称号"
            hint="玩家额度达到阈值自动进称号收藏（可佩戴 / 激活属性）；「清除关联」= 该档不给称号。称号的获取方式必须是「贵族等级赠送」（#1974）—— 不是就先去称号页改，否则保存时 409"
          >
            <AssociationField
              value={form.titleId ? String(form.titleId) : ""}
              loader={titleAssociationLoader}
              resolve={resolveTitle}
              pickerTitle="选择自动获得的称号"
              pickerHint="候选是称号配置表（服务端翻页）；动画就是玩家佩戴后头顶飘的那段。只能关联「贵族等级赠送」渠道的称号"
              placeholder="不关联（点这里挑一条称号）"
              onChange={(id) => setForm((prev) => ({ ...prev, titleId: Number(id) || 0 }))}
            />
          </Field>

          <Field
            label="自动获得的特效"
            hint="玩家额度达到阈值自动常驻播放（无需佩戴）；特效清单在「特效管理」页维护"
          >
            <AssociationField
              value={form.effectId ? String(form.effectId) : ""}
              loader={effectAssociationLoader}
              resolve={resolveEffectById}
              pickerTitle="选择自动获得的特效"
              pickerHint="候选按「特效管理」记录逐条预览（服务端翻页）；看到的循环就是游戏里常驻播放的那组"
              placeholder="不关联（点这里挑一条特效）"
              onChange={(id) => setForm((prev) => ({ ...prev, effectId: Number(id) || 0 }))}
            />
          </Field>

          <Field
            label={`生效状态（已选 ${form.statusIds.length}/${STATUS_IDS_MAX}）`}
            hint="玩家激活这一档时并入角色状态；只激活最高档 —— 多个状态是并排挂，不是叠倍率（设计稿 34「专属状态」由此取真实数据）。候选逐条播它身上特效的动画，点「确定」整批回传"
          >
            <AssociationMultiField
              values={form.statusIds}
              loader={statusAssociationLoader}
              resolve={resolveStatusById}
              max={STATUS_IDS_MAX}
              pickerTitle="选择生效状态"
              pickerHint="候选是角色状态配置表（服务端翻页）；动画就是挂到玩家身上持续播的那组"
              addLabel="添加状态"
              emptyPlaceholder="还没挂任何状态 —— 每档至少要挂 1 个，点这里可视化挑"
              onChange={(ids) => setForm((prev) => ({ ...prev, statusIds: ids }))}
            />
          </Field>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        title="删除贵族档"
        description={
          removing
            ? `确定删除「${removing.label}」（id ${removing.id}，阈值 ${yuanText(removing.threshold)} 元）？只删配置行：额度还够这一档的玩家，下一次读状态会自动落到剩余的最高档。`
            : undefined
        }
        confirmText="删除"
        loading={removingBusy}
        onConfirm={() => void submitRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
