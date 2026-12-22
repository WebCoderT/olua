import { useCallback, useEffect, useMemo, useState } from "react";
import type { CreateEffect, Effect, UpdateEffect } from "../api";
import { formatTime, PERMISSION, effectsApi } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EntityCard } from "../components/EntityCard";
import { FrameAnimation } from "../components/FrameAnimation";
import { IconSlotAlignEditor, DEFAULT_ICON_SLOT_ALIGN, type IconSlotAlignValue } from "../components/IconSlotAlignEditor";
import { IconField } from "../components/ImagePicker";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { Pagination } from "../components/Pagination";
import { EffectWorkbench } from "../components/EffectWorkbench";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastError, toastSuccess } from "../store/toast";
import { invalidateEffects } from "../components/effect-library";
import { atlasActionsOf, loadPlacedAnimation } from "../components/effectAtlas";
import {
  EFFECT_DIRECTION_COUNT,
  EFFECT_DURATION_MAX,
  EFFECT_LAYER_LABELS,
  EFFECT_LAYER_VALUES,
  EFFECT_PLAY_MODE_LABELS,
  EFFECT_PLAY_MODE_VALUES,
  EFFECT_RESOURCE_PREFIX,
  countConfiguredEffectDirections,
  emptyEffectOffsets,
  normalizeEffectOffsets,
  effectActionProblem,
  effectResourceProblem,
  type EffectLayer,
  type EffectOffset,
  type EffectPlayMode,
} from "../../../server/src/common/constants/effect";

/**
 * 特效管理库（#1656，#1957 起由「技能特效」改名：技能伴随 / 状态身上光 / 贵族外显全关联这里）
 *
 * 一条记录 = 一套图集 + 播放形态 + 8 方向偏移 + 缩放。技能的「动作伴随特效」
 * （`skills.effect_id`，#1742）与状态的身上特效（`statuses.effect_id`）都按 id 引用它，
 * 所以「护盾光」这种被多处共用的特效只需要调一次位置。
 *
 * ## 记录上没有「类别」（#1736）
 *
 * 原来这里有个必选的类别（攻击 / 技能 / 目标 / 区域），既声明归属又决定工作台参考物。
 * 库里长期只有一两条、技能侧引用大多为 0，它退化成一个徽章 —— 现在归属只由引用它的那一行
 * 表达（同一条特效可以被任意技能 / 状态引用），工作台参考物在预览区自己选（攻击 / 施法 /
 * 待机，纯预览不落库）。
 *
 * ## 删除的代价
 *
 * 仍被技能 / 状态引用的记录**删不掉**（服务端 409 并列出引用方）。这是刻意的：删了之后
 * 那一行指向一个不存在的 id，客户端表现为「这个特效突然没了」，且没有任何报错。
 */

/** 表单值（数字字段用字符串，允许输入中间态） */
type EffectForm = {
  name: string;
  resource: string;
  /** 动作分组（#1726）：空 = 整包（把图集里所有帧串成一条序列） */
  action: string;
  playMode: EffectPlayMode;
  duration: string;
  layer: EffectLayer;
  offsets: EffectOffset[];
  scale: string;
  note: string;
  /** 48×48 图标槽：是否按帧播 + 对齐（与特效在世界里的 8 方向偏移是两回事） */
  iconAnimated: boolean;
  iconAlign: IconSlotAlignValue;
  iconFrameRate: string;
};

/** 空表单：新建时的默认值（与服务端默认值一致，别让两端理解不同） */
function emptyForm(): EffectForm {
  return {
    name: "",
    resource: "",
    action: "",
    playMode: "once",
    duration: "0",
    layer: "over",
    offsets: emptyEffectOffsets(),
    scale: "1",
    note: "",
    iconAnimated: true,
    iconAlign: { ...DEFAULT_ICON_SLOT_ALIGN },
    iconFrameRate: "0",
  };
}

/** 记录 → 表单 */
function formOf(item: Effect): EffectForm {
  return {
    name: item.name,
    resource: item.resource,
    action: item.action ?? "",
    playMode: item.playMode as EffectPlayMode,
    duration: String(item.duration ?? 0),
    layer: item.layer as EffectLayer,
    offsets: normalizeEffectOffsets(item.offsets),
    scale: String(item.scale ?? 1),
    note: item.note ?? "",
    iconAnimated: item.iconDisplay?.animated ?? true,
    iconAlign: {
      offsetX: item.iconDisplay?.offsetX ?? 0,
      offsetY: item.iconDisplay?.offsetY ?? 0,
      scale: item.iconDisplay?.scale ?? 1,
    },
    iconFrameRate: String(item.iconDisplay?.frameRate ?? 0),
  };
}

