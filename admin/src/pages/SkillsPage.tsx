import { useCallback, useEffect, useState } from "react";
import {
  formatTime,
  OCCUPATION_LABELS,
  PERMISSION,
  SKILL_ACTION_OPTIONS,
  SKILL_BEHAVIOR_LABELS,
  SKILL_CATEGORY_LABELS,
  SKILL_OWNER_LABELS,
  SKILL_OWNER_OPTIONS,
  SKILL_TARGET_TYPE_LABELS,
  skillsApi,
  skillEffectsApi,
  statusesApi,
} from "../api";
import type { CreateSkill, DamageCoefficient, PageResult, Skill, SkillEffect, Status, UpdateSkill } from "../api";
import { GameIcon } from "../components/GameImage";
import { EffectPlacementWorkbench, describePlacement, type EffectPlacementValue } from "../components/EffectPlacementWorkbench";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { DescriptionField, FormFooter, ProblemList } from "../components/form-bits";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import {
  SKILL_EFFECT_CATEGORY_HINTS,
  SKILL_EFFECT_CATEGORY_LABELS,
  SKILL_EFFECT_CATEGORY_VALUES,
  type SkillEffectCategory,
} from "../../../server/src/common/constants/skill-effect";
// 按等级冷却（#1674）：档数上限 / 单档限界**直引服务端常量**，页面里不另写一份数字 ——
// 两边各写一个的话，「表单放行、落库被 DTO 400」这种漂移永远查不出来
import { SKILL_COOLDOWN_LIMIT, SKILL_COOLDOWN_MAX_LEVELS } from "../../../server/src/common/constants/skill-cooldown";

/**
 * 伤害系数的收益基数（**与服务端 `DAMAGE_BASE_TYPES` 同集合**：
 * `COMBAT_SINGLE_KEYS + COMBAT_RANGE_KEYS` —— 顺序按「八项属性」的习惯排法，
 * 只是下拉框的展示顺序；真正会被结算读取的是技能配置里存下的 baseType 字符串）
 */
const DAMAGE_BASE_OPTIONS = [
  { value: "physicalAttack", label: "物攻" },
  { value: "magicAttack", label: "魔攻" },
  { value: "taoistAttack", label: "道攻" },
  { value: "physicalDefense", label: "物防" },
  { value: "magicDefense", label: "魔防" },
  { value: "taoistDefense", label: "道防" },
  { value: "maxHp", label: "生命上限" },
  { value: "hpRecover", label: "生命恢复" },
] as const;

/** 基数 key → 中文名（配置里可能存了没登记过的 key，原样显示） */
function damageBaseLabel(key: string): string {
  return DAMAGE_BASE_OPTIONS.find((item) => item.value === key)?.label ?? key;
}

/** 伤害系数最多 20 级（下标 = 技能等级 - 1，与服务端 `ArrayMaxSize(20)` 对齐） */
const COEFFICIENT_MAX_LEVELS = 20;

/** 弹窗表单值：数字字段一律以字符串承载（空串 / 非法输入不静默变 0），提交前统一校验 */
interface SkillForm {
  label: string;
  icon: string;
  category: string;
  targetType: string;
  /** 释放行为（#1166）：attack 单体攻击 / status 自身状态 / dash 自身突进 */
  behavior: string;
  action: string;
  effect: string;
  effectOnSelf: boolean;
  /** 施法瞬间特效的挂点（#1652）：工作台拖出来的偏移 / 缩放，0 / 0 / 1 = 居中原始尺寸 */
  effectOffsetX: string;
  effectOffsetY: string;
  effectScale: string;
  /**
   * 技能特效槽位（#1656）：四类各引用一条 `skill_effects` 的 id（字符串 "0" = 未配）
   *
   * 旧 `effect` 那三列仍在表单里（提交时原样带回），但页面只在「旧版特效」折叠区暴露 ——
   * 存量由启动迁移搬进槽位，新配置一律走这四个下拉。状态技能的身上的特效不在这里
   * （#1670）：那是 `statuses.effect`，在状态页配。
   */
  effectAttackId: string;
  effectSkillId: string;
  effectTargetId: string;
  effectAreaId: string;
  cooldown: string;
  /**
   * 按等级的冷却（#1674）：下标 + 1 = 技能等级，整份替换；空数组 = 全等级用 `cooldown` 单值
   *
   * 以字符串承载（与其它数字字段同一口径：空串 / 非法输入不静默变 0）。尾部空行提交时裁掉，
   * 中间留空会被校验拦下 —— 数组按下标取档，中间空一格会让后面的档位整体前移。
   */
  cooldowns: string[];
  mpCost: string;
  distance: string;
  levelReq: string;
  castLockMs: string;
  requireTarget: boolean;
  canAuto: boolean;
  statusId: string;
  /** 职业归属（#603 第十一域）：客户端技能栏按它重建「职业 → 技能 id」 */
  occupation: string;
  /** 击退距离（像素，0 = 不击退）：场上唯一能推动怪物的途径 */
  pushDistance: string;
  /** 撞飞概率（0~1，1 = 必撞；撞飞还要求施法者等级 > 怪物等级） */
  pushChance: string;
  /** 技能自带暴击率（0~1，与角色暴击率相加；#826） */
  critRate: string;
  /** 技能自带暴击倍率（> 1 才生效；0 = 用角色那一份） */
  critDamage: string;
  /** 无视防御比例（0~1，1 = 完全无视） */
  defIgnore: string;
  /** 两段连击的第二段系数（0 = 只有一段；#826 第三批） */
  secondHitRatio: string;
  /** 拉人距离（像素，0 = 不拉；#826 第三批） */
  pullDistance: string;
  description: string;
  coefficients: DamageCoefficient[];
}

/** 由一条技能配置展开成表单 */
function toForm(item: Skill): SkillForm {
  return {
    label: item.label,
    icon: item.icon,
    category: item.category,
    targetType: item.targetType,
    behavior: item.behavior || "attack",
    action: item.action,
    effect: item.effect,
    effectOnSelf: item.effectOnSelf,
    effectOffsetX: String(item.effectOffsetX ?? 0),
    effectOffsetY: String(item.effectOffsetY ?? 0),
    effectScale: String(item.effectScale ?? 1),
    // 槽位（#1656）：接口把 id 展开成完整对象了，这里只取 id 回填下拉
    effectAttackId: String(item.effectAttack?.id ?? 0),
    effectSkillId: String(item.effectSkill?.id ?? 0),
    effectTargetId: String(item.effectTarget?.id ?? 0),
    effectAreaId: String(item.effectArea?.id ?? 0),
    cooldown: String(item.cooldown),
    cooldowns: (item.cooldowns ?? []).map((seconds) => String(seconds)),
    mpCost: String(item.mpCost),
    distance: String(item.distance),
    levelReq: String(item.levelReq),
    castLockMs: String(item.castLockMs),
    requireTarget: item.requireTarget,
    canAuto: item.canAuto,
    statusId: item.statusId,
    occupation: item.occupation,
    pushDistance: String(item.pushDistance),
    pushChance: String(item.pushChance),
    critRate: String(item.critRate),
    critDamage: String(item.critDamage),
    defIgnore: String(item.defIgnore),
    secondHitRatio: String(item.secondHitRatio),
    pullDistance: String(item.pullDistance),
    description: item.description,
    coefficients: item.damageCoefficients.map((entry) => ({ ...entry })),
  };
}

