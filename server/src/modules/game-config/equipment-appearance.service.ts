import { Injectable, Logger } from "@nestjs/common";
import fs from "node:fs";
import path from "node:path";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import {
  appearanceEffectProblem,
  appearanceKeyProblem,
  effectiveAppearanceEffect,
  EQUIPMENT_APPEARANCE_LIMITS,
  EQUIPMENT_PREFIX_MAX,
  EQUIPMENT_SUFFIX_MAX,
  EQUIPMENT_TIER_MAX,
  normalizeAppearanceLabel,
} from "../../common/constants/equipment-appearance";
import type { AppearanceEffect } from "../../common/constants/equipment-appearance";
import { EquipmentAppearanceRow } from "../../database/rows";
import { EquipmentAppearanceRepository } from "../../database/repositories/equipment-appearance.repository";
import { EquipmentRepository } from "../../database/repositories/equipment.repository";
import {
  AppearanceAssignmentDto,
  AppearanceItemDto,
  AppearanceResourceScanDto,
  CustomAppearanceDto,
  EquipmentAppearanceDto,
  EquipmentBackgroundDto,
  EquipmentBorderDto,
  UpdateEquipmentBackgroundDto,
  UpdateEquipmentBorderDto,
} from "./dto/equipment-appearance.dto";

/**
 * 装备外观（#695）：边框 + 详情背景的「谁用哪个 key」
 *
 * ## 表长什么样
 * 单行表（`equipment_appearance`），四列 JSON：前后缀→边框、前后缀→详情背景、
 * 特殊装备→边框、特殊装备→详情背景。边框 / 背景的素材本体与资源清单都在客户端
 * （`configs/border` / `configs/background` 有与磁盘文件一一对应的守卫），
 * 这里只管「哪个组合 / 哪件装备用哪个 key」—— 运营换组合不重打客户端包。
 *
 * ## 读法
 * `appearance()` 每次现读库（与 `GuideSettingsService` 同一取向）：
 * 调用方只有快照（进游戏一次）与管理端（改完回读），频率极低。
 *
 * ## 空表就是空（#1605）
 * **库里的数据是唯一事实来源**：行缺失 / 某一列是 `[]` → 读出来就是空清单、空映射、
 * 空绑定，**不再回落出厂映射**（那组 `border-30135…` / `bg-16000…` 常量已删）。
 * 启动也不补行 —— 否则运营把两页清空后重启，15 条看不懂的编号又冒出来，
 * 与「配置只由人导入导出」的方向冲突。
 *
 * ## 坏数据自愈
 * JSON 可能被手改坏：坏条目丢掉、好条目留下（自定义表 / 清单与本表同一手法）；
 * 坏的 `effect` 只丢 effect、条目保留。**半配的映射表**（非空但没盖满当前档数）
 * 也照实返回，保存时由 `assertFullCoverage` 拒掉并说清缺哪几个组合 ——
 * 不再拿「整表回落出厂」把问题盖住。
 *
 * ## 档数是动态的（#697）
 * 前后缀档位可在管理端增删（equipment_meta 文案 / 倍率数组，1~10 档）。
 * 「全覆盖」的口径因此跟着档数走：非空的映射表必须恰好覆盖当前档数的每种组合；
 * 空表 = 这半边还没配，允许保存（管理端从头配时的第一步）。
 *
 * ## 保存 = 整边替换（#699 拆边）
 * 边框 / 背景在管理端是两个独立页面，各自整份读写自己的半边（`getBorder` / `updateBorder`
 * 与 `getBackground` / `updateBackground`），另一边两列原样保留 —— 两个页面互不覆盖。
 * 校验放在写库之前：非空的组合表恰好全覆盖且不重复、key 格式合法、effect 合法、
 * 自定义装备标识唯一。任何一条不合法 → 40000 且**整边不落库**。
 */
@Injectable()
export class EquipmentAppearanceService {
  private readonly logger = new Logger(EquipmentAppearanceService.name);

  constructor(
    private readonly repository: EquipmentAppearanceRepository,
    private readonly equipments: EquipmentRepository,
  ) {}

