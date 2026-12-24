import { useCallback, useEffect, useMemo, useState } from "react";
import { formatTime, itemsApi, PERMISSION, rebirthsApi } from "../api";
import type { CreateRebirth, Rebirth, RebirthCost, RebirthCostInput, RebirthPage, UpdateRebirth } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { EntityImage } from "../components/entity/EntityImage";
import type { EntityOption } from "../components/entity/catalog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import {
  Badge,
  Button,
  Card,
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

/** 与服务端 `REBIRTH_LEVEL_MIN` / `_MAX` 对齐（只做输入框提示） */
const LEVEL_MIN = 1;
const LEVEL_MAX = 10_000_000;

/**
 * 新建时门槛默认抬多少
 *
 * 当前口径是「第 N 转 = 60 × N」（每转练 60 级），所以默认接「上一转 + 60」；
 * 运营想改就直接在输入框里改，这里只是给一个不会撞 400 的起点。
 */
const LEVEL_STEP = 60;

/** 与服务端 `REBIRTH_BIND_GOLD_COST_MAX` / `REBIRTH_COSTS_MAX` / `REBIRTH_COST_COUNT_MAX` 对齐 */
const FEE_MAX = 999_999_999;
const COSTS_MAX = 20;
const COST_COUNT_MAX = 999_999;

/** 弹窗里编辑的字段（新建 / 编辑共用；`times` 只在编辑时只读展示） */
type CostDraft = { id: string; count: string };
type RebirthForm = {
  levelNeed: number;
  label: string;
  bindGoldCost: number;
  costs: CostDraft[];
};

/** 数字带千分位：门槛动辄上万，位数一眼看得清 */
function levelText(value: number): string {
  return value.toLocaleString("zh-CN");
}

function costsOf(costs: RebirthCost[]): CostDraft[] {
  return (costs ?? []).map((cost) => ({ id: cost.id, count: String(cost.count) }));
}

function emptyCostDraft(): CostDraft {
  return { id: "", count: "1" };
}

/** 草稿 → 服务端形状；调用方先用 `costDraftErrors` 拦住非法行 */
function toCostInputs(costs: CostDraft[]): RebirthCostInput[] {
  return costs.map((cost) => ({
    kind: "item",
    id: cost.id.trim(),
    count: Math.floor(Number(cost.count)),
  }));
}

/** 草稿即时校验（显示层拦截；物品存在性由服务端权威校验） */
function costDraftErrors(costs: CostDraft[]): string[] {
  const errors: string[] = [];
  if (costs.length > COSTS_MAX) errors.push(`一转最多配 ${COSTS_MAX} 条消耗`);
  const seen = new Set<string>();
  costs.forEach((cost, index) => {
    const where = `第 ${index + 1} 条`;
    if (!cost.id.trim()) errors.push(`${where} 还没挑物品`);
    const count = Number(cost.count);
    if (!Number.isInteger(count) || count < 1 || count > COST_COUNT_MAX) {
      errors.push(`${where} 的数量要是 1 ~ ${COST_COUNT_MAX} 的整数`);
    }
    const key = cost.id.trim();
    if (key && seen.has(key)) errors.push(`${where} 与前面的重复了，同一种物品请改数量`);
    seen.add(key);
  });
  return errors;
}

/** 后台「物品配置」的一行 → 可视化选择器候选（只列 items 表里真实存在的物品） */
function itemOptionOf(item: { id: string; label: string; description: string; icon: string; type: string }): EntityOption {
  const group = item.type === "material" ? "材料" : "其他";
  const note = [item.description.trim().replace(/\s+/g, " ").slice(0, 30), item.id].filter(Boolean).join(" · ");
  return {
    id: item.id,
    label: item.label,
    note,
    group,
    image: item.icon ? { icon: item.icon } : {},
    search: `${item.id} ${item.label} ${item.description} ${item.type}`.toLowerCase(),
  };
}

