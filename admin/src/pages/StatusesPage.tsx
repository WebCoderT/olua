import { useCallback, useEffect, useState } from "react";
import { formatTime, PERMISSION, SKILL_OWNER_LABELS, SKILL_OWNER_OPTIONS, STATUS_SOURCE_LABELS, statusesApi } from "../api";
import type { CreateStatus, PageResult, SkillEffect, Status, StatusLevel, UpdateStatus } from "../api";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { GameIcon } from "../components/GameImage";
import { loadSkillEffects } from "../components/effect-library";
import {
  SKILL_EFFECT_CATEGORY_LABELS,
  SKILL_EFFECT_CATEGORY_VALUES,
  SKILL_EFFECT_DIRECTION_COUNT,
  SKILL_EFFECT_LAYER_LABELS,
  SKILL_EFFECT_PLAY_MODE_LABELS,
  countConfiguredSkillEffectDirections,
  normalizeSkillEffectOffsets,
  type SkillEffectLayer,
  type SkillEffectPlayMode,
} from "../../../server/src/common/constants/skill-effect";
import { IconField } from "../components/ImagePicker";
// id 段位规则（#1696）：与接口 400 同一份正则、同一句提示 —— 别在页面里另写一套
import { idRuleText, ownerOfConfigId } from "../../../server/src/common/constants/config-id";
import { anyPickerOpen } from "../components/pickerStack";
import { DescriptionField, FormFooter, ProblemList } from "../components/form-bits";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";

/** 弹窗表单值：等级倍率以字符串承载，空串 = 该格不调整（不是 0） */
interface StatusForm {
  label: string;
  icon: string;
  duration: string;
  source: string;
  /**
   * 身上持续特效（#1685）：选一条「技能特效」记录（**不限类别**），0 = 没配。
   *
   * 资源 / 8 方向偏移 / 缩放 / 播放形态全在记录里配 —— 这一页只做选择，
   * 想把光挪到胸口就去「技能特效」页拖那条记录。
   */
  effectId: string;
  description: string;
  /** 控制标记 */
  stun: boolean;
  root: boolean;
  silence: boolean;
  /** 按等级的面板属性调整值（#1674 / #1713）：行 = 等级，每格是字符串（空串 = 这一项该级不调整） */
  levels: LevelRowForm[];
}

/** 11 项倍率的列定义（顺序 = 服务端 `STATUS_LEVEL_RATIO_KEYS`，两边一致别各自排） */
const RATIO_FIELDS: Array<{ key: keyof StatusLevel; label: string; hint: string }> = [
  { key: "maxHp", label: "血上限", hint: "1.1 = 100 血变 110；0.9 = 降低" },
  { key: "maxMp", label: "法上限", hint: "1.1 = ×1.1；小于 1 就是降低" },
  { key: "physicalAttack", label: "物攻", hint: "区间两端同时乘" },
  { key: "magicAttack", label: "魔攻", hint: "" },
  { key: "taoistAttack", label: "道攻", hint: "" },
  { key: "physicalDefense", label: "物防", hint: "" },
  { key: "magicDefense", label: "魔防", hint: "" },
  { key: "taoistDefense", label: "道防", hint: "" },
  { key: "critRate", label: "暴击率", hint: "乘在基础暴击率上，结果裁到 0~1" },
  { key: "critDamage", label: "暴伤", hint: "结果不低于 1" },
  { key: "hpRecover", label: "回血", hint: "每秒回血" },
];

/** 一格倍率（字符串：空串 = 该格不调整） */
type LevelRowForm = Record<string, string>;

/** 倍率上限（与 `STATUS_LEVEL_RATIO_LIMIT` 一致：10，界面与库里同一个数；下限 0） */
const RATIO_LIMIT = 10;

/** 等级档数上限（与接口的 `STATUS_LEVEL_MAX` 一致） */
const LEVEL_MAX = 50;

/** 一档模型 → 表单行 */
function toLevelRow(level: StatusLevel): LevelRowForm {
  const row: LevelRowForm = {};
  for (const field of RATIO_FIELDS) {
    const value = level[field.key];
    row[field.key as string] = typeof value === "number" ? String(value) : "";
  }
  return row;
}

