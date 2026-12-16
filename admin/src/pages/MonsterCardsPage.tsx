import { useCallback, useEffect, useState } from "react";
import { formatTime, monsterCardStarsApi, monsterCardsApi, PERMISSION } from "../api";
import type {
  CardMaterial,
  CreateMonsterCard,
  MonsterCard,
  MonsterCardPage,
  MonsterCardQuery,
  MonsterCardStar,
  UpdateMonsterCard,
} from "../api";
import { RANGE_FIELDS, SCALAR_ROWS } from "../components/AttributesEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilterBar } from "../components/FilterBar";
import { GameIcon } from "../components/GameImage";
import { IconField } from "../components/ImagePicker";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 与服务端 monster-cards.ts 的取值域对齐（只做输入框提示，权威在服务端） */
const STAR_MIN = 1;
const STAR_MAX = 10;

type CardForm = { monsterId: string; label: string; icon: string; quality: number; maxStar: number };
type AttrRow = { key: string; value: number };
type StarForm = { materials: CardMaterial[]; attrRows: AttrRow[] };

/** 可选属性与 AttributesEditor 同源；卡片属性加成按每个 key 单值存，区间属性填基准值。 */
const ATTRIBUTE_OPTIONS = [
  ...SCALAR_ROWS.map((item) => ({ key: item.key as string, label: item.short })),
  ...RANGE_FIELDS.map((item) => ({ key: item.key as string, label: item.label })),
];
const attrLabel = (key: string) => ATTRIBUTE_OPTIONS.find((item) => item.key === key)?.label ?? key;

const emptyCardForm = (): CardForm => ({ monsterId: "", label: "", icon: "", quality: 1, maxStar: STAR_MAX });
const emptyStarForm = (): StarForm => ({ materials: [{ star: 1, count: 5 }], attrRows: [{ key: "maxHp", value: 10 }] });

/** attrBonus 自由字典 → 可编辑行；未知 key 照实显示，不悄悄丢掉运营已写的值。 */
const attrRowsOf = (bonus: Record<string, number>): AttrRow[] => {
  const rows = Object.entries(bonus).map(([key, value]) => ({ key, value: Number(value) || 0 }));
  return rows.length ? rows : [{ key: "maxHp", value: 10 }];
};
/** 编辑行 → attrBonus：同名 key 后者覆盖前者，不改服务端自由字典的契约。 */
const attrBonusOf = (rows: AttrRow[]): Record<string, number> => Object.fromEntries(
  rows.filter((row) => row.key && Number.isFinite(row.value)).map((row) => [row.key, row.value]),
);

/** 卡片品质：唯一来源，界面只选名字不手填数字（存储值仍是整数，由服务端裁决） */
const CARD_QUALITIES = [
  { value: 1, label: "普通", tone: "muted" },
  { value: 2, label: "稀有", tone: "jade" },
  { value: 3, label: "传说", tone: "gold" },
  { value: 4, label: "珍藏", tone: "warn" },
  { value: 5, label: "特殊", tone: "ember" },
] as const;

type QualityTone = (typeof CARD_QUALITIES)[number]["tone"];
const qualityOf = (quality: number) => CARD_QUALITIES.find((item) => item.value === quality) ?? CARD_QUALITIES[0];

/** 材料清单的简短展示：5×1星、1×2星 + 20×1星 */
function materialText(materials: CardMaterial[]): string {
  if (!materials.length) return "—";
  return materials.map((m) => `${m.count}×${m.star}星`).join(" + ");
}

/** 属性加成包的短展示：生命 +10 / 物攻 +5；空包显示 — */
function attributeText(bonus: Record<string, number>): string {
  const parts = Object.entries(bonus).filter(([, value]) => Number.isFinite(value) && value !== 0)
    .map(([key, value]) => `${attrLabel(key)} +${value}`);
  return parts.length ? parts.join(" / ") : "—";
}

/** 升到 targetStar 的累计属性：把 2..targetStar 每一星的 attrBonus 逐项相加。 */
function cumulativeBonus(rules: MonsterCardStar[], targetStar: number): Record<string, number> {
  const total: Record<string, number> = {};
  for (const rule of rules) {
    if (rule.targetStar > targetStar) continue;
    for (const [key, value] of Object.entries(rule.attrBonus)) {
      total[key] = (total[key] ?? 0) + Number(value || 0);
    }
  }
  return total;
}

