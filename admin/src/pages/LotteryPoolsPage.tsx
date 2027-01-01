import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activitiesApi, formatTime, lotteryApi, PERMISSION } from "../api";
import type { ActivityEntry, CreateLotteryPool, LotteryPool, LotteryPoolDetail, LotteryPoolPage, SaveLotteryItems, UpdateLotteryPool } from "../api";
import { anyPickerOpen } from "../components/pickerStack";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { EntityPicker } from "../components/entity/EntityPicker";
import { useDropItemOptions } from "../components/entity/catalog";
import { readOnlyHint } from "../components/form-bits";
import { hasPermission } from "../store/session";
import { toastError, toastSuccess } from "../store/toast";

/** 与服务端常量对齐的输入上限（只做输入框提示与夹取，权威校验在服务端） */
const COST_MAX = 100_000_000;
const DAILY_LIMIT_MAX = 100_000;
const WEIGHT_MAX = 1_000_000;
const COUNT_MAX = 999;
const ITEMS_PER_POOL_MAX = 100;
/** 同时启用的奖池上限（与服务端 LOTTERY_ENABLED_POOL_MAX 同口径；这里只做提示，权威在服务端） */
const ENABLED_POOL_MAX = 5;

/** 池子弹窗里编辑的字段（新建 / 编辑共用；物品清单走独立的「物品」弹窗整份替换） */
type PoolForm = {
  name: string;
  activityKey: string;
  costBindGold: number;
  dailyLimit: number;
  enabled: boolean;
  sortOrder: number;
};

function emptyPoolForm(sortOrder = 0): PoolForm {
  return { name: "", activityKey: "", costBindGold: 100, dailyLimit: 0, enabled: true, sortOrder };
}

/** 物品条目编辑态（新建行缺省：权重 1、发 1 件、不是大奖） */
type ItemDraft = { goodId: string; weight: number; count: number; isGrand: boolean };

/**
 * 物品行栅格：拖柄 / 序 / 物品 / 大奖 / 权重 / 概率 / 数量 / 删
 * （与掉落条目编辑器同一套骨架，多出来两列是 #2051 的排序手柄与大奖勾选）
 */
const ITEM_GRID = "grid grid-cols-[1.5rem_1.5rem_minmax(0,1fr)_3rem_5rem_4.5rem_4.5rem_1.75rem] items-center gap-2";

/** 概率的本地预览：weight / Σweight（保存后以服务端回执为准） */
function chancePctOf(items: ItemDraft[], weight: number): string {
  const total = items.reduce((sum, item) => sum + Math.max(1, item.weight), 0);
  if (total <= 0) return "—";
  return `${Math.round((Math.max(1, weight) / total) * 10000) / 100}%`;
}

/**
 * 抽奖奖池（#1818）
 *
 * 池子由运营自己开（服务端 max+1 分配 id、删后不复用）；奖品从**已有物品**里挑，
 * 只配权重不配概率 —— 概率 = weight / Σweight，服务端算、服务端 roll。
 *
 * 两个弹窗各管一件事（整份替换的语义决定了不能合并）：
 * - 「编辑奖池」：池子自己的字段，**部分更新**（只发弹窗里有的字段）；
 * - 「奖池物品」：物品清单**整份替换** —— 删掉一行 = 从池子里拿走这件奖品，保存即生效。
 *   清单的**数组顺序就是展示顺序**（玩家端抽奖弹窗照它摆格子），所以拖拽重排只改本地草稿
 *   顺序、不另开接口；「大奖」是每池唯一的标记（#2051）。
 */