/** 数字字段的校验结果（返回 null = 合法） */
function checkNumber(text: string, options: { min: number; max: number; int?: boolean; name: string }): string | null {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) return `${options.name}必须是数字`;
  if (options.int && !Number.isInteger(value)) return `${options.name}必须是整数`;
  if (value < options.min) return `${options.name}不能小于 ${options.min}`;
  if (value > options.max) return `${options.name}不能大于 ${options.max}`;
  return null;
}

/**
 * 技能配置编辑弹窗（#367）
 *
 * 一次展示**整条技能配置**：表现（图标 / 动作 / 特效）、释放限制（冷却 / 耗蓝 / 距离 /
 * 等级 / 动作锁 / 是否要求目标 / 是否可自动）、结算（伤害系数）与挂载状态。
 * 部分更新只是协议形态，这里按「整份提交」处理 —— 少一个回填字段就会出现
 * 「以为只改了冷却结果把倍率清零」这类事故。
 *
 * 校验分工：跨字段约束（状态型技能必须有状态、主动技能至少一条倍率）在这里做**即时提示**，
 * 权威在服务端（`assertSkillConsistency`：40000）。`owner` / `id` 是行身份，不可改。
 */
/** 技能特效的四个槽位（#1656）：类别就是槽位，键名 = `skills.effect_<类别>_id` */
type SkillEffectSlotKey = SkillEffectCategory;

/** 表单字段名（槽位 → SkillForm 的键） */
const SLOT_FORM_KEYS: Record<SkillEffectSlotKey, "effectAttackId" | "effectSkillId" | "effectTargetId" | "effectAreaId"> = {
  attack: "effectAttackId",
  skill: "effectSkillId",
  target: "effectTargetId",
  area: "effectAreaId",
};

/** 拉一次特效库（两个弹窗共用；页面级缓存，弹窗每次打开不重复打接口） */
let skillEffectCache: SkillEffect[] | null = null;
let skillEffectTask: Promise<SkillEffect[]> | null = null;

function loadSkillEffects(): Promise<SkillEffect[]> {
  if (skillEffectCache) return Promise.resolve(skillEffectCache);
  if (skillEffectTask) return skillEffectTask;
  skillEffectTask = skillEffectsApi
    .list({ page: 1, size: 100, sort: "updatedAt", order: "desc" })
    .then((result) => {
      skillEffectCache = result.list;
      skillEffectTask = null;
      return result.list;
    })
    .catch((error: unknown) => {
      // 失败不缓存：技能特效页刚建完、接口恢复后再打开能选到
      skillEffectTask = null;
      throw error;
    });
  return skillEffectTask;
}

/** 新建 / 编辑完特效后调它，下次打开技能弹窗能选到最新记录 */
export function invalidateSkillEffects(): void {
  skillEffectCache = null;
  skillEffectTask = null;
}

/**
 * 技能页的五个特效下拉（#1656）
 *
 * 选项按类别过滤 —— 每个槽位只列同类记录，避免「把区域特效配进目标槽位」这种一眼看不出的错。
 * 记录本身（资源 / 8 方向偏移 / 播放形态）在「技能特效」页维护，这里只做选择。
 */
function SkillEffectSlots({
  slots,
  onChange,
}: {
  slots: Record<SkillEffectSlotKey, string>;
  onChange: (key: SkillEffectSlotKey, value: string) => void;
}) {
  const [list, setList] = useState<SkillEffect[]>([]);
  useEffect(() => {
    let cancelled = false;
    loadSkillEffects()
      .then((items) => {
        if (!cancelled) setList(items);
      })
      .catch(() => {
        /* 拉不到就只显示「（未配置）」，不影响保存其它字段 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      <span className="mb-2 block text-xs font-medium text-ink-4">
        技能特效（四类各选一条；资源与挂点在「技能特效」页维护）
      </span>
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-3">
        {SKILL_EFFECT_CATEGORY_VALUES.map((key) => {
          const options = list.filter((item) => item.category === key);
          const value = slots[key];
          const known = options.some((item) => String(item.id) === value);
          return (
            <Field
              key={key}
              label={`${SKILL_EFFECT_CATEGORY_LABELS[key]}特效`}
              hint={SKILL_EFFECT_CATEGORY_HINTS[key]}
            >
              <Select value={value} onChange={(event) => onChange(key, event.target.value)}>
                <option value="0">（不配置）</option>
                {options.map((item) => (
                  <option key={item.id} value={String(item.id)}>
                    {item.name}（#{item.id}）
                  </option>
                ))}
                {/* 记录被删 / 列表还没拉到 / 类别被改过：保留原值，避免保存时被悄悄清空 */}
                {value !== "0" && !known ? <option value={value}>#{value}（未在列表中）</option> : null}
              </Select>
            </Field>
          );
        })}
      </div>
    </div>
  );
}