function toForm(item: Status): StatusForm {
  const control = item.controlFlags ?? { stun: false, root: false, silence: false };
  return {
    label: item.label,
    icon: item.icon,
    duration: String(item.duration),
    source: item.source,
    effectId: String(item.effectId ?? 0),
    description: item.description,
    stun: control.stun === true,
    root: control.root === true,
    silence: control.silence === true,
    levels: (item.levels ?? []).map(toLevelRow),
  };
}

/** 数字字段校验（空串由调用方决定是「不设置」还是「必填」） */
function checkNumber(text: string, options: { min: number; max: number; name: string }): string | null {
  const value = Number(text);
  if (!Number.isFinite(value)) return `${options.name}必须是数字`;
  if (value < options.min) return `${options.name}不能小于 ${options.min}`;
  if (value > options.max) return `${options.name}不能大于 ${options.max}`;
  return null;
}

/**
 * 身上持续特效：从「技能特效」库里选一条记录（#1685）
 *
 * 用户口径：「状态配置中，是关联特效，不是自成一派，关联的就是技能特效中的数据」。
 * 所以这里**只做选择**：资源 / 8 方向偏移 / 缩放 / 播放形态全在「技能特效」页配一次，
 * 状态行只存一个 id —— 同一个「身上有光」不再有两份配置可以对不齐。
 *
 * **不限类别**（用户已确认）：类别决定的是技能侧「贴谁 + 用哪个参考物对齐」，
 * 而状态特效永远贴在自己身上，选哪一类是运营的美术选择。所以下拉把全部记录按类别分组列出来。
 *
 * 选中的记录在这里给一行摘要（类别 / 播放形态 / 层级 / 缩放 / 已配方向数 / 资源路径）：
 * 去掉挂点工作台之后，运营至少要能一眼看出「这条是不是那个会动的东西」。
 */
