import { useEffect, useState } from "react";
import { itemsApi } from "../api";
import { EntityImage } from "./entity/EntityImage";
import { EntityPickButton } from "./entity/EntityPickButton";
import type { EntityOption } from "./entity/catalog";
import { Button, Input } from "./ui";

/**
 * 「所需物品道具」清单编辑器（转生配置 / 军衔晋升共用，#2367 / #2377）
 *
 * 与转生 `costs` 同口径：每一行 = 一个后台「物品配置」(`items` 表) 里真实存在的物品 + 数量；
 * 子弹拣仍然只认后台物品（候选由 `useItemOptions` 分页拉全量 items 构造），
 * 服务端写入时还会再验一次存在性 / 重复（`GameConfigService.assertItemCosts`）。
 *
 * 为什么抽出来：转生页与军衔编辑弹窗的清单形态完全一样（标题行 + 空态 + 二维网格行 + 删按钮），
 * 各写一份会慢慢漂开（比如一边允许重复、一边忘了上限）。
 */

/** 一条所需道具的草稿（数量存字符串：输入框允许清空再重打） */
export type ItemCostDraft = { id: string; count: string };

/** 提交给服务端的单条形状（`kind` 固定 item；绑定元宝走各自独立的费用字段） */
export type ItemCostInput = { kind: "item"; id: string; count: number };

/** 与服务端 `REBIRTH_COSTS_MAX` / `RANK_COSTS_MAX` 对齐 */
export const ITEM_COSTS_MAX = 20;
/** 与服务端 `REBIRTH_COST_COUNT_MAX` / `RANK_COST_COUNT_MAX` 对齐 */
export const ITEM_COST_COUNT_MAX = 999_999;

export function emptyItemCostDraft(): ItemCostDraft {
  return { id: "", count: "1" };
}

/** 已有清单 → 草稿（弹窗回填） */
export function itemCostDraftsOf(costs: ReadonlyArray<{ id: string; count: number }>): ItemCostDraft[] {
  return costs.map((cost) => ({ id: cost.id, count: String(cost.count) }));
}

/** 草稿 → 服务端形状；调用方先用 `itemCostDraftErrors` 拦住非法行 */
export function toItemCostInputs(costs: ItemCostDraft[]): ItemCostInput[] {
  return costs.map((cost) => ({
    kind: "item",
    id: cost.id.trim(),
    count: Math.floor(Number(cost.count)),
  }));
}

/** 草稿即时校验（显示层拦截；物品存在性由服务端权威校验） */
export function itemCostDraftErrors(costs: ItemCostDraft[]): string[] {
  const errors: string[] = [];
  if (costs.length > ITEM_COSTS_MAX) errors.push(`最多配 ${ITEM_COSTS_MAX} 条所需道具`);
  const seen = new Set<string>();
  costs.forEach((cost, index) => {
    const where = `第 ${index + 1} 条`;
    if (!cost.id.trim()) errors.push(`${where} 还没挑物品`);
    const count = Number(cost.count);
    if (!Number.isInteger(count) || count < 1 || count > ITEM_COST_COUNT_MAX) {
      errors.push(`${where} 的数量要是 1 ~ ${ITEM_COST_COUNT_MAX} 的整数`);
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

/**
 * 后台「物品配置」(items 表) 全量候选
 *
 * 分页拉齐（管理端列表 size 上限 100，避免只列前 100 件）；`enabled = false` 时不发请求
 * （军衔编辑弹窗只在 `kind === "rank"` 时用到）。
 */
export function useItemOptions(enabled = true): EntityOption[] {
  const [options, setOptions] = useState<EntityOption[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const loadItems = async () => {
      const out: EntityOption[] = [];
      try {
        for (let current = 1; ; current += 1) {
          const result = await itemsApi.list({ page: current, size: 100 });
          for (const item of result.list) out.push(itemOptionOf(item));
          if (result.list.length < 100 || current * 100 >= result.total) break;
        }
      } catch {
        /* 错误已由请求层统一提示；候选空清单会给出明确提示 */
      }
      if (alive) setOptions(out);
    };
    void loadItems();
    return () => {
      alive = false;
    };
  }, [enabled]);
  return options;
}

/**
 * 卡片底部（「编辑」按钮左侧）的消耗摘要：绑定元宝 + 所需道具图标×数量（悬停看全称）
 *
 * 称号 / 战魂 / 军衔三页共用；`title` 只影响悬停提示的前缀（升级消耗 / 晋升消耗）。
 */
export function ItemCostSummary({
  bindGold,
  costs,
  itemById,
  title = "晋升消耗",
}: {
  bindGold: number;
  costs: ReadonlyArray<{ id: string; count: number }>;
  itemById: Map<string, EntityOption>;
  title?: string;
}) {
  const feeText = bindGold > 0 ? `${bindGold.toLocaleString("zh-CN")} 绑定元宝` : "0 绑定元宝";
  const full = [
    `${title}：${feeText}`,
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

/** 清单编辑器本体（标题行 + 空态 / 二维网格）；错误提示与口径说明由调用方在下方渲染 */
export function ItemCostEditor({
  subject,
  costs,
  options,
  onChange,
}: {
  /** 场景名：「转生」/「晋升」（只影响文案） */
  subject: string;
  costs: ItemCostDraft[];
  options: EntityOption[];
  onChange: (next: ItemCostDraft[]) => void;
}) {
  const update = (index: number, patch: Partial<ItemCostDraft>) => {
    onChange(costs.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const add = () => {
    if (costs.length >= ITEM_COSTS_MAX) return;
    onChange([...costs, emptyItemCostDraft()]);
  };
  const remove = (index: number) => {
    onChange(costs.filter((_, i) => i !== index));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-3">
          {subject}所需道具
          <span className="ml-1.5 font-normal text-ink-5">
            共 {costs.length} / {ITEM_COSTS_MAX} 条 · 只从后台「物品配置」里挑 · 留空 = 无额外道具
          </span>
        </span>
        <Button
          variant="outline"
          className="px-2.5 py-1 text-xs"
          disabled={costs.length >= ITEM_COSTS_MAX}
          onClick={add}
        >
          加一条
        </Button>
      </div>

      {costs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line bg-surface-0/40 px-3 py-4 text-center text-xs text-ink-5">
          没有额外道具消耗。点「加一条」从后台「物品配置」里挑{subject}需要的物品。
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-surface-0/40">
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 border-b border-line bg-surface-2/40 px-2 py-1.5 text-[11px] text-ink-5">
            <span>物品道具</span>
            <span>数量</span>
            <span aria-hidden="true" />
          </div>
          <div className="divide-y divide-line/60">
            {costs.map((cost, index) => (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 px-2 py-1.5"
              >
                <EntityPickButton
                  value={cost.id}
                  options={options}
                  kind="item"
                  pickerTitle={`选择第 ${index + 1} 条的${subject}道具`}
                  placeholder="点这里挑物品"
                  hint="只列后台「物品配置」里已配置的物品（材料 / 其他）。要改候选请先在「物品配置」新建或编辑。"
                  emptyHint="物品配置里还没有物品 —— 先到「物品配置」新建"
                  onChange={(id) => update(index, { id })}
                />

                <Input
                  type="number"
                  min={1}
                  max={ITEM_COST_COUNT_MAX}
                  value={cost.count}
                  aria-label={`第 ${index + 1} 条消耗数量`}
                  onChange={(event) => update(index, { count: event.target.value })}
                />
                <Button
                  variant="danger"
                  className="px-2 py-1 text-xs"
                  aria-label={`删除第 ${index + 1} 条消耗`}
                  onClick={() => remove(index)}
                >
                  删
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
