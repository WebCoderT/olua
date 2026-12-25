import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { RoleCreateMailRow } from "../../../database/rows";
import { parseRewardItems } from "../../../common/utils/reward-items.util";
import { MailAttachmentDto } from "./game-mail.dto";

/** 建号邮件的最长保质期（天）；0 = 永久 */
export const ROLE_CREATE_MAIL_TTL_DAYS_MAX = 3650;

/**
 * 建号欢迎邮件配置（单行）
 *
 * 附件口径与人工补发完全一致：`bindGold` / `exp` / `items` 都是「预告」，
 * 玩家在消息中心点「领取」才入包。`items` 里可以填 `gift_packs` 的礼包道具 id ——
 * 玩家领到礼包道具后，在背包里点「使用」由服务端按礼包清单展开。
 */
export class RoleCreateMailDto {
  @ApiProperty({ description: "是否启用（新建角色时自动投递）" })
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ description: "标题", maxLength: 60 })
  @IsString()
  @MaxLength(60)
  title: string;

  @ApiProperty({ description: "正文（纯文本，换行用 \\n）", maxLength: 1000 })
  @IsString()
  @MaxLength(1000)
  body: string;

  @ApiProperty({ description: "附件绑定元宝" })
  @IsInt()
  @Min(0)
  bindGold: number;

  @ApiProperty({ description: "附件经验" })
  @IsInt()
  @Min(0)
  exp: number;

  @ApiProperty({ description: "附件物品（可含礼包道具 id）", type: [MailAttachmentDto] })
  @IsArray()
  @ValidateNested({ each: true })
  items: MailAttachmentDto[];

  @ApiProperty({ description: "保质期（天）：0 = 永久" })
  @IsInt()
  @Min(0)
  ttlDays: number;

  @ApiProperty({ description: "最近保存时刻（毫秒；0 = 尚未配置过）" })
  @IsInt()
  updatedAt: number;

  static of(row?: RoleCreateMailRow): RoleCreateMailDto {
    const dto = new RoleCreateMailDto();
    dto.enabled = row?.enabled === 1;
    dto.title = row?.title ?? "";
    dto.body = row?.body ?? "";
    dto.bindGold = row?.bind_gold ?? 0;
    dto.exp = row?.exp ?? 0;
    dto.items = parseRewardItems(row?.items ?? "[]");
    dto.ttlDays = row?.ttl_days ?? 30;
    dto.updatedAt = row?.updated_at ?? 0;
    return dto;
  }
}

/** 保存建号欢迎邮件配置（整份覆盖；单行配置没有局部更新） */
export class SaveRoleCreateMailDto {
  @ApiProperty({ description: "是否启用", default: false })
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ description: "标题（启用时必填）", maxLength: 60 })
  @IsString()
  @MaxLength(60)
  title: string;

  @ApiProperty({ description: "正文（纯文本，换行用 \\n；可空）", required: false, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  body?: string;

  @ApiProperty({ description: "附件绑定元宝（不传 = 0）", required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99_999_999)
  bindGold?: number;

  @ApiProperty({ description: "附件经验（不传 = 0）", required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99_999_999)
  exp?: number;

  @ApiProperty({ description: "附件物品（不传 = 没有；可含礼包道具 id）", required: false, type: [MailAttachmentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => MailAttachmentDto)
  items?: MailAttachmentDto[];

  @ApiProperty({ description: "保质期（天）：0 = 永久，缺省 30", required: false, minimum: 0, maximum: ROLE_CREATE_MAIL_TTL_DAYS_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(ROLE_CREATE_MAIL_TTL_DAYS_MAX)
  ttlDays?: number;
}
