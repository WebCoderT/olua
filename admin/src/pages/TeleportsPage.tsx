import { useCallback, useEffect, useState } from "react";
import { entityOptions } from "../components/entity/catalog";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { formatTime, PERMISSION, teleportsApi } from "../api";
import type { CreateTeleport, Teleport, TeleportAnimations, TeleportPage, UpdateTeleport } from "../api";
import { mapIds, mapText, subscribeMapCatalog } from "../api/mapCatalog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FrameAnimation } from "../components/FrameAnimation";
import { Modal } from "../components/Modal";
import { anyPickerOpen } from "../components/pickerStack";
import { FilterBar } from "../components/FilterBar";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/**
 * 传送点（#1434）
 *
 * **表演配置**：一张表就是「哪张图的哪个位置、传去哪张图哪个落点、叫什么名字」，
 * 全部在服务端 `teleports` 表（可增删改）。玩家踩上去触发换图的判定归地图模块
 * （后续接入）—— 在那之前这页配的行没有任何运行时消费方，页面文案照实写。
 *
 * 两张图（所在图 / 目标图）都用 `EntityPickButton` 选，不写 id 输入框；
 * 服务端校验「图必须存在」（不存在 404 `50032`）。**不判坐标越界** ——
 * 坐标口径与踩点判定一起归地图模块，这里给的是自由数字输入。
 *
 * 动画帧文件（#1439）：`effect` 是客户端特效图集路径（`effect/<目录>/<名>`，与
 * `/game-resources` 直出的素材同一份），可选清单来自 `GET animations` 扫盘；
 * 空串 = 不播。表单里选中即时预览（`FrameAnimation`，与服务端同口径的图集播放）。
 */

/** 弹窗里编辑的字段（新建 / 编辑共用；id 是自增主键，只读展示） */
type TeleportForm = {
  mapId: string;
  label: string;
  x: number;
  y: number;
  toMapId: string;
  toX: number;
  toY: number;
  /** 动画帧文件：图集路径（空串 = 不播） */
  effect: string;
};

function emptyForm(): TeleportForm {
  return { mapId: "0", label: "", x: 0, y: 0, toMapId: "0", toX: 0, toY: 0, effect: "" };
}

