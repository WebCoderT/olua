import { useCallback, useEffect, useState } from "react";
import { cardLevelsApi, formatTime, monsterCardStarsApi, monsterCardsApi, PERMISSION } from "../api";
import type {
  CardLevelThreshold,
  CreateMonsterCard,
  MonsterCard,
  MonsterCardPage,
  MonsterCardQuery,
  MonsterCardStar,
  UpdateMonsterCard,
} from "../api";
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

type CardAttrKey = NonNullable<CreateMonsterCard["attrKey"]>;
type CardForm = { monsterId: string; label: string; icon: string; quality: number; maxStar: number; attrKey: CardAttrKey };
type StarForm = { attrValue: number };

/** 可选属性白名单（与服务端 monster-cards.ts / samsara.ts 同源，生成类型的联合类型也一致）。 */
const ATTRIBUTE_OPTIONS = [
  { key: "maxHp", label: "生命" }, { key: "maxMp", label: "魔法" }, { key: "hpRecover", label: "生命恢复" },
  { key: "physicalAttack", label: "物理攻击" }, { key: "magicAttack", label: "魔法攻击" }, { key: "taoistAttack", label: "道术攻击" },
  { key: "physicalDefense", label: "物理防御" }, { key: "magicDefense", label: "魔法防御" }, { key: "taoistDefense", label: "道术防御" },
  { key: "critRate", label: "暴击率" }, { key: "critDamage", label: "暴击伤害" }, { key: "defIgnore", label: "破甲" },
] as const;
const attrLabel = (key: string) => ATTRIBUTE_OPTIONS.find((item) => item.key === key)?.label ?? key;

/** 品质 → 默认属性（#2195）：与服务端 CARD_QUALITY_ATTR 同源，新建卡切换品质时自动带出 */
const QUALITY_ATTR: Record<number, CardAttrKey> = {
  1: "maxHp", 2: "hpRecover", 3: "critRate", 4: "critDamage", 5: "defIgnore",
};

const emptyCardForm = (): CardForm => ({ monsterId: "", label: "", icon: "", quality: 1, maxStar: STAR_MAX, attrKey: "maxHp" });
const emptyStarForm = (): StarForm => ({ attrValue: 1 });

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

/** 这一星的属性加成短展示：生命 +1 */
function attributeText(attrKey: string, value: number): string {
  return Number.isFinite(value) && value !== 0 ? `${attrLabel(attrKey)} +${value}` : "—";
}

/** 升到 targetStar 的累计加成：把 1..targetStar 每一星的 attrValue 相加（含 1 星持有即享）。 */
function cumulativeValue(rules: MonsterCardStar[], targetStar: number): number {
  return rules.reduce((sum, rule) => rule.targetStar <= targetStar ? sum + (Number(rule.attrValue) || 0) : sum, 0);
}

