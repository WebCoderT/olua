import { useCallback, useEffect, useState } from "react";
import { formatTime, PERMISSION, teleportsApi } from "../api";
import type { CreateTeleport, Teleport, TeleportAnimations, TeleportPage, UpdateTeleport } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FrameAnimation } from "../components/FrameAnimation";
import { IconField } from "../components/ImagePicker";
import { Modal } from "../components/Modal";
import { anyPickerOpen } from "../components/pickerStack";
import { FilterBar } from "../components/FilterBar";
import { Pagination } from "../components/Pagination";
import { POINT_COLLIDER, SpriteAlignWorkbench } from "../components/SpriteAlignWorkbench";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/**
 * 传送点模板（#1434 / #1472）
 *
 * **模板 = 可复用的外观**：名字 + 素材（`teleport/` 下的图集）+ 附加光效 + 缩放/偏移。
 * **这里不填所在图、不填目标图** —— 「某张图的哪个位置通向哪张图的哪个落点」是
 * 「地图上的放置」，在地图详情页（`/maps/:id`）的「传送点」模式里点画布添加。
 *
 * 素材选择器与 NPC 同一个组件（`IconField`，`mode="atlas"`），只是默认目录换成
 * `teleport/` —— 选中即预览动图；目录里没素材时选择器会显示空清单（不会报错）。
 *
 * 删除保护：模板还被地图放置引用时服务端直接 409，所以这里在 `usageCount > 0` 时
 * 把删除按钮置灰，并在「被引用」列直接写出数量 —— 让运营知道该先去哪清。
 */

/** 弹窗里编辑的字段（新建 / 编辑共用；id 是自增主键，只读展示） */
type TeleportForm = {
  label: string;
  /** 素材图集目录（resources 相对路径，如 teleport/00001；空串 = 不显示） */
  src: string;
  /** 附加光效（effect/ 下的图集；空串 = 不播） */
  effect: string;
  scaleX: number;
  scaleY: number;
  posX: number;
  posY: number;
};

function emptyForm(): TeleportForm {
  return { label: "", src: "", effect: "", scaleX: 1, scaleY: 1, posX: 0, posY: 0 };
}

