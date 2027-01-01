import { useCallback, useEffect, useState } from "react";
import { activitiesApi, formatTime, PERMISSION } from "../api";
import type { ActivityEntry, ActivityEntryPage, CreateActivityEntry, UpdateActivityEntry } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilterBar } from "../components/FilterBar";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { readOnlyHint } from "../components/form-bits";
import { hasPermission } from "../store/session";
import { toastError, toastSuccess } from "../store/toast";

/** 与服务端常量对齐（权威校验在服务端） */
const NAME_MAX = 40;
const KEY_MAX = 64;
const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

type ActivityForm = { name: string; key: string; enabled: boolean; sortOrder: number };

function emptyForm(sortOrder = 0): ActivityForm {
  return { name: "", key: "", enabled: true, sortOrder };
}

/**
 * 客户端活动入口（名称 + 固定 key + 启停）
 *
 * 管理端只维护「有哪些活动、对应哪个固定 key、是否开启」。客户端按钮脚本烘着同一个
 * `key`，进游戏读开启活动列表决定入口显隐；抽奖奖池页再把奖池挂到对应的活动 key 上，
 * 弹窗按活动读取该奖池的大奖展示。
 */
export function ActivitiesPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<ActivityEntryPage | null>(null);
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<ActivityEntry | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<ActivityForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<ActivityEntry | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await activitiesApi.list({ page, size, keyword: keyword || undefined }));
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

  const openCreate = () => {
    setCreating(true);
    setEditing(null);
    const maxSort = (data?.list ?? []).reduce((max, item) => Math.max(max, item.sortOrder + 1), 0);
    setForm(emptyForm(maxSort));
  };

  const openEdit = (item: ActivityEntry) => {
    setCreating(false);
    setEditing(item);
    setForm({ name: item.name, key: item.key, enabled: item.enabled, sortOrder: item.sortOrder });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const submit = async () => {
    const name = form.name.trim();
    const key = form.key.trim();
    if (!name || !KEY_PATTERN.test(key)) return;
    setSaving(true);
    try {
      if (creating) {
        const body: CreateActivityEntry = {
          name,
          key,
          enabled: form.enabled,
          sortOrder: form.sortOrder,
        };
        const created = await activitiesApi.create(body);
        toastSuccess(`活动「${created.name}」已创建（固定 key：${created.key}），客户端开启后会显示对应入口`);
      } else if (editing) {
        const body: UpdateActivityEntry = {
          name,
          key,
          enabled: form.enabled,
          sortOrder: form.sortOrder,
        };
        await activitiesApi.update(String(editing.id), body);
        toastSuccess(`活动「${name}」已更新（启停改完客户端下次读取即生效）`);
      }
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      await activitiesApi.remove(String(removing.id));
      toastSuccess(`已删除活动「${removing.name}」`);
      setRemoving(null);
      await load();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setRemovingBusy(false);
    }
  };

  const dialogOpen = creating || editing !== null;
  const keyValid = KEY_PATTERN.test(form.key.trim());

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="客户端活动"
        description={
          <>
            一行 = 一个客户端活动入口（如「魔龙宝藏」/ <code className="font-mono text-gold-3">mo_long_bao_zang</code>）。
            这里只维护名称、固定 key 与启停；<span className="text-gold-3">固定 key 必须与客户端按钮脚本上的 activityKey 完全一致</span>。
            开启后在「抽奖奖池」里把奖池选到该活动，客户端读到开启活动就会显示对应按钮。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建活动
          </Button>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
        <Field width="w-64" label="名称 / 固定 key">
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

      <Card title="活动列表" actions={loading ? <Spinner /> : null} description={readOnlyHint(canWrite, "修改养成配置")}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>id</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>固定 key</th>
                <th className={thClass}>状态</th>
                <th className={thClass}>关联奖池</th>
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
                  <td className={`${tdClass} font-mono text-xs text-gold-3`}>{item.key}</td>
                  <td className={tdClass}>
                    <Badge tone={item.enabled ? "jade" : "muted"}>{item.enabled ? "开启" : "关闭"}</Badge>
                  </td>
                  <td className={tdClass}>{item.poolCount}</td>
                  <td className={tdClass}>{item.sortOrder}</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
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
          <EmptyState title="没有匹配的活动" description="换个筛选条件，或点右上角「新建活动」" />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={(next) => { setSize(next); setPage(1); }} />
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建活动" : <>编辑活动 · {editing?.name}</>}
          hint={
            creating
              ? "固定 key 只建一次，客户端按钮脚本按它对齐；建完在「抽奖奖池」里把奖池选到本活动。"
              : "改启停立刻影响客户端入口显隐；改固定 key 会同步迁移挂在本活动上的奖池，客户端脚本也要跟着改。"
          }
          size="md"
          onClose={closeDialog}
          footer={
            <>
              <Button variant="outline" onClick={closeDialog} disabled={saving}>
                取消
              </Button>
              <Button disabled={saving || !form.name.trim() || !keyValid} loading={saving} onClick={() => void submit()}>
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="活动名称" hint={`1 ~ ${NAME_MAX} 字，管理端展示用`}>
            <Input value={form.name} placeholder="如「魔龙宝藏」" maxLength={NAME_MAX} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field
            label="固定 key"
            hint={`小写字母开头，只含小写字母 / 数字 / 下划线；必须与客户端按钮脚本上的 activityKey 一致（如 mo_long_bao_zang）`}
          >
            <Input
              value={form.key}
              placeholder="如「mo_long_bao_zang」"
              maxLength={KEY_MAX}
              onChange={(event) => setForm({ ...form, key: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="开启" hint="关闭后客户端不显示对应入口；开启后按下方顺序下发给客户端">
              <Select value={form.enabled ? "true" : "false"} onChange={(event) => setForm({ ...form, enabled: event.target.value === "true" })}>
                <option value="true">开启</option>
                <option value="false">关闭</option>
              </Select>
            </Field>
            <Field label="展示顺序" hint="小在前">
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

      <ConfirmDialog
        open={removing !== null}
        title="删除活动"
        description={
          removing
            ? `确定删除「${removing.name}」（固定 key：${removing.key}）？还有奖池挂在该活动上时会拒绝删除。`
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
