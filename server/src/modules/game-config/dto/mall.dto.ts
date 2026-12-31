import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { EQUIPMENT_SLOT_KEYS } from "./equipment.dto";

/** 售价与购买等级的防御性上限（绑定元宝计价；与装备售卖价同一量级） */
export const MALL_PRICE_MAX = 100_000_000;
/**
 * 售价下限（#814 / C3）
 *
 * **0 是最贵的一种定价**：售价 0 + 回收价 > 0 = 无限买 → 无限卖，玩家不需要改包，
 * 只需要点两次按钮。所以商城价从 1 起，不接受「免费上架」。
 */
export const MALL_PRICE_MIN = 1;
/**
 * 回收价相对售价的上限比例（#814 / C3）
 *
 * 与「售价下限 1」是**同一条不变式**的两半：只要 `回收价 ≤ 售价 × 50%`，任何买进卖出
 * 都亏一半，刷不出正向收益；只看其中一条都能绕过（价 1 / 回收 1 仍然不亏）。
 */
export const MALL_RECYCLE_RATIO_MAX = 0.5;
/** 购买等级上限（与角色等级表同一量级） */
export const MALL_LEVEL_MAX = 10_000;

/**
 * 每日限购的防御性上限（#846）
 *
 * 0 = 不限购（与 `drugs.cooldown = 0` 同口径）。上限只是防手滑输入天文数字，
 * 不是玩法约束 —— 想「一人一天一亿件」也是运营的自由，只是没人这么配。
 */
export const MALL_DAILY_LIMIT_MAX = 100_000;
/** 终生限购的防御性上限（0 = 不限购，与每日限购互斥；同一量级） */
export const MALL_LIFETIME_LIMIT_MAX = 100_000;

/** 库存「不限量」的哨兵值（#846）：-1 = 不限量，0 = 售罄停售 */
export const MALL_STOCK_UNLIMITED = -1;
/** 库存数量的防御性上限（#846） */
export const MALL_STOCK_MAX = 100_000_000;

/**
 * 商城可上架的品类（#763 / #2088 / #2164）
 *
 * 商品是**关联数据**，所以「能卖什么」由目录决定而不是运营手输：九类 ——
 * 装备变体（`equipment_variants`，每件基础件 15 行）、药品（`drugs`，11 行）、技能书
 * （`skill_books`，买进背包、用书学会对应技能；职业限制由书自己配）、时装
 * （`fashions`，外观-only，买进 `fashionsOwned` 而非背包；#2088）、礼包
 * （`gift_packs`，买进背包，使用后按服务端礼包表展开发奖；#2170）、货币道具
 * （`money_items`，买进背包，使用后按服务端面值入账绑定元宝；#2352）、物品
 * （`items`，材料 / 其它，买进背包；#2362）、回城石
 * （`return_stones`，买进背包，使用后回到目标安全地图复活点；#1780）与升级卷轴
 * （`level_scrolls`，买进背包，使用后按等级区间硬性 +1 级；#787）。
 */
export const MALL_GOOD_KINDS = ["equipment", "drug", "skill_book", "fashion", "gift", "money", "item", "return_stone", "level_scroll"] as const;

/** 上架弹窗「分类」下拉里表示药品的那一项（其余取值 = 装备部位 key） */
export const MALL_CATEGORY_DRUG = "drug";
/** 上架弹窗「分类」下拉里表示技能书的那一项（#2164；与 GOOD_TYPE.SKILL_BOOK 同名） */
export const MALL_CATEGORY_SKILL_BOOK = "skill_book";
/** 上架弹窗「分类」下拉里表示时装的那一项（时装不是装备部位，单列一档；#2088） */
export const MALL_CATEGORY_FASHION = "fashion";
/** 上架弹窗「分类」下拉里表示礼包的那一项（与 GOOD_TYPE.GIFT 同名；#2170） */
export const MALL_CATEGORY_GIFT = "gift";
/** 上架弹窗「分类」下拉里表示货币道具的那一项（与 GOOD_TYPE.MONEY 不同名；#2352） */
export const MALL_CATEGORY_MONEY = "money";
/** 上架弹窗「分类」下拉里表示物品（items 表：材料 / 其它）的那一项（#2362） */
export const MALL_CATEGORY_ITEM = "item";
/** 上架弹窗「分类」下拉里表示回城石（return_stones 表：使用后回目标安全图；与 GOOD_TYPE.RETURN_STONE 同名） */
export const MALL_CATEGORY_RETURN_STONE = "return_stone";
/** 上架弹窗「分类」下拉里表示升级卷轴（level_scrolls 表：使用后 +1 级；与 GOOD_TYPE.SCROLL 不同名） */
export const MALL_CATEGORY_LEVEL_SCROLL = "level_scroll";

