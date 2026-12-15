import { Controller, Post, UseGuards } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiHeader } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc, ApiPlayerDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { ZoneContext } from "../../common/decorators/zone-context.decorator";
import { Permission } from "../../common/constants/permission";
import { RequirePermissions } from "../../common/decorators/permission.decorator";
import { ZoneContextGuard } from "../../common/guards/zone-context.guard";
import { shardCountOf, shardOf } from "../../common/utils/shard.util";
import type { AuthenticatedUser } from "../../common/interfaces/api-envelope.interface";
import { RealtimeTicketDto } from "./dto/realtime.dto";
import { sealObserverTicket } from "./realtime-ticket.util";
import { REALTIME_PATH } from "./realtime.protocol";
import { RealtimeService } from "./realtime.service";

/**
 * 实时通道（HTTP 这一半）
 *
 * 通道本身是 WebSocket，但**建连前的鉴权走普通 HTTP** —— 这样令牌校验与其余接口
 * 是同一段代码（全局 AuthGuard），实时通道不需要另写一套「怎么认人」。
 */
@Controller(REALTIME_PATH)
export class RealtimeController {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
  ) {}

  @Post("ticket")
  @ApiPlayerDoc({
    operationId: "realtime.ticket",
    summary: "取实时连接票据",
    description:
      "取一张**一次性**票据，用它去 `ws://<host>/<API_PREFIX>/realtime?ticket=<票据>` 建立实时连接。\n\n" +
      "票据默认 **30 秒**过期、**用过即焚**、与账号绑定；重新连接要重新取票。\n\n" +
      "之所以不直接用访问令牌建连：WS 握手没有 `Authorization` 头的便利，而访问令牌能用 7 天，" +
      "放进 URL query 会被代理日志 / 浏览器历史留痕。票据是随机字节、状态只在服务端内存里，" +
      "泄漏一张已期票据拿不到任何东西。\n\n" +
      "同一个账号只保留**一条**连接：新连接会把旧连接关掉（关闭码 `4000`）。",
  })
  @ApiDataResponse(RealtimeTicketDto, { description: "一次性连接票据与它的有效期" })
  ticket(@CurrentUser() user: AuthenticatedUser): RealtimeTicketDto {
    return this.realtime.issueTicket(user);
  }

  /**
   * 管理端实时监控的观察者票据（2026-12-16）
   *
   * 与玩家票据同一套无状态加密票，只是带 `r=observer`：连上后只收 adminSnapshot，
   * 不建玩家身份。区取 `X-Zone-Id`（ZoneContextGuard 校验），连对应分片看该区全部在线角色。
   * 票据在**实时进程**这边封（本 controller 挂在 /api/realtime 下，nginx 路由到实时进程），
   * 用共享的 jwtSecret 派生密钥，与玩家票同一把。
   */
  @Post("admin-ticket")
  @ApiAudience("admin")
  @UseGuards(ZoneContextGuard)
  @RequirePermissions(Permission.ROLE_READ)
  @ApiAdminDoc({
    operationId: "realtime.adminTicket",
    summary: "取管理端实时监控 observers 票据",
    description:
      "管理端用管理员令牌 + `X-Zone-Id` 取一张观察者票据，用它连 " +
      "`ws://<host>/<API_PREFIX>/realtime[ /s<shard> ]?ticket=<票据>`，只收 `adminSnapshot` 帧" +
      "（该区所有在线角色的实时数据 + 技能状态到期时间）。需要 `role:read` 权限。",
    permissions: [Permission.ROLE_READ],
  })
  @ApiHeader({ name: "X-Zone-Id", required: true, description: "当前作业区服（未合并的区 id）" })
  @ApiDataResponse(RealtimeTicketDto, { description: "观察者票据与它该连的分片" })
  adminTicket(
    @CurrentUser() user: AuthenticatedUser,
    @ZoneContext() zoneId: number,
  ): RealtimeTicketDto {
    const secret = this.config.get<string>("jwtSecret") ?? "";
    const ttl = this.config.get<number>("realtimeTicketTtlMs") ?? 30_000;
    const shardCount = shardCountOf(this.config.get<number>("realtimeShardCount") ?? 1);
    const sealed = sealObserverTicket(user.id, user.username, zoneId, secret, ttl, shardOf(zoneId, shardCount));
    return RealtimeTicketDto.of(sealed.ticket, sealed.expiresIn, sealed.shard);
  }
}
