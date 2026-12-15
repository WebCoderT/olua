import { Module } from "@nestjs/common";
import { PushTransportService } from "./push-transport.service";
import { PushGatewayService } from "./push-gateway.service";

/**
 * 无状态推送进程专用模块（阶段二B）
 *
 * 只装 transport + gateway，不装载任何游戏 service（world/combat/presence/drop…）——
 * 这正是它能水平扩容、崩溃不影响游戏状态的原因。
 */
@Module({
  providers: [PushTransportService, PushGatewayService],
})
export class PushModule {}
