import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  equipmentBorderApi,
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
  statusesApi,
} from "../api";
import type { AppearanceItem, CreateSkill, DamageCoefficient, PageResult, Skill, Status, UpdateSkill } from "../api";
import { GameIcon } from "../components/GameImage";
import { AudioField } from "../components/AudioField";
import { effectAssociationLoader, resolveEffectById } from "../components/effect-library";
import { AreaSkillPreview } from "../components/AreaSkillPreview";
import { AssociationField } from "../components/entity/AssociationPicker";
import { appearanceOptions } from "../components/entity/catalog";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { FilterBar } from "../components/FilterBar";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { DescriptionField, FormFooter, ProblemList } from "../components/form-bits";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";
// 按等级冷却（#1674）：档数上限 / 单档限界**直引服务端常量**，页面里不另写一份数字 ——
// 两边各写一个的话，「表单放行、落库被 DTO 400」这种漂移永远查不出来
import { SKILL_COOLDOWN_LIMIT, SKILL_COOLDOWN_MAX_LEVELS } from "../../../server/src/common/constants/skill-cooldown";
import { SKILL_MP_COST_LIMIT, SKILL_MP_COST_MAX_LEVELS } from "../../../server/src/common/constants/skill-mp-cost";
// 按等级动作速度（#2389）：与服务端 skill-action-speed 同一份档数上限 / 单档限界
import { SKILL_ACTION_SPEED_LIMIT, SKILL_ACTION_SPEED_MAX_LEVELS } from "../../../server/src/common/constants/skill-action-speed";
// 按等级升级等级条件（2026-12-26）：与服务端同一份档数上限 / 单档限界
import {
  SKILL_UPGRADE_LEVEL_REQ_MAX,
  SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS,
} from "../../../server/src/common/constants/skill-upgrade-level-req";
// id 段位规则（#1696）：与接口 400 用同一份正则与同一句提示 —— 表单放行、落库被拒的漂移
// 比「两边都拦」更难查
import { idRuleText, ownerOfConfigId } from "../../../server/src/common/constants/config-id";
// 释放音效的路径判据（#1767）：与「音效配置」页共用同一份页面预检，别在两处各写一遍
import { audioFileProblem } from "./audioSettings/assets";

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

/** 筛选用的「是 / 否」下拉；空串 = 不限 */
const YES_NO_OPTIONS = [
  { value: "", label: "全部" },
  { value: "1", label: "是" },
  { value: "0", label: "否" },
] as const;

/** 技能特殊效果的简短摘要（只显示真正配了值的项） */
function specialSummary(item: Skill): string {
  const parts: string[] = [];
  if ((Number(item.pushDistance) || 0) > 0) parts.push(`击退 ${item.pushDistance}`);
  if ((Number(item.pullDistance) || 0) > 0) parts.push(`拉人 ${item.pullDistance}`);
  if ((Number(item.critRate) || 0) > 0 || (Number(item.critDamage) || 0) > 0) {
    parts.push(`暴击 ${((Number(item.critRate) || 0) * 100).toFixed(0)}% / ×${item.critDamage || 1.5}`);
  }
  if ((Number(item.defIgnore) || 0) > 0) parts.push(`破防 ${((Number(item.defIgnore) || 0) * 100).toFixed(0)}%`);
  if ((Number(item.secondHitRatio) || 0) > 0) parts.push(`二段 ×${item.secondHitRatio}`);
  return parts.join(" · ") || "—";
}

/** 倍率阶梯摘要：首档 → 末档 + 档数，避免一行塞满 20 档 */
function coefficientSummary(item: Skill): string {
  const list = item.damageCoefficients;
  if (!list.length) return "—";
  const first = list[0];
  const last = list[list.length - 1];
  const head = `${damageBaseLabel(first.baseType)} ×${first.baseTypeRate}`;
  return list.length === 1 ? head : `${head} → ×${last.baseTypeRate}（${list.length} 级）`;
}

/**
 * 等级表档数上限（冷却 / 蓝耗 / 动作速度 / 升级需角色等级 / 伤害系数共用同一张表、同一个等级）
 *
 * 取各表上限的最小值：服务端 `cooldowns` / `mpCosts` / `actionSpeeds` /
 * `upgradeLevelReqs` 各 50 档，但 `damageCoefficients` 上限 20（DTO `@ArrayMaxSize(20)`）——
 * 只按 50 档放行，加到 21 级的技能保存时必被 400 打回。
 */
const SKILL_LEVEL_MAX_LEVELS = Math.min(
  SKILL_COOLDOWN_MAX_LEVELS,
  SKILL_MP_COST_MAX_LEVELS,
  SKILL_ACTION_SPEED_MAX_LEVELS,
  SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS,
  20,
);

/** 等级表的一行：第 N 行 = 第 N 级，冷却 / 蓝耗 / 动作速度 / 升级等级条件 / 伤害系数共用同一个等级 */
interface SkillLevelRow {
  cooldown: string;
  mpCost: string;
  /** 动作速度（轮/秒，#2389）：留空 / 0 = 该级继承角色该动作的基础倍率 */
  actionSpeed: string;
  /** 升到该级所需角色累计等级（2026-12-26）：留空 / 0 = 不限 */
  upgradeLevelReq: string;
  baseType: string;
  baseTypeRate: string;
}

/** 弹窗表单值：数字字段一律以字符串承载（空串 / 非法输入不静默变 0），提交前统一校验 */
interface SkillForm {
  /**
   * 是否为基础攻击技能（#1743）：每个职业的「普通攻击」（客户端左键点怪那一发）
   *
   * 勾上之后身份字段是**锁死的**（分类 / 目标 / 行为 / 等级需求 / 挂载状态 / 特殊效果）。
   * 锁定口径与服务端 `normalizeBasicAttack` 逐项一致；冷却 / 蓝耗 / 动作速度 /
   * 升级需角色等级 / 伤害系数全部按等级可配、可升级。
   */
  isBasicAttack: boolean;
  /** 行归属（行身份，编辑时不可改）：基础攻击只对角色技能有意义（#1748） */
  owner: string;
  label: string;
  icon: string;
  category: string;
  targetType: string;
  /** 释放行为（#1166）：attack 单体攻击 / status 自身状态 / dash 自身突进 */
  behavior: string;
  action: string;
  /**
   * 动作伴随特效（#1742）：引用一条 `effects` 的 id（字符串 "0" = 不选，只播动作）
   *
   * 这是动作伴随特效的**唯一**口径：释放时在施法者身上播，与技能动作同时开始。
   * #1656 的四个槽位（攻击 / 技能 / 目标 / 区域）已合并成这一个字段；
   * 状态技能的身上的特效不在这里（#1670）：那是 `statuses.effect`，在状态页配。
   */
  effectId: string;
  /**
   * 目标伴随特效（#1752）：引用一条 `effects` 的 id（"0" = 不播）
   *
   * 与 `effectId` 的分工只有「贴谁」：`effectId` 贴施法者，这一条贴**目标** ——
   * 单体贴被打的那只怪，区域 / 群体贴落点。自身 / 状态技能没有目标，服务端会 400，
   * 所以表单里按目标类型禁用（别让人选了保存时才被拒）。
   */
  targetEffectId: string;
  /**
   * 释放音效（#1767）：`audio/` 下的资源相对路径、带扩展名，空串 = 不播
   *
   * 与「音效配置」那 13 个固定项的分工：那边一项对应一段播放代码；技能是数据行，
   * 音效跟着行走。基础攻击也在这里配 —— 原「战士普通攻击音」已下线。
   */
  castAudio: string;
  /**
   * 按等级配置（#1674 / #1684）：冷却 / 蓝耗 / 伤害系数共用同一行，下标 + 1 = 技能等级，整份替换
   *
   * 运营心智是「这个技能每一级什么成本与收益」，不是三张互不相干的曲线 ——
   * 一张表、一个「加一级」、一个等级上限，三条数组从同一份行派生、必然等长。
   * 以字符串承载（与其它数字字段同一口径：空串 / 非法输入不静默变 0）；
   * 每一行的格都要填（0 也是值）—— 一格留空会让数组按下标错位，
   * 后面几档整体前移，运营以为自己配了 4 档其实只存了 3 档。
   */
  tiers: SkillLevelRow[];
  distance: string;
  /** 伤害半径（#2216；0 = 沿用施法距离，存量技能口径不变） */
  aoeRadius: string;
  /** 命中目标上限（#2216；0 = 沿用默认 8） */
  maxTargets: string;
  levelReq: string;
  requireTarget: boolean;
  canAuto: boolean;
  /** 客户端右键允许自动释放后的快捷栏边框 key（2026-12-26；空串 = 不显示） */
  autoBorderKey: string;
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
  /**
   * 特殊效果开关（#1691）：勾中才渲染、才校验、才提交
   *
   * 释放限制只有「施法距离 / 等级需求」两项（动作锁 #1749 起一律跟随动画、不可配）；击退 / 拉人 / 暴击 / 无视防御 /
   * 两段连击都是「这个技能做了什么」，按需勾选 —— 不勾 = 没有该项（提交 0）。
   * 状态技能整段不渲染：技能只负责释放，属性在状态页配。
   */
  special: {
    /** 击退（距离 + 撞飞概率） */
    push: boolean;
    /** 拉人（距离） */
    pull: boolean;
    /** 暴击（自带暴击率 + 暴击倍率） */
    crit: boolean;
    /** 无视防御比例 */
    defIgnore: boolean;
    /** 两段连击（第二段系数） */
    secondHit: boolean;
  };
  description: string;
}

