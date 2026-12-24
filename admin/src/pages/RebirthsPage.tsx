import { useCallback, useEffect, useMemo, useState } from "react";
import { formatTime, PERMISSION, rebirthsApi } from "../api";
import type { CreateRebirth, Rebirth, RebirthCost, RebirthCostInput, RebirthPage, UpdateRebirth } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { EntityImage } from "../components/entity/EntityImage";
import { entityImage, entityLabel, useEntityOptions } from "../components/entity/catalog";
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
  Select,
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

/** 与服务端 `REBIRTH_COSTS_MAX` / `REBIRTH_COST_COUNT_MAX` 对齐（显示层提示，权威在服务端） */
const COSTS_MAX = 20;
const COST_COUNT_MAX = 999_999;

type CostKind = RebirthCost["kind"];
const COST_KIND_LABELS: Record<CostKind, string> = {
  bindGold: "绑定元宝",
  money: "货币道具",
  item: "物品道具",
};
const COST_KINDS: readonly CostKind[] = ["bindGold", "money", "item"];

/** 弹窗里编辑的字段（新建 / 编辑共用；`times` 只在编辑时只读展示） */
type CostDraft = { kind: CostKind; id: string; count: string };
type RebirthForm = {
  levelNeed: number;
  label: string;
  costs: CostDraft[];
};

/** 数字带千分位：门槛动辄上万，位数一眼看得清 */
function levelText(value: number): string {
  return value.toLocaleString("zh-CN");
}

function costsOf(costs: RebirthCost[]): CostDraft[] {
  return (costs ?? []).map((cost) => ({
    kind: cost.kind,
    id: cost.id,
    count: String(cost.count),
  }));
}

function emptyCostDraft(): CostDraft {
  return { kind: "bindGold", id: "", count: "1" };
}

/** 草稿 → 服务端形状；调用方先用 `costDraftErrors` 拦住非法行 */
function toCostInputs(costs: CostDraft[]): RebirthCostInput[] {
  return costs.map((cost) => ({
    kind: cost.kind,
    id: cost.kind === "bindGold" ? "" : cost.id.trim(),
    count: Math.floor(Number(cost.count)),
  }));
}

/** 草稿即时校验（显示层拦截；存在性 / 货币与物品分流由服务端权威校验） */
function costDraftErrors(costs: CostDraft[]): string[] {
  const errors: string[] = [];
  if (costs.length > COSTS_MAX) errors.push(`一转最多配 ${COSTS_MAX} 条消耗`);
  const seen = new Set<string>();
  costs.forEach((cost, index) => {
    const where = `第 ${index + 1} 条`;
    if (cost.kind !== "bindGold" && !cost.id.trim()) errors.push(`${where} 还没挑${COST_KIND_LABELS[cost.kind]}`);
    const count = Number(cost.count);
    if (!Number.isInteger(count) || count < 1 || count > COST_COUNT_MAX) {
      errors.push(`${where} 的数量要是 1 ~ ${COST_COUNT_MAX} 的整数`);
    }
    const key = `${cost.kind}:${cost.kind === "bindGold" ? "" : cost.id.trim()}`;
    if (seen.has(key)) errors.push(`${where} 与前面的重复了，同一种消耗请改数量`);
    seen.add(key);
  });
  return errors;
}

