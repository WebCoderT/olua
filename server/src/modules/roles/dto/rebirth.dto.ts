import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { RoleDto } from "./role.dto";

/**
 * 转生请求（#1781）
 *
 * **只带修订号**：等级、转生次数、门槛、倍率一概由服务端算 —— 与技能升级
 * 「客户端只报升哪个技能」同一条纪律（报门槛就等于让改包自己定价）。
 */
export class RebirthRequestDto {
  @ApiProperty({ description: "客户端读到的修订号（乐观锁；对不上返回 20006）" })
  @IsInt({ message: "修订号必须是整数" })
  @Min(0, { message: "修订号不能为负" })
  revision: number;
}

/**
 * 转生结果（#1781 / #2073）
 *
 * 继承 `RoleDto`：转生后的等级 / 转生次数 / 累计等级 / 下一转、以及重算过的
 * 八项属性都在里面，客户端直接整份替换本地角色即可（与加点 / 成长线升级同一形态）。
 * 另外多带两个「这一次发生了什么」的数字，给飘字与确认框用。
 */
export class RebirthResultDto extends RoleDto {
  @ApiProperty({ description: "转生前的等级" })
  levelBefore: number;

  @ApiProperty({ description: "这一转要求的累计等级门槛（= 该转的 levelNeed）" })
  levelSpent: number;

  @ApiProperty({ description: "转生后剩余的等级（下限 1）" })
  levelAfter: number;

  static fromRow(row: RoleRow, onlineRoleId: string | null, detail: { levelBefore: number; levelSpent: number }): RebirthResultDto {
    const dto = new RebirthResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.levelBefore = detail.levelBefore;
    dto.levelSpent = detail.levelSpent;
    dto.levelAfter = row.level;
    return dto;
  }
}
