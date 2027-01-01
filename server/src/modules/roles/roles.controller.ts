import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse, ApiVoidResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiPlayerDoc } from "../../common/decorators/api-doc.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { AuthenticatedUser } from "../../common/interfaces/api-envelope.interface";
import { CreateRoleDto, SaveRoleDto } from "./dto/create-role.dto";
import { BagOpDto, BagOpResultDto } from "./dto/bag-op.dto";
import { WarehouseOpDto, WarehouseOpResultDto } from "./dto/warehouse-op.dto";
import { SetShortcutKeyDto } from "./dto/shortcut-key.dto";
import { DrugUseDto, DrugUseResultDto } from "./dto/drug-use.dto";
import { MoneyUseDto, MoneyUseResultDto } from "./dto/money-use.dto";
import { GiftUseDto, GiftUseResultDto } from "./dto/gift-use.dto";
import { RedPacketUseDto, RedPacketUseResultDto } from "./dto/red-packet-use.dto";
import { ActivityListDto, LotteryDrawDto, LotteryDrawResponseDto, LotteryInfoDto } from "./dto/lottery.dto";
import { LevelScrollUseDto, LevelScrollUseResultDto } from "./dto/level-scroll-use.dto";
import { ReturnStoneUseDto, ReturnStoneUseResultDto } from "./dto/return-stone-use.dto";
import { BagUseBatchDto, BagUseBatchResultDto } from "./dto/bag-use-batch.dto";
import { SkillUpgradeDto, SkillUpgradeResultDto } from "./dto/skill-upgrade.dto";
import { SkillBookUseDto, SkillBookUseResultDto } from "./dto/skill-book-use.dto";
import { RebirthRequestDto, RebirthResultDto } from "./dto/rebirth.dto";
import { GrowthUpgradeDto } from "./dto/growth-upgrade.dto";
import { GrowthWearDto } from "./dto/growth-wear.dto";
import { GrowthUpgradeResultDto, RoleDto, RoleSummaryDto } from "./dto/role.dto";
import { MallPurchaseDto, MallPurchaseResultDto } from "./dto/mall-purchase.dto";
import { MallLimitsDto } from "../game-config/dto/mall.dto";
import { FashionBuyDto, FashionBuyResultDto, FashionWearDto, FashionWearResultDto } from "./dto/fashion.dto";
import { ReviveResultDto } from "./dto/revive.dto";
import { SellGoodsDto, SellGoodsResultDto } from "./dto/sell-goods.dto";
import { RolesService } from "./roles.service";
import { CardLevelService } from "../game-config/card-level.service";
import { RoleCardViewDto } from "../game-config/dto/card-level.dto";

/**
 * 客户端 · 角色接口
 *
 * 全部以**令牌里的账号**为准：路由里没有 accountId，也不读请求体里的账号，
 * 因此不存在「改个 id 就能操作别人角色」的口子。
 * 分组由方法级装饰器决定（自动类名分组已在 main.ts 关掉）。
 */
@Controller("roles")
export class RolesController {
  constructor(
    private readonly rolesService: RolesService,
    private readonly cardLevels: CardLevelService,
  ) {}

  @Get()
  @ApiPlayerDoc({ operationId: "role.list", summary: "角色列表", description: "按创建时间升序；不含 data（选角列表用）。" })
  @ApiDataResponse(RoleSummaryDto, { isArray: true, description: "角色概要列表" })
  list(@CurrentUser() user: AuthenticatedUser): RoleSummaryDto[] {
    return this.rolesService.list(user.id);
  }

  @Get("online")
  @ApiPlayerDoc({ operationId: "role.online", summary: "当前在线角色", description: "未选角色 / 在线角色已删时返回 null。" })
  @ApiDataResponse(RoleDto, { description: "在线角色完整数据，可能为 null", nullable: true })
  online(@CurrentUser() user: AuthenticatedUser): RoleDto | null {
    return this.rolesService.online(user.id);
  }

