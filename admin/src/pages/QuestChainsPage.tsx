import { useCallback, useEffect, useMemo, useState } from "react";
import { PERMISSION, questChainsApi, questsApi } from "../api";
import type { CreateQuestChain, Quest, QuestChain, SaveQuestChain } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { anyPickerOpen } from "../components/pickerStack";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import {
  Badge,
  Button,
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

/** 与服务端 DTO 一致（QuestChainDto.kind: main / daily / weekly） */
const CHAIN_KIND_LABELS: Record<string, string> = { main: "主线", daily: "日常", weekly: "周常" };

type ChainForm = {
  id: string;
  label: string;
  kind: string;
  enabled: number;
  sortOrder: string;
};

function emptyForm(): ChainForm {
  return { id: "", label: "", kind: "main", enabled: 1, sortOrder: "" };
}

function formOf(chain: QuestChain): ChainForm {
  return {
    id: chain.id,
    label: chain.label,
    kind: chain.kind,
    enabled: chain.enabled,
    sortOrder: String(chain.sortOrder),
  };
}

/**
 * 任务链管理（#2183）
 *
 * 一条链 = 一组有序任务。玩家进游戏自动接链首、交完自动接下一环（见服务端 QuestService），
 * 不需要 NPC 接取。本页只编排「哪些任务、什么顺序、哪条链启用」——
 * 节点顺序与任务的 prev_quest_id 由服务端 `PUT :id/nodes` 同一事务回写，客户端只读快照。
 *
 * 两条纪律照抄服务端：
 * - 一条任务只能挂一条链（否则两条链都试图接它，「当前环」判据会打架）——候选里排除已被别的链占用的任务；
 * - 节点顺序是整份下发，不是逐个 add ——保存失败就保留本地编辑，不冒充已保存。
 */
export function QuestChainsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);

  const [chains, setChains] = useState<QuestChain[]>([]);
  const [loading, setLoading] = useState(true);
  /** 任务全集：节点编排的候选来源（questsApi.list 分页，size ≤ 100） */
  const [questCatalog, setQuestCatalog] = useState<Quest[]>([]);

  // —— 新建 / 编辑链属性 ——
  const [editing, setEditing] = useState<QuestChain | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<ChainForm>(emptyForm());
  const [saving, setSaving] = useState(false);

  // —— 编排节点（整链顺序）——
  const [nodeChain, setNodeChain] = useState<QuestChain | null>(null);
  const [nodeIds, setNodeIds] = useState<string[]>([]);
  const [pickId, setPickId] = useState("");
  const [nodeSaving, setNodeSaving] = useState(false);

  // —— 删除 ——
  const [removing, setRemoving] = useState<QuestChain | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setChains(await questChainsApi.list());
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const first = await questsApi.list({ page: 1, size: 100 });
        let rows = first.list;
        const pages = Math.ceil(first.total / 100);
        for (let current = 2; current <= pages; current += 1) {
          const next = await questsApi.list({ page: current, size: 100 });
          rows = rows.concat(next.list);
        }
        if (alive) setQuestCatalog(rows);
      } catch {
        /* 候选拉不到只影响编排弹窗，主列表照常 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const questLabel = useCallback(
    (id: string) => questCatalog.find((quest) => quest.id === id)?.label ?? id,
    [questCatalog],
  );

  //#region 新建 / 编辑链属性

  const openCreate = () => {
    setCreating(true);
    setEditing(null);
    setForm(emptyForm());
  };

  const openEdit = (chain: QuestChain) => {
    setCreating(false);
    setEditing(chain);
    setForm(formOf(chain));
  };

  const closeEdit = () => {
    setCreating(false);
    setEditing(null);
    setForm(emptyForm());
  };

  const formProblems: string[] = [];
  if (creating && !form.id.trim()) formProblems.push("链 id 不能为空");
  if (!form.label.trim()) formProblems.push("链名称不能为空");
  const sortOrder = Number(form.sortOrder);
  if (form.sortOrder !== "" && (!Number.isInteger(sortOrder) || sortOrder < 0)) formProblems.push("排序必须是 ≥0 的整数");
  const canSubmit = formProblems.length === 0 && !saving;

  const submitEdit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      if (creating) {
        const body: CreateQuestChain = {
          id: form.id.trim(),
          label: form.label.trim(),
          kind: form.kind as CreateQuestChain["kind"],
          enabled: form.enabled,
          ...(form.sortOrder !== "" ? { sortOrder } : {}),
        };
        const created = await questChainsApi.create(body);
        toastSuccess(`任务链「${created.label}」已创建，用「编排节点」往里加任务`);
      } else if (editing) {
        const body: SaveQuestChain = {
          label: form.label.trim(),
          kind: form.kind as SaveQuestChain["kind"],
          enabled: form.enabled,
          ...(form.sortOrder !== "" ? { sortOrder } : {}),
        };
        await questChainsApi.update(editing.id, body);
        toastSuccess(`任务链「${form.label.trim()}」已保存`);
      }
      closeEdit();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  //#endregion

  //#region 编排节点

  const openNodes = (chain: QuestChain) => {
    setNodeChain(chain);
    setNodeIds(chain.nodes.map((node) => node.questId));
    setPickId("");
    setNodeSaving(false);
  };

  const closeNodes = () => {
    setNodeChain(null);
    setNodeIds([]);
    setPickId("");
  };

  /** 已被别的链占用的任务 id（跨链占用由服务端权威校验，这里只是在候选里过滤掉） */
  const occupiedByOther = useMemo(() => {
    const map = new Map<string, string>();
    for (const chain of chains) {
      if (chain.id === nodeChain?.id) continue;
      for (const node of chain.nodes) map.set(node.questId, chain.label);
    }
    return map;
  }, [chains, nodeChain]);

  const candidates = useMemo(
    () => questCatalog.filter((quest) => !nodeIds.includes(quest.id) && !occupiedByOther.has(quest.id)),
    [questCatalog, nodeIds, occupiedByOther],
  );

  const addNode = () => {
    if (!pickId || nodeIds.includes(pickId)) return;
    setNodeIds((current) => [...current, pickId]);
    setPickId("");
  };

  const moveNode = (index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= nodeIds.length) return;
    setNodeIds((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const removeNode = (index: number) => setNodeIds((current) => current.filter((_, i) => i !== index));

  const submitNodes = async () => {
    if (!nodeChain) return;
    setNodeSaving(true);
    try {
      await questChainsApi.reorder(nodeChain.id, { questIds: nodeIds });
      toastSuccess(`「${nodeChain.label}」的节点已保存（共 ${nodeIds.length} 环，一个连着一个）`);
      closeNodes();
      await load();
    } catch {
      /* 失败保留本地编辑，不冒充已保存 */
    } finally {
      setNodeSaving(false);
    }
  };

  //#endregion

  //#region 删除

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      await questChainsApi.remove(removing.id);
      toastSuccess(`任务链「${removing.label}」已删除`);
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持确认框打开 */
    } finally {
      setRemovingBusy(false);
    }
  };

  //#endregion

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="任务链"
        description={
          <>
            玩家进游戏自动接第一条启用链的链首，交完自动接下一环——不需要 NPC 接取。一条链 =
            一组有序任务，节点顺序就是流转顺序；改完随配置快照下发客户端。
          </>
        }
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              刷新
            </Button>
            {canWrite ? <Button onClick={openCreate}>新建任务链</Button> : null}
          </>
        }
      />

      <div className="overflow-x-auto rounded-xl border border-line bg-surface-1/40">
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>序</th>
              <th className={thClass}>链名 / id</th>
              <th className={thClass}>类型</th>
              <th className={thClass}>状态</th>
              <th className={thClass}>节点（一个连着一个）</th>
              <th className={thClass}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className={tdClass} colSpan={6}>
                  <Spinner />
                </td>
              </tr>
            ) : chains.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={6}>
                  <EmptyState title="还没有任务链" description="点「新建任务链」建一条，再编排节点" />
                </td>
              </tr>
            ) : (
              chains.map((chain, index) => (
                <tr key={chain.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <Badge tone="gold">{index + 1}</Badge>
                  </td>
                  <td className={tdClass}>
                    <div className="font-medium text-ink-1">{chain.label}</div>
                    <div className="font-mono text-[11px] text-ink-5">{chain.id}</div>
                  </td>
                  <td className={tdClass}>
                    <Badge tone="muted">{CHAIN_KIND_LABELS[chain.kind] ?? chain.kind}</Badge>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={chain.enabled ? "gold" : "muted"}>{chain.enabled ? "启用" : "停用"}</Badge>
                  </td>
                  <td className={tdClass}>
                    {chain.nodes.length === 0 ? (
                      <span className="text-xs text-ink-5">空链（用「编排节点」添加）</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1">
                        {chain.nodes.slice(0, 8).map((node, nodeIndex) => (
                          <span key={node.questId} className="inline-flex items-center gap-1">
                            {nodeIndex > 0 ? <span className="text-ink-6">→</span> : null}
                            <Badge tone="muted">{questLabel(node.questId)}</Badge>
                          </span>
                        ))}
                        {chain.nodes.length > 8 ? (
                          <span className="text-xs text-ink-5">…共 {chain.nodes.length} 环</span>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1">
                      <Button variant="ghost" className="px-2 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(chain)}>
                        属性
                      </Button>
                      <Button variant="ghost" className="px-2 py-1 text-xs" disabled={!canWrite} onClick={() => openNodes(chain)}>
                        编排节点
                      </Button>
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          className="px-2 py-1 text-xs text-ember-hi"
                          onClick={() => setRemoving(chain)}
                        >
                          删除
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 新建 / 编辑属性：id 是身份，建成后不可改；节点顺序走「编排节点」 */}
      <Modal
        open={creating || !!editing}
        title={creating ? "新建任务链" : `编辑属性 · ${editing?.id ?? ""}`}
        hint="id 建成后不可改；排序数字越小越靠前。启用 = 玩家会自动接链首、交完自动接下一环；停用只影响自动流转，节点不丢。"
        size="md"
        onClose={() => {
          if (!anyPickerOpen()) closeEdit();
        }}
        footer={
          <>
            <Button variant="outline" onClick={closeEdit} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void submitEdit()} loading={saving} disabled={!canSubmit}>
              保存
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="链 id" hint={creating ? "唯一，≤32 字；建成后不可改" : "行身份，不可改"}>
              <Input value={form.id} disabled={!creating} onChange={(event) => setForm({ ...form, id: event.target.value })} />
            </Field>
            <Field label="链名称" hint="≤50 字">
              <Input value={form.label} maxLength={50} onChange={(event) => setForm({ ...form, label: event.target.value })} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="类型">
              <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
                {Object.entries(CHAIN_KIND_LABELS).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="状态">
              <Select value={String(form.enabled)} onChange={(event) => setForm({ ...form, enabled: Number(event.target.value) })}>
                <option value="1">启用</option>
                <option value="0">停用</option>
              </Select>
            </Field>
            <Field label="排序" hint="越小越靠前，留空=末尾">
              <Input
                type="number"
                min={0}
                value={form.sortOrder}
                placeholder={editing ? String(editing.sortOrder) : "留空"}
                onChange={(event) => setForm({ ...form, sortOrder: event.target.value })}
              />
            </Field>
          </div>
          {formProblems.length > 0 ? (
            <div className="flex flex-col gap-1">
              {formProblems.map((message) => (
                <Notice key={message} tone="warn">
                  {message}
                </Notice>
              ))}
            </div>
          ) : null}
        </div>
      </Modal>

      {/* 编排节点：整份 questIds 下发；候选排除已被别的链占用的任务 */}
      <Modal
        open={!!nodeChain}
        title={`编排节点 · ${nodeChain?.label ?? ""}`}
        hint="顺序就是玩家的流转顺序：交完第一环自动接第二环。保存时整份下发，服务端回写每个任务的前置。"
        size="lg"
        onClose={() => {
          if (!anyPickerOpen()) closeNodes();
        }}
        footer={
          <>
            <Button variant="outline" onClick={closeNodes} disabled={nodeSaving}>
              取消
            </Button>
            <Button onClick={() => void submitNodes()} loading={nodeSaving} disabled={nodeSaving}>
              保存顺序
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-0/40 p-3">
            <Field label="添加一环" hint="只列未被其他链占用的任务">
              <Select value={pickId} onChange={(event) => setPickId(event.target.value)}>
                <option value="">（选一个任务）</option>
                {candidates.map((quest) => (
                  <option key={quest.id} value={quest.id}>
                    {quest.id} · {quest.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="outline" onClick={addNode} disabled={!pickId || nodeSaving}>
              加入链尾
            </Button>
            <span className="text-xs text-ink-5">当前 {nodeIds.length} 环；任务全集 {questCatalog.length} 条</span>
          </div>

          {nodeIds.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-ink-5">
              空链：从上面选任务加入。空链不会自动接任何任务。
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {nodeIds.map((questId, index) => (
                <div
                  key={questId}
                  className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-3 py-2"
                >
                  <span className="legend-num w-16 text-xs text-gold">第 {index + 1} 环</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-1">
                    {questLabel(questId)} <span className="font-mono text-[11px] text-ink-5">{questId}</span>
                  </span>
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={index === 0} onClick={() => moveNode(index, -1)}>
                    上
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-2 py-0.5 text-xs"
                    disabled={index === nodeIds.length - 1}
                    onClick={() => moveNode(index, 1)}
                  >
                    下
                  </Button>
                  <Button variant="ghost" className="px-2 py-0.5 text-xs text-ember-hi" onClick={() => removeNode(index)}>
                    移除
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        title={`删除任务链「${removing?.label ?? ""}」`}
        description="同时清空这条链的节点，并把链上任务的前置引用清掉。链上仍有玩家进度时会被拒绝——先让玩家清进度或停用链。"
        confirmText="确认删除"
        danger
        loading={removingBusy}
        onConfirm={() => void submitRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