function StatusEffectField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const [list, setList] = useState<SkillEffect[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadSkillEffects()
      .then((items) => {
        if (!cancelled) setList(items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const selected = list.find((item) => String(item.id) === value) ?? null;
  const configured = selected ? countConfiguredSkillEffectDirections(normalizeSkillEffectOffsets(selected.offsets)) : 0;
  return (
    <Field
      label="身上特效"
      hint="关联一条「技能特效」记录（不限类别）；资源 / 8 方向偏移 / 缩放 / 播放形态都在那一页配。0 = 只在图标栏显示"
    >
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="0">（不配置）</option>
        {SKILL_EFFECT_CATEGORY_VALUES.map((category) => {
          const options = list.filter((item) => item.category === category);
          if (options.length === 0) return null;
          return (
            <optgroup key={category} label={SKILL_EFFECT_CATEGORY_LABELS[category]}>
              {options.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.name}（#{item.id}）
                </option>
              ))}
            </optgroup>
          );
        })}
        {/* 记录被删 / 列表还没拉到：保留原值，避免保存时被悄悄清空 */}
        {value !== "0" && !selected ? <option value={value}>#{value}（未在列表中）</option> : null}
      </Select>
      {failed ? (
        <p className="mt-2 text-xs text-ember-hi">特效库读取失败：稍后重开弹窗再试（不影响保存其它字段）</p>
      ) : null}
      {selected ? (
        <p className="mt-2 text-xs text-ink-5">
          {SKILL_EFFECT_CATEGORY_LABELS[selected.category as keyof typeof SKILL_EFFECT_CATEGORY_LABELS] ?? selected.category}
          {" · "}
          {SKILL_EFFECT_PLAY_MODE_LABELS[selected.playMode as SkillEffectPlayMode] ?? selected.playMode}
          {" · "}
          {SKILL_EFFECT_LAYER_LABELS[selected.layer as SkillEffectLayer] ?? selected.layer}
          {" · 缩放 ×"}
          {selected.scale}
          {" · 已配 "}
          {configured}/{SKILL_EFFECT_DIRECTION_COUNT} 个方向
          {" · "}
          <code className="text-ink-4">{selected.resource}</code>
        </p>
      ) : value === "0" && !failed ? (
        <p className="mt-2 text-xs text-ink-5">没配身上特效：只在图标栏显示图标。</p>
      ) : null}
    </Field>
  );
}

/**
 * 状态配置编辑弹窗（#367 / #1713）
 *
 * 状态 = 一段持续效果：图标 + 身上特效 + **按等级的属性调整倍率** + 控制标记。
 * 等级表每格填的是直接倍率（1.1 = 面板 ×1.1），多条状态相乘；留空 = 该格不调整。
 * 格挡 / 攻防倍率与叠层 / 周期已整块下线，这里不再有那些维度。
 *
 * `owner` / `id` 是行身份，不可改；状态 id 被技能 `statusId` 引用，删行会让引用方变隐形状态。
 */
/**
 * 新建状态（#1696）
 *
 * 只开基础六项：id / 归属 / 名称 / 持续 / 来源 / 分类。等级曲线、控制标记、身上特效
 * 都在「编辑」里配 —— 新建时一次铺 20 个输入框，运营填完还是得回去看一遍。
 *
 * id 段位与归属必须一致（角色 2000~8999 / 怪物 9000~9999）：校验读的是服务端
 * `config-id` 那份规则，与接口 400 是同一句话。
 */
function StatusCreateDialog({
  open,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  onCancel: () => void;
  onSubmit: (value: CreateStatus) => Promise<boolean>;
}) {
  const emptyForm = () => ({ id: "2003", owner: "role", label: "", duration: "10", source: "skill" });
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(emptyForm());
    setSubmitting(false);
  }, [open]);

  if (!open) return null;

  const set = (key: keyof ReturnType<typeof emptyForm>, value: string) => setForm({ ...form, [key]: value });
  /** 切换归属时把「还没改过的默认 id」换到对应段（只换默认值，手填的不动） */
  const setOwner = (owner: string) => {
    const next = { ...form, owner };
    if (owner === "role" && form.id === "9003") next.id = "2003";
    if (owner === "monster" && form.id === "2003") next.id = "9003";
    setForm(next);
  };

  const problems: string[] = [];
  // id 段位与归属必须一致（#1696）：段位就是归属的另一种写法，配错了就是「配了但没效果」
  const idOwner = ownerOfConfigId(form.id.trim(), "status");
  if (!idOwner) {
    problems.push(`id 必须是${idRuleText("status")}`);
  } else if (idOwner !== form.owner) {
    problems.push(
      `id ${form.id.trim()} 属于${SKILL_OWNER_LABELS[idOwner]}段，归属要选「${SKILL_OWNER_LABELS[idOwner]}」（或换个 id）`,
    );
  }
  if (!form.label.trim()) problems.push("状态名不能为空");
  const durationProblem = checkNumber(form.duration, { name: "持续时间", min: 0, max: 86400 });
  if (durationProblem) problems.push(durationProblem);

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      id: form.id.trim(),
      owner: form.owner as CreateStatus["owner"],
      label: form.label.trim(),
      duration: Number(form.duration),
      source: form.source as CreateStatus["source"],
    });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title="新增状态"
      hint={
        <>
          id 按归属分段：角色状态 2000~8999、怪物状态 9000~9999（段位与归属必须一致）。
          建完进「编辑」配按等级属性调整 / 控制标记 / 身上特效 —— 刚建出来是一个纯表现状态。
        </>
      }
      size="md"
      onClose={onCancel}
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
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="归属" hint="角色状态挂给玩家 / 怪物状态挂给怪物">
          <Select value={form.owner} onChange={(event) => setOwner(event.target.value)}>
            {SKILL_OWNER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="id" hint={form.owner === "monster" ? "怪物状态：9000~9999" : "角色状态：2000~8999"}>
          <Input value={form.id} onChange={(event) => set("id", event.target.value)} />
        </Field>
        <Field label="状态名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="持续时间（秒）" hint="重复获得时从获得时刻重新计时，不叠层">
          <Input type="number" min={0} value={form.duration} onChange={(event) => set("duration", event.target.value)} />
        </Field>
        <Field label="来源">
          <Select value={form.source} onChange={(event) => set("source", event.target.value)}>
            {Object.entries(STATUS_SOURCE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <ProblemList problems={problems} tone="warn" />
    </Modal>
  );
}

function StatusEditDialog({
  open,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  initial: Status | null;
  onCancel: () => void;
  onSubmit: (value: UpdateStatus) => Promise<boolean>;
}) {
  const [form, setForm] = useState<StatusForm | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !initial) return;
    setForm(toForm(initial));
    setSubmitting(false);
  }, [open, initial]);

  if (!open || !form || !initial) return null;

  const set = <K extends keyof StatusForm>(key: K, value: StatusForm[K]) => setForm({ ...form, [key]: value });
  /** 改某一级的某一格（`key` 是 RATIO_FIELDS 里的属性名） */
  const setRatio = (index: number, key: string, value: string) =>
    set(
      "levels",
      form.levels.map((row, i) => (i === index ? { ...row, [key]: value } : row)),
    );
  /** 新加一档：11 格全空（= 这一级暂不改任何属性） */
  const addLevel = () =>
    set("levels", [...form.levels, Object.fromEntries(RATIO_FIELDS.map((field) => [field.key as string, ""]))]);

  const problems: string[] = [];
  if (!form.label.trim()) problems.push("状态名不能为空");
  const durationProblem = checkNumber(form.duration, { name: "持续时间", min: 0, max: 86400 });
  if (durationProblem) problems.push(durationProblem);
  // 身上特效（#1685）：只存记录 id，没有可校验的数值 —— 记录存不存在由服务端拦
  // （下拉里也列不出不存在的 id，只有「记录被删」那种历史值会留在表单里）

  // 按等级的属性调整值（#1713）：逐格校验，消息带「第几级 + 哪一项」——
  // 「有一格不合法」而说不出是哪一格，运营只能一行行试
  form.levels.forEach((row, index) => {
    for (const field of RATIO_FIELDS) {
      const text = row[field.key as string] ?? "";
      if (text.trim() === "") continue;
      const message = checkNumber(text, {
        name: `第 ${index + 1} 级的「${field.label}」`,
        min: 0,
        max: RATIO_LIMIT,
      });
      if (message) problems.push(message);
    }
  });

  const canSubmit = problems.length === 0 && !submitting;

  const submit = async () => {
    setSubmitting(true);
    await onSubmit({
      label: form.label.trim(),
      icon: form.icon.trim(),
      duration: Number(form.duration),
      source: form.source as UpdateStatus["source"],
      effectId: Number(form.effectId) || 0,
      description: form.description.trim(),
      // 空串不写（= 该级该维度不调整）；整表为空数组 = 没有等级曲线
      levels: form.levels.map((row) => {
        const level: StatusLevel = {};
        for (const field of RATIO_FIELDS) {
          const text = (row[field.key as string] ?? "").trim();
          if (text === "") continue;
          (level as Record<string, number>)[field.key as string] = Number(text);
        }
        return level;
      }),
      controlFlags: { stun: form.stun, root: form.root, silence: form.silence },
    });
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title={
        <>
          编辑状态 · {initial.id}
          <span className="ml-2 text-xs font-normal text-ink-5">
            {SKILL_OWNER_LABELS[initial.owner] ?? initial.owner}归属
          </span>
        </>
      }
      hint="归属与 id 是行身份，不可改。状态 id 被技能的「挂载状态」引用，改名不影响引用，改 id 不行（没有改 id 的入口）。"
      /* 宽表：下面「按等级属性调整」是 11 个倍率列 + 等级 + 删除（#1706）——
         `lg`（768px）还要横向滚，`xl` 才装得下；页面里其余弹窗仍是各自的档 */
      size="xl"
      /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <FormFooter submitting={submitting} canSubmit={canSubmit} onCancel={onCancel} onSubmit={() => void submit()} />
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="状态名">
          <Input value={form.label} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="来源">
          <Select value={form.source} onChange={(event) => set("source", event.target.value)}>
            {Object.entries(STATUS_SOURCE_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="持续（秒）" hint="重复获得从获得时刻重新计时，不叠层">
          <Input type="number" min={0} max={86400} value={form.duration} onChange={(event) => set("duration", event.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <IconField
          label="图标路径"
          hint="resources 相对路径，不含扩展名"
          rootDir="skill"
          placeholder="skill/2009"
          value={form.icon}
          onChange={(path) => set("icon", path)}
        />
        <StatusEffectField value={form.effectId} onChange={(next) => set("effectId", next)} />
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-ink-4">
            按等级属性调整（#1674 / #1713）：行 = 技能等级，整份替换；每格填倍率（1.1 = 面板 ×1.1，0.9 = 降低），留空 = 该级该项不调整
          </span>
          <Button variant="outline" className="px-2.5 py-1 text-xs" disabled={form.levels.length >= LEVEL_MAX} onClick={addLevel}>
            加一级
          </Button>
        </div>
        <div className="rounded-xl border border-line bg-surface-0/40 p-4">
          {form.levels.length === 0 ? (
            <p className="text-xs text-ink-5">
              没有等级曲线：这个状态在任何技能等级下都不调整面板属性。
              状态技能想做「越练越厚」，就在这里每级加一行。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="text-ink-5">
                    <th className="px-1 pb-2 text-left font-medium">等级</th>
                    {RATIO_FIELDS.map((field) => (
                      <th key={field.key} className="px-1 pb-2 text-left font-medium" title={field.hint}>
                        {field.label}
                      </th>
                    ))}
                    <th className="px-1 pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {form.levels.map((row, index) => (
                    <tr key={index}>
                      <td className="whitespace-nowrap px-1 py-1 text-ink-5">Lv.{index + 1}</td>
                      {RATIO_FIELDS.map((field) => (
                        <td key={field.key} className="px-1 py-1">
                          <Input
                            type="number"
                            min={0}
                            max={RATIO_LIMIT}
                            step={0.01}
                            placeholder="—"
                            /* 11 列并排（#1706）：`w-20` 时 13 列要 ~1080px，`xl` 也装不满；
                               数值最多 `-10` / `0.05` 这种宽度，`w-16` 够放且一屏不横滚 */
                            className="w-16"
                            aria-label={`第 ${index + 1} 级的「${field.label}」`}
                            value={row[field.key as string] ?? ""}
                            onChange={(event) => setRatio(index, field.key as string, event.target.value)}
                          />
                        </td>
                      ))}
                      <td className="px-1 py-1">
                        <Button
                          variant="ghost"
                          className="px-2 py-1 text-xs text-ember-hi"
                          onClick={() =>
                            set(
                              "levels",
                              form.levels.filter((_, i) => i !== index),
                            )
                          }
                        >
                          删除
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-ink-6">
            这一层填的是<b>直接倍率</b>：1.1 = 面板 ×1.1（100 血变 110），0.9 = ×0.9（降低），
            作用在血 / 蓝 / 三攻三防 / 暴击 / 回血上；多个状态同时挂着时<b>相乘</b>。
            #1713 起状态不再有格挡 / 攻防倍率，也不再叠层与周期结算。
          </p>
        </div>
      </div>
      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">控制标记（勾上即生效；眩晕与麻痹在服务端是同一条判据）</span>
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input type="checkbox" checked={form.stun} onChange={(event) => set("stun", event.target.checked)} />
            眩晕 / 麻痹（禁止移动与出手）
          </label>
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input type="checkbox" checked={form.root} onChange={(event) => set("root", event.target.checked)} />
            定身（只禁止移动）
          </label>
          <label className="flex items-center gap-2 text-xs text-ink-3">
            <input type="checkbox" checked={form.silence} onChange={(event) => set("silence", event.target.checked)} />
            沉默（只禁止出手）
          </label>
        </div>
      </div>
      <DescriptionField value={form.description} onChange={(value) => set("description", value)} />
      <ProblemList problems={problems} />
    </Modal>
  );
}

/**
 * 按等级调整的列表摘要（#1674）
 *
 * 只报「几档 + 最高一级那几项」，不把 11 项全铺开：列表这一格是用来回答
 * 「这个状态有没有等级曲线 / 大概多强」的，细节进编辑弹窗看。
 */
function levelsSummary(levels: StatusLevel[]): string {
  if (levels.length === 0) return "";
  const top = levels[levels.length - 1] ?? {};
  const parts: string[] = [];
  for (const field of RATIO_FIELDS) {
    const value = top[field.key];
    if (typeof value !== "number" || value === 0) continue;
    parts.push(`${field.label} ×${value}`);
  }
  return `${levels.length} 档${parts.length ? ` · 满级 ${parts.join(" / ")}` : ""}`;
}

/**
 * 控制标记的列表摘要（#826 第三批；#1713 起层数与周期已下线）
 *
 * 与「等级调整」分开一列：那边是「面板怎么变」，这里是「挂着的这段时间能不能动」。
 */
function behaviourSummary(status: Status): string {
  const parts: string[] = [];
  const control = status.controlFlags ?? { stun: false, root: false, silence: false };
  if (control.stun) parts.push("眩晕");
  else if (control.root) parts.push("定身");
  else if (control.silence) parts.push("沉默");
  return parts.join(" · ");
}

/**
 * 状态配置管理（#367，养成配置第十页）
 *
 * 与技能同一张表的姊妹页：**角色与怪物同表**（`owner` 区分），#1696 起可新增 / 删除 ——
 * id 按归属分段（角色 2000~8999 / 怪物 9000~9999），删除时被技能 `statusId` 引用的会被
 * 拒绝并点名。等级倍率由服务端在属性汇总时消费，改完随快照下发即生效。
 */
export function StatusesPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", owner: "" });
  const [query, setQuery] = useState({ keyword: "", owner: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Status> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Status | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** 新建弹窗（#1696） */
  const [creating, setCreating] = useState(false);
  /** 删除中的状态 id（行内按钮 loading，防重复点） */
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await statusesApi.list({ page, size, keyword: query.keyword || undefined, owner: (query.owner || undefined) as "role" | "monster" | undefined }));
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

  const submitDialog = async (value: UpdateStatus): Promise<boolean> => {
    if (!editing) return false;
    try {
      await statusesApi.update(editing.id, value);
      toastSuccess(`状态「${value.label ?? editing.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /** 新建状态（#1696）：成功后就地翻到第 1 页，再进「编辑」细调 */
  const submitCreate = async (value: CreateStatus): Promise<boolean> => {
    try {
      const created = await statusesApi.create(value);
      toastSuccess(`已新增状态「${created.label}」（${created.id}），进「编辑」配等级曲线与身上特效`);
      setCreating(false);
      setPage(1);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /**
   * 删除状态（#1696）
   *
   * 被技能 `statusId` 引用时服务端会 400 并点名是哪个技能 —— 这句提示先讲清楚，
   * 免得运营点完才发现「删不掉」却不知道该改哪。
   */
  const removeStatus = async (item: Status) => {
    if (
      !window.confirm(
        `确定删除状态「${item.label}」（${item.id}）？被技能的「挂载状态」引用时会被拒绝（会点名是哪个技能），需先改技能再删。`,
      )
    ) {
      return;
    }
    setRemovingId(item.id);
    try {
      await statusesApi.remove(item.id);
      toastSuccess(`状态「${item.label}」已删除`);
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
        title="状态配置"
        description={<>角色与怪物同一张表（归属区分），可新增 / 删除（#1696）—— id 按归属分段：角色 2000~8999、
            怪物 9000~9999。删除时被技能「挂载状态」引用的会被拒绝并点名。
            等级表填的是直接倍率（1.1 = ×1.1），多条状态相乘；留空 = 该格不调整。</>}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="id / 状态名">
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
        title="状态列表"
        actions={
          <>
            {loading ? <Spinner /> : null}
            <Button className="px-2.5 py-1 text-xs" disabled={!canWrite} onClick={() => setCreating(true)}>
              新增状态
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
                <th className={thClass}>状态名</th>
                <th className={thClass}>归属</th>
                <th className={thClass}>来源</th>
                <th className={thClass}>持续</th>
                <th className={thClass}>等级调整</th>
                <th className={thClass}>控制</th>
                <th className={thClass}>特效</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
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
                    <td className={tdClass}>{STATUS_SOURCE_LABELS[item.source] ?? item.source}</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{item.duration}s</td>
                    <td className={`${tdClass} text-xs text-ink-4`}>
                      {levelsSummary(item.levels ?? []) || <span className="text-ink-6">（无等级曲线）</span>}
                    </td>
                    <td className={`${tdClass} text-xs text-ink-4`}>{behaviourSummary(item) || <span className="text-ink-6">（无控制）</span>}</td>
                    <td className={`${tdClass} max-w-[220px] truncate text-xs text-ink-4`} title={item.effect?.resource ?? ""}>
                      {item.effect ? (
                        <>
                          {item.effect.name}
                          <span className="ml-1 text-ink-5">
                            · #{item.effect.id} · {SKILL_EFFECT_PLAY_MODE_LABELS[item.effect.playMode as SkillEffectPlayMode] ?? item.effect.playMode}
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-6">（仅图标）</span>
                      )}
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
                        <Button
                          variant="ghost"
                          className="px-2.5 py-1 text-xs text-ember-hi"
                          disabled={!canWrite || removingId === item.id}
                          loading={removingId === item.id}
                          onClick={() => void removeStatus(item)}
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

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的状态" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <StatusCreateDialog open={creating} onCancel={() => setCreating(false)} onSubmit={submitCreate} />

      <StatusEditDialog
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />
    </div>
  );
}
