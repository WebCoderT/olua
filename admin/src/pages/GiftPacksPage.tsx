import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentBorderApi, giftPacksApi, PERMISSION } from "../api";
import type { AppearanceItem, CreateGiftPack, GiftPack, GiftPackItem, GiftPackPage, UpdateGiftPack } from "../api";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { ItemCountList } from "../components/entity/ItemCountList";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { appearanceOptions, entityOptions } from "../components/entity/catalog";
import { anyPickerOpen } from "../components/pickerStack";
import { gameDataVersion } from "../api/gameData";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 弹窗里编辑的字段（新建 / 编辑共用；id 只在新建时可填） */
type GiftForm = {
  id: string;
  label: string;
  description: string;
  icon: string;
  items: GiftPackItem[];
  mode: "all" | "random";
  randomCount: number;
  /** 边框引用（key）；显示效果跟随边框清单里该 key 自己的配置，礼包不单独存 */
  borderKey: string;
  maxStack: number;
  sellPrice: number;
  broadcastOnGain: boolean;
};

function emptyForm(): GiftForm {
  return {
    id: "", label: "", description: "", icon: "", items: [],
    mode: "all", randomCount: 1, borderKey: "",
    maxStack: 99, sellPrice: 0, broadcastOnGain: false,
  };
}

/**
 * 礼包管理（#2170）
 *
 * 一行 = 一个礼包，`id` 就是背包里的物品 id（gift 类型，新建时由服务端分配 UUID）。内容清单是「物品 id × 数量」，
 * 可放任意能进背包的物品（装备 / 药品 / 材料 / 货币道具 / 升级卷轴 / 技能书 / 回城石 / 红包 / 礼包）。
 * 编辑弹窗的清单行按 `entityOptions("item")` 显示真实图标 / 名字 / id（字典里没有的 id 照实标出来），
 * 也能用同一个 `EntityPicker` 的多选模式一次勾多件批量加入，避免十几件内容要点十几次弹窗。
 *
 * 使用行为的权威在服务端：玩家点「使用」只报背包格子，礼包内容一律读这张表 ——
 * 运营在这里改内容即时生效，玩家下次使用就按新清单发。删除只删配置行、不碰玩家存档。
 *
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     空数据：EmptyState 完整
 *   filled    有数据：表格行、条目数徽标、分页齐全
 *   filtered  过滤后的结果
 */
