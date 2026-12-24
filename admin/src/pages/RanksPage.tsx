import { useCallback, useEffect, useMemo, useState } from "react";
import { formatTime, PERMISSION, ranksApi } from "../api";
import type { PageResult, Rank, RankCost, RankQuery } from "../api";
import { EntityCard } from "../components/EntityCard";
import { EntityImage } from "../components/entity/EntityImage";
import type { EntityOption } from "../components/entity/catalog";
import { GameConfigDialog } from "../components/GameConfigDialog";
import type { GameConfigFormValue } from "../components/GameConfigDialog";
import { useItemOptions } from "../components/ItemCostEditor";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Input, Spinner, Field } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";

/** 属性摘要（列表列太窄，只报几个关键数；完整数值在编辑弹窗里） */
function attributeSummary(item: Rank): string {
  const a = item.attributes;
  return `生命 ${a.maxHp} · 物攻 ${a.physicalAttack.min}~${a.physicalAttack.max} · 物防 ${a.physicalDefense.min}~${a.physicalDefense.max}`;
}

/** 卡片底部（「编辑」按钮左侧）的消耗摘要：绑定元宝 + 所需道具图标×数量（悬停看全称） */
function RankCostSummary({
  bindGold,
  costs,
  itemById,
}: {
  bindGold: number;
  costs: RankCost[];
  itemById: Map<string, EntityOption>;
}) {
  const feeText = bindGold > 0 ? `${bindGold.toLocaleString("zh-CN")} 绑定元宝` : "0 绑定元宝";
  const full = [
    `晋升消耗：${feeText}`,
    ...costs.map((cost) => `${itemById.get(cost.id)?.label || cost.id} ×${cost.count}`),
  ].join("；");
  return (
    <span
      className="flex max-w-[11rem] min-w-0 items-center gap-1.5 overflow-hidden text-[11px] text-ink-4"
      title={full}
    >
      <span className="shrink-0 font-mono">{bindGold > 0 ? `${bindGold.toLocaleString("zh-CN")} 元宝` : "0 元宝"}</span>
      {costs.slice(0, 2).map((cost) => {
        const option = itemById.get(cost.id);
        const label = option?.label || cost.id;
        return (
          <span key={cost.id} className="flex shrink-0 items-center gap-0.5" title={label}>
            <EntityImage image={option?.image ?? {}} alt={label} size={16} />
            <span className="font-mono">×{cost.count}</span>
          </span>
        );
      })}
      {costs.length > 2 ? <span className="shrink-0 font-mono">+{costs.length - 2}</span> : null}
    </span>
  );
}

/**
 * 军衔配置管理（#250，养成配置第三页）
 *
 * **没有「新建」「删除」**：军衔阶数序列固定（1..100，来自客户端配置，启动时 seed 落库），
 * 只有「编辑」。列表按阶数升序（与转生配置按第几转升序同口径），没有拖动排序。
 * 晋升消耗（绑定元宝）与所需物品道具都在编辑弹窗里直接配置（#2375 / #2377，与转生配置
 * 「转生费用 + 所需道具」同口径）；不再有单独的「军衔成长列表」弹窗（称号 / 战魂仍保留）。
 * 卡片底部在「编辑」按钮左侧直接显示这一阶的元宝 + 道具消耗摘要。
 * 写操作要 `gameConfig:write`，只读观察员能看不能改。
 */
export function RanksPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", tier: "" });
  const [query, setQuery] = useState({ keyword: "", tier: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Rank> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Rank | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** 物品可视化候选：只取后台「物品配置」(items 表) 里真实存在的行（卡片摘要用名称 / 图标） */
  const itemOptions = useItemOptions();
  const itemById = useMemo(() => new Map(itemOptions.map((option) => [option.id, option])), [itemOptions]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await ranksApi.list({
          page,
          size,
          keyword: query.keyword || undefined,
          tier: (query.tier || undefined) as RankQuery["tier"],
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
    setQuery({ keyword: draft.keyword.trim(), tier: draft.tier });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", tier: "" });
    setPage(1);
    setQuery({ keyword: "", tier: "" });
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /** 编辑弹窗提交（部分更新：只发弹窗里有的字段；属性整份替换；晋升消耗在弹窗里直接配置） */
  const submitDialog = async (value: GameConfigFormValue): Promise<boolean> => {
    if (!editing) return false;
    try {
      await ranksApi.update(String(editing.level), {
        label: value.label,
        tier: value.tier,
        description: value.description,
        // 晋升消耗（绑定元宝）与所需道具（#2375 / #2377）；缺省回退当前值
        bindGold: value.bindGold ?? editing.bindGold,
        costs: value.costs ?? editing.costs,
        attributes: value.attributes,
      });
      toastSuccess(`军衔「${value.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="军衔配置"
        description={<>阶数固定 1..100（10 大段 × 10 阶），只可编辑、按阶升序（与转生配置同口径）；晋升消耗（绑定元宝）与所需物品道具都在编辑弹窗里直接改，卡片在「编辑」左侧显示这一阶的消耗。</>}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="衔名 / 大段 / 描述">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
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
        title="军衔列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        {/* 卡片网格（#1444）：军衔没有立绘素材，预览位用阶数大字占位块，与其余三页同一网格 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data?.list.map((item) => (
            <EntityCard
              key={item.level}
              preview={
                <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-lg border border-line bg-surface-3/40">
                  <span className="legend-num text-xl leading-none text-ink-2">{item.level}</span>
                  <span className="mt-0.5 text-[10px] text-ink-5">阶</span>
                </div>
              }
              title={item.label}
              subtitle={`Lv.${item.level}`}
              badge={<Badge tone="muted">{item.tier}</Badge>}
              details={[
                { node: item.description || <span className="text-ink-6">（描述未配置）</span>, title: item.description },
                { node: attributeSummary(item) },
              ]}
              footer={formatTime(item.updatedAt)}
              actions={
                <>
                  <RankCostSummary bindGold={item.bindGold} costs={item.costs ?? []} itemById={itemById} />
                  <Button
                    variant="outline"
                    className="px-2.5 py-1 text-xs"
                    disabled={!canWrite}
                    onClick={() => {
                      setEditing(item);
                      setDialogOpen(true);
                    }}
                  >
                    编辑
                  </Button>
                </>
              }
            />
          ))}
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的军衔" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <GameConfigDialog
        kind="rank"
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

    </div>
  );
}
