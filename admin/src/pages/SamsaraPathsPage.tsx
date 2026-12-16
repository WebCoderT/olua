import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTime, PERMISSION, samsaraPathsApi } from "../api";
import type {
  CreateSamsaraPath,
  SamsaraBonuses,
  SamsaraCostInput,
  SamsaraPath,
  SamsaraPathPage,
  UpdateSamsaraPath,
} from "../api";
import { AttributesGrid, crossedRangeKeys, RANGE_FIELDS, type RangeKey } from "../components/AttributesEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { entityLabel, useEntityOptions } from "../components/entity/catalog";
import { IconField } from "../components/ImagePicker";
import { Modal } from "../components/Modal";
import { anyPickerOpen } from "../components/pickerStack";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Notice,
  Spinner,
  tableClass,
  tdClass,
  thClass,
  theadClass,
} from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 与服务端常量对齐的输入上限（只做提示，权威校验在服务端） */
const COST_COUNT_MAX = 999999;
const COSTS_MAX = 20;

type BonusForm = {
  critRate: string;
  critDamage: string;
  defIgnore: string;
  maxHp: number;
  maxMp: number;
  hpRecover: number;
} & Record<RangeKey, { min: number; max: number }>;

type CostDraft = { goodId: string; count: string };

type PathForm = {
  label: string;
  description: string;
  icon: string;
  bonuses: BonusForm;
  costs: CostDraft[];
};

function emptyBonusForm(): BonusForm {
  const form = {
    critRate: "",
    critDamage: "",
    defIgnore: "",
    maxHp: 0,
    maxMp: 0,
    hpRecover: 0,
  } as BonusForm;
  for (const { key } of RANGE_FIELDS) form[key] = { min: 0, max: 0 };
  return form as BonusForm;
}

function bonusFormOf(bonuses: SamsaraBonuses): BonusForm {
  const form = emptyBonusForm();
  form.critRate = bonuses.critRate ? String(bonuses.critRate) : "";
  form.critDamage = bonuses.critDamage ? String(bonuses.critDamage) : "";
  form.defIgnore = bonuses.defIgnore ? String(bonuses.defIgnore) : "";
  form.maxHp = bonuses.maxHp ?? 0;
  form.maxMp = bonuses.maxMp ?? 0;
  form.hpRecover = bonuses.hpRecover ?? 0;
  for (const { key } of RANGE_FIELDS) form[key] = { ...(bonuses[key] ?? { min: 0, max: 0 }) };
  return form;
}

