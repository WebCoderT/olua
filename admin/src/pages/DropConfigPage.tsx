import { useCallback, useEffect, useState } from "react";
import { cardIcon, cardText, dropApi, formatTime, itemIconOf, itemText, PERMISSION } from "../api";
import type { AdminDropTable, DropEntry, DropTable, DropTableQuery, PageResult } from "../api";
import { Modal } from "../components/Modal";
import { FilterBar } from "../components/FilterBar";
import { Pagination } from "../components/Pagination";
import { GameIcon } from "../components/GameImage";
import { Badge, Button, Card, EmptyState, Field, Input, Select, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { anyPickerOpen } from "../components/pickerStack";
import {
  EntriesEditor,
  type EntryDraft,
  PicksEditor,
  type PicksDraft,
  emptyEntryDraft,
  entriesFrom,
  entriesOf,
  entryErrors,
  picksFrom,
  picksOf,
  picksText,
} from "../components/drop/DropEditors";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";

/** 分页大小（与服务端默认一致：具名表量小，20/页够用） */
const PAGE_SIZE = 20;
/** 查询表单初值（表单与已应用查询分离：点查询才生效） */
const EMPTY_QUERY: DropTableQuery = { keyword: "", goodId: "", referenced: "all" };

/** 抽取件数的可读解读（picks 是 [min,max]，min==max 就是固定件数） */
function picksLabel(picks: number[]): string {
  const [min, max] = picks;
  return min === max ? `固定 ${min} 件` : `随机 ${min}~${max} 件`;
}

/** 单件物品的权重解读（总权重已知，换算成百分比；权重 0 / 总权重 0 时显示「必掉」） */
function weightLabel(weight: number, total: number, count: number): string {
  if (count <= 1 || total <= 0) return "必掉";
  return `约 ${((weight / total) * 100).toFixed(0)}%`;
}


/**
 * 具名表编辑弹窗（新建 / 编辑共用；id 只在创建时可填）
 */
function DropTableDialog({
  open,
  creating,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  creating: boolean;
  initial: DropTable | null;
  onCancel: () => void;
  onSubmit: (value: { note: string; picks: number | [number, number]; entries: DropEntry[] }) => Promise<boolean>;
}) {
  const [id, setId] = useState("");
  const [note, setNote] = useState("");
  const [picks, setPicks] = useState<PicksDraft>({ min: "1", max: "" });
  const [drafts, setDrafts] = useState<EntryDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setId(initial?.id ?? "");
    setNote(initial?.note ?? "");
    setPicks(picksOf(initial?.picks));
    const rows = entriesOf(initial?.entries ?? null);
    setDrafts(rows.length > 0 ? rows : [emptyEntryDraft()]);
    setSubmitting(false);
  }, [open, initial]);

  if (!open) return null;

  const picksValue = picksFrom(picks);
  const errors = entryErrors(drafts);
  const canSubmit = note.trim().length > 0 && note.trim().length <= 200 && picksValue !== undefined && drafts.length > 0 && errors.length === 0 && drafts.every((d) => d.goodId.trim()) && !submitting;

  const submit = async () => {
    if (picksValue === undefined) return;
    setSubmitting(true);
    await onSubmit({ note: note.trim(), picks: picksValue, entries: entriesFrom(drafts)! });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title={<>{creating ? "新建具名掉落表" : `编辑具名掉落表 · ${initial?.id}`}</>}
      hint="表可被多只怪复用；被引用中的表不能删。改表即时生效（服务端掉落结算直读表）。"
      size="lg"
      onClose={() => {
        // 物品选择器叠在本弹窗上（条目行里那个按钮）：关选择器不该把这份表一起关掉
        if (!anyPickerOpen()) onCancel();
      }}
      footer={<>
        <Button variant="outline" disabled={submitting} onClick={onCancel}>
          取消
        </Button>
        <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
          保存
        </Button>
      </>}
    >
      <div className="flex items-end gap-4">
        {creating ? null : (
          <Field label="表 id">
            <Input value={id} disabled className="font-mono text-xs" />
          </Field>
        )}
        <Field label="注释（必填，这张表的用途说明）" width="w-64">
          <Input value={note} maxLength={200} placeholder="如 1转BOSS掉落表【装备】" onChange={(event) => setNote(event.target.value)} />
        </Field>
        <PicksEditor draft={picks} onChange={setPicks} />
      </div>
      <EntriesEditor drafts={drafts} onChange={setDrafts} />
      {picksValue === undefined ? <p className="rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">抽取件数需为 ≥1 的整数（或 1 ≤ 下限 ≤ 上限）。</p> : null}
      {errors.length > 0 ? <p className="rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">{errors.join("；")}。</p> : null}
    </Modal>
  );
}