/**
 * 把三条等级表拼成「一张表四列」的行
 *
 * 长度取**最长者**：三条表理论上等长（页面上同一行一起填），但手工改库 / 历史数据可能不等。
 * 缺的那一边留空，由校验提示补齐 —— 直接按短的截断会让长的那条表最后一档静默消失。
 */
function mergeSkillLevels(
  cooldowns: readonly number[],
  mpCosts: readonly number[],
  actionSpeeds: readonly number[],
  upgradeLevelReqs: readonly number[],
  coefficients: readonly DamageCoefficient[],
): SkillLevelRow[] {
  const length = Math.max(
    cooldowns.length,
    mpCosts.length,
    actionSpeeds.length,
    upgradeLevelReqs.length,
    coefficients.length,
  );
  return Array.from({ length }, (_, index) => ({
    cooldown: index < cooldowns.length ? String(cooldowns[index]) : "",
    mpCost: index < mpCosts.length ? String(mpCosts[index]) : "",
    // 旧技能 actionSpeeds = [] → 留空（校验与提交按 0 = 继承处理），不拦住保存
    actionSpeed: index < actionSpeeds.length ? String(actionSpeeds[index]) : "",
    // 旧技能 upgradeLevelReqs = [] → 留空（0 = 不限），不拦住保存
    upgradeLevelReq: index < upgradeLevelReqs.length ? String(upgradeLevelReqs[index]) : "",
    baseType: index < coefficients.length ? coefficients[index].baseType : "",
    baseTypeRate: index < coefficients.length ? String(coefficients[index].baseTypeRate) : "",
  }));
}

/** 由一条技能配置展开成表单 */
function toForm(item: Skill): SkillForm {
  return {
    isBasicAttack: item.isBasicAttack,
    owner: item.owner,
    label: item.label,
    icon: item.icon,
    category: item.category,
    targetType: item.targetType,
    behavior: item.behavior || "attack",
    action: item.action,
    // 动作伴随特效（#1742）：接口把 id 展开成完整对象了，这里只取 id 回填下拉
    effectId: String(item.effect?.id ?? 0),
    // 目标伴随特效（#1752）：同一套回填，接口已把 id 展开成记录
    targetEffectId: String(item.targetEffect?.id ?? 0),
    // 释放音效（#1767）：接口原样下发路径（空串 = 不播）
    castAudio: item.castAudio ?? "",
    tiers: mergeSkillLevels(
      item.cooldowns ?? [],
      item.mpCosts ?? [],
      item.actionSpeeds ?? [],
      item.upgradeLevelReqs ?? [],
      item.damageCoefficients ?? [],
    ),
    distance: String(item.distance),
    aoeRadius: String(item.aoeRadius ?? 0),
    maxTargets: String(item.maxTargets ?? 0),
    levelReq: String(item.levelReq),
    requireTarget: item.requireTarget,
    canAuto: item.canAuto,
    autoBorderKey: item.autoBorderKey ?? "",
    statusId: item.statusId,
    occupation: item.occupation,
    pushDistance: String(item.pushDistance),
    pushChance: String(item.pushChance),
    critRate: String(item.critRate),
    critDamage: String(item.critDamage),
    defIgnore: String(item.defIgnore),
    secondHitRatio: String(item.secondHitRatio),
    pullDistance: String(item.pullDistance),
    // 特殊效果开关（#1691）：以「配了值」为开 —— 击退距离 0 就是没配，
    // 打开页面时不该凭空多出五个已勾选的组（那会让人以为每个技能都会击退）
    special: {
      push: (Number(item.pushDistance) || 0) > 0,
      pull: (Number(item.pullDistance) || 0) > 0,
      crit: (Number(item.critRate) || 0) > 0 || (Number(item.critDamage) || 0) > 0,
      defIgnore: (Number(item.defIgnore) || 0) > 0,
      secondHit: (Number(item.secondHitRatio) || 0) > 0,
    },
    description: item.description,
  };
}

/**
 * 基础攻击技能的固定值（#1743 / #1748 / 2026-12-26 放开升级）
 *
 * 与服务端 `normalizeBasicAttack` **逐项一致**：把「普通攻击该有的样子」压平一次，
 * 而不是只禁用控件 —— 禁用只管住眼前这个界面，表单里残留的旧值照样会被提交上去。
 *
 * 等级表**保留全部档位**（可加级、可删级）：冷却 / 蓝耗 / 动作速度 / 收益基数与倍率
 * 与普通技能同一套按等级口径，普通攻击现在也可以升级；一条都没有就补一条物攻 ×1
 * （空表提交必然被服务端拒，而「勾了基础攻击却没有任何倍率」本来也不是一个可用的技能）。
 */
