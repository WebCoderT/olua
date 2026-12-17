import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { QuestChainNodeRow, QuestChainRow } from "../../../database/rows";

/** 一条链上的节点（管理端可视化「一个连一个」） */
export class QuestChainNodeDto {
  @ApiProperty({ description: "任务 id" })
  questId: string;

  @ApiProperty({ description: "链内顺序（0 起）" })
  seq: number;

  static from(row: QuestChainNodeRow): QuestChainNodeDto {
    const dto = new QuestChainNodeDto();
    dto.questId = row.quest_id;
    dto.seq = row.seq;
    return dto;
  }
}

/** 一条任务链（含其节点顺序） */
export class QuestChainDto {
  @ApiProperty({ description: "链 id" })
  id: string;

  @ApiProperty({ description: "链名称" })
  label: string;

  @ApiProperty({ description: "类型：main 主线 / daily 日常 / weekly 周常", enum: ["main", "daily", "weekly"] })
  kind: string;

  @ApiProperty({ description: "是否启用（0 = 停用：不自动接链首、不自动接下一环）" })
  enabled: number;

  @ApiProperty({ description: "排序（升序）" })
  sortOrder: number;

  @ApiProperty({ description: "链内任务，按 seq 升序", type: [QuestChainNodeDto] })
  nodes: QuestChainNodeDto[];

  static from(row: QuestChainRow, nodes: QuestChainNodeRow[]): QuestChainDto {
    const dto = new QuestChainDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.kind = row.kind;
    dto.enabled = row.enabled;
    dto.sortOrder = row.sort_order;
    dto.nodes = nodes.map(QuestChainNodeDto.from);
    return dto;
  }
}

/** 新建 / 编辑链（部分更新） */
export class SaveQuestChainDto {
  @ApiPropertyOptional({ description: "链名称（≤50 字）" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  label?: string;

  @ApiPropertyOptional({ description: "类型", enum: ["main", "daily", "weekly"] })
  @IsOptional()
  @IsIn(["main", "daily", "weekly"])
  kind?: string;

  @ApiPropertyOptional({ description: "是否启用（0/1）" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1)
  enabled?: number;

  @ApiPropertyOptional({ description: "排序" })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

/** 新建链（id 必填，不复用删除的 id） */
export class CreateQuestChainDto extends SaveQuestChainDto {
  @ApiProperty({ description: "链 id（唯一，重复 → 40000）" })
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  id!: string;
}

/**
 * 整链重排（#2183）
 *
 * questIds 是**完整顺序**的一次性下发：服务端删旧节点、按数组顺序重建，
 * 并把每个任务的 prev_quest_id 回写成上一节点 id（链首清空）。
 * 数组为空 = 清空这条链的节点（任务本身不删）。
 */
export class ReorderQuestChainDto {
  @ApiProperty({ description: "按链内顺序排列的任务 id（≤200，无重复，任务须存在）", type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  questIds!: string[];
}
