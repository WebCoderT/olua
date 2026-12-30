import { Input, Notice } from "./ui";

/** 区间型属性的六项（与 ConfigAttributes / MonsterAttributes 的区间字段一一对应；展示名在这里） */
export const RANGE_FIELDS = [
  { key: "physicalAttack", label: "物攻", full: "物理攻击" },
  { key: "magicAttack", label: "魔攻", full: "魔法攻击" },
  { key: "taoistAttack", label: "道攻", full: "道术攻击" },
  { key: "physicalDefense", label: "物防", full: "物理防御" },
  { key: "magicDefense", label: "魔防", full: "魔法防御" },
  { key: "taoistDefense", label: "道防", full: "道术防御" },
] as const;

export type RangeKey = (typeof RANGE_FIELDS)[number]["key"];

/** 单值属性的两个键（`maxHp` / `hpRecover`） */
export type ScalarKey = "maxHp" | "hpRecover";

/** 区间交叉（min > max）的键集合；空 = 合法（即时提示用，权威在服务端 DTO） */
export function crossedRangeKeys(attributes: Record<RangeKey, { min: number; max: number }>): string[] {
  return RANGE_FIELDS.filter(({ key }) => attributes[key].min > attributes[key].max).map(({ key }) => key);
}

/** 数值输入统一口径：非负整数 */
export const toCount = (value: string) => Math.max(0, Math.floor(Number(value) || 0));

/**
 * 标量行（有 maxHp 字段的配置才显示；怪物属性只有六项区间）
 *
 * `label` 给编辑表单（写全「每 5 秒回血」，让人明白单位不是每秒）；
 * `short` 给窄地方用的两列对比网格（卡片里那一格只有 ~70px，全名会截成「每 5 …」）。
 * 同一属性的两个名字定义在同一行，**卡片与表单不许各写一份**（#1733）。
 */
export const SCALAR_ROWS: ReadonlyArray<{ key: ScalarKey; label: string; short: string }> = [
  { key: "maxHp", label: "生命上限", short: "生命" },
  { key: "hpRecover", label: "每 5 秒回血", short: "回血" },
];

/**
 * 属性编辑网格（称号 / 战魂 / 军衔 / 装备 / 时装 / 怪物六处编辑表单共用）
 *
 * 通用形状：标题 + 网格（可选 maxHp / hpRecover 两行 + 六项攻防区间）+ 越界提示。
 * 属性一律**整份提交、整份替换**（服务端口径），所以八项全部展示、全部回填。
 * `onChange` 收整份新对象；越界集合由调用方算好传入（canSubmit 也要用同一份）。
 */
export function AttributesGrid<A extends { maxHp?: number; hpRecover?: number } & Record<RangeKey, { min: number; max: number }>>({
  attributes,
  onChange,
  header,
  crossed,
}: {
  attributes: A;
  onChange: (next: A) => void;
  /** 网格上方的说明标题（各表单措辞不同：属性加成 / 基础属性 / 六项攻防区间…） */
  header: string;
  /** 越界（min > max）的属性键集合，非空时在网格下标红 */
  crossed: string[];
}) {
  const setRange = (key: RangeKey, side: "min" | "max", value: string) => {
    const parsed = toCount(value);
    onChange({ ...attributes, [key]: { ...attributes[key], [side]: parsed } });
  };

  return (
    <div>
      <span className="mb-2 block text-xs font-medium text-ink-4">{header}</span>
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-2">
        {"maxHp" in attributes
          ? SCALAR_ROWS.map(({ key, label }) => (
              <div key={key} className="flex items-center justify-between gap-2">
                <span className="shrink-0 whitespace-nowrap text-xs text-ink-4">{label}</span>
                {/* 宽度给外层：`Input` 自带 `w-full`，写在自己的 className 上会与基础类打架 */}
                <div className="w-28">
                  <Input
                    type="number"
                    min={0}
                    value={attributes[key] ?? 0}
                    onChange={(event) => onChange({ ...attributes, [key]: toCount(event.target.value) })}
                  />
                </div>
              </div>
            ))
          : null}
        {RANGE_FIELDS.map(({ key, label: fieldLabel }) => (
          <div key={key} className="flex items-center justify-between gap-2">
            <span className="shrink-0 whitespace-nowrap text-xs text-ink-4">{fieldLabel}</span>
            <div className="flex items-center gap-1">
              <div className="w-20">
                <Input
                  type="number"
                  min={0}
                  aria-label={`${fieldLabel}下限`}
                  value={attributes[key].min}
                  onChange={(event) => setRange(key, "min", event.target.value)}
                />
              </div>
              <span className="text-xs text-ink-6">~</span>
              <div className="w-20">
                <Input
                  type="number"
                  min={0}
                  aria-label={`${fieldLabel}上限`}
                  value={attributes[key].max}
                  onChange={(event) => setRange(key, "max", event.target.value)}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      {crossed.length > 0 ? (
        <Notice tone="ember">以下属性的下限不能大于上限：{crossed.join("、")}。</Notice>
      ) : null}
    </div>
  );
}
