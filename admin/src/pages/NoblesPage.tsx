import { useCallback, useEffect, useState } from "react";
import { formatTime, noblesApi, PERMISSION, statusesApi, titlesApi, effectsApi } from "../api";
import type { CreateNoble, Effect, Noble, NoblePage, Status, Title, UpdateNoble } from "../api";
import { NOBLE_DISCOUNT_MAX, nobleDiscountLabel } from "../../../server/src/common/constants/nobles";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastError, toastSuccess } from "../store/toast";

/** 阈值上限（与服务端 `NOBLE_THRESHOLD_MAX` 对齐，只做输入框提示） */
const THRESHOLD_MAX = 1_000_000_000;

/** 单档最多挂的状态数（与服务端 `NOBLE_STATUS_IDS_MAX` 一致；超出前端先拦） */
const STATUS_IDS_MAX = 20;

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
 * `discount` 是商城折扣**数字倍率**（0.9 = 9 折），服务端结算按它乘价。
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
  /** 弹窗里可选的角色状态清单（每次打开现拉，不被主列表弄脏） */
  const [statusOptions, setStatusOptions] = useState<Status[]>([]);
  const [statusLoading, setStatusLoading] = useState(false);
  /** 弹窗里可选的称号 / 特效清单（#1957 真关联下拉） */
  const [titleOptions, setTitleOptions] = useState<Title[]>([]);
  const [effectOptions, setEffectOptions] = useState<Effect[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);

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

  /** 弹窗打开时拉一遍角色状态（owner=role；size=100 起步，超出按 total 翻页拉满） */
  const loadStatusOptions = useCallback(async () => {
    setStatusLoading(true);
    try {
      const first = await statusesApi.list({ owner: "role", page: 1, size: 100 });
      const rows = [...first.list];
      let rest = first.total - rows.length;
      let current = 2;
      while (rest > 0 && rows.length < first.total) {
        const next = await statusesApi.list({ owner: "role", page: current, size: 100 });
        rows.push(...next.list);
        rest = first.total - rows.length;
        current += 1;
        if (current > 100) break;
      }
      setStatusOptions(rows);
    } catch {
      /* 失败时选择区显示「加载失败」，不阻塞弹窗其余字段 */
    } finally {
      setStatusLoading(false);
    }
  }, []);

  /** 弹窗打开时拉一遍称号 / 特效清单（#1957 真关联的下拉数据源） */
  const loadLinkOptions = useCallback(async () => {
    setOptionsLoading(true);
    try {
      const titlesFirst = await titlesApi.list({ page: 1, size: 100 });
      const titles = [...titlesFirst.list];
      let rest = titlesFirst.total - titles.length;
      let current = 2;
      while (rest > 0 && titles.length < titlesFirst.total) {
        const next = await titlesApi.list({ page: current, size: 100 });
        titles.push(...next.list);
        rest = titlesFirst.total - titles.length;
        current += 1;
        if (current > 100) break;
      }
      setTitleOptions(titles);
      // 特效下拉同款翻页拉满（size 上限 100，写大是整页 400）
      const effectsFirst = await effectsApi.list({ page: 1, size: 100 });
      const effects = [...effectsFirst.list];
      let effectRest = effectsFirst.total - effects.length;
      let effectPage = 2;
      while (effectRest > 0 && effects.length < effectsFirst.total) {
        const next = await effectsApi.list({ page: effectPage, size: 100 });
        effects.push(...next.list);
        effectRest = effectsFirst.total - effects.length;
        effectPage += 1;
        if (effectPage > 100) break;
      }
      setEffectOptions(effects);
    } catch {
      /* 失败时下拉显示「加载失败」，不阻塞弹窗其余字段 */
    } finally {
      setOptionsLoading(false);
    }
  }, []);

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
    void loadStatusOptions();
    void loadLinkOptions();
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
    void loadStatusOptions();
    void loadLinkOptions();
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const toggleStatus = (id: string) => {
    setForm((prev) => {
      const has = prev.statusIds.includes(id);
      if (has) return { ...prev, statusIds: prev.statusIds.filter((value) => value !== id) };
      if (prev.statusIds.length >= STATUS_IDS_MAX) {
        toastError(`单档最多挂 ${STATUS_IDS_MAX} 个状态`);
        return prev;
      }
      return { ...prev, statusIds: [...prev.statusIds, id] };
    });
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
                <th className={thClass}>折扣 / 自动获得</th>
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
                    <span className="text-xs text-ink-3">{item.statusIds.length} 个状态</span>
                    <span className="mt-0.5 block max-w-[260px] truncate font-mono text-xs text-ink-5" title={item.statusIds.join("、")}>
                      {item.statusIds.join("、") || "—"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <span className="block text-xs text-ink-3">
                      {nobleDiscountLabel(item.discount) ? `折扣 ${nobleDiscountLabel(item.discount)}` : "无折扣"}
                    </span>
                    <span
                      className="mt-0.5 block max-w-[220px] truncate text-xs text-ink-5"
                      title={[item.title?.label, item.effect?.name].filter(Boolean).join("、")}
                    >
                      {[
                        item.title ? `称号：${item.title.label}` : "",
                        item.effect ? `特效：${item.effect.name}` : "",
                      ]
                        .filter(Boolean)
                        .join("、") || "—"}
                    </span>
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
            hint="玩家额度达到阈值自动进称号收藏（可佩戴 / 激活属性）；留「不关联」= 该档不给称号"
          >
            <select
              value={String(form.titleId)}
              onChange={(event) => setForm({ ...form, titleId: Number(event.target.value) || 0 })}
              className="w-full rounded border border-surface-4 bg-surface-2 px-2 py-1.5 text-sm text-ink-1"
            >
              <option value="0">不关联</option>
              {titleOptions.map((title) => (
                <option key={title.id} value={title.id}>
                  #{title.id} {title.label || "(未命名)"}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="自动获得的特效"
            hint="玩家额度达到阈值自动常驻播放（无需佩戴）；特效清单在「特效管理」页维护"
          >
            <select
              value={String(form.effectId)}
              onChange={(event) => setForm({ ...form, effectId: Number(event.target.value) || 0 })}
              className="w-full rounded border border-surface-4 bg-surface-2 px-2 py-1.5 text-sm text-ink-1"
            >
              <option value="0">不关联</option>
              {effectOptions.map((effect) => (
                <option key={effect.id} value={effect.id}>
                  #{effect.id} {effect.name || effect.resource}
                </option>
              ))}
            </select>
          </Field>
          {optionsLoading ? <p className="text-xs text-ink-5">正在加载称号 / 特效清单…</p> : null}

          <Field
            label={`生效状态（已选 ${form.statusIds.length}/${STATUS_IDS_MAX}）`}
            hint="玩家激活这一档时并入角色状态；只激活最高档 —— 多个状态是并排挂，不是叠倍率（设计稿 34「专属状态」由此取真实数据）"
          >
            {statusLoading ? (
              <p className="text-xs text-ink-5">正在加载角色状态清单…</p>
            ) : statusOptions.length === 0 ? (
              <p className="text-xs text-ember-hi">角色状态清单加载失败或为空 —— 先去「状态配置」页确认有角色状态。</p>
            ) : (
              <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto rounded border border-surface-4 p-2 sm:grid-cols-2">
                {statusOptions.map((status) => {
                  const checked = form.statusIds.includes(status.id);
                  return (
                    <label
                      key={status.id}
                      className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm transition ${
                        checked ? "bg-gold-veil text-ink-1" : "text-ink-3 hover:bg-surface-4/40"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleStatus(status.id)}
                        className="shrink-0"
                      />
                      <span className="font-mono text-xs text-ink-4">{status.id}</span>
                      <span className="truncate">{status.label || "(未命名)"}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </Field>
          {form.statusIds.length > 0 ? (
            <p className="text-xs text-ink-5">已选：{form.statusIds.join("、")}</p>
          ) : (
            <p className="text-xs text-ember-hi">还没勾任何状态 —— 每档至少要挂 1 个状态才能保存。</p>
          )}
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