function lockBasicAttack(form: SkillForm): SkillForm {
  const tiers = form.tiers.length
    ? form.tiers
    : [
        {
          cooldown: "1",
          mpCost: "0",
          actionSpeed: "",
          upgradeLevelReq: "",
          baseType: "physicalAttack",
          baseTypeRate: "1",
        },
      ];
  return {
    ...form,
    isBasicAttack: true,
    category: "0",
    targetType: "1",
    behavior: "attack",
    aoeRadius: "0",
    maxTargets: "0",
    levelReq: "1",
    requireTarget: true,
    // 自动释放恒开（#1748）：普攻就是自动战斗的默认出手技能，关掉等于「能点不能挂机」
    canAuto: true,
    statusId: "",
    // 等级表原样保留（可加档升级）：留空档由下方校验与服务端默认补齐
    tiers,
    special: { push: false, pull: false, crit: false, defIgnore: false, secondHit: false },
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
 * 等级 / 是否要求目标 / 是否可自动）、结算（伤害系数）与挂载状态。
 * 部分更新只是协议形态，这里按「整份提交」处理 —— 少一个回填字段就会出现
 * 「以为只改了冷却结果把倍率清零」这类事故。
 *
 * 校验分工：跨字段约束（状态型技能必须有状态、主动技能至少一条倍率）在这里做**即时提示**，
 * 权威在服务端（`assertSkillConsistency`：40000）。`owner` / `id` 是行身份，不可改。
 */
/**
 * 技能的两条特效（#1742 动作伴随 / #1752 目标伴随）：**可视化**关联字段（#1964）
 *
 * 两条「特效管理」记录互不影响：资源 / 8 方向偏移 / 播放形态 / 层级 / 缩放都在
 * 「特效管理」页维护，这里只做选择。分工只有「贴谁」——
 * - 动作伴随：在**施法者**身上播，与技能动作同时开始，不选 = 只播动作；
 * - 目标伴随：在**目标那边**播，单体贴被打的怪、区域 / 群体贴落点，不选 = 不播。
 *
 * 候选在关联弹窗里逐条播动画（带 action 分组，与客户端同口径），服务端翻页 + 关键字 ——
 * 不再把全量特效记录拉进前端填纯文字下拉（背编号那种）。
 *
 * 目标那一栏在「自身 / 状态技能」与「怪物技能」上禁用：前者没有目标可贴，后者
 * 的施法广播里根本没有目标与落点（只有怪 + 技能 id），客户端算不出贴哪。服务端
 * `assertSkillTargetEffect` 也是同样的 400 —— 与其让人保存时才被打回，不如就地
 * 置灰并说清该用哪一栏。
 */
function EffectField({
  value,
  onChange,
  targetValue,
  onTargetChange,
  targetDisabled = false,
  targetDisabledHint,
}: {
  value: string;
  onChange: (value: string) => void;
  /** 目标伴随特效（#1752） */
  targetValue: string;
  onTargetChange: (value: string) => void;
  /** 自身 / 状态技能、怪物技能（#1752）：没有目标可贴，目标那一栏只读 */
  targetDisabled?: boolean;
  /** 置灰的具体原因（两类技能的说法不一样，别让人猜） */
  targetDisabledHint?: string;
}) {
  return (
    <div>
      <span className="mb-2 block text-xs font-medium text-ink-4">动作伴随特效</span>
      <div className="space-y-3 rounded-xl border border-line bg-surface-0/40 p-4">
        <Field
          label="动作伴随特效"
          hint="释放动作时在自身表演；资源与挂点在「特效管理」页维护。不选 = 只播动作"
        >
          <AssociationField
            value={value}
            loader={effectAssociationLoader}
            resolve={resolveEffectById}
            pickerTitle="选择动作伴随特效"
            pickerHint="候选按「特效管理」记录逐条预览（服务端翻页）；看到的循环就是释放时会播的那组"
            placeholder="（不选择，点这里挑一条特效）"
            onChange={onChange}
          />
        </Field>
        <Field
          label="目标伴随特效"
          hint={
            targetDisabled
              ? (targetDisabledHint ??
                "这一栏在自身 / 状态技能上用不了：它们没有目标可贴 —— 请改用「动作伴随特效」")
              : "在目标那边表演：单体贴被打的怪、区域 / 群体贴落点。不选 = 不播"
          }
        >
          <AssociationField
            value={targetValue}
            loader={effectAssociationLoader}
            resolve={resolveEffectById}
            pickerTitle="选择目标伴随特效"
            pickerHint="候选按「特效管理」记录逐条预览（服务端翻页）；看到的循环就是打中目标时会播的那组"
            placeholder="（不选择，点这里挑一条特效）"
            disabled={targetDisabled}
            onChange={onTargetChange}
          />
        </Field>
      </div>
    </div>
  );
}

/**
 * 一组「特殊效果」（#1691）：勾中才渲染组内输入
 *
 * 五组都是「这个技能做了什么」，不属于释放限制（那是施法距离 / 等级需求两项）。
 * 抽一个小组件省掉五份重复的边框 + 复选框 + 两列栅格；未勾选时用虚线框，一眼能看出
 * 「这组没开」而不是「这组填了 0」。
 */
function SpecialEffectGroup({
  label,
  hint,
  on,
  onToggle,
  children,
}: {
  label: string;
  hint: string;
  on: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className={on ? "rounded-lg border border-line bg-surface-1/60 p-3" : "rounded-lg border border-dashed border-line p-3"}>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={on} onChange={onToggle} />
        <span>
          <span className="text-ink-2">{label}</span>
          <span className="ml-2 text-ink-5">{hint}</span>
        </span>
      </label>
      {on ? <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div> : null}
    </div>
  );
}

function SkillEditDialog({
  open,
  initial,
  statusOptions,
  borderOptions,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  initial: Skill | null;
  /** 可挂载的状态（来自状态表，**两种归属都列**：怪物技能要挂怪物状态） */
  statusOptions: Status[];
  /** 自动释放边框候选（与物品 / 礼包共用边框清单，只读 key + 预览） */
  borderOptions: ReturnType<typeof appearanceOptions>;
  onCancel: () => void;
  onSubmit: (value: UpdateSkill) => Promise<boolean>;
}) {
  const [form, setForm] = useState<SkillForm | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !initial) return;
    // 基础攻击（#1743）：老行可能还留着多档倍率 / 非固定值，打开时就按固定值显示 ——
    // 否则运营看到一堆禁用的「第 2 级」控件，不知道它到底会不会被提交
    const next = toForm(initial);
    setForm(next.isBasicAttack ? lockBasicAttack(next) : next);
    setSubmitting(false);
  }, [open, initial]);

  if (!open || !form || !initial) return null;

  const set = <K extends keyof SkillForm>(key: K, value: SkillForm[K]) => setForm({ ...form, [key]: value });

  /** 基础攻击技能 = 一大片字段只读（#1743，口径见 lockBasicAttack） */
  const locked = form.isBasicAttack;

  /**
   * 勾选 / 取消「基础攻击技能」
   *
   * 勾上：整份表单压成固定值（保留第一档倍率，可继续调数值）；
   * 取消：只放开控件，**已压平的值留着** —— 运营要改回去自己改，不替他恢复旧配置。
   */
  const toggleBasicAttack = () => {
    setForm(form.isBasicAttack ? { ...form, isBasicAttack: false } : lockBasicAttack(form));
  };

  /**
   * 切换释放行为（#1166）：带出与分类 / 目标类型的联动 ——
   * status 自动把分类切到状态(2)，dash 自动把目标类型切到区域(0)；
   * 切走的反向不自动改（用户可能只是改一下又改回来，自动改回会丢掉他手调的值），校验提示兜底。
   */
  const setBehavior = (behavior: string) => {
    const next = { ...form, behavior };
    if (behavior === "status") next.category = "2";
    // 突进带出区域目标：区域技能恒跟随鼠标释放，同步压掉自动释放 / 要求目标 / 边框
    if (behavior === "dash") {
      next.targetType = "0";
      next.requireTarget = false;
      next.canAuto = false;
      next.autoBorderKey = "";
    }
    setForm(next);
  };

  /** 切换目标类型：选到区域(0)时压掉自动释放与要求目标（区域技能恒跟随鼠标位置释放） */
  const setTargetType = (targetType: string) => {
    setForm(
      targetType === "0"
        ? { ...form, targetType, requireTarget: false, canAuto: false, autoBorderKey: "" }
        : { ...form, targetType },
    );
  };

  /** 改某一级的某一格（#1684）：只动这一格，不重排下标 */
  const setTier = (index: number, key: keyof SkillLevelRow, text: string) => {
    setForm({
      ...form,
      tiers: form.tiers.map((row, i) => (i === index ? { ...row, [key]: text } : row)),
    });
  };

  /**
   * 勾选 / 取消一组特殊效果（#1691）
   *
   * 只切可见性，输入框里的值留着 —— 取消再勾回来不用重填。真正的「不做」是提交时写 0，
   * 所以取消勾选不需要在这里清输入（也就不会把运营刚填的值抹掉）。
   */
  const toggleSpecial = (key: keyof SkillForm["special"]) => {
    setForm({ ...form, special: { ...form.special, [key]: !form.special[key] } });
  };

  /**
   * 提交用的行：裁掉**尾部整行为空**的行（用户点了「加一级」还没填）
   *
   * 中间的空格不能在这里悄悄剔掉 —— 剔掉就是「第 3 级的值变成了第 2 级」，而运营以为自己配了 3 档。
   * 那一种（以及一行只填了一格）在下面的校验里直接报错拦住。
   */
  const filledTiers = (): SkillLevelRow[] => {
    const rows = [...form.tiers];
    while (rows.length > 0 && Object.values(rows[rows.length - 1]).every((cell) => cell.trim() === "")) {
      rows.pop();
    }
    return rows;
  };

  /**
   * 分类 = 状态（"2"）：没有伤害系数这一块（#1680）
   *
   * 与服务端 `assertSkillConsistency` 的判据同一个：状态技能的收益写在
   * `statuses.levels` 里，`damage_coefficients` 对它没有意义 —— 留着反而是坑，
   * `skillMaxLevelOf` 见到非空系数就按系数档数封顶，状态技能会被压得升不上去。
   */
  const isStatusSkill = form.category === "2";

  /**
   * 「这个技能没有目标可贴」（#1752）
   *
   * 目标伴随特效只贴目标：单体贴被打的怪、区域 / 群体贴落点。目标类型 = 自身（3）
   * 两者都没有，状态技能（分类 2）在配置约束下也必然是自身 —— 这两种情况下
   * 服务端的 `assertSkillTargetEffect` 会 400。表单先把它禁用并压成 0，
   * 别让人选了到保存才被打回。
   */
  const selfTargeted = form.targetType === "3" || isStatusSkill;

  /**
   * 区域技能（targetType = 0，2026-12-27 用户口径）：恒跟随鼠标位置释放 ——
   * 不允许自动释放、不要求选中目标；服务端写入时也会归一这两个字段，这里同步禁用控件避免误配。
   */
  const isPlaceSkill = form.targetType === "0";

  /** 全部校验项（空数组 = 可提交）；宁可多报一句，也不让服务端 400 打回 */
  const problems: string[] = [];
  if (!form.label.trim()) problems.push("技能名不能为空");
  // 释放音效（#1767）：与音效配置同一条路径判据，配错当场红，不等到保存被 400 打回
  const audioProblem = audioFileProblem(form.castAudio);
  if (audioProblem) problems.push(`释放音效：${audioProblem}`);
  // 释放限制只有两项（#1749 起动作锁下线，不再可填）：距离 / 等级 —— 其余七项是
  // 「这个技能做了什么」，归下面的特殊效果组，勾中才校验
  const numberChecks: (string | null)[] = [
    checkNumber(form.distance, { name: "施法距离", min: 0, max: 100_000 }),
    checkNumber(form.aoeRadius, { name: "伤害半径", min: 0, max: 100_000 }),
    checkNumber(form.maxTargets, { name: "最大目标数", min: 0, max: 32, int: true }),
    checkNumber(form.levelReq, { name: "等级需求", min: 1, max: 200, int: true }),
  ];
  // 特殊效果（#1691）：状态技能整段不渲染、未勾选的组不渲染 —— 这两种都**不校验**，
  // 提交时一律写 0。理由与 #1680「状态技能不校验残留倍率」同一条：隐藏的输入框里
  // 留着旧值时，别让运营卡在跟自己刚做的改动无关的红字上。
  if (!isStatusSkill) {
    if (form.special.push) {
      numberChecks.push(checkNumber(form.pushDistance, { name: "击退距离", min: 0, max: 2_000, int: true }));
      numberChecks.push(checkNumber(form.pushChance, { name: "撞飞概率", min: 0, max: 1 }));
    }
    if (form.special.pull) {
      numberChecks.push(checkNumber(form.pullDistance, { name: "拉人距离", min: 0, max: 2_000, int: true }));
    }
    if (form.special.crit) {
      numberChecks.push(checkNumber(form.critRate, { name: "暴击率", min: 0, max: 1 }));
      numberChecks.push(checkNumber(form.critDamage, { name: "暴击倍率", min: 0, max: 10 }));
    }
    if (form.special.defIgnore) {
      numberChecks.push(checkNumber(form.defIgnore, { name: "无视防御比例", min: 0, max: 1 }));
    }
    if (form.special.secondHit) {
      numberChecks.push(checkNumber(form.secondHitRatio, { name: "两段连击系数", min: 0, max: 2 }));
    }
  }
  for (const message of numberChecks) {
    if (message) problems.push(message);
  }
  if (isStatusSkill && !form.statusId) problems.push("状态型技能必须指定要挂载的状态");
  // 行为与分类 / 目标类型的联动（#1166；与服务端 assertSkillConsistency 同口径，
  // 这里做即时提示，权威拒绝在服务端 40000）
  if (form.behavior === "status" && form.category !== "2") problems.push("行为是「自身状态」的技能，分类必须是状态");
  if (form.behavior !== "status" && form.category === "2") problems.push("状态型技能（分类 2）的行为必须是「自身状态」");
  if (form.behavior === "dash" && form.targetType !== "0") problems.push("行为是「自身突进」的技能，目标类型必须是区域（服务端按它走「不查目标」的分流）");
  // 按等级配置（#1684）：冷却 / 蓝耗 / 伤害系数共用一张表、同一个等级 ——
  // 尾部整行空提交时裁掉（点多了「加一级」不算错），但中间留空、或一行只填了一格，都必须拦：
  // 三条数组按下标取档，剔掉中间那格会让后面整体前移，运营以为自己配了 4 档其实只存了 3 档
  if (form.tiers.length > SKILL_LEVEL_MAX_LEVELS) {
    problems.push(`按等级配置最多 ${SKILL_LEVEL_MAX_LEVELS} 档`);
  }
  const tierRows = filledTiers();
  if (tierRows.length === 0) {
    problems.push(
      `至少要配 1 级（Lv.1）的冷却与耗蓝${isStatusSkill ? "" : "及伤害系数"} —— 等级表是技能升级的唯一依据，空表既不能升级也没有成本`,
    );
  }
  tierRows.forEach((row, index) => {
    const level = index + 1;
    if (row.cooldown.trim() === "" || row.mpCost.trim() === "") {
      problems.push(`第 ${level} 级的冷却和耗蓝都要填（0 也是值：0 = 不限制 / 不消耗）—— 留空会让后面的档位前移`);
    } else {
      const cooldownMessage = checkNumber(row.cooldown, { name: `第 ${level} 级的冷却`, min: 0, max: SKILL_COOLDOWN_LIMIT });
      if (cooldownMessage) problems.push(cooldownMessage);
      const mpMessage = checkNumber(row.mpCost, { name: `第 ${level} 级的耗蓝`, min: 0, max: SKILL_MP_COST_LIMIT, int: true });
      if (mpMessage) problems.push(mpMessage);
    }
    // 动作速度可留空（= 0 = 继承角色基础倍率）；填了就必须是 0~上限 的数字
    if (row.actionSpeed.trim() !== "") {
      const speedMessage = checkNumber(row.actionSpeed, {
        name: `第 ${level} 级的动作速度`,
        min: 0,
        max: SKILL_ACTION_SPEED_LIMIT,
      });
      if (speedMessage) problems.push(speedMessage);
    }
    // 升级需角色累计等级可留空（= 0 = 不限）；填了就必须是 0~上限 的整数
    if (row.upgradeLevelReq.trim() !== "") {
      const levelMessage = checkNumber(row.upgradeLevelReq, {
        name: `第 ${level} 级的升级需角色等级`,
        min: 0,
        max: SKILL_UPGRADE_LEVEL_REQ_MAX,
        int: true,
      });
      if (levelMessage) problems.push(levelMessage);
    }
    // 伤害系数只属于伤害技能（#1680）：状态技能整份清空、也不校验残留列 ——
    // 否则把一条技能从主动改成状态后，会卡在「第 3 级的倍率必须是数字」这种无关红字上
    if (!isStatusSkill) {
      if (!row.baseType) problems.push(`第 ${level} 级的收益基数没选`);
      const rateMessage = checkNumber(row.baseTypeRate, { name: `第 ${level} 级的倍率`, min: 0, max: 100 });
      if (rateMessage) problems.push(rateMessage);
    }
  });

  const canSubmit = problems.length === 0 && !submitting;

  /**
   * 特殊效果的提交值（#1691）
   *
   * 状态技能整段不配 / 未勾选 → 0；勾中才发原值。`pushChance` 跟着「击退」走：
   * 库里默认是 1（必撞，旧行为），但没配击退距离时它没有任何作用，写 0 更像「没有这项」。
   * 状态技能这里不看勾选状态，直接 0 —— 运营把一条技能改成状态分类后，残留的七个值
   * 必须跟着一起抹掉，否则库里的击退/暴击仍然在，只是页面上看不见。
   */
  const specialValue = (on: boolean, text: string): number => (!isStatusSkill && on ? Number(text) : 0);

  /** 提交用的伤害系数（与冷却 / 蓝耗同源于 tierRows：状态清空 / 其余照发） */
  const coefficientPayload: DamageCoefficient[] = isStatusSkill
    ? []
    : tierRows.map((row) => ({ baseType: row.baseType, baseTypeRate: Number(row.baseTypeRate) }));

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      // 基础攻击技能（#1743）：标记与固定值一起发，冷却可配（#2392）；表单已压过一遍，服务端还会归一
      isBasicAttack: form.isBasicAttack,
      label: form.label.trim(),
      icon: form.icon.trim(),
      category: form.category as UpdateSkill["category"],
      targetType: form.targetType as UpdateSkill["targetType"],
      behavior: form.behavior as UpdateSkill["behavior"],
      action: form.action.trim(),
      // 动作伴随特效（#1742）：0 = 不选（只播动作）；记录不存在由服务端 400 拦。
      // 旧版单特效（#1680）已整体下线，这里不再带 effect / effectOnSelf / 挂点三项
      effectId: Number(form.effectId) || 0,
      // 目标伴随特效（#1752）：0 = 不播。自身 / 状态技能、以及怪物技能提交非 0 会被服务端
      // 400，所以下面那个字段在这些情况下是禁用的，值也一并压成 0（禁用不禁提交 = 残留旧值照样发）
      targetEffectId: selfTargeted || form.owner !== "role" ? 0 : Number(form.targetEffectId) || 0,
      // 释放音效（#1767）：路径原样提交（服务端按 audioPathProblem 校验，空串 = 不播）
      castAudio: form.castAudio.trim(),
      cooldowns: tierRows.map((row) => Number(row.cooldown)),
      mpCosts: tierRows.map((row) => Number(row.mpCost)),
      // 留空 = 0 = 该级继承角色基础倍率（#2389）；与冷却 / 蓝耗同源于 tierRows
      actionSpeeds: tierRows.map((row) => (row.actionSpeed.trim() === "" ? 0 : Number(row.actionSpeed))),
      // 留空 = 0 = 升到该级不限角色累计等级（2026-12-26）
      upgradeLevelReqs: tierRows.map((row) => (row.upgradeLevelReq.trim() === "" ? 0 : Number(row.upgradeLevelReq))),
      distance: Number(form.distance),
      aoeRadius: Number(form.aoeRadius),
      maxTargets: Number(form.maxTargets),
      levelReq: Number(form.levelReq),
      requireTarget: isPlaceSkill ? false : form.requireTarget,
      canAuto: isPlaceSkill ? false : form.canAuto,
      autoBorderKey: form.canAuto && !isPlaceSkill ? form.autoBorderKey.trim() : "",
      statusId: form.statusId,
      occupation: form.occupation as UpdateSkill["occupation"],
      // 特殊效果（#1691）：状态技能 / 未勾选一律 0；勾中才发原值
      pushDistance: specialValue(form.special.push, form.pushDistance),
      pushChance: specialValue(form.special.push, form.pushChance),
      critRate: specialValue(form.special.crit, form.critRate),
      critDamage: specialValue(form.special.crit, form.critDamage),
      defIgnore: specialValue(form.special.defIgnore, form.defIgnore),
      secondHitRatio: specialValue(form.special.secondHit, form.secondHitRatio),
      pullDistance: specialValue(form.special.pull, form.pullDistance),
      description: form.description.trim(),
      // 伤害系数（#1680 / #1743）：
      // - 状态技能**整份清空**——残留系数会让 skillMaxLevelOf 按系数档数封顶，状态技能再也升不上去；
      // - 基础攻击**只留第一档**——档数被锁死，倍率本身仍可调；
      // - 其余照发。
      damageCoefficients: coefficientPayload,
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
      {/* 基础攻击技能（#1743）：勾上即把这一整片字段压成固定值，见 lockBasicAttack */}
      <label className="mb-1 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface-0/40 p-4">
        <input type="checkbox" className="mt-0.5" checked={form.isBasicAttack} onChange={toggleBasicAttack} />
        <span className="text-xs">
          <span className="font-medium text-ink-1">是否为基础攻击技能</span>
          <span className="mt-1 block leading-relaxed text-ink-5">
            每个职业的「普通攻击」（客户端左键点怪放的那一发）。勾上后固定为：
            分类 <b className="font-medium text-ink-4">主动</b>、目标 <b className="font-medium text-ink-4">单体</b>、
            行为 <b className="font-medium text-ink-4">单体攻击</b>、等级需求 <b className="font-medium text-ink-4">1</b>、
            <b className="font-medium text-ink-4">不挂状态</b>、
            <b className="font-medium text-ink-4">没有任何特殊效果</b>。
            冷却 / 蓝耗 / 动作速度 / 倍率按等级可配，也可以升级（与其余技能共用同一张等级表，可绑快捷键）。
          </span>
        </span>
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="技能名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="分类" hint={locked ? "基础攻击固定为主动" : "决定释放后做什么"}>
          <Select value={form.category} disabled={locked} onChange={(event) => set("category", event.target.value)}>
            {Object.entries(SKILL_CATEGORY_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="目标类型"
          hint={locked ? "基础攻击固定为单体" : "区域(0)恒跟随鼠标位置释放，不可自动释放、不要求选中目标"}
        >
          <Select value={form.targetType} disabled={locked} onChange={(event) => setTargetType(event.target.value)}>
            {Object.entries(SKILL_TARGET_TYPE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="释放行为"
          hint={
            locked
              ? "基础攻击固定为单体攻击"
              : "客户端「释放后做什么」的分发依据（#1166）：突进要目标类型为区域、状态要分类为状态，切换时自动带出"
          }
        >
          <Select value={form.behavior} disabled={locked} onChange={(event) => setBehavior(event.target.value)}>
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
          rootDir="skill"
          placeholder="skill/1001"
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
        <Field label="挂载状态" hint={locked ? "基础攻击不挂状态" : "释放成功后给自身挂的状态；状态型技能必填"}>
          <Select value={form.statusId} disabled={locked} onChange={(event) => set("statusId", event.target.value)}>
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
      <EffectField
        value={form.effectId}
        onChange={(value) => set("effectId", value)}
        targetValue={form.targetEffectId}
        onTargetChange={(value) => set("targetEffectId", value)}
        targetDisabled={selfTargeted || form.owner !== "role"}
        targetDisabledHint={
          form.owner !== "role"
            ? "怪物技能的施法广播里只有「怪 + 技能 id」，没有目标与落点的位置 —— 客户端算不出贴哪。请改用「动作伴随特效」"
            : undefined
        }
      />
      {/* 释放音效（#1767）：扫描 resources/audio 的候选文件，可试听；空 = 不播 */}
      <AudioField
        label="释放音效"
        hint="释放这个技能时播的一次性音效（audio/ 下，带扩展名）；空 = 不播"
        value={form.castAudio}
        onChange={(path) => set("castAudio", path)}
      />
      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">
          释放限制（动作锁一律跟随动画，出手期间锁移动与再次出手）
        </span>
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-2">
          <Field label="施法距离" hint="角色到落点的最大距离，超出无法释放；0 = 不限">
            <Input type="number" min={0} value={form.distance} onChange={(event) => set("distance", event.target.value)} />
          </Field>
          <Field label="伤害半径" hint="落点周围多大一圈，0 = 沿用施法距离">
            <Input type="number" min={0} value={form.aoeRadius} onChange={(event) => set("aoeRadius", event.target.value)} />
          </Field>
          <Field label="最大目标数" hint="一次最多打几个，0 = 沿用默认 8；上限 32">
            <Input type="number" min={0} max={32} value={form.maxTargets} onChange={(event) => set("maxTargets", event.target.value)} />
          </Field>
          <Field label="等级需求" hint={locked ? "基础攻击固定为 1" : undefined}>
            <Input type="number" min={1} value={form.levelReq} disabled={locked} onChange={(event) => set("levelReq", event.target.value)} />
          </Field>
        </div>
        {/* 区域落点预览（#2216 续）：目标伴随特效与伤害圈同画布、同缩放叠放比对覆盖范围 */}
        <div className="mt-3">
          <AreaSkillPreview
            effectId={form.targetEffectId}
            aoeRadius={form.aoeRadius}
            distance={form.distance}
            maxTargets={form.maxTargets}
          />
        </div>
      </div>
      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">释放前提</span>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line bg-surface-0/40 p-4">
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input
              type="checkbox"
              checked={locked ? true : isPlaceSkill ? false : form.requireTarget}
              disabled={locked || isPlaceSkill}
              onChange={(event) => set("requireTarget", event.target.checked)}
            />
            要求有合法目标
            {locked ? <span className="text-ink-5">（基础攻击固定要求目标）</span> : null}
            {isPlaceSkill ? <span className="text-ink-5">（区域技能始终跟随鼠标位置释放）</span> : null}
          </label>
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input
              type="checkbox"
              checked={locked ? true : isPlaceSkill ? false : form.canAuto}
              disabled={locked || isPlaceSkill}
              onChange={(event) => set("canAuto", event.target.checked)}
            />
            可被自动战斗释放
            {locked ? <span className="text-ink-5">（基础攻击固定自动释放）</span> : null}
            {isPlaceSkill ? <span className="text-ink-5">（区域技能不可自动释放）</span> : null}
          </label>
        </div>
      </div>
      {/*
        客户端右键「允许自动释放」后，快捷栏显示这个边框；服务端 canAuto = 0 时客户端根本设不了，
        所以没勾上面的「可被自动战斗释放」就不让选边框，提交时也会压成空串（区域技能同样禁用）。
      */}
      <Field
        label="自动释放边框"
        hint="客户端右键允许自动释放该技能后，快捷栏显示这圈边框；留空 = 不显示。偏移 / 缩放跟随「装备边框」页的配置"
      >
        <EntityPickButton
          value={form.canAuto && !isPlaceSkill ? form.autoBorderKey : ""}
          options={borderOptions}
          disabled={!form.canAuto || isPlaceSkill}
          onChange={(autoBorderKey) => set("autoBorderKey", autoBorderKey)}
          imageSize={48}
          pickerTitle="选择自动释放边框"
          placeholder="点这里挑自动释放边框"
          hint="点一项即选中；列表里是会动的边框预览 + 素材 key。底栏「清除」= 不显示边框。要调偏移 / 缩放请去「装备边框」页改这个 key 的配置。"
          emptyHint="边框清单还没有条目 —— 先去「装备边框」页点「新增边框」加几条。"
          onClear={() => set("autoBorderKey", "")}
        />
      </Field>
      {/*
        特殊效果（#1691）：释放限制只有距离 / 等级，其余都是「这个技能做了什么」，
        按需勾选 —— 勾中才出现对应输入，不勾 = 没有该项（提交 0）。
        状态技能整段不渲染：技能只负责释放，属性在状态页按等级配。
      */}
      {isStatusSkill ? (
        <p className="rounded-xl border border-dashed border-line bg-surface-0/40 px-4 py-3 text-xs text-ink-4">
          状态型技能只负责释放：击退 / 撞飞 / 暴击 / 破防 / 两段连击 / 拉人都由状态结算，
          在「状态」页按等级配。保存时这七项一律写 0。
        </p>
      ) : locked ? (
        <p className="rounded-xl border border-dashed border-line bg-surface-0/40 px-4 py-3 text-xs text-ink-4">
          基础攻击技能没有任何特殊效果：击退 / 撞飞 / 暴击 / 破防 / 两段连击 / 拉人在保存时一律写 0。
        </p>
      ) : (
        <div>
          <span className="mb-2 block text-xs font-medium text-ink-4">特殊效果（按需勾选；不勾 = 这个技能没有该项）</span>
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-4">
            <SpecialEffectGroup
              label="击退"
              hint="把目标朝远离施法者的方向推开（只对单体技能生效）"
              on={form.special.push}
              onToggle={() => toggleSpecial("push")}
            >
              <Field label="击退距离（像素）" hint="0 = 不击退；场上唯一能推动怪物的途径">
                <Input type="number" min={0} value={form.pushDistance} onChange={(event) => set("pushDistance", event.target.value)} />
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
            </SpecialEffectGroup>
            <SpecialEffectGroup
              label="拉人"
              hint="把目标朝施法者拽回来（与击退互斥，击退优先）"
              on={form.special.pull}
              onToggle={() => toggleSpecial("pull")}
            >
              <Field label="拉人距离（像素）" hint="0 = 不拉；贴到 40px 就停">
                <Input type="number" min={0} value={form.pullDistance} onChange={(event) => set("pullDistance", event.target.value)} />
              </Field>
            </SpecialEffectGroup>
            <SpecialEffectGroup
              label="暴击"
              hint="技能自带的暴击率与暴击倍率，只影响这一发"
              on={form.special.crit}
              onToggle={() => toggleSpecial("crit")}
            >
              <Field label="暴击率" hint="0~1（0.15 = 15%）；与角色暴击率（卡片累积）**相加**，不是替换">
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
            </SpecialEffectGroup>
            <SpecialEffectGroup
              label="无视防御"
              hint="按比例削目标防御，只影响这一发"
              on={form.special.defIgnore}
              onToggle={() => toggleSpecial("defIgnore")}
            >
              <Field label="无视防御比例" hint="0~1（1 = 完全无视目标防御）">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={form.defIgnore}
                  onChange={(event) => set("defIgnore", event.target.value)}
                />
              </Field>
            </SpecialEffectGroup>
            <SpecialEffectGroup
              label="两段连击"
              hint="第一段打完再补一段（第二段不单独掷区间、不判暴击）"
              on={form.special.secondHit}
              onToggle={() => toggleSpecial("secondHit")}
            >
              <Field label="第二段系数" hint="0.5 = 第一段伤害的一半再打一次；第一段打死就不补">
                <Input
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={form.secondHitRatio}
                  onChange={(event) => set("secondHitRatio", event.target.value)}
                />
              </Field>
            </SpecialEffectGroup>
          </div>
        </div>
      )}
      {/*
        按等级配置：冷却 / 蓝耗 / 动作速度 / 升级需角色等级 / 伤害系数共用同一张表、
        同一个等级（第 N 行 = 第 N 级），整份替换；一个「加一级」同时补各列、删除一次删整级，
        各数组必然等长。冷却与耗蓝每行的格都要填（0 也是值）；动作速度与升级需角色等级
        留空 = 0（继承 / 不限）；等级超出档数时服务端取最后一档。
      */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-ink-4">
            {`按等级配置（冷却 / 蓝耗 / 动作速度 / 升级需角色等级 / 伤害系数共用同一等级，最多 ${SKILL_LEVEL_MAX_LEVELS} 级；冷却 0 = 不限制、动作速度留空或 0 = 继承角色基础倍率、升级需角色等级 0 或留空 = 不限并按角色累计等级判）`}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={form.tiers.length >= SKILL_LEVEL_MAX_LEVELS}
            // 新档默认复制上一行（改哪级就填哪级，没改的档行为与上一级一致）
            onClick={() => {
              const last = form.tiers[form.tiers.length - 1];
              setForm({
                ...form,
                tiers: [
                  ...form.tiers,
                  {
                    cooldown: last?.cooldown ?? "1",
                    mpCost: last?.mpCost ?? "0",
                    actionSpeed: last?.actionSpeed ?? "",
                    upgradeLevelReq: last?.upgradeLevelReq ?? "",
                    baseType: last?.baseType || "physicalAttack",
                    baseTypeRate: last?.baseTypeRate?.trim() ? last.baseTypeRate : "1",
                  },
                ],
              });
            }}
          >
            加一级
          </Button>
        </div>
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-4">
          {form.tiers.length === 0 ? (
            <p className="text-xs text-ink-5">
              没有等级档位：这个技能升不了级，也没有冷却 / 蓝耗 / 伤害系数可判。点「加一级」从 Lv.1 开始配。
            </p>
          ) : null}
          {form.tiers.length > 0 ? (
            <div className="flex items-center gap-2 text-xs text-ink-6">
              <span className="w-12 shrink-0" />
              <span className="w-24">冷却（秒）</span>
              <span className="w-24">耗蓝（点）</span>
              <span className="w-28">动作速度（轮/秒）</span>
              <span className="w-28">需角色等级</span>
              {isStatusSkill ? null : (
                <>
                  <span className="w-32">收益基数</span>
                  <span>×</span>
                  <span className="w-24">倍率</span>
                </>
              )}
            </div>
          ) : null}
          {form.tiers.map((row, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-xs text-ink-5">Lv.{index + 1}</span>
              <div className="w-24">
                <Input
                  type="number"
                  min={0}
                  step={0.1}
                  aria-label={`第 ${index + 1} 级冷却`}
                  value={row.cooldown}
                  onChange={(event) => setTier(index, "cooldown", event.target.value)}
                />
              </div>
              <div className="w-24">
                <Input
                  type="number"
                  min={0}
                  aria-label={`第 ${index + 1} 级耗蓝`}
                  value={row.mpCost}
                  onChange={(event) => setTier(index, "mpCost", event.target.value)}
                />
              </div>
              <div className="w-28">
                <Input
                  type="number"
                  min={0}
                  max={SKILL_ACTION_SPEED_LIMIT}
                  step={0.5}
                  placeholder="继承"
                  aria-label={`第 ${index + 1} 级动作速度`}
                  value={row.actionSpeed}
                  onChange={(event) => setTier(index, "actionSpeed", event.target.value)}
                />
              </div>
              <div className="w-28">
                <Input
                  type="number"
                  min={0}
                  max={SKILL_UPGRADE_LEVEL_REQ_MAX}
                  step={1}
                  placeholder="不限"
                  aria-label={`第 ${index + 1} 级升级需角色等级`}
                  value={row.upgradeLevelReq}
                  onChange={(event) => setTier(index, "upgradeLevelReq", event.target.value)}
                />
              </div>
              {isStatusSkill ? null : (
                <>
                  <div className="w-32">
                    <Select
                      value={row.baseType}
                      aria-label={`第 ${index + 1} 级收益基数`}
                      onChange={(event) => setTier(index, "baseType", event.target.value)}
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
                      max={100}
                      step={0.05}
                      aria-label={`第 ${index + 1} 级倍率`}
                      value={row.baseTypeRate}
                      onChange={(event) => setTier(index, "baseTypeRate", event.target.value)}
                    />
                  </div>
                </>
              )}
              <Button
                size="xs"
                variant="ghost"
                className="text-ember-hi"
                onClick={() => setForm({ ...form, tiers: form.tiers.filter((_, i) => i !== index) })}
              >
                删除
              </Button>
            </div>
          ))}
        </div>
        {isStatusSkill ? (
          <p className="mt-2 rounded-xl border border-dashed border-line bg-surface-0/30 px-4 py-2 text-xs text-ink-5">
            状态技能没有伤害系数：收益写在「状态配置」的等级调整表里，这里只配冷却、蓝耗与动作速度。
            保存时库里若有残留系数会被一并清空 —— 留着它们会把等级上限压在那几档上。
          </p>
        ) : null}
      </div>
      <DescriptionField value={form.description} onChange={(value) => set("description", value)} />
      <ProblemList problems={problems} />
    </Modal>
  );
}

/** 新建表单的初值（建行其余的默认值由服务端补：分类 0 / 目标 1 / 行为 attack / 等级 1 / 其余 0） */
function emptyCreateForm() {
  return {
    id: "9004",
    // 归属（#1696）：角色也能建。id 段位就是归属的另一种写法，两者必须一致
    owner: "monster",
    /** 基础攻击技能（#1743）：勾上后固定值由 submit 归一，冷却可配（#2392） */
    isBasicAttack: false,
    // 角色技能归哪个职业（全职业 = 三栏都有）；怪物技能服务端固定按全职业处理
    occupation: "4",
    label: "",
    icon: "",
    category: "0",
    targetType: "1",
    behavior: "attack",
    action: "attack",
    // 新行默认不播特效（#1742）；状态特效在状态页配（#1670），旧版单特效已下线（#1680）
    effectId: "0",
    // 目标伴随特效（#1752）：默认不播。自身 / 状态技能配非 0 会被服务端 400 拒掉
    targetEffectId: "0",
    // 释放音效（#1767）：默认不播，建完在编辑弹窗里也能补
    castAudio: "",
    cooldown: "8",
    distance: "80",
    aoeRadius: "0",
    maxTargets: "0",
    statusId: "",
    rate: "1.5",
  };
}

/**
 * 新建技能（#372 怪物技能；#1696 起角色技能也开）
 *
 * 只开放必要字段（建行默认值由服务端补），建出来之后进「编辑」细调。
 * `id` 分段与归属必须一致（角色 1000~8999 / 怪物 9000~9999）—— 校验读的是服务端
 * `config-id` 那份规则，与接口 400 同一句话。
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

  /**
   * 勾选「是否为基础攻击技能」（#1743）
   *
   * 勾上时把整份表单压成普通攻击该有的样子（与编辑弹窗的 `lockBasicAttack` 同一套值），
   * 取消只放开控件、不恢复旧值。新建表单刻意比编辑弹窗更窄：锁定项直接不渲染，
   * 免得让人以为「填了算数」。
   */
  const toggleBasicAttack = () => {
    if (form.isBasicAttack) {
      setForm({ ...form, isBasicAttack: false });
      return;
    }
    setForm({
      ...form,
      isBasicAttack: true,
      category: "0",
      targetType: "1",
      behavior: "attack",
      cooldown: "1",
      statusId: "",
    });
  };

  /** 切换释放行为（#1166）：与编辑弹窗同一联动 —— status 带出分类 2，dash 带出目标类型 0 */
  const setBehavior = (behavior: string) => {
    const next = { ...form, behavior };
    if (behavior === "status") next.category = "2";
    if (behavior === "dash") next.targetType = "0";
    setForm(next);
  };

  /**
   * 切换归属（#1696）：顺手把「还没改过的默认 id」换到对应段
   *
   * 不这么做的话，点开「角色」立刻红一条「id 属于怪物段」—— 而这个 id 是表单自己填的。
   * 只换默认值：运营手填过的 id 一个字都不动（错就让人自己看见）。
   */
  const setOwner = (owner: string) => {
    const next = { ...form, owner };
    if (owner === "role" && form.id === "9004") next.id = "1012";
    if (owner === "monster" && form.id === "1012") next.id = "9004";
    setForm(next);
  };

  const problems: string[] = [];
  // 释放音效（#1767）：与音效配置同一条路径判据
  const audioProblem = audioFileProblem(form.castAudio);
  if (audioProblem) problems.push(`释放音效：${audioProblem}`);
  // id 段位与归属必须一致（#1696）：段位就是归属的另一种写法，配错了会造出
  // 「客户端按角色技能显示、服务端 AI 从不释放」的行
  const idOwner = ownerOfConfigId(form.id.trim(), "skill");
  if (!idOwner) {
    problems.push(`id 必须是${idRuleText("skill")}`);
  } else if (idOwner !== form.owner) {
    problems.push(
      `id ${form.id.trim()} 属于${SKILL_OWNER_LABELS[idOwner]}段，归属要选「${SKILL_OWNER_LABELS[idOwner]}」（或换个 id）`,
    );
  }
  if (!form.label.trim()) problems.push("技能名不能为空");
  const stateful = form.category === "2";
  /** 自身 / 状态技能没有目标可贴（#1752）：目标伴随特效那一栏禁用并压成 0 */
  const selfTargeted = form.targetType === "3" || stateful;
  /** 区域技能（0）恒跟随鼠标释放，不可自动释放、不要求选中目标 */
  const isPlaceSkill = !form.isBasicAttack && form.targetType === "0";
  if (stateful && !form.statusId) problems.push("状态型技能必须指定要挂载的状态");
  // 行为联动校验（#1166）：与服务端 assertSkillConsistency 同口径
  if (form.behavior === "status" && form.category !== "2") problems.push("行为是「自身状态」的技能，分类必须是状态");
  if (form.behavior !== "status" && form.category === "2") problems.push("状态型技能（分类 2）的行为必须是「自身状态」");
  if (form.behavior === "dash" && form.targetType !== "0") problems.push("行为是「自身突进」的技能，目标类型必须是区域");
  for (const message of [
    checkNumber(form.cooldown, { name: "1 级冷却", min: 0, max: SKILL_COOLDOWN_LIMIT }),
    checkNumber(form.distance, { name: "施法距离", min: 0, max: 100_000 }),
    stateful ? null : checkNumber(form.rate, { name: "倍率", min: 0, max: 100 }),
  ]) {
    if (message) problems.push(message);
  }

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      id: form.id.trim(),
      // 归属由 form 决定，id 段位已经在校验段对齐过（#1696）
      owner: form.owner as CreateSkill["owner"],
      label: form.label.trim(),
      icon: form.icon.trim(),
      // 角色技能靠这一列进对应职业的技能列表；怪物技能服务端按全职业处理
      occupation: (form.owner === "role" ? form.occupation : "4") as CreateSkill["occupation"],
      // 基础攻击（#1743）：标记 + 固定值一起发，不依赖表单里残留的字符串
      isBasicAttack: form.isBasicAttack,
      category: (form.isBasicAttack ? "0" : form.category) as CreateSkill["category"],
      targetType: (form.isBasicAttack ? "1" : form.targetType) as CreateSkill["targetType"],
      behavior: (form.isBasicAttack ? "attack" : form.behavior) as CreateSkill["behavior"],
      action: form.action.trim(),
      // 冷却 / 蓝耗按等级（#1684）：这个简易表单只给 1 级，细调进「编辑」；
      // 基础攻击的冷却也可配（#2392），蓝耗建行后到「编辑」里调
      cooldowns: [Number(form.cooldown)],
      mpCosts: [0],
      distance: Number(form.distance),
      aoeRadius: Number(form.aoeRadius),
      maxTargets: Number(form.maxTargets),
      levelReq: form.isBasicAttack ? 1 : undefined,
      statusId: form.isBasicAttack ? "" : form.statusId,
      requireTarget: form.isBasicAttack ? true : isPlaceSkill ? false : !stateful,
      // 自动释放（#1748）：基础攻击固定开 —— 它是自动战斗的默认出手技能。
      // 区域技能固定关（跟随鼠标释放）；普通技能新建时不给这个字段（沿用服务端默认 0），要开进「编辑」勾
      canAuto: form.isBasicAttack ? true : isPlaceSkill ? false : undefined,
      // 动作伴随特效（#1742）：0 = 不选（只播动作）；基础攻击也能配（#1755）
      effectId: Number(form.effectId),
      // 目标伴随特效（#1752）：自身 / 状态技能没有目标可贴、怪物技能拿不到目标位置 —— 压成 0
      targetEffectId: selfTargeted || form.owner !== "role" ? 0 : Number(form.targetEffectId),
      // 释放音效（#1767）：普通攻击也走这里配（原 warrior_attack 已下线）
      castAudio: form.castAudio.trim(),
      // 状态型不配倍率（服务端 assertSkillConsistency 也只要求主动技能有倍率）
      damageCoefficients: stateful && !form.isBasicAttack ? [] : [{ baseType: "physicalAttack", baseTypeRate: Number(form.rate) }],
    });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title="新增技能"
      hint={
        <>
          id 按归属分段：角色技能 1000~8999、怪物技能 9000~9999（段位与归属必须一致）。
          角色技能建完直接进对应职业的技能列表，玩家按技能点升级；怪物技能建完要去「怪物配置」
          挂到具体的怪，服务端 AI 才会释放。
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
      {/* 基础攻击技能（#1743）：勾上后下面几项锁定、提交时按固定值写 */}
      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface-0/40 p-4">
        <input type="checkbox" className="mt-0.5" checked={form.isBasicAttack} onChange={toggleBasicAttack} />
        <span className="text-xs">
          <span className="font-medium text-ink-1">是否为基础攻击技能</span>
          <span className="mt-1 block leading-relaxed text-ink-5">
            每个职业的「普通攻击」（客户端左键点怪放的那一发）。
            勾上后分类主动、目标单体、行为单体攻击、等级需求 1、不挂状态、没有任何特殊效果；
            冷却 / 蓝耗 / 动作速度 / 倍率按等级可配、可以升级，也能绑快捷键。
          </span>
        </span>
      </label>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="归属" hint="角色技能进技能栏（客户端按配置渲染）；怪物技能由服务端 AI 释放">
          <Select value={form.owner} onChange={(event) => setOwner(event.target.value)}>
            {SKILL_OWNER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="id" hint={form.owner === "monster" ? "怪物技能：9000~9999" : "角色技能：1000~8999"}>
          <Input value={form.id} onChange={(event) => set("id", event.target.value)} />
        </Field>
        <Field label="技能名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        {form.owner === "role" ? (
          <Field label="职业归属" hint="决定它出现在哪个职业的技能列表里（全职业 = 三栏都有）">
            <Select value={form.occupation} onChange={(event) => set("occupation", event.target.value)}>
              {Object.entries(OCCUPATION_LABELS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="分类" hint={form.isBasicAttack ? "基础攻击固定为主动" : "释放后做什么"}>
          <Select value={form.category} disabled={form.isBasicAttack} onChange={(event) => set("category", event.target.value)}>
            {Object.entries(SKILL_CATEGORY_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="目标类型"
          hint={form.isBasicAttack ? "基础攻击固定为单体" : "区域(0)恒跟随鼠标位置释放，不可自动释放、不要求选中目标"}
        >
          <Select value={form.targetType} disabled={form.isBasicAttack} onChange={(event) => set("targetType", event.target.value)}>
            {Object.entries(SKILL_TARGET_TYPE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="释放行为" hint={form.isBasicAttack ? "基础攻击固定为单体攻击" : "#1166：突进带出区域目标、状态带出状态分类"}>
          <Select value={form.behavior} disabled={form.isBasicAttack} onChange={(event) => setBehavior(event.target.value)}>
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
          rootDir="skill"
          placeholder="skill/1001"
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
        <Field label="1 级冷却（秒）" hint={form.isBasicAttack ? "基础攻击也可配（默认 1 秒）；建行后进「编辑」调蓝耗；0 = 不限制" : "建行后进「编辑」按等级继续加档；0 = 不限制"}>
          <Input value={form.cooldown} onChange={(event) => set("cooldown", event.target.value)} />
        </Field>
        <Field label="施法距离" hint="状态型忽略距离">
          <Input value={form.distance} onChange={(event) => set("distance", event.target.value)} />
        </Field>
        <Field label="挂载状态" hint={form.isBasicAttack ? "基础攻击不挂状态" : "状态型必填"}>
          <Select value={form.statusId} disabled={form.isBasicAttack} onChange={(event) => set("statusId", event.target.value)}>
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
      {/* 特效资源与 8 方向偏移在「特效管理」页维护，这里只选（#1742） */}
      <div className="mt-4">
        <EffectField
          value={form.effectId}
          onChange={(value) => set("effectId", value)}
          targetValue={form.targetEffectId}
          onTargetChange={(value) => set("targetEffectId", value)}
          targetDisabled={selfTargeted || form.owner !== "role"}
          targetDisabledHint={
            form.owner !== "role"
              ? "怪物技能的施法广播里只有「怪 + 技能 id」，没有目标与落点的位置 —— 客户端算不出贴哪。请改用「动作伴随特效」"
              : undefined
          }
        />
      </div>
      {/* 释放音效（#1767）：普攻也在编辑弹窗里配（原「战士普通攻击音」已下线） */}
      <div className="mt-4">
        <AudioField
          label="释放音效"
          hint="释放这个技能时播的一次性音效（audio/ 下，带扩展名）；空 = 不播"
          value={form.castAudio}
          onChange={(path) => set("castAudio", path)}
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
 * 两种归属都能新增 / 删除（#1696）：
 * - **角色技能**：id 1000–8999，`occupation` 决定进哪个职业的技能列表（客户端按快照重建，
 *   新技能不需要改客户端代码）；删除不拦已学档案 —— 配置没了只是不再显示；
 * - **怪物技能**：id 9000–9999；删被怪物挂载引用中的技能会被服务端拒绝（先去怪物页解绑）。
 * 写操作要 `gameConfig:write`。
 */
export function SkillsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({
    keyword: "",
    owner: "",
    category: "",
    occupation: "",
    behavior: "",
    targetType: "",
    canAuto: "",
    basic: "",
    hasStatus: "",
    hasEffect: "",
    minLevelReq: "",
    maxLevelReq: "",
  });
  const [query, setQuery] = useState(draft);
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
  /** 边框清单（与物品 / 礼包同源）：挂载预拉，本页只引用 key；效果跟随边框清单自己的配置 */
  const [borderItems, setBorderItems] = useState<AppearanceItem[]>([]);
  const borderOptions = useMemo(() => appearanceOptions("border", borderItems), [borderItems]);

  /** 拉状态清单（「挂载状态」下拉用） */
  const reloadStatuses = useCallback(async () => {
    try {
      const result = await statusesApi.list({ page: 1, size: 100 });
      setStatusOptions(result.list);
    } catch {
      /* 挂载状态下拉拉不到不影响主流程：编辑时保留原值即可 */
    }
  }, []);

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
      setData(await skillsApi.list({
        page,
        size,
        keyword: query.keyword || undefined,
        owner: (query.owner || undefined) as "role" | "monster" | undefined,
        category: (query.category || undefined) as "0" | "1" | "2" | "3" | undefined,
        occupation: (query.occupation || undefined) as "1" | "2" | "3" | "4" | undefined,
        behavior: (query.behavior || undefined) as "attack" | "status" | "dash" | undefined,
        targetType: (query.targetType || undefined) as "0" | "1" | "2" | "3" | undefined,
        canAuto: (query.canAuto || undefined) as "0" | "1" | undefined,
        basic: (query.basic || undefined) as "0" | "1" | undefined,
        hasStatus: (query.hasStatus || undefined) as "0" | "1" | undefined,
        hasEffect: (query.hasEffect || undefined) as "0" | "1" | undefined,
        minLevelReq: query.minLevelReq ? Number(query.minLevelReq) : undefined,
        maxLevelReq: query.maxLevelReq ? Number(query.maxLevelReq) : undefined,
      }));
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
    // 只在挂载时拉一次（状态数量很少，不需要随筛选变化重拉）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitSearch = () => {
    setPage(1);
    setQuery({ ...draft, keyword: draft.keyword.trim() });
  };

  const resetSearch = () => {
    const empty = {
      keyword: "",
      owner: "",
      category: "",
      occupation: "",
      behavior: "",
      targetType: "",
      canAuto: "",
      basic: "",
      hasStatus: "",
      hasEffect: "",
      minLevelReq: "",
      maxLevelReq: "",
    };
    setDraft(empty);
    setPage(1);
    setQuery(empty);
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

  /** 新建技能：成功后就地翻到第 1 页（新 id 未必落在当前页的第几条） */
  const submitCreate = async (value: CreateSkill): Promise<boolean> => {
    try {
      const created = await skillsApi.create(value);
      // 角色技能建完就能用（客户端按配置渲染技能列表），怪物技能还得挂到具体的怪
      toastSuccess(
        created.owner === "monster"
          ? `已新增怪物技能「${created.label}」，去「怪物配置」挂到具体的怪才会释放`
          : `已新增角色技能「${created.label}」，玩家现在就能在技能列表里看到并升级`,
      );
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
    // 角色技能也能删（#1696）：说清「已学过的角色只会不再显示」，免得以为会坏档
    const extra =
      item.owner === "monster"
        ? "被怪物挂载引用中的技能会被拒绝，需先在「怪物配置」解绑。"
        : "已经学过它的角色存档会留下一个无效条目 —— 不再显示、不参与战斗，存档不会坏。";
    if (!window.confirm(`确定删除技能「${item.label}」（${item.id}）？${extra}`)) return;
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
        description={<>角色与怪物同一张表（归属区分），都能新增 / 删除（#1696）—— id 按归属分段：
            角色 1000~8999、怪物 9000~9999。角色技能建完直接进对应职业的技能列表；怪物技能建完
            要在「怪物配置」里挂到具体的怪才会被释放。保存后随配置快照下发客户端 ——
            动作锁一律跟随动画（全技能通用，不可配），状态型技能必须指定要挂载的状态。
            「基础攻击」是该职业的普通攻击（客户端左键点怪放的那一发）：身份字段固定，冷却 / 蓝耗 / 动作速度 / 倍率按等级可配、可升级。</>}
      />

      <FilterBar loading={loading} onSearch={submitSearch} onReset={resetSearch}>
        <Field width="w-48" label="id / 技能名 / 描述">
          <Input
            value={draft.keyword}
            placeholder="模糊匹配"
            onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
          />
        </Field>
        <Field width="w-24" label="归属">
          <Select value={draft.owner} onChange={(event) => setDraft({ ...draft, owner: event.target.value })}>
            <option value="">全部</option>
            {SKILL_OWNER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
        </Field>
        <Field width="w-24" label="分类">
          <Select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>
            <option value="">全部</option>
            {Object.entries(SKILL_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field width="w-24" label="职业">
          <Select value={draft.occupation} onChange={(event) => setDraft({ ...draft, occupation: event.target.value })}>
            <option value="">全部</option>
            {Object.entries(OCCUPATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field width="w-28" label="行为">
          <Select value={draft.behavior} onChange={(event) => setDraft({ ...draft, behavior: event.target.value })}>
            <option value="">全部</option>
            {Object.entries(SKILL_BEHAVIOR_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field width="w-24" label="目标">
          <Select value={draft.targetType} onChange={(event) => setDraft({ ...draft, targetType: event.target.value })}>
            <option value="">全部</option>
            {Object.entries(SKILL_TARGET_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field width="w-20" label="自动">
          <Select value={draft.canAuto} onChange={(event) => setDraft({ ...draft, canAuto: event.target.value })}>
            {YES_NO_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
        <Field width="w-20" label="基础攻击">
          <Select value={draft.basic} onChange={(event) => setDraft({ ...draft, basic: event.target.value })}>
            {YES_NO_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
        <Field width="w-24" label="挂状态">
          <Select value={draft.hasStatus} onChange={(event) => setDraft({ ...draft, hasStatus: event.target.value })}>
            {YES_NO_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
        <Field width="w-24" label="有特效">
          <Select value={draft.hasEffect} onChange={(event) => setDraft({ ...draft, hasEffect: event.target.value })}>
            {YES_NO_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
        <Field width="w-24" label="最低等级">
          <Input type="number" min={0} value={draft.minLevelReq} onChange={(event) => setDraft({ ...draft, minLevelReq: event.target.value })} />
        </Field>
        <Field width="w-24" label="最高等级">
          <Input type="number" min={0} value={draft.maxLevelReq} onChange={(event) => setDraft({ ...draft, maxLevelReq: event.target.value })} />
        </Field>
      </FilterBar>

      <Card
        title="技能列表"
        actions={
          <>
            {loading ? <Spinner /> : null}
            <Button size="xs" disabled={!canWrite} onClick={() => setCreating(true)}>
              新增技能
            </Button>
          </>
        }
        description={readOnlyHint(canWrite, "修改养成配置")}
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
                <th className={thClass}>等级</th>
                <th className={thClass}>目标</th>
                <th className={thClass}>行为</th>
                <th className={thClass}>动作</th>
                <th className={thClass}>范围</th>
                <th className={thClass}>消耗</th>
                <th className={thClass}>倍率</th>
                <th className={thClass}>特效 / 音效</th>
                <th className={thClass}>特殊效果</th>
                <th className={thClass}>自动</th>
                <th className={thClass}>挂载状态</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                const status = item.statusId ? statusOptions.find((row) => row.id === item.statusId) : null;
                return (
                  <tr key={item.id} className="transition hover:bg-surface-4/30">
                    <td className={tdClass}>
                      <GameIcon path={item.icon} alt={item.label} />
                    </td>
                    <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                    <td className={`${tdClass} font-medium text-ink-1`}>
                      <span className="flex items-center gap-2">
                        {item.label}
                        {/* 基础攻击（#1743）：每个职业的普通攻击，身份字段固定、可升级 */}
                        {item.isBasicAttack ? <Badge tone="jade">基础攻击</Badge> : null}
                      </span>
                    </td>
                    <td className={tdClass}>
                      <Badge tone={item.owner === "monster" ? "warn" : "gold"}>{SKILL_OWNER_LABELS[item.owner] ?? item.owner}</Badge>
                    </td>
                    <td className={tdClass}>{SKILL_CATEGORY_LABELS[item.category] ?? item.category}</td>
                    <td className={tdClass}>{OCCUPATION_LABELS[item.occupation] ?? item.occupation}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{item.levelReq > 0 ? `Lv.${item.levelReq}` : "—"}</td>
                    <td className={tdClass}>{SKILL_TARGET_TYPE_LABELS[item.targetType] ?? item.targetType}</td>
                    <td className={tdClass}>{SKILL_BEHAVIOR_LABELS[item.behavior] ?? item.behavior}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{item.action || <span className="text-ink-6">（不播）</span>}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      <div>距离 {item.distance || "不限"}</div>
                      <div className="mt-0.5 text-ink-5">半径 {item.aoeRadius || item.distance || 0} · 上限 {item.maxTargets || 8}</div>
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      <div>Lv.1 冷却 {item.cooldowns[0] ?? 0}s · 蓝 {item.mpCosts[0] ?? 0}</div>
                      <div className="mt-0.5 text-ink-5">
                        {Math.max(item.cooldowns.length, item.mpCosts.length) > 1
                          ? `${Math.max(item.cooldowns.length, item.mpCosts.length)} 档：${item.cooldowns[0] ?? 0}→${item.cooldowns[item.cooldowns.length - 1] ?? 0}s / 蓝 ${item.mpCosts[0] ?? 0}→${item.mpCosts[item.mpCosts.length - 1] ?? 0}`
                          : "单档"}
                      </div>
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{coefficientSummary(item)}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      <div>动作：{item.effect ? item.effect.name : "（无）"}</div>
                      <div className="mt-0.5 text-ink-5">目标：{item.targetEffect ? item.targetEffect.name : "（无）"}</div>
                      <div className="mt-0.5 text-ink-5">音效：{item.castAudio || "（无）"}</div>
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{specialSummary(item)}</td>
                    <td className={tdClass}>
                      <Badge tone={item.canAuto ? "jade" : "muted"}>{item.canAuto ? "可自动" : "手动"}</Badge>
                      {item.autoBorderKey ? <div className="mt-0.5 font-mono text-[10px] text-ink-5">{item.autoBorderKey}</div> : null}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      <div>{status ? status.label : item.statusId || <span className="text-ink-6">（不挂）</span>}</div>
                      {status && item.statusId ? <div className="mt-0.5 text-ink-5 font-mono">{item.statusId}</div> : null}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                    <td className={`${tdClass} text-right`}>
                      <div className="flex justify-end gap-2">
                        <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => {
                            setEditing(item);
                            setDialogOpen(true);
                          }}
                        >
                          编辑
                        </Button>
                        {/* 角色技能也能删（#1696）：已学过的存档只留一个查不到配置的键，不显示也不参战 */}
                        <Button size="xs" className="text-ember-hi"
 variant="ghost"
 
 disabled={!canWrite || removingId === item.id}
 loading={removingId === item.id}
 onClick={() => void removeSkill(item)}
                        >
                          删除
                        </Button>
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
        borderOptions={borderOptions}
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
