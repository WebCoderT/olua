import { useMemo, useState } from "react";
import type { GiftPackItem } from "../../api";
import { Button, Input } from "../ui";
import { EntityImage } from "./EntityImage";
import { EntityPicker } from "./EntityPicker";
import type { EntityOption } from "./catalog";

/** 与服务端 `GIFT_PACK_ITEM_COUNT_MAX` / `MailAttachmentDto` 同档（都是 1 ~ 9999） */
export const GIFT_ITEM_COUNT_MAX = 9999;

/**
 * 「物品 id × 数量」可视化清单编辑器（礼包内容 / 建号邮件附件 / 单发与群发邮件附件共用）
 *
 * 四处的数据形状完全一致（`{ goodId, count }`，礼包随机模式另带可选 `weight`），
 * 统一到这一份组件，避免同一类清单写四份、交互与校验慢慢漂开。
 *
 * 交互口径：
 * - 每行显示真实图标 / 名字 / id（字典里没有的 id 照实标出来），「换」替换物品、「移除」删行；
 * - 「+ 添加物品」单选追加，「批量添加」一次勾多件统一数量（已有 id 自动跳过，不覆盖原数量）；
 * - `showWeight` 只在礼包随机模式打开权重列；
 * - `disabled` 时整段纯文本展示，不渲染可编辑控件。
 */
