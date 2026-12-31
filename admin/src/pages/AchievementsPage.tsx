import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { achievementsApi, formatTime, PERMISSION, titleText } from "../api";
import type { Achievement, AchievementQuery, PageResult } from "../api";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { Pagination } from "../components/Pagination";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { useEntityOptions, useRewardTitleOptions } from "../components/entity/catalog";
import { anyPickerOpen } from "../components/pickerStack";
import { readOnlyHint } from "../components/form-bits";

/** 分类的中文名（与服务端 ACHIEVEMENT_CATEGORY_LABELS 同值） */
const CATEGORY_LABELS: Record<string, string> = {
  level: "等级",
  rebirth: "转生",
  combat: "战斗力",
  kill: "击杀",
};

/** 条件类型的中文名 + 一句「它靠什么推进」 */
const CONDITION_LABELS: Record<string, string> = {
  kill: "累计击杀",
  quest: "累计交付任务",
  level: "累计等级达到",
  combat: "战力达到",
  collect: "持有物品",
  rebirth: "转生次数",
};

/** 累计型条件（进度靠事件记账；其余是查询现算） */
const CUMULATIVE = new Set(["kill", "quest"]);

/** 分类与条件类型的枚举（与 DTO 同值；写成联合类型是为了让保存时的 payload 直接通过类型检查） */
type Category = "level" | "rebirth" | "combat" | "kill";
type ConditionType = "kill" | "quest" | "level" | "combat" | "collect" | "rebirth";

/** 奖励物品的一条（数量用字符串承载，空串不会静默变 0） */
interface RewardItemDraft {
  goodId: string;
  count: string;
}

/** 编辑 / 新建表单的草稿形状（奖励物品是结构化行 + 可视化挑选，不再是「id:数量」文本） */
interface Draft {
  id: string;
  category: Category;
  label: string;
  description: string;
  conditionType: ConditionType;
  conditionTarget: string;
  conditionCount: number;
  bindGold: number;
  exp: number;
  items: RewardItemDraft[];
  rewardTitleId: string;
  sortOrder: number;
  hidden: boolean;
}

/** 一条成就 → 草稿 */
function toDraft(item: Achievement): Draft {
  return {
    id: item.id,
    category: item.category as Category,
    label: item.label,
    description: item.description,
    conditionType: item.condition.type as ConditionType,
    conditionTarget: item.condition.target,
    conditionCount: item.condition.count,
    bindGold: item.rewards.bindGold,
    exp: item.rewards.exp,
    items: item.rewards.items.map((entry) => ({ goodId: entry.goodId, count: String(entry.count) })),
    rewardTitleId: item.rewards.titleId || "",
    sortOrder: item.sortOrder,
    hidden: item.hidden,
  };
}

/** 空草稿（新建用；默认给一条「击杀任意怪 10 只」的骨架，运营改两个数就能用） */
function emptyDraft(): Draft {
  return {
    id: "",
    category: "kill",
    label: "",
    description: "",
    conditionType: "kill",
    conditionTarget: "*",
    conditionCount: 10,
    bindGold: 0,
    exp: 0,
    items: [],
    rewardTitleId: "",
    sortOrder: 0,
    hidden: false,
  };
}

/** 奖励物品行 → DTO 数组（没挑物品 / 数量非法直接抛，交给上层提示） */
function rewardItems(rows: RewardItemDraft[]): Array<{ goodId: string; count: number }> {
  return rows.map((row, index) => {
    const id = row.goodId.trim();
    const amount = Number(row.count);
    if (!id) throw new Error(`第 ${index + 1} 条奖励物品还没挑物品`);
    if (!Number.isInteger(amount) || amount <= 0) throw new Error(`第 ${index + 1} 条奖励物品的数量必须是正整数`);
    return { goodId: id, count: amount };
  });
}

/** 条件的一句人话（列表里给运营看的） */
function conditionSummary(item: Achievement): string {
  const label = CONDITION_LABELS[item.condition.type] ?? item.condition.type;
  if (item.condition.type === "kill") {
    const target = item.condition.target === "*" ? "任意怪" : `怪物 ${item.condition.target}`;
    return `${label}：${target} × ${item.condition.count}`;
  }
  if (item.condition.type === "collect") return `${label}：${item.condition.target} × ${item.condition.count}`;
  if (item.condition.type === "quest") return `${label}：${item.condition.count} 个`;
  if (item.condition.type === "rebirth") return `${label}：完成 ${item.condition.count} 转`;
  return `${label}：${item.condition.count}`;
}