/**
 * 掉落（模版）配置（#254 / #661）
 *
 * 本页只做**掉落模版**：具名掉落表卡片组（完整 CRUD，被引用中的表拒绝删除）。
 *
 * 「每怪掉落」不在这里 —— 怪物列表（`MonstersPage`）里每只怪自己有一行「掉落」，
 * 打开就是同一个弹窗（引用模版 / 内联条目 / 清空走兜底）。两处各放一份列表的话，
 * 同一份数据在两张表里各显示一次，改了一边还得跑去另一边核对。
 *
 * 条目物品名走 gameData 查表；写操作要 `gameConfig:write`。
 */
export function DropConfigPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [tables, setTables] = useState<AdminDropTable[] | null>(null);
  const [pageResult, setPageResult] = useState<PageResult<AdminDropTable> | null>(null);
  const [tablesLoading, setTablesLoading] = useState(true);
  /** 筛选表单（可改）与已应用查询（applied）—— 点查询才生效，符合项目筛选分离口径 */
  const [draft, setDraft] = useState<DropTableQuery>({ ...EMPTY_QUERY });
  const [applied, setApplied] = useState<DropTableQuery>({ ...EMPTY_QUERY });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZE);
  const [tableDialogOpen, setTableDialogOpen] = useState(false);
  const [tableCreating, setTableCreating] = useState(false);
  const [editingTable, setEditingTable] = useState<DropTable | null>(null);

  const loadTables = useCallback(async () => {
    setTablesLoading(true);
    try {
      const result = await dropApi.listAdminTables({ page, size, ...applied });
      setPageResult(result);
      setTables(result.list);
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setTablesLoading(false);
    }
  }, [page, size, applied]);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  /** 点查询：应用筛选条件并回第一页 */
  const submitSearch = () => {
    setApplied({ ...draft });
    setPage(1);
  };
  /** 重置：清空条件回第一页 */
  const resetSearch = () => {
    setDraft({ ...EMPTY_QUERY });
    setApplied({ ...EMPTY_QUERY });
    setPage(1);
  };
  /** 改每页条数：回第一页 */
  const changeSize = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /** 具名表：创建 / 更新（弹窗双用） */
  const submitTable = async (value: { note: string; picks: number | [number, number]; entries: DropEntry[] }): Promise<boolean> => {
    try {
      if (tableCreating) {
        const created = await dropApi.createTable(value);
        toastSuccess(`掉落表「${created.note || created.id}」已创建`);
      } else if (editingTable) {
        await dropApi.updateTable(editingTable.id, value);
        toastSuccess(`掉落表「${value.note}」已更新`);
      }
      setTableDialogOpen(false);
      setEditingTable(null);
      await loadTables();
      return true;
    } catch {
      return false;
    }
  };

  const removeTable = async (table: DropTable) => {
    if (!window.confirm(`确定删除掉落表「${table.note || table.id}」？被引用中的表会被拒绝。`)) return;
    try {
      await dropApi.removeTable(table.id);
      toastSuccess(`掉落表「${table.note || table.id}」已删除`);
      await loadTables();
    } catch {
      /* 错误已由请求层统一提示 */
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="掉落配置"
        description={<>这一页只维护掉落模版：具名掉落表可被多怪复用（可新建 / 删除，被引用中的拒绝删）。
            每只怪引用哪张模版、或给它写一份内联条目，都在「怪物列表」里那一行「掉落」上改 —— 本页不再重复列一遍。
            改完即时生效（服务端掉落结算直读表，无需客户端更新）。</>}
      />

      <FilterBar
        loading={tablesLoading}
        onSearch={submitSearch}
        onReset={resetSearch}
        hint="筛选按表 id / 注释 / 条目物品 id 匹配；点「查询」才生效。物品名由游戏数据查表解析。"
      >
        <Field label="关键字（表 id / 注释 / 物品 id）" width="w-56">
          <Input value={draft.keyword ?? ""} placeholder="如 1转BOSS / drug_hp_1" onChange={(e) => setDraft({ ...draft, keyword: e.target.value })} />
        </Field>
        <Field label="掉落物品 id" width="w-48">
          <Input value={draft.goodId ?? ""} placeholder="精确匹配条目物品" onChange={(e) => setDraft({ ...draft, goodId: e.target.value })} />
        </Field>
        <Field label="引用状态" width="w-32">
          <Select value={draft.referenced ?? "all"} onChange={(e) => setDraft({ ...draft, referenced: e.target.value as DropTableQuery["referenced"] })}>
            <option value="all">全部</option>
            <option value="referenced">被引用</option>
            <option value="unreferenced">未引用</option>
          </Select>
        </Field>
        <Field label="条目类型" width="w-28">
          <Select value={draft.kind ?? ""} onChange={(e) => setDraft({ ...draft, kind: (e.target.value || undefined) as DropTableQuery["kind"] })}>
            <option value="">全部</option>
            <option value="item">进背包</option>
            <option value="card">卡片收集</option>
          </Select>
        </Field>
      </FilterBar>

      <Card
        title="具名掉落表"
        description={canWrite ? `共 ${pageResult?.total ?? 0} 张表 · 点条目看物品名与权重，删除前看「引用」列` : readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>表 id</th>
                <th className={thClass}>注释</th>
                <th className={thClass}>抽取件数</th>
                <th className={thClass}>条目预览（物品 · 权重 / 概率）</th>
                <th className={thClass}>权重合计</th>
                <th className={thClass}>引用怪物</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {tables?.map((table) => (
                <tr key={table.id} className="transition hover:bg-surface-4/30">
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{table.id}</td>
                  <td className={`${tdClass} text-xs text-ink-1`} title={table.note}>{table.note || <span className="text-ink-5">—</span>}</td>
                  <td className={`${tdClass} font-mono text-xs`}>
                    {picksText(table.picks)}
                    <span className="ml-1 text-ink-5">（{picksLabel(table.picks)}）</span>
                  </td>
                  <td className={tdClass}>
                    <div className="flex max-w-md flex-wrap gap-1.5">
                      {table.entries.slice(0, 6).map((entry, i) => {
                        // #2183：card 条目的 goodId 是卡片 id（card_xxxx），必须走卡片表解析，
                        // 否则 itemText 查不到会显示「未知物品 card_3402」。
                        const isCard = entry.kind === "card";
                        const label = isCard ? cardText(entry.goodId) : itemText(entry.goodId);
                        const icon = isCard ? cardIcon(entry.goodId) : itemIconOf(entry.goodId);
                        return (
                          <span key={`${entry.goodId}-${i}`} className="inline-flex items-center gap-1 rounded bg-surface-4/60 px-1.5 py-0.5 text-[11px]" title={`${entry.goodId} · 权重 ${entry.weight ?? 1}`}>
                            <GameIcon path={icon} alt={label} size={20} zoomable={false} ext={isCard ? "jpg" : "png"} />
                            <span className="max-w-[120px] truncate text-ink-2">{label || entry.goodId}</span>
                            <span className="font-mono text-ink-5">{weightLabel(entry.weight ?? 1, table.totalWeight, table.entries.length)}</span>
                            {isCard ? <span className="text-gold-3">卡</span> : null}
                          </span>
                        );
                      })}
                      {table.entries.length > 6 ? <span className="text-[11px] text-ink-5">+{table.entries.length - 6} 项</span> : null}
                    </div>
                  </td>
                  <td className={`${tdClass} font-mono text-xs`}>{table.totalWeight}</td>
                  <td className={tdClass}>
                    {table.refCount > 0
                      ? <Badge tone="gold">{table.refCount} 只</Badge>
                      : <Badge tone="muted">0 · 可删</Badge>}
                    {table.cardEntryCount > 0 ? <span className="ml-1.5 text-[11px] text-ink-5">卡 {table.cardEntryCount}</span> : null}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(table.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-1.5">
                      <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => {
                          setTableCreating(false);
                          setEditingTable(table);
                          setTableDialogOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Button size="xs" className="text-ember-hi" variant="outline" disabled={!canWrite} onClick={() => void removeTable(table)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!tablesLoading && tables && tables.length === 0 ? <EmptyState title="没有匹配的掉落表" description="调整筛选条件，或点上方「新建表」建一张" /> : null}
        {pageResult ? (
          <Pagination
            page={page}
            size={size}
            total={pageResult.total}
            onChange={setPage}
            onSizeChange={changeSize}
          />
        ) : null}
      </Card>

      <DropTableDialog
        open={tableDialogOpen}
        creating={tableCreating}
        initial={editingTable}
        onCancel={() => {
          setTableDialogOpen(false);
          setEditingTable(null);
        }}
        onSubmit={submitTable}
      />
    </div>
  );
}
