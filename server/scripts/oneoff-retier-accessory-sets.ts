/**
 * 一次性脚本：7 配饰部位重排 18 档并按角色面板重算属性（#2081）
 *
 *   cd server && node --disable-warning=ExperimentalWarning -r ts-node/register \
 *     scripts/oneoff-retier-accessory-sets.ts            # 干跑：只打印要写什么
 *   同上 + ` --apply`                                    # 真写库（先改基础件，再整表重建变体）
 *
 * ## 这刀写什么
 *
 * `equipments` 里除武器 / 衣服之外的 7 个部位（`helmet` / `wristband` / `belt` / `shoes`
 * 各 1 件通用，`ring` / `necklace` / `accessories` 各 3 职业版）共 234 件，原来按
 * #1995 的 **1 / 11 / 21 … 171** 每 10 级一档、属性是纯占位线性（`[10×(N-1), 10×N]`）。
 * 等级上限收到 60 之后（#2073），11–18 档根本穿不上，且 60 级角色裸身物攻 5,235，
 * 全身装备才给 180 —— 等于没有。
 *
 * 重排成用户定的 18 档（#2081）：
 *
 * | 档 | `level` | 套装 | 属性基准 |
 * |---:|---:|---|---|
 * | 1–8 | 1 / 5 / 10 / 15 / 20 / 30 / 40 / 50 | 赤焰轻甲 … 雷霆裂空 | 该级角色裸身面板 |
 * | 9–18 | 61 / 121 / … / 601 | 雷霆天罚 … 龙鳞帝尊 | 60 级面板 × 2^(转次−1) |
 *
 * 转生档的 `level` = 第 N 转后角色的**累计等级**（`1 + 门槛 60×N`），与 #2077 的转生
 * BOSS 同一套；穿戴上服务端判的是 `totalLevelOf(level, reborn_offset)`，所以正好卡在
 * 「转完才能穿」。
 *
 * ## 属性从哪来
 *
 * **不发明公式**：面板直接取 `role_level_curves` 的四条曲线（与角色属性同一份配置、
 * 同一个纯函数 `buildRoleLevelRow`），再按部位固定占比切：
 *
 * ```
 * 防具每件：血 5% / 攻 2% / 防 6.5%
 * 饰品每件：血 3.5% / 攻 5.5% / 防 2%
 * → 7 件合计 血 +30.5% / 攻 +24.5% / 防 +32%
 * ```
 *
 * 攻击部位沿用现有设计：主攻 = 该职业对应的攻字段，另两攻 = 主攻 ÷ 10，三防平铺。
 * `hp_recover` 保持 0、卖价沿用 `level × 10`（经济口径本轮不动）。
 *
 * ## 变体怎么跟上
 *
 * 变体行是**最终值**（#655），不是现算的。改完基础件必须重算它的 15 行 —— 这里直接调
 * `rebuildEquipmentVariants()`（唯一一份展开实现）。**前提是全库变体都没有漂移**
 * （没有任何一行被单独调过），脚本会先算漂移量，`--apply` 时只要漂移 > 0 就中止。
 *
 * ## 只碰 7 个部位的 18 套
 *
 * 判据是「`slot` 在 7 个部位里 且 `tags` 含 18 套名之一」。武器 / 衣服（`weapon` /
 * `cloth`）一律不碰 —— 它们有自己的 101 档（#2025）与素材。
 */

import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module";
import { GameConfigModule } from "../src/modules/game-config/game-config.module";
import { GameConfigService } from "../src/modules/game-config/game-config.service";
import { RoleLevelCurveRepository } from "../src/database/repositories/role-level-curve.repository";
import { buildRoleLevelRow, type RoleLevelCurveSegment } from "../src/common/constants/role-level-curve";
import type { EquipmentListItemDto } from "../src/modules/game-config/dto/equipment.dto";
import type { ConfigAttributesDto, ConfigAttributeRangeDto } from "../src/modules/game-config/dto/title.dto";
import type { RoleLevelRow } from "../src/database/rows";

const apply = process.argv.includes("--apply");

/** 18 套名（顺序 = 档位顺序，与 #1995 落库时一致 —— 名字不变，只有等级与属性变） */
const SET_NAMES = [
  "赤焰轻甲", "赤焰战神", "赤焰焚天",
  "玄冰凝霜", "玄冰寒魄", "玄冰封龙",
  "雷霆厉电", "雷霆裂空", "雷霆天罚",
  "幽冥鬼影", "幽冥噬魂", "幽冥魔君",
  "圣光虔信", "圣光审判", "圣光裁决",
  "龙鳞锐甲", "龙鳞破军", "龙鳞帝尊",
];

