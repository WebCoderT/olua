import { Module } from "@nestjs/common";
import { RolesModule } from "../roles/roles.module";
import { ZoneModule } from "../zone/zone.module";
import { EventLogModule } from "../event-log/event-log.module";
import { AdminGameMailController } from "./admin-game-mail.controller";
import { AdminRoleCreateMailController } from "./admin-role-create-mail.controller";
import { GameMailAutoClaimService } from "./game-mail-auto-claim.service";
import { GameMailBroadcastService } from "./game-mail-broadcast.service";
import { GameMailController } from "./game-mail.controller";
import { GameMailEventsService } from "./game-mail-events.service";
import { GameMailPurgeService } from "./game-mail-purge.service";
import { GameMailService } from "./game-mail.service";
import { GameMailWelcomeService } from "./game-mail-welcome.service";

/**
 * 游戏内邮件 / 消息中心（#429、频道化 #436、群发 #438）
 *
 * exports 是为了让其他模块能把「一条消息」写进玩家的收件箱：
 * - 成就模块：领奖时背包满 → 整份奖励转邮件（`channel: reward`）
 * - 社交模块：好友申请 → 一条社交消息（`channel: social`）
 * - 战斗频道：本模块自己订阅 `monster:killed`（`channel: combat`）
 * - 管理端（#437 / #438）：运营补发与群发，同一个 `send` 落库
 *
 * 别和 `MailModule` 搞混：那个是外发 SMTP 投递队列（发到玩家注册邮箱）。
 */
@Module({
  // 行为流水（#886）：领取邮件要记一条（附件本身由 RolesService 记成 gain）
  // 区（#438）：全服群发要遍历「所有未合并的区」
  imports: [RolesModule, ZoneModule, EventLogModule],
  controllers: [GameMailController, AdminGameMailController, AdminRoleCreateMailController],
  providers: [
    GameMailService,
    GameMailEventsService,
    GameMailWelcomeService,
    GameMailPurgeService,
    GameMailAutoClaimService,
    GameMailBroadcastService,
  ],
  exports: [GameMailService],
})
export class GameMailModule {}