/** 坐标输入统一收数字（空串 / 非法输入 = 0，保存前不再拦 —— 服务端会验形状） */
function num(value: string, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function TeleportsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);

  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  /** 所在图筛选（空串 = 全部） */
  const [draftMapId, setDraftMapId] = useState("");
  const [mapId, setMapId] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<TeleportPage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在编辑的行（null = 弹窗没开） */
  const [editing, setEditing] = useState<Teleport | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<TeleportForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Teleport | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  /** 地图名录版本号：拉到缓存后刷一次图名 */
  const [, setCatalogTick] = useState(0);
  useEffect(() => subscribeMapCatalog(() => setCatalogTick((tick) => tick + 1)), []);

  /** 可选动画清单（#1439）：进页拉一次（扫盘不便宜，不跟着弹窗开关反复扫） */
  const [anims, setAnims] = useState<TeleportAnimations | null>(null);
  useEffect(() => {
    teleportsApi
      .animations()
      .then(setAnims)
      .catch(() => setAnims(null));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await teleportsApi.list({ page, size, keyword: keyword || undefined, mapId: mapId || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, mapId]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
    setMapId(draftMapId);
  };

  const resetSearch = () => {
    setDraftKeyword("");
    setDraftMapId("");
    setKeyword("");
    setMapId("");
    setPage(1);
  };

  const openCreate = () => {
    setCreating(true);
    setForm(emptyForm());
  };

  const openEdit = (row: Teleport) => {
    setEditing(row);
    setForm({
      mapId: row.mapId,
      label: row.label,
      x: row.x,
      y: row.y,
      toMapId: row.toMapId,
      toX: row.toX,
      toY: row.toY,
      effect: row.effect ?? "",
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const submitCreate = async () => {
    const body: CreateTeleport = {
      mapId: form.mapId,
      label: form.label.trim(),
      x: form.x,
      y: form.y,
      toMapId: form.toMapId,
      toX: form.toX,
      toY: form.toY,
      effect: form.effect,
    };
    setSaving(true);
    try {
      const created = await teleportsApi.create(body);
      toastSuccess(`传送点「${created.label}」已创建（id：${created.id}）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  /** 编辑（部分更新：只发弹窗里的字段；id 是自增主键不在请求体里） */
  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateTeleport = {
      mapId: form.mapId,
      label: form.label.trim(),
      x: form.x,
      y: form.y,
      toMapId: form.toMapId,
      toX: form.toX,
      toY: form.toY,
      effect: form.effect,
    };
    setSaving(true);
    try {
      await teleportsApi.update(String(editing.id), body);
      toastSuccess(`传送点「${form.label}」已更新`);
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
      const result = await teleportsApi.delete(String(removing.id));
      toastSuccess(result.removed > 0 ? `已删除「${removing.label}」` : "这条刚被别人删掉了");
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setRemovingBusy(false);
    }
  };

  const dialogOpen = creating || editing !== null;
  const mapOptions = entityOptions("map");

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4">
      <PageHeader
        title="传送点"
        description={
          <>
            每行 = 一个传送点：在**所在图**的 (x, y) 位置，踩上去送到**目标图**的落点，可配一个特效**动画**（客户端 effect/ 图集，不配 = 不播）。
            坐标是世界坐标（原点左上、y 轴向上，与地图页画布同一口径）。当前是表演配置 —— 玩家侧的踩点传送还没接，等地图模块接入后这里的配置才会生效。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建传送点
          </Button>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch} loading={loading}>
        <Field label="名字" width="w-56">
          <Input
            value={draftKeyword}
            placeholder="模糊匹配"
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
          />
        </Field>
        <Field label="所在图" width="w-52">
          <select
            className="w-full rounded-sm border border-line-2 bg-surface-2 px-2 py-1.5 text-sm text-ink-1"
            value={draftMapId}
            onChange={(event) => setDraftMapId(event.target.value)}
          >
            <option value="">全部</option>
            {mapIds().map((id) => (
              <option key={id} value={id}>
                {mapText(id)}（{id}）
              </option>
            ))}
          </select>
        </Field>
      </FilterBar>

      <Card
        title="传送点列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        {loading && data === null ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : data !== null && data.list.length === 0 ? (
          <EmptyState title="没有匹配的传送点" description="换个筛选条件，或点右上角「新建传送点」" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead className={theadClass}>
                  <tr>
                    <th className={thClass}>id</th>
                    <th className={thClass}>名字</th>
                    <th className={thClass}>所在图</th>
                    <th className={thClass}>位置</th>
                    <th className={thClass}>目标图</th>
                    <th className={thClass}>落点</th>
                    <th className={thClass}>动画</th>
                    <th className={thClass}>更新时间</th>
                    <th className={`${thClass} text-right`}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.list ?? []).map((row) => (
                    <tr key={row.id} className="transition hover:bg-surface-4/30">
                      <td className={`${tdClass} legend-num text-ink-3`}>{row.id}</td>
                      <td className={`${tdClass} font-medium text-ink-1`}>{row.label}</td>
                      <td className={tdClass}>
                        <Badge tone="muted">
                          {mapText(row.mapId)}（{row.mapId}）
                        </Badge>
                      </td>
                      <td className={`${tdClass} legend-num text-ink-4`}>
                        {row.x}, {row.y}
                      </td>
                      <td className={tdClass}>
                        <Badge tone="jade">
                          {mapText(row.toMapId)}（{row.toMapId}）
                        </Badge>
                      </td>
                      <td className={`${tdClass} legend-num text-ink-4`}>
                        {row.toX}, {row.toY}
                      </td>
                      <td className={tdClass}>
                        {row.effect ? (
                          <FrameAnimation atlas={row.effect} size={40} alt={row.effect} />
                        ) : (
                          <span className="text-xs text-ink-4">不播</span>
                        )}
                      </td>
                      <td className={`${tdClass} legend-num text-ink-4`}>{formatTime(row.updatedAt)}</td>
                      <td className={`${tdClass} text-right`}>
                        <div className="flex justify-end gap-2">
                          <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(row)}>
                            编辑
                          </Button>
                          <Button variant="danger" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setRemoving(row)}>
                            删除
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              size={size}
              total={data?.total ?? 0}
              onChange={setPage}
              onSizeChange={(next) => {
                setSize(next);
                setPage(1);
              }}
            />
          </>
        )}
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建传送点" : <>编辑传送点 · #{editing?.id}</>}
          hint={
            creating
              ? "所在图 / 目标图都必须是已存在的地图（不存在的图会被服务端 404 拒掉）；坐标是自由数字输入，不判是否在图内。"
              : "部分更新：只提交下方字段。id 是自增主键，不可修改。"
          }
          size="md"
          /* Esc 先到编辑弹窗：选择器开着时不能把编辑弹窗一起关掉（改了一半的内容会丢） */
          onClose={() => {
            if (!anyPickerOpen()) closeDialog();
          }}
          footer={
            <>
              <Button variant="outline" onClick={closeDialog} disabled={saving}>
                取消
              </Button>
              <Button
                disabled={saving || !form.label.trim() || !form.mapId || !form.toMapId}
                loading={saving}
                onClick={() => void (creating ? submitCreate() : submitEdit())}
              >
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="名字" hint="运营文案，如「前往东海湾」（最长 50 字）">
            <Input
              value={form.label}
              placeholder="如 前往东海湾"
              onChange={(event) => setForm({ ...form, label: event.target.value })}
            />
          </Field>

          <Field label="所在图" hint="传送点摆在哪张图">
            <EntityPickButton
              kind="map"
              value={form.mapId}
              options={mapOptions}
              pickerTitle="选择所在图"
              onChange={(id) => setForm({ ...form, mapId: id })}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="位置 x" hint="传送点世界坐标（原点左上、y 轴向上）">
              <Input type="number" value={String(form.x)} onChange={(event) => setForm({ ...form, x: num(event.target.value) })} />
            </Field>
            <Field label="位置 y">
              <Input type="number" value={String(form.y)} onChange={(event) => setForm({ ...form, y: num(event.target.value) })} />
            </Field>
          </div>

          <Field label="目标图" hint="踩上传送点后去哪张图">
            <EntityPickButton
              kind="map"
              value={form.toMapId}
              options={mapOptions}
              pickerTitle="选择目标图"
              onChange={(id) => setForm({ ...form, toMapId: id })}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="落点 x" hint="到目标图后站的位置">
              <Input type="number" value={String(form.toX)} onChange={(event) => setForm({ ...form, toX: num(event.target.value) })} />
            </Field>
            <Field label="落点 y">
              <Input type="number" value={String(form.toY)} onChange={(event) => setForm({ ...form, toY: num(event.target.value) })} />
            </Field>
          </div>

          <Field
            label="动画"
            hint="传送点播放的特效动画（客户端 effect/ 下的图集）；「不播」= 该点不显示动画"
          >
            <div className="flex items-start gap-3">
              <div className="w-full">
                <Select
                  value={form.effect}
                  onChange={(event) => setForm({ ...form, effect: event.target.value })}
                >
                  <option value="">不播</option>
                  {(anims?.keys ?? []).map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </Select>
                {anims === null ? <p className="mt-1 text-xs text-ink-4">动画清单没拉到（服务端扫不到特效资源目录时也会这样）。</p> : null}
              </div>
              <FrameAnimation atlas={form.effect} size={56} alt={form.effect || "无动画"} />
            </div>
          </Field>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        title="删除传送点"
        description={
          removing
            ? `确定删除「${removing.label}」（#${removing.id}，${mapText(removing.mapId)} → ${mapText(removing.toMapId)}）？只删配置行，不影响其它数据。`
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