function SkillEditDialog({
  open,
  initial,
  statusOptions,
  onStatusSaved,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  initial: Skill | null;
  /** 可挂载的状态（来自状态表，**两种归属都列**：怪物技能要挂怪物状态） */
  statusOptions: Status[];
  /** 在技能弹窗里改完「身上特效挂点」并保存到状态之后，让页面刷新状态清单 */
  onStatusSaved: () => Promise<void> | void;
  onCancel: () => void;
  onSubmit: (value: UpdateSkill) => Promise<boolean>;
}) {
  const [form, setForm] = useState<SkillForm | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !initial) return;
    setForm(toForm(initial));
    setSubmitting(false);
  }, [open, initial]);

  if (!open || !form || !initial) return null;

  const set = <K extends keyof SkillForm>(key: K, value: SkillForm[K]) => setForm({ ...form, [key]: value });

  /**
   * 切换释放行为（#1166）：带出与分类 / 目标类型的联动 ——
   * status 自动把分类切到状态(2)，dash 自动把目标类型切到区域(0)；
   * 切走的反向不自动改（用户可能只是改一下又改回来，自动改回会丢掉他手调的值），校验提示兜底。
   */
  const setBehavior = (behavior: string) => {
    const next = { ...form, behavior };
    if (behavior === "status") next.category = "2";
    if (behavior === "dash") next.targetType = "0";
    setForm(next);
  };

  const setCoefficient = (index: number, patch: Partial<DamageCoefficient>) => {
    setForm({
      ...form,
      coefficients: form.coefficients.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)),
    });
  };

  /** 改某一级的冷却（#1674）：只动这一格，不重排下标 */
  const setCooldownLevel = (index: number, text: string) => {
    setForm({ ...form, cooldowns: form.cooldowns.map((value, i) => (i === index ? text : value)) });
  };

  /**
   * 提交用的冷却数组：裁掉**尾部**空行（用户点了「加一级」还没填）
   *
   * 中间的空格不能在这里悄悄剔掉 —— 剔掉就是「第 3 级的值变成了第 2 级」，而运营以为自己配了 3 档。
   * 那一种在下面的校验里直接报错拦住。
   */
  const cooldownTiers = (): number[] => {
    const texts = [...form.cooldowns];
    while (texts.length > 0 && texts[texts.length - 1].trim() === "") texts.pop();
    return texts.map((text) => Number(text));
  };

  /** 全部校验项（空数组 = 可提交）；宁可多报一句，也不让服务端 400 打回 */
  const problems: string[] = [];
  if (!form.label.trim()) problems.push("技能名不能为空");
  const numberChecks: (string | null)[] = [
    checkNumber(form.cooldown, { name: "冷却", min: 0, max: SKILL_COOLDOWN_LIMIT }),
    checkNumber(form.mpCost, { name: "耗蓝", min: 0, max: 1_000_000, int: true }),
    checkNumber(form.distance, { name: "施法距离", min: 0, max: 100_000 }),
    checkNumber(form.levelReq, { name: "等级需求", min: 1, max: 200, int: true }),
    checkNumber(form.castLockMs, { name: "动作锁", min: 0, max: 10_000, int: true }),
    checkNumber(form.pushDistance, { name: "击退距离", min: 0, max: 2_000, int: true }),
    checkNumber(form.pushChance, { name: "撞飞概率", min: 0, max: 1 }),
    checkNumber(form.critRate, { name: "暴击率", min: 0, max: 1 }),
    checkNumber(form.critDamage, { name: "暴击倍率", min: 0, max: 10 }),
    checkNumber(form.defIgnore, { name: "无视防御比例", min: 0, max: 1 }),
    checkNumber(form.secondHitRatio, { name: "两段连击系数", min: 0, max: 2 }),
    checkNumber(form.pullDistance, { name: "拉人距离", min: 0, max: 2_000, int: true }),
    // 特效挂点（#1652）：与服务端 EFFECT_PLACEMENT_LIMITS 同口径，先在这里拦
    checkNumber(form.effectOffsetX, { name: "特效水平偏移", min: -2_000, max: 2_000 }),
    checkNumber(form.effectOffsetY, { name: "特效垂直偏移", min: -2_000, max: 2_000 }),
    checkNumber(form.effectScale, { name: "特效缩放", min: 0.1, max: 10 }),
  ];
  for (const message of numberChecks) {
    if (message) problems.push(message);
  }
  if (form.category === "2" && !form.statusId) problems.push("状态型技能必须指定要挂载的状态");
  if (form.category !== "2" && form.coefficients.length === 0) problems.push("主动 / 回复类技能至少要有一条伤害系数");
  // 行为与分类 / 目标类型的联动（#1166；与服务端 assertSkillConsistency 同口径，
  // 这里做即时提示，权威拒绝在服务端 40000）
  if (form.behavior === "status" && form.category !== "2") problems.push("行为是「自身状态」的技能，分类必须是状态");
  if (form.behavior !== "status" && form.category === "2") problems.push("状态型技能（分类 2）的行为必须是「自身状态」");
  if (form.behavior === "dash" && form.targetType !== "0") problems.push("行为是「自身突进」的技能，目标类型必须是区域（服务端按它走「不查目标」的分流）");
  form.coefficients.forEach((entry, index) => {
    if (!entry.baseType) problems.push(`第 ${index + 1} 级的收益基数没选`);
    const message = checkNumber(String(entry.baseTypeRate), { name: `第 ${index + 1} 级的倍率`, min: 0, max: 100 });
    if (message) problems.push(message);
  });
  // 按等级冷却（#1674）：尾部空行提交时裁掉（点多了「加一级」不算错），
  // 但**中间**留空必须拦 —— 数组按下标取档，剔掉中间那格会让后面整体前移，运营以为自己配了 4 档其实只存了 3 档
  if (form.cooldowns.length > SKILL_COOLDOWN_MAX_LEVELS) {
    problems.push(`按等级冷却最多 ${SKILL_COOLDOWN_MAX_LEVELS} 档`);
  }
  const filledCooldowns = form.cooldowns.map((text) => text.trim() !== "");
  const lastFilledCooldown = filledCooldowns.lastIndexOf(true);
  form.cooldowns.forEach((text, index) => {
    if (index > lastFilledCooldown) return;
    if (!filledCooldowns[index]) {
      problems.push(`第 ${index + 1} 级的冷却留空了，但后面还有等级配了值 —— 留空不能当占位（后面的档位会前移），补上数值或删掉这一行`);
      return;
    }
    const message = checkNumber(text, { name: `第 ${index + 1} 级的冷却`, min: 0, max: SKILL_COOLDOWN_LIMIT });
    if (message) problems.push(message);
  });

  const canSubmit = problems.length === 0 && !submitting;

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      label: form.label.trim(),
      icon: form.icon.trim(),
      category: form.category as UpdateSkill["category"],
      targetType: form.targetType as UpdateSkill["targetType"],
      behavior: form.behavior as UpdateSkill["behavior"],
      action: form.action.trim(),
      effect: form.effect.trim(),
      effectOnSelf: form.effectOnSelf,
      effectOffsetX: Number(form.effectOffsetX) || 0,
      effectOffsetY: Number(form.effectOffsetY) || 0,
      effectScale: Number(form.effectScale) > 0 ? Number(form.effectScale) : 1,
      // 技能特效槽位（#1656）：0 = 取消配置；类别不匹配由服务端 400 拦
      effectAttackId: Number(form.effectAttackId) || 0,
      effectSkillId: Number(form.effectSkillId) || 0,
      effectTargetId: Number(form.effectTargetId) || 0,
      effectAreaId: Number(form.effectAreaId) || 0,
      cooldown: Number(form.cooldown),
      cooldowns: cooldownTiers(),
      mpCost: Number(form.mpCost),
      distance: Number(form.distance),
      levelReq: Number(form.levelReq),
      castLockMs: Number(form.castLockMs),
      requireTarget: form.requireTarget,
      canAuto: form.canAuto,
      statusId: form.statusId,
      occupation: form.occupation as UpdateSkill["occupation"],
      pushDistance: Number(form.pushDistance),
      pushChance: Number(form.pushChance),
      critRate: Number(form.critRate),
      critDamage: Number(form.critDamage),
      defIgnore: Number(form.defIgnore),
      secondHitRatio: Number(form.secondHitRatio),
      pullDistance: Number(form.pullDistance),
      description: form.description.trim(),
      damageCoefficients: form.coefficients.map((entry) => ({ baseType: entry.baseType, baseTypeRate: entry.baseTypeRate })),
    });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title={
        <>
          编辑技能 · {initial.id}
          <span className="ml-2 text-xs font-normal text-ink-5">
            {SKILL_OWNER_LABELS[initial.owner] ?? initial.owner}归属
          </span>
        </>
      }
      hint={
        <>
          归属与 id 是行身份，不可改。保存后随配置快照下发客户端，实时进程最多 1 秒后用新值
          （角色技能由本机施法读，怪物技能由服务端 AI 释放读）。
        </>
      }
      size="lg"
      /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <FormFooter submitting={submitting} canSubmit={canSubmit} onCancel={onCancel} onSubmit={() => void submit()} />
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="技能名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="分类" hint="决定释放后做什么">
          <Select value={form.category} onChange={(event) => set("category", event.target.value)}>
            {Object.entries(SKILL_CATEGORY_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="目标类型">
          <Select value={form.targetType} onChange={(event) => set("targetType", event.target.value)}>
            {Object.entries(SKILL_TARGET_TYPE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="释放行为"
          hint="客户端「释放后做什么」的分发依据（#1166）：突进要目标类型为区域、状态要分类为状态，切换时自动带出"
        >
          <Select value={form.behavior} onChange={(event) => setBehavior(event.target.value)}>
            {Object.entries(SKILL_BEHAVIOR_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="职业归属" hint="决定它出现在哪个职业的技能栏里（全职业 = 三栏都有）">
          <Select value={form.occupation} onChange={(event) => set("occupation", event.target.value)}>
            {Object.entries(OCCUPATION_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <IconField
          label="图标路径"
          hint="resources 相对路径，不含扩展名；空 = 不显示"
          rootDir="skill/icon"
          placeholder="skill/icon/1001"
          value={form.icon}
          onChange={(path) => set("icon", path)}
        />
        <Field label="施法动作" hint="客户端动画动作键（#1166 起下拉选择，配错键 = 不播动画）；空 = 不播动作。怪物技能（#1251）客户端统一播 attack 段，本字段不参与怪物演出">
          <Select value={form.action} onChange={(event) => set("action", event.target.value)}>
            {SKILL_ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            {/* 配置里存了下拉之外的动作键（老数据 / 手工导的行）：保留原值，避免保存时被悄悄清空 */}
            {form.action && !SKILL_ACTION_OPTIONS.some((item) => item.value === form.action) ? (
              <option value={form.action}>{form.action}（未登记的动作键）</option>
            ) : null}
          </Select>
        </Field>
        <Field label="挂载状态" hint="释放成功后给自身挂的状态；状态型技能必填">
          <Select value={form.statusId} onChange={(event) => set("statusId", event.target.value)}>
            <option value="">（不挂状态）</option>
            {statusOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id} · {item.label}
              </option>
            ))}
            {/* 配置里引用了不在列表里的状态（跨归属 / 已被清理）：保留原值，避免保存时被悄悄清空 */}
            {form.statusId && !statusOptions.some((item) => item.id === form.statusId) ? (
              <option value={form.statusId}>{form.statusId}（未在状态表中）</option>
            ) : null}
          </Select>
        </Field>
      </div>
      <SkillEffectSlots
        slots={{
          attack: form.effectAttackId,
          skill: form.effectSkillId,
          target: form.effectTargetId,
          area: form.effectAreaId,
        }}
        onChange={(key, value) => set(SLOT_FORM_KEYS[key], value)}
      />
      {/*
        旧版单特效（#1652）：列还在库里，客户端在四槽位全空时回落到它。
        存量已由启动迁移搬进槽位，这里折叠起来只给「迁移漏了 / 要对照老配置」时看。
      */}
      <details className="rounded-xl border border-line bg-surface-0/30 p-4">
        <summary className="cursor-pointer text-xs font-medium text-ink-4">旧版特效（兼容存量，新配置请用上面的四个槽位）</summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <IconField
              label="旧版技能特效"
              hint="#1656 之前的单特效字段；客户端在四个槽位全空时才回落它"
              mode="atlas"
              rootDir="effect/skill"
              placeholder="effect/skill/1001"
              value={form.effect}
              onChange={(path) => set("effect", path)}
            />
            <Field label="旧版特效挂载位置">
              <label className="mt-2 flex items-center gap-2 text-xs text-ink-3">
                <input type="checkbox" checked={form.effectOnSelf} onChange={(event) => set("effectOnSelf", event.target.checked)} />
                特效播在自己身上
              </label>
            </Field>
          </div>
          <SkillEffectPlacement form={form} setForm={setForm} statusOptions={statusOptions} onStatusSaved={onStatusSaved} />
        </div>
      </details>
      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">释放限制（动作锁同时锁移动与再次出手）</span>
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-3">
          <Field label="冷却（秒）" hint="0 = 不限制；下面的「按等级冷却」非空时以那张表为准，这里只在表空时生效">
            <Input type="number" min={0} step={0.1} value={form.cooldown} onChange={(event) => set("cooldown", event.target.value)} />
          </Field>
          <Field label="耗蓝" hint="0 = 不消耗">
            <Input type="number" min={0} value={form.mpCost} onChange={(event) => set("mpCost", event.target.value)} />
          </Field>
          <Field label="施法距离" hint="0 = 不限">
            <Input type="number" min={0} value={form.distance} onChange={(event) => set("distance", event.target.value)} />
          </Field>
          <Field label="等级需求">
            <Input type="number" min={1} value={form.levelReq} onChange={(event) => set("levelReq", event.target.value)} />
          </Field>
          <Field label="动作锁（毫秒）" hint="0 = 跟动画时长走">
            <Input type="number" min={0} value={form.castLockMs} onChange={(event) => set("castLockMs", event.target.value)} />
          </Field>
          <Field label="击退距离（像素）" hint="0 = 不击退；只对单体技能生效，是场上唯一能推动怪物的途径">
            <Input
              type="number"
              min={0}
              value={form.pushDistance}
              onChange={(event) => set("pushDistance", event.target.value)}
            />
          </Field>
          <Field label="撞飞概率" hint="0~1（0.65 = 65%）；还要满足「施法者等级 > 怪物等级」才会真的撞飞">
            <Input
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={form.pushChance}
              onChange={(event) => set("pushChance", event.target.value)}
            />
          </Field>
          <Field label="暴击率" hint="0~1（0.15 = 15%）；与角色基础暴击率**相加**，不是替换">
            <Input
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={form.critRate}
              onChange={(event) => set("critRate", event.target.value)}
            />
          </Field>
          <Field label="暴击倍率" hint="> 1 才生效（如 2 = 双倍）；留 0 = 用角色那一份（出厂 1.5）">
            <Input
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={form.critDamage}
              onChange={(event) => set("critDamage", event.target.value)}
            />
          </Field>
          <Field label="无视防御比例" hint="0~1（1 = 完全无视目标防御）；只影响这一发">
            <Input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={form.defIgnore}
              onChange={(event) => set("defIgnore", event.target.value)}
            />
          </Field>
          <Field label="两段连击系数" hint="0 = 只有一段；0.5 = 第一段伤害的一半再打一次。第二段不单独掷区间、不单独判暴击，第一段打死就不补">
            <Input
              type="number"
              min={0}
              max={2}
              step={0.05}
              value={form.secondHitRatio}
              onChange={(event) => set("secondHitRatio", event.target.value)}
            />
          </Field>
          <Field label="拉人距离（像素）" hint="0 = 不拉；把目标朝施法者拽回来这么多，贴到 40px 就停。与击退互斥（击退优先）">
            <Input
              type="number"
              min={0}
              value={form.pullDistance}
              onChange={(event) => set("pullDistance", event.target.value)}
            />
          </Field>
          <div className="flex flex-col justify-center gap-2">
            <label className="flex items-center gap-2 text-xs text-ink-3">
              <input type="checkbox" checked={form.requireTarget} onChange={(event) => set("requireTarget", event.target.checked)} />
              要求有合法目标
            </label>
            <label className="flex items-center gap-2 text-xs text-ink-3">
              <input type="checkbox" checked={form.effectOnSelf} onChange={(event) => set("effectOnSelf", event.target.checked)} />
              特效播在自己身上
            </label>
            <label className="flex items-center gap-2 text-xs text-ink-3">
              <input type="checkbox" checked={form.canAuto} onChange={(event) => set("canAuto", event.target.checked)} />
              可被自动战斗释放
            </label>
          </div>
        </div>
      </div>
      {/*
        按等级冷却（#1674）：与「伤害系数」同一套下标口径（第 N 行 = 第 N 级），整份替换。
        整表空 = 全等级用上面的单值（存量行零迁移）；非空则**以表为准**，等级超出长度取最后一档。
      */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-ink-4">
            按等级冷却（下标 = 技能等级 - 1，整份替换；整表空 = 全等级用上面的单值）
          </span>
          <Button
            variant="outline"
            className="px-2.5 py-1 text-xs"
            disabled={form.cooldowns.length >= SKILL_COOLDOWN_MAX_LEVELS}
            // 新档默认复制上面的单值（改哪级就填哪级，没改的档行为与原来一致）
            onClick={() => set("cooldowns", [...form.cooldowns, form.cooldown])}
          >
            加一级
          </Button>
        </div>
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-4">
          {form.cooldowns.length === 0 ? (
            <p className="text-xs text-ink-5">
              没配按等级冷却：所有技能等级都用 {form.cooldown.trim() === "" ? "—" : form.cooldown} 秒。
              想让「练得越高冷却越短」就在这里加档 —— 第 1 行就是 1 级，最多 {SKILL_COOLDOWN_MAX_LEVELS} 档。
            </p>
          ) : null}
          {form.cooldowns.map((text, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-xs text-ink-5">Lv.{index + 1}</span>
              <div className="w-24">
                <Input
                  type="number"
                  min={0}
                  step={0.1}
                  aria-label={`第 ${index + 1} 级冷却`}
                  value={text}
                  onChange={(event) => setCooldownLevel(index, event.target.value)}
                />
              </div>
              <span className="text-xs text-ink-6">秒</span>
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs text-ember-hi"
                onClick={() => set("cooldowns", form.cooldowns.filter((_, i) => i !== index))}
              >
                删除
              </Button>
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-ink-4">伤害系数（下标 = 技能等级 - 1，整份替换）</span>
          <Button
            variant="outline"
            className="px-2.5 py-1 text-xs"
            disabled={form.coefficients.length >= COEFFICIENT_MAX_LEVELS}
            onClick={() => set("coefficients", [...form.coefficients, { baseType: "physicalAttack", baseTypeRate: 1 }])}
          >
            加一级
          </Button>
        </div>
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-4">
          {form.coefficients.length === 0 ? (
            <p className="text-xs text-ink-5">没有配置倍率：状态型技能可以为空，主动 / 回复类技能至少一条。</p>
          ) : null}
          {form.coefficients.map((entry, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-xs text-ink-5">Lv.{index + 1}</span>
              <div className="w-32">
                <Select
                  value={entry.baseType}
                  onChange={(event) => setCoefficient(index, { baseType: event.target.value })}
                >
                  {DAMAGE_BASE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </div>
              <span className="text-xs text-ink-6">×</span>
              <div className="w-24">
                <Input
                  type="number"
                  min={0}
                  step={0.05}
                  aria-label={`第 ${index + 1} 级倍率`}
                  value={entry.baseTypeRate}
                  onChange={(event) => setCoefficient(index, { baseTypeRate: Number(event.target.value) || 0 })}
                />
              </div>
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs text-ember-hi"
                onClick={() => set("coefficients", form.coefficients.filter((_, i) => i !== index))}
              >
                删除
              </Button>
            </div>
          ))}
        </div>
      </div>
      <DescriptionField value={form.description} onChange={(value) => set("description", value)} />
      <ProblemList problems={problems} />
    </Modal>
  );
}

/**
 * 特效挂点（#1652）：**施法瞬间特效**（本技能）与**身上持续特效**（挂载的那个状态）分开摆
 *
 * 两层特效在客户端是两套代码播的 —— `EffectManager` 播技能的 `effect`（一次性），
 * `StatusManager` 播状态的 `effect`（循环 / 停尾帧）。管理端以前只看得见前者，
 * 于是出现「技能特效是空的，游戏里护体神盾却有一圈光」这种对不上的现象。
 *
 * 这里：
 * - 技能特效 → 直接编辑本行（随技能一起保存）；
 * - 身上特效 → **只读预览 + 独立保存**（写的是状态那一行，不跟着技能保存 —— 同一个状态可能被
 *   多个技能挂载，跟着技能存会各存各的）。
 */
function SkillEffectPlacement({
  form,
  setForm,
  statusOptions,
  onStatusSaved,
}: {
  form: SkillForm;
  setForm: (next: SkillForm) => void;
  statusOptions: Status[];
  onStatusSaved: () => Promise<void> | void;
}) {
  const status = statusOptions.find((item) => item.id === form.statusId) ?? null;
  const statusValue: EffectPlacementValue = {
    x: Number(status?.effectOffsetX) || 0,
    y: Number(status?.effectOffsetY) || 0,
    scale: Number(status?.effectScale) > 0 ? Number(status?.effectScale) : 1,
  };
  const [draft, setDraft] = useState<EffectPlacementValue>(statusValue);
  const [saving, setSaving] = useState(false);
  // 换了状态 / 状态被重新拉到：草稿回到库里的值（未保存的改动会被覆盖，这是有意的 —— 切状态就是换对象）
  useEffect(() => {
    setDraft({
      x: Number(status?.effectOffsetX) || 0,
      y: Number(status?.effectOffsetY) || 0,
      scale: Number(status?.effectScale) > 0 ? Number(status?.effectScale) : 1,
    });
  }, [status?.id, status?.effectOffsetX, status?.effectOffsetY, status?.effectScale]);
  const dirty = draft.x !== statusValue.x || draft.y !== statusValue.y || draft.scale !== statusValue.scale;

  const skillValue: EffectPlacementValue = {
    x: Number(form.effectOffsetX) || 0,
    y: Number(form.effectOffsetY) || 0,
    scale: Number(form.effectScale) > 0 ? Number(form.effectScale) : 1,
  };
  const setSkillValue = (next: EffectPlacementValue) =>
    setForm({ ...form, effectOffsetX: String(next.x), effectOffsetY: String(next.y), effectScale: String(next.scale) });

  const saveStatus = async () => {
    if (!status) return;
    setSaving(true);
    try {
      await statusesApi.update(status.id, { effectOffsetX: draft.x, effectOffsetY: draft.y, effectScale: draft.scale });
      toastSuccess(`状态「${status.label}」的身上特效挂点已保存`);
      await onStatusSaved();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <span className="mb-2 block text-xs font-medium text-ink-4">特效挂点（拖特效对到人物身上；蓝十字 = 角色脚底）</span>
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-0/40 p-4">
        <div>
          <p className="mb-2 text-xs text-ink-3">
            施法瞬间特效 · <span className="text-ink-5">随本技能保存</span>
            {form.effect.trim() ? <span className="ml-2 text-ink-5">{describePlacement(skillValue)}</span> : null}
          </p>
          {form.effect.trim() ? (
            <EffectPlacementWorkbench
              atlas={form.effect.trim()}
              value={skillValue}
              onChange={setSkillValue}
              holdLast={false}
              hint="挂在施法者（或目标）身上播一次；这里循环播是为了看全貌。人物是战士朝下站立，仅作尺寸对照。"
            />
          ) : (
            <p className="text-xs text-ink-5">
              这条技能没有施法瞬间特效。若游戏里放技能能看到光效，那是下面「身上持续特效」在播。
            </p>
          )}
        </div>
        {status ? (
          <div className="border-t border-line pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-3">
                身上持续特效 · 状态 <span className="text-ink-2">{status.id} {status.label}</span>
                <span className="ml-2 text-ink-5">（挂在状态行上，改它要单独保存）</span>
              </p>
              <Button variant="ghost" disabled={!dirty || saving} onClick={() => void saveStatus()}>
                {saving ? "保存中…" : dirty ? `保存到状态 ${status.id}` : "已保存"}
              </Button>
            </div>
            {status.effect ? (
              <EffectPlacementWorkbench
                atlas={status.effect}
                value={draft}
                onChange={setDraft}
                holdLast={status.effectHoldLast}
                hint="状态身上特效：客户端跟着角色走并循环播放（勾了「停尾帧」的播一遍停住）。同一个状态被多个技能挂载时共用这一份挂点。"
              />
            ) : (
              <p className="text-xs text-ink-5">这个状态没有配身上特效（只显示图标）。</p>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 新建表单的初值（建行其余的默认值由服务端补：分类 0 / 目标 1 / 行为 attack / 等级 1 / 其余 0） */
function emptyCreateForm() {
  return {
    id: "9004",
    label: "",
    icon: "",
    category: "0",
    targetType: "1",
    behavior: "attack",
    action: "attack",
    // 新行一律走四槽位（#1656）：旧版单特效留空，客户端在四槽位全空时才回落到它；
    // 状态特效在状态页配（#1670）
    effect: "",
    effectAttackId: "0",
    effectSkillId: "0",
    effectTargetId: "0",
    effectAreaId: "0",
    cooldown: "8",
    distance: "80",
    castLockMs: "800",
    statusId: "",
    rate: "1.5",
  };
}

/**
 * 新建怪物技能（#372）
 *
 * 只开放必要字段（建行默认值由服务端补），建出来之后进「编辑」细调。
 * `id` 限 9000~9999 —— 与 DTO 的 `Matches(/^9\d{3}$/)` 同一口径：角色技能不允许从后台造。
 */
function SkillCreateDialog({
  open,
  statusOptions,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  statusOptions: Status[];
  onCancel: () => void;
  onSubmit: (value: CreateSkill) => Promise<boolean>;
}) {
  const [form, setForm] = useState(emptyCreateForm);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(emptyCreateForm());
    setSubmitting(false);
  }, [open]);

  if (!open) return null;

  const set = <K extends keyof ReturnType<typeof emptyCreateForm>>(key: K, value: string) => setForm({ ...form, [key]: value });

  /** 切换释放行为（#1166）：与编辑弹窗同一联动 —— status 带出分类 2，dash 带出目标类型 0 */
  const setBehavior = (behavior: string) => {
    const next = { ...form, behavior };
    if (behavior === "status") next.category = "2";
    if (behavior === "dash") next.targetType = "0";
    setForm(next);
  };

  const problems: string[] = [];
  if (!/^9\d{3}$/.test(form.id.trim())) problems.push("id 必须是 9000~9999 的四位数字（怪物技能段）");
  if (!form.label.trim()) problems.push("技能名不能为空");
  const stateful = form.category === "2";
  if (stateful && !form.statusId) problems.push("状态型技能必须指定要挂载的状态");
  // 行为联动校验（#1166）：与服务端 assertSkillConsistency 同口径
  if (form.behavior === "status" && form.category !== "2") problems.push("行为是「自身状态」的技能，分类必须是状态");
  if (form.behavior !== "status" && form.category === "2") problems.push("状态型技能（分类 2）的行为必须是「自身状态」");
  if (form.behavior === "dash" && form.targetType !== "0") problems.push("行为是「自身突进」的技能，目标类型必须是区域");
  for (const message of [
    checkNumber(form.cooldown, { name: "冷却", min: 0, max: SKILL_COOLDOWN_LIMIT }),
    checkNumber(form.distance, { name: "施法距离", min: 0, max: 100_000 }),
    checkNumber(form.castLockMs, { name: "动作锁", min: 0, max: 10_000, int: true }),
    stateful ? null : checkNumber(form.rate, { name: "倍率", min: 0, max: 100 }),
  ]) {
    if (message) problems.push(message);
  }

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      id: form.id.trim(),
      owner: "monster",
      label: form.label.trim(),
      icon: form.icon.trim(),
      category: form.category as CreateSkill["category"],
      targetType: form.targetType as CreateSkill["targetType"],
      behavior: form.behavior as CreateSkill["behavior"],
      action: form.action.trim(),
      effect: form.effect.trim(),
      effectOnSelf: stateful,
      cooldown: Number(form.cooldown),
      distance: Number(form.distance),
      castLockMs: Number(form.castLockMs),
      statusId: form.statusId,
      requireTarget: !stateful,
      // 四个特效槽位（#1656）：0 = 不配置
      effectAttackId: Number(form.effectAttackId),
      effectSkillId: Number(form.effectSkillId),
      effectTargetId: Number(form.effectTargetId),
      effectAreaId: Number(form.effectAreaId),
      // 状态型不配倍率（服务端 assertSkillConsistency 也只要求主动技能有倍率）
      damageCoefficients: stateful ? [] : [{ baseType: "physicalAttack", baseTypeRate: Number(form.rate) }],
    });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title="新增怪物技能"
      hint={
        <>
          只能建怪物技能（9000 段）：角色技能的 id 被技能栏 / 快捷键 / 角色存档引用，清单固定在客户端配置里。
          建完要去「怪物配置」把它挂到具体的怪，服务端 AI 才会释放。
        </>
      }
      size="md"
      /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <FormFooter
          submitting={submitting}
          canSubmit={problems.length === 0 && !submitting}
          onCancel={onCancel}
          onSubmit={() => void submit()}
          label="创建"
        />
      }
    >
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="id" hint="9000~9999">
          <Input value={form.id} onChange={(event) => set("id", event.target.value)} />
        </Field>
        <Field label="技能名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="分类" hint="释放后做什么">
          <Select value={form.category} onChange={(event) => set("category", event.target.value)}>
            {Object.entries(SKILL_CATEGORY_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="目标类型">
          <Select value={form.targetType} onChange={(event) => set("targetType", event.target.value)}>
            {Object.entries(SKILL_TARGET_TYPE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="释放行为" hint="#1166：突进带出区域目标、状态带出状态分类">
          <Select value={form.behavior} onChange={(event) => setBehavior(event.target.value)}>
            {Object.entries(SKILL_BEHAVIOR_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <IconField
          label="图标"
          hint="空 = 不显示；建完也能在编辑弹窗里改"
          rootDir="skill/icon"
          placeholder="skill/icon/1001"
          value={form.icon}
          onChange={(path) => set("icon", path)}
        />
        <Field label="施法动作" hint="客户端动画动作键（下拉选择）；空 = 不播动作。怪物技能（#1251）客户端统一播 attack 段，本字段不参与怪物演出">
          <Select value={form.action} onChange={(event) => set("action", event.target.value)}>
            {SKILL_ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="冷却（秒）">
          <Input value={form.cooldown} onChange={(event) => set("cooldown", event.target.value)} />
        </Field>
        <Field label="施法距离" hint="状态型忽略距离">
          <Input value={form.distance} onChange={(event) => set("distance", event.target.value)} />
        </Field>
        <Field label="动作锁（毫秒）" hint="0 = 跟动画">
          <Input value={form.castLockMs} onChange={(event) => set("castLockMs", event.target.value)} />
        </Field>
        <Field label="挂载状态" hint="状态型必填">
          <Select value={form.statusId} onChange={(event) => set("statusId", event.target.value)}>
            <option value="">（不挂状态）</option>
            {statusOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id} · {item.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="等级 1 倍率" hint="仅伤害型要填；状态型留空">
          <Input value={form.rate} onChange={(event) => set("rate", event.target.value)} disabled={stateful} />
        </Field>
      </div>
      {/* 特效资源与 8 方向偏移在「技能特效」页维护，这里只选（#1656） */}
      <div className="mt-4">
        <SkillEffectSlots
          slots={{
            attack: form.effectAttackId,
            skill: form.effectSkillId,
            target: form.effectTargetId,
            area: form.effectAreaId,
          }}
          onChange={(key, value) => set(SLOT_FORM_KEYS[key], value)}
        />
      </div>
      <ProblemList problems={problems} tone="warn" />
    </Modal>
  );
}

/**
 * 技能配置管理（#367 / #372，养成配置第九页）
 *
 * **角色与怪物同一张表**（`owner` 区分）：技能对两边完全同构 —— 一个动作 + 一套倍率，
 * 或一段状态；分表只会让「同一个技能既给人又给怪」变成复制两份并必然漂移。
 *
 * 两种纪律（#372 起）：
 * - **角色技能**：只有「编辑」—— id 被技能栏 / 快捷键 / 角色存档引用，行清单固定；
 * - **怪物技能**：可「新建」「删除」—— 怪物技能随玩法加，id 限 9000 段；
 *   删被怪物挂载引用中的技能会被服务端拒绝（先去怪物页解绑）。
 * 写操作要 `gameConfig:write`。
 */
export function SkillsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", owner: "" });
  const [query, setQuery] = useState({ keyword: "", owner: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Skill> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Skill | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** 新建弹窗（只建怪物技能） */
  const [creating, setCreating] = useState(false);
  /** 删除中的技能 id（行内按钮 loading，防重复点） */
  const [removingId, setRemovingId] = useState<string | null>(null);
  /** 可挂载的状态清单（挂载状态下拉用；状态数量很少，一次拉满） */
  const [statusOptions, setStatusOptions] = useState<Status[]>([]);

  /** 拉状态清单（挂载状态下拉 + 身上特效挂点预览用） */
  const reloadStatuses = useCallback(async () => {
    try {
      const result = await statusesApi.list({ page: 1, size: 100 });
      setStatusOptions(result.list);
    } catch {
      /* 挂载状态下拉拉不到不影响主流程：编辑时保留原值即可 */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await skillsApi.list({ page, size, keyword: query.keyword || undefined, owner: (query.owner || undefined) as "role" | "monster" | undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void reloadStatuses();
    // 只在挂载时拉一次；弹窗里改完状态挂点会显式再拉（reloadStatuses）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draft.keyword.trim(), owner: draft.owner });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", owner: "" });
    setPage(1);
    setQuery({ keyword: "", owner: "" });
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const submitDialog = async (value: UpdateSkill): Promise<boolean> => {
    if (!editing) return false;
    try {
      await skillsApi.update(editing.id, value);
      toastSuccess(`技能「${value.label ?? editing.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /** 新建怪物技能：成功后就地翻到第 1 页（新 id 未必落在当前页的第几条） */
  const submitCreate = async (value: CreateSkill): Promise<boolean> => {
    try {
      const created = await skillsApi.create(value);
      toastSuccess(`已新增怪物技能「${created.label}」，去「怪物配置」挂到具体的怪才会释放`);
      setCreating(false);
      setPage(1);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /**
   * 删除怪物技能
   *
   * 两种拒绝由服务端给出（角色技能不可删 / 被怪物挂载引用中不可删），
   * 这里只做一次二次确认 —— 删掉后客户端快照里就没了，怪物挂载会成为悬空引用。
   */
  const removeSkill = async (item: Skill) => {
    if (!window.confirm(`确定删除技能「${item.label}」（${item.id}）？被怪物挂载引用中的技能会被拒绝，需先在「怪物配置」解绑。`)) return;
    setRemovingId(item.id);
    try {
      await skillsApi.remove(item.id);
      toastSuccess(`技能「${item.label}」已删除`);
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="技能配置"
        description={<>角色与怪物同一张表（归属区分）。角色技能只可编辑；怪物技能（9000 段）可新增 / 删除，
            新建后要在「怪物配置」里挂到具体的怪才会被释放。保存后随配置快照下发客户端 ——
            动作锁同时锁移动与再次出手，状态型技能必须指定要挂载的状态。</>}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="id / 技能名">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Field width="w-36" label="归属">
              <Select value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })}>
                <option value="">全部</option>
                {SKILL_OWNER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          <Button onClick={submitSearch}>查询</Button>
          <Button variant="outline" onClick={resetSearch}>
            重置
          </Button>
        </div>
      </Card>

      <Card
        title="技能列表"
        actions={
          <>
            {loading ? <Spinner /> : null}
            <Button className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setCreating(true)}>
              新增怪物技能
            </Button>
          </>
        }
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>技能名</th>
                <th className={thClass}>归属</th>
                <th className={thClass}>分类</th>
                <th className={thClass}>职业</th>
                <th className={thClass}>目标</th>
                <th className={thClass}>行为</th>
                <th className={thClass}>消耗</th>
                <th className={thClass}>倍率</th>
                <th className={thClass}>动作锁</th>
                <th className={thClass}>挂载状态</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                const first = item.damageCoefficients[0];
                return (
                  <tr key={item.id} className="transition hover:bg-surface-4/30">
                    <td className={tdClass}>
                      <GameIcon path={item.icon} alt={item.label} />
                    </td>
                    <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                    <td className={`${tdClass} font-medium text-ink-1`}>{item.label}</td>
                    <td className={tdClass}>
                      <Badge tone={item.owner === "monster" ? "warn" : "gold"}>{SKILL_OWNER_LABELS[item.owner] ?? item.owner}</Badge>
                    </td>
                    <td className={tdClass}>{SKILL_CATEGORY_LABELS[item.category] ?? item.category}</td>
                    <td className={tdClass}>{OCCUPATION_LABELS[item.occupation] ?? item.occupation}</td>
                    <td className={tdClass}>{SKILL_TARGET_TYPE_LABELS[item.targetType] ?? item.targetType}</td>
                    <td className={tdClass}>{SKILL_BEHAVIOR_LABELS[item.behavior] ?? item.behavior}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      冷却 {item.cooldown}s · 蓝 {item.mpCost}
                      {item.cooldowns.length > 0
                        ? ` · 逐级 ${item.cooldowns.length} 档 ${item.cooldowns[0]}→${item.cooldowns[item.cooldowns.length - 1]}s`
                        : ""}
                      {item.distance > 0 ? ` · 距离 ${item.distance}` : ""}
                      {item.pushDistance > 0 ? ` · 击退 ${item.pushDistance}` : ""}
                      {item.pullDistance > 0 ? ` · 拉人 ${item.pullDistance}` : ""}
                      {item.secondHitRatio > 0 ? ` · 两段 ×${item.secondHitRatio}` : ""}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      {first ? `${damageBaseLabel(first.baseType)}×${first.baseTypeRate}（共 ${item.damageCoefficients.length} 级）` : "—"}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{item.castLockMs > 0 ? `${item.castLockMs}ms` : "跟动画"}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      {item.statusId ? item.statusId : <span className="text-ink-6">（不挂）</span>}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                    <td className={`${tdClass} text-right`}>
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          className="px-2.5 py-1 text-xs"
                          disabled={!canWrite}
                          onClick={() => {
                            setEditing(item);
                            setDialogOpen(true);
                          }}
                        >
                          编辑
                        </Button>
                        {/* 角色技能的行清单固定（被技能栏 / 快捷键 / 存档引用），不给删除入口 */}
                        {item.owner === "monster" ? (
                          <Button
                            variant="ghost"
                            className="px-2.5 py-1 text-xs text-ember-hi"
                            disabled={!canWrite || removingId === item.id}
                            loading={removingId === item.id}
                            onClick={() => void removeSkill(item)}
                          >
                            删除
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的技能" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <SkillEditDialog
        open={dialogOpen}
        initial={editing}
        statusOptions={statusOptions}
        onStatusSaved={reloadStatuses}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      <SkillCreateDialog
        open={creating}
        statusOptions={statusOptions}
        onCancel={() => setCreating(false)}
        onSubmit={submitCreate}
      />
    </div>
  );
}
