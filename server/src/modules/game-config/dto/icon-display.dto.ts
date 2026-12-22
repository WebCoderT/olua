import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";
import { IconDisplayRow } from "../../../database/rows";
import { ICON_DISPLAY_KINDS } from "../../../common/constants/icon-display";

/** 展示口径的取值范围（与客户端 GoodSlotView 的 48×48 对齐同一口径） */
const OFFSET_MAX = 4000;
const SCALE_MIN = 0.1;
const SCALE_MAX = 5;
const FRAME_RATE_MAX = 60;

/**
 * 一条图标展示配置（嵌在称号 / 特效等实体的 DTO 里）
 *
 * 只描述「这张图怎么在 48×48 槽里显示」：静态单图还是动态帧、偏移、缩放、动态帧率、特效动作分组。
 * 资源路径由宿主实体自己带（称号 animation / 特效 resource），这里不重复存。
 */
export class IconDisplayDto {
  @ApiProperty({ description: "是否动态图标（true = 按帧动画循环播，false = 静态单图）" })
  @IsBoolean({ message: "animated 必须是布尔" })
  animated: boolean;

  @ApiProperty({ description: "48×48 槽内水平偏移（右为正，像素）", minimum: -OFFSET_MAX, maximum: OFFSET_MAX })
  @IsNumber({}, { message: "offsetX 必须是数字" })
  @Min(-OFFSET_MAX, { message: `offsetX 不能小于 -${OFFSET_MAX}` })
  @Max(OFFSET_MAX, { message: `offsetX 不能大于 ${OFFSET_MAX}` })
  offsetX: number;

  @ApiProperty({ description: "48×48 槽内垂直偏移（上为正，像素）", minimum: -OFFSET_MAX, maximum: OFFSET_MAX })
  @IsNumber({}, { message: "offsetY 必须是数字" })
  @Min(-OFFSET_MAX, { message: `offsetY 不能小于 -${OFFSET_MAX}` })
  @Max(OFFSET_MAX, { message: `offsetY 不能大于 ${OFFSET_MAX}` })
  offsetY: number;

  @ApiProperty({ description: "等比缩放（1 = 原图尺寸）", minimum: SCALE_MIN, maximum: SCALE_MAX })
  @IsNumber({}, { message: "scale 必须是数字" })
  @Min(SCALE_MIN, { message: `scale 不能小于 ${SCALE_MIN}` })
  @Max(SCALE_MAX, { message: `scale 不能大于 ${SCALE_MAX}` })
  scale: number;

  @ApiProperty({ description: "动态帧率（每秒帧数；0 = 走域缺省）", minimum: 0, maximum: FRAME_RATE_MAX })
  @IsInt({ message: "frameRate 必须是整数" })
  @Min(0, { message: "frameRate 不能为负" })
  @Max(FRAME_RATE_MAX, { message: `frameRate 不能大于 ${FRAME_RATE_MAX}` })
  frameRate: number;

  @ApiProperty({ description: "特效动作分组（空串 = 整包播；称号不用）" })
  @IsString({ message: "action 必须是字符串" })
  action: string;

  static from(row: IconDisplayRow): IconDisplayDto {
    const dto = new IconDisplayDto();
    dto.animated = !!row.animated;
    dto.offsetX = Number(row.offset_x) || 0;
    dto.offsetY = Number(row.offset_y) || 0;
    dto.scale = Number(row.scale) > 0 ? Number(row.scale) : 1;
    dto.frameRate = Number(row.frame_rate) || 0;
    dto.action = row.action ?? "";
    return dto;
  }

  /** 缺省配置（没有行时客户端回退的同一口径） */
  static defaults(): IconDisplayDto {
    // 必须是真实实例：normalize() 返回它后调用方要接着调 toRow()，
    // 用 `as` 断言只会造出没有原型方法的普通对象（运行时 toRow is not a function）。
    const dto = new IconDisplayDto();
    dto.animated = false;
    dto.offsetX = 0;
    dto.offsetY = 0;
    dto.scale = 1;
    dto.frameRate = 0;
    dto.action = "";
    return dto;
  }

  /** 拍平成行（写库用；kind/refId 由调用方按实体补） */
  toRow(kind: string, refId: number, updatedAt: number): IconDisplayRow {
    return {
      kind,
      ref_id: refId,
      animated: this.animated ? 1 : 0,
      offset_x: this.offsetX,
      offset_y: this.offsetY,
      scale: this.scale,
      frame_rate: this.frameRate,
      action: this.action ?? "",
      updated_at: updatedAt,
    };
  }
}

/** 入参：图标展示配置（部分更新时整份提交，缺字段按缺省补） */
export class IconDisplayInputDto {
  @ApiPropertyOptional({ description: "是否动态图标（缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "animated 必须是布尔" })
  animated?: boolean;

  @ApiPropertyOptional({ description: "水平偏移（右为正，缺省 0）" })
  @IsOptional()
  @IsNumber({}, { message: "offsetX 必须是数字" })
  @Min(-OFFSET_MAX)
  @Max(OFFSET_MAX)
  offsetX?: number;

  @ApiPropertyOptional({ description: "垂直偏移（上为正，缺省 0）" })
  @IsOptional()
  @IsNumber({}, { message: "offsetY 必须是数字" })
  @Min(-OFFSET_MAX)
  @Max(OFFSET_MAX)
  offsetY?: number;

  @ApiPropertyOptional({ description: "等比缩放（缺省 1）" })
  @IsOptional()
  @IsNumber({}, { message: "scale 必须是数字" })
  @Min(SCALE_MIN)
  @Max(SCALE_MAX)
  scale?: number;

  @ApiPropertyOptional({ description: "动态帧率（缺省 0 = 走域缺省）" })
  @IsOptional()
  @IsInt({ message: "frameRate 必须是整数" })
  @Min(0)
  @Max(FRAME_RATE_MAX)
  frameRate?: number;

  @ApiPropertyOptional({ description: "特效动作分组（缺省空串）" })
  @IsOptional()
  @IsString({ message: "action 必须是字符串" })
  action?: string;

  /** 归一成完整配置（缺字段补缺省） */
  normalize(): IconDisplayDto {
    const out = IconDisplayDto.defaults();
    if (this.animated !== undefined) out.animated = this.animated;
    if (this.offsetX !== undefined) out.offsetX = this.offsetX;
    if (this.offsetY !== undefined) out.offsetY = this.offsetY;
    if (this.scale !== undefined && this.scale > 0) out.scale = this.scale;
    if (this.frameRate !== undefined && this.frameRate >= 0) out.frameRate = this.frameRate;
    if (this.action !== undefined) out.action = this.action;
    return out;
  }
}

/**
 * 快照里的单行：`kind + refId` 定位 + 展示口径
 *
 * 单独成段下发而不是塞进称号 / 特效各自的表里：一张通用表，客户端 GoodSlot 按
 * 「实体类型 + 行 id」查同一份配置，特效没进快照也不影响它被贵族特权引用时读到。
 */
export class IconDisplayEntryDto extends IconDisplayDto {
  @ApiProperty({ description: "实体类型：title = 称号，effect = 特效", enum: [...ICON_DISPLAY_KINDS] })
  kind: string;

  @ApiProperty({ description: "实体行 id（称号 = titles.id，特效 = effects.id）", minimum: 1 })
  refId: number;

  static fromRow(row: IconDisplayRow): IconDisplayEntryDto {
    const dto = new IconDisplayEntryDto();
    Object.assign(dto, IconDisplayDto.from(row));
    dto.kind = row.kind;
    dto.refId = row.ref_id;
    return dto;
  }
}
