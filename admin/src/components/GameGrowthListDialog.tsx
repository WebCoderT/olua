import { useCallback, useEffect, useRef, useState } from "react";
import { ranksApi, soulsApi, titlesApi } from "../api";
import { Modal } from "./Modal";
import { Button, EmptyState, Input, Spinner, tableClass, tdClass, thClass, theadClass } from "./ui";
import { toastError, toastSuccess } from "../store/toast";

/**
 * 成长列表一行
 *
 * `key` 是「这一行的身份」：称号用行 `id`（#1727 起没有等级号）、战魂 / 军衔用阶数。
 * 表格里**不展示**它 —— 顺序由「顺序」列（拖动后的位置）说，编号对运营没有意义。
 */
interface GrowthItem {
  key: number;
  label: string;
  bindGold: number;
}

/** 一种成长列表的文案与接口适配（title/soul 可拖动排序；rank 顺序天然按阶，只做价格视图） */
interface GrowthKindConf {
  heading: string;
  /** 档位列的表头；`null` = 不展示（称号的行 id 是内部编号，运营不需要看） */
  levelLabel: string | null;
  priceLabel: string;
  saveLabel: string;
  priceInvalid: string;
  savedPrice: (item: GrowthItem) => string;
  fetch: () => Promise<GrowthItem[]>;
  /** 提交整串顺序（称号传 ids、战魂传阶数、军衔不排序） */
  reorder: (keys: number[]) => Promise<unknown>;
  updatePrice: (key: number, bindGold: number) => Promise<unknown>;
  /** 是否允许拖动排序（军衔顺序天然按阶，不允许） */
  sortable: boolean;
  empty: { title: string; description: string };
}

const KIND_CONF: Record<"title" | "soul" | "rank", GrowthKindConf> = {
  title: {
    heading: "称号成长列表",
    // #1727 起称号没有等级号：行 id 是内部编号，「第几档」只由顺序列体现
    levelLabel: null,
    priceLabel: "升级价格",
    saveLabel: "保存价格",
    priceInvalid: "升级价格必须是不小于 0 的整数",
    savedPrice: (item) => `称号「${item.label}」的升级价格已保存`,
    fetch: async () => (await titlesApi.upgradeList()).map((row) => ({ key: row.id, label: row.label, bindGold: row.bindGold })),
    reorder: (ids: number[]) => titlesApi.reorderUpgradeList({ ids }),
    updatePrice: (id: number, bindGold: number) => titlesApi.update(String(id), { bindGold }),
    sortable: true,
    empty: {
      title: "成长列表还是空的",
      description: "在称号列表里把某个称号的获得渠道改为「称号升级」，它就会出现在这里",
    },
  },
  soul: {
    heading: "战魂成长列表",
    levelLabel: "阶数",
    priceLabel: "升级消耗",
    saveLabel: "保存消耗",
    priceInvalid: "升级消耗必须是不小于 0 的整数",
    savedPrice: (item) => `战魂「${item.label}」的升级消耗已保存`,
    fetch: async () => (await soulsApi.upgradeList()).map((row) => ({ key: row.level, label: row.label, bindGold: row.bindGold })),
    reorder: (levels: number[]) => soulsApi.reorderUpgradeList({ levels }),
    updatePrice: (level: number, bindGold: number) => soulsApi.update(String(level), { bindGold }),
    sortable: true,
    empty: {
      title: "成长列表还是空的",
      description: "战魂配置 seed 后 37 阶会自动全量进入这里",
    },
  },
  rank: {
    heading: "军衔成长列表",
    levelLabel: "阶数",
    priceLabel: "晋升消耗",
    saveLabel: "保存消耗",
    priceInvalid: "晋升消耗必须是不小于 0 的整数",
    savedPrice: (item) => `军衔「${item.label}」的晋升消耗已保存`,
    // 军衔 100 阶全量就是成长链，顺序天然按阶（#250）：走主列表接口取全量一页
    fetch: async () => (await ranksApi.list({ page: 1, size: 100 })).list.map((row) => ({ key: row.level, label: row.label, bindGold: row.bindGold })),
    // 军衔不需要拖动排序（sortable: false，handleDrop 不会走到这里）
    reorder: async () => undefined,
    updatePrice: (level: number, bindGold: number) => ranksApi.update(String(level), { bindGold }),
    sortable: false,
    empty: {
      title: "成长列表还是空的",
      description: "军衔配置 seed 后 100 阶会自动全量进入这里",
    },
  },
} as const;