function toBonuses(form: BonusForm): SamsaraBonuses {
  const number = (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const bonuses: SamsaraBonuses = {
    critRate: number(form.critRate),
    critDamage: number(form.critDamage),
    defIgnore: number(form.defIgnore),
    maxHp: form.maxHp,
    maxMp: form.maxMp,
    hpRecover: form.hpRecover,
  };
  for (const { key } of RANGE_FIELDS) bonuses[key] = { ...form[key] };
  return bonuses;
}

function emptyPathForm(): PathForm {
  return { label: "", description: "", icon: "", bonuses: emptyBonusForm(), costs: [] };
}

function pathFormOf(row: SamsaraPath): PathForm {
  return {
    label: row.label,
    description: row.description,
    icon: row.icon,
    bonuses: bonusFormOf(row.bonuses),
    costs: row.costs.map((cost) => ({ goodId: cost.goodId, count: String(cost.count) })),
  };
}

/** 列表里的加成摘要：特殊项优先（这是玩家最关心的），面板项只报个数 */
function bonusSummary(row: SamsaraPath): string {
  const bonuses = row.bonuses;
  const parts: string[] = [];
  if (bonuses.critRate) parts.push(`暴击 +${Math.round(bonuses.critRate * 1000) / 10}%`);
  if (bonuses.critDamage) parts.push(`暴伤 +${bonuses.critDamage}`);
  if (bonuses.defIgnore) parts.push(`破甲 +${Math.round(bonuses.defIgnore * 1000) / 10}%`);
  const panel = RANGE_FIELDS.filter(({ key }) => {
    const range = bonuses[key];
    return !!range && (range.min > 0 || range.max > 0);
  }).length;
  if (bonuses.maxHp || bonuses.maxMp || bonuses.hpRecover || panel > 0) {
    parts.push(`面板 ${panel + [bonuses.maxHp, bonuses.maxMp, bonuses.hpRecover].filter((value) => !!value).length} 项`);
  }
  return parts.length ? parts.join(" · ") : "—";
}

/**
 * 六道轮回配置（#2148）
 *
 * 一行 = 一道；`sortOrder` 是晋升链顺序，材料挂在行上（「本道 → 下一道」），所以重排时
 * 材料跟着行走。加成只生效当前道，不叠低阶道。本页只管配置 —— 玩家晋升接口后续再做。
 *
 * 两个弹窗各管一件事：编辑弹窗整份提交（bonuses / costs 都是整份替换），排序弹窗整链提交
 * （ids 必须与全量一致，失败回滚本地顺序）。
 */
export function SamsaraPathsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  // items 表里只有 MATERIAL / OTHER 能当晋升材料；选择器按 catalog 的分组过滤（服务端再验一次）
  const allItemOptions = useEntityOptions("item");
  const materialOptions = useMemo(
    () => allItemOptions.filter((option) => option.group === "材料" || option.group === "其它"),
    [allItemOptions],
  );

  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<SamsaraPathPage | null>(null);
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<SamsaraPath | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<PathForm>(emptyPathForm());
  const [saving, setSaving] = useState(false);

  const [removing, setRemoving] = useState<SamsaraPath | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const [sortOpen, setSortOpen] = useState(false);
  const [sortRows, setSortRows] = useState<SamsaraPath[]>([]);
  const [sortOriginal, setSortOriginal] = useState<SamsaraPath[]>([]);
  const [sortSaving, setSortSaving] = useState(false);
  const dragFrom = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await samsaraPathsApi.list({ page, size, keyword: keyword || undefined }));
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

  //#region 编辑弹窗（新建 / 编辑共用）

  const openCreate = () => {
    setCreating(true);
    setEditing(null);
    setForm(emptyPathForm());
  };

  const openEdit = (row: SamsaraPath) => {
    setCreating(false);
    setEditing(row);
    setForm(pathFormOf(row));
  };

  const closeEdit = () => {
    setCreating(false);
    setEditing(null);
    setForm(emptyPathForm());
  };

  const setBonus = (patch: Partial<BonusForm>) => setForm((current) => ({ ...current, bonuses: { ...current.bonuses, ...patch } }));

  const addCost = () => {
    setForm((current) => {
      const used = new Set(current.costs.map((cost) => cost.goodId));
      const first = materialOptions.find((option) => !used.has(option.id));
      if (!first || current.costs.length >= COSTS_MAX) return current;
      return { ...current, costs: [...current.costs, { goodId: first.id, count: "1" }] };
    });
  };

  const duplicateCosts = form.costs.some((cost, index) => form.costs.findIndex((row) => row.goodId === cost.goodId) !== index);
  const badCount = form.costs.some((cost) => {
    const value = Number(cost.count);
    return !cost.goodId || !Number.isInteger(value) || value < 1 || value > COST_COUNT_MAX;
  });
  const crossed = crossedRangeKeys(form.bonuses);
  const canSubmit = !!form.label.trim() && !duplicateCosts && !badCount && crossed.length === 0 && !saving;

  const submitEdit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const bonuses = toBonuses(form.bonuses);
      const costs: SamsaraCostInput[] = form.costs.map((cost) => ({ goodId: cost.goodId, count: Number(cost.count) }));
      if (creating) {
        const body: CreateSamsaraPath = {
          label: form.label.trim(),
          description: form.description,
          icon: form.icon,
          bonuses,
          costs,
        };
        const created = await samsaraPathsApi.create(body);
        toastSuccess(`「${created.label}」已创建，当前排在第 ${created.sortOrder + 1} 道`);
      } else if (editing) {
        const body: UpdateSamsaraPath = {
          label: form.label.trim(),
          description: form.description,
          icon: form.icon,
          bonuses,
          costs,
        };
        await samsaraPathsApi.update(String(editing.id), body);
        toastSuccess(`「${form.label.trim()}」已保存，材料与加成整份替换`);
      }
      closeEdit();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  //#endregion

  //#region 删除

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      await samsaraPathsApi.remove(String(removing.id));
      toastSuccess(`「${removing.label}」及其晋升材料已删除`);
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持确认框打开 */
    } finally {
      setRemovingBusy(false);
    }
  };

  //#endregion

  //#region 整链排序

  const openSort = async () => {
    try {
      // 重排接口要求 ids 与全量一致 —— 候选必须翻完所有页，不能用当前页那几十行
      const first = await samsaraPathsApi.list({ page: 1, size: 100 });
      let rows = first.list;
      const pages = Math.ceil(first.total / 100);
      for (let current = 2; current <= pages; current += 1) {
        const next = await samsaraPathsApi.list({ page: current, size: 100 });
        rows = rows.concat(next.list);
      }
      setSortRows(rows);
      setSortOriginal(rows);
      setSortOpen(true);
    } catch {
      /* 失败保持关闭 */
    }
  };

  const closeSort = () => {
    setSortOpen(false);
    setSortRows([]);
    setSortOriginal([]);
    dragFrom.current = null;
  };

  const moveSort = (to: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from === null || from === to) return;
    setSortRows((rows) => {
      if (from < 0 || from >= rows.length || to < 0 || to >= rows.length) return rows;
      const next = [...rows];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const shiftSort = (index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= sortRows.length) return;
    setSortRows((rows) => {
      const next = [...rows];
      const [moved] = next.splice(index, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const submitSort = async () => {
    setSortSaving(true);
    try {
      await samsaraPathsApi.reorder({ ids: sortRows.map((row) => row.id) });
      toastSuccess("晋升顺序已保存（材料跟着各自那一行走）");
      closeSort();
      await load();
    } catch {
      // 乐观更新失败：回滚到打开弹窗时的顺序，别把本地假顺序当成真的
      setSortRows(sortOriginal);
    } finally {
      setSortSaving(false);
    }
  };

  //#endregion

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="六道轮回"
        description="一行 = 一道，顺序就是晋升链；加成只生效当前道（不叠低阶），材料挂在「本道 → 下一道」上。玩家晋升接口不在本页范围。"
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              刷新
            </Button>
            {canWrite ? (
              <>
                <Button variant="outline" onClick={() => void openSort()}>
                  调整顺序
                </Button>
                <Button onClick={openCreate}>新建一道</Button>
              </>
            ) : null}
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-1/40 p-3">
        <Field label="关键字" hint="匹配行 id / 道名">
          <Input
            value={draftKeyword}
            placeholder="畜生道 / 7"
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
          />
        </Field>
        <Button variant="outline" onClick={submitSearch}>
          查询
        </Button>
        <Button variant="ghost" onClick={resetSearch}>
          重置
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface-1/40">
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>序</th>
              <th className={thClass}>道名 / 说明</th>
              <th className={thClass}>固定加成</th>
              <th className={thClass}>晋升材料</th>
              <th className={thClass}>下一道</th>
              <th className={thClass}>更新</th>
              <th className={thClass}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className={tdClass} colSpan={7}>
                  <Spinner />
                </td>
              </tr>
            ) : !data || data.list.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={7}>
                  <EmptyState title="还没有配置六道" />
                </td>
              </tr>
            ) : (
              data.list.map((row, index) => (
                <tr key={row.id}>
                  <td className={tdClass}>
                    <Badge tone="gold">第 {row.sortOrder + 1} 道</Badge>
                  </td>
                  <td className={tdClass}>
                    <div className="font-medium text-ink-1">{row.label}</div>
                    <div className="text-[11px] text-ink-5">{row.description || `行 id ${row.id}`}</div>
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs text-ink-3">{bonusSummary(row)}</span>
                  </td>
                  <td className={tdClass}>
                    {row.costs.length === 0 ? (
                      <span className="text-xs text-ink-5">已是最道 / 尚未配置</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {row.costs.map((cost) => (
                          <Badge key={cost.goodId} tone="muted">
                            {entityLabel("item", cost.goodId) || cost.goodId} ×{cost.count}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs text-ink-4">{data.list[index + 1]?.label ?? "—"}</span>
                  </td>
                  <td className={`${tdClass} legend-num`}>{formatTime(row.updatedAt)}</td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1">
                      <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => openEdit(row)}>
                        编辑
                      </Button>
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          className="px-2 py-1 text-xs text-ember-hi"
                          onClick={() => setRemoving(row)}
                        >
                          删除
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {data ? (
        <Pagination
          page={page}
          size={size}
          total={data.total}
          onChange={setPage}
          onSizeChange={(next) => {
            setSize(next);
            setPage(1);
          }}
        />
      ) : null}

      {/* 编辑：特殊加成置顶，面板加成折叠；materials 整份替换 */}
      <Modal
        open={creating || !!editing}
        title={creating ? "新建一道" : `编辑「${editing?.label ?? ""}」`}
        hint="id 由服务端分配；顺序用「调整顺序」整链改。加成与材料都是整份提交。"
        size="lg"
        onClose={() => {
          if (!anyPickerOpen()) closeEdit();
        }}
        footer={
          <>
            <Button variant="outline" onClick={closeEdit} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void submitEdit()} loading={saving} disabled={!canSubmit}>
              保存
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="道名" hint="如「畜生道」；1~20 字">
              <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
            </Field>
            <Field label="图标路径" hint="预留字段，可空">
              <IconField
                label="图标"
                mode="image"
                rootDir="item"
                value={form.icon}
                onChange={(icon) => setForm({ ...form, icon })}
              />
            </Field>
          </div>
          <Field label="说明" hint="管理端展示用，可空">
            <Input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>

          <section>
            <div className="mb-2 flex items-center gap-2">
              <h4 className="text-sm font-semibold text-ink-1">特殊加成</h4>
              <Badge tone="gold">本道专属</Badge>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="暴击率" hint="0.25 = 25%；0 = 不参与">
                <div className="w-full">
                  <Input
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={form.bonuses.critRate}
                    onChange={(event) => setBonus({ critRate: event.target.value })}
                  />
                </div>
              </Field>
              <Field label="暴击倍率" hint="0.2 = 暴击倍率 +0.2">
                <div className="w-full">
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    step={0.05}
                    value={form.bonuses.critDamage}
                    onChange={(event) => setBonus({ critDamage: event.target.value })}
                  />
                </div>
              </Field>
              <Field label="破甲率" hint="0.1 = 10%；本批只配置，不接伤害公式">
                <div className="w-full">
                  <Input
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={form.bonuses.defIgnore}
                    onChange={(event) => setBonus({ defIgnore: event.target.value })}
                  />
                </div>
              </Field>
            </div>
          </section>

          <details className="rounded-xl border border-line bg-surface-0/30 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-ink-2">面板加成（展开）</summary>
            <div className="mt-3 flex flex-col gap-3">
              <AttributesGrid
                attributes={form.bonuses}
                onChange={(next) => setForm({ ...form, bonuses: { ...form.bonuses, ...next } })}
                header="六项攻防区间 + 生命 / 回血（0 = 不参与）"
                crossed={crossed}
              />
              <Field label="魔法上限" hint="0 = 不参与">
                <div className="w-32">
                  <Input
                    type="number"
                    min={0}
                    value={form.bonuses.maxMp}
                    onChange={(event) => setBonus({ maxMp: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                  />
                </div>
              </Field>
            </div>
          </details>

          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-ink-1">晋升下一道的材料</h4>
              <Button variant="outline" className="px-2 py-1 text-xs" onClick={addCost} disabled={!canWrite || form.costs.length >= COSTS_MAX}>
                + 添加材料
              </Button>
            </div>
            <p className="mb-2 text-[11px] text-ink-5">只列物品表里的「材料 / 其它」；保存时整份替换，删掉一行就是不再需要这种材料。</p>
            {duplicateCosts ? <Notice tone="ember">同一种材料不能重复配置，改数量即可。</Notice> : null}
            {badCount ? <Notice tone="warn">每种材料的数量必须是 1 ~ {COST_COUNT_MAX} 的整数。</Notice> : null}
            <div className="flex flex-col gap-2">
              {form.costs.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-5">
                  还没有材料；最后一道可以留空
                </div>
              ) : (
                form.costs.map((cost, index) => (
                  <div key={`${cost.goodId}-${index}`} className="grid grid-cols-[minmax(0,1fr)_6rem_2.5rem] items-center gap-2">
                    <EntityPickButton
                      value={cost.goodId}
                      options={materialOptions}
                      kind="item"
                      disabled={!canWrite}
                      hint="只列 MATERIAL / OTHER"
                      emptyHint="物品表里还没有材料行"
                      onChange={(goodId) =>
                        setForm((current) => ({
                          ...current,
                          costs: current.costs.map((row, i) => (i === index ? { ...row, goodId } : row)),
                        }))
                      }
                    />
                    <Input
                      type="number"
                      min={1}
                      aria-label={`第 ${index + 1} 种材料数量`}
                      value={cost.count}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          costs: current.costs.map((row, i) =>
                            i === index ? { ...row, count: event.target.value } : row,
                          ),
                        }))
                      }
                    />
                    <Button
                      variant="ghost"
                      className="px-1 text-ember-hi"
                      aria-label={`删除第 ${index + 1} 种材料`}
                      onClick={() =>
                        setForm((current) => ({ ...current, costs: current.costs.filter((_, i) => i !== index) }))
                      }
                    >
                      ×
                    </Button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </Modal>

      {/* 排序：整链 ids 提交；拖拽 / 上下按钮都只改本地，失败回滚 */}
      <Modal
        open={sortOpen}
        title="调整晋升顺序"
        hint="拖动行或用上下按钮；保存时整链提交，材料跟着各自那一行走。"
        size="md"
        onClose={closeSort}
        footer={
          <>
            <Button variant="outline" onClick={closeSort} disabled={sortSaving}>
              取消
            </Button>
            <Button onClick={() => void submitSort()} loading={sortSaving}>
              保存顺序
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          {sortRows.map((row, index) => (
            <div
              key={row.id}
              draggable={canWrite}
              onDragStart={() => {
                dragFrom.current = index;
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => moveSort(index)}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-3 py-2"
            >
              <span className="legend-num w-16 text-xs text-gold">第 {index + 1} 道</span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink-1">{row.label}</span>
              <span className="text-[11px] text-ink-5">{row.costs.length} 种材料</span>
              <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!canWrite || index === 0} onClick={() => shiftSort(index, -1)}>
                上
              </Button>
              <Button
                variant="ghost"
                className="px-2 py-0.5 text-xs"
                disabled={!canWrite || index === sortRows.length - 1}
                onClick={() => shiftSort(index, 1)}
              >
                下
              </Button>
            </div>
          ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        title={`删除「${removing?.label ?? ""}」`}
        description="连删这一道的全部晋升材料。删中间道后晋升链自动接到后继行；玩家状态尚未接入，后续接玩家晋升时会补「有人停在这一道时拒删」。"
        confirmText="确认删除"
        danger
        loading={removingBusy}
        onConfirm={() => void submitRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