export function EffectsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "" });
  const [query, setQuery] = useState({ keyword: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(12);
  const [data, setData] = useState<{ list: Effect[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Effect | null>(null);
  const [form, setForm] = useState<EffectForm>(emptyForm());
  /** 当前图集扫出来的动作分组（#1726）：弹窗打开 / 换资源时重扫 */
  const [actionOptions, setActionOptions] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Effect | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await effectsApi.list({
        page,
        size,
        keyword: query.keyword || undefined,
      });
      setData({ list: result.list, total: result.total });
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  // 动作分组（#1726）：从所选图集现扫 —— 选项来自素材本身，运营不用背帧名
  useEffect(() => {
    let cancelled = false;
    const atlas = form.resource.trim();
    if (!dialogOpen || !atlas) {
      setActionOptions([]);
      return;
    }
    void loadPlacedAnimation(atlas).then((loaded) => {
      if (cancelled) return;
      setActionOptions(loaded ? atlasActionsOf(loaded.frames, atlas) : []);
    });
    return () => {
      cancelled = true;
    };
  }, [dialogOpen, form.resource]);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draft.keyword.trim() });
  };

  const resetSearch = () => {
    setDraft({ keyword: "" });
    setPage(1);
    setQuery({ keyword: "" });
  };

  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setDialogOpen(true);
  };

  const openEdit = (item: Effect) => {
    setEditing(item);
    setForm(formOf(item));
    setDialogOpen(true);
  };

  /** 表单校验：返回错误文案（null = 通过）。服务端还会再校验一次 */
  const validate = (value: EffectForm): string | null => {
    if (!value.name.trim()) return "名称不能为空";
    const resourceProblem = effectResourceProblem(value.resource.trim());
    if (resourceProblem) return resourceProblem;
    const actionProblem = effectActionProblem(value.action);
    if (actionProblem) return actionProblem;
    const duration = Number(value.duration);
    if (!Number.isFinite(duration) || duration < 0 || duration > EFFECT_DURATION_MAX) {
      return `持续时长要是 0 ~ ${EFFECT_DURATION_MAX} 秒`;
    }
    const scale = Number(value.scale);
    if (!Number.isFinite(scale) || scale < 0.1 || scale > 10) return "缩放要在 0.1 ~ 10 之间";
    const iconRate = Number(value.iconFrameRate);
    if (!Number.isInteger(iconRate) || iconRate < 0 || iconRate > 60) return "图标帧率要在 0 ~ 60 之间";
    return null;
  };

  const submit = async () => {
    const problem = validate(form);
    if (problem) {
      // 校验失败走统一提示条：这里没有字段级红框，提示要能指明是哪一条
      toastError(problem);
      return;
    }
    setSaving(true);
    try {
      const body: CreateEffect = {
        name: form.name.trim(),
        resource: form.resource.trim(),
        action: form.action.trim(),
        playMode: form.playMode,
        duration: Number(form.duration) || 0,
        layer: form.layer,
        offsets: form.offsets,
        scale: Number(form.scale) || 1,
        note: form.note,
        iconDisplay: {
          animated: form.iconAnimated,
          offsetX: form.iconAlign.offsetX,
          offsetY: form.iconAlign.offsetY,
          scale: form.iconAlign.scale,
          frameRate: form.iconAnimated ? Number(form.iconFrameRate) : 0,
          action: form.action.trim(),
        },
      };
      if (editing) {
        await effectsApi.update(String(editing.id), body as UpdateEffect);
        toastSuccess(`特效「${body.name}」已更新`);
      } else {
        await effectsApi.create(body);
        toastSuccess(`特效「${body.name}」已新建`);
      }
      setDialogOpen(false);
      setEditing(null);
      // 技能页的下拉是页面级缓存：这里改完要让下次打开技能弹窗重新拉（#1656）
      invalidateEffects();
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteLoading(true);
    try {
      await effectsApi.delete(String(deleting.id));
      toastSuccess(`特效「${deleting.name}」已删除`);
      setDeleting(null);
      invalidateEffects();
      await load();
    } catch {
      /* 被引用时服务端 409 的文案由请求层弹出（含技能清单） */
    } finally {
      setDeleteLoading(false);
    }
  };

  const pageTotals = useMemo(() => data?.list.length ?? 0, [data]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="特效管理"
        description={
          <>
            一条记录 = 一套图集 + 8 方向偏移；技能页的「动作伴随特效」与状态页的身上特效都引用它。
            资源固定从 <code className="text-ink-3">{EFFECT_RESOURCE_PREFIX}</code> 选；被引用中的记录删不掉。
          </>
        }
        actions={
          <Button disabled={!canWrite} onClick={openCreate}>
            新建特效
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-64" label="名称 / 资源">
            <Input
              value={draft.keyword}
              placeholder="支持模糊匹配"
              onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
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
        title="特效列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data?.list.map((item) => {
            const configured = countConfiguredEffectDirections(normalizeEffectOffsets(item.offsets));
            return (
              <EntityCard
                key={item.id}
                preview={<FrameAnimation atlas={item.resource} alt={item.name} size={72} action={item.action ?? ""} />}
                title={item.name}
                subtitle={`#${item.id} · ${item.resource}`}
                badge={<Badge tone="muted">{EFFECT_PLAY_MODE_LABELS[item.playMode as EffectPlayMode] ?? item.playMode}</Badge>}
                details={[
                  {
                    node: `播放：${EFFECT_PLAY_MODE_LABELS[item.playMode as EffectPlayMode] ?? item.playMode} · 动作 ${
                      item.action || "整包"
                    } · 持续 ${item.duration > 0 ? `${item.duration} 秒` : "跟施法动作"}`,
                  },
                  {
                    node: `层级：${EFFECT_LAYER_LABELS[item.layer as EffectLayer] ?? item.layer} · 偏移 ${configured}/${EFFECT_DIRECTION_COUNT} 个方向 · 缩放 ×${item.scale}`,
                  },
                  { node: item.note || <span className="text-ink-6">（无备注）</span>, title: item.note },
                ]}
                footer={`引用 ${item.refCount ?? 0} 个技能 · ${formatTime(item.updatedAt)}`}
                actions={
                  <>
                    <Button
                      variant="outline"
                      className="px-2.5 py-1 text-xs"
                      disabled={!canWrite}
                      onClick={() => openEdit(item)}
                    >
                      编辑
                    </Button>
                    <Button
                      variant="danger"
                      className="px-2.5 py-1 text-xs"
                      disabled={!canWrite}
                      onClick={() => setDeleting(item)}
                    >
                      删除
                    </Button>
                  </>
                }
              />
            );
          })}
        </div>

        {!loading && pageTotals === 0 ? <EmptyState title="还没有特效记录" description="新建一条，然后在技能页对应类别的下拉里选它" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <Modal
        open={dialogOpen}
        title={editing ? `编辑特效 #${editing.id}` : "新建特效"}
        hint="8 个方向各拖一次，客户端按施法方向取对应那一组；预览区自己选参考物（攻击 / 施法 / 待机 / 地面点）"
        size="xl"
        footer={
          <>
            <Button variant="outline" disabled={saving} onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={saving || !canWrite} onClick={() => void submit()}>
              {saving ? "保存中…" : "保存"}
            </Button>
          </>
        }
        onClose={() => {
          if (!saving) setDialogOpen(false);
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="名称" hint="技能页下拉显示它；同名不报错，但运营会分不清">
              <Input
                value={form.name}
                maxLength={50}
                placeholder="如：烈火剑法 · 武器火"
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <IconField
              label="特效资源"
              hint={`只能从 ${EFFECT_RESOURCE_PREFIX} 选；多页图集（@0/@1）已归并成一套`}
              mode="atlas"
              rootDir="effect/skill"
              placeholder="effect/skill/1001"
              value={form.resource}
              onChange={(path) => setForm((prev) => ({ ...prev, resource: path }))}
            />
            <Field
              label="动作分组"
              hint={
                actionOptions.length > 0
                  ? `图集里有 ${actionOptions.length} 组动作：选一组只播它；「整包」会按帧号把各组串起来播（多动作图集会串）`
                  : "当前图集没扫到分组（只有一套动作，或素材还没导出）—— 留空即整包"
              }
            >
              <Select
                value={form.action}
                onChange={(event) => setForm({ ...form, action: event.target.value })}
              >
                <option value="">整包（全部帧）</option>
                {actionOptions.map((action) => (
                  <option key={action} value={action}>
                    {action}
                  </option>
                ))}
                {/* 存量值不在扫出来的清单里（素材换过 / 手填过）：保留它，别让「打开再保存」静默改值 */}
                {form.action && !actionOptions.includes(form.action) ? (
                  <option value={form.action}>{form.action}（未扫到）</option>
                ) : null}
              </Select>
            </Field>
            <div className="flex flex-col gap-3 rounded-lg border border-line-strong/60 bg-surface-2/40 p-3">
              <div className="flex items-center gap-2">
                <input
                  id="effect-icon-animated"
                  type="checkbox"
                  checked={form.iconAnimated}
                  onChange={(event) => setForm({ ...form, iconAnimated: event.target.checked })}
                  className="h-4 w-4 accent-gold"
                />
                <label htmlFor="effect-icon-animated" className="text-xs text-ink-2">
                  动态图标（贵族特权等 48×48 槽内按帧循环播；取消勾选按静态单图加载）
                </label>
              </div>
              {form.iconAnimated ? (
                <Field label="图标帧率" hint="0 = 用客户端缺省（12 帧/秒）">
                  <Input
                    type="number"
                    min={0}
                    max={60}
                    value={form.iconFrameRate}
                    onChange={(event) => setForm({ ...form, iconFrameRate: event.target.value })}
                  />
                </Field>
              ) : null}
              <IconSlotAlignEditor
                icon={form.resource}
                value={form.iconAlign}
                onChange={(next) => setForm({ ...form, iconAlign: next })}
                animated={form.iconAnimated}
                action={form.action}
                frameRate={Number(form.iconFrameRate) || 12}
                title="特效图标对齐（48×48 · good_icon）"
              />
            </div>
            <Field label="播放形态" hint="状态类常配「停在尾帧」做驻场；区域类常配「循环」">
              <Select
                value={form.playMode}
                onChange={(event) => setForm({ ...form, playMode: event.target.value as EffectPlayMode })}
              >
                {EFFECT_PLAY_MODE_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {EFFECT_PLAY_MODE_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="持续时长（秒）" hint="0 = 跟施法动作时长；状态驻场按状态持续时间填（最长 1 小时）">
              <Input
                type="number"
                min={0}
                max={EFFECT_DURATION_MAX}
                step={0.1}
                value={form.duration}
                onChange={(event) => setForm({ ...form, duration: event.target.value })}
              />
            </Field>
            <Field label="层级" hint="地面圈（区域类）要在人物下方，否则会盖住脚">
              <Select value={form.layer} onChange={(event) => setForm({ ...form, layer: event.target.value as EffectLayer })}>
                {EFFECT_LAYER_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {EFFECT_LAYER_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="备注" hint="只给运营看，客户端不读">
              <Input
                value={form.note}
                maxLength={200}
                placeholder="如：命中时爆点；朝上出手会偏左，已单独调"
                onChange={(event) => setForm({ ...form, note: event.target.value })}
              />
            </Field>
          </div>

          <EffectWorkbench
            atlas={form.resource.trim()}
            action={form.action.trim()}
            playMode={form.playMode}
            layer={form.layer}
            offsets={form.offsets}
            scale={Number(form.scale) || 1}
            onChange={(next) =>
              setForm((prev) => ({
                ...prev,
                offsets: next.offsets ?? prev.offsets,
                scale: next.scale !== undefined ? String(next.scale) : prev.scale,
              }))
            }
            hint="拖动特效改当前方向的位置；切方向后每个方向各拖一次（攻击 / 技能动作八方向重心不同）"
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `删除特效「${deleting.name}」？` : "删除特效？"}
        description={
          deleting
            ? `会删掉记录 #${deleting.id}；仍被技能引用时服务端会拒绝并列出技能。删除不可恢复（配置版本链里还能找回上一层）。`
            : undefined
        }
        confirmText="确认删除"
        loading={deleteLoading}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleteLoading) setDeleting(null);
        }}
      />
    </div>
  );
}