/**
 * 成长列表弹窗（称号 / 战魂 / 军衔共用，#239/#250）
 *
 * 独立于主列表的「升级链」视图：拖动整行调顺序（顺序只由 `upgrade_order` 决定）+ 行内改价格。
 * 军衔（#250）顺序天然按阶，**不可拖动**（`sortable: false`），弹窗只做价格与属性视图。
 * 价格唯一显示/修改口就在这里（#232/#234）；数据在**每次打开时**现拉，
 * 弹窗自己管自己的状态，页面只负责开关 —— 主列表的编辑保存不影响它。
 *
 * 权限：无 `gameConfig:write` 的观察员可以看顺序与价格，拖动与改价都被禁用。
 */
export function GameGrowthListDialog({
  kind,
  open,
  canWrite,
  onClose,
}: {
  kind: "title" | "soul" | "rank";
  open: boolean;
  canWrite: boolean;
  onClose: () => void;
}) {
  const conf = KIND_CONF[kind];
  const [items, setItems] = useState<GrowthItem[]>([]);
  const [loading, setLoading] = useState(true);
  /** 正在拖动的行下标（dragstart 记下、drop 消费） */
  const dragFrom = useRef<number | null>(null);
  /** 行内价格草稿：行键 → 输入框里的字符串（未碰过的行跟随服务端值） */
  const [priceDraft, setPriceDraft] = useState<Record<number, string>>({});
  const [savingPriceKey, setSavingPriceKey] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await conf.fetch();
      setItems(list);
      setPriceDraft(Object.fromEntries(list.map((item) => [item.key, String(item.bindGold)])));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [conf]);

  // 每次打开都现拉一份（价格可能在主列表编辑或上次弹窗后被改过）
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  /** 拖动落位：本地先换好顺序（乐观更新），再把整串顺序提交服务端；失败回滚重拉 */
  const handleDrop = async (to: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (!conf.sortable || from === null || from === to || !canWrite) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next);
    try {
      await conf.reorder(next.map((item) => item.key));
      toastSuccess("成长列表顺序已保存");
    } catch {
      await load();
    }
  };

  /** 行内保存价格（走主列表的部分更新接口，只改 bindGold） */
  const savePrice = async (item: GrowthItem) => {
    const value = Number(priceDraft[item.key]);
    if (!Number.isInteger(value) || value < 0) {
      toastError(conf.priceInvalid);
      return;
    }
    setSavingPriceKey(item.key);
    try {
      await conf.updatePrice(item.key, value);
      toastSuccess(conf.savedPrice(item));
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSavingPriceKey(null);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      size="lg"
      title={conf.heading}
      hint={
        canWrite
          ? conf.sortable
            ? "拖动整行调整升级顺序；价格在这里显示和修改（主列表与编辑弹窗均不涉及价格）。"
            : "顺序天然按阶，无需拖动；价格在这里显示和修改（主列表与编辑弹窗均不涉及价格）。"
          : "当前角色没有「修改养成配置」权限：可以看顺序与价格，不能拖动或改价。"
      }
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {loading ? <Spinner /> : null}

        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>顺序</th>
                {conf.levelLabel ? <th className={thClass}>{conf.levelLabel}</th> : null}
                <th className={thClass}>名称</th>
                <th className={thClass}>{conf.priceLabel}</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr
                  key={item.key}
                  draggable={canWrite && conf.sortable}
                  onDragStart={() => {
                    dragFrom.current = index;
                  }}
                  onDragOver={(event) => {
                    if (canWrite && conf.sortable) event.preventDefault();
                  }}
                  onDrop={() => void handleDrop(index)}
                  className={`transition hover:bg-surface-4/30 ${canWrite && conf.sortable ? "cursor-grab active:cursor-grabbing" : ""}`}
                >
                  <td className={`${tdClass} tabular-nums text-ink-4`}>{index + 1}</td>
                  {conf.levelLabel ? <td className={tdClass}>{item.key}</td> : null}
                  <td className={tdClass}>
                    <span className="font-medium text-ink-1">{item.label}</span>
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-2">
                      <div className="w-28">
                        <Input
                          type="number"
                          min={0}
                          value={priceDraft[item.key] ?? String(item.bindGold)}
                          disabled={!canWrite}
                          onChange={(event) => setPriceDraft({ ...priceDraft, [item.key]: event.target.value })}
                        />
                      </div>
                      <Button
                        variant="outline"
                        className="px-2.5 py-1 text-xs"
                        loading={savingPriceKey === item.key}
                        disabled={!canWrite || Number(priceDraft[item.key]) === item.bindGold}
                        onClick={() => void savePrice(item)}
                      >
                        {conf.saveLabel}
                      </Button>
                    </div>
                  </td>
                  <td className={`${tdClass} text-right text-xs text-ink-6`}>
                    {canWrite && conf.sortable ? "拖动整行调整顺序" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && items.length === 0 ? <EmptyState title={conf.empty.title} description={conf.empty.description} /> : null}
      </div>
    </Modal>
  );
}
