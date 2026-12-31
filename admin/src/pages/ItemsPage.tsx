import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentBorderApi, itemsApi, formatTime, itemIcon, PERMISSION } from "../api";
import type { AppearanceItem, Item, PageResult } from "../api";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { appearanceOptions } from "../components/entity/catalog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";

/** 物品大类 → 中文名（与客户端 GOOD_TYPE 的语义对应；type 是结构字段不参与编辑） */
const TYPE_LABELS: Record<string, string> = { equipment: "装备", drug: "药品", material: "材料", other: "其他" };

const TYPE_OPTIONS = Object.entries(TYPE_LABELS);

/**
 * 物品与材料配置管理（#255 / #2352，养成配置第六页）
 *
 * **只收 MATERIAL / OTHER 大类**（装备 / 药品字段形态不同，各有自己的表与页面）；
 * #2352 起可新建 / 编辑 / 删除条目：新建时 id 由服务端分配（UUID，不用手填），删除只删配置行、
 * 不碰玩家存档（背包里的旧 id 变认不出的道具）。若 id 还被掉落表 / 礼包引用，运营需先清理引用。
 * `type` / `level` 建完不开放编辑（大类与等级属客户端结构约定）。
 * 商城售价不在这里（唯一写入口归商城定价管理）。写操作要 `gameConfig:write`。
 */
const CREATABLE_TYPES = ["material", "other"];

