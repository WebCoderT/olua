import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { PushModule } from "./modules/realtime/push.module";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter";
import { TransformInterceptor } from "./common/interceptors/transform.interceptor";
import { httpValidationPipe } from "./common/validation/validation-pipe.factory";
import { ModularLogger } from "./common/logger/modular-logger";
import { lanIPv4Addresses } from "./common/utils/net-address.util";

/**
 * 无状态推送进程入口（阶段二B，2026-12-16）
 *
 * 与 `main.realtime.ts`（计算核心）共用镜像、不同入口：
 * 本进程**不装载任何游戏 service**，只持客户端 WS + Redis Streams 转发。
 * 一个进程服务「一个区 × 一个频道」，靠环境变量区分：
 *   PUSH_ZONE_ID=<区>  PUSH_CHANNEL=self|map|combat  PUSH_INSTANCE_ID=<唯一id>
 * 多区多频道 = 多组进程；日志上下文与 stream key 都带区/频道，分开看互不干扰。
 *
 * 部署：nginx 把 `/api/realtime[/s<k>]`、`/api/realtime/map[/s<k>]`、`/api/realtime/combat[/s<k>]`
 * 反代到对应进程（区由票决定、进程验票校验区）。
 */
async function bootstrap() {
  const modularLogger = new ModularLogger();
  const app = await NestFactory.create<NestExpressApplication>(PushModule, { logger: modularLogger, bufferLogs: true });
  const config = app.get(ConfigService);
  modularLogger.setLogDirectory(config.get<string>("logDir") ?? "logs");

  const prefix = config.get<string>("apiPrefix") ?? "api";
  const port = config.get<number>("realtimePort") ?? 3101;
  const host = config.get<string>("host") ?? "";
  const corsOrigins = config.get<string[]>("corsOrigins") ?? ["*"];
  const zoneId = config.get<number>("pushZoneId") ?? 0;
  const channel = config.get<string>("pushChannel") ?? "self";

  app.setGlobalPrefix(prefix);
  app.enableShutdownHooks();
  app.set("trust proxy", config.get<boolean>("trustProxy") ?? false);
  app.enableCors({ origin: corsOrigins.includes("*") ? true : corsOrigins });
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());

  if (host) await app.listen(port, host);
  else await app.listen(port);

  const logger = new Logger("Bootstrap");
  logger.log(`推送进程已启动：区 ${zoneId > 0 ? zoneId : "任意"} / 频道 ${channel} / ws://localhost:${port}/${prefix}/realtime（拆分模式 ${config.get<boolean>("realtimeSplit") ? "开" : "关"}）`);
  for (const address of lanIPv4Addresses()) {
    logger.log(`局域网可访问：ws://${address}:${port}/${prefix}/realtime`);
  }
}

void bootstrap();
