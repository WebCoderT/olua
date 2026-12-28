import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { DropTableRow, MonsterDropRow } from "../../../database/rows";

/**
 * 掉落配置（#254）
 *
 * picks / entries 的**结构校验在 service**（assertDropPicks / assertDropEntries）——
 * 「goodId 必须在物品总表里」要查生成物、「picks 是数字或区间」是联合类型，
 * class-validator 的声明式装饰器写这些很拧巴；DTO 只做 whitelist 认键 + 基本形态，
 * 越界细节由 service 抛 40000（与 assertAttributeRanges 同一分工模式）。
 */

/** 表 id 的取值形态（字母 / 汉字 / 数字开头，可接字母、汉字、数字、下划线与【】；≤50 字符） */
export const DROP_TABLE_ID_PATTERN = /^(?:[a-z]|\p{Script=Han}|[0-9])(?:[a-z]|\p{Script=Han}|[0-9_【】]){0,49}$/u;
/** 单表条目数上限（防御性；现有表最多几十条） */
export const DROP_ENTRIES_MAX = 200;

/** 每怪来源的取值清单（语义标注：引用具名表 / 内联条目 / 未配置走兜底） */
export const MONSTER_DROP_SOURCES = ["table", "entries", "none"] as const;

/** 掉落条目入参（服务端 DTO；生成物快照里已是全显式形状） */
export class DropEntryDto {
  @ApiPropertyOptional({ description: "掉落类型：item = 进背包；card = 直接计入卡片收集进度（缺省 item）", enum: ["item", "card"] })
  @IsOptional()
  @IsIn(["item", "card"], { message: "kind 只能是 item 或 card" })
  kind?: "item" | "card";

  @ApiProperty({ description: "物品 id（kind=item 时是物品总表的键；kind=card 时是怪物卡片 id，UUID）" })
  @IsString({ message: "goodId 必须是字符串" })
  @IsNotEmpty({ message: "goodId 不能为空" })
  goodId: string;

  @ApiPropertyOptional({ description: "抽取权重（同一表内相对值，缺省 1）", minimum: 0 })
  @IsOptional()
  @IsNumber({}, { message: "weight 必须是数字" })
  @Min(0, { message: "weight 不能为负" })
  weight?: number;

}

/** 掉落表内容（创建 / 更新共用的 body 形状；picks 结构校验在 service） */
export class DropTableBodyDto {
  @ApiPropertyOptional({ description: "抽取次数：数字（固定件数）或 [最小, 最大]（件数区间）", oneOf: [{ type: "number" }, { type: "array", items: { type: "number" } }] })
  @IsOptional()
  picks?: unknown;

  @ApiProperty({ description: "条目池（goodId 必须在物品总表里；weight/chance/count 缺省 1/1/[1,1]）", type: [DropEntryDto] })
  @IsArray({ message: "entries 必须是数组" })
  @ArrayMaxSize(DROP_ENTRIES_MAX, { message: `条目数不能超过 ${DROP_ENTRIES_MAX}` })
  @ValidateNested({ each: true })
  @Type(() => DropEntryDto)
  entries: DropEntryDto[];
}

/** 创建具名掉落表入参（id 由服务端分配 UUID；注释必填，否则运营认不出表的用途） */
export class CreateDropTableDto extends DropTableBodyDto {
  @ApiProperty({ description: "注释（这张表的用途说明，≤200 字）", maxLength: 200 })
  @IsString({ message: "注释必须是字符串" })
  @IsNotEmpty({ message: "注释不能为空（每张掉落表都要写清用途）" })
  @MaxLength(200, { message: "注释不能超过 200 字" })
  note: string;
}

/** 更新具名掉落表入参（note / picks / entries 部分更新：只改传了的字段） */
export class UpdateDropTableDto {
  @ApiPropertyOptional({ description: "注释（这张表的用途说明，≤200 字）；不传则不改", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "注释必须是字符串" })
  @IsNotEmpty({ message: "注释不能为空" })
  @MaxLength(200, { message: "注释不能超过 200 字" })
  note?: string;