/**
 * 档位表：`level` 写进装备（穿戴门槛），`baseLevel` 是算属性用的面板等级，
 * `rebirth` 非 0 时倍率 = 2^(rebirth−1)（用户口径「每转翻倍」）。
 */
interface Tier {
  index: number;
  set: string;
  level: number;
  baseLevel: number;
  rebirth: number;
}

const TIERS: Tier[] = [
  { index: 1, set: "赤焰轻甲", level: 1, baseLevel: 1, rebirth: 0 },
  { index: 2, set: "赤焰战神", level: 5, baseLevel: 5, rebirth: 0 },
  { index: 3, set: "赤焰焚天", level: 10, baseLevel: 10, rebirth: 0 },
  { index: 4, set: "玄冰凝霜", level: 15, baseLevel: 15, rebirth: 0 },
  { index: 5, set: "玄冰寒魄", level: 20, baseLevel: 20, rebirth: 0 },
  { index: 6, set: "玄冰封龙", level: 30, baseLevel: 30, rebirth: 0 },
  { index: 7, set: "雷霆厉电", level: 40, baseLevel: 40, rebirth: 0 },
  { index: 8, set: "雷霆裂空", level: 50, baseLevel: 50, rebirth: 0 },
  { index: 9, set: "雷霆天罚", level: 61, baseLevel: 60, rebirth: 1 },
  { index: 10, set: "幽冥鬼影", level: 121, baseLevel: 60, rebirth: 2 },
  { index: 11, set: "幽冥噬魂", level: 181, baseLevel: 60, rebirth: 3 },
  { index: 12, set: "幽冥魔君", level: 241, baseLevel: 60, rebirth: 4 },
  { index: 13, set: "圣光虔信", level: 301, baseLevel: 60, rebirth: 5 },
  { index: 14, set: "圣光审判", level: 361, baseLevel: 60, rebirth: 6 },
  { index: 15, set: "圣光裁决", level: 421, baseLevel: 60, rebirth: 7 },
  { index: 16, set: "龙鳞锐甲", level: 481, baseLevel: 60, rebirth: 8 },
  { index: 17, set: "龙鳞破军", level: 541, baseLevel: 60, rebirth: 9 },
  { index: 18, set: "龙鳞帝尊", level: 601, baseLevel: 60, rebirth: 10 },
];

/** 部位：防具（六项平铺 + 血）与饰品（3 职业版，主攻分职业） */
const ARMOR_SLOTS = ["helmet", "wristband", "belt", "shoes"] as const;
const JEWEL_SLOTS = ["ring", "necklace", "accessories"] as const;
const ALL_SLOTS = [...ARMOR_SLOTS, ...JEWEL_SLOTS] as const;

/** 部位占比（占该档角色裸身面板的百分比） */
const RATIO = {
  armor: { hp: 0.05, attack: 0.02, defense: 0.065 },
  jewel: { hp: 0.035, attack: 0.055, defense: 0.02 },
} as const;

/** 职业码 → 主攻字段（与 #1995 落库口径一致） */
const OCCUPATIONS = [
  { code: "1", label: "战士", field: "physicalAttack" as const },
  { code: "2", label: "魔法师", field: "magicAttack" as const },
  { code: "3", label: "道士", field: "taoistAttack" as const },
];

// 档位表必须与上面 18 套名一一对齐（顺序错了 = 套装名与等级串位）
if (TIERS.length !== SET_NAMES.length || TIERS.some((tier, index) => tier.set !== SET_NAMES[index])) {
  throw new Error("TIERS 与 SET_NAMES 顺序不一致");
}

/** 倍率：转生档每转翻倍，普通档 1 */
function multiplierOf(tier: Tier): number {
  return tier.rebirth > 0 ? 2 ** (tier.rebirth - 1) : 1;
}

/** 按整数拍区间（下限 ≤ 上限恒成立，因为面板本身单调且比例为同一常数） */
function rangeOf(min: number, max: number): ConfigAttributeRangeDto {
  const low = Math.round(min);
  const high = Math.round(max);
  return { min: low, max: Math.max(low, high) };
}

