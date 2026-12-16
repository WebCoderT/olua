import { useCallback, useEffect, useState } from "react";
import { formatTime, monsterCardStarsApi, monsterCardsApi, PERMISSION } from "../api";
import type {
  CardMaterial,
  CreateMonsterCard,
  MonsterCard,
  MonsterCardPage,
  MonsterCardStar,
  UpdateMonsterCard,
} from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 与服务端 monster-cards.ts 的取值域对齐（只做输入框提示，权威在服务端） */
const STAR_MIN = 1;
const STAR_MAX = 10;
const QUALITY_MIN = 1;
const QUALITY_MAX = 100;

type CardForm = { monsterId: string; label: string; icon: string; quality: number; maxStar: number };
type StarForm = { materials: CardMaterial[]; attrBonusText: string };

const emptyCardForm = (): CardForm => ({ monsterId: "", label: "", icon: "", quality: 1, maxStar: STAR_MAX });
const emptyStarForm = (): StarForm => ({ materials: [{ star: 1, count: 5 }], attrBonusText: "{}" });

/** 品质徽章的色调（数值越大越高；只做展示，不当枚举口径） */
function qualityTone(quality: number): "muted" | "jade" | "gold" | "ember" {
  if (quality >= 5) return "ember";
  if (quality >= 3) return "gold";
  if (quality >= 2) return "jade";
  return "muted";
}

/** 材料清单的简短展示：5×1星、1×2星 + 20×1星 */
function materialText(materials: CardMaterial[]): string {
  if (!materials.length) return "—";
  return materials.map((m) => `${m.count}×${m.star}星`).join(" + ");
}

