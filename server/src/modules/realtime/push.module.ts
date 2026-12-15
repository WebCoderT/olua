import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import configuration from "../../config/configuration";
import { PushTransportService } from "./push-transport.service";
import { PushGatewayService } from "./push-gateway.service";

/**
 * 无状态推送进程专用模块（阶段二B）
 *
 * 只装 transport + gateway，不装载任何游戏 service（world/combat/presence/drop…）——
 * 这正是它能水平扩容、崩溃不影响游戏状态的原因。
 *
 * 它是独立 Nest 应用（main.push.ts 直接 create），不经过 AppModule，所以要自己
 * forRoot 注册 ConfigModule，否则 PushTransportService/PushGatewayService 注入不到 ConfigService。
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [configuration], envFilePath: [".env"] })],
  providers: [PushTransportService, PushGatewayService],
})
export class PushModule {}