/** 防具：六项攻防平铺 + 生命 */
function armorAttributes(panel: RoleLevelRow, tier: Tier): ConfigAttributesDto {
  const mult = multiplierOf(tier);
  const ratio = RATIO.armor;
  const hp = Math.round(panel.max_hp * ratio.hp * mult);
  const attack = rangeOf(panel.physical_attack_min * ratio.attack * mult, panel.physical_attack_max * ratio.attack * mult);
  const defense = rangeOf(panel.physical_defense_min * ratio.defense * mult, panel.physical_defense_max * ratio.defense * mult);
  return {
    maxHp: hp,
    hpRecover: 0,
    physicalAttack: { ...attack },
    magicAttack: { ...attack },
    taoistAttack: { ...attack },
    physicalDefense: { ...defense },
    magicDefense: { ...defense },
    taoistDefense: { ...defense },
  };
}

/** 饰品：按职业把主攻放到对应字段，另两攻 = 主攻 ÷ 10，三防平铺 */
function jewelAttributes(panel: RoleLevelRow, tier: Tier, occupation: string): ConfigAttributesDto {
  const mult = multiplierOf(tier);
  const ratio = RATIO.jewel;
  const hp = Math.round(panel.max_hp * ratio.hp * mult);
  const main = rangeOf(panel.physical_attack_min * ratio.attack * mult, panel.physical_attack_max * ratio.attack * mult);
  const side: ConfigAttributeRangeDto = { min: Math.floor(main.min / 10), max: Math.floor(main.max / 10) };
  const defense = rangeOf(panel.physical_defense_min * ratio.defense * mult, panel.physical_defense_max * ratio.defense * mult);
  const pick = OCCUPATIONS.find((row) => row.code === occupation)?.field ?? "physicalAttack";
  const attributes: ConfigAttributesDto = {
    maxHp: hp,
    hpRecover: 0,
    physicalAttack: { ...side },
    magicAttack: { ...side },
    taoistAttack: { ...side },
    physicalDefense: { ...defense },
    magicDefense: { ...defense },
    taoistDefense: { ...defense },
  };
  attributes[pick] = { ...main };
  return attributes;
}

/** 该部位该档该职业的目标属性 */
function attributesOf(slot: string, panel: RoleLevelRow, tier: Tier, occupation: string): ConfigAttributesDto {
  return (ARMOR_SLOTS as ReadonlyArray<string>).includes(slot)
    ? armorAttributes(panel, tier)
    : jewelAttributes(panel, tier, occupation);
}

/** 行属于哪一档：`tags` 里的套装名（#1995 落库时就是这一个标签） */
function tierOfRow(row: EquipmentListItemDto): Tier | null {
  const tags: string[] = Array.isArray(row.tags) ? row.tags : [];
  return TIERS.find((tier) => tags.includes(tier.set)) ?? null;
}

/** 变体行偏离「基础件 × 前后缀倍率」的行数（整表重建会覆盖运营手调过的值 → 先数） */
function variantDrift(
  svc: GameConfigService,
  bases: EquipmentListItemDto[],
): { count: number; samples: string[] } {
  const meta = svc.getEquipmentMeta();
  const baseById = new Map(bases.map((row) => [row.id, row]));
  const rateOf = (prefix: number, suffix: number) => (meta.prefixRates[prefix] ?? 1) * (meta.suffixRates[suffix] ?? 1);
  let count = 0;
  const samples: string[] = [];
  for (let page = 1; page <= 500; page++) {
    const result = svc.listVariantPage({ page, size: 100 });
    for (const row of result.list) {
      const base = baseById.get(row.baseId);
      if (!base) continue;
      const rate = rateOf(row.prefix, row.suffix);
      const expected: Array<[number, number]> = [
        [base.attributes.maxHp, row.attributes.maxHp],
        [base.attributes.hpRecover, row.attributes.hpRecover],
        [base.attributes.physicalAttack.max, row.attributes.physicalAttack.max],
        [base.attributes.physicalDefense.max, row.attributes.physicalDefense.max],
      ];
      const drifted = expected.some(([baseValue, rowValue]) => Math.abs(Math.round(baseValue * rate) - rowValue) > 1);
      if (!drifted) continue;
      count += 1;
      if (samples.length < 5) samples.push(`${row.id}（基础件 血 ${base.attributes.maxHp} × ${rate} ≠ 血 ${row.attributes.maxHp}）`);
    }
    if (page * 100 >= result.total) break;
  }
  return { count, samples };
}

