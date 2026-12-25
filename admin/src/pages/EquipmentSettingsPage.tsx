import { useCallback, useEffect, useState } from "react";
import { equipmentMetaApi, equipmentSlotsApi, formatTime, PERMISSION } from "../api";
import type { EquipmentMeta, EquipmentSlot } from "../api";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { readOnlyHint } from "../components/form-bits";

/** 槽位在角色弹窗 / 首饰盒弹窗里的位置分组（与服务端 `EQUIPMENT_SLOT_POSITIONS` 同值域） */
const POSITION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "left", label: "左侧" },
  { value: "right", label: "右侧" },
  { value: "bottom", label: "下方" },
  { value: "custom", label: "自定义" },
  { value: "jewelry_box", label: "首饰盒" },
];

/**
 * 新增槽位弹窗（#1604：启动不再补行，空表靠这一条逐行建）
 *
 * key 只能从**还没建过的部位枚举**里挑 —— 客户端按枚举分表与画底图，
 * 枚举外的 key 建出来客户端不认。名称 / 底图可以先留空（之后在编辑弹窗补），
 * 服务端不替人填任何出厂名字。
 */
function CreateSlotDialog({
  keys,
  nextOrder,
  onCancel,
  onSubmit,
}: {
  keys: string[];
  nextOrder: number;
  onCancel: () => void;
  onSubmit: (value: { key: string; label: string; imageSrc: string; position: string; order?: number }) => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [imageSrc, setImageSrc] = useState("");
  const [position, setPosition] = useState("left");
  const [order, setOrder] = useState(String(nextOrder));
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = key !== "" && position !== "" && (order.trim() === "" || Number.isInteger(Number(order))) && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      key,
      label: label.trim(),
      imageSrc: imageSrc.trim(),
      position,
      ...(order.trim() === "" ? {} : { order: Number(order) }),
    });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      title="新增装备槽位"
      hint="部位 key 只能取自客户端的部位枚举（已建过的不会出现在下拉里）。名称与底图可以先留空，建完在列表里点「编辑」补。"
      size="md"
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            新建
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="部位 key" hint="客户端部位枚举；建过之后不可改">
          <Select value={key} onChange={(event) => setKey(event.target.value)}>
            <option value="">选一个还没建过的部位</option>
            {keys.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="名称" hint="可留空；角色弹窗与背包里的部位名">
          <Input value={label} placeholder="如：衣服" onChange={(event) => setLabel(event.target.value)} />
        </Field>
        <Field label="排序" hint="从 0 起；也决定背包「一键整理」的部位序（留空 = 枚举下标）">
          <Input type="number" min={0} value={order} onChange={(event) => setOrder(event.target.value)} />
        </Field>
        <IconField
          label="底图"
          hint="可留空；resources 相对路径（不含扩展名），如 ui/slot/cloth"
          rootDir="ui/slot"
          placeholder="ui/slot/cloth"
          value={imageSrc}
          onChange={setImageSrc}
        />
        <Field label="位置分组" hint="角色弹窗的左侧 / 右侧 / 下方，或首饰盒弹窗内">
          <Select value={position} onChange={(event) => setPosition(event.target.value)}>
            {POSITION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

/**
 * 槽位编辑弹窗
 *
 * **key 不可改**：槽位 key 是 `EQUIPMENT_TYPE` 的枚举值，客户端按它分表与画底图 ——
 * 改 key 等于改代码，所以这里只开放「名称 / 底图 / 位置分组 / 排序」。
 */
function SlotEditDialog({
  slot,
  onCancel,
  onSubmit,
}: {
  slot: EquipmentSlot & { key: string };
  onCancel: () => void;
  onSubmit: (value: { label: string; imageSrc: string; position: string; order: number }) => Promise<boolean>;
}) {
  const [label, setLabel] = useState(slot.label);
  const [imageSrc, setImageSrc] = useState(slot.imageSrc);
  const [position, setPosition] = useState(slot.position);
  const [order, setOrder] = useState(String(slot.order));
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = label.trim() !== "" && imageSrc.trim() !== "" && Number.isInteger(Number(order)) && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({ label: label.trim(), imageSrc: imageSrc.trim(), position, order: Number(order) });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      title={<>编辑槽位 · {slot.key}</>}
      hint={<>槽位 key 是客户端的部位枚举值，不可改；名称 / 底图 / 位置分组 / 排序都是运营可调。</>}
      size="md"
      /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            保存修改
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="名称" hint="角色弹窗与背包里的部位名">
          <Input value={label} onChange={(event) => setLabel(event.target.value)} />
        </Field>
        <Field label="排序" hint="从 0 起；也决定背包「一键整理」的部位序">
          <Input type="number" min={0} value={order} onChange={(event) => setOrder(event.target.value)} />
        </Field>
        <IconField
          label="底图"
          hint="resources 相对路径（不含扩展名），如 ui/slot/cloth"
          rootDir="ui/slot"
          placeholder="ui/slot/cloth"
          value={imageSrc}
          onChange={setImageSrc}
        />
        <Field label="位置分组" hint="角色弹窗的左侧 / 右侧 / 下方，或首饰盒弹窗内">
          <Select value={position} onChange={(event) => setPosition(event.target.value)}>
            {POSITION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

/**
 * 装备槽位（#603 第九域）
 *
 * 这一页管的是「以前写死在客户端源码里的槽位表」：名称 / 底图 / 位置分组 / 排序 ——
 * 排序同时是背包「一键整理」的部位序。
 *
 * #1604 起服务端**启动不补任何行**：空库进来是一张空表，用右上角「新增部位」从
 * 客户端的部位枚举里逐行建（枚举外的 key 客户端不认，所以没有「自定义部位」）。
 * 行可以建、可以改，但没有删除 —— 删掉一个部位只会让客户端那一栏永远空着。
 *
 * 前后缀档位**不在这一页**（#697 已迁到「前后缀管理」页）：那边支持增删档、颜色与
 * 掉落权重；这里只留一句指引，避免同一张 `equipment_meta` 有两个半吊子编辑器。
 */
export function EquipmentSettingsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [slots, setSlots] = useState<EquipmentSlot[] | null>(null);
  const [meta, setMeta] = useState<EquipmentMeta | null>(null);
  /** 部位枚举（建槽位时可选的 key；空表时靠它把下拉填上） */
  const [slotKeys, setSlotKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<EquipmentSlot | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [slotRows, metaRow, keys] = await Promise.all([
        equipmentSlotsApi.list(),
        equipmentMetaApi.get(),
        equipmentSlotsApi.keys(),
      ]);
      setSlots(slotRows);
      setMeta(metaRow);
      setSlotKeys(keys.map(String));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSlot = async (value: { label: string; imageSrc: string; position: string; order: number }): Promise<boolean> => {
    if (!editing) return false;
    try {
      await equipmentSlotsApi.update(editing.key, value);
      toastSuccess(`槽位「${value.label || editing.key}」已更新`);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  const createSlot = async (value: {
    key: string;
    label: string;
    imageSrc: string;
    position: string;
    order?: number;
  }): Promise<boolean> => {
    try {
      await equipmentSlotsApi.create(value);
      toastSuccess(`部位「${value.key}」已新建${value.label ? "" : "（名称还空着，记得点「编辑」补上）"}`);
      setCreating(false);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /** 还没建过行的部位枚举（新增下拉的候选） */
  const availableKeys = slotKeys.filter((key) => !(slots ?? []).some((slot) => slot.key === key));
  const nextOrder = slots && slots.length > 0 ? Math.max(...slots.map((slot) => slot.order)) + 1 : 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="装备槽位"
        description={
          <>
            槽位表以前写死在客户端源码里（<span className="font-mono text-xs">configs/equipments</span>），#603 起由服务端下发、这里改。
            key 只能取自客户端的部位枚举；行本身归运营 —— 空表点「新增部位」逐行建。前后缀档位在「前后缀管理」页。
          </>
        }
      />

      <Card
        title="装备槽位"
        actions={
          loading ? (
            <Spinner />
          ) : canWrite ? (
            <Button disabled={availableKeys.length === 0} onClick={() => setCreating(true)}>
              新增部位
            </Button>
          ) : null
        }
        description={canWrite ? "排序同时是背包「一键整理」的部位序。名称 / 底图留空的行走客户端时那一栏没有名字或底图。" : readOnlyHint(canWrite, "修改养成配置")}
      >
        {slots && slots.length > 0 ? (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th className={thClass}>排序</th>
                  <th className={thClass}>key</th>
                  <th className={thClass}>名称</th>
                  <th className={thClass}>底图</th>
                  <th className={thClass}>位置分组</th>
                  <th className={thClass}>更新时间</th>
                  <th className={`${thClass} text-right`}>操作</th>
                </tr>
              </thead>
              <tbody>
                {slots.map((slot) => (
                  <tr key={slot.key} className="transition hover:bg-surface-4/30">
                    <td className={tdClass}>{slot.order}</td>
                    <td className={`${tdClass} font-mono text-xs text-ink-3`}>{slot.key}</td>
                    <td className={`${tdClass} font-medium text-ink-1`}>{slot.label || <span className="text-ink-5">（未填）</span>}</td>
                    <td className={`${tdClass} font-mono text-xs text-ink-4`}>{slot.imageSrc || "—"}</td>
                    <td className={tdClass}>
                      <Badge tone="muted">{POSITION_OPTIONS.find((option) => option.value === slot.position)?.label ?? slot.position}</Badge>
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(slot.updatedAt)}</td>
                    <td className={`${tdClass} text-right`}>
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => setEditing(slot)}>
                        编辑
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {!loading && slots && slots.length === 0 ? (
          <EmptyState
            title="槽位表为空"
            description={
              availableKeys.length > 0
                ? "点右上角「新增部位」，从客户端的部位枚举里逐行建（服务端不再自动补行）。"
                : "部位枚举里的 key 都建过了；如果这里是空的，说明客户端的部位清单没拉到。"
            }
          />
        ) : null}
      </Card>

      <Card
        title="前后缀档位"
        description="档位定义（文案 / 倍率 / 颜色 / 掉落权重）已迁到「前后缀管理」页 —— 那边支持增删档、也能从 0 档起步；这一页不再放第二个编辑器。"
      >
        <p className="text-xs text-ink-4">
          {meta && meta.prefixLabels.length > 0
            ? `当前：前缀 ${meta.prefixLabels.length} 档 × 后缀 ${meta.suffixLabels.length} 档；上次保存 ${formatTime(meta.updatedAt)}。`
            : "当前库里还没有前后缀档位（0 档）—— 去「前后缀管理」页点「添加第一档」。"}
        </p>
      </Card>

      <Card
        title="回收价"
        description="装备回收价按基础件逐条配置（装备配置页的 sellPrice 列），服务端结算与客户端背包读的是同一列 —— 这里不再有「按等级取曲线价」。改完记得在管理端导出配置快照。"
      >
        <p className="text-xs text-ink-5">{meta ? `装备规则上次保存：${formatTime(meta.updatedAt)}` : ""}</p>
      </Card>

      {editing ? <SlotEditDialog slot={editing} onCancel={() => setEditing(null)} onSubmit={submitSlot} /> : null}
      {creating ? (
        <CreateSlotDialog keys={availableKeys} nextOrder={nextOrder} onCancel={() => setCreating(false)} onSubmit={createSlot} />
      ) : null}
    </div>
  );
}