/**
 * 成就配置管理（#401）
 *
 * 与「任务配置」同一取向：**允许动态增删**（成就是运营内容），但删除有一条守卫 ——
 * 有玩家成就记录时会被拒绝，删除前先清记录。
 *
 * 页面上把「累计型 / 状态型」标出来，是因为这两类的**进度来源不同**：
 * 累计型（击杀 / 交付任务）由事件流记账，改门槛只影响「还要再做多少次」；
 * 状态型（等级 / 战力 / 持有）是每次查询按角色当前状态现算，改门槛会立刻改变
 * 所有人的达成状态（把 10 级改成 1 级，所有角色立刻可领）。
 */
export function AchievementsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftFilter, setDraftFilter] = useState({ keyword: "", category: "" });
  const [query, setQuery] = useState({ keyword: "", category: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Achievement> | null>(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<Draft | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  /** 物品候选（奖励物品 + 持有类条件的目标，同一份清单） */
  const itemOptions = useEntityOptions("item");
  /** 奖励称号候选：只列已手动把获取途径设为「通过成就领取」的称号 */
  const rewardTitleOptions = useRewardTitleOptions();
  /**
   * 怪物候选（击杀类条件的目标）
   *
   * 首项是「任意怪（`*`）」—— 成就有相当一部分是「累计击杀 N 只」而不是「打死某一只」，
   * 这个特殊目标得能挑到，否则运营只能又去手打一个 `*`。
   */
  const monsterCatalogOptions = useEntityOptions("monster");
  const monsterOptions = useMemo(
    () => [
      {
        id: "*",
        label: "任意怪",
        note: "任意怪都计入进度（存 *）",
        group: "特殊",
        image: {},
        search: "任意怪 any *",
      },
      ...monsterCatalogOptions,
    ],
    [monsterCatalogOptions],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await achievementsApi.list({
          page,
          size,
          keyword: query.keyword || undefined,
          category: (query.category || undefined) as AchievementQuery["category"],
        }),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draftFilter.keyword.trim(), category: draftFilter.category });
  };

  const resetSearch = () => {
    setDraftFilter({ keyword: "", category: "" });
    setPage(1);
    setQuery({ keyword: "", category: "" });
  };

  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /** 保存（新建走 create，编辑走部分更新） */
  const save = async () => {
    if (!form) return;
    let items: Array<{ goodId: string; count: number }>;
    try {
      items = rewardItems(form.items);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "奖励物品填错了");
      return;
    }
    const payload = {
      category: form.category,
      label: form.label.trim(),
      description: form.description.trim(),
      condition: { type: form.conditionType, target: form.conditionTarget.trim(), count: form.conditionCount },
      rewards: { bindGold: form.bindGold, exp: form.exp, items, titleId: form.rewardTitleId },
      sortOrder: form.sortOrder,
      hidden: form.hidden,
    };
    setSaving(true);
    try {
      if (creating) {
        await achievementsApi.create(payload);
        toastSuccess(`成就「${form.label}」已创建`);
      } else {
        await achievementsApi.update(form.id, payload);
        toastSuccess(`成就「${form.label}」已更新`);
      }
      setForm(null);
      setCreating(false);
      await load();
    } catch {
      /* 错误已由请求层统一提示（目标键不存在 / 重复 id / 奖励物品不存在都走这条） */
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: Achievement) => {
    if (!window.confirm(`确定删除成就「${item.label}」（${item.id}）？仍有玩家成就记录时会被拒绝。`)) return;
    try {
      await achievementsApi.remove(item.id);
      toastSuccess(`成就「${item.label}」已删除`);
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    }
  };

  const cumulative = form ? CUMULATIVE.has(form.conditionType) : false;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="成就配置"
        description={<>seed 自服务端 <code>server/src/shared/achievement-seed.ts</code>，可动态增删；状态型条件的门槛一改，所有人的达成状态立刻变。</>}
        actions={<>
          <Button
 disabled={!canWrite}
 onClick={() => {
              setCreating(true);
              setForm(emptyDraft());
            }}
          >
            新建成就
          </Button>
        </>}
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="id / 名称">
              <Input
                value={draftFilter.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraftFilter({ ...draftFilter, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Field width="w-[140px]" label="分类">
              <Select value={draftFilter.category} onChange={(event) => setDraftFilter({ ...draftFilter, category: event.target.value })}>
                <option value="">全部</option>
                <option value="level">等级</option>
                <option value="rebirth">转生</option>
                <option value="combat">战斗力</option>
                <option value="kill">击杀</option>
              </Select>
            </Field>
      </FilterBar>

      {form ? (
        <Modal
          open
          size="lg"
          title={creating ? "新建成就" : `编辑成就：${form.id}`}
          hint={
            cumulative
              ? "累计型条件：进度由事件流 +1 记账，改门槛只影响「还要再做多少次」。"
              : "状态型条件：进度按角色当前状态现算，改门槛会立刻改变所有人的达成状态。"
          }
          onClose={() => {
            // 奖励物品 / 持有条件的物品选择器叠在本弹窗上：关选择器不该把整份成就表单一起关掉
            if (anyPickerOpen()) return;
            setForm(null);
            setCreating(false);
          }}
          footer={
            <>
              <Button disabled={!canWrite} loading={saving} onClick={() => void save()}>
                保存
              </Button>
              <Button
 variant="outline"
 onClick={() => {
                  setForm(null);
                  setCreating(false);
                }}
              >
                取消
              </Button>
            </>
          }
        >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {creating ? null : (
            <Field label="成就 id" hint="服务端生成，不可修改">
              <Input value={form.id} disabled />
            </Field>
          )}
          <Field label="分类">
            <Select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as Category })}>
              <option value="level">等级</option>
              <option value="rebirth">转生</option>
              <option value="combat">战斗力</option>
              <option value="kill">击杀</option>
            </Select>
          </Field>
          <Field label="名称">
            <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <Field label="分类内顺序" hint="小的在前">
            <Input
              type="number"
              value={form.sortOrder}
              onChange={(event) => setForm({ ...form, sortOrder: Number(event.target.value) || 0 })}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label="描述" hint="达成条件的人话说明（客户端成就墙显示）">
              <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </Field>
          </div>
          <Field label="条件类型">
            <Select
              value={form.conditionType}
              onChange={(event) => setForm({ ...form, conditionType: event.target.value as ConditionType })}
            >
              <option value="kill">累计击杀（事件）</option>
              <option value="quest">累计交付任务（事件）</option>
              <option value="level">累计等级达到（现算）</option>
              <option value="combat">战力达到（现算）</option>
              <option value="collect">持有物品（现算）</option>
              <option value="rebirth">转生次数（现算）</option>
            </Select>
          </Field>
          <Field
            label="条件目标"
            hint={
              form.conditionType === "kill"
                ? "打哪只怪算进度；「任意怪」= 不限（存 *）"
                : form.conditionType === "collect"
                  ? "持有哪些物品算进度：挑一样即可"
                  : "这几类不看目标，留空即可"
            }
          >
            {form.conditionType === "collect" ? (
              // 持有类条件的目标就是物品 id —— 与奖励物品同一个可视化选择器，不用背 id
              <EntityPickButton
                value={form.conditionTarget}
                options={itemOptions}
                kind="item"
                pickerTitle="选择要持有的物品"
                placeholder="点这里挑物品"
                onChange={(goodId) => setForm({ ...form, conditionTarget: goodId })}
              />
            ) : form.conditionType === "kill" ? (
              <EntityPickButton
                value={form.conditionTarget}
                options={monsterOptions}
                kind="monster"
                pickerTitle="选择要击杀的怪物"
                placeholder="点这里挑怪物"
                onChange={(monsterId) => setForm({ ...form, conditionTarget: monsterId })}
              />
            ) : (
              <Input
                value={form.conditionTarget}
                onChange={(event) => setForm({ ...form, conditionTarget: event.target.value })}
              />
            )}
          </Field>
          <Field label="门槛值" hint={cumulative ? "需要累计多少次" : "需要达到多少"}>
            <Input
              type="number"
              value={form.conditionCount}
              onChange={(event) => setForm({ ...form, conditionCount: Number(event.target.value) || 1 })}
            />
          </Field>
          <Field label="未达成时隐藏" hint="客户端折叠、不剧透条件">
            <Select value={form.hidden ? "1" : "0"} onChange={(event) => setForm({ ...form, hidden: event.target.value === "1" })}>
              <option value="0">不隐藏</option>
              <option value="1">隐藏</option>
            </Select>
          </Field>
          <Field label="奖励绑定元宝">
            <Input type="number" value={form.bindGold} onChange={(event) => setForm({ ...form, bindGold: Number(event.target.value) || 0 })} />
          </Field>
          <Field label="奖励经验">
            <Input type="number" value={form.exp} onChange={(event) => setForm({ ...form, exp: Number(event.target.value) || 0 })} />
          </Field>
          <div className="md:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-ink-4">奖励物品（留空表示不给物品）</span>
              <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => setForm({ ...form, items: [...form.items, { goodId: "", count: "1" }] })}
              >
                加一条
              </Button>
            </div>
            {form.items.length === 0 ? (
              <p className="text-xs text-ink-5">没有物品奖励：只发绑定元宝与经验。</p>
            ) : (
              <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-3">
                {form.items.map((entry, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <EntityPickButton
                        value={entry.goodId}
                        options={itemOptions}
                        kind="item"
                        pickerTitle={`选择第 ${index + 1} 条奖励物品`}
                        hint="装备 / 药品 / 材料都在这里。"
                        onChange={(goodId) =>
                          setForm({
                            ...form,
                            items: form.items.map((row, i) => (i === index ? { ...row, goodId } : row)),
                          })
                        }
                      />
                    </div>
                    <span className="text-xs text-ink-6">×</span>
                    <div className="w-24 shrink-0">
                      <Input
                        type="number"
                        min={1}
                        aria-label={`第 ${index + 1} 条奖励数量`}
                        value={entry.count}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            items: form.items.map((row, i) => (i === index ? { ...row, count: event.target.value } : row)),
                          })
                        }
                      />
                    </div>
                    <Button
 variant="ghost"
 className="px-2 py-1 text-xs text-ember-hi"
 onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== index) })}
                    >
                      删除
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="md:col-span-2">
            <Field label="奖励称号" hint="只列出获取途径已手动设为「通过成就领取」的称号；领取成就即获得，可在称号总览佩戴 / 生效">
              <EntityPickButton
                value={form.rewardTitleId}
                options={rewardTitleOptions}
                kind="title"
                pickerTitle="选择奖励称号"
                placeholder="不奖称号"
                hint="先到称号配置页把获取途径改为「通过成就领取」，这里才会列出它。"
                emptyHint="暂无「通过成就领取」的称号：请先在称号配置页设置获取途径。"
                onChange={(rewardTitleId) => setForm({ ...form, rewardTitleId })}
                onClear={() => setForm({ ...form, rewardTitleId: "" })}
              />
            </Field>
          </div>
        </div>        </Modal>
      ) : null}

      <Card
        title="成就列表"
        actions={loading ? <Spinner /> : null}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>id</th>
                <th className={thClass}>分类</th>
                <th className={thClass}>名称 / 描述</th>
                <th className={thClass}>条件</th>
                <th className={thClass}>奖励</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={`${tdClass} font-mono text-xs text-ink-4`}>{item.id}</td>
                  <td className={tdClass}>
                    <Badge tone="muted">{CATEGORY_LABELS[item.category] ?? item.category}</Badge>
                  </td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">
                      {item.label}
                      {item.hidden ? <span className="ml-1 text-xs text-warn/80">（隐藏）</span> : null}
                    </span>
                    <span className="mt-0.5 block max-w-[260px] truncate text-xs text-ink-5" title={item.description}>
                      {item.description}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <span className="block text-xs text-ink-3">{conditionSummary(item)}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-5">
                      {CUMULATIVE.has(item.condition.type) ? "事件记账" : "查询现算"}
                    </span>
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    {item.rewards.bindGold} 绑定元宝 / {item.rewards.exp} 经验
                    {item.rewards.items.length > 0 ? ` / ${item.rewards.items.length} 件物品` : ""}
                    {item.rewards.titleId ? ` / 称号「${titleText(item.rewards.titleId) || item.rewards.titleId}」` : ""}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => {
                          setCreating(false);
                          setForm(toDraft(item));
                        }}
                      >
                        编辑
                      </Button>
                      <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => void remove(item)}
                      >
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
          <EmptyState title="没有匹配的成就" description="换个筛选条件，或新建一条" />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>
    </div>
  );
}