  @Post()
  @ApiPlayerDoc({
    operationId: "role.create",
    summary: "创建角色",
    description: "data 由客户端按自身配置生成；服务端校验结构、索引字段、数量上限与重名。第一个角色自动设为在线。",
  })
  @ApiDataResponse(RoleDto, { status: HttpStatus.CREATED, description: "创建成功" })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRoleDto): RoleDto {
    return this.rolesService.create(user.id, dto);
  }

  @Get(":id")
  @ApiPlayerDoc({ operationId: "role.detail", summary: "角色详情", description: "只能查自己账号下的角色（否则 403）。" })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleDto, { description: "角色完整数据" })
  detail(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): RoleDto {
    return this.rolesService.detail(user.id, id);
  }

  @Get(":id/cards")
  @ApiPlayerDoc({
    operationId: "role.cardList",
    summary: "角色卡片收集",
    description: "只查自己账号下的角色；返回每张卡持有数量、当前星级与下一级需求。星级由数量按全服门槛现算。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleCardViewDto, { isArray: true, description: "卡片收集列表" })
  cards(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): RoleCardViewDto[] {
    // detail 内部做账号归属校验（别人的角色 403），复用它避免第二套权限判断
    this.rolesService.detail(user.id, id);
    return this.cardLevels.listRoleCards(id);
  }

  @Put(":id")
  @ApiPlayerDoc({
    operationId: "role.save",
    summary: "保存角色进度",
    description:
      "全量覆盖 data；id 以路径为准（请求体里的 id 会被忽略）。\n\n" +
      "请求体可带 `revision`（客户端上次读到的修订号）：带上即开启**乐观锁**，与服务端当前值不一致时返回 20006 " +
      "（角色已在别处被修改），客户端应先拉一次详情、以最新数据为基线再继续推；不带则不做冲突校验。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleDto, { description: "保存后的角色" })
  save(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: SaveRoleDto): RoleDto {
    return this.rolesService.save(user.id, id, dto);
  }

  @Post(":id/select")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.select",
    summary: "选中（进入）角色",
    description:
      "把该角色设为账号的在线角色。**进入游戏即存档版本闸**：老版本存档当场迁到当前版本并落库" +
      "（迁移不推进修订号）；存档版本比服务端新、或迁移链缺环时拒登（20028，提示联系客服），" +
      "此时在线标记不变、存档一个字节都不动。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleDto, { description: "被选中的角色" })
  select(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): RoleDto {
    return this.rolesService.select(user.id, id);
  }

  @Post(":id/growth-upgrade")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.growthUpgrade",
    summary: "成长线升级（称号 / 战魂 / 军衔）",
    description:
      "扣费与阶位推进都在服务端：按库里的成长链（upgrade_order / 军衔阶号）算出下一阶并校验 `targetLevel` 一致，" +
      "扣绑定元宝后原子推进（revision +1）。\n\n" +
      "失败路径业务码分段：20008 目标不是下一阶（含已满阶）/ 20009 绑定元宝不足 / 20010 当前称号不在升级链上（渠道被切走）；" +
      "带上 `revision` 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(GrowthUpgradeResultDto, { description: "升级后的角色（含本次消耗与到达阶位）" })
  growthUpgrade(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: GrowthUpgradeDto): GrowthUpgradeResultDto {
    return this.rolesService.upgradeGrowth(user.id, id, dto);
  }

  @Post(":id/growth-wear")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.growthWear",
    summary: "成长线佩戴切换（称号 / 战魂；#1406 双槽位）",
    description:
      "佩戴（外显）与属性生效是两个独立槽位，可分别指向不同档位（设计稿 25 称号总览 / 26 战魂总览）：\n\n" +
      "- `slot = \"worn\"`：头顶名牌 / 灵体外显，`level = 0` 表示不佩戴（隐藏外显）；\n" +
      "- `slot = \"effective\"`：属性按这一档算，不允许 0；目标档必须已获得（链序 ≤ 进度链序）。\n\n" +
      "只切槽位不扣费、不动升级链进度。失败路径业务码：20042 目标档不合法（不在链上 / 尚未获得 / 生效档为 0）；" +
      "乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleDto, { description: "切换后的角色（effective 变化时八项属性与战斗力已重算）" })
  growthWear(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: GrowthWearDto): RoleDto {
    return this.rolesService.wearGrowth(user.id, id, dto);
  }

  @Post(":id/mall-purchase")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.mallPurchase",
    summary: "商城购买（扣费与入包都在服务端）",
    description:
      "价格与商城定价管理端同源（特殊价优先，未定价走统一价）；商品只卖装备变体（不在目录 → 404 50021）。\n" +
      "扣绑定元宝后物品进背包（存档 bag 网格里找空格，装备每件占一格；没有空格 → 20012）。\n" +
      "每日限购与全服库存在同一事务里占位（#846）：买满 → 50029、售罄 → 50030，两种都不扣钱不发货。\n\n" +
      "失败路径：20011 绑定元宝不足 / 20012 背包已满 / 50029 今日限购已满 / 50030 售罄；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(MallPurchaseResultDto, { description: "购买后的角色（含本次消耗与买完之后的限购/库存数）" })
  mallPurchase(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: MallPurchaseDto): MallPurchaseResultDto {
    return this.rolesService.purchaseMallGood(user.id, id, dto);
  }

  @Get(":id/mall-limits")
  @ApiPlayerDoc({
    operationId: "role.mallLimits",
    summary: "商城的每日限购与库存（只读，客户端打开商城时拉一遍）",
    description:
      "一次返回**全部上架商品**的运行时数字：今天已买几件、每日限购、全服已售、全服库存，以及一个 " +
      "`purchasable`（只看限购与库存，等级与余额客户端另有判据）。\n\n" +
      "快照里只有配置（`dailyLimit` / `stock`），「今天买了几个」随角色与时刻变，不能进快照 —— 走这个接口。\n" +
      "天号每日 05:00 切（与日常任务同一把尺子），跨天不需要任何结算动作。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(MallLimitsDto, { description: "逐件商品的限购与库存" })
  mallLimits(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): MallLimitsDto {
    return this.rolesService.mallLimits(user.id, id);
  }

  @Get(":id/lottery")
  @ApiPlayerDoc({
    operationId: "role.lotteryInfo",
    summary: "抽奖奖池清单（只读，客户端打开抽奖弹窗时拉一遍）",
    description:
      "只回**启用中且有物品**的奖池，概率（百分比）与「今天已抽几次」都由服务端算好 —— " +
      "限抽计数是运行时数据，配置快照到不了它；消耗 / 权重每次现读库，运营改完下一抽就按新值算。\n\n" +
      "天号每日 05:00 切（与商城限购同一把尺子），跨天不需要任何结算动作。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(LotteryInfoDto, { description: "启用中的奖池（按展示顺序）" })
  lotteryInfo(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): LotteryInfoDto {
    return this.rolesService.lotteryInfo(user.id, id);
  }

  @Get(":id/activities")
  @ApiPlayerDoc({
    operationId: "role.activities",
    summary: "开启中的客户端活动入口（只读）",
    description:
      "只回管理端活动配置里 `enabled = 1` 的活动，按展示顺序；客户端按钮按住 `key` 对上就显示入口。" +
      "回包还带每个活动关联的启用奖池 id（展示顺序首个），弹窗据此取对应奖池数据。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(ActivityListDto, { description: "开启中的活动入口" })
  activities(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): ActivityListDto {
    return this.rolesService.activities(user.id, id);
  }

  @Post(":id/lottery-draw")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.lotteryDraw",
    summary: "抽奖（服务端权威加权随机，一次落库）",
    description:
      "客户端只说「抽哪个池、抽几次（1 / 10）」，结果、扣费、入包全在服务端；十连逐次独立 roll、可重复，" +
      "同 id 合并后一次入包。装备基础件在 roll 的那一刻按前后缀掉落权重抽变体（与怪物掉落同口径）。\n\n" +
      "**一次落库**：限抽占位（并发抢最后一抽整体回滚）→ 扣绑定元宝 → 物品入包。失败路径：" +
      "20046 奖池不可用（不存在 / 停用 / 没配物品）/ 20047 今日次数已用完 / 20011 绑定元宝不足 / " +
      "20012 背包放不下（整单拒绝，不扣钱）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(LotteryDrawResponseDto, { description: "抽中的奖品（goodId 已展开成具体变体 id）与最新修订号" })
  lotteryDraw(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: LotteryDrawDto): LotteryDrawResponseDto {
    return this.rolesService.drawLottery(user.id, id, dto);
  }

  @Post(":id/sell")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.sellGoods",
    summary: "出售 / 回收物品（扣物与入账都在服务端）",
    description:
      "价格只认共享快照的出售价表（装备 = 回收价曲线含前后缀倍率，材料 / 药品 = 条目价签），" +
      "**客户端报「卖什么、卖几件」，不报价**。同 id 的多条先合并；整单结算，任一条不合法都不落库。\n\n" +
      "失败路径：20018 该物品不可出售（快照里没有价签 —— 任务物 / 关键道具）/ 20019 背包数量不够卖；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(SellGoodsResultDto, { description: "出售后的角色（含逐行结算明细）" })
  sellGoods(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: SellGoodsDto): SellGoodsResultDto {
    return this.rolesService.sellGoods(user.id, id, dto);
  }

  @Post(":id/drug-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.drugUse",
    summary: "药品使用（回复结算与扣减都在服务端）",
    description:
      "回复量与药品管理端同源（drugs 表，管理端改回复量即时生效）：固定值 + 百分比 × maxHp/maxMp，各自封顶。\n" +
      "maxHp/maxMp 用服务端重算的战斗属性；使用后扣减背包格子数量（减到 0 清格）。\n\n" +
      "失败路径：20013 格子为空 / 非药品 / 无生效回复；20014 血蓝均已满；带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(DrugUseResultDto, { description: "使用后的角色（含本次回复量）" })
  drugUse(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: DrugUseDto): DrugUseResultDto {
    return this.rolesService.useDrug(user.id, id, dto);
  }

  @Post(":id/money-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.moneyUse",
    summary: "使用货币道具（入账与扣减都在服务端）",
    description:
      "货币道具（绑定元宝，各档面值）使用后直接给角色账本入账：金额与币种读服务端 `money_items` 表，" +
      "**客户端报「用哪一格」，不报金额**。\n" +
      "使用后扣减背包格子数量（减到 0 清格），revision 原子 +1。\n\n" +
      "不结算血蓝、不判「已满」、无冷却（与药品是两条链路）。\n\n" +
      "失败路径：20023 格子为空 / 不是货币道具 / 该行没有配置入账金额；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(MoneyUseResultDto, { description: "使用后的角色（含本次入账金额与余额）" })
  moneyUse(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: MoneyUseDto): MoneyUseResultDto {
    return this.rolesService.useMoneyItem(user.id, id, dto);
  }

  @Post(":id/gift-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.giftUse",
    summary: "使用礼包（内容读服务端表，展开后统一发奖）",
    description:
      "礼包使用后按服务端 `gift_packs` 表的内容清单展开入包：可放任意系统物品，" +
      "**客户端报「用哪一格」，礼包内容一律读服务端表** —— 运营改了内容，玩家下次使用就按新清单发。\n" +
      "扣一格礼包 + 展开发奖一次落库，revision 原子 +1；发奖主体与任务 / 成就 / 邮件共用。\n\n" +
      "背包放不下（20012）整单拒绝、不扣格。失败路径：20040 格子不是礼包 / 50178 礼包没配过 / " +
      "20003 内容里有物品不存在；带 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(GiftUseResultDto, { description: "使用后的角色（含本次获得的物品清单）" })
  giftUse(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: GiftUseDto): GiftUseResultDto {
    return this.rolesService.useGift(user.id, id, dto);
  }

  @Post(":id/red-packet-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.redPacketUse",
    summary: "使用红包（额度按比例换算 + 累计充值额度）",
    description:
      "红包使用后两笔账都在服务端：绑定元宝按 **当下的兑换比例**（`1 元 = N 绑定元宝`，单行配置现读）" +
      "换算入账，同时把红包额度（元）累进 `rechargeTotal`（贵族档位按它判定）。" +
      "**客户端报「用哪一格」，额度与比例一律读服务端表**。\n" +
      "使用后扣减背包格子数量（减到 0 清格），revision 原子 +1；资金路径冷却 1 秒。\n\n" +
      "失败路径：20043 格子为空 / 不是红包 / 红包没配额度；20044 兑换比例未配置；20045 冷却中；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RedPacketUseResultDto, { description: "使用后的角色（含本次额度 / 比例 / 到账 / 新累计充值额度）" })
  redPacketUse(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: RedPacketUseDto): RedPacketUseResultDto {
    return this.rolesService.useRedPacket(user.id, id, dto);
  }

  @Post(":id/level-scroll-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.levelScrollUse",
    summary: "使用升级卷轴（硬性 +1 级，带等级区间）",
    description:
      "使用后**等级直接 +1**（不看经验够不够，经验原样保留），并按新等级重算战斗属性、补满血蓝。\n" +
      "区间与等级上限读服务端 `level_scrolls` 表：Lv1 只在 1~999 级可用，用出这段就返回 20025（该换 Lv2 了）。\n" +
      "**客户端报「用哪一格」，不报等级与跳级数** —— 改包也跳不出区间。\n\n" +
      "失败路径：20024 格子为空 / 不是升级卷轴 / 区间配置不合法；20025 等级不在区间内；" +
      "20026 已达等级上限；带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(LevelScrollUseResultDto, { description: "使用后的角色（含使用前后等级与经验）" })
  levelScrollUse(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: LevelScrollUseDto,
  ): LevelScrollUseResultDto {
    return this.rolesService.useLevelScroll(user.id, id, dto);
  }

  @Post(":id/skill-book-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.skillBookUse",
    summary: "使用技能书（学会对应技能，1 级）",
    description:
      "**新角色只有基础攻击**，其他技能要先学会才能升级。技能书教会哪个技能由服务端 `skill_books` 表决定，" +
      "客户端只报「用哪一格」；改包也改不了学到的技能。\n\n" +
      "已经学会 / 格子不是技能书 / 书指向不存在的技能 → 拒且**不扣书**（20038 / 20037）。" +
      "成功后 `data.skills[skillId] = 1`、扣一格、revision 原子 +1。学会之后才允许走 `skill-upgrade`。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(SkillBookUseResultDto, { description: "使用后的角色（含本次学会的技能 id）" })
  skillBookUse(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: SkillBookUseDto,
  ): SkillBookUseResultDto {
    return this.rolesService.useSkillBook(user.id, id, dto);
  }

  @Post(":id/return-stone-use")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.returnStoneUse",
    summary: "使用回城石（回到目标安全地图的复活点）",
    description:
      "背包里的一颗回城石换一次回城：目标图是石头上配的**安全地图**（`return_stones.target_map_id`），" +
      "落点是该图的**复活点**。\n" +
      "使用成功后服务端把 `mapAt` 写成目标图并扣 1 个 —— 客户端拿回执里的 `mapId / landingX / landingY` " +
      "调既有的切图流程（`mapEnter` → `worldJoin`）；因为位置已经是目标图，进图门槛直接放行、" +
      "不收传送费也不吃传送冷却。\n" +
      "**不受「战斗中禁止传送」限制**：回城石是逃命道具。\n" +
      "**不扣数量就拒**的三种情形：目标图不再是安全图、目标图关了「允许被拉人 / 回城」、" +
      "目标图没设复活点；已经站在目标图上同样拒（20033）且不扣。\n\n" +
      "失败路径：20032 格子为空 / 不是回城石；20035 目标图不可用（不存在 / 非安全图 / 禁止回城 / 无复活点）；" +
      "20033 已经在该图；带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(ReturnStoneUseResultDto, { description: "使用后的角色（含目标图与落点）" })
  returnStoneUse(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: ReturnStoneUseDto,
  ): ReturnStoneUseResultDto {
    return this.rolesService.useReturnStone(user.id, id, dto);
  }

  @Post(":id/bag-use-batch")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.bagUseBatch",
    summary: "批量使用背包物品（药品 / 货币道具 / 升级卷轴，一次落库）",
    description:
      "自动使用的热路径：一次请求用掉若干格物品，**规则与 drug-use / money-use / level-scroll-use 完全同一份**" +
      "（服务端把三条单条路径的判定抽成同一批私有助手），区别只在「一次解码、一次落库、revision 只 +1」。\n" +
      "**逐条失败不整单回滚**：用不动的那一格记 `{ ok:false, code, message }` 继续下一条（自动使用" +
      "「能用的都用了」的语义）；但**一条都没成功时**按第一条的码抛错（20013 / 20014 / 20030 / 20023 / " +
      "20031 / 20024~20026），单条接口的错误语义不变。\n" +
      "`count` 是「这一格最多用几件」：叠放的一堆可以一次用完，逐次扣减，用不动就停在那一格；" +
      "一次请求最多真正用掉 64 件（再多交给下一轮）。\n" +
      "客户端只报「用哪几格、每格几件」：回血量 / 入账金额 / 等级区间 / 冷却一律读库现算。\n\n" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(BagUseBatchResultDto, { description: "使用后的角色（含逐条结果与回血 / 入账 / 升级合计）" })
  bagUseBatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: BagUseBatchDto,
  ): BagUseBatchResultDto {
    return this.rolesService.useBagBatch(user.id, id, dto);
  }

  @Post(":id/skill-upgrade")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.skillUpgrade",
    summary: "技能升级（技能点与技能等级都在服务端结算）",
    description:
      "把**一个**技能从当前等级升到下一级：花费 `当前等级` 技能点（1→2 花 1 点、2→3 花 2 点），等级 +1，" +
      "伤害倍率随之取 `damageCoefficients` 的下一档。**客户端报「升哪个技能」，不报等级与花费** —— " +
      "改包也跳不了级、定不了价。\n" +
      "技能点来源：建号 1 点，之后每升 1 级角色 +1 点（含升级卷轴）。\n" +
      "上限 = 该技能的伤害系数档数（11 档 = 11 级），到顶后要运营加档才抬得动。\n\n" +
      "失败路径：20034 目标不合法（技能 id 认不出 / 系数为空没有可升的档 / 还没学会）；" +
      "20035 技能点不足（`details` 带 need / owned）；20036 该技能已到顶；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(SkillUpgradeResultDto, { description: "升级后的角色（含本次花费、剩余点数与下一级价格）" })
  skillUpgrade(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: SkillUpgradeDto,
  ): SkillUpgradeResultDto {
    return this.rolesService.upgradeSkill(user.id, id, dto);
  }

  @Post(":id/rebirth")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.rebirth",
    summary: "转生（累计等级换属性）",
    description:
      "第 N 转要求**累计等级** `>=` 该转门槛（管理端「转生」页配，严格递增；第 N 转 = 60 × N），" +
      "转完**当前等级回到 1 级**、`经验清零`、次数 +1，累计等级基准记成本转门槛。\n" +
      "属性按**累计等级**取等级曲线（1 转 1 级 = 61 级属性），没有单独的转生倍率；" +
      "四维点数不回收（总点数口径 = 累计等级）。\n" +
      "转生后「累计等级」只涨不跌（= 当前等级 + 最后一转门槛），进图 / 穿戴 / 商城 / 经验等级差都按它判，" +
      "所以掉级只是面板数字变小，原有资格不丢。\n" +
      "写完当场重算面板并按升级惯例补满血蓝，下一次 `roleUpdate` 帧带回。\n\n" +
      "失败路径：50156 没有下一转（没配 / 已到最后一转）；50157 等级不够（`details` 带 need / level / times）；" +
      "20006 修订号对不上；20007 角色被踢下线。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RebirthResultDto, { description: "转生后的角色（含转生次数、累计等级、倍率与下一转）" })
  rebirth(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: RebirthRequestDto,
  ): RebirthResultDto {
    return this.rolesService.rebirth(user.id, id, dto);
  }

  @Post(":id/revive")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.revive",
    summary: "复活：血蓝补到上限（满血由服务端落账）",
    description:
      "死亡状态（hp ≤ 0）时把血蓝补到服务端重算的上限、清零自然回复累加器；未死亡时拒收（20015）。\n\n" +
      "客户端死亡弹窗的两个选项（原地 / 回城复活）都调它，差别只在**复活位置**（纯演出），\n" +
      "满血这件事只在服务端发生 —— 改包上报满血存档是无效的（血蓝在 save 时被服务端结算值覆盖）。\n\n" +
      "revision 不推进（与受击同一纪律：血量型写入走实时帧），返回值带上限供客户端照搬。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(ReviveResultDto, { description: "复活后的血蓝与上限" })
  revive(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): ReviveResultDto {
    return this.rolesService.revive(user.id, id);
  }

  @Post(":id/fashion-buy")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.fashionBuy",
    summary: "购买时装（扣费与拥有清单都在服务端）",
    description:
      "渠道 = `fashions.acquire_channel === \"upgrade\"` 且 `sell_price > 0` 才可买（与称号渠道同语义）；\n" +
      "价格只认 fashions 表（管理端改价即时生效），扣绑定元宝后写入拥有清单 `fashionsOwned`。\n\n" +
      "拥有清单是**独占字段**：客户端存档上报无效，只能由购买与管理端发放书写 ——\n" +
      "改包把清单填满不会让任何一件时装变成「已拥有」。\n\n" +
      "失败路径：20016 渠道未开放 / 售价为 0 / 已拥有；20011 绑定元宝不足；乐观锁与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(FashionBuyResultDto, { description: "购买结果（余额 + 完整拥有清单）" })
  fashionBuy(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: FashionBuyDto): FashionBuyResultDto {
    return this.rolesService.fashionBuy(user.id, id, dto);
  }

  @Post(":id/fashion-wear")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.fashionWear",
    summary: "穿 / 脱时装（「拥有才给穿」在服务端校验）",
    description:
      "改的是存档 `fashionCloth`；不在拥有清单（20017）或时装表里没有这个 id 都拒收。\n" +
      "穿时装不改任何数值（时装只换外观），revision +1。\n\n" +
      "`fashionId` 传 null = 脱下当前时装（幂等：没穿时也返回成功）。\n\n" +
      "老档迁移：`fashionsOwned` 上线前的存档没有清单，首次穿 / 脱时把当前穿着认领进去。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(FashionWearResultDto, { description: "穿着态与拥有清单" })
  fashionWear(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: FashionWearDto): FashionWearResultDto {
    return this.rolesService.fashionWear(user.id, id, dto);
  }

  @Post(":id/bag-op")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.bagOp",
    summary: "背包操作：穿戴 / 卸下 / 丢弃 / 整理 / 搬运（#556）",
    description:
      "五个动作共用一条写路径，`action` 区分，字段组合在服务端逐条校验。\n\n" +
      "**穿 / 脱 / 丢由服务端自己算**：`equip` 先证明这件东西真在那一格、确实是该部位的装备、等级够，" +
      "再把旧装备放回刚腾出的格子；`unequip` 由服务端找第一个空格；`discard` 只认格子坐标。" +
      "**整理 / 搬运只验守恒**：`move` / `tidy` 传操作后的完整内容（稀疏格子），" +
      "服务端只校验「网格形状不变 + 同 id 总件数不变」—— 多一件少一件都会被拒。\n\n" +
      "穿戴 / 卸下会重算战斗属性并把血蓝夹回上限（`combat` / `maxHp` 等字段随响应一起回来）。\n\n" +
      "失败路径：20020 目标不合法（空格子 / 空槽位）/ 20021 穿不上（不是装备 / 认不出 / 等级不够）" +
      "/ 20022 排布与库里对不上 / 20012 背包满（卸下时没有空格）；" +
      "带上 revision 时乐观锁语义与 role.save 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(BagOpResultDto, { description: "操作后的角色（含背包 / 装备槽位 / 重算后的战斗属性）" })
  bagOp(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: BagOpDto): BagOpResultDto {
    return this.rolesService.bagOp(user.id, id, dto);
  }

  @Post(":id/warehouse-op")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.warehouseOp",
    summary: "仓库操作：存入 / 取出 / 整理（#1410）",
    description:
      "三个动作共用一条写路径，`action` 区分，字段组合在服务端逐条校验。\n\n" +
      "**存入 / 取出由服务端找落点**：`deposit` 把背包某一格放进仓库第一个空格（仓库满 20040）；" +
      "`withdraw` 把仓库某一格放进背包第一个空格（背包满 20012）。绑定与掉落溯源跟着格子走。\n\n" +
      "**整理只验守恒**：`tidy` 传操作后的完整仓库内容（稀疏格子），服务端只校验" +
      "「网格形状不变 + 同 id 总件数不变 + 单格不超过 maxStack」—— 多一件少一件都会被拒。" +
      "存取不动装备槽位（穿戴只能从背包走），因此不重算战斗属性。\n\n" +
      "失败路径：20040 仓库满 / 20041 目标格为空或整理排布与库里对不上 / 20012 背包满（取出时）；" +
      "乐观锁语义与 bag-op 相同（20006 / 20007）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(WarehouseOpResultDto, { description: "操作后的角色（含背包 / 仓库 / 修订号）" })
  warehouseOp(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: WarehouseOpDto): WarehouseOpResultDto {
    return this.rolesService.warehouseOp(user.id, id, dto);
  }

  @Post(":id/shortcut-key")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "role.setShortcutKey",
    summary: "设置快捷键（#2019：服务端权威写入）",
    description:
      "整份对齐后的快捷键槽位数组由服务端读改写存档、revision+1 立即落库；客户端不再本地预写 + " +
      "防抖推送，从根上消除「设键未落库就被切图/重连的基线帧覆盖」的竞态。\n\n" +
      "客户端提交**整份**槽位数组（位置与绑定由客户端配置决定，服务端只验结构不认技能 id）——" +
      "与 bag-op 的 move/tidy 同一取向。成功后应答带回最新 `data.shortcutKeys` 与 `revision`，" +
      "客户端据此回填本地镜像；下一次 `roleUpdate` 帧也带同一份值，切图 / 重进不再冲掉。\n\n" +
      "失败路径：20006 修订号冲突（需先拉最新存档再设）/ 20007 被踢下线 / 40000 结构不合法（DTO 层）。",
  })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiDataResponse(RoleDto, { description: "设置后的角色（含最新 shortcutKeys 与 revision）" })
  setShortcutKey(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string, @Body() dto: SetShortcutKeyDto): RoleDto {
    return this.rolesService.setShortcutKey(user.id, id, dto);
  }

  @Delete(":id")
  @ApiPlayerDoc({ operationId: "role.remove", summary: "删除角色", description: "不可恢复；删的正好是在线角色时同时清掉在线标记。" })
  @ApiParam({ name: "id", description: "角色 id" })
  @ApiVoidResponse("删除成功（data 为 null）")
  remove(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string): null {
    return this.rolesService.remove(user.id, id);
  }
}