/**
 * 怪物卡片配置：卡面缩略图、品质筛选、星级规则表格与一键补齐。
 *
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     空数据：EmptyState 完整
 *   filled    有数据：卡片网格（卡面缩略图 / 品质徽章 / 操作）、合成链弹窗与分页齐全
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
  const [levelOpen, setLevelOpen] = useState(false);
  const [levelRows, setLevelRows] = useState<CardLevelThreshold[]>([]);
  const [levelSaving, setLevelSaving] = useState(false);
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

  /** 一键补齐：创建缺失的 1..maxStar 规则（含 1 星持有即享），已配的不动（手改过的配方不覆盖）。 */
  const fillMissingStars = async (card: MonsterCard) => {
    if (!canWrite || !expanded) return;
    const existing = new Set(stars.map((s) => s.targetStar));
    const missing = Array.from({ length: Math.max(0, card.maxStar) }, (_, i) => i + 1)
      .filter((star) => !existing.has(star));
    if (!missing.length) return;
    setStarFilling(true);
    try {
      for (const targetStar of missing) {
        // 按卡片属性类型给缺省：整数键 100、rate 键 1（=1%），与服务端 defaultStarValueOfAttrKey 同源
        const isRate = ["critRate", "critDamage", "defIgnore"].includes(card.attrKey);
        await monsterCardStarsApi.create(card.id, String(targetStar), { attrValue: isRate ? 1 : 100 });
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
    setForm({ monsterId: item.monsterId, label: item.label, icon: item.icon, quality: item.quality, maxStar: item.maxStar, attrKey: item.attrKey as CardAttrKey });
  };
  const closeDialog = () => { setCreating(false); setEditing(null); };

  const submitCard = async () => {
    setSaving(true);
    try {
      const body: CreateMonsterCard & UpdateMonsterCard = {
        monsterId: form.monsterId.trim(), label: form.label.trim(), icon: form.icon.trim(),
        quality: form.quality, maxStar: form.maxStar, attrKey: form.attrKey,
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
    setStarForm({ attrValue: star.attrValue });
  };

  const starValid = Number.isInteger(starForm.attrValue) && starForm.attrValue >= 1;

  const submitStar = async () => {
    if (!expanded || !starEditing || !starValid) return;
    setStarSaving(true);
    try {
      const body = { attrValue: starForm.attrValue };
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

  const openLevelConfig = async () => {
    setLevelOpen(true);
    setLevelRows(await cardLevelsApi.list());
  };

  const saveLevelConfig = async () => {
    setLevelSaving(true);
    try {
      setLevelRows(await cardLevelsApi.update({ rows: levelRows }));
      toastSuccess("卡片升级门槛已保存");
      setLevelOpen(false);
    } finally {
      setLevelSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="怪物卡片"
        description="卡片定义、品质与每星合成规则都在这里配；升级数量用全服统一门槛，玩家持有数量由服务端按门槛自动算星。"
        actions={
          <Button variant="outline" disabled={!canWrite} onClick={() => void openLevelConfig()}>
            统一升级门槛
          </Button>
        }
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

      <div className="flex flex-col gap-3">
        {canWrite ? null : (
          <p className="text-xs text-ink-5">当前角色没有「修改养成配置」权限，卡片只读。</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data?.list.map((item) => (
            <Card
              key={item.id}
              dense
              title={item.label}
              actions={<Badge tone={qualityOf(item.quality).tone as QualityTone}>{qualityOf(item.quality).label}</Badge>}
            >
              <div className="flex items-start gap-3">
                {item.icon ? (
                  <GameIcon path={item.icon} ext="jpg" size={68} alt={item.label} zoomable />
                ) : (
                  <span className="text-xs text-ink-6">未配置卡面</span>
                )}
                <div className="min-w-0 flex-1 space-y-1 text-xs text-ink-4">
                  <p className="truncate font-mono text-ink-5">{item.id}</p>
                  <p>来源：<span className="font-mono">{item.monsterId || "—"}</span></p>
                  <p>最高 <span className="legend-num text-ink-2">{item.maxStar}</span> 星</p>
                  <p>属性：<span className="legend-num text-ink-2">{attrLabel(item.attrKey)}</span>（{item.attrKey}）</p>
                  <p>{formatTime(item.updatedAt)}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={() => toggleExpand(item)}>属性成长</Button>
                <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => openEdit(item)}>编辑</Button>
                <Button variant="danger" className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setRemoving(item)}>删除</Button>
              </div>
            </Card>
          ))}
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState title="还没有配置任何卡片" description="空表 = 没有可收集的卡。点右上角「新建卡片」开始，填来源怪物 id 就能建。" />
        ) : null}
        <Card dense>
          <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
        </Card>
      </div>

      {levelOpen ? (
        <Modal
          open
          title="卡片统一升级门槛"
          hint="1 张 = 1 星；从 2 星起按这里配置的数量自动升级。保存后玩家星级立即按新门槛现算。"
          size="md"
          onClose={() => setLevelOpen(false)}
          footer={
            <>
              <Button variant="outline" disabled={levelSaving} onClick={() => setLevelOpen(false)}>取消</Button>
              <Button loading={levelSaving} disabled={levelSaving || levelRows.length !== STAR_MAX} onClick={() => void saveLevelConfig()}>保存</Button>
            </>
          }
        >
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>星级</th>
                <th className={thClass}>需要持有张数</th>
              </tr>
            </thead>
            <tbody>
              {levelRows.map((row) => (
                <tr key={row.star}>
                  <td className={tdClass}>{row.star} 星</td>
                  <td className={tdClass}>
                    <Input
                      type="number"
                      min={1}
                      value={String(row.requiredCount)}
                      disabled={!canWrite}
                      onChange={(e) => setLevelRows(levelRows.map((item) => item.star === row.star
                        ? { ...item, requiredCount: Math.max(1, Math.floor(Number(e.target.value) || 1)) }
                        : item))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}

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
          <Field label="卡片属性" hint="这张卡随星级成长的属性；缺省生命，可选物攻/魔防/暴击等。改这里全星生效">
            <Select value={form.attrKey} onChange={(e) => setForm({ ...form, attrKey: e.target.value as CardAttrKey })}>
              {ATTRIBUTE_OPTIONS.map((opt) => <option key={opt.key} value={opt.key}>{opt.label}（{opt.key}）</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="品质">
              <Select value={String(form.quality)} onChange={(e) => {
                const quality = Number(e.target.value);
                // 新建时按品质自动带出默认属性（用户仍可在上面「卡片属性」手动改）；
                // 编辑已有卡时只改品质，不推翻运营已选定的属性。
                setForm({ ...form, quality, ...(creating ? { attrKey: QUALITY_ATTR[quality] ?? "maxHp" } : {}) });
              }}>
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
          title={<>属性成长 · {data.list.find((c) => c.id === expanded)?.label}</>}
          hint="升级张数由「统一升级门槛」决定；这里只配每升一星这张卡加多少属性。"
          size="lg"
          onClose={() => { setExpanded(null); setStars([]); }}
        >
          {(() => {
            const card = data.list.find((c) => c.id === expanded)!;
            // #2199：1 星规则放开配置（持有即享的基础加成），表格从 1 星起显示
            const targets = Array.from({ length: Math.max(0, card.maxStar) }, (_, i) => i + 1);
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
                        <th className={thClass}>本星加成</th>
                        <th className={thClass}>累计加成</th>
                        <th className={thClass}>更新时间</th>
                        <th className={`${thClass} text-right`}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {targets.map((star) => {
                        const rule = stars.find((s) => s.targetStar === star);
                        return (
                          <tr key={star} className="transition hover:bg-surface-4/30">
                            <td className={tdClass}>
                              {star === 1
                                ? <Badge tone="jade">持有即享 · 1 星</Badge>
                                : <Badge tone="gold">升 {star} 星</Badge>}
                            </td>
                            <td className={`${tdClass} text-xs text-ink-2`}>{rule ? attributeText(card.attrKey, rule.attrValue) : "—"}</td>
                            <td className={`${tdClass} text-xs text-ink-2`}>{rule ? attributeText(card.attrKey, cumulativeValue(stars, star)) : "—"}</td>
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
          title={`${starEditing.creating ? "新建" : "编辑"} 升 ${starEditing.targetStar} 星属性成长`}
          hint="升级所需张数由全服统一门槛决定；这里只配这一星给这张卡加多少属性。"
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
          <Field
            label="本星加成值"
            hint={`属性由这张卡统一指定（${attrLabel(data?.list.find((c) => c.id === expanded)?.attrKey ?? "maxHp")}），这里只填这一星加多少；生命/回复缺省 100、暴击/暴伤/破甲缺省 1（=1%）`}
          >
            <div className="flex items-center gap-2">
              <Input type="number" value={String(starForm.attrValue)}
                onChange={(e) => setStarForm({ ...starForm, attrValue: Math.floor(Number(e.target.value) || 0) })} />
              <span className="text-xs text-ink-4">点 / 星</span>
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
        description={removingStar
          ? (removingStar.targetStar === 1
              ? "确定删除 1 星的「持有即享」基础加成？删掉后只持有 1 张卡的玩家将不再获得这份属性。"
              : `确定删除升 ${removingStar.targetStar} 星的属性成长规则？删掉后这一星不再加属性。`)
          : undefined}
        confirmText="删除"
        loading={starSaving}
        onCancel={() => setRemovingStar(null)}
        onConfirm={() => void confirmRemoveStar()}
      />
    </>
  );
}
