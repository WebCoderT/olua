import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { ROLE_FIELD_VALUE_MAX_LENGTH } from "../role-data.util";

/**
 * 快捷键槽位上限（#2019）：客户端 `initialShortcutKeys` 目前 10 格，这里留一倍余量，
 * 只当结构护栏 —— 槽位的数量与顺序仍由客户端配置决定，服务端不认识技能 id。
 */
export const SHORTCUT_SLOT_MAX = 20;

/** 键码上限（键盘 keyCode，0~255 足够覆盖数字键） */
const SHORTCUT_KEY_MAX = 255;

/** 一个快捷键槽位（label / key 是客户端配置，服务端只验结构、原样存证） */
export class ShortcutKeySlotDto {
  @ApiProperty({ description: "槽位显示文字（键帽，如 '1'）", example: "1" })
  @IsString()
  @MaxLength(ROLE_FIELD_VALUE_MAX_LENGTH)
  label!: string;

  @ApiProperty({ description: "键码（如 49 = 数字 1）", minimum: 0, maximum: SHORTCUT_KEY_MAX, example: 49 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SHORTCUT_KEY_MAX)
  key!: number;

  @ApiProperty({
    description: "绑定的技能 id；null = 空槽",
    type: "string",
    nullable: true,
    example: "1001",
  })
  @IsOptional()
  @IsString()
  @MaxLength(ROLE_FIELD_VALUE_MAX_LENGTH)
  skillId!: string | null;
}

/**
 * 设置快捷键请求（#2019：设键改为服务端权威写入）
 *
 * 客户端提交**整份**对齐后的槽位数组（位置与绑定由客户端配置决定，服务端只验结构与体量，
 * 与 bag-op 的 move/tidy 同一取向 —— 服务端不认识技能 id 清单，不校验内容）。
 * 服务端读改写存档的 `data.shortcutKeys`、revision+1 落库，并把最新数组通过应答与
 * `roleUpdate` 帧带回来。客户端不再本地预写 + 防抖推送，从根上消除「设键未落库就被
 * 切图/重连的基线帧覆盖」的竞态。
 */
export class SetShortcutKeyDto {
  @ApiProperty({ description: "对齐后的完整快捷键槽位数组", type: [ShortcutKeySlotDto], maxItems: SHORTCUT_SLOT_MAX })
  @IsArray()
  @ArrayMaxSize(SHORTCUT_SLOT_MAX)
  @ValidateNested({ each: true })
  @Type(() => ShortcutKeySlotDto)
  keys!: ShortcutKeySlotDto[];

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}