export function LotteryPoolsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const itemOptions = useDropItemOptions();
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<LotteryPoolPage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 客户端活动选项（在活动管理里维护；奖池通过固定 key 挂到活动） */
  const [activities, setActivities] = useState<ActivityEntry[]>([]);

  /** 池子弹窗状态 */
  const [editing, setEditing] = useState<LotteryPool | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<PoolForm>(emptyPoolForm());
  const [saving, setSaving] = useState(false);

  /** 物品弹窗状态：目标是哪个池 + 当前编辑中的清单 */
  const [itemsTarget, setItemsTarget] = useState<LotteryPool | null>(null);
  const [itemDrafts, setItemDrafts] = useState<ItemDraft[]>([]);
  const [itemsSaving, setItemsSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** 拖拽中的源行下标（松手落在哪一行 = 插到那一行的位置） */
  const dragFrom = useRef<number | null>(null);

  /** 待删除的池（二次确认） */
  const [removing, setRemoving] = useState<LotteryPool | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await lotteryApi.listPools({ page, size, keyword: keyword || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void activitiesApi.list({ page: 1, size: 100 }).then((page) => setActivities(page.list)).catch(() => {});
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

  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  //#region 池子弹窗

  const openCreate = () => {
    setCreating(true);
    // 缺省排最后：取当前页最大序号 + 1（服务端对缺省也是这么算的，页面上先给同一个数）
    const maxSort = (data?.list ?? []).reduce((max, item) => Math.max(max, item.sortOrder + 1), 0);
    setForm(emptyPoolForm(maxSort));
  };

  const openEdit = (item: LotteryPool) => {
    setEditing(item);
    setForm({
      name: item.name,
      activityKey: item.activityKey ?? "",
      costBindGold: item.costBindGold,
      dailyLimit: item.dailyLimit,
      enabled: item.enabled,
      sortOrder: item.sortOrder,
    });
  };

  const closePoolDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const submitPool = async () => {
    const name = form.name.trim();
    if (!name) return;
    // 前端预警（仅体验）：新建勾启用 / 停用改启用且名额已满时先拦一下。
    // 计数来自列表快照，可能不是最新；并发 / 过期时仍由服务端 409 兜底（权威在服务端）。
    const enabling = form.enabled && (creating || editing?.enabled !== true);
    if (enabling && (data?.enabledCount ?? 0) >= ENABLED_POOL_MAX) {
      toastError(`同时最多启用 ${ENABLED_POOL_MAX} 个奖池（当前已启用 ${data?.enabledCount ?? 0} 个），请先停用其它奖池`);
      return;
    }
    setSaving(true);
    try {
      if (creating) {
        const body: CreateLotteryPool = {
          name,
          activityKey: form.activityKey,
          costBindGold: form.costBindGold,
          dailyLimit: form.dailyLimit,
          enabled: form.enabled,
          sortOrder: form.sortOrder,
        };
        const created = await lotteryApi.createPool(body);
        toastSuccess(`奖池「${created.name}」已创建（id：${created.id}），记得点「物品」配奖品`);
      } else if (editing) {
        // 部分更新：只发弹窗里有的字段（id 不可改，不放进请求体）
        const body: UpdateLotteryPool = {
          name,
          activityKey: form.activityKey,
          costBindGold: form.costBindGold,
          dailyLimit: form.dailyLimit,
          enabled: form.enabled,
          sortOrder: form.sortOrder,
        };
        await lotteryApi.updatePool(String(editing.id), body);
        toastSuccess(`奖池「${name}」已更新（消耗 / 限抽下一次抽奖就按新值算）`);
      }
      closePoolDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  //#endregion

  //#region 物品弹窗（整份替换）

  /** 打开物品编辑：先拉一份服务端当前清单做底稿（别的管理员刚改过也不覆盖） */
  const openItems = async (pool: LotteryPool) => {
    setItemsTarget(pool);
    setItemDrafts([]);
    try {
      const detail: LotteryPoolDetail = await lotteryApi.getPool(String(pool.id));
      setItemDrafts(
        detail.items.map((item) => ({ goodId: item.goodId, weight: item.weight, count: item.count, isGrand: item.isGrand })),
      );
    } catch {
      /* 拉失败就从空清单开始编辑，保存时服务端会按提交内容替换 */
    }
  };

  const closeItemsDialog = () => {
    setItemsTarget(null);
    setItemDrafts([]);
  };

  const addItems = (ids: string[]) => {
    setItemDrafts((drafts) => {
      const next = [...drafts];
      for (const id of ids) {
        // 同池同物品唯一（服务端 50166），重复点选只带进没带过的
        if (next.some((item) => item.goodId === id)) continue;
        next.push({ goodId: id, weight: 1, count: 1, isGrand: false });
      }
      return next.slice(0, ITEMS_PER_POOL_MAX);
    });
  };

  /**
   * 拖动整行重排（#2051）：**纯本地交换**，随「保存清单」一起提交。
   *
   * 数组顺序就是展示顺序（服务端按下标写 `sort_order`，玩家端抽奖弹窗照这个顺序摆格子），
   * 所以这里不需要单独存顺序的接口 —— 拖完点和没拖一样是一次整份替换。
   */
  const moveItem = (to: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from === null || from === to) return;
    setItemDrafts((drafts) => {
      if (from < 0 || from >= drafts.length || to < 0 || to >= drafts.length) return drafts;
      const next = [...drafts];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  /** 大奖多选：可勾任意多条，客户端有几个展示框就选几个大奖；未勾的小奖不展示但参与 roll */
  const setGrand = (index: number, checked: boolean) => {
    setItemDrafts((drafts) => drafts.map((line, lineIndex) => (lineIndex === index ? { ...line, isGrand: checked } : line)));
  };

  const submitItems = async () => {
    if (!itemsTarget) return;
    setItemsSaving(true);
    try {
      const body: SaveLotteryItems = {
        items: itemDrafts.map((item) => ({ goodId: item.goodId, weight: item.weight, count: item.count, isGrand: item.isGrand })),
      };
      const saved = await lotteryApi.savePoolItems(String(itemsTarget.id), body);
      toastSuccess(`奖池「${itemsTarget.name}」物品已保存（${saved.items.length} 条，玩家下一抽按新清单）`);
      closeItemsDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setItemsSaving(false);
    }
  };

  //#endregion

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      const result = await lotteryApi.deletePool(String(removing.id));
      toastSuccess(result.removed > 0 ? `已删除「${removing.name}」（连带 ${result.removedItems} 条物品）` : "这个池刚被别人删掉了");
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setRemovingBusy(false);
    }
  };

  /** 选择器组件只在物品弹窗开着时挂载（pickerStack 的 Esc 放行按挂载计数） */
  const itemsDialogOpen = itemsTarget !== null;
  const pickerNode = useMemo(() => {
    if (!pickerOpen) return null;
    return (
      <EntityPicker
        open
        title="批量添加奖品"
        options={itemOptions}
        multiple
        onSelectMany={(ids: string[]) => {
          addItems(ids);
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
      />
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, itemOptions]);

  const poolDialogOpen = creating || editing !== null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="抽奖奖池"
        description={
          <>
            一个奖池 = 一组「从已有物品里挑出来的奖品 + 权重」。概率由服务端按权重算（这里只配权重，不配概率），
            玩家消耗绑定元宝单抽 / 十连，结果与扣费全在服务端。奖池可挂到「客户端活动」，勾选为大奖的条目才会显示在客户端框里，
            未勾的小奖不展示但仍按权重参与抽奖。
            <span className="text-gold-3">同时最多启用 {ENABLED_POOL_MAX} 个奖池</span>，停用池不占名额。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建奖池
          </Button>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="id / 名称">
            <Input
              value={draftKeyword}
              placeholder="支持模糊匹配"
              onChange={(event) => setDraftKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSearch();
              }}
            />
          </Field>
      </FilterBar>

      <Card
        title="奖池列表"
        actions={
          <div className="flex items-center gap-2">
            <Badge tone={(data?.enabledCount ?? 0) >= ENABLED_POOL_MAX ? "ember" : "jade"}>
              已启用 {data?.enabledCount ?? 0} / {ENABLED_POOL_MAX}
            </Badge>
            {loading ? <Spinner /> : null}
          </div>
        }
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>id</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>客户端活动</th>
                <th className={thClass}>每抽消耗</th>
                <th className={thClass}>日限</th>
                <th className={thClass}>状态</th>
                <th className={thClass}>物品数</th>
                <th className={thClass}>排序</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.name}</span>
                  </td>
                  <td className={tdClass}>
                    {item.activityKey ? (
                      <Badge tone="gold">{activities.find((act) => act.key === item.activityKey)?.name ?? item.activityKey}</Badge>
                    ) : (
                      <span className="text-xs text-ink-4">—</span>
                    )}
                  </td>
                  <td className={tdClass}>{item.costBindGold.toLocaleString("zh-CN")} 元宝</td>
                  <td className={tdClass}>{item.dailyLimit > 0 ? `${item.dailyLimit} 次/日` : "不限"}</td>
                  <td className={tdClass}>
                    <Badge tone={item.enabled ? "jade" : "muted"}>{item.enabled ? "启用" : "停用"}</Badge>
                  </td>
                  <td className={tdClass}>{item.itemCount}</td>
                  <td className={tdClass}>{item.sortOrder}</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => void openItems(item)}>
                        物品{item.itemCount > 0 ? ` ${item.itemCount}` : ""}
                      </Button>
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => openEdit(item)}>
                        编辑
                      </Button>
                      <Button size="xs" variant="danger" disabled={!canWrite} onClick={() => setRemoving(item)}>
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
          <EmptyState title="没有匹配的奖池" description="换个筛选条件，或点右上角「新建奖池」" />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {poolDialogOpen ? (
        <Modal
          open
          title={creating ? "新建奖池" : <>编辑奖池 · {editing?.id}</>}
          hint={
            creating
              ? "id 由服务端分配（删后不复用）；建完点列表里的「物品」配奖品 —— 没配奖品的池玩家看不到。"
              : "部分更新：只提交下方字段。消耗 / 限抽 / 权重改完立刻生效（抽奖结算现读库）；物品清单在「物品」弹窗里整份替换。"
          }
          size="md"
          onClose={() => {
            if (!anyPickerOpen()) closePoolDialog();
          }}
          footer={
            <>
              <Button variant="outline" onClick={closePoolDialog} disabled={saving}>
                取消
              </Button>
              <Button disabled={saving || !form.name.trim()} loading={saving} onClick={() => void submitPool()}>
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="奖池名" hint="1 ~ 40 字，玩家在抽奖弹窗里看到的名字">
            <Input value={form.name} placeholder="如「新手福利池」" onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>

          <Field label="客户端活动" hint="选到活动后，客户端开启该活动即显示入口并读取本池大奖；没有活动入口的奖池不挂">
            <Select value={form.activityKey} onChange={(event) => setForm({ ...form, activityKey: event.target.value })}>
              <option value="">不挂活动</option>
              {activities.map((act) => (
                <option key={act.id} value={act.key}>
                  {act.name}（{act.key}）
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="每抽消耗（绑定元宝）" hint="单抽与十连都按这个数 × 次数扣">
              <Input
                type="number"
                min={1}
                max={COST_MAX}
                value={String(form.costBindGold)}
                onChange={(event) => setForm({ ...form, costBindGold: Math.min(COST_MAX, Math.max(1, Math.floor(Number(event.target.value) || 1))) })}
              />
            </Field>
            <Field label="每日限抽次数" hint="0 = 不限；按角色每天 05:00 切日">
              <Input
                type="number"
                min={0}
                max={DAILY_LIMIT_MAX}
                value={String(form.dailyLimit)}
                onChange={(event) => setForm({ ...form, dailyLimit: Math.min(DAILY_LIMIT_MAX, Math.max(0, Math.floor(Number(event.target.value) || 0))) })}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="启用" hint={`停用后玩家侧立刻不可见、不可抽；同时最多启用 ${ENABLED_POOL_MAX} 个（当前 ${data?.enabledCount ?? 0} 个）`}>
              <Select value={form.enabled ? "true" : "false"} onChange={(event) => setForm({ ...form, enabled: event.target.value === "true" })}>
                <option value="true">启用</option>
                <option value="false">停用</option>
              </Select>
            </Field>
            <Field label="展示顺序" hint="小在前；玩家按这个顺序看到奖池页签">
              <Input
                type="number"
                min={0}
                value={String(form.sortOrder)}
                onChange={(event) => setForm({ ...form, sortOrder: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
              />
            </Field>
          </div>
        </Modal>
      ) : null}

      {itemsDialogOpen ? (
        <Modal
          open
          title={<>奖池物品 · {itemsTarget.name}</>}
          hint={`整份替换：这份清单就是该池全部奖品（删掉一行 = 拿走这件奖品）。拖动左侧手柄调整顺序；「大奖」可勾任意多条 —— 客户端展示框只显示勾了大奖的条目，未勾的小奖不展示但仍按权重参与抽奖。装备只列基础件 —— 抽中时按前后缀掉落权重抽档；概率是本地预览，保存后以服务端回执为准。`}
          size="lg"
          onClose={() => {
            if (!anyPickerOpen()) closeItemsDialog();
          }}
          footer={
            <>
              <Button variant="outline" onClick={() => setPickerOpen(true)} disabled={!canWrite || itemDrafts.length >= ITEMS_PER_POOL_MAX}>
                批量添加
              </Button>
              <Button variant="outline" onClick={closeItemsDialog} disabled={itemsSaving}>
                取消
              </Button>
              <Button disabled={itemsSaving} loading={itemsSaving} onClick={() => void submitItems()}>
                保存清单
              </Button>
            </>
          }
        >
          <div className="overflow-hidden rounded-md border border-line">
            <div className={`${ITEM_GRID} border-b border-line bg-surface-2/40 px-2 py-1.5 text-[11px] text-ink-5`}>
              <span />
              <span>#</span>
              <span>物品</span>
              <span className="text-center">大奖</span>
              <span>权重</span>
              <span>概率</span>
              <span>数量</span>
              <span />
            </div>
            {itemDrafts.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-ink-4">
                还没有奖品 —— 点「批量添加」从已有物品里挑，或先加一行再在「物品」格里点名。
              </div>
            ) : (
              itemDrafts.map((item, index) => (
                <div
                  key={`${item.goodId}-${index}`}
                  onDragOver={(event) => {
                    // 只有正在拖行内手柄时才接受 drop（别让从桌面拖文件进来触发行重排）
                    if (canWrite && dragFrom.current !== null) event.preventDefault();
                  }}
                  onDrop={() => moveItem(index)}
                  className={`${ITEM_GRID} px-2 py-1.5 transition hover:bg-surface-2/50`}
                >
                  <span
                    draggable={canWrite}
                    aria-label={`拖动第 ${index + 1} 行调整顺序`}
                    title="拖动调整顺序（顺序 = 玩家端展示顺序）"
                    onDragStart={(event) => {
                      dragFrom.current = index;
                      event.dataTransfer.effectAllowed = "move";
                      // 有些浏览器（Firefox）不 setData 就不发起拖拽；值本身不用，标记只用在下标 ref 里
                      event.dataTransfer.setData("text/plain", String(index));
                    }}
                    onDragEnd={() => {
                      dragFrom.current = null;
                    }}
                    className={`select-none text-center text-sm text-ink-5 ${canWrite ? "cursor-grab active:cursor-grabbing" : "opacity-40"}`}
                  >
                    ⠿
                  </span>
                  <span className="text-center text-xs text-ink-4">{index + 1}</span>
                  <EntityPickButton
                    value={item.goodId}
                    options={itemOptions}
                    disabled={!canWrite}
                    hint="奖池只能配已有物品（装备只列基础件，抽中时抽档）"
                    onChange={(id) =>
                      setItemDrafts((drafts) => {
                        if (drafts.some((line, lineIndex) => lineIndex !== index && line.goodId === id)) return drafts;
                        const next = [...drafts];
                        next[index] = { ...next[index], goodId: id };
                        return next;
                      })
                    }
                  />
                  <span className="flex justify-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-gold"
                      aria-label={`第 ${index + 1} 行设为大奖`}
                      title="勾选后显示在客户端展示框里；可多选，小奖不展示但仍参与抽奖"
                      disabled={!canWrite}
                      checked={item.isGrand}
                      onChange={(event) => setGrand(index, event.target.checked)}
                    />
                  </span>
                  <Input
                    type="number"
                    min={1}
                    max={WEIGHT_MAX}
                    aria-label="权重"
                    disabled={!canWrite}
                    value={String(item.weight)}
                    onChange={(event) =>
                      setItemDrafts((drafts) => {
                        const next = [...drafts];
                        next[index] = { ...next[index], weight: Math.min(WEIGHT_MAX, Math.max(1, Math.floor(Number(event.target.value) || 1))) };
                        return next;
                      })
                    }
                  />
                  <span className="text-center text-xs tabular-nums text-ink-3">{chancePctOf(itemDrafts, item.weight)}</span>
                  <Input
                    type="number"
                    min={1}
                    max={COUNT_MAX}
                    aria-label="数量"
                    disabled={!canWrite}
                    value={String(item.count)}
                    onChange={(event) =>
                      setItemDrafts((drafts) => {
                        const next = [...drafts];
                        next[index] = { ...next[index], count: Math.min(COUNT_MAX, Math.max(1, Math.floor(Number(event.target.value) || 1))) };
                        return next;
                      })
                    }
                  />
                  <button
                    type="button"
                    aria-label={`删除第 ${index + 1} 行`}
                    disabled={!canWrite}
                    className="text-xs text-ink-4 transition hover:text-ember-3 disabled:opacity-40"
                    onClick={() => setItemDrafts((drafts) => drafts.filter((_, lineIndex) => lineIndex !== index))}
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
          <p className="text-xs text-ink-4">
            共 {itemDrafts.length} 条（上限 {ITEMS_PER_POOL_MAX}，其中大奖 {itemDrafts.filter((item) => item.isGrand).length} 条）；同池同物品只能出现一次，物品 id 查不到会被服务端 409 拒掉。
            顺序与大奖都随「保存清单」一起提交；勾了几条大奖，客户端就展示几个框（小奖不展示但仍参与抽奖）。
          </p>
        </Modal>
      ) : null}

      {pickerNode}

      <ConfirmDialog
        open={removing !== null}
        title="删除奖池"
        description={
          removing
            ? `确定删除「${removing.name}」（id ${removing.id}，${removing.itemCount} 条物品）？会连删全部物品行；玩家侧立刻看不到这个池。`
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
