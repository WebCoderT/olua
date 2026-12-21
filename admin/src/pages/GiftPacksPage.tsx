import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentBorderApi, giftPacksApi, PERMISSION } from "../api";
import type { AppearanceItem, CreateGiftPack, GiftPack, GiftPackItem, GiftPackPage, UpdateGiftPack } from "../api";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { EntityPicker } from "../components/entity/EntityPicker";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { appearanceOptions, entityOptions } from "../components/entity/catalog";
import { AppearanceEffectWorkbench, describeEffect } from "../components/AppearanceEffectWorkbench";
import type { AppearanceEffectValue } from "../components/AppearanceEffectWorkbench";
import { anyPickerOpen, usePickerStackEntry } from "../components/pickerStack";
import { gameDataVersion } from "../api/gameData";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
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
  borderKey: string;
  borderX: number;
  borderY: number;
  borderScale: number;
  maxStack: number;
  sellPrice: number;
  bindOnDrop: boolean;
};

function emptyForm(): GiftForm {
  return {
    id: "", label: "", description: "", icon: "", items: [],
    mode: "all", randomCount: 1, borderKey: "", borderX: 0, borderY: 0, borderScale: 1,
    maxStack: 99, sellPrice: 0, bindOnDrop: false,
  };
}

/**
 * 礼包管理（#2170）
 *
 * 一行 = 一个礼包，`id` 就是背包里的物品 id（gift 类型）。内容清单是「物品 id × 数量」，
 * 可放任意能进背包的物品（装备 / 药品 / 材料 / 货币道具 / 升级卷轴 / 技能书 / 回城石 / 红包 / 礼包）。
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
  /** 物品选择器：当前在给哪一条（null = 不开；新条目 = -1） */
  const [pickIndex, setPickIndex] = useState<number | null>(null);
  /** 新条目的数量（选择器里先定数量再确认） */
  const [pickCount, setPickCount] = useState(1);
  /** 边框工作台弹窗（叠在礼包编辑弹窗上，Esc 要放行） */
  const [effectOpen, setEffectOpen] = useState(false);
  /**
   * 边框清单（#749 的可视化选择器候选）：页面挂载预拉一次，不在弹窗里现拉。
   * 清单的本体在「装备边框」页；这里只读它的 key + 动画预览。
   */
  const [borderItems, setBorderItems] = useState<AppearanceItem[]>([]);
  usePickerStackEntry(effectOpen);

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
      borderX: Number((pack.borderEffect as { x?: number } | null)?.x ?? 0),
      borderY: Number((pack.borderEffect as { y?: number } | null)?.y ?? 0),
      borderScale: Number((pack.borderEffect as { scale?: number } | null)?.scale ?? 1),
      maxStack: pack.maxStack,
      sellPrice: pack.sellPrice,
      bindOnDrop: pack.bindOnDrop === true,
    });
  };

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
    setPickIndex(null);
    setEffectOpen(false);
  };

  /** 表单里的三个 number ↔ 效果工作台的 {x,y,scale}（值仍存在 form 里，提交口径不变） */
  const borderEffect: AppearanceEffectValue = { x: form.borderX, y: form.borderY, scale: form.borderScale };
  const setBorderEffect = (value: AppearanceEffectValue) =>
    setForm((prev) => ({ ...prev, borderX: value.x, borderY: value.y, borderScale: value.scale }));

  /** 选好物品：替换指定条目（-1 = 追加新条目） */
  const onPick = (goodId: string) => {
    if (pickIndex === null) return;
    setForm((prev) => {
      const items = [...prev.items];
      if (pickIndex === -1) {
        if (!items.some((item) => item.goodId === goodId)) {
          items.push({ goodId, count: Math.max(1, pickCount), weight: 1 });
        }
      } else {
        items[pickIndex] = { goodId, count: Math.max(1, pickCount), weight: items[pickIndex]?.weight ?? 1 };
      }
      return { ...prev, items };
    });
    setPickIndex(null);
  };

  const setItemCount = (index: number, count: number) => {
    setForm((prev) => {
      const items = [...prev.items];
      items[index] = { ...items[index], count: Math.max(1, Math.floor(count) || 1) };
      return { ...prev, items };
    });
  };

  const setItemWeight = (index: number, weight: number) => {
    setForm((prev) => {
      const items = [...prev.items];
      items[index] = { ...items[index], weight: Math.max(1, Math.floor(weight) || 1) };
      return { ...prev, items };
    });
  };

  const removeItem = (index: number) => {
    setForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  };

  const submitCreate = async () => {
    const body: CreateGiftPack = {
      id: form.id.trim(),
      label: form.label.trim(),
      description: form.description.trim(),
      icon: form.icon.trim(),
      items: form.items,
      mode: form.mode,
      randomCount: form.randomCount,
      borderKey: form.borderKey.trim(),
      borderEffect: form.borderKey.trim()
        ? { x: form.borderX, y: form.borderY, scale: form.borderScale }
        : undefined,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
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
      borderEffect: form.borderKey.trim()
        ? { x: form.borderX, y: form.borderY, scale: form.borderScale }
        : undefined,
      maxStack: form.maxStack,
      sellPrice: form.sellPrice,
      bindOnDrop: form.bindOnDrop,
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

      <Card>
        <div className="flex flex-wrap items-end gap-2">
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
          <Button onClick={submitSearch}>查询</Button>
          <Button variant="outline" onClick={resetSearch}>
            重置
          </Button>
        </div>
      </Card>

      <Card
        title="礼包列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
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
                <th className={thClass}>掉落绑定</th>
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
                    <Badge tone={pack.bindOnDrop ? "warn" : "muted"}>{pack.bindOnDrop ? "绑定" : "不绑定"}</Badge>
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="礼包 id（背包物品 id）" hint="小写字母开头，字母数字下划线；建完不可改">
              <Input
                value={form.id}
                disabled={!creating}
                placeholder="gift_newbie"
                onChange={(event) => setForm({ ...form, id: event.target.value })}
              />
            </Field>
            <Field label="名称">
              <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
            </Field>
          </div>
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

          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <Field label="动态边框" hint="点开可视化挑；预览会循环播放，留空 = 无边框">
              <EntityPickButton
                value={form.borderKey}
                options={borderOptions}
                onChange={(borderKey) => setForm({ ...form, borderKey })}
                imageSize={48}
                pickerTitle="选择礼包动态边框"
                placeholder="点这里挑动态边框"
                hint="点一项即选中；列表里是会动的边框预览 + 素材 key（客户端真正认的编号）。底栏「清除」= 这个礼包不显示边框。"
                emptyHint="边框清单还没有条目 —— 先去「装备边框」页点「新增边框」加几条。"
                onClear={() => setForm({ ...form, borderKey: "" })}
              />
            </Field>
            <Field label="边框显示效果" hint="拖动画布改偏移、滑杆改缩放；客户端按同样口径渲染">
              <div className="flex items-center gap-2">
                <Button variant="outline" disabled={!form.borderKey} onClick={() => setEffectOpen(true)}>
                  调效果
                </Button>
                <span className={`min-w-0 flex-1 truncate text-xs ${form.borderKey ? "text-ink-3" : "text-ink-6"}`}>
                  {form.borderKey ? describeEffect(borderEffect) : "先选一个边框"}
                </span>
              </div>
            </Field>
          </div>

          <div className="border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-ink-2">内容清单（{form.items.length} 种）</span>
              <Button variant="outline" onClick={() => { setPickIndex(-1); setPickCount(1); }}>
                + 添加物品
              </Button>
            </div>
            {form.items.length === 0 ? (
              <p className="text-xs text-ink-5">还没有内容。点「添加物品」从背包物品里挑。</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {form.items.map((item, index) => (
                  <div key={`${item.goodId}-${index}`} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                    <GameIcon path="" alt={item.goodId} />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-2" title={item.goodId}>
                      {item.goodId}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-ink-5">数量</span>
                      <Input
                        type="number"
                        className="w-20"
                        min={1}
                        value={String(item.count)}
                        onChange={(event) => setItemCount(index, Number(event.target.value))}
                      />
                    </div>
                    {form.mode === "random" ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-ink-5">权重</span>
                        <Input type="number" className="w-16" min={1} value={String(item.weight ?? 1)}
                          onChange={(e) => setItemWeight(index, Number(e.target.value))} />
                      </div>
                    ) : null}
                    <Button
                      variant="ghost"
                      onClick={() => { setPickIndex(index); setPickCount(item.count); }}
                    >
                      换
                    </Button>
                    <Button variant="ghost" onClick={() => removeItem(index)}>
                      移除
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-3">
            <Field label="堆叠上限">
              <Input type="number" min={1} value={String(form.maxStack)} onChange={(event) => setForm({ ...form, maxStack: Number(event.target.value) || 1 })} />
            </Field>
            <Field label="售价（0 = 不可出售）">
              <Input type="number" min={0} value={String(form.sellPrice)} onChange={(event) => setForm({ ...form, sellPrice: Number(event.target.value) || 0 })} />
            </Field>
            <Field label="掉落强制绑定">
              <label className="flex items-center gap-2 text-sm text-ink-2">
                <input type="checkbox" checked={form.bindOnDrop} onChange={(event) => setForm({ ...form, bindOnDrop: event.target.checked })} />
                掉出来就绑定角色
              </label>
            </Field>
          </div>
        </div>
      </Modal>

      <EntityPicker
        open={pickIndex !== null}
        title="选择物品"
        hint="从背包物品里挑一件放进礼包（装备 / 药品 / 材料 / 货币道具 / 卷轴 / 技能书 / 回城石 / 红包 / 礼包）"
        options={options}
        current={pickIndex !== null && pickIndex >= 0 ? form.items[pickIndex]?.goodId : undefined}
        onSelect={onPick}
        onClose={() => setPickIndex(null)}
      />

      {/* 边框效果工作台：与「装备边框」页同一套口径（56×56 外框 / 40×40 物品图标 / contain），
          画布上摆的就是客户端会渲染出的相对位置；值写回 form，随礼包一起保存 */}
      <Modal
        open={effectOpen}
        title={`边框显示效果 · ${form.borderKey || "（未选）"}`}
        hint="改完点「完成」回到礼包表单，随礼包一起保存。"
        size="lg"
        onClose={() => setEffectOpen(false)}
        footer={
          <Button onClick={() => setEffectOpen(false)}>完成</Button>
        }
      >
        <AppearanceEffectWorkbench
          atlas={form.borderKey ? `effect/border/${form.borderKey}` : ""}
          box={{ width: 56, height: 56 }}
          fit="contain"
          innerBox={{ width: 40, height: 40 }}
          value={borderEffect}
          onChange={setBorderEffect}
          zoom={3}
          hint="虚线外框 = 客户端 56×56 适配外框，内框 = 40×40 物品图标。第一帧按 contain 缩进外框后居中 —— 拖动改偏移、滑杆改倍率，客户端按同样的口径渲染（y 向上）。"
        />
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
