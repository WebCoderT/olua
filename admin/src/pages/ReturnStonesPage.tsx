import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  ensureMapCatalog,
  formatTime,
  mapCatalogReady,
  mapCatalogVersion,
  mapIds,
  mapSummary,
  mapText,
  PERMISSION,
  returnStonesApi,
  subscribeMapCatalog,
} from "../api";
import type { CreateReturnStone, ReturnStone, ReturnStonePage, UpdateReturnStone } from "../api";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 叠加上限（与服务端 `RETURN_STONE_STACK_MAX` 对齐，只做输入框提示） */
const STACK_MAX = 9999;

/** 弹窗里编辑的字段（新建 / 编辑共用；id 只在新建时可填） */
type StoneForm = {
  id: string;
  label: string;
  description: string;
  icon: string;
  targetMapId: string;
  maxStack: number;
  sellPrice: number;
  /** 掉落时强制绑定角色（绑定后不可交易）；不勾则由怪物标记 / 掉落参数随机决定 */
  bindOnDrop: boolean;
  broadcastOnGain: boolean;
};

/** 空表单：目标图留空，逼运营自己选一张（不预选「第一张安全图」——选错城比多一步贵） */
function emptyForm(): StoneForm {
  return {
    id: "",
    label: "",
    description: "",
    icon: "",
    targetMapId: "",
    maxStack: STACK_MAX,
    sellPrice: 0,
    bindOnDrop: false,
    broadcastOnGain: false,
  };
}

/** 数字带千分位（9999 → 9,999） */
function numText(value: number): string {
  return value.toLocaleString("zh-CN");
}

/**
 * 回城石（#1780）
 *
 * 背包里「使用后回到某一张安全地图复活点」的消耗品。**一颗石头 = 一张目标图**，
 * 所以「回新手村」与「回主城」是两行配置，分别发放、分别配价。
 *
 * 目标图下拉只列**安全地图**（`maps.type = 0`）：野外图有等级门槛与 PK，
 * 一张「回野外图」的石头等于绕过门槛的任意传送 —— 服务端保存时也会再拒一次。
 * 落点不在这里配：使用后落到目标图的**复活点**（在地图页点放），所以目标图没设复活点时
 * 这里会标黄提醒，那颗石头现在用出去会被服务端拒（20035）。
 *
 * 增删改都在这一页：`id` 是背包引用的键，只在新建时可填（缺省按目标图派生
 * `return_stone_<图 id>`）；删除**只删配置行、不碰玩家存档**，背包里还引用它的格子
 * 会变成认不出的道具 —— 客户端与结算都只是安静跳过（用不了，也不报错）。
 */