export function GiftPacksPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<GiftPackPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<GiftPack | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<GiftForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<GiftPack | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  /**
   * 边框清单（#749 的可视化选择器候选）：页面挂载预拉一次，不在弹窗里现拉。
   * 清单的本体在「装备边框」页；这里只读它的 key + 动画预览（效果也在那边配，本页只引用 key）。
   */
  const [borderItems, setBorderItems] = useState<AppearanceItem[]>([]);

  // 背包物品候选：字典落地后版本号变化 → 重算（entityOptions 自带按版本作废缓存）
  const version = gameDataVersion();
  const options = useMemo(() => entityOptions("item"), [version]);
  const borderOptions = useMemo(() => appearanceOptions("border", borderItems), [borderItems]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await giftPacksApi.list({ page, size, keyword: keyword || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  // 边框清单预拉：只读 key + 预览；拉不到就空着（选择器给出去哪里加的提示），不阻塞礼包页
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

  const openEdit = (pack: GiftPack) => {
    setEditing(pack);
    setForm({
      id: pack.id,
      label: pack.label,
      description: pack.description,
      icon: pack.icon,
      items: pack.items.map((item) => ({ goodId: item.goodId, count: item.count, weight: item.weight ?? 1 })),
      mode: pack.mode === "random" ? "random" : "all",
      randomCount: pack.randomCount || 1,
      borderKey: pack.borderKey || "",
      maxStack: pack.maxStack,
      sellPrice: pack.sellPrice,
      broadcastOnGain: pack.broadcastOnGain === true,
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const submitCreate = async () => {
    const body: CreateGiftPack = {
      label: form.label.trim(),
      description: form.description.trim(),
      icon: form.icon.trim(),
      items: form.items,
      mode: form.mode,
      randomCount: form.randomCount,
      borderKey: form.borderKey.trim(),
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      broadcastOnGain: form.broadcastOnGain,
    };
    setSaving(true);
    try {
      const created = await giftPacksApi.create(body);
      toastSuccess(`礼包「${created.label}」已创建（id：${created.id}）`);
      closeDialog();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async () => {
    if (!editing) return;
    const body: UpdateGiftPack = {
      label: form.label.trim(),
      description: form.description.trim(),
      icon: form.icon.trim(),
      items: form.items,
      mode: form.mode,
      randomCount: form.randomCount,
      borderKey: form.borderKey.trim(),
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      broadcastOnGain: form.broadcastOnGain,
    };
    setSaving(true);
    try {
      await giftPacksApi.update(editing.id, body);
      toastSuccess(`礼包「${form.label}」已更新`);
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
      const result = await giftPacksApi.delete(removing.id);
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
  const itemCountOf = (pack: GiftPack) => pack.items.reduce((sum, item) => sum + Math.max(0, item.count), 0);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="礼包管理"
        description={
          <>
            一个礼包 = 背包里的一件可使用的物品，内容可放任意能进背包的物品（装备 / 药品 / 材料 / 货币道具 /
            升级卷轴 / 技能书 / 回城石 / 红包 / 礼包）。内容清单只认这张表，改完即时生效；删除只删配置行、不碰玩家存档。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建礼包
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
        title="礼包列表"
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
                <th className={thClass}>内容</th>
                <th className={thClass}>获取方式</th>
                <th className={thClass}>堆叠</th>
                <th className={thClass}>售价</th>
                <th className={thClass}>获取播报</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((pack) => (
                <tr key={pack.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <GameIcon path={pack.icon} alt={pack.label} />
                  </td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{pack.id}</td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{pack.label}</span>
                    <span className="mt-0.5 block max-w-[280px] truncate text-xs text-ink-5" title={pack.description}>
                      {pack.description || "—"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <Badge tone="gold">{pack.items.length} 种 / {itemCountOf(pack)} 件</Badge>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={pack.mode === "random" ? "warn" : "muted"}>
                      {pack.mode === "random" ? `随机 ${pack.randomCount} 种` : "全部"}
                    </Badge>
                    {pack.borderKey ? <span className="mt-0.5 block text-[10px] text-ink-5">{pack.borderKey}</span> : null}
                  </td>
                  <td className={`${tdClass} legend-num`}>{pack.maxStack}</td>
                  <td className={`${tdClass} legend-num`}>{pack.sellPrice || 0}</td>
                  <td className={tdClass}>
                    <GainBroadcastBadge value={pack.broadcastOnGain === true} />
                  </td>
                  <td className={`${tdClass} text-xs text-ink-5`}>
                    {pack.updatedAt ? new Date(pack.updatedAt).toLocaleString("zh-CN") : "—"}
                  </td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-1.5">
                      <Button variant="ghost" disabled={!canWrite} onClick={() => openEdit(pack)}>
                        编辑
                      </Button>
                      <Button variant="ghost" disabled={!canWrite} onClick={() => setRemoving(pack)}>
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
          <EmptyState title="还没有礼包" description="点右上「新建礼包」配第一个。" />
        ) : null}
        {data ? (
          <Pagination page={page} size={size} total={data.total} onChange={setPage} onSizeChange={(next: number) => { setSize(next); setPage(1); }} />
        ) : null}
      </Card>

      <Modal
        open={dialogOpen}
        onClose={() => {
          // 物品 / 边框选择器、效果工作台叠在上面时，Esc / 遮罩只关它们，别把编辑弹窗一起关了
          if (!anyPickerOpen()) closeDialog();
        }}
        title={creating ? "新建礼包" : `编辑礼包 · ${editing?.label ?? ""}`}
        hint="内容清单只认这里：玩家使用礼包时按这份清单发物品。改完即时生效。"
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeDialog}>
              取消
            </Button>
            <Button disabled={saving || !form.label.trim() || (!creating && form.items.length === 0)} onClick={creating ? submitCreate : submitEdit}>
              {saving ? "保存中…" : "保存"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="名称">
            <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <Field label="描述">
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <IconField label="图标" value={form.icon} onChange={(icon) => setForm({ ...form, icon })} />

          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <Field label="获取方式">
              <Select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as "all" | "random" })}>
                <option value="all">全部获得（清单里全部发）</option>
                <option value="random">随机 N 种（按权重抽）</option>
              </Select>
            </Field>
            {form.mode === "random" ? (
              <Field label="随机种数 N" hint={`1 ~ ${form.items.length}（超过条目数保存会拒绝）`}>
                <Input type="number" min={1} max={form.items.length} value={String(form.randomCount)}
                  onChange={(e) => setForm({ ...form, randomCount: Number(e.target.value) || 1 })} />
              </Field>
            ) : null}
          </div>

          <div className="border-t border-line pt-3">
            <Field label="动态边框" hint="只引用边框；偏移 / 缩放跟随该边框在「装备边框」页的配置。留空 = 无边框">
              <EntityPickButton
                value={form.borderKey}
                options={borderOptions}
                onChange={(borderKey) => setForm({ ...form, borderKey })}
                imageSize={48}
                pickerTitle="选择礼包动态边框"
                placeholder="点这里挑动态边框"
                hint="点一项即选中；列表里是会动的边框预览 + 素材 key（客户端真正认的编号）。底栏「清除」= 这个礼包不显示边框。要调偏移 / 缩放请去「装备边框」页改这个 key 的配置，所有引用它的地方一起生效。"
                emptyHint="边框清单还没有条目 —— 先去「装备边框」页点「新增边框」加几条。"
                onClear={() => setForm({ ...form, borderKey: "" })}
              />
            </Field>
          </div>

          <div className="border-t border-line pt-3">
            <ItemCountList
              items={form.items}
              options={options}
              maxItems={60}
              showWeight={form.mode === "random"}
              onChange={(items) => setForm((prev) => ({ ...prev, items }))}
              pickerHint="从背包物品里挑一件放进礼包（装备 / 药品 / 材料 / 货币道具 / 卷轴 / 技能书 / 回城石 / 红包 / 礼包）"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-3">
            <Field label="堆叠上限">
              <Input type="number" min={1} value={String(form.maxStack)} onChange={(event) => setForm({ ...form, maxStack: Number(event.target.value) || 1 })} />
            </Field>
            <Field label="售价（0 = 不可出售）">
              <Input type="number" min={0} value={String(form.sellPrice)} onChange={(event) => setForm({ ...form, sellPrice: Number(event.target.value) || 0 })} />
            </Field>
            <GainBroadcastField
              value={form.broadcastOnGain === true}
              onChange={(value) => setForm({ ...form, broadcastOnGain: value })}
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title="删除礼包"
        description={`确认删除「${removing?.label ?? ""}」？只删配置行，背包里已持有该礼包的格子会变成认不出的道具（用不了，也不报错）。`}
        confirmText="确认删除"
        loading={removingBusy}
        onConfirm={submitRemove}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
