import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsInt, IsString } from "class-validator";
import { LOTTERY_DRAW_COUNTS } from "../../../common/constants/lottery";

/**
 * 玩家侧 · 抽奖（#1818）
 *
 * 奖池清单与概率**现读库**（打开弹窗现拉，不进配置快照 —— 限抽计数是运行时数据，
 * 配置快照永远到不了它）。抽奖结果全部由服务端 roll：客户端只说「抽哪个池、抽几次」。
 */

/** 玩家侧看到的一条奖池物品 */
export class LotteryItemViewDto {
  @ApiProperty({ description: "物品 id" })
  goodId: string;

  @ApiProperty({ description: "抽中一次发几件" })
  count: number;

  @ApiProperty({ description: "概率（百分比，两位小数）" })
  chancePct: number;

  @ApiProperty({ description: "是否展示在客户端的大奖框里（未勾的小奖仍参与抽奖，只是不展示）" })
  isGrand: boolean;
}

/** 玩家侧看到的一条奖池（只含启用中且有物品的池） */
export class LotteryPoolViewDto {
  @ApiProperty({ description: "奖池 id" })
  id: string;

  @ApiProperty({ description: "奖池名" })
  name: string;

  @ApiProperty({ description: "关联的客户端活动固定 key（空 = 不挂活动）" })
  activityKey: string;

  @ApiProperty({ description: "每抽消耗（绑定元宝）" })
  costBindGold: number;

  @ApiProperty({ description: "每角色每日限抽次数（0 = 不限）" })
  dailyLimit: number;

  @ApiProperty({ description: "今天已抽次数（不限抽时也回传，客户端不用特判）" })
  drawnToday: number;

  @ApiProperty({ description: "是否可抽（启用且已配奖品；空池只展示，抽奖会被服务端拒绝）" })
  available: boolean;

  @ApiProperty({ description: "物品清单（按运营配置的展示顺序；概率是服务端按当前清单算好的）", type: [LotteryItemViewDto] })
  items: LotteryItemViewDto[];

  @ApiProperty({ description: "客户端展示的大奖清单（只含勾选了大奖的条目，按展示顺序；概率仍按全量 items 算）", type: [LotteryItemViewDto] })
  grandItems: LotteryItemViewDto[];
}


/** `GET /roles/:id/lottery` 的回包 */
export class LotteryInfoDto {
  @ApiProperty({ description: "启用中的奖池（按展示顺序；空池也下发，available=false）", type: [LotteryPoolViewDto] })
  pools: LotteryPoolViewDto[];
}

/** 玩家侧看到的一条开启活动 */
export class ActivityEntryViewDto {
  @ApiProperty({ description: "活动固定 key（与客户端按钮脚本上的 activityKey 对齐）" })
  key: string;

  @ApiProperty({ description: "活动名称" })
  name: string;

  @ApiProperty({ description: "关联到该活动的启用奖池 id（展示顺序首个；没有则空串）" })
  lotteryPoolId: string;
}

/** `GET /roles/:id/activities` 的回包 */
export class ActivityListDto {
  @ApiProperty({ description: "开启中的活动入口（按展示顺序；客户端据此显示对应按钮）", type: [ActivityEntryViewDto] })
  activities: ActivityEntryViewDto[];
}

/** 抽奖入参：只说抽哪个池、抽几次 */
export class LotteryDrawDto {
  @ApiProperty({ description: "奖池 id" })
  @IsString({ message: "奖池 id 必须是字符串" })
  poolId: string;

  @ApiProperty({
    description: `抽数（十连逐次独立 roll、可重复；一次落库，背包放不下整单拒绝）`,
    enum: [...LOTTERY_DRAW_COUNTS],
    example: 1,
  })
  @IsInt({ message: "抽数必须是整数" })
  @IsIn([...LOTTERY_DRAW_COUNTS] as unknown as number[], { message: "抽数只能是 1 或 10" })
  count: number;
}

/** 抽中的一份奖品 */
export class LotteryDrawResultDto {
  @ApiProperty({ description: "物品 id（装备基础件已展开成具体变体 id）" })
  goodId: string;

  @ApiProperty({ description: "件数（同 id 多次抽中已合并）" })
  count: number;
}

/** `POST /roles/:id/lottery-draw` 的回包 */
export class LotteryDrawResponseDto {
  @ApiProperty({ description: "抽中的奖品（同 id 已合并；十连可重复）", type: [LotteryDrawResultDto] })
  results: LotteryDrawResultDto[];

  @ApiProperty({ description: "抽奖扣费后的绑定元宝余额（客户端以它为准刷新，不做本地扣减）" })
  bindGold: number;

  @ApiProperty({
    description: "发奖后的背包网格（客户端整体替换本地存档；与存档 data.bag 同构）",
    type: "object",
    additionalProperties: true,
  })
  bag: unknown;

  @ApiProperty({ description: "发奖后的角色修订号（客户端拿它续上乐观锁基线）" })
  revision: number;
}