/** 千分位（打印用） */
function group(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule.register({ realtime: false }), {
    logger: ["error", "warn"],
  });
  try {
    const svc = app.select(GameConfigModule).get(GameConfigService);
    const curves = app.get(RoleLevelCurveRepository).listAll();

    // —— 曲线分组：4 条 × 1 段（#2073 落库后就是这个形状）——
    const grouped: Record<string, RoleLevelCurveSegment[]> = {};
    for (const segment of curves) {
      (grouped[segment.curve] ??= []).push(segment);
    }
    for (const key of ["exp", "hp", "attack_max", "defense_max"]) {
      if (!grouped[key]?.length) throw new Error(`曲线 ${key} 没有段，拒绝继续（先确认 #2073 已落库）`);
    }

    // —— 面板：每个用到的 baseLevel 只算一次 ——
    const panels = new Map<number, RoleLevelRow>();
    for (const level of new Set(TIERS.map((tier) => tier.baseLevel))) {
      const row = buildRoleLevelRow(grouped, level);
      if (!row) throw new Error(`曲线缺 ${level} 级，算不出面板`);
      panels.set(level, row);
    }

    // —— 现有基础件：只取 7 个部位 ——
    const all: EquipmentListItemDto[] = [];
    for (let page = 1; page <= 200; page++) {
      const result = svc.listEquipments({ page, size: 100 });
      all.push(...result.list);
      if (page * 100 >= result.total) break;
    }
    const targets = all.filter(
      (row) => (ALL_SLOTS as ReadonlyArray<string>).includes(row.slot) && tierOfRow(row) !== null,
    );
    const untouched = all.filter(
      (row) => (ALL_SLOTS as ReadonlyArray<string>).includes(row.slot) && tierOfRow(row) === null,
    );
    if (untouched.length > 0) {
      throw new Error(
        `7 个部位里有 ${untouched.length} 件不属于 18 套（tags 里没有套装名）：` +
          untouched.slice(0, 5).map((row) => `${row.id}（${row.tags}）`).join("、"),
      );
    }

    // —— 计划：逐档逐部位的期望值 ——
    interface Plan {
      row: EquipmentListItemDto;
      tier: Tier;
      level: number;
      sellPrice: number;
      attributes: ConfigAttributesDto;
    }
    const plan: Plan[] = [];
    for (const tier of TIERS) {
      const panel = panels.get(tier.baseLevel)!;
      const rows = targets.filter((row) => tierOfRow(row)?.index === tier.index);
      if (rows.length !== ARMOR_SLOTS.length + JEWEL_SLOTS.length * OCCUPATIONS.length) {
        throw new Error(
          `第 ${tier.index} 档（${tier.set}）应有 13 件，实际 ${rows.length} 件：` +
            rows.map((row) => row.id).join("、"),
        );
      }
      for (const row of rows) {
        const occupation = row.occupation ?? "4";
        plan.push({
          row,
          tier,
          level: tier.level,
          sellPrice: tier.level * 10,
          attributes: attributesOf(row.slot, panel, tier, occupation),
        });
      }
    }
    if (plan.length !== targets.length) {
      throw new Error(`计划 ${plan.length} 件 ≠ 目标 ${targets.length} 件`);
    }

    // —— 打印：每档一行看形状 ——
    console.log(`档位 ${TIERS.length} · 部位 ${ALL_SLOTS.length} · 基础件 ${plan.length} 件 · 变体 ${plan.length * 15} 行`);
    console.log("\n档   level  套装        倍率     面板（血 / 攻 / 防）            防具每件（血 / 攻 / 防）        饰品每件（血 / 主攻 / 防）");
    for (const tier of TIERS) {
      const panel = panels.get(tier.baseLevel)!;
      const armor = plan.find((item) => item.tier.index === tier.index && item.row.slot === "helmet")!;
      const jewel = plan.find((item) => item.tier.index === tier.index && item.row.slot === "ring" && item.row.occupation === "1")!;
      const a = armor.attributes;
      const j = jewel.attributes;
      console.log(
        `${String(tier.index).padStart(2)}  ${String(tier.level).padStart(5)}  ${tier.set.padEnd(10, " ")}` +
          `×${String(multiplierOf(tier)).padEnd(6)} ` +
          `${group(panel.max_hp).padStart(8)} / ${group(panel.physical_attack_min)}~${group(panel.physical_attack_max)} / ${group(panel.physical_defense_min)}~${group(panel.physical_defense_max)}` +
          `   ${group(a.maxHp).padStart(9)} / ${group(a.physicalAttack.min)}~${group(a.physicalAttack.max)} / ${group(a.physicalDefense.min)}~${group(a.physicalDefense.max)}` +
          `   ${group(j.maxHp).padStart(9)} / ${group(j.physicalAttack.min)}~${group(j.physicalAttack.max)} / ${group(j.physicalDefense.min)}~${group(j.physicalDefense.max)}`,
      );
    }

    // —— 合计核对：7 件（防具 4 + 饰品 3）相对面板的占比 ——
    const last = TIERS[TIERS.length - 1];
    const samplePanel = panels.get(60)!;
    const sumOf = (tier: Tier) => {
      const armor = plan.filter((item) => item.tier.index === tier.index && (ARMOR_SLOTS as ReadonlyArray<string>).includes(item.row.slot));
      // 饰品 3 件各取「战士版」（三职业版只差主攻字段，另两攻与三防同值）
      const jewels = plan.filter(
        (item) =>
          item.tier.index === tier.index &&
          (JEWEL_SLOTS as ReadonlyArray<string>).includes(item.row.slot) &&
          item.row.occupation === "1",
      );
      const hp = armor.reduce((sum, item) => sum + item.attributes.maxHp, 0) + jewels.reduce((sum, item) => sum + item.attributes.maxHp, 0);
      const atkMax = armor.reduce((sum, item) => sum + item.attributes.physicalAttack.max, 0) + jewels.reduce((sum, item) => sum + item.attributes.physicalAttack.max, 0);
      const defMax = armor.reduce((sum, item) => sum + item.attributes.physicalDefense.max, 0) + jewels.reduce((sum, item) => sum + item.attributes.physicalDefense.max, 0);
      return { hp, atkMax, defMax };
    };
    const one = sumOf(TIERS[8]); // 1 转 = 60 级面板 ×1
    console.log(
      `\n7 件合计（1 转 / 基准 60 级面板 ${group(samplePanel.max_hp)} 血 / ${group(samplePanel.physical_attack_max)} 攻 / ${group(samplePanel.physical_defense_max)} 防）：` +
        `血 ${group(one.hp)}（${((one.hp / samplePanel.max_hp) * 100).toFixed(1)}%）· ` +
        `攻 ${group(one.atkMax)}（${((one.atkMax / samplePanel.physical_attack_max) * 100).toFixed(1)}%）· ` +
        `防 ${group(one.defMax)}（${((one.defMax / samplePanel.physical_defense_max) * 100).toFixed(1)}%）`,
    );
    const top = sumOf(last);
    console.log(
      `10 转（×${multiplierOf(last)}）：血 ${group(top.hp)} · 攻 ${group(top.atkMax)} · 防 ${group(top.defMax)}（合计，7 件）`,
    );

    // —— 漂移检查 ——
    const drift = variantDrift(svc, all);
    console.log(`\n变体漂移：${drift.count} 行${drift.count > 0 ? `（如 ${drift.samples.join("、")}）` : "（全部等于 基础件 × 倍率，可安全整表重建）"}`);

    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（先改 234 件基础件，再整表重建变体）。");
      return;
    }
    if (drift.count > 0) {
      console.error("\n中止：变体行与「基础件 × 倍率」不一致，整表重建会覆盖运营逐行调过的值。先处理漂移再跑。");
      process.exitCode = 1;
      return;
    }

    // 批量期间不重装配置（每件 touchRuntime 一次 = 全量重装 1 万条变体）
    const patched = svc as unknown as { touchRuntime: () => void };
    const original = patched.touchRuntime.bind(svc);
    patched.touchRuntime = () => {};

    const started = Date.now();
    try {
      for (const item of plan) {
        svc.updateEquipment(item.row.id, {
          level: item.level,
          sellPrice: item.sellPrice,
          attributes: item.attributes,
        });
      }
    } finally {
      patched.touchRuntime = original;
    }
    console.log(`\n基础件写完：${plan.length} 件（${Date.now() - started}ms）`);

    const rebuilt = svc.rebuildEquipmentVariants();
    console.log(`变体重建：${rebuilt.bases} 个基础件 × ${rebuilt.combos} 组合 = ${rebuilt.variants} 行`);
    console.log("\n--apply 完成。");
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
