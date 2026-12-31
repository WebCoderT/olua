import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useState } from "react";
import { drugIcon, drugsApi, formatTime, PERMISSION } from "../api";
import type { Drug, PageResult } from "../api";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";

/** 回复摘要（列表列太窄，只报关键数；完整数值在编辑弹窗里） */
function effectSummary(item: Drug): string {
  const parts: string[] = [];
  if (item.effectHp > 0) parts.push(`血 ${item.effectHp}`);
  if (item.effectMp > 0) parts.push(`蓝 ${item.effectMp}`);
  if (item.effectHpPercent > 0) parts.push(`血 ${item.effectHpPercent}%`);
  if (item.effectMpPercent > 0) parts.push(`蓝 ${item.effectMpPercent}%`);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

/**
 * 药品配置管理（#253 / #2359，养成配置第五页）
 *
 * 可「编辑」与「删除」（#2359）：删除只删配置行、不碰玩家存档（背包 / 掉落中引用它的格子
 * 会变成认不出的药品并被安静跳过），启动不回落出厂数据；没有「新建」（药品字段形态特殊）。
 * 使用等级（`level`）自 #643 起可改：它只影响展示与背包排序，
 * 服务端用药**不拦等级**（玩家血少时越级吃药是合理操作）。
 * 四项回复量是 effects 数组按键求和后的单值（客户端逐项累加，语义等价）。
 * 魔法药走百分比回复、金创药走固定值 —— 同一张表里两种口径并存，编辑时看数值本身。
 * 商城售价不在这里（唯一写入口归商城定价管理）。写操作要 `gameConfig:write`。
 */
export function DrugsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Drug> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Drug | null>(null);
  const [form, setForm] = useState<Drug | null>(null);
  /** 图标选择器开合（编辑弹窗里的「选择」按钮） */

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await drugsApi.list({ page, size, keyword: keyword || undefined }));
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
    setPage(1);
    setKeyword("");
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openEdit = (item: Drug) => {
    setEditing(item);
    setForm({ ...item });
  };

  const closeEdit = () => {
    setEditing(null);
    setForm(null);
  };

  /** 编辑弹窗提交（部分更新：只发弹窗里有的字段） */
  const submitEdit = async () => {
    if (!editing || !form) return;
    try {
      await drugsApi.update(editing.id, {
        label: form.label,
        description: form.description,
        icon: form.icon,
        level: form.level,
        sellPrice: form.sellPrice,
        maxStack: form.maxStack,
        cooldown: form.cooldown,
        effectHp: form.effectHp,
        effectMp: form.effectMp,
        effectHpPercent: form.effectHpPercent,
        effectMpPercent: form.effectMpPercent,
        bindOnDrop: form.bindOnDrop === true,
        broadcastOnGain: form.broadcastOnGain === true,
      });
      toastSuccess(`药品「${form.label}」已更新`);
      closeEdit();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    }
  };

  /** 删除药品：只删配置行，不碰玩家存档；重启也不会回落出厂数据 */
  const removeDrug = async (item: Drug) => {
    if (!window.confirm(`删除药品「${item.label}」（${item.id}）？背包 / 掉落里还引用它的格子会变成认不出的药品。`)) return;
    try {
      await drugsApi.remove(item.id);
      toastSuccess(`药品「${item.label}」已删除`);
      await load();
    } catch {
      /* 失败请求层已统一提示 */
    }
  };

  const numberField = (label: string, hint: string, key: keyof Drug, min: number, max: number) => (
    <Field label={label} hint={hint}>
      <Input
        type="number"
        min={min}
        max={max}
        value={String(form?.[key] ?? 0)}
        onChange={(event) => setForm(form ? ({ ...form, [key]: Math.max(min, Math.floor(Number(event.target.value) || 0)) } as Drug) : form)}
      />
    </Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="药品配置"
        description={<>可编辑 / 删除条目；删除只删配置行、不碰玩家存档（被掉落表或商城引用的 id 需先清理引用，启动不回落出厂数据）。
            使用等级可改（只影响展示与背包排序，不拦用药）。商城售价归「商城定价」管理，不在这里。</>}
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
        title="药品列表"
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
                <th className={thClass}>等级</th>
                <th className={thClass}>回复</th>
                <th className={thClass}>冷却</th>
                <th className={thClass}>售价</th>
                <th className={thClass}>堆叠</th>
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
                    <GameIcon path={item.icon || drugIcon(item.id)} alt={item.label} />
                  </td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.label}</span>
                    <span className="mt-0.5 block max-w-[240px] truncate text-xs text-ink-5" title={item.description}>
                      {item.description}
                    </span>
                  </td>
                  <td className={tdClass}>{item.level}</td>
                  <td className={`${tdClass} text-xs text-ink-3`}>{effectSummary(item)}</td>
                  <td className={tdClass}>{item.cooldown}s</td>
                  <td className={tdClass}>{item.sellPrice}</td>
                  <td className={tdClass}>
                    <Badge tone="muted">{item.maxStack}</Badge>
                  </td>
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
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => void removeDrug(item)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的药品" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {form ? (
        <>
          <Modal
            open
            title={<>编辑药品 · {editing?.id}</>}
            hint="部分更新：只提交下方字段；回复量按「血/蓝固定值 + 百分比」四项独立生效（客户端各自封顶结算）。"
            size="md"
            /* Esc 先到编辑弹窗：选择器开着时不能把编辑弹窗一起关掉（改了一半的内容会丢） */
            onClose={() => {
              if (!anyPickerOpen()) closeEdit();
            }}
            footer={<>
              <Button variant="outline" onClick={closeEdit}>
                取消
              </Button>
              <Button disabled={!form.label.trim()} onClick={() => void submitEdit()}>
                保存修改
              </Button>
            </>}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="名称">
                <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
              </Field>
              <Field label="售卖价" hint="0 = 不可售卖；商城售价归「商城定价」管理">
                <Input
                  type="number"
                  min={0}
                  value={String(form.sellPrice)}
                  onChange={(event) => setForm({ ...form, sellPrice: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                />
              </Field>
            </div>
            <Field label="描述">
              <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </Field>
            <IconField
              label="图标"
              hint="resources 相对路径（如 item/drug-hp-1，不带扩展名）；空串 = 不显示图标"
              rootDir="item"
              placeholder="item/drug-hp-1"
              value={form.icon}
              onChange={(path) => setForm({ ...form, icon: path })}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {numberField("使用等级", "展示与背包排序用；服务端用药不拦等级", "level", 1, 60)}
              {numberField("固定回复生命", "使用后立即回复的 HP", "effectHp", 0, 100000000)}
              {numberField("固定回复魔法", "使用后立即回复的 MP", "effectMp", 0, 100000000)}
              {numberField("百分比回复血（%）", "按角色 maxHp 的百分比，50 = 50%", "effectHpPercent", 0, 100)}
              {numberField("百分比回复蓝（%）", "按角色 maxMp 的百分比，50 = 50%", "effectMpPercent", 0, 100)}
              {numberField("使用冷却（秒）", "0 = 无冷却", "cooldown", 0, 3600)}
              {numberField("堆叠上限", "背包里最多叠多少个", "maxStack", 1, 9999)}
              <Field label="掉落绑定" hint="掉落时强制绑定角色（绑定后不可交易）">
                <Select
                  value={form.bindOnDrop ? "true" : "false"}
                  onChange={(event) => setForm({ ...form, bindOnDrop: event.target.value === "true" })}
                >
                  <option value="false">不强制（按掉落参数随机）</option>
                  <option value="true">强制绑定</option>
                </Select>
              </Field>
              <GainBroadcastField
                value={form.broadcastOnGain === true}
                onChange={(value) => setForm({ ...form, broadcastOnGain: value })}
              />
            </div>
          </Modal>
        </>
      ) : null}
    </div>
  );
}