  @ApiPropertyOptional({ description: "抽取次数：数字（固定件数）或 [最小, 最大]（件数区间）；不传则不改", oneOf: [{ type: "number" }, { type: "array", items: { type: "number" } }] })
  @IsOptional()
  picks?: unknown;

  @ApiPropertyOptional({ description: "条目池（**整份替换**；不传则不改）", type: [DropEntryDto] })
  @IsOptional()
  @IsArray({ message: "entries 必须是数组" })
  @ArrayMaxSize(DROP_ENTRIES_MAX, { message: `条目数不能超过 ${DROP_ENTRIES_MAX}` })
  @ValidateNested({ each: true })
  @Type(() => DropEntryDto)
  entries?: DropEntryDto[];
}

/** 管理端看到的一条具名掉落表 */
export class DropTableDto {
  @ApiProperty({ description: "表 id（UUID）" })
  id: string;

  @ApiProperty({ description: "注释（UUID 化之前的表名 / 用途说明）" })
  note: string;

  @ApiProperty({ description: "抽取次数区间 [最小, 最大]", type: [Number], minLength: 2, maxLength: 2 })
  picks: [number, number];

  @ApiProperty({ description: "条目池（kind / goodId / weight）", type: [DropEntryDto] })
  entries: DropEntryDto[];

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: DropTableRow): DropTableDto {
    const dto = new DropTableDto();
    dto.id = row.id;
    dto.note = row.note;
    const picks = JSON.parse(row.picks) as number | [number, number];
    dto.picks = Array.isArray(picks) ? [picks[0], picks[1]] : [picks, picks];
    dto.entries = JSON.parse(row.entries);
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 具名掉落表列表结果（客户端快照用：一张表一行，量小不分页；管理端分页另走 listAdminTables） */
export class DropTableListDto {
  @ApiProperty({ description: "具名掉落表", type: [DropTableDto] })
  list: DropTableDto[];

  @ApiProperty({ description: "总张数" })
  total: number;
}

/**
 * 管理端「掉落配置」页查询条件（#2181）
 *
 * `listTables` 保持全量（客户端快照直读，不能分页）；这里是管理端专用的分页检索：
 * - keyword：匹配表 id / 注释 / 条目物品 id（物品名在管理端由 gameData 解析，不在这里拼）；
 * - goodId：精确筛「掉了这件东西」的表；
 * - referenced：按是否被怪物引用筛（影响删表判断）；
 * - kind：按条目类型筛（item = 进背包 / card = 卡片收集）。
 * 枚举值用 string + IsIn（不落 schema，免得枚举键进两端生成物）。
 */
export const DROP_TABLE_REFERENCE_FILTERS = ["all", "referenced", "unreferenced"] as const;
export const DROP_ENTRY_KIND_FILTERS = ["item", "card"] as const;

export class DropTableQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配表 id / 注释 / 条目物品 id" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "精确筛条目物品 id（反查哪些表会掉这件东西）" })
  @IsOptional()
  @IsString({ message: "goodId 必须是字符串" })
  goodId?: string;

  @ApiPropertyOptional({ description: "按引用状态筛（不落 schema 以免枚举键进两端生成物）", enum: [...DROP_TABLE_REFERENCE_FILTERS] })
  @IsOptional()
  @IsIn([...DROP_TABLE_REFERENCE_FILTERS], { message: "引用状态取值不合法" })
  referenced?: string;

  @ApiPropertyOptional({ description: "按条目类型筛（不落 schema 以免枚举键进两端生成物）", enum: [...DROP_ENTRY_KIND_FILTERS] })
  @IsOptional()
  @IsIn([...DROP_ENTRY_KIND_FILTERS], { message: "条目类型取值不合法" })
  kind?: string;
}

/** 管理端一行具名掉落表：基础字段 + 列表展示用的派生统计（不塞整份条目进怪物列表那种胖 DTO） */
export class AdminDropTableDto extends DropTableDto {
  @ApiProperty({ description: "引用这张表的怪物数（0 = 可删）" })
  refCount: number;