  /**
   * 当前前后缀档数（从 equipment_meta 文案长度派生，#697）
   *
   * 用**文案**长度而不是倍率长度：客户端拼品质名读的是文案，档位的「存在」以有名字为准
   * （两者在管理端保存时被校验等长，手改库弄不一致时以文案为准更贴近玩家所见）。
   * meta 缺行 / JSON 坏了 → 回落出厂档数（5 × 3）：外观表此时的口径宁旧勿崩。
   */
  private tiers(): { prefixCount: number; suffixCount: number } {
    const fallback = () => ({ prefixCount: EQUIPMENT_PREFIX_MAX + 1, suffixCount: EQUIPMENT_SUFFIX_MAX + 1 });
    const meta = this.equipments.getMeta();
    if (!meta) return fallback();
    const count = (text: string): number => {
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) return 0;
        return parsed.filter((item) => typeof item === "string" && item.trim() !== "").length;
      } catch {
        return 0;
      }
    };
    const clamp = (value: number, atLeast: number) => Math.min(Math.max(value, atLeast), EQUIPMENT_TIER_MAX);
    return {
      prefixCount: clamp(count(meta.prefix_labels), 1),
      suffixCount: clamp(count(meta.suffix_labels), 1),
    };
  }

  /** 单边读 · 边框页（#699 起边框 / 背景是两个独立页面，各自整份读写自己的半边） */
  getBorder(): EquipmentBorderDto {
    return this.getKind("border") as EquipmentBorderDto;
  }

  /** 行缺失时的空行（#1605：不写任何出厂映射，读出来就是「还没配」） */
  private emptyRow(): EquipmentAppearanceRow {
    return {
      id: 1,
      borders: "[]",
      backgrounds: "[]",
      custom_borders: "[]",
      custom_backgrounds: "[]",
      border_items: "[]",
      background_items: "[]",
      updated_at: 0,
    };
  }

  /** 单边读 · 背景页 */
  getBackground(): EquipmentBackgroundDto {
    return this.getKind("background") as EquipmentBackgroundDto;
  }

  /** 整份读（配置快照用；updatedAt 客户端不消费，但保持与管理端同一形状，少一套映射） */
  appearance(): EquipmentAppearanceDto {
    const border = this.getKind("border");
    const background = this.getKind("background");
    return {
      borders: border.assignments,
      backgrounds: background.assignments,
      customBorders: border.customs,
      customBackgrounds: background.customs,
      updatedAt: border.updatedAt,
    };
  }

  /**
   * 单边替换（#699）：只写自己这边的两列，**另一边原样保留** ——
   * 边框页和背景页可以各自独立保存，互不覆盖（整份替换会让后保存的页面
   * 把先保存页面的改动冲掉）。
   *
   * 校验不过 → 40000 且**整边不落库**（本边半新半旧比整边旧更难排查）。
   */
  updateBorder(dto: UpdateEquipmentBorderDto): EquipmentBorderDto {
    this.updateKind("border", dto.assignments ?? [], dto.customs ?? [], dto.items);
    return this.getBorder();
  }

  /** 单边替换 · 背景页 */
  updateBackground(dto: UpdateEquipmentBackgroundDto): EquipmentBackgroundDto {
    this.updateKind("background", dto.assignments ?? [], dto.customs ?? [], dto.items);
    return this.getBackground();
  }

  /**
   * 资源文件夹扫描（#716 起、#1605 收窄）：把磁盘上现有哪些素材列出来
   *
   * 扫 `EQUIPMENT_APPEARANCE_RES_DIR`（缺省 = 仓库布局的 `../client/assets/resources`，
   * 线上由 compose 把 `game/resources/` 只读挂进容器）下本边素材目录，返回目录与 key 清单。
   * 管理端「新增」弹窗拿它挑素材（只列清单里还没有的 key）—— 不再做差集 / 同步预览。
   */
  scanResources(kind: AppearanceKind): AppearanceResourceScanDto {
    return scanAppearanceFolder(kind);
  }

  /** 单边读的共享实现：kind 决定读哪几列（清单 + 映射 + 自定义表） */
  private getKind(kind: AppearanceKind): { items: AppearanceItemDto[]; assignments: AppearanceAssignmentDto[]; customs: CustomAppearanceDto[]; updatedAt: number } {
    const spec = KIND_SPECS[kind];
    const row = this.repository.get();
    const assignments = this.effectiveAssignments(row, spec);
    const customs = this.effectiveCustoms(row, spec);
    return {
      items: this.effectiveItems(row, spec, assignments, customs),
      assignments,
      customs,
      updatedAt: Number(row?.updated_at) || 0,
    };
  }

  /**
   * 单边写的共享实现：另一边的列从当前行**原样带回**（行缺失时用空行垫底 ——
   * #1605 起不再有任何出厂映射，缺行就是「还没配」）。
   *
   * ## 清单与引用（#714）
   * `items` 是边框 / 背景清单本体：不传 = 沿用库里的清单并自动并入被引用的 key
   * （老调用方与既有 e2e 兼容）；传了 = 整份替换，且——
   * - 每个被引用的 key（棋盘 + 自定义表）都必须在清单里（删掉被引用的条目 → 400）；
   * - **引用处的 effect 以清单为准传播**：清单是效果的唯一来源，棋盘 / 自定义表里的
   *   effect 字段只是给客户端快照的副本（契约不变），写库时按清单覆盖。
   *
   * ## 空映射表（#1605）
   * `assignments: []` = 这半边还没配，允许保存（`assertFullCoverage` 直接放行）——
   * 管理端清空数据库后，第一件事就是在清单里加素材、再回「前后缀管理」填棋盘。
   */
  private updateKind(kind: AppearanceKind, assignments: AppearanceAssignmentDto[], customs: CustomAppearanceDto[], items?: AppearanceItemDto[]): void {
    const spec = KIND_SPECS[kind];
    this.assertFullCoverage(assignments, spec);
    const checkedCustoms = this.assertUniqueCustoms(customs, spec);
    const current = this.repository.get();
    const checkedItems = this.assertUniqueItems(items, spec, current, assignments, checkedCustoms);

    // 引用完整性：每个被引用的 key 都得在清单里（清单是唯一实体来源）
    const known = new Set(checkedItems.map((item) => item.key));
    for (const [index, row] of assignments.entries()) {
      if (!known.has(row.key)) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `${spec.label}表第 ${index + 1} 条（${row.prefix}|${row.suffix}）引用的「${row.key}」不在清单里 —— 先在清单里添加它，或改引用别的 ${spec.label}`,
        );
      }
    }
    for (const [index, row] of checkedCustoms.entries()) {
      if (!known.has(row.key)) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `${spec.label}自定义表第 ${index + 1} 条（${row.equipment}）引用的「${row.key}」不在清单里 —— 先在清单里添加它，或改引用别的 ${spec.label}`,
        );
      }
    }

    // effect 以清单为准传播进引用处（客户端快照契约不变：effect 仍在 assignments / customs 条目上）
    const effectOf = (key: string): AppearanceEffect | undefined => checkedItems.find((item) => item.key === key)?.effect;
    const propagatedAssignments = assignments.map((row) => ({ prefix: row.prefix, suffix: row.suffix, key: row.key, ...(effectOf(row.key) ? { effect: effectOf(row.key) } : {}) }));
    const propagatedCustoms = checkedCustoms.map((row) => ({ equipment: row.equipment, key: row.key, ...(effectOf(row.key) ? { effect: effectOf(row.key) } : {}) }));

    const row: EquipmentAppearanceRow = current ?? this.emptyRow();
    if (kind === "border") {
      row.borders = JSON.stringify(toAssignmentRows(propagatedAssignments));
      row.custom_borders = JSON.stringify(propagatedCustoms);
      row.border_items = JSON.stringify(checkedItems);
    } else {
      row.backgrounds = JSON.stringify(toAssignmentRows(propagatedAssignments));
      row.custom_backgrounds = JSON.stringify(propagatedCustoms);
      row.background_items = JSON.stringify(checkedItems);
    }
    row.updated_at = Date.now();
    this.repository.update(row);
  }

  /** 清单提交校验：key 唯一且格式合法、effect / 别名 / 分组合法；不传 = 库里清单 ∪ 被引用 key（自动补齐，见 effectiveItems） */
  private assertUniqueItems(
    items: AppearanceItemDto[] | undefined,
    spec: KindSpec,
    row: EquipmentAppearanceRow | undefined,
    assignments: AppearanceAssignmentDto[],
    customs: CustomAppearanceDto[],
  ): AppearanceItemDto[] {
    if (items === undefined) return this.effectiveItems(row, spec, assignments, customs);
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.key)) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}清单第 ${index + 1} 条的 key「${item.key}」重复了（清单里每个 key 只能有一条）`);
      }
      seen.add(item.key);
      const problem = appearanceKeyProblem(item.key, spec.kind);
      if (problem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}清单第 ${index + 1} 条：${problem}`);
      }
      const effectProblem = effectProblemOf(item.effect);
      if (effectProblem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}清单第 ${index + 1} 条（${item.key}）的显示效果：${effectProblem}`);
      }
      const labelProblem = labelProblemOf(item.name, item.group, index + 1, item.key, spec.label);
      if (labelProblem) {
        throw new BizException(BizCode.PARAM_INVALID, labelProblem);
      }
    }
    return items.map((item) => normalizeItem(item));
  }

  /**
   * 清单读取（#714）：库里的注册表 ∪ 被引用的 key
   *
   * 出厂 / 老库里注册表是空的 —— 被引用的 key（棋盘 15 格 + 自定义表）自动补进清单，
   * effect 取引用处的现值，所以**老数据零迁移**：GET 出来的清单天然完整。
   * 坏条目（key 格式不对 / effect 坏）丢掉，与自定义表同一自愈口径。
   */
  private effectiveItems(row: EquipmentAppearanceRow | undefined, spec: KindSpec, assignments: AppearanceAssignmentDto[], customs: CustomAppearanceDto[]): AppearanceItemDto[] {
    const items: AppearanceItemDto[] = [];
    const seen = new Set<string>();
    if (row) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row[spec.itemColumn]);
      } catch {
        this.logger.error(`equipment_appearance.${spec.itemColumn} 不是合法 JSON —— ${spec.label}清单按空表处理（引用处会自动补齐）`);
        parsed = [];
      }
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const source = item as Record<string, unknown>;
          const key = typeof source.key === "string" ? source.key : "";
          if (!key || seen.has(key) || appearanceKeyProblem(key, spec.kind)) continue;
          const effect = effectiveAppearanceEffect(source.effect);
          if (source.effect !== undefined && source.effect !== null && !effect) {
            this.logger.warn(`equipment_appearance.${spec.itemColumn} 有一条（${key}）的 effect 坏了 —— 该条回落默认效果`);
          }
          // 别名 / 分组（#718）坏只丢字段（管理端属性，不影响游戏渲染），条目保留
          const name = normalizeAppearanceLabel(source.name, EQUIPMENT_APPEARANCE_LIMITS.nameMaxLength) ?? undefined;
          const group = normalizeAppearanceLabel(source.group, EQUIPMENT_APPEARANCE_LIMITS.groupMaxLength) ?? undefined;
          items.push({ key, ...(effect ? { effect } : {}), ...(name ? { name } : {}), ...(group ? { group } : {}) });
          seen.add(key);
        }
      }
    }
    // 引用处自动补齐（effect 取引用处现值）：保证 GET 出来的清单覆盖所有在用的 key
    const append = (key: string, effect: AppearanceEffect | undefined) => {
      if (seen.has(key)) return;
      items.push({ key, ...(effect ? { effect } : {}) });
      seen.add(key);
    };
    for (const assignment of assignments) append(assignment.key, assignment.effect);
    for (const custom of customs) append(custom.key, custom.effect);
    return items;
  }

  /**
   * 前后缀映射表：空数组 = 这半边还没配（放行）；非空则必须恰好覆盖当前档数的每个组合、
   * 各一次、key 与 effect 格式合法。
   *
   * 为什么空表放行（#1605）：管理端把两页的数据清空后，第一件事是「加素材」——
   * 这时棋盘还一格都没填，保存清单不该被「缺 15 个组合」拦住。非空表仍要求全覆盖，
   * 半配的棋盘依旧拒（缺哪个组合，哪个品质就没有边框）。
   */
  private assertFullCoverage(rows: AppearanceAssignmentDto[], spec: KindSpec): void {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const combo = `${row.prefix}|${row.suffix}`;
      if (seen.has(combo)) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}表第 ${index + 1} 条的前后缀组合（${combo}）重复了 —— 每个组合只能有一条`);
      }
      seen.add(combo);
      const problem = appearanceKeyProblem(row.key, spec.kind);
      if (problem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}表第 ${index + 1} 条（${combo}）：${problem}`);
      }
      const effectProblem = effectProblemOf(row.effect);
      if (effectProblem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}表第 ${index + 1} 条（${combo}）的显示效果：${effectProblem}`);
      }
    }
    if (rows.length === 0) return;
    const { prefixCount, suffixCount } = this.tiers();
    const missing: string[] = [];
    for (let suffix = 0; suffix < suffixCount; suffix++) {
      for (let prefix = 0; prefix < prefixCount; prefix++) {
        if (!seen.has(`${prefix}|${suffix}`)) missing.push(`${prefix}|${suffix}`);
      }
    }
    if (missing.length) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `${spec.label}表缺了 ${missing.length} 个前后缀组合（${missing.join("、")}）—— 缺哪个组合，哪个品质就没有${spec.label}`,
      );
    }
  }

  /** 自定义表：装备标识唯一 + key 与 effect 格式合法（重复的两条会让「到底用哪个」变成玄学） */
  private assertUniqueCustoms(rows: CustomAppearanceDto[], spec: KindSpec): CustomAppearanceDto[] {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      if (seen.has(row.equipment)) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}自定义表第 ${index + 1} 条的装备「${row.equipment}」重复了（标识要唯一）`);
      }
      seen.add(row.equipment);
      const problem = appearanceKeyProblem(row.key, spec.kind);
      if (problem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}自定义表第 ${index + 1} 条（${row.equipment}）：${problem}`);
      }
      const effectProblem = effectProblemOf(row.effect);
      if (effectProblem) {
        throw new BizException(BizCode.PARAM_INVALID, `${spec.label}自定义表第 ${index + 1} 条（${row.equipment}）的显示效果：${effectProblem}`);
      }
    }
    return rows.map((row) => ({ equipment: row.equipment, key: row.key, ...(row.effect ? { effect: row.effect } : {}) }));
  }

  /**
   * 前后缀映射表读取（#1605：坏条目丢掉、好条目留下，**不再回退出厂映射**）
   *
   * - 行缺失 / 列是 `[]` → 空数组（这半边还没配，正常状态）；
   * - 列不是合法 JSON / 不是数组 → 空数组 + error 日志（数据被手改坏了，得让人看见）；
   * - 档数缩了 / key 坏了 → 那几条丢掉；非空但没盖满当前档数 → 照实返回，
   *   保存时由 `assertFullCoverage` 报「缺哪几个组合」，不拿出厂值糊住。
   */
  private effectiveAssignments(row: EquipmentAppearanceRow | undefined, spec: KindSpec): AppearanceAssignmentDto[] {
    if (!row) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(row[spec.assignmentColumn]);
    } catch {
      this.logger.error(`equipment_appearance.${spec.assignmentColumn} 不是合法 JSON —— ${spec.label}表按空表处理`);
      return [];
    }
    if (!Array.isArray(parsed)) {
      this.logger.error(`equipment_appearance.${spec.assignmentColumn} 不是数组 —— ${spec.label}表按空表处理`);
      return [];
    }
    const { prefixCount, suffixCount } = this.tiers();
    const rows: AppearanceAssignmentDto[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const source = item as Record<string, unknown>;
      const prefix = Number(source.prefix);
      const suffix = Number(source.suffix);
      const key = typeof source.key === "string" ? source.key : "";
      if (!Number.isInteger(prefix) || prefix < 0 || prefix >= prefixCount) continue;
      if (!Number.isInteger(suffix) || suffix < 0 || suffix >= suffixCount) continue;
      if (!key || appearanceKeyProblem(key, spec.kind)) continue;
      // effect 坏只丢 effect（回落默认效果），条目本身保留 —— 映射是对的，别一杆子打死
      const effect = effectiveAppearanceEffect(source.effect);
      if (source.effect !== undefined && source.effect !== null && !effect) {
        this.logger.warn(`equipment_appearance.${spec.assignmentColumn} 有一条（${prefix}|${suffix}）的 effect 坏了 —— 该条回落默认效果`);
      }
      rows.push({ prefix, suffix, key, ...(effect ? { effect } : {}) });
    }
    return rows;
  }

  /** 自定义表读取（坏条目丢掉、好条目留下，与 guide 步骤同一手法；effect 坏只丢 effect） */
  private effectiveCustoms(row: EquipmentAppearanceRow | undefined, spec: KindSpec): CustomAppearanceDto[] {
    if (!row) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(row[spec.customColumn]);
    } catch {
      this.logger.error(`equipment_appearance.${spec.customColumn} 不是合法 JSON —— ${spec.label}自定义表按空表处理`);
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const rows: CustomAppearanceDto[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const source = item as Record<string, unknown>;
      const equipment = typeof source.equipment === "string" ? source.equipment : "";
      const key = typeof source.key === "string" ? source.key : "";
      if (!equipment || equipment.length > EQUIPMENT_APPEARANCE_LIMITS.equipmentIdMaxLength) continue;
      if (!key || appearanceKeyProblem(key, spec.kind)) continue;
      const effect = effectiveAppearanceEffect(source.effect);
      if (source.effect !== undefined && source.effect !== null && !effect) {
        this.logger.warn(`equipment_appearance.${spec.customColumn} 有一条（${equipment}）的 effect 坏了 —— 该条回落默认效果`);
      }
      rows.push({ equipment, key, ...(effect ? { effect } : {}) });
    }
    return rows;
  }
}