/** 列表里的「所需道具」摘要：物品图标 / 名字 / 数量（转生费用单独一列展示） */
function CostSummary({ costs, itemById }: { costs: RebirthCost[]; itemById: Map<string, EntityOption> }) {
  if (!costs.length) return <span className="text-xs text-ink-5">无额外道具</span>;
  return (
    <div className="flex flex-col gap-1">
      {costs.map((cost, index) => {
        const option = itemById.get(cost.id);
        const label = option?.label || cost.id;
        return (
          <div key={`${cost.id}:${index}`} className="flex items-center gap-1.5 text-xs">
            <EntityImage image={option?.image ?? {}} alt={label} size={20} />
            <span className="truncate text-ink-2" title={`物品道具 · ${label}（${cost.id}）`}>
              {label}
            </span>
            <span className="font-mono text-ink-3">×{levelText(cost.count)}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * 转生配置（#1781 / #2073 / #2367）
 *
 * 一行 = 一转。两条规则都写在服务端（`GameConfigService.createRebirth` / `updateRebirth`），
 * 这里只负责把它们说清楚，不做客户端侧的第二套判定：
 * - `times` 从 1 起**连续**：新建永远接在最后一转后面，不接受指定次数；
 * - `levelNeed` **严格递增**：第 2 转必须比第 1 转高，否则「转生」会变成刷次数。
 * - `bindGoldCost` 是这一转独立的**转生费用**（绑定元宝，角色账本扣，0 = 不收）；
 * - `costs` 是转生所需物品道具清单，候选与服务端校验都限定为后台「物品配置」(`items` 表) 里的物品。
 *
 * **门槛判的是累计等级**（口径写在 `common/utils/rebirth.util.ts`）：
 * 第 N 转要求「当前等级 + 最后一转门槛」达到 `levelNeed`；转生后当前等级回到 1 级，
 * 累计等级基准记成本转门槛。所以 1 转后 1 级 = 累计 61 级，练回 60 级就够第 2 转。
 * 属性按累计等级取等级曲线（1 转 1 级 = 61 级属性），没有单独的转生倍率。
 *
 * 改门槛 / 费用 / 道具只影响**还没转过去**的号（已转过的历史记在存档里）。
 */
export function RebirthsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<RebirthPage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在编辑的行（null = 弹窗没开） */
  const [editing, setEditing] = useState<Rebirth | null>(null);
  /** 正在新建（弹窗没开 = false） */
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<RebirthForm>({ levelNeed: LEVEL_STEP, label: "", bindGoldCost: 0, costs: [] });
  const [saving, setSaving] = useState(false);
  /** 待删除的行（二次确认弹窗） */
  const [removing, setRemoving] = useState<Rebirth | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  /** 物品可视化候选：只取后台「物品配置」(items 表) 里真实存在的行 */
  const [itemOptions, setItemOptions] = useState<EntityOption[]>([]);
  const itemById = useMemo(() => new Map(itemOptions.map((option) => [option.id, option])), [itemOptions]);
  useEffect(() => {
    let alive = true;
    const loadItems = async () => {
      const out: EntityOption[] = [];
      try {
        // 管理端列表 size 上限 100，分页拉齐（避免只列前 100 件）
        for (let current = 1; ; current += 1) {
          const result = await itemsApi.list({ page: current, size: 100 });
          for (const item of result.list) out.push(itemOptionOf(item));
          if (result.list.length < 100 || current * 100 >= result.total) break;
        }
      } catch {
        /* 错误已由请求层统一提示；候选空清单会给出明确提示 */
      }
      if (alive) setItemOptions(out);
    };
    void loadItems();
    return () => {
      alive = false;
    };
  }, []);

  /**
   * 全表最后一转
   *
   * **单独一条请求取**（`sort=times&order=desc&size=1`），不从当前页尾凑：
   * 转生按第几转升序分页，翻页之后页尾那一行不一定是全表最后一转 ——
   * 拿它当「上一转」会给一个已经被占用的门槛（新建直接 400）。
   */
  const [lastRebirth, setLastRebirth] = useState<Rebirth | null>(null);

  /** 最后一转（新建的起点：门槛接着往上抬） */
  const last = lastRebirth;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await rebirthsApi.list({ page, size, keyword: keyword || undefined }));
      const tail = await rebirthsApi.list({ page: 1, size: 1, sort: "times", order: "desc" });
      setLastRebirth(tail.list[0] ?? null);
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

  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openCreate = () => {
    const startNeed = last ? last.levelNeed : 0;
    setCreating(true);
    setForm({
      // 门槛必须严格高于上一转：默认接「上一转 + 60」（每转练 60 级），运营改就是了
      levelNeed: Math.min(LEVEL_MAX, Math.max(startNeed + 1, startNeed + LEVEL_STEP)),
      label: "",
      bindGoldCost: 0,
      costs: [],
    });
  };

  const openEdit = (item: Rebirth) => {
    setEditing(item);
    setForm({ levelNeed: item.levelNeed, label: item.label, bindGoldCost: item.bindGoldCost, costs: costsOf(item.costs) });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const updateCost = (index: number, patch: Partial<CostDraft>) => {
    setForm((prev) => ({
      ...prev,
      costs: prev.costs.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  const addCost = () => {
    setForm((prev) => ({ ...prev, costs: [...prev.costs, emptyCostDraft()] }));
  };

  const removeCost = (index: number) => {
    setForm((prev) => ({ ...prev, costs: prev.costs.filter((_, i) => i !== index) }));
  };

  /** 新建：`times` 不发（服务端按 max+1 分配）；`label` 留空 = 「第 N 转」 */
  const submitCreate = async () => {
    const body: CreateRebirth = {
      levelNeed: form.levelNeed,
      bindGoldCost: form.bindGoldCost,
      costs: toCostInputs(form.costs),
    };
    if (form.label.trim()) body.label = form.label.trim();
    setSaving(true);
    try {
      const created = await rebirthsApi.create(body);
      toastSuccess(`「${created.label}」已创建：累计 ${levelText(created.levelNeed)} 级起转`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开（400 已说明是门槛或消耗配置的问题） */
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateRebirth = {
      levelNeed: form.levelNeed,
      label: form.label.trim(),
      bindGoldCost: form.bindGoldCost,
      costs: toCostInputs(form.costs),
    };
    setSaving(true);
    try {
      await rebirthsApi.update(String(editing.times), body);
      toastSuccess(`第 ${editing.times} 转已更新`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开 */
    } finally {
      setSaving(false);
    }
  };

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      const result = await rebirthsApi.delete(String(removing.times));
      toastSuccess(result.removed > 0 ? `已删除第 ${removing.times} 转` : "这一转刚被别人删掉了");
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持弹窗打开（409 已点名「不是最后一转」或「还有玩家停在这一转」） */
    } finally {
      setRemovingBusy(false);
    }
  };

  const dialogOpen = creating || editing !== null;
  /** 门槛没抬上去（按钮据此禁用，省一次 400）：新建看最后一转，编辑看两侧 */
  const lowerBound = creating
    ? (last?.levelNeed ?? 0)
    : (() => {
        const prev = data?.list.find((item) => item.times === (editing?.times ?? 0) - 1);
        return prev?.levelNeed ?? 0;
      })();
  const upperBound = editing
    ? (data?.list.find((item) => item.times === editing.times + 1)?.levelNeed ?? LEVEL_MAX)
    : LEVEL_MAX;
  const needInvalid = form.levelNeed <= lowerBound || form.levelNeed >= upperBound;
  const feeInvalid = !Number.isInteger(form.bindGoldCost) || form.bindGoldCost < 0 || form.bindGoldCost > FEE_MAX;
  const costErrors = costDraftErrors(form.costs);
  const formInvalid = needInvalid || feeInvalid || costErrors.length > 0 || (!creating && !form.label.trim());

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="转生配置"
        description={
          <>
            一行 = 一转。达标判据是「累计等级」：当前等级 + 最后一转的门槛达到这一转的数值就能转，
            转完当前等级回到 1 级、经验清零，所以每一转都要重练 60 级。属性按累计等级取等级曲线
            （1 转 1 级 = 61 级属性），没有单独的倍率；累计等级只涨不跌，进图 / 穿戴 / 打怪经验都按它判。
            达标后还需交齐独立的「转生费用」（固定扣绑定元宝）与「所需道具」（仅后台物品配置里配的物品），
            任一项不足整单拒绝、不扣任何东西。改费用 / 道具只影响还没转过去的号。
            <br />
            玩家侧入口：在「NPC」页把某个 NPC 的点击功能配成「转生」即可（点它直接开转生弹窗）；
            角色信息弹窗里的「转 生」按钮也能进同一个窗。
          </>
        }
        actions={
          <Button disabled={!canWrite || loading} onClick={openCreate}>
            新建下一转
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="名称">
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
        title="转生列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>第几转</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>门槛（累计等级）</th>
                <th className={thClass}>转生费用（绑定元宝）</th>
                <th className={thClass}>所需道具</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                return (
                  <tr key={item.times} className="transition hover:bg-surface-4/30">
                    <td className={tdClass}>
                      <Badge tone="gold">第 {item.times} 转</Badge>
                    </td>
                    <td className={tdClass}>
                      <span className="block font-medium text-ink-1">{item.label}</span>
                    </td>
                    <td className={tdClass}>
                      <span className="font-mono text-ink-1">{levelText(item.levelNeed)}</span>
                      <span className="ml-1 text-xs text-ink-5">级</span>
                    </td>
                    <td className={tdClass}>
                      {item.bindGoldCost > 0 ? (
                        <span className="font-mono text-ink-1">{levelText(item.bindGoldCost)}</span>
                      ) : (
                        <span className="text-xs text-ink-5">—</span>
                      )}
                    </td>
                    <td className={tdClass}>
                      <CostSummary costs={item.costs} itemById={itemById} />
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
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState
            title="还没有配置任何一转"
            description="空表 = 转生不可用（不会回落出厂值）。点右上角「新建下一转」配第一转，60 级上限下建议门槛取 60"
          />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建下一转" : <>编辑第 {editing?.times} 转</>}
          hint={
            creating
              ? "第几转由服务端按 max+1 分配（不接受指定），所以只需要填门槛、名称、转生费用与所需道具。"
              : "整份提交下方字段。第几转是主键，不可修改 —— 改它等于把「第 2 转」变成「第 3 转」，已经转过的历史会对不上；费用填 0、道具留空会清空这一转的消耗。"
          }
          size="lg"
          onClose={closeDialog}
          footer={
            <>
              <Button variant="outline" onClick={closeDialog} disabled={saving}>
                取消
              </Button>
              <Button disabled={saving || formInvalid} loading={saving} onClick={() => void (creating ? submitCreate() : submitEdit())}>
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field
            label="门槛（累计等级）"
            hint={
              lowerBound > 0 && upperBound < LEVEL_MAX
                ? `必须 > ${levelText(lowerBound)}（上一转）且 < ${levelText(upperBound)}（下一转）`
                : lowerBound > 0
                  ? `必须 > ${levelText(lowerBound)}（上一转）`
                  : upperBound < LEVEL_MAX
                    ? `必须 < ${levelText(upperBound)}（下一转）`
                    : `${LEVEL_MIN} ~ ${LEVEL_MAX}`
            }
          >
            <Input
              type="number"
              min={LEVEL_MIN}
              max={LEVEL_MAX}
              value={String(form.levelNeed)}
              onChange={(event) => setForm({ ...form, levelNeed: Math.floor(Number(event.target.value) || 0) })}
            />
          </Field>
          {needInvalid ? (
            <p className="text-xs text-ember-hi">
              门槛必须严格高于上一转、严格低于下一转（现在填的是 {levelText(form.levelNeed)}，允许区间{" "}
              {levelText(lowerBound + 1)} ~ {levelText(upperBound - 1)}）。
            </p>
          ) : (
            <p className="text-xs text-ink-5">
              累计等级（当前等级 + 最后一转门槛）达到它才转得动；转完当前等级回到 1 级、经验清零。
              1 转后 1 级 = 累计 61 级，练回 60 级正好够第 2 转（累计 120）。
            </p>
          )}

          <Field label="名称" hint={creating ? "留空 = 「第 N 转」" : undefined}>
            <Input
              value={form.label}
              placeholder={creating ? "留空自动生成，如 第 1 转" : undefined}
              maxLength={20}
              onChange={(event) => setForm({ ...form, label: event.target.value })}
            />
          </Field>

          <Field
            label="转生费用（绑定元宝）"
            hint={`固定从角色账本扣绑定元宝，不占背包格；0 = 不收费用（最大 ${levelText(FEE_MAX)}）`}
          >
            <Input
              type="number"
              min={0}
              max={FEE_MAX}
              value={String(form.bindGoldCost)}
              onChange={(event) => setForm({ ...form, bindGoldCost: Math.floor(Number(event.target.value) || 0) })}
            />
          </Field>
          {feeInvalid ? <p className="text-xs text-ember-hi">转生费用要是 0 ~ {levelText(FEE_MAX)} 的整数。</p> : null}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-3">
                转生所需道具
                <span className="ml-1.5 font-normal text-ink-5">
                  共 {form.costs.length} / {COSTS_MAX} 条 · 只从后台「物品配置」里挑 · 留空 = 无额外道具
                </span>
              </span>
              <Button
                variant="outline"
                className="px-2.5 py-1 text-xs"
                disabled={form.costs.length >= COSTS_MAX}
                onClick={addCost}
              >
                加一条
              </Button>
            </div>

            {form.costs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line bg-surface-0/40 px-3 py-4 text-center text-xs text-ink-5">
                没有额外道具消耗 —— 累计等级达标且交齐转生费用即可转生。点「加一条」从后台「物品配置」里挑需要的物品。
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-line bg-surface-0/40">
                <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 border-b border-line bg-surface-2/40 px-2 py-1.5 text-[11px] text-ink-5">
                  <span>物品道具</span>
                  <span>数量</span>
                  <span aria-hidden="true" />
                </div>
                <div className="divide-y divide-line/60">
                  {form.costs.map((cost, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 px-2 py-1.5"
                    >
                      <EntityPickButton
                        value={cost.id}
                        options={itemOptions}
                        kind="item"
                        pickerTitle={`选择第 ${index + 1} 条的转生道具`}
                        placeholder="点这里挑物品"
                        hint="只列后台「物品配置」里已配置的物品（材料 / 其他）。要改候选请先在「物品配置」新建或编辑。"
                        emptyHint="物品配置里还没有物品 —— 先到「物品配置」新建"
                        onChange={(id) => updateCost(index, { id })}
                      />

                      <Input
                        type="number"
                        min={1}
                        max={COST_COUNT_MAX}
                        value={cost.count}
                        aria-label={`第 ${index + 1} 条消耗数量`}
                        onChange={(event) => updateCost(index, { count: event.target.value })}
                      />
                      <Button
                        variant="danger"
                        className="px-2 py-1 text-xs"
                        aria-label={`删除第 ${index + 1} 条消耗`}
                        onClick={() => removeCost(index)}
                      >
                        删
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {costErrors.length > 0 ? (
              <Notice tone="ember" title="消耗配置有误">
                {costErrors.map((error) => (
                  <span key={error} className="block">
                    {error}
                  </span>
                ))}
              </Notice>
            ) : (
              <Notice tone="muted" title="扣减口径">
                等级门槛、转生费用与道具清单全部满足才会转生；费用从角色账本扣绑定元宝，道具从背包扣，
                任一项不足整单拒绝、不扣任何东西。改这份清单只影响还没转过去的号。
              </Notice>
            )}
          </div>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        title="删除一转"
        description={
          removing
            ? `确定删除「${removing.label}」（第 ${removing.times} 转，累计 ${levelText(removing.levelNeed)} 级门槛）？` +
              "只能从最后一转删，且不能有玩家已经转到这个次数 —— 两种情况服务端都会拒并说明原因。" +
              "删除只删配置行、不碰存档：已经转到这一转的号，累计等级照旧，只是再也转不了下一转。"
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