/** 数字输入统一收数字（空串 / 非法输入按兜底值，保存前不再拦 —— 服务端会验形状） */
function num(value: string, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function TeleportsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);

  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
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
      setData(await teleportsApi.list({ page, size, keyword: keyword || undefined }));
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
    setForm(emptyForm());
  };

  const openEdit = (row: Teleport) => {
    setEditing(row);
    setForm({
      label: row.label,
      src: row.src ?? "",
      effect: row.effect ?? "",
      scaleX: row.scaleX,
      scaleY: row.scaleY,
      posX: row.posX,
      posY: row.posY,
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  /** 表单 → 请求体（两端同构；空串照传 = 清空） */
  const formBody = (): CreateTeleport => ({
    label: form.label.trim(),
    src: form.src,
    effect: form.effect,
    scaleX: form.scaleX,
    scaleY: form.scaleY,
    posX: form.posX,
    posY: form.posY,
  });

  const submitCreate = async () => {
    setSaving(true);
    try {
      const created = await teleportsApi.create(formBody());
      toastSuccess(`传送点「${created.label}」已创建（id：${created.id}）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  /** 编辑（只发弹窗里的字段；id 是自增主键不在请求体里） */
  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateTeleport = formBody();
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

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4">
      <PageHeader
        title="传送点"
        description={
          <>
            这里建的是**传送点模板**（可复用的外观）：名字 + 素材（<code className="font-mono">teleport/</code> 下的图集）+
            可选特效动画 + 缩放/偏移。**不填所在图与目标图** —— 摆到哪张图、通向哪张图的哪个落点，
            去「地图管理 → 进某张图 → 传送点」里点画布添加。
            <br />
            当前是表演配置：玩家侧的踩点传送还没接，等地图模块接入后这里的配置才会生效。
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
      </FilterBar>

      <Card
        title="传送点模板"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        {loading && data === null ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : data !== null && data.list.length === 0 ? (
          <EmptyState title="还没有传送点" description="点右上角「新建传送点」先建一套外观（素材放在 client/assets/resources/teleport/ 下）" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead className={theadClass}>
                  <tr>
                    <th className={thClass}>id</th>
                    <th className={thClass}>名字</th>
                    <th className={thClass}>素材</th>
                    <th className={thClass}>附加光效</th>
                    <th className={thClass}>缩放 / 偏移</th>
                    <th className={thClass}>被引用</th>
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
                        {row.src ? (
                          <div className="flex items-center gap-2">
                            <FrameAnimation atlas={row.src} size={40} alt={row.label} />
                            <span className="max-w-[180px] truncate font-mono text-[11px] text-ink-4" title={row.src}>
                              {row.src}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-ink-4">未配置，不显示</span>
                        )}
                      </td>
                      <td className={tdClass}>
                        {row.effect ? (
                          <FrameAnimation atlas={row.effect} size={40} alt={row.effect} />
                        ) : (
                          <span className="text-xs text-ink-4">不播</span>
                        )}
                      </td>
                      <td className={`${tdClass} legend-num text-ink-4`}>
                        ×{row.scaleX} / ×{row.scaleY} · {row.posX}, {row.posY}
                      </td>
                      <td className={tdClass}>
                        {row.usageCount > 0 ? (
                          <Badge tone="jade">{row.usageCount} 处</Badge>
                        ) : (
                          <span className="text-xs text-ink-4">—</span>
                        )}
                      </td>
                      <td className={`${tdClass} legend-num text-ink-4`}>{formatTime(row.updatedAt)}</td>
                      <td className={`${tdClass} text-right`}>
                        <div className="flex justify-end gap-2">
                          <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(row)}>
                            编辑
                          </Button>
                          <Button
                            variant="danger"
                            className="px-2.5 py-1 text-xs"
                            disabled={!canWrite || row.usageCount > 0}
                            title={row.usageCount > 0 ? `还被 ${row.usageCount} 处地图放置引用，先去对应地图删掉那些放置` : undefined}
                            onClick={() => setRemoving(row)}
                          >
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
              ? "只填外观：名字 + 素材（teleport/ 下的图集）+ 可选光效 / 缩放 / 偏移。所在图与目标图在地图详情页添加时填。"
              : "部分更新：只提交下方字段。id 是自增主键，不可修改；改完会同步影响所有引用它的地图放置。"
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
                disabled={saving || !form.label.trim()}
                loading={saving}
                onClick={() => void (creating ? submitCreate() : submitEdit())}
              >
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="名字" hint="运营文案，如「洞穴入口」（最长 50 字）">
            <Input
              value={form.label}
              placeholder="如 洞穴入口"
              onChange={(event) => setForm({ ...form, label: event.target.value })}
            />
          </Field>

          <IconField
            label="素材"
            hint="resources 下的相对路径（图集动画目录，如 teleport/00001）；空串 = 该传送点不显示"
            mode="atlas"
            rootDir="teleport"
            placeholder="teleport/00001"
            value={form.src}
            onChange={(path) => setForm({ ...form, src: path })}
          />

          <Field label="对齐工作台" hint="拖画布调偏移、改数字调缩放；画布上看到的相对关系 = 游戏里摆出来的">
            <SpriteAlignWorkbench
              src={form.src}
              label={form.label}
              value={{ scaleX: form.scaleX, scaleY: form.scaleY, posX: form.posX, posY: form.posY }}
              onChange={(next) => setForm({ ...form, ...next })}
              collider={POINT_COLLIDER}
              hint="蓝虚线 = 客户端节点容器（100×170，底边 = 门脚下）；灰虚线 = 名字条 / 精灵区；橙色十字 = 地图点位 = 门的脚下；红框 = 门的障碍碰撞盒（100×60 占立绘最下面，与 NPC 同款，玩家站不进这块）。拖拽 = 调横向 / 纵向偏移；缩放改数字。画布上看到的相对关系 = 游戏里摆出来的。"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="横向缩放" hint="0.1~10，缺省 1">
              <Input
                type="number"
                step="0.1"
                min={0.1}
                max={10}
                value={String(form.scaleX)}
                onChange={(event) => setForm({ ...form, scaleX: num(event.target.value, 1) })}
              />
            </Field>
            <Field label="纵向缩放" hint="0.1~10，缺省 1">
              <Input
                type="number"
                step="0.1"
                min={0.1}
                max={10}
                value={String(form.scaleY)}
                onChange={(event) => setForm({ ...form, scaleY: num(event.target.value, 1) })}
              />
            </Field>
            <Field label="横向偏移" hint="像素，±4000，缺省 0">
              <Input type="number" value={String(form.posX)} onChange={(event) => setForm({ ...form, posX: num(event.target.value) })} />
            </Field>
            <Field label="纵向偏移" hint="像素，±4000，缺省 0">
              <Input type="number" value={String(form.posY)} onChange={(event) => setForm({ ...form, posY: num(event.target.value) })} />
            </Field>
          </div>

          <Field label="附加光效" hint="叠在素材上的特效动画（客户端 effect/ 下的图集）；「不播」= 只有素材本体">
            <div className="flex items-start gap-3">
              <div className="w-full">
                <Select value={form.effect} onChange={(event) => setForm({ ...form, effect: event.target.value })}>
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
            ? `确定删除「${removing.label}」（#${removing.id}）？只删这一个模板，不影响其它数据。`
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