/** 单边（边框 / 背景）在行里的读写口径 */
interface KindSpec {
  /** 给人看的名字（错误消息用） */
  label: string;
  /** key 格式种类 */
  kind: "border" | "background";
  /** 行里的映射列 */
  assignmentColumn: "borders" | "backgrounds";
  /** 行里的自定义表列 */
  customColumn: "custom_borders" | "custom_backgrounds";
  /** 行里的实体清单列（#714：清单本体，引用处只存 key） */
  itemColumn: "border_items" | "background_items";
}

type AppearanceKind = "border" | "background";

const KIND_SPECS: Record<AppearanceKind, KindSpec> = {
  border: { label: "边框", kind: "border", assignmentColumn: "borders", customColumn: "custom_borders", itemColumn: "border_items" },
  background: { label: "详情背景", kind: "background", assignmentColumn: "backgrounds", customColumn: "custom_backgrounds", itemColumn: "background_items" },
};

/** effect 缺省合法（不传 = 默认效果）；传了就按人话校验 */
function effectProblemOf(effect: AppearanceEffect | undefined): string | null {
  return effect === undefined || effect === null ? null : appearanceEffectProblem(effect);
}

/** 别名 / 分组（#718）的提交校验：格式不对 → 人话错误（null = 合法） */
function labelProblemOf(name: string | undefined, group: string | undefined, index: number, key: string, label: string): string | null {
  const nameMax = EQUIPMENT_APPEARANCE_LIMITS.nameMaxLength;
  if (normalizeAppearanceLabel(name, nameMax) === null) {
    return `${label}清单第 ${index} 条（${key}）的别名最长 ${nameMax} 字`;
  }
  const groupMax = EQUIPMENT_APPEARANCE_LIMITS.groupMaxLength;
  if (normalizeAppearanceLabel(group, groupMax) === null) {
    return `${label}清单第 ${index} 条（${key}）的分组名最长 ${groupMax} 字`;
  }
  return null;
}