/** 商城分类（运营自建的陈列分组） */
export class MallCategoryDto {
  @ApiProperty({ description: "分类 id（自建时由服务端生成）" })
  id: string;

  @ApiProperty({ description: "显示名（管理端与客户端页签共用）" })
  label: string;

  @ApiProperty({ description: "排序值（小者在先）" })
  sortOrder: number;

  @ApiProperty({ description: "分类下的上架商品数" })
  goodCount: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: { id: string; label: string; sort_order: number; updated_at: number }, goodCount = 0): MallCategoryDto {
    const dto = new MallCategoryDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.sortOrder = row.sort_order;
    dto.goodCount = goodCount;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 新建分类入参（id 由服务端生成，运营只给名字与排序） */
export class CreateMallCategoryDto {
  @ApiProperty({ description: "分类显示名（1~20 字）", minLength: 1, maxLength: 20 })
  @IsString({ message: "分类名必须是字符串" })
  @MinLength(1, { message: "分类名不能为空" })
  @MaxLength(20, { message: "分类名最长 20 字" })
  label!: string;

  @ApiPropertyOptional({ description: "排序值（缺省排到最后）" })
  @IsOptional()
  @IsInt({ message: "排序值必须是整数" })
  sortOrder?: number;
}

/** 修改分类入参（只许改名字与排序；分类不带任何数值） */
export class UpdateMallCategoryDto {
  @ApiPropertyOptional({ description: "分类显示名（1~20 字）" })
  @IsOptional()
  @IsString({ message: "分类名必须是字符串" })
  @MinLength(1, { message: "分类名不能为空" })
  @MaxLength(20, { message: "分类名最长 20 字" })
  label?: string;

  @ApiPropertyOptional({ description: "排序值（小者在先）" })
  @IsOptional()
  @IsInt({ message: "排序值必须是整数" })
  sortOrder?: number;
}

/** 删除分类的响应 */
export class MallCategoryRemoveDto {
  @ApiProperty({ description: "被删除的分类 id" })
  id!: string;

  @ApiProperty({ description: "恒为 true（删除成功）" })
  removed!: boolean;
}

/**
 * 一条上架商品视图（商品本体字段来自装备 / 药品数据，价格与等级来自 mall_goods）
 *
 * `kind / label / icon / slot / level / prefix / suffix` 是**只读展示** ——
 * 商品是关联数据，运营只改 `price`（售价）与 `requiredLevel`（购买等级）。
 *
 * 前后缀只给序号不给中文名：文案住在 `equipment_meta`（「装备设置」页可改），
 * 一处改动全场跟着变，管理端按序号查表显示。药品没有部位与前后缀（`slot` 空、两位 0）。
 */
export class MallGoodItemDto {
  @ApiProperty({ description: "商品 id（装备变体 id，如 cloth_1_p3s2；药品为其 drugs.id；技能书为其 skill_books.id；时装为其 fashions.id；货币道具为其 money_items.id；物品为其 items.id）" })
  id: string;

  @ApiProperty({ description: "所属分类 id" })
  categoryId: string;

  @ApiProperty({ description: "品类：equipment（装备）/ drug（药品）/ skill_book（技能书）/ fashion（时装）/ gift（礼包）/ money（货币道具）/ item（物品）/ return_stone（回城石）/ level_scroll（升级卷轴）" })
  kind: string;

  @ApiProperty({ description: "显示名（取各自数据表的 label：装备 / 药品 / 技能书 / 时装 / 礼包 / 货币道具 / 物品 / 回城石 / 升级卷轴）" })
  label: string;

  @ApiProperty({ description: "图标（resources 相对路径；取各自数据表的 icon）" })
  icon: string;

  @ApiProperty({ description: "部位（EQUIPMENT_TYPE 的枚举值；药品 / 技能书 / 时装为空串）" })
  slot: string;

  @ApiProperty({ description: "装备的等级需求（装备数据，只读展示）" })
  level: number;

  @ApiProperty({ description: "前缀序号（品质；文案在 equipment_meta.prefix_labels，只读展示）" })
  prefix: number;

  @ApiProperty({ description: "后缀序号（阶级；文案在 equipment_meta.suffix_labels，只读展示）" })
  suffix: number;

  @ApiProperty({ description: "售价（绑定元宝/件；0 = 免费）" })
  price: number;

  @ApiProperty({ description: "购买等级（角色等级不足时禁购）" })
  requiredLevel: number;

  @ApiProperty({ description: "每日限购件数（0 = 不限购；与 lifetimeLimit 互斥）" })
  dailyLimit: number;

  @ApiProperty({ description: "终生限购件数（0 = 不限购；与 dailyLimit 互斥）" })
  lifetimeLimit: number;

  @ApiProperty({ description: "全服库存件数（-1 = 不限量，0 = 售罄）" })
  stock: number;

  @ApiProperty({ description: "已售件数（运行时计数，不进快照；不限量商品恒 0）" })
  sold: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;
}

/** 上架商品列表查询入参 */
export class MallGoodQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "按分类筛（分类 id）" })
  @IsOptional()
  @IsString({ message: "分类 id 必须是字符串" })
  categoryId?: string;

  @ApiPropertyOptional({ description: "关键字：模糊匹配商品 id 与显示名" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({
    description: "按部位筛（取值：" + EQUIPMENT_SLOT_KEYS.join(" / ") + "）",
  })
  @IsOptional()
  @IsString({ message: "部位必须是字符串" })
  @IsIn(EQUIPMENT_SLOT_KEYS, { message: "部位取值不合法" })
  slot?: string;

  @ApiPropertyOptional({ description: "按品类筛：equipment（装备）/ drug（药品）/ skill_book（技能书）/ fashion（时装）/ gift（礼包）/ money（货币道具）/ item（物品）/ return_stone（回城石）/ level_scroll（升级卷轴）" })
  @IsOptional()
  @IsString({ message: "品类必须是字符串" })
  @IsIn(MALL_GOOD_KINDS, { message: "品类取值不合法" })
  kind?: string;

  @ApiPropertyOptional({ description: "按物品等级精确筛（装备等级需求 / 药品等级；留空 = 全部）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "等级必须是整数" })
  @Min(0, { message: "等级不能为负" })
  level?: number;
}

/**
 * 上架弹窗的「可上架目录」查询（#763）
 *
 * `category` 是**物品自己的分类**，不是商城的陈列分类：装备填部位 key（weapon / cloth …），
 * 药品填 `drug`，技能书填 `skill_book`，时装填 `fashion`，礼包填 `gift`，货币道具填 `money`，
 * 物品填 `item`，回城石填 `return_stone`，升级卷轴填 `level_scroll`，留空 = 全部。
 * `level` 是精确等级（装备等级需求 / 药品等级 / 技能书取教会技能的等级需求 / 物品等级），
 * 时装、礼包、货币道具与回城石恒 0，升级卷轴取可用等级下限 `min_level`，留空 = 全部。
 */
export class MallCatalogQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description:
      "物品分类：部位 key（" + EQUIPMENT_SLOT_KEYS.join(" / ") + "）或 drug（药品）/ skill_book（技能书）/ fashion（时装）/ gift（礼包）/ money（货币道具）/ item（物品）/ return_stone（回城石）/ level_scroll（升级卷轴）；留空 = 全部",
  })
  @IsOptional()
  @IsString({ message: "分类必须是字符串" })
  @IsIn(
    [
      ...EQUIPMENT_SLOT_KEYS,
      MALL_CATEGORY_DRUG,
      MALL_CATEGORY_SKILL_BOOK,
      MALL_CATEGORY_FASHION,
      MALL_CATEGORY_GIFT,
      MALL_CATEGORY_MONEY,
      MALL_CATEGORY_ITEM,
      MALL_CATEGORY_RETURN_STONE,
      MALL_CATEGORY_LEVEL_SCROLL,
    ],
    { message: "分类取值不合法" },
  )
  category?: string;

  @ApiPropertyOptional({ description: "精确等级（留空 = 全部等级）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "等级必须是整数" })
  @Min(0, { message: "等级不能为负" })
  level?: number;

  @ApiPropertyOptional({ description: "关键字：模糊匹配 id 与名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 上架弹窗里的一条候选物品（`listed` 已在商城上架的行也照实列出，好让运营知道别再点） */
export class MallCatalogItemDto {
  @ApiProperty({ description: "物品 id（装备变体 id / 药品 id / 技能书 id / 时装 id / 礼包 id / 货币道具 id / 物品 id / 回城石 id / 升级卷轴 id）" })
  id: string;

  @ApiProperty({ description: "品类：equipment（装备）/ drug（药品）/ skill_book（技能书）/ fashion（时装）/ gift（礼包）/ money（货币道具）/ item（物品）/ return_stone（回城石）/ level_scroll（升级卷轴）" })
  kind: string;

  @ApiProperty({ description: "显示名" })
  label: string;

  @ApiProperty({ description: "图标（resources 相对路径）" })
  icon: string;

  @ApiProperty({ description: "部位（药品为空串）" })
  slot: string;

  @ApiProperty({ description: "等级（装备等级需求 / 药品等级）" })
  level: number;

  @ApiProperty({ description: "前缀序号（品质；药品恒 0）" })
  prefix: number;

  @ApiProperty({ description: "后缀序号（阶级；药品恒 0）" })
  suffix: number;

  @ApiProperty({ description: "是否已在商城上架（一件物品全商城只能挂一行）" })
  @IsBoolean()
  listed: boolean;
}

/** 可上架目录分页结果（`levels` = 当前分类下出现过的等级，给弹窗的等级下拉用） */
export class MallCatalogPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的候选物品", type: [MallCatalogItemDto] })
  list: MallCatalogItemDto[];

  @ApiProperty({ description: "当前分类下出现过的等级（升序去重；与关键字无关）", type: [Number] })
  levels: number[];
}

/** 商城商品分页结果（`levels` = 当前分类范围内出现过的物品等级，给检索下拉用） */
export class MallGoodPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的上架商品视图", type: [MallGoodItemDto] })
  list: MallGoodItemDto[];

  @ApiProperty({ description: "当前分类范围内出现过的物品等级（升序去重；与关键字/等级筛选无关）", type: [Number] })
  levels: number[];
}

/** 上架商品入参（商品 id 必须是装备变体；一件装备只能挂一行） */
export class CreateMallGoodDto {
  @ApiProperty({ description: "商品 id（装备变体 id，如 cloth_1_p3s2）" })
  @IsString({ message: "商品 id 必须是字符串" })
  @MinLength(1, { message: "商品 id 不能为空" })
  id!: string;

  @ApiProperty({ description: "所属分类 id" })
  @IsString({ message: "分类 id 必须是字符串" })
  @MinLength(1, { message: "分类 id 不能为空" })
  categoryId!: string;

  @ApiPropertyOptional({ description: "售价（绑定元宝/件，下限 1；缺省按 1 上架）", minimum: MALL_PRICE_MIN, maximum: MALL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售价必须是整数" })
  @Min(MALL_PRICE_MIN, { message: "售价不能低于 1（免费商品 + 回收价 = 无限绑定元宝，#814）" })
  @Max(MALL_PRICE_MAX, { message: "售价超出防御性上限" })
  price?: number;

  @ApiPropertyOptional({ description: "购买等级（缺省 0 = 不限等级）", minimum: 0, maximum: MALL_LEVEL_MAX })
  @IsOptional()
  @IsInt({ message: "购买等级必须是整数" })
  @Min(0, { message: "购买等级不能为负" })
  @Max(MALL_LEVEL_MAX, { message: "购买等级超出防御性上限" })
  requiredLevel?: number;

  @ApiPropertyOptional({
    description: "每日限购件数（0 / 留空 = 不限购；按角色按 05:00 切日计）",
    minimum: 0,
    maximum: MALL_DAILY_LIMIT_MAX,
  })
  @IsOptional()
  @IsInt({ message: "每日限购必须是整数" })
  @Min(0, { message: "每日限购不能为负（0 = 不限购）" })
  @Max(MALL_DAILY_LIMIT_MAX, { message: "每日限购超出防御性上限" })
  dailyLimit?: number;

  @ApiPropertyOptional({
    description: "终生限购件数（0 / 留空 = 不限购；与 dailyLimit 互斥，只能配置其中一种）",
    minimum: 0,
    maximum: MALL_LIFETIME_LIMIT_MAX,
  })
  @IsOptional()
  @IsInt({ message: "终生限购必须是整数" })
  @Min(0, { message: "终生限购不能为负（0 = 不限购）" })
  @Max(MALL_LIFETIME_LIMIT_MAX, { message: "终生限购超出防御性上限" })
  lifetimeLimit?: number;

  @ApiPropertyOptional({
    description: "全服库存件数（-1 / 留空 = 不限量；0 = 售罄停售）",
    minimum: MALL_STOCK_UNLIMITED,
    maximum: MALL_STOCK_MAX,
  })
  @IsOptional()
  @IsInt({ message: "库存必须是整数" })
  @Min(MALL_STOCK_UNLIMITED, { message: "库存不能小于 -1（-1 = 不限量）" })
  @Max(MALL_STOCK_MAX, { message: "库存超出防御性上限" })
  stock?: number;
}

/**
 * 修改商品入参 —— **只许改商城自己的六个字段**（分类 / 售价 / 购买等级 / 每日限购 / 终生限购 / 库存）
 *
 * 商品本体是关联数据（装备变体 / 药品），名称 / 图标 / 部位 / 等级归各自的配置页管，
 * 这里一个字都不接受。`categoryId` 是「在商城陈列里挪个位置」，与本体无关。
 * `dailyLimit` / `lifetimeLimit` / `stock` 是运营手段（限购、限量），改完立即对下一次购买生效（购买链路现查库）。
 */
export class UpdateMallGoodDto {
  @ApiPropertyOptional({ description: "所属分类 id（改分类 = 在商城陈列里挪个位置）" })
  @IsOptional()
  @IsString({ message: "分类 id 必须是字符串" })
  @MinLength(1, { message: "分类 id 不能为空" })
  categoryId?: string;

  @ApiPropertyOptional({ description: "售价（绑定元宝/件，下限 1）", minimum: MALL_PRICE_MIN, maximum: MALL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售价必须是整数" })
  @Min(MALL_PRICE_MIN, { message: "售价不能低于 1（免费商品 + 回收价 = 无限绑定元宝，#814）" })
  @Max(MALL_PRICE_MAX, { message: "售价超出防御性上限" })
  price?: number;

  @ApiPropertyOptional({ description: "购买等级", minimum: 0, maximum: MALL_LEVEL_MAX })
  @IsOptional()
  @IsInt({ message: "购买等级必须是整数" })
  @Min(0, { message: "购买等级不能为负" })
  @Max(MALL_LEVEL_MAX, { message: "购买等级超出防御性上限" })
  requiredLevel?: number;

  @ApiPropertyOptional({
    description: "每日限购件数（0 = 不限购）",
    minimum: 0,
    maximum: MALL_DAILY_LIMIT_MAX,
  })
  @IsOptional()
  @IsInt({ message: "每日限购必须是整数" })
  @Min(0, { message: "每日限购不能为负（0 = 不限购）" })
  @Max(MALL_DAILY_LIMIT_MAX, { message: "每日限购超出防御性上限" })
  dailyLimit?: number;

  @ApiPropertyOptional({
    description: "终生限购件数（0 = 不限购；与 dailyLimit 互斥，只能配置其中一种）",
    minimum: 0,
    maximum: MALL_LIFETIME_LIMIT_MAX,
  })
  @IsOptional()
  @IsInt({ message: "终生限购必须是整数" })
  @Min(0, { message: "终生限购不能为负（0 = 不限购）" })
  @Max(MALL_LIFETIME_LIMIT_MAX, { message: "终生限购超出防御性上限" })
  lifetimeLimit?: number;

  @ApiPropertyOptional({
    description: "全服库存件数（-1 = 不限量，0 = 售罄停售）",
    minimum: MALL_STOCK_UNLIMITED,
    maximum: MALL_STOCK_MAX,
  })
  @IsOptional()
  @IsInt({ message: "库存必须是整数" })
  @Min(MALL_STOCK_UNLIMITED, { message: "库存不能小于 -1（-1 = 不限量）" })
  @Max(MALL_STOCK_MAX, { message: "库存超出防御性上限" })
  stock?: number;
}

/** 下架商品的响应 */
export class MallGoodRemoveDto {
  @ApiProperty({ description: "被下架的商品 id" })
  id!: string;

  @ApiProperty({ description: "恒为 true（下架成功）" })
  removed!: boolean;
}

/** 快照段：一条上架商品（客户端陈列与购买都以这段为准） */
export class MallGoodEntryDto {
  @ApiProperty({ description: "商品 id（装备变体 id）" })
  id: string;

  @ApiProperty({ description: "所属分类 id" })
  categoryId: string;

  @ApiProperty({ description: "售价（绑定元宝/件）" })
  price: number;

  @ApiProperty({ description: "购买等级（0 = 不限）" })
  requiredLevel: number;

  @ApiProperty({
    description:
      "每日限购件数（0 = 不限购；与 lifetimeLimit 互斥）。**只有配置，没有「今天买了几个」** —— " +
      "运行时计数走 `GET /roles/:roleId/mall-limits`，那是随角色变的，不能进快照",
  })
  dailyLimit: number;

  @ApiProperty({
    description: "终生限购件数（0 = 不限购；与 dailyLimit 互斥）。已买件数同样走 mall-limits",
  })
  lifetimeLimit: number;

  @ApiProperty({ description: "全服库存件数（-1 = 不限量，0 = 售罄）。已售件数同样走 mall-limits" })
  stock: number;
}

/**
 * 「我这件商品还能买几件」（#846）
 *
 * 一件商品的**运行时**限购 / 库存视图。配置（`dailyLimit` / `stock`）也在里面回一份：
 * 客户端打开商城时只调这一个接口，不必把快照里的配置和这里的运行数拼起来看。
 */
export class MallLimitDto {
  @ApiProperty({ description: "商品 id" })
  goodId: string;

  @ApiProperty({ description: "今天已买几件（05:00 切日）" })
  dailyBought: number;

  @ApiProperty({ description: "每日限购（0 = 不限购；与 lifetimeLimit 互斥）" })
  dailyLimit: number;

  @ApiProperty({ description: "这个角色累计已买几件（终生限购的运行时计数；跨天不清）" })
  lifetimeBought: number;

  @ApiProperty({ description: "终生限购（0 = 不限购；与 dailyLimit 互斥）" })
  lifetimeLimit: number;

  @ApiProperty({ description: "全服已售件数（不限量商品恒 0）" })
  sold: number;

  @ApiProperty({ description: "全服库存（-1 = 不限量，0 = 售罄）" })
  stock: number;

  @ApiProperty({ description: "现在能不能买（等级 / 余额另有判据，这里只看限购与库存）" })
  @IsBoolean()
  purchasable: boolean;
}

/** 当前角色在全部上架商品上的限购 / 库存视图 */
export class MallLimitsDto {
  @ApiProperty({ description: "当前天号（05:00 切日；客户端不需要解释它，只用于排查）" })
  day: number;

  @ApiProperty({ description: "逐件商品的限购与库存", type: [MallLimitDto] })
  list: MallLimitDto[];
}

/** 重置库存的响应（运营手动续货） */
export class MallStockResetDto {
  @ApiProperty({ description: "商品 id" })
  id: string;

  @ApiProperty({ description: "重置后的已售件数（恒 0）" })
  sold: number;

  @ApiProperty({ description: "恒为 true（重置成功）" })
  @IsBoolean()
  reset: boolean;
}
