import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useState } from "react";
import { formatTime, PERMISSION, redPacketsApi } from "../api";
import type { CreateRedPacket, RedPacket, RedPacketPage, UpdateRedPacket } from "../api";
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

/** 红包额度上限（与服务端 `RED_PACKET_AMOUNT_MAX` 对齐，只做输入框提示） */
const AMOUNT_MAX = 1_000_000;

/** 弹窗里编辑的字段（新建 / 编辑共用） */
type PacketForm = {
  id: string;
  label: string;
  description: string;
  icon: string;
  amountYuan: number;
  maxStack: number;
  sellPrice: number;
  /** 掉落时强制绑定角色（绑定后不可交易）；不勾则由怪物标记 / 掉落参数随机决定 */
  bindOnDrop: boolean;
  broadcastOnGain: boolean;
};

/** 空表单：只填额度就能建（id / 名称 / 描述由服务端按额度派生） */
function emptyForm(amountYuan = 6): PacketForm {
  return {
    id: "",
    label: "",
    description: "",
    // 空串 = 不显示图标：给默认路径只会指向不存在的资源（audit-resource-refs 会点名）
    icon: "",
    amountYuan,
    maxStack: 9999,
    sellPrice: 0,
    bindOnDrop: false,
    broadcastOnGain: false,
  };
}

/** 数字带千分位 */
function amountText(value: number): string {
  return value.toLocaleString("zh-CN");
}

/**
 * 红包配置（#1798）
 *
 * 「充值入账」道具：使用后**两笔账**都在服务端 —— 绑定元宝按当下的兑换比例换算入账，
 * 额度（元）同时累进角色的 `rechargeTotal`（贵族档位按它判定）。
 * 额度改完即时生效（使用结算读库）；删除只删配置行、不碰玩家存档，
 * 背包里还引用它的格子变成认不出的道具，安静跳过。
 */
export function RedPacketsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<RedPacketPage | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在编辑的行（null = 弹窗没开） */
  const [editing, setEditing] = useState<RedPacket | null>(null);
  /** 正在新建（弹窗没开 = false） */
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<PacketForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  /** 待删除的行（二次确认弹窗） */
  const [removing, setRemoving] = useState<RedPacket | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await redPacketsApi.list({ page, size, keyword: keyword || undefined }));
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

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openCreate = () => {
    setCreating(true);
    setForm(emptyForm());
  };

  const openEdit = (item: RedPacket) => {
    setEditing(item);
    setForm({
      id: item.id,
      label: item.label,
      description: item.description,
      icon: item.icon,
      amountYuan: item.amountYuan,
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

  /** 新建：只发有值的字段，空串一律不发（让服务端按额度派生 id / 名称 / 描述） */
  const submitCreate = async () => {
    const body: CreateRedPacket = {
      amountYuan: form.amountYuan,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
      broadcastOnGain: form.broadcastOnGain,
    };
    if (form.label.trim()) body.label = form.label.trim();
    if (form.description.trim()) body.description = form.description.trim();
    if (form.icon.trim()) body.icon = form.icon.trim();
    setSaving(true);
    try {
      const created = await redPacketsApi.create(body);
      toastSuccess(`红包「${created.label}」已创建（id：${created.id}）`);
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
    const body: UpdateRedPacket = {
      label: form.label,
      description: form.description,
      icon: form.icon,
      amountYuan: form.amountYuan,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
      broadcastOnGain: form.broadcastOnGain,
    };
    setSaving(true);
    try {
      await redPacketsApi.update(editing.id, body);
      toastSuccess(`红包「${form.label}」已更新（玩家下一次使用就按新额度结算）`);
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
      const result = await redPacketsApi.delete(removing.id);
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
    <div className="flex flex-col gap-4">
      <PageHeader
        title="红包配置"
        description={
          <>
            使用后绑定元宝按「兑换比例」页的比例换算入账，同时把额度（元）累进角色的累计充值额度
            （贵族档位按它判定）。额度是两笔账里唯一在这里配的数；比例去「兑换比例」页设。
            使用判定读服务端这张表，改完即时生效；删除只删配置行、不碰玩家存档。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建红包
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
      </FilterBar>

      <Card
        title="红包列表"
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
                <th className={thClass}>额度（元）</th>
                <th className={thClass}>堆叠</th>
                <th className={thClass}>售价</th>
                <th className={thClass}>掉落绑定</th>
                <th className={thClass}>获取播报</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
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
                    <Badge tone="warn">{amountText(item.amountYuan)} 元</Badge>
                  </td>
                  <td className={tdClass}>{item.maxStack}</td>
                  <td className={tdClass}>{item.sellPrice > 0 ? amountText(item.sellPrice) : "不可出售"}</td>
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
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState title="没有匹配的红包" description="换个筛选条件，或点右上角「新建红包」" />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {dialogOpen ? (
        <Modal
          open
          title={creating ? "新建红包" : <>编辑红包 · {editing?.id}</>}
          hint={
            creating
              ? "只填「额度（元）」就能建：id / 名称 / 描述留空会按额度自动派生（red_packet_6 / 「红包（6 元）」）。"
              : "部分更新：只提交下方字段。id 是背包引用的键，不可修改（改 id 等于换一件物品）；额度改完玩家下一次使用就按新值结算。"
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
 disabled={saving || (!creating && !form.label.trim())}
 loading={saving}
 onClick={() => void (creating ? submitCreate() : submitEdit())}
              >
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="额度（元）" hint={`使用时按「兑换比例」换算成绑定元宝；1 ~ ${amountText(AMOUNT_MAX)}`}>
            <Input
              type="number"
              min={1}
              max={AMOUNT_MAX}
              value={String(form.amountYuan)}
              onChange={(event) => setForm({ ...form, amountYuan: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
            />
          </Field>

          {creating ? null : (
            <Field label="id" hint="主键（UUID），创建后不可修改（背包里按它引用）">
              <Input value={form.id} disabled />
            </Field>
          )}

          <Field label="名称" hint={creating ? "留空 = 「红包（6 元）」" : undefined}>
            <Input value={form.label} placeholder={creating ? "留空自动生成" : undefined} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <Field label="描述" hint={creating ? "留空 = 「使用后按当前兑换比例获得绑定元宝，并累计 X 元充值额度」" : undefined}>
            <Input value={form.description} placeholder={creating ? "留空自动生成" : undefined} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <IconField
            label="图标"
            hint="resources 相对路径（如 item/red-packet/6，不带扩展名）；空串 = 不显示图标"
            rootDir="item"
            placeholder="item/red-packet/6"
            value={form.icon}
            onChange={(path) => setForm({ ...form, icon: path })}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="堆叠上限" hint="背包里最多叠多少个">
              <Input
                type="number"
                min={1}
                max={9999}
                value={String(form.maxStack)}
                onChange={(event) => setForm({ ...form, maxStack: Math.min(9999, Math.max(1, Math.floor(Number(event.target.value) || 1))) })}
              />
            </Field>
            <Field label="售卖价" hint="0 = 不可出售（红包是充值入账道具，建议不可回收）">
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
        title="删除红包"
        description={
          removing
            ? `确定删除「${removing.label}」（${removing.id}，${amountText(removing.amountYuan)} 元）？只删配置行，玩家背包里还引用它的格子会变成认不出的道具 —— 用不了，也不报错。`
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