/** 落库形状：trim 过的别名 / 分组，空串与没填一样不存（读出来字段干净） */
function normalizeItem(item: AppearanceItemDto): AppearanceItemDto {
  const name = normalizeAppearanceLabel(item.name, EQUIPMENT_APPEARANCE_LIMITS.nameMaxLength) ?? undefined;
  const group = normalizeAppearanceLabel(item.group, EQUIPMENT_APPEARANCE_LIMITS.groupMaxLength) ?? undefined;
  return {
    key: item.key,
    ...(item.effect ? { effect: item.effect } : {}),
    ...(name ? { name } : {}),
    ...(group ? { group } : {}),
  };
}

/** DTO → 落库形状（多出来的键不往下传：行形状由常量定义） */
function toAssignmentRows(rows: { prefix: number; suffix: number; key: string; effect?: AppearanceEffect }[]): { prefix: number; suffix: number; key: string; effect?: AppearanceEffect }[] {
  return rows.map((row) => ({ prefix: row.prefix, suffix: row.suffix, key: row.key, ...(row.effect ? { effect: row.effect } : {}) }));
}

//#region 资源文件夹扫盘（管理端「新增」弹窗）

/** 每种素材在 resources 下的子目录与 key → 文件名（去扩展名）的规则 */
const RES_FOLDER_SPECS: Record<AppearanceKind, { subdir: string; filePattern: RegExp }> = {
  border: { subdir: "effect/border", filePattern: /^border-\d+$/ },
  background: { subdir: "effect/background", filePattern: /^bg-\d+$/ },
};