export function MonsterCardsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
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
  const [starEditing, setStarEditing] = useState<{ targetStar: number; creating: boolean } | null>(null);
  const [starForm, setStarForm] = useState<StarForm>(emptyStarForm());
  const [starSaving, setStarSaving] = useState(false);
  const [removingStar, setRemovingStar] = useState<MonsterCardStar | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monsterCardsApi.list({ page, size, keyword });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword]);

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

  const submitSearch = () => { setPage(1); setKeyword(draftKeyword.trim()); };
  const resetSearch = () => { setDraftKeyword(""); setPage(1); setKeyword(""); };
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
      attrBonusText: JSON.stringify(star.attrBonus, null, 2),
    });
  };

  // 属性包是自由键名字典，用 JSON 文本输入后解析成对象（服务端最终裁决形状）
  let parsedBonus: Record<string, number> | null = null;
  let bonusError = "";
  try {
    const obj: unknown = JSON.parse(starForm.attrBonusText);
    if (obj && typeof obj === "object" && !Array.isArray(obj) &&
        Object.values(obj).every((v) => typeof v === "number" && Number.isFinite(v))) {
      parsedBonus = obj as Record<string, number>;
    } else {
      bonusError = "必须是一个对象，且每个值都是数值，例如 {\"physicalAttack\": 10}";
    }
  } catch {
    bonusError = "JSON 格式不正确";
  }
  const starValid = starForm.materials.length > 0 && starForm.materials.every((m) =>
    Number.isInteger(m.star) && m.star >= STAR_MIN && m.star <= STAR_MAX && Number.isInteger(m.count) && m.count >= 1) && !!parsedBonus;

  const submitStar = async () => {
    if (!expanded || !starEditing || !parsedBonus) return;
    setStarSaving(true);
    try {
      const body = { materials: starForm.materials, attrBonus: parsedBonus };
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

      <Card
        title="筛选"
        actions={loading ? <Spinner /> : null}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field label="关键字" hint="匹配卡片 id / 名称 / 来源怪物 id">
            <Input
              value={draftKeyword}
              placeholder="如 card_monster_1001 或 烈火"
              onChange={(e) => setDraftKeyword(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submitSearch(); }}
            />
          </Field>
          <Button onClick={submitSearch}>搜索</Button>
          <Button variant="outline" onClick={resetSearch}>重置</Button>
          <div className="ml-auto">
            <Button disabled={!canWrite} onClick={openCreate}>新建卡片</Button>
          </div>
        </div>
      </Card>

      <Card
        title="卡片列表"
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>卡片</th>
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
                  <td className={`${tdClass} font-mono text-xs`}>{item.monsterId || "—"}</td>
                  <td className={tdClass}><Badge tone={qualityTone(item.quality)}>{item.quality} 档</Badge></td>
                  <td className={tdClass}>{item.maxStar} 星</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={() => toggleExpand(item)}>
                        {expanded === item.id ? "收起星级" : "星级规则"}
                      </Button>
                      <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(item)}>编辑</Button>
                      <Button variant="danger" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setRemoving(item)}>删除</Button>
                    </div>
                  </td>
                </tr>
              ))}
              {expanded && data?.list.some((c) => c.id === expanded) ? (
                <tr key={`${expanded}-stars`}>
                  <td colSpan={6} className="bg-surface-3/40 px-4 py-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="font-medium text-ink-2">合成链（2 星 ~ {data.list.find((c) => c.id === expanded)?.maxStar ?? STAR_MAX} 星）</span>
                      {starLoading ? <Spinner /> : null}
                    </div>
                    <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
                      {Array.from({ length: Math.max(0, (data.list.find((c) => c.id === expanded)?.maxStar ?? 1) - 1) }, (_, i) => i + 2).map((star) => {
                        const rule = stars.find((s) => s.targetStar === star);
                        return (
                          <div key={star} className="rounded border border-surface-5/40 bg-surface-2/60 p-3">
                            <div className="mb-1 flex items-center justify-between">
                              <Badge tone="gold">升 {star} 星</Badge>
                              {canWrite ? (
                                rule ? (
                                  <div className="flex gap-1">
                                    <Button variant="outline" className="px-2 py-0.5 text-xs" onClick={() => openStarEdit(rule)}>编辑</Button>
                                    <Button variant="danger" className="px-2 py-0.5 text-xs" onClick={() => setRemovingStar(rule)}>删</Button>
                                  </div>
                                ) : (
                                  <Button variant="outline" className="px-2 py-0.5 text-xs" onClick={() => openStarCreate(star)}>配一条</Button>
                                )
                              ) : null}
                            </div>
                            {rule ? (
                              <>
                                <p className="text-xs text-ink-3">材料：{materialText(rule.materials)}</p>
                                <p className="font-mono text-xs text-ink-5">{JSON.stringify(rule.attrBonus)}</p>
                              </>
                            ) : (
                              <p className="text-xs text-ink-5">未配置 —— 这一星无法合成</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              ) : null}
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
          <Field label="卡面图标资源路径" hint="留空 = 不显示图标">
            <Input value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} placeholder="如 ui/cards/fire" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`品质等级（${QUALITY_MIN}~${QUALITY_MAX}）`}>
              <Input type="number" min={QUALITY_MIN} max={QUALITY_MAX} value={String(form.quality)}
                onChange={(e) => setForm({ ...form, quality: Math.floor(Number(e.target.value) || QUALITY_MIN) })} />
            </Field>
            <Field label={`最高星级（${STAR_MIN}~${STAR_MAX}）`}>
              <Input type="number" min={STAR_MIN} max={STAR_MAX} value={String(form.maxStar)}
                onChange={(e) => setForm({ ...form, maxStar: Math.floor(Number(e.target.value) || STAR_MAX) })} />
            </Field>
          </div>
        </Modal>
      ) : null}

      {starEditing && expanded ? (
        <Modal
          open
          title={`${starEditing.creating ? "新建" : "编辑"} 升 ${starEditing.targetStar} 星规则`}
          hint="材料清单是任意组合；属性加成包键名自由填，本期只是配置留档、不参与结算。"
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
          <Field label="属性加成包（JSON）" hint={bonusError || "键名自由填，值为数值：如 {\"physicalAttack\": 10, \"maxHp\": 50}"}>
            <textarea
              className="w-full rounded border border-surface-5 bg-surface-2 px-3 py-2 font-mono text-xs text-ink-1"
              rows={5}
              value={starForm.attrBonusText}
              onChange={(e) => setStarForm({ ...starForm, attrBonusText: e.target.value })}
            />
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