/**
 * 怪物卡片配置：卡面缩略图、品质筛选、星级规则表格与一键补齐。
 *
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     空数据：EmptyState 完整
 *   filled    有数据：卡面缩略图、品质徽章、星级表格与分页齐全
 *   filtered  按关键字 + 品质过滤后的结果
 *   starEdit  星级规则编辑弹窗
 */
export function MonsterCardsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [draftQuality, setDraftQuality] = useState("");
  const [quality, setQuality] = useState<MonsterCardQuery["quality"]>(undefined);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<MonsterCardPage | null>(null);
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<MonsterCard | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<CardForm>(emptyCardForm());
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<MonsterCard | null>(null);

  // 星级规则：当前展开的卡片 + 它的规则列表 + 编辑中的规则
  const [expanded, setExpanded] = useState<string | null>(null);
  const [stars, setStars] = useState<MonsterCardStar[]>([]);
  const [starLoading, setStarLoading] = useState(false);
  const [starFilling, setStarFilling] = useState(false);
  const [starEditing, setStarEditing] = useState<{ targetStar: number; creating: boolean } | null>(null);
  const [starForm, setStarForm] = useState<StarForm>(emptyStarForm());
  const [starSaving, setStarSaving] = useState(false);
  const [removingStar, setRemovingStar] = useState<MonsterCardStar | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monsterCardsApi.list({ page, size, keyword, quality });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, quality]);

  const loadStars = useCallback(async (cardId: string) => {
    setStarLoading(true);
    try {
      const res = await monsterCardStarsApi.list({ cardId });
      setStars(res.list);
    } finally {
      setStarLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** 一键补齐：只创建缺失的 2..maxStar 规则，已配的星不动（运营手改过的配方不会被覆盖）。 */
  const fillMissingStars = async (card: MonsterCard) => {
    if (!canWrite || !expanded) return;
    const existing = new Set(stars.map((s) => s.targetStar));
    const missing = Array.from({ length: Math.max(0, card.maxStar - 1) }, (_, i) => i + 2)
      .filter((star) => !existing.has(star));
    if (!missing.length) return;
    setStarFilling(true);
    try {
      for (const targetStar of missing) {
        await monsterCardStarsApi.create(card.id, String(targetStar), {
          materials: [{ star: targetStar - 1, count: 5 }],
          attrBonus: {},
        });
      }
      toastSuccess(`已补齐 ${missing.length} 条星级规则`);
      await loadStars(card.id);
    } finally {
      setStarFilling(false);
    }
  };

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
    setQuality(draftQuality ? (Number(draftQuality) as MonsterCardQuery["quality"]) : undefined);
  };
  const resetSearch = () => {
    setDraftKeyword(""); setDraftQuality(""); setPage(1); setKeyword(""); setQuality(undefined);
  };
  const handleSizeChange = (next: number) => { setSize(next); setPage(1); };

  const openCreate = () => { setCreating(true); setEditing(null); setForm(emptyCardForm()); };
  const openEdit = (item: MonsterCard) => {
    setCreating(false);
    setEditing(item);
    setForm({ monsterId: item.monsterId, label: item.label, icon: item.icon, quality: item.quality, maxStar: item.maxStar });
  };
  const closeDialog = () => { setCreating(false); setEditing(null); };

  const submitCard = async () => {
    setSaving(true);
    try {
      const body: CreateMonsterCard & UpdateMonsterCard = {
        monsterId: form.monsterId.trim(), label: form.label.trim(), icon: form.icon.trim(),
        quality: form.quality, maxStar: form.maxStar,
      };
      if (creating) await monsterCardsApi.create(body);
      else if (editing) await monsterCardsApi.update(editing.id, body);
      toastSuccess(creating ? "卡片已创建" : "卡片已保存");
      closeDialog();
      await load();
    } finally {
      setSaving(false);
    }
  };

  const confirmRemoveCard = async () => {
    if (!removing) return;
    setSaving(true);
    try {
      const res = await monsterCardsApi.delete(removing.id);
      toastSuccess(`卡片已删除，级联删除 ${res.starsRemoved} 条星级规则`);
      if (expanded === removing.id) { setExpanded(null); setStars([]); }
      setRemoving(null);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const toggleExpand = (card: MonsterCard) => {
    if (expanded === card.id) { setExpanded(null); setStars([]); return; }
    setExpanded(card.id);
    void loadStars(card.id);
  };

  const openStarCreate = (targetStar: number) => {
    setStarEditing({ targetStar, creating: true });
    setStarForm(emptyStarForm());
  };
  const openStarEdit = (star: MonsterCardStar) => {
    setStarEditing({ targetStar: star.targetStar, creating: false });
    setStarForm({
      materials: star.materials.map((m) => ({ star: m.star, count: m.count })),
      attrRows: attrRowsOf(star.attrBonus),
    });
  };

  const attrBonus = attrBonusOf(starForm.attrRows);
  const starValid = starForm.materials.length > 0 && starForm.materials.every((m) =>
    Number.isInteger(m.star) && m.star >= STAR_MIN && m.star <= STAR_MAX && Number.isInteger(m.count) && m.count >= 1)
    && starForm.attrRows.length > 0
    && starForm.attrRows.every((row) => row.key && Number.isFinite(row.value))
    && Object.keys(attrBonus).length === starForm.attrRows.length;

  const submitStar = async () => {
    if (!expanded || !starEditing || !starValid) return;
    setStarSaving(true);
    try {
      const body = { materials: starForm.materials, attrBonus };
      if (starEditing.creating) {
        await monsterCardStarsApi.create(expanded, String(starEditing.targetStar), body);
      } else {
        await monsterCardStarsApi.update(expanded, String(starEditing.targetStar), body);
      }
      toastSuccess(starEditing.creating ? "星级规则已创建" : "星级规则已保存");
      setStarEditing(null);
      await loadStars(expanded);
    } finally {
      setStarSaving(false);
    }
  };

  const confirmRemoveStar = async () => {
    if (!expanded || !removingStar) return;
    setStarSaving(true);
    try {
      await monsterCardStarsApi.delete(expanded, String(removingStar.targetStar));
      toastSuccess("星级规则已删除");
      setRemovingStar(null);
      await loadStars(expanded);
    } finally {
      setStarSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="怪物卡片"
        description="卡片定义、品质与每星合成规则都在这里配。客户端暂未接入，材料清单与属性包只是配置留档。"
      />

      <FilterBar
        loading={loading}
        onSearch={submitSearch}
        onReset={resetSearch}
        extra={<Button disabled={!canWrite} onClick={openCreate}>新建卡片</Button>}
      >
        <Field label="关键字" hint="匹配卡片 id / 名称 / 来源怪物 id" width="w-56">
          <Input
            value={draftKeyword}
            placeholder="如 card_3302 或 卡片"
            onChange={(e) => setDraftKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submitSearch(); }}
          />
        </Field>
        <Field label="品质" width="w-24">
          <Select value={draftQuality} onChange={(e) => setDraftQuality(e.target.value)}>
            <option value="">全部</option>
            {CARD_QUALITIES.map((item) => <option key={item.value} value={String(item.value)}>{item.label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      <Card
        title="卡片列表"
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>卡片</th>
                <th className={thClass}>卡面</th>
                <th className={thClass}>来源怪物</th>
                <th className={thClass}>品质</th>
                <th className={thClass}>最高星</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.label}</span>
                    <span className="font-mono text-xs text-ink-5">{item.id}</span>
                  </td>
                  <td className={tdClass}>
                    {item.icon ? (
                      <GameIcon path={item.icon} ext="jpg" size={44} alt={item.label} zoomable />
                    ) : (
                      <span className="text-xs text-ink-6">未配置</span>
                    )}
                  </td>
                  <td className={`${tdClass} font-mono text-xs`}>{item.monsterId || "—"}</td>
                  <td className={tdClass}><Badge tone={qualityOf(item.quality).tone as QualityTone}>{qualityOf(item.quality).label}</Badge></td>
                  <td className={tdClass}>{item.maxStar} 星</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={() => toggleExpand(item)}>
                        合成链
                      </Button>
                      <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(item)}>编辑</Button>
                      <Button variant="danger" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setRemoving(item)}>删除</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState title="还没有配置任何卡片" description="空表 = 没有可收集的卡。点右上角「新建卡片」开始，填来源怪物 id 就能建。" />
        ) : null}
        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {creating || editing ? (
        <Modal
          open
          title={creating ? "新建怪物卡片" : <>编辑卡片 {editing?.id}</>}
          hint={creating ? "只填来源怪物 id 就能建，id / 名称会缺省派生。" : "部分更新：只提交下方字段。卡片 id 是主键，不可修改。"}
          size="md"
          onClose={closeDialog}
          footer={
            <>
              <Button variant="outline" onClick={closeDialog} disabled={saving}>取消</Button>
              <Button disabled={saving || !form.monsterId.trim()} loading={saving} onClick={() => void submitCard()}>
                {creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="来源怪物 id" hint="仅用于展示「哪只怪掉的」，无外键；删怪不级联">
            <Input value={form.monsterId} onChange={(e) => setForm({ ...form, monsterId: e.target.value })} placeholder="如 monster_1001" />
          </Field>
          <Field label="卡片名称" hint="留空将派生为「卡片·<怪物 id>」">
            <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </Field>
          <IconField
            label="卡面图标"
            hint="从 resources/card 挑一张；选完可直接在这里看到缩略图。留空 = 不显示图标"
            rootDir="card"
            mode="image"
            value={form.icon}
            onChange={(path) => setForm({ ...form, icon: path })}
            placeholder="card/3302"
            ext="jpg"
            pickerTitle="选择卡面图片"
            pickLabel="选择卡面"
            disabled={saving}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="品质">
              <Select value={String(form.quality)} onChange={(e) => setForm({ ...form, quality: Number(e.target.value) })}>
                {CARD_QUALITIES.map((item) => <option key={item.value} value={String(item.value)}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label={`最高星级（${STAR_MIN}~${STAR_MAX}）`}>
              <Input type="number" min={STAR_MIN} max={STAR_MAX} value={String(form.maxStar)}
                onChange={(e) => setForm({ ...form, maxStar: Math.floor(Number(e.target.value) || STAR_MAX) })} />
            </Field>
          </div>
        </Modal>
      ) : null}

      {expanded && !starEditing && data?.list.some((c) => c.id === expanded) ? (
        <Modal
          open
          title={<>合成链 · {data.list.find((c) => c.id === expanded)?.label}</>}
          hint="每星的属性加成只对这张卡生效；累计列是把 2 星到该星的属性逐项相加。"
          size="lg"
          onClose={() => { setExpanded(null); setStars([]); }}
        >
          {(() => {
            const card = data.list.find((c) => c.id === expanded)!;
            const targets = Array.from({ length: Math.max(0, card.maxStar - 1) }, (_, i) => i + 2);
            return (
              <>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className="text-xs text-ink-5">已配 {stars.length} / {targets.length} 条</span>
                  {canWrite ? (
                    <Button variant="outline" className="px-2.5 py-1 text-xs" loading={starFilling}
                      disabled={starLoading || starFilling}
                      onClick={() => void fillMissingStars(card)}>
                      一键补齐缺失规则
                    </Button>
                  ) : null}
                </div>
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead className={theadClass}>
                      <tr>
                        <th className={thClass}>目标星</th>
                        <th className={thClass}>材料清单</th>
                        <th className={thClass}>本星属性</th>
                        <th className={thClass}>累计属性</th>
                        <th className={thClass}>更新时间</th>
                        <th className={`${thClass} text-right`}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {targets.map((star) => {
                        const rule = stars.find((s) => s.targetStar === star);
                        return (
                          <tr key={star} className="transition hover:bg-surface-4/30">
                            <td className={tdClass}><Badge tone="gold">升 {star} 星</Badge></td>
                            <td className={`${tdClass} text-xs text-ink-3`}>{rule ? materialText(rule.materials) : "—"}</td>
                            <td className={`${tdClass} text-xs text-ink-2`}>{rule ? attributeText(rule.attrBonus) : "—"}</td>
                            <td className={`${tdClass} text-xs text-ink-2`}>{rule ? attributeText(cumulativeBonus(stars, star)) : "—"}</td>
                            <td className={`${tdClass} text-xs text-ink-4`}>{rule ? formatTime(rule.updatedAt) : "—"}</td>
                            <td className={`${tdClass} text-right`}>
                              {canWrite ? (
                                <div className="flex justify-end gap-1">
                                  {rule ? (
                                    <>
                                      <Button variant="outline" className="px-2 py-0.5 text-xs" onClick={() => openStarEdit(rule)}>编辑</Button>
                                      <Button variant="danger" className="px-2 py-0.5 text-xs" onClick={() => setRemovingStar(rule)}>删除</Button>
                                    </>
                                  ) : (
                                    <Button variant="outline" className="px-2 py-0.5 text-xs" onClick={() => openStarCreate(star)}>配置</Button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-ink-5">{rule ? "只读" : "未配置"}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()}
        </Modal>
      ) : null}

      {starEditing && expanded ? (
        <Modal
          open
          title={`${starEditing.creating ? "新建" : "编辑"} 升 ${starEditing.targetStar} 星规则`}
          hint="材料清单是任意组合；属性按这张卡单独配，每升一级都会增加所选属性。"
          size="md"
          onClose={() => setStarEditing(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setStarEditing(null)} disabled={starSaving}>取消</Button>
              <Button disabled={starSaving || !starValid} loading={starSaving} onClick={() => void submitStar()}>
                {starEditing.creating ? "创建" : "保存修改"}
              </Button>
            </>
          }
        >
          <Field label="材料清单" hint="例如 5×1星→2星；1×2星 + 20×1星→3星">
            <div className="space-y-2">
              {starForm.materials.map((m, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input type="number" min={STAR_MIN} max={STAR_MAX} value={String(m.star)}
                    onChange={(e) => {
                      const next = [...starForm.materials];
                      next[i] = { ...m, star: Math.floor(Number(e.target.value) || STAR_MIN) };
                      setStarForm({ ...starForm, materials: next });
                    }} />
                  <span className="text-xs text-ink-4">星 ×</span>
                  <Input type="number" min={1} value={String(m.count)}
                    onChange={(e) => {
                      const next = [...starForm.materials];
                      next[i] = { ...m, count: Math.floor(Number(e.target.value) || 1) };
                      setStarForm({ ...starForm, materials: next });
                    }} />
                  <span className="text-xs text-ink-4">张</span>
                  <Button variant="danger" className="px-2 py-1 text-xs" disabled={starForm.materials.length <= 1}
                    onClick={() => setStarForm({ ...starForm, materials: starForm.materials.filter((_, j) => j !== i) })}>删</Button>
                </div>
              ))}
              <Button variant="outline" className="px-2 py-1 text-xs"
                onClick={() => setStarForm({ ...starForm, materials: [...starForm.materials, { star: 1, count: 1 }] })}>+ 加一种材料</Button>
            </div>
          </Field>
          <Field label="本星属性提升" hint="每个卡片单独设置；选哪个属性就给哪个属性加值，区间属性填基准值">
            <div className="space-y-2">
              {starForm.attrRows.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="w-40">
                    <Select
                      value={row.key}
                      onChange={(e) => {
                        const next = [...starForm.attrRows];
                        next[i] = { ...row, key: e.target.value };
                        setStarForm({ ...starForm, attrRows: next });
                      }}
                    >
                      {ATTRIBUTE_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key} disabled={opt.key !== row.key && starForm.attrRows.some((r, j) => j !== i && r.key === opt.key)}>
                          {opt.label}（{opt.key}）
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Input type="number" value={String(row.value)}
                    onChange={(e) => {
                      const next = [...starForm.attrRows];
                      next[i] = { ...row, value: Number(e.target.value) || 0 };
                      setStarForm({ ...starForm, attrRows: next });
                    }} />
                  <span className="text-xs text-ink-4">加成值</span>
                  <Button variant="danger" className="px-2 py-1 text-xs" disabled={starForm.attrRows.length <= 1}
                    onClick={() => setStarForm({ ...starForm, attrRows: starForm.attrRows.filter((_, j) => j !== i) })}>删</Button>
                </div>
              ))}
              <Button variant="outline" className="px-2 py-1 text-xs"
                onClick={() => {
                  const unused = ATTRIBUTE_OPTIONS.find((opt) => !starForm.attrRows.some((row) => row.key === opt.key));
                  if (unused) setStarForm({ ...starForm, attrRows: [...starForm.attrRows, { key: unused.key, value: 10 }] });
                }}>+ 加一个属性</Button>
            </div>
          </Field>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={!!removing}
        title="删除卡片"
        description={removing ? `确定删除「${removing.label}」？会级联删除它的全部星级规则。` : undefined}
        confirmText="删除"
        loading={saving}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void confirmRemoveCard()}
      />
      <ConfirmDialog
        open={!!removingStar}
        title="删除星级规则"
        description={removingStar ? `确定删除升 ${removingStar.targetStar} 星的规则？删掉后这一星无法合成。` : undefined}
        confirmText="删除"
        loading={starSaving}
        onCancel={() => setRemovingStar(null)}
        onConfirm={() => void confirmRemoveStar()}
      />
    </>
  );
}