export function ItemCountList({
  items,
  options,
  onChange,
  title = "内容清单",
  maxItems = 60,
  showWeight = false,
  disabled = false,
  emptyHint = "还没有内容。点「添加物品」挑一件，或点「批量添加」一次勾多件。",
  pickerHint,
}: {
  items: GiftPackItem[];
  options: EntityOption[];
  onChange: (next: GiftPackItem[]) => void;
  title?: string;
  /** 与各自服务端 DTO 的 ArrayMaxSize 对齐（礼包 60 / 建号邮件附件 20） */
  maxItems?: number;
  showWeight?: boolean;
  disabled?: boolean;
  emptyHint?: string;
  /** 覆盖选择器里的提示文案（两处业务语义不同） */
  pickerHint?: string;
}) {
  /** 当前在给哪一条挑物品（null = 不开；-1 = 追加新条目） */
  const [pickIndex, setPickIndex] = useState<number | null>(null);
  /** 选择器是多选批量添加，还是单选替换 / 追加 */
  const [pickBatch, setPickBatch] = useState(false);
  /** 新条目的数量（选择器里先定数量再确认） */
  const [pickCount, setPickCount] = useState(1);
  /** 批量添加时每条的默认数量 */
  const [batchCount, setBatchCount] = useState(1);

  const optionById = useMemo(() => new Map(options.map((option) => [option.id, option])), [options]);

  const normalizeCount = (count: number) => Math.min(GIFT_ITEM_COUNT_MAX, Math.max(1, Math.floor(count) || 1));
  const normalizeWeight = (weight: number) => Math.min(GIFT_ITEM_COUNT_MAX, Math.max(1, Math.floor(weight) || 1));

  /** 选好物品：替换指定条目（-1 = 追加新条目） */
  const onPick = (goodId: string) => {
    if (pickIndex === null || pickBatch) return;
    const count = normalizeCount(pickCount);
    if (pickIndex === -1) {
      if (items.length < maxItems && !items.some((item) => item.goodId === goodId)) {
        onChange([...items, { goodId, count }]);
      }
    } else {
      onChange(items.map((item, index) => (index === pickIndex ? { ...item, goodId, count } : item)));
    }
    setPickIndex(null);
  };

  /** 批量添加：一次勾选多件，数量统一取批量数量；清单里已有的 id 跳过，不 silently 覆盖数量 */
  const onPickMany = (ids: string[]) => {
    const existing = new Set(items.map((item) => item.goodId));
    const count = normalizeCount(batchCount);
    const additions = ids
      .filter((id) => !existing.has(id))
      .slice(0, Math.max(0, maxItems - items.length))
      .map((goodId) => ({ goodId, count }));
    if (additions.length) onChange([...items, ...additions]);
    setPickIndex(null);
    setPickBatch(false);
  };

  const setItemCount = (index: number, count: number) => {
    onChange(items.map((item, i) => (i === index ? { ...item, count: normalizeCount(count) } : item)));
  };

  const setItemWeight = (index: number, weight: number) => {
    onChange(items.map((item, i) => (i === index ? { ...item, weight: normalizeWeight(weight) } : item)));
  };

  const removeItem = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
  };

  const full = items.length >= maxItems;
  const defaultPickerHint = pickBatch
    ? `点若干项勾选，底部「加入 N 项」一次带回；每条数量统一取批量数量 ${batchCount}。清单里已有的 id 会自动跳过。`
    : pickerHint ?? "从背包物品里挑一件放进清单（装备 / 药品 / 材料 / 货币道具 / 卷轴 / 技能书 / 回城石 / 红包 / 礼包）";

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink-2">
            {title}（{items.length} 种）
          </span>
          {disabled ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-5">批量数量</span>
              <div className="w-16">
                <Input
                  type="number"
                  min={1}
                  max={GIFT_ITEM_COUNT_MAX}
                  value={String(batchCount)}
                  onChange={(event) => setBatchCount(normalizeCount(Number(event.target.value)))}
                />
              </div>
              <Button
 variant="outline"
 disabled={full}
 onClick={() => { setPickIndex(-1); setPickBatch(true); }}
              >
                批量添加
              </Button>
              <Button
 variant="outline"
 disabled={full}
 onClick={() => { setPickIndex(-1); setPickBatch(false); setPickCount(1); }}
              >
                + 添加物品
              </Button>
            </div>
          )}
        </div>

        {items.length === 0 ? (
          <p className="text-xs text-ink-5">{emptyHint}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item, index) => {
              const option = optionById.get(item.goodId);
              return (
                <div key={`${item.goodId}-${index}`} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                  <EntityImage image={option?.image ?? {}} alt={option?.label ?? item.goodId} size={32} />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-ink-1" title={option?.label ?? item.goodId}>
                      {option?.label ?? item.goodId}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-5" title={item.goodId}>
                      {option ? item.goodId : `${item.goodId} · 字典里没有这个 id`}
                    </span>
                  </div>
                  {disabled ? (
                    <span className="text-xs text-ink-3">×{item.count}</span>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-ink-5">数量</span>
                        <div className="w-20">
                          <Input
                            type="number"
                            min={1}
                            max={GIFT_ITEM_COUNT_MAX}
                            value={String(item.count)}
                            onChange={(event) => setItemCount(index, Number(event.target.value))}
                          />
                        </div>
                      </div>
                      {showWeight ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-ink-5">权重</span>
                          <div className="w-16">
                            <Input
                              type="number"
                              min={1}
                              max={GIFT_ITEM_COUNT_MAX}
                              value={String(item.weight ?? 1)}
                              onChange={(event) => setItemWeight(index, Number(event.target.value))}
                            />
                          </div>
                        </div>
                      ) : null}
                      <Button
 variant="ghost"
 onClick={() => { setPickIndex(index); setPickBatch(false); setPickCount(item.count); }}
                      >
                        换
                      </Button>
                      <Button variant="ghost" onClick={() => removeItem(index)}>
                        移除
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <EntityPicker
        open={pickIndex !== null}
        title={pickBatch ? "批量选择物品" : "选择物品"}
        hint={defaultPickerHint}
        options={options}
        multiple={pickBatch}
        current={!pickBatch && pickIndex !== null && pickIndex >= 0 ? items[pickIndex]?.goodId : undefined}
        onSelect={onPick}
        onSelectMany={onPickMany}
        onClose={() => { setPickIndex(null); setPickBatch(false); }}
      />
    </>
  );
}
