import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import {
  applyDrugOverrides,
  applyEquipmentBases,
  applyEquipmentSlotKeys,
  applyEquipmentVariants,
  applyFashionOverrides,
  applyGiftPackOverrides,
  applyGrowthScalars,
  applyItemOverrides,
  applyLevelScrollOverrides,
  applyMoneyItemOverrides,
  applyNobleOverrides,
  applyRankOverrides,
  applyRedPacketOverrides,
  applyRebirthOverrides,
  applyReturnStoneOverrides,
  applyRoleLevelCurves,
  applySkillBookOverrides,
  applySkillOverrides,
  applySoulOverrides,
  applyStatusOverrides,
  applyTitleOverrides,
} from "../../common/runtime-config-cache";
import { DrugRepository } from "../../database/repositories/drug.repository";
import { EquipmentVariantRepository } from "../../database/repositories/equipment-variant.repository";
import { EquipmentRepository } from "../../database/repositories/equipment.repository";
import { FashionRepository } from "../../database/repositories/fashion.repository";
import { GiftPackRepository } from "../../database/repositories/gift-pack.repository";
import { GrowthRepository } from "../../database/repositories/growth.repository";
import { ItemRepository } from "../../database/repositories/item.repository";
import { ReturnStoneRepository } from "../../database/repositories/return-stone.repository";
import { RedPacketRepository } from "../../database/repositories/red-packet.repository";
import { EffectRepository } from "../../database/repositories/effect.repository";
import { LevelScrollRepository } from "../../database/repositories/level-scroll.repository";
import { SkillBookRepository } from "../../database/repositories/skill-book.repository";
import { NobleRepository } from "../../database/repositories/noble.repository";
import { MoneyItemRepository } from "../../database/repositories/money-item.repository";
import { RankRepository } from "../../database/repositories/rank.repository";
import { RebirthRepository } from "../../database/repositories/rebirth.repository";
import { RoleLevelCurveRepository } from "../../database/repositories/role-level-curve.repository";
import { SkillRepository } from "../../database/repositories/skill.repository";
import { SoulRepository } from "../../database/repositories/soul.repository";
import { StatusRepository } from "../../database/repositories/status.repository";
import { TitleRepository } from "../../database/repositories/title.repository";

/** 全量拉取参数：service 层调用不经过 ValidationPipe，size 不受 HTTP 边界的 100 限制 */
const ALL = { page: 1, size: 1_000_000 };

/**
 * 运营配置的运行时装载（#544 / #655）
 *
 * 把库里的当前值装进 `common/runtime-config-cache`，让**服务端结算**与**客户端看到的配置**
 * （快照下发 + apply-snapshot 覆写）用的是同一份数字。不装这一层时，管理端改的装备 /
 * 称号 / 战魂 / 军衔 / 技能 / 药品只在客户端生效，服务端仍按编译期常量算 ——
 * 面板与伤害分裂，且没有任何报错。
 *
 * ## 什么时候装
 * - **启动后**（`onApplicationBootstrap`）：必须晚于 `DatabaseService` 的 `migrate()`
 *   （构造时就跑完了），否则读到的是空表。
 * - **管理端每次写操作后**：各配置服务的 update / create 末尾调 `refreshAll()`。
 *   数据量小（装备变体万字头 + 等级 60 + 称号 34 + 战魂 37 + 军衔 100 + 技能 15 + 药品 8），
 *   全量重装比逐条增量更好维护，也不会漏（漏一条就是「改了不生效」这种最难查的 bug）。
 *
 * ## 为什么不缓存 / 不懒加载
 * 读取方是纯函数（`role-attributes` / 结算服务），拿不到 Nest 的注入；所以装载时机只能
 * 是「启动 + 写操作之后」这两个明确的点。进程重启后 DB 是持久的，重装即恢复。
 */