/**
 * 资源目录：显式配置优先；缺省按「服务端 cwd 在 server/ 里」的仓库布局取隔壁 client。
 * 字面量取 env（不走常量间接）是有意的：tools/audit-api-hardcode 的登记检查按
 * 「process.env + 点号键名」的形状搜集 —— 用了哪个键、.env.example 里就得登记哪个。
 */
function appearanceResDir(): string {
  const configured = process.env.EQUIPMENT_APPEARANCE_RES_DIR?.trim();
  return configured || path.resolve(process.cwd(), "..", "client", "assets", "resources");
}

/** 从 key 里抠编号（排序用；抠不到排最前，反正格式校验在别处） */
function appearanceSerialOf(key: string): number {
  return Number(key.match(/(\d+)/)?.[1] ?? 0);
}

/**
 * 扫资源文件夹拿全部 key（按编号升序）
 *
 * 边框与背景**都是平铺图集**（`border-30123.plist` / `bg-16000.plist` + 同名 png），
 * 所以规则一致：认 `.plist` 且同名 png 存在（有图集定义没图是坏素材，跳过）。
 * `.meta`（Cocos 的杂鱼文件）天然不匹配任何规则，不用特判。
 */
function scanAppearanceFolder(kind: AppearanceKind): { dir: string; keys: string[] } {
  const spec = RES_FOLDER_SPECS[kind];
  const dir = path.resolve(appearanceResDir(), spec.subdir);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new BizException(
      BizCode.PARAM_INVALID,
      `资源目录读不到：${dir} —— 用环境变量 EQUIPMENT_APPEARANCE_RES_DIR 把它指到客户端 resources 目录` +
        `（本地开发缺省就是 ../client/assets/resources；线上由 compose 把 game/resources 挂进容器）`,
    );
  }
  const keys: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".plist")) continue;
    const key = entry.name.slice(0, -".plist".length);
    if (!spec.filePattern.test(key)) continue;
    if (!entries.some((other) => other.isFile() && other.name === `${key}.png`)) continue;
    keys.push(key);
  }
  keys.sort((a, b) => appearanceSerialOf(a) - appearanceSerialOf(b));
  return { dir, keys };
}

//#endregion
