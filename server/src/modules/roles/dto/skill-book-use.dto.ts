import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { RoleDto } from "./role.dto";

/** 使用技能书的请求：客户端只报「用背包哪一格」，学什么技能读服务端配置 */
export class SkillBookUseDto {
  @ApiProperty({ description: "背包行", minimum: 0, maximum: 99, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  row!: number;

  @ApiProperty({ description: "背包列", minimum: 0, maximum: 99, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  col!: number;

  @ApiProperty({ description: "修订号（乐观锁，必填）", minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

/** 使用技能书的结果：学会的技能 id + 服务端写回后的角色 */
export class SkillBookUseResultDto extends RoleDto {
  @ApiProperty({ description: "使用的技能书 id" })
  itemId: string;

  @ApiProperty({ description: "本次学会的技能 id" })
  skillId: string;

  static fromRow(row: RoleRow, onlineRoleId: string | null, itemId: string, skillId: string): SkillBookUseResultDto {
    const dto = new SkillBookUseResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.itemId = itemId;
    dto.skillId = skillId;
    return dto;
  }
}