export function ReturnStonesPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  // 地图名录是异步来的：订阅版本号，落地后这里重渲（提示文案再按 mapCatalogReady 分开）
  useSyncExternalStore(subscribeMapCatalog, mapCatalogVersion);
  const safeMapIds = mapIds().filter((id) => mapSummary(id)?.type === "0");

  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  /** 目标图筛选（空串 = 全部） */
  const [targetFilter, setTargetFilter] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<ReturnStonePage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在编辑的行（null = 弹窗没开） */
  const [editing, setEditing] = useState<ReturnStone | null>(null);
  /** 正在新建（弹窗没开 = false） */
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<StoneForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  /** 待删除的行（二次确认弹窗） */
  const [removing, setRemoving] = useState<ReturnStone | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  useEffect(() => {
    void ensureMapCatalog();
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await returnStonesApi.list({
          page,
          size,
          keyword: keyword || undefined,
          targetMapId: targetFilter || undefined,
        }),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, targetFilter]);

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
    setTargetFilter("");
    setPage(1);
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openCreate = () => {
    setCreating(true);
    setForm(emptyForm());
  };

  const openEdit = (item: ReturnStone) => {
    setEditing(item);
    setForm({
      id: item.id,
      label: item.label,
      description: item.description,
      icon: item.icon,
      targetMapId: item.targetMapId,
      maxStack: item.maxStack,
      sellPrice: item.sellPrice,
      bindOnDrop: item.bindOnDrop === true,
      broadcastOnGain: item.broadcastOnGain === true,
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  /** 新建：只发有值的 id / 名称 / 描述（留空让服务端按目标图派生） */
  const submitCreate = async () => {
    const body: CreateReturnStone = {
      targetMapId: form.targetMapId,
      icon: form.icon,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
      broadcastOnGain: form.broadcastOnGain,
    };
    if (form.label.trim()) body.label = form.label.trim();
    if (form.description.trim()) body.description = form.description.trim();
    setSaving(true);
    try {
      const created = await returnStonesApi.create(body);
      toastSuccess(`回城石「${created.label}」已创建（id：${created.id}）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  /** 编辑（部分更新：只发弹窗里有的字段；id 不可改，所以不放进去） */
  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateReturnStone = {
      label: form.label,
      description: form.description,
      icon: form.icon,
      targetMapId: form.targetMapId,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
      broadcastOnGain: form.broadcastOnGain,
    };
    setSaving(true);
    try {
      await returnStonesApi.update(editing.id, body);
      toastSuccess(`回城石「${form.label}」已更新`);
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
      const result = await returnStonesApi.delete(removing.id);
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
  const selectedMap = form.targetMapId ? mapSummary(form.targetMapId) : undefined;
  /** 目标图没设复活点：服务端会拒用，这里提前说清楚 */
  const reviveMissing = !!form.targetMapId && selectedMap?.hasRevivePoint === false;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="回城石"
        description={
          <>
            使用后回到目标安全地图的复活点。一颗石头 = 一张目标图：「回新手村」与「回主城」是两条独立配置，
            分别发放、分别配价。目标图只能选安全地图（野外图有门槛与 PK，回城石不能当任意传送用）；
            落点不在这里配 —— 用地图页给该图点一个复活点即可。使用判定读服务端这张表，改完即时生效。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建回城石
          </Button>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="id / 名称 / 描述">
            <Input
              value={draftKeyword}
              placeholder="支持模糊匹配"
              onChange={(event) => setDraftKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSearch();
              }}
            />
          </Field>
          <Field width="w-56" label="目标地图">
            <Select
              value={targetFilter}
              onChange={(event) => {
                setTargetFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部安全地图</option>
              {safeMapIds.map((id) => (
                <option key={id} value={id}>
                  #{id} {mapText(id)}
                </option>
              ))}
            </Select>
          </Field>
      </FilterBar>

      <Card
        title="回城石列表"
        actions={loading ? <Spinner /> : null}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>回到</th>
                <th className={thClass}>堆叠</th>
                <th className={thClass}>售价</th>
                <th className={thClass}>掉落绑定</th>
                <th className={thClass}>获取播报</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                const target = mapSummary(item.targetMapId);
                return (
                  <tr key={item.id} className="transition hover:bg-surface-4/30">
                    <td className={tdClass}>
                      <GameIcon path={item.icon} alt={item.label} />
                    </td>
                    <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                    <td className={tdClass}>
                      <span className="block font-medium text-ink-1">{item.label}</span>
                      <span className="mt-0.5 block max-w-[320px] truncate text-xs text-ink-5" title={item.description}>
                        {item.description || "—"}
                      </span>
                    </td>
                    <td className={tdClass}>
                      <Badge tone="gold">
                        #{item.targetMapId} {mapText(item.targetMapId)}
                      </Badge>
                      {target && !target.hasRevivePoint ? (
                        <span className="mt-1 block text-[11px] text-ember-hi">该图没设复活点，现在用不了</span>
                      ) : null}
                    </td>
                    <td className={tdClass}>{numText(item.maxStack)}</td>
                    <td className={tdClass}>{item.sellPrice > 0 ? numText(item.sellPrice) : "不可出售"}</td>
                    <td className={tdClass}>
                      <Badge tone={item.bindOnDrop ? "warn" : "muted"}>{item.bindOnDrop ? "强制绑定" : "—"}</Badge>
                    </td>
                    <td className={tdClass}>
                        <GainBroadcastBadge value={item.broadcastOnGain === true} />
                    </td>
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
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState
            title="还没有回城石"
            description={
              safeMapIds.length === 0
                ? mapCatalogReady()
                  ? "地图名录里没有安全地图 —— 先去「地图列表」把一张图的类型设成「安全地图」，再回来建石头。"
                  : "正在读取地图名录…（读完就能选目标图，不用刷新）"
                : "点右上角「新建回城石」，选一张安全地图就能建。"
            }
          />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建回城石" : <>编辑回城石 · {editing?.id}</>}
          hint={
            creating
              ? "只填「目标地图」就能建：id / 名称 / 描述留空会按目标图自动派生（return_stone_图id / 「回城石·图名」）。"
              : "部分更新：只提交下方字段。id 是背包引用的键，不可修改（改 id 等于换一件物品）。"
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
 disabled={saving || !form.targetMapId || (!creating && !form.label.trim())}
 loading={saving}
 onClick={() => void (creating ? submitCreate() : submitEdit())}
              >
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="目标地图（使用后回到这张图的复活点）" hint="只能选安全地图；服务端保存时会再校验一次">
            {safeMapIds.length === 0 ? (
              <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
                {mapCatalogReady()
                  ? "地图名录里没有安全地图 —— 先去「地图列表」把一张图的类型设成「安全地图」。"
                  : "正在读取地图名录…（读完就能选，不用刷新）"}
              </p>
            ) : (
              <Select value={form.targetMapId} onChange={(event) => setForm({ ...form, targetMapId: event.target.value })}>
                <option value="">挑一张安全地图…</option>
                {safeMapIds.map((id) => (
                  <option key={id} value={id}>
                    #{id} {mapText(id)}
                    {mapSummary(id)?.hasRevivePoint === false ? "（没设复活点）" : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {reviveMissing ? (
            <p className="text-xs text-ember-hi">
              「{mapText(form.targetMapId)}」还没有复活点 —— 这张图现在用不了回城石（服务端会拒）。先去地图管理里给它点一个复活点。
            </p>
          ) : selectedMap ? (
            <p className="text-xs text-ink-5">
              使用后落到「{mapText(form.targetMapId)}」的复活点；已经站在该图时使用会被拒（不扣数量）。
            </p>
          ) : null}

          {creating ? null : (
            <Field label="id" hint="主键（UUID），创建后不可修改（背包里按它引用）">
              <Input value={form.id} disabled />
            </Field>
          )}

          <Field label="名称" hint={creating ? "留空 = 「回城石·图名」" : undefined}>
            <Input
              value={form.label}
              placeholder={creating ? "留空自动生成，如 回城石·青溪村" : undefined}
              onChange={(event) => setForm({ ...form, label: event.target.value })}
            />
          </Field>
          <Field label="描述" hint={creating ? "留空 = 「使用后回到「图名」的复活点。」" : undefined}>
            <Input
              value={form.description}
              placeholder={creating ? "留空自动生成" : undefined}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <IconField
            label="图标"
            hint="resources 相对路径（不带扩展名）；留空 = 游戏里不显示图标（素材就位后再来选）"
            rootDir="item"
            placeholder="item/consumable/return-stone"
            value={form.icon}
            onChange={(path) => setForm({ ...form, icon: path })}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="堆叠上限" hint={`1 ~ ${numText(STACK_MAX)}；背包里最多叠多少个`}>
              <Input
                type="number"
                min={1}
                max={STACK_MAX}
                value={String(form.maxStack)}
                onChange={(event) =>
                  setForm({ ...form, maxStack: Math.min(STACK_MAX, Math.max(1, Math.floor(Number(event.target.value) || 1))) })
                }
              />
            </Field>
            <Field label="售卖价" hint="0 = 不可出售">
              <Input
                type="number"
                min={0}
                value={String(form.sellPrice)}
                onChange={(event) => setForm({ ...form, sellPrice: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
              />
            </Field>
          </div>

          <Field label="掉落绑定" hint="掉落时强制绑定角色（绑定后不可交易）—— 与怪物侧的「掉落整体强制绑定」是「或」的关系">
            <Select value={form.bindOnDrop ? "true" : "false"} onChange={(event) => setForm({ ...form, bindOnDrop: event.target.value === "true" })}>
              <option value="false">不强制（按掉落参数随机）</option>
              <option value="true">强制绑定</option>
            </Select>
          </Field>
          <GainBroadcastField
            value={form.broadcastOnGain === true}
            onChange={(value) => setForm({ ...form, broadcastOnGain: value })}
          />
        </Modal>
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        title="删除回城石"
        description={
          removing
            ? `确定删除「${removing.label}」（${removing.id}，回 ${mapText(removing.targetMapId)}）？只删配置行，玩家背包里还引用它的格子会变成认不出的道具 —— 用不了，也不报错。`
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
