import { useEffect, useState } from "react";
import type { DropTable } from "../../api";
import { dropApi, PERMISSION } from "../../api";
import { hasPermission } from "../../store/session";
import { toastSuccess } from "../../store/toast";
import { Modal } from "../Modal";
import { Button, Field, Notice, Select, Spinner } from "../ui";
import { EntriesPreview, picksText } from "./DropEditors";

/**
 * 每怪掉落编辑弹窗：怪物只引用一张掉落表。
 *
 * 条目、抽取次数、稀有度全部在掉落表里配；怪物这一层不再有内联条目 / 件数覆盖 / 强制绑定。
 * 空表 id = 走兜底表 default。
 */
export function MonsterDropDialog({
  monsterKey,
  monsterLabel,
  onClose,
  onSaved,
}: {
  monsterKey: string | null;
  monsterLabel?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [tableId, setTableId] = useState("");
  const [tables, setTables] = useState<DropTable[]>([]);
  const [tablesError, setTablesError] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!monsterKey) return;
    let alive = true;
    setLoading(true);
    setSaving(false);
    setTablesError(false);
    setDetailError(false);
    void (async () => {
      const [detailResult, tableResult] = await Promise.allSettled([
        dropApi.getMonsterDrop(monsterKey),
        dropApi.listTables(),
      ]);
      if (!alive) return;
      if (tableResult.status === "fulfilled") setTables(tableResult.value.list);
      else setTablesError(true);
      if (detailResult.status === "fulfilled") setTableId(detailResult.value.tableId ?? "");
      else setDetailError(true);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [monsterKey, reloadToken]);

  if (!monsterKey) return null;

  const selectedTable = tables.find((table) => table.id === tableId);
  const canSubmit = !loading && !saving && canWrite && !detailError && !tablesError;

  const submit = async () => {
    setSaving(true);
    try {
      await dropApi.updateMonsterDrop(monsterKey, { tableId: tableId || null });
      toastSuccess("怪物掉落引用已保存");
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={<>掉落 · {monsterLabel ?? `key ${monsterKey}`}</>}
      hint="怪物只选一张掉落表；条目、抽取次数和稀有度都在表里配，绑定只看物品自身。"
      size="md"
      onClose={onClose}
      footer={<>
        <Button variant="outline" disabled={saving} onClick={onClose}>取消</Button>
        <Button disabled={!canSubmit} loading={saving} onClick={() => void submit()}>保存改动</Button>
      </>}
    >
      {loading ? (
        <div className="mt-6 flex justify-center"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-3">
          {detailError ? (
            <Notice tone="ember" title="这只怪的掉落读不出来">
              暂时不能保存 —— 保存会整份覆盖。
              <Button size="xs" className="ml-2" variant="outline" onClick={() => setReloadToken((n) => n + 1)}>重试</Button>
            </Notice>
          ) : null}
          {tablesError ? (
            <Notice tone="warn" title="掉落表清单没加载出来">
              这不代表你没有建过表。
              <Button size="xs" className="ml-2" variant="outline" onClick={() => setReloadToken((n) => n + 1)}>重新加载</Button>
            </Notice>
          ) : null}

          <Field label="掉落表" hint="改这张表会影响所有引用它的怪；留空走兜底表 default；括号里是表 id">
            <Select value={tableId} onChange={(event) => setTableId(event.target.value)}>
              <option value="">走兜底（default）</option>
              {tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.note ? `${table.note}（${table.id}）` : table.id}（{table.entries.length} 条 · 抽 {picksText(table.picks)}）
                </option>
              ))}
            </Select>
          </Field>

          {selectedTable ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-0/40 px-3 py-2">
              <p className="text-xs text-ink-4">
                {selectedTable.note ? (
                  <>
                    注释：<span className="text-ink-2">{selectedTable.note}</span> · 表 id：
                    <span className="font-mono text-ink-5">{selectedTable.id}</span> ·{" "}
                  </>
                ) : null}
                这张表抽取 <span className="font-mono text-ink-2">{picksText(selectedTable.picks)}</span> 件。
              </p>
              <EntriesPreview entries={selectedTable.entries} />
            </div>
          ) : null}

          {!canWrite ? (
            <p className="rounded-lg border border-warn/20 bg-warn/10 px-3 py-2 text-xs text-warn-hi">
              当前角色没有「修改养成配置」权限，只能看不能存。
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