export function ItemsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", type: "" });
  const [query, setQuery] = useState({ keyword: "", type: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Item> | null>(null);
  const [loading, setLoading] = useState(true);
  /** null = 弹窗关闭；editing = null 且 form 非空 = 新建模式 */
  const [editing, setEditing] = useState<Item | null>(null);
  const [form, setForm] = useState<Item | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** 边框清单（与礼包页同源）：挂载预拉，本页只引用 key；效果跟随边框清单里该 key 自己的配置 */
  const [borderItems, setBorderItems] = useState<AppearanceItem[]>([]);
  const borderOptions = useMemo(() => appearanceOptions("border", borderItems), [borderItems]);

  useEffect(() => {
    let cancelled = false;
    void equipmentBorderApi
      .get()
      .then((data) => {
        if (!cancelled) setBorderItems(data.items ?? []);
      })
      .catch(() => {
        /* 请求层已统一提示；清单空着，选择器会说明去「装备边框」页加 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await itemsApi.list({ page, size, keyword: query.keyword || undefined, type: query.type || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draft.keyword.trim(), type: draft.type });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", type: "" });
    setPage(1);
    setQuery({ keyword: "", type: "" });
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openEdit = (item: Item) => {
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
      await itemsApi.update(editing.id, {
        label: form.label,
        description: form.description,
        icon: form.icon,
        sellPrice: form.sellPrice,
        maxStack: form.maxStack,
        bindOnDrop: form.bindOnDrop === true,
        broadcastOnGain: form.broadcastOnGain === true,
        borderKey: (form.borderKey ?? "").trim(),
      });
      toastSuccess(`物品「${form.label}」已更新`);
      closeEdit();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    }
  };

  /** 打开新建弹窗：大类 / 等级只在新建时给初值，名称必填（id 由服务端分配） */
  const openCreate = () => {
    setEditing(null);
    setForm({ id: "", type: "material", label: "", description: "", icon: "", level: 0, sellPrice: 0, maxStack: 99, bindOnDrop: false, broadcastOnGain: false, borderKey: "", borderEffect: null, updatedAt: 0 });
    setSubmitting(false);
  };

  /** 新建物品：仅提交服务端 CreateItem 接受的字段（id 服务端生成） */
  const submitCreate = async () => {
    if (!form || !createValid) return;
    setSubmitting(true);
    try {
      await itemsApi.create({
        type: form.type,
        label: form.label.trim(),
        description: form.description,
        icon: form.icon,
        level: form.level,
        sellPrice: form.sellPrice,
        maxStack: form.maxStack,
        bindOnDrop: form.bindOnDrop === true,
        broadcastOnGain: form.broadcastOnGain === true,
        borderKey: (form.borderKey ?? "").trim(),
      });
      toastSuccess(`物品「${form.label.trim()}」已新建`);
      closeEdit();
      setPage(1);
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSubmitting(false);
    }
  };

  /** 删除物品：只删配置行，不碰玩家存档 */
  const removeItem = async (item: Item) => {
    if (!window.confirm(`删除物品「${item.label}」（${item.id}）？背包 / 掉落里还引用它的格子会变成认不出的道具。`)) return;
    try {
      await itemsApi.remove(item.id);
      toastSuccess(`物品「${item.label}」已删除`);
      await load();
    } catch {
      /* 失败请求层已统一提示 */
    }
  };

  const createValid = Boolean(form) && CREATABLE_TYPES.includes(form?.type ?? "") && Boolean(form?.label.trim());
  const editValid = Boolean(form?.label.trim());

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="物品配置"
        description={<>只收材料与其他大类（装备 / 药品各有自己的配置页）；可新建 / 编辑 / 删除条目，
            删除只删配置行、不碰玩家存档（被掉落表或礼包引用的 id 需先清理引用）。大类与等级建完不开放编辑。商城售价归「商城定价」管理，不在这里。</>}
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="id / 名称 / 描述">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Field width="w-32" label="大类">
              <Select value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })}>
                <option value="">全部</option>
                {TYPE_OPTIONS.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
      </FilterBar>

      <Card
        title="物品列表"
        actions={<div className="flex items-center gap-2">{loading ? <Spinner /> : null}<Button disabled={!canWrite} onClick={openCreate}>新建物品</Button></div>}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>大类</th>
                <th className={thClass}>名称 / 描述</th>
                <th className={thClass}>等级</th>
                <th className={thClass}>售价</th>
                <th className={thClass}>堆叠</th>
                <th className={thClass}>掉落绑定</th>
                <th className={thClass}>获取播报</th>
                <th className={thClass}>边框</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <GameIcon path={item.icon || itemIcon(item.id)} alt={item.label} />
                  </td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <Badge tone="muted">{TYPE_LABELS[item.type] ?? item.type}</Badge>
                  </td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.label}</span>
                    <span className="mt-0.5 block max-w-[240px] truncate text-xs text-ink-5" title={item.description}>
                      {item.description}
                    </span>
                  </td>
                  <td className={tdClass}>{item.level}</td>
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
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.borderKey || "—"}</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => openEdit(item)}>
                        编辑
                      </Button>
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => void removeItem(item)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的物品" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {form ? (
        <Modal
          open
          title={editing ? `编辑物品 · ${editing.id}` : "新建物品"}
          hint={
            editing
              ? "部分更新：只提交下方字段；大类与等级需求不开放编辑。"
              : "id 由服务端生成（UUID）；大类只在材料 / 其它中选，建完不可改。"
          }
          size="lg"
          /* Esc 先到编辑弹窗：图片选择器开着时不能让编辑弹窗一起关（改了一半的内容会丢） */
          onClose={() => {
            if (!anyPickerOpen()) closeEdit();
          }}
          footer={
            <>
              <Button variant="outline" disabled={submitting} onClick={closeEdit}>
                取消
              </Button>
              {editing ? (
                <Button disabled={!editValid || submitting} loading={submitting} onClick={() => void submitEdit()}>
                  保存修改
                </Button>
              ) : (
                <Button disabled={!createValid || submitting} loading={submitting} onClick={() => void submitCreate()}>
                  新建
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {editing ? null : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="大类">
                  <Select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
                    {CREATABLE_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {TYPE_LABELS[value]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="等级需求" hint="建完不可改">
                  <Input
                    type="number"
                    min={0}
                    value={String(form.level)}
                    onChange={(event) => setForm({ ...form, level: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                  />
                </Field>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
              hint="resources 相对路径（如 item/2010210）；空串 = 不显示图标"
              rootDir="item"
              placeholder="item/2010210"
              value={form.icon}
              onChange={(path) => setForm({ ...form, icon: path })}
            />

            <Field label="堆叠上限" hint="背包里最多叠多少个">
              <Input
                type="number"
                min={1}
                max={9999}
                value={String(form.maxStack)}
                onChange={(event) => setForm({ ...form, maxStack: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
              />
            </Field>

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

            <Field label="动态边框" hint="只引用边框；偏移 / 缩放跟随该边框在「装备边框」页的配置。留空 = 无边框">
              <EntityPickButton
                value={form.borderKey ?? ""}
                options={borderOptions}
                onChange={(borderKey) => setForm({ ...form, borderKey })}
                imageSize={48}
                pickerTitle="选择物品动态边框"
                placeholder="点这里挑动态边框"
                hint="点一项即选中；列表里是会动的边框预览 + 素材 key（客户端真正认的编号）。底栏「清除」= 这个物品不显示边框。要调偏移 / 缩放请去「装备边框」页改这个 key 的配置，所有引用它的地方一起生效。"
                emptyHint="边框清单还没有条目 —— 先去「装备边框」页点「新增边框」加几条。"
                onClear={() => setForm({ ...form, borderKey: "" })}
              />
            </Field>

          </div>
        </Modal>
      ) : null}
    </div>
  );
}
