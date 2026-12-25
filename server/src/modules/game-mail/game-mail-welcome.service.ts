import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { GameEventsService, RoleCreatedEvent } from "../../common/events/game-events.service";
import { itemExists } from "../../common/runtime-config-cache";
import { parseRewardItems } from "../../common/utils/reward-items.util";
import { RoleCreateMailRepository } from "../../database/repositories/role-create-mail.repository";
import { RoleCreateMailRow } from "../../database/rows";
import { GameMailService } from "./game-mail.service";
import { RoleCreateMailDto, SaveRoleCreateMailDto } from "./dto/role-create-mail.dto";

/** 建号欢迎邮件的来源标签（比 channel 更细，只用于日志与排查） */
export const ROLE_CREATE_MAIL_KIND = "create_gift";

/**
 * 建号欢迎邮件（单行配置 + `role:created` 订阅）
 *
 * 为什么走事件总线而不是在 `RolesService.create` 里直接调 `GameMailService`：
 * `GameMailModule` 依赖 `RolesModule`（领奖要走角色存档），反过来直接注入就是循环依赖。
 * 建号只 emit 一次，欢迎邮件订阅它 —— 与 BOSS 战报同一个投递口 `GameMailService.send`，
 * 落库形状、领取幂等、保质期、未领不能删全部复用，没有第二套发信逻辑。
 *
 * 三条口径：
 * - **默认关闭**：没配 / `enabled = 0` 时一个字都不发，空库不会平白给每个新号塞信；
 * - **附件是预告**：`bindGold` / `exp` / `items` 在玩家点「领取」时才入包，
 *   `items` 里可以放 `gift_packs` 的礼包道具 id（玩家领到后再背包里点「使用」展开）；
 * - **失败不影响建号**：订阅方异常由事件总线隔离并 warn，角色已经落库成功。
 */
@Injectable()
export class GameMailWelcomeService implements OnModuleInit {
  private readonly logger = new Logger(GameMailWelcomeService.name);

  constructor(
    private readonly events: GameEventsService,
    private readonly mails: GameMailService,
    private readonly configs: RoleCreateMailRepository,
  ) {}

  onModuleInit(): void {
    this.events.on("role:created", (event) => this.onRoleCreated(event));
    this.logger.log(`建号欢迎邮件已订阅 role:created（当前订阅方 ${this.events.listenerCount("role:created")} 个）`);
  }

  /** 管理端读取当前配置（未配置过时返回一份默认关闭的空白配置，不造库行） */
  getConfig(): RoleCreateMailDto {
    return RoleCreateMailDto.of(this.configs.findOne());
  }

  /** 管理端整份保存（校验放在这里，DTO 只管字段形状） */
  saveConfig(dto: SaveRoleCreateMailDto): RoleCreateMailDto {
    const title = (dto.title ?? "").trim();
    const body = dto.body ?? "";
    const items = (dto.items ?? []).map((item) => ({ goodId: item.goodId.trim(), count: item.count }));
    const ttlDays = dto.ttlDays ?? 30;

    if (dto.enabled && !title) {
      throw new BizException(BizCode.PARAM_INVALID, "启用建号邮件时必须填标题");
    }
    for (const item of items) {
      if (!itemExists(item.goodId)) {
        throw new BizException(BizCode.PARAM_INVALID, `附件物品不存在：${item.goodId}`);
      }
    }

    const row: RoleCreateMailRow = {
      id: 1,
      enabled: dto.enabled ? 1 : 0,
      title,
      body,
      bind_gold: Math.max(0, Math.floor(dto.bindGold ?? 0)),
      exp: Math.max(0, Math.floor(dto.exp ?? 0)),
      items: JSON.stringify(items),
      ttl_days: ttlDays,
      updated_at: Date.now(),
    };
    this.configs.upsert(row);
    return RoleCreateMailDto.of(row);
  }

  private onRoleCreated(event: RoleCreatedEvent): void {
    const row = this.configs.findOne();
    if (!row || row.enabled !== 1) return;
    const items = parseRewardItems(row.items);
    const sent = this.mails.send(event.roleId, {
      channel: "reward",
      kind: ROLE_CREATE_MAIL_KIND,
      title: row.title,
      body: row.body,
      bindGold: row.bind_gold,
      exp: row.exp,
      items,
      // 0 = 永久；> 0 = 指定天数（与系统默认 30 天同口径）
      ttlMs: row.ttl_days > 0 ? row.ttl_days * 24 * 3600_000 : 0,
    });
    this.logger.log(`建号欢迎邮件：${event.roleName}(${event.roleId}) ← ${sent.id}`);
  }
}