@Injectable()
export class RuntimeConfigService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RuntimeConfigService.name);

  constructor(
    private readonly equipments: EquipmentRepository,
    private readonly equipmentVariants: EquipmentVariantRepository,
    private readonly levelCurves: RoleLevelCurveRepository,
    private readonly titles: TitleRepository,
    private readonly souls: SoulRepository,
    private readonly ranks: RankRepository,
    /** 时装（2026-12-04：属性按穿着计入面板 / 战力） */
    private readonly fashions: FashionRepository,
    private readonly skills: SkillRepository,
    private readonly drugs: DrugRepository,
    private readonly items: ItemRepository,
    private readonly moneyItems: MoneyItemRepository,
    private readonly giftPacks: GiftPackRepository,
    private readonly levelScrolls: LevelScrollRepository,
    private readonly skillBooks: SkillBookRepository,
    private readonly returnStones: ReturnStoneRepository,
    private readonly redPackets: RedPacketRepository,
    private readonly growth: GrowthRepository,
    /** 状态定义（#822）：角色侧状态要在结算里生效，与技能同一套「写操作后重装」 */
    private readonly statuses: StatusRepository,
    /** 转生配置（#1781）：门槛 / 倍率，`role-attributes` 要按次数取倍率 */
    private readonly rebirths: RebirthRepository,
    /** 贵族档（#1957）：读边界注入自动获得的称号 / 特效 / 折扣，与结算共用同一份缓存 */
    private readonly nobles: NobleRepository,
    /** 特效库（#1957）：贵族档关联的特效记录展开进缓存 */
    private readonly effects: EffectRepository,
  ) {}

  onApplicationBootstrap(): void {
    this.refreshAll();
  }

  /**
   * 全量重装（启动时一次 + 每次管理端写操作后一次）
   *
   * `silent = true` 给实时进程的**定期重装**用（#732）：每 10 秒一条装载日志只会刷屏，
   * 正常重装没有值得说的内容 —— 出问题（空表 warn）照喊，那是 warn 自己的活
   */
  refreshAll(options?: { silent?: boolean }): void {
    const silent = options?.silent === true;
    const equipments = this.equipments.list({ ...ALL });
    const variants = this.equipmentVariants.listAll();
    const levelCurves = this.levelCurves.listAll();
    const titles = this.titles.list({ ...ALL });
    const souls = this.souls.list({ ...ALL });
    const ranks = this.ranks.list({ ...ALL });
    const fashions = this.fashions.list({ ...ALL });
    const skills = this.skills.listAll();
    const drugs = this.drugs.list({ ...ALL });
    const items = this.items.list({ ...ALL });
    const moneyItems = this.moneyItems.listAll();
    const giftPacks = this.giftPacks.listAll();
    const levelScrolls = this.levelScrolls.listAll();
    const skillBooks = this.skillBooks.listAll();
    const returnStones = this.returnStones.listAll();
    const redPackets = this.redPackets.listAll();
    const scalars = this.growth.listScalars({ ...ALL });
    const statuses = this.statuses.listAll();
    const rebirths = this.rebirths.listAll();
    const nobles = this.nobles.listAll();
    const effects = this.effects.listAll();

    applyEquipmentBases(equipments);
    applyEquipmentSlotKeys(this.equipments.listSlots());
    applyEquipmentVariants(variants);
    applyRoleLevelCurves(levelCurves);
    applyTitleOverrides(titles);
    applySoulOverrides(souls);
    applyRankOverrides(ranks);
    applyFashionOverrides(fashions);
    applySkillOverrides(skills);
    applyDrugOverrides(drugs);
    applyItemOverrides(items);
    applyMoneyItemOverrides(moneyItems);
    applyGiftPackOverrides(giftPacks);
    applyLevelScrollOverrides(levelScrolls);
    applySkillBookOverrides(skillBooks);
    applyReturnStoneOverrides(returnStones);
    applyRedPacketOverrides(redPackets);
    applyGrowthScalars(scalars);
    applyStatusOverrides(statuses);
    applyRebirthOverrides(rebirths);
    // 贵族档（#1957）：读边界按 rechargeTotal 现算「最高档」，展开关联特效记录
    applyNobleOverrides(nobles, new Map(effects.map((row) => [row.id, row])));

    // 只记条数不记值：出问题时第一件事就是确认「结算层里到底装没装上」（定期重装静默跳过）
    if (!silent)
      this.logger.log(
        `运营配置已装载：装备 ${equipments.length} 件 / 变体 ${variants.length} 件 · 等级曲线 ${levelCurves.length} 段 · ` +
          `称号 ${titles.length} 级 · 战魂 ${souls.length} 阶 · 军衔 ${ranks.length} 阶 · 时装 ${fashions.length} 件 · ` +
          `技能 ${skills.length} 个 · 药品 ${drugs.length} 种 · 货币道具 ${moneyItems.length} 种 · 升级卷轴 ${levelScrolls.length} 卷 · ` +
          `回城石 ${returnStones.length} 颗 · 红包 ${redPackets.length} 张 · 材料 ${items.length} 种 · 成长标量 ${scalars.length} 项 · ` +
          `状态 ${statuses.length} 个 · 转生 ${rebirths.length} 转 · 贵族 ${nobles.length} 档 · 特效 ${effects.length} 条`,
      );
    // 空表 = 配置快照还没导入（管理端「系统信息」页）。必须喊出来：
    // #655 之后没有「回落生成物」这回事了，空表就是「没配」，属性会算成 0
    this.warnIfEmpty("equipments", equipments.length);
    this.warnIfEmpty("equipment_variants", variants.length);
    this.warnIfEmpty("role_level_curves", levelCurves.length);
    this.warnIfEmpty("growth_scalars", scalars.length);
    this.warnIfEmpty("statuses", statuses.length);
  }

  private warnIfEmpty(table: string, count: number): void {
    if (count > 0) return;
    this.logger.warn(`${table} 是空表 —— 相关配置按「没配」处理（到管理端导入配置快照）`);
  }
}