  @ApiProperty({ description: "条目权重合计（用于展示每件的大致概率）" })
  totalWeight: number;

  @ApiProperty({ description: "card 类型条目数（直接计入卡片收集，不进背包）" })
  cardEntryCount: number;

  static fromTable(table: DropTableDto, refCount: number): AdminDropTableDto {
    const dto = new AdminDropTableDto();
    Object.assign(dto, table);
    dto.refCount = refCount;
    dto.totalWeight = table.entries.reduce((sum, entry) => sum + Math.max(0, entry.weight ?? 1), 0);
    dto.cardEntryCount = table.entries.filter((entry) => entry.kind === "card").length;
    return dto;
  }
}

/** 管理端具名掉落表分页结果 */
export class DropTablePageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的具名掉落表", type: [AdminDropTableDto] })
  list: AdminDropTableDto[];
}

/** 每怪掉落列表查询入参 */
export class MonsterDropQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配怪物 key" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "按来源筛（不落 schema 以免枚举键进两端生成物）", enum: [...MONSTER_DROP_SOURCES] })
  @IsOptional()
  @IsString({ message: "来源必须是字符串" })
  @IsIn([...MONSTER_DROP_SOURCES], { message: "来源取值不合法" })
  source?: string;
}

/** 管理端看到的一条每怪掉落配置（怪物层只做引用） */
export class MonsterDropDto {
  @ApiProperty({ description: "怪物 key（= monsters.id，与怪物配置页同一键）" })
  monsterKey: string;

  @ApiProperty({ description: "来源：table（引用具名表）/ none（未配置走兜底）", enum: ["table", "none"] })
  source: "table" | "none";

  @ApiProperty({ description: "引用的具名表 id（null = 走兜底）", nullable: true, type: String })
  tableId: string | null;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: MonsterDropRow): MonsterDropDto {
    const dto = new MonsterDropDto();
    dto.monsterKey = row.monster_key;
    dto.source = row.table_id ? "table" : "none";
    dto.tableId = row.table_id;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 每怪掉落分页结果 */
export class MonsterDropPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的每怪掉落配置", type: [MonsterDropDto] })
  list: MonsterDropDto[];
}

/**
 * 掉落摘要（管理端怪物列表用）
 *
 * 只够列表展示与「要不要点进去改」这个判断：完整条目池在 `GET /admin/monster-drops/:key`，
 * 别把整份 entries 塞进怪物列表（一页 20 只怪会带出上千条条目）。
 * **玩家侧快照不带它** —— 掉落由服务端结算，客户端拿到也没有用（见 `AdminMonsterDto`）。
 */
export class MonsterDropSummaryDto {
  @ApiProperty({ description: "来源：table（引用具名表）/ none（未配置走兜底）", enum: ["table", "none"] })
  source: "table" | "none";

  @ApiProperty({ description: "引用的具名表 id（null = 走兜底）", nullable: true, type: String })
  tableId: string | null;

  static from(row: MonsterDropRow): MonsterDropSummaryDto {
    const dto = new MonsterDropSummaryDto();
    dto.source = row.table_id ? "table" : "none";
    dto.tableId = row.table_id;
    return dto;
  }
}

/**
 * 编辑每怪掉落入参（**整份替换**：表引用 / 内联条目 / 清空 三选一）
 *
 * - `tableId` 非空 → 该怪引用具名表（`picks` 可覆盖件数，`entries` 必须不传）；
 * - `tableId` 为 null 且 `entries` 非空 → 内联条目池（`picks` 必填）；
 * - `tableId` 为 null 且 `entries` 为 null → 清空该怪配置（走兜底表）。
 * `monsterKey` 不存在 → 404（50019）；`tableId` 指向的表不存在 → 404（50023）。
 * 怪物还没有掉落行时插入一行（新建的怪第一次保存走这条路径，#1551）。
 */
export class UpdateMonsterDropDto {
  @ApiPropertyOptional({ description: "引用的具名表 id（null = 不引用，走兜底表）", nullable: true, type: String })
  @IsOptional()
  @IsString({ message: "tableId 必须是字符串" })
  tableId?: string | null;
}