/** 列表里的「所需道具」摘要：图标 + 名字 + 数量，空清单直说无额外消耗 */
function CostSummary({ costs }: { costs: RebirthCost[] }) {
  if (!costs.length) return <span className="text-xs text-ink-5">无额外道具</span>;
  return (
    <div className="flex flex-col gap-1">
      {costs.map((cost, index) => {
        const id = cost.kind === "bindGold" ? "" : cost.id;
        const label = cost.kind === "bindGold" ? "绑定元宝" : entityLabel("item", id) || id;
        const image = cost.kind === "bindGold" ? {} : entityImage("item", id);
        return (
          <div key={`${cost.kind}:${id}:${index}`} className="flex items-center gap-1.5 text-xs">
            <EntityImage image={image} alt={label} size={20} />
            <span className="truncate text-ink-2" title={`${COST_KIND_LABELS[cost.kind]} · ${label}（${id || "账本"}）`}>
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
 * 转生配置（#1781 / #2073）
 *
 * 一行 = 一转。两条规则都写在服务端（`GameConfigService.createRebirth` / `updateRebirth`），
 * 这里只负责把它们说清楚，不做客户端侧的第二套判定：
 * - `times` 从 1 起**连续**：新建永远接在最后一转后面，不接受指定次数；
 * - `levelNeed` **严格递增**：第 2 转必须比第 1 转高，否则「转生」会变成刷次数。
 * - `costs` 是转生时额外消耗的道具清单（绑定元宝 / 货币道具 / 物品道具），整份替换；
 *   空数组 = 只按累计等级门槛转生，兼容存量配置。
 *
 * **门槛判的是累计等级**（口径写在 `common/utils/rebirth.util.ts`）：
 * 第 N 转要求「当前等级 + 最后一转门槛」达到 `levelNeed`；转生后当前等级回到 1 级，
 * 累计等级基准记成本转门槛。所以 1 转后 1 级 = 累计 61 级，练回 60 级就够第 2 转。
 * 属性按累计等级取等级曲线（1 转 1 级 = 61 级属性），没有单独的转生倍率。
 *
 * 改门槛 / 道具只影响**还没转过去**的号（已转过的历史记在存档里）。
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
  const [form, setForm] = useState<RebirthForm>({ levelNeed: LEVEL_STEP, label: "", costs: [] });
  const [saving, setSaving] = useState(false);
  /** 待删除的行（二次确认弹窗） */
  const [removing, setRemoving] = useState<Rebirth | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  /** 物品可视化候选（按 catalog 分组拆出「货币道具」与「非货币道具」） */
  const allItemOptions = useEntityOptions("item");
  const moneyOptions = useMemo(
    () => allItemOptions.filter((option) => option.group === "货币道具"),
    [allItemOptions],
  );
  const itemOptions = useMemo(
    () => allItemOptions.filter((option) => option.group !== "货币道具"),
    [allItemOptions],
  );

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
      costs: [],
    });
  };

  const openEdit = (item: Rebirth) => {
    setEditing(item);
    setForm({ levelNeed: item.levelNeed, label: item.label, costs: costsOf(item.costs) });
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
    const body: CreateRebirth = { levelNeed: form.levelNeed, costs: toCostInputs(form.costs) };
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
  const costErrors = costDraftErrors(form.costs);
  const formInvalid = needInvalid || costErrors.length > 0 || (!creating && !form.label.trim());

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="转生配置"
        description={
          <>
            一行 = 一转。达标判据是「累计等级」：当前等级 + 最后一转的门槛达到这一转的数值就能转，
            转完当前等级回到 1 级、经验清零，所以每一转都要重练 60 级。属性按累计等级取等级曲线
            （1 转 1 级 = 61 级属性），没有单独的倍率；累计等级只涨不跌，进图 / 穿戴 / 打怪经验都按它判。
            达标后还需交齐「所需道具」（绑定元宝 / 货币道具 / 物品道具），任一项不足整单拒绝、不扣任何道具。
            改门槛 / 道具只影响还没转过去的号。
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
                      <CostSummary costs={item.costs} />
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
              ? "第几转由服务端按 max+1 分配（不接受指定），所以只需要填门槛、名称和所需道具。"
              : "整份提交下方字段。第几转是主键，不可修改 —— 改它等于把「第 2 转」变成「第 3 转」，已经转过的历史会对不上；所需道具留空会清空这一转的消耗。"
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

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-3">
                转生所需道具
                <span className="ml-1.5 font-normal text-ink-5">
                  共 {form.costs.length} / {COSTS_MAX} 条 · 留空 = 只按等级门槛转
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
                没有额外道具消耗 —— 累计等级达标即可转生。点「加一条」配置绑定元宝、货币道具或物品道具。
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-line bg-surface-0/40">
                <div className="grid grid-cols-[7rem_minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 border-b border-line bg-surface-2/40 px-2 py-1.5 text-[11px] text-ink-5">
                  <span>类别</span>
                  <span>道具</span>
                  <span>数量</span>
                  <span aria-hidden="true" />
                </div>
                <div className="divide-y divide-line/60">
                  {form.costs.map((cost, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-[7rem_minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 px-2 py-1.5"
                    >
                      <Select
                        value={cost.kind}
                        aria-label={`第 ${index + 1} 条消耗类别`}
                        onChange={(event) =>
                          updateCost(index, { kind: event.target.value as CostKind, id: "" })
                        }
                      >
                        {COST_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {COST_KIND_LABELS[kind]}
                          </option>
                        ))}
                      </Select>

                      {cost.kind === "bindGold" ? (
                        <div className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-2 py-1.5 text-xs text-ink-3">
                          <span className="truncate">角色账本 · 绑定元宝</span>
                        </div>
                      ) : (
                        <EntityPickButton
                          value={cost.id}
                          options={cost.kind === "money" ? moneyOptions : itemOptions}
                          kind="item"
                          pickerTitle={`选择第 ${index + 1} 条的${COST_KIND_LABELS[cost.kind]}`}
                          placeholder={cost.kind === "money" ? "点这里挑货币道具" : "点这里挑物品道具"}
                          hint={
                            cost.kind === "money"
                              ? "只列货币道具（money_items 表）。门槛达标后从背包扣对应货币道具。"
                              : "只列非货币道具（装备 / 药品 / 材料 / 卷轴等）。门槛达标后从背包扣对应物品。"
                          }
                          emptyHint="候选清单为空 —— 先确认客户端物品字典已加载"
                          onChange={(id) => updateCost(index, { id })}
                        />
                      )}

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
                等级门槛与道具清单全部满足才会转生；绑定元宝取自角色账本，货币道具与物品道具取自背包，
                任一项不足整单拒绝、不扣任何道具。改这份清单只影响还没转过去的号。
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
