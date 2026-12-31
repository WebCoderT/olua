import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsString, MaxLength } from "class-validator";
import { GAIN_BROADCAST_PATHS, gainBroadcastPathLabel, gainBroadcastTemplateConfigOf } from "../../../common/constants/announcement-template";
import { AnnouncementTemplateRow } from "../../../database/rows";

/** 一条获取途径的公告模板（管理端公告模块展示用，八条恒全） */
export class AnnouncementTemplateDto {
  @ApiProperty({ description: "获取途径 key（见 GAIN_BROADCAST_PATHS）" })
  path: string;

  @ApiProperty({ description: "获取途径中文名" })
  label: string;

  @ApiProperty({ description: "模板正文，支持 {role} / {way} / {item} / {count} / {monster} 五个占位符（{monster} 仅怪物掉落途径有值）" })
  content: string;

  @ApiProperty({ description: "是否启用该途径的播报" })
  enabled: boolean;

  static of(row: AnnouncementTemplateRow | undefined, path: string): AnnouncementTemplateDto {
    const dto = new AnnouncementTemplateDto();
    dto.path = path;
    dto.label = gainBroadcastPathLabel(path);
    const config = gainBroadcastTemplateConfigOf(row, path);
    dto.content = config.content;
    dto.enabled = config.enabled;
    return dto;
  }
}

/** 编辑一条获取途径的模板（部分更新：content 与 enabled 必传） */
export class UpdateAnnouncementTemplateDto {
  @ApiProperty({ description: "模板正文，支持 {role} / {way} / {item} / {count} / {monster}" })
  @IsString()
  @MaxLength(500)
  content: string;

  @ApiProperty({ description: "是否启用" })
  @IsBoolean()
  enabled: boolean;
}

export const ANNOUNCEMENT_TEMPLATE_PATHS = GAIN_BROADCAST_PATHS.map((p) => p.key);
