import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";

/**
 * 计算核心 ↔ 推送进程 的 Redis Streams 通道（阶段二B，2026-12-16）
 *
 * 拆分模式下：计算核心把**成品帧**发布到 `push:<channel>:<instanceId>`，推送进程用消费者组
 * 订阅自己那条流、发给本地 socket；上行命令走 `cmd:core`。账号→实例映射存 `acct:instance`。
 *
 * `REALTIME_SPLIT=false`（默认）时本服务**完全休眠**：不连 Redis、不发帧，行为与现状一致，
 * 保证架构迁移期间可秒回退。
 *
 * 之所以用 Streams 而不是 Pub/Sub：消费者组保证多实例不重复消费、断线重连不丢帧
 * （pending + ack），这对实时推送的可靠性是硬要求。
 */

/** 下行帧消息（核心 → 推送进程） */
export interface PushFrameMessage {
  /** 目标账号列表（同一条帧可能发给多个账号，AOI 分组后内容相同） */
  accountIds: string[];
  /** 已经序列化好的完整 WS 帧（推送进程不再改内容，只按账号投递） */
  json: string;
  /** 序号（诊断用：同一实例内单调） */
  seq: number;
}

/** 下行控制消息（核心 → 推送进程）：踢号等需要真正断开 socket 的指令 */
export interface PushControlMessage {
  op: "kick";
  accountId: string;
  code: number;
  reason: string;
}

/** 上行命令消息（推送进程 → 核心） */
export interface CoreCommandMessage {
  op: "join" | "leave" | "message" | "pong";
  instanceId: string;
  accountId: string;
  channel: "self" | "map" | "combat";
  /** join 时带区 id */
  zoneId?: number;
  /** message 时的原始上行帧文本 */
  raw?: string;
}

const GROUP_CORE = "core";
const GROUP_PUSH = "push";

@Injectable()
export class PushTransportService implements OnModuleDestroy {
  private readonly logger = new Logger(PushTransportService.name);
  readonly enabled: boolean;
  private redis: Redis | null = null;
  private seq = 0;
  /** 停止消费循环（优雅关闭 / 测试收尾） */
  private stopped = false;

  constructor(private readonly config: ConfigService) {
    this.enabled = config.get<boolean>("realtimeSplit") === true;
  }

  /** 惰性连 Redis（只有 enabled 且第一次用到时才连） */
  private client(): Redis {
    if (!this.enabled) throw new Error("PushTransportService 在未启用拆分模式时不可用");
    if (!this.redis) {
      // url 留空 = ioredis 无参默认（本机 6379）；不在代码里写主机字面量，地址只来自 .env
      const url = this.config.get<string>("redisUrl");
      // 分窗口启动时 push/core 可能比 Redis 先起：无限重连 + 请求无限等待，
      // 让进程自动等到 Redis 就绪，而不是重试几次就崩（maxRetriesPerRequest 默认 20 会抛未捕获错误）。
      const options = {
        lazyConnect: false,
        maxRetriesPerRequest: null as number | null,
        enableOfflineQueue: true,
        retryStrategy: (times: number) => Math.min(times * 500, 2000), // 退避到 2 秒封顶，永不放弃
      };
      this.redis = url ? new Redis(url, options) : new Redis(options);
      this.redis.on("error", (error) => this.logger.warn(`Redis 连接错误（会自动重连）：${error.message}`));
      this.redis.on("connect", () => this.logger.log("Redis 已连接"));
    }
    return this.redis;
  }

  /** 确保 stream + 消费者组存在（NOCREATE 前幂等建组） */
  private async ensureGroup(key: string, group: string): Promise<void> {
    try {
      await this.client().xgroup("CREATE", key, group, "0", "MKSTREAM");
    } catch (error) {
      // BUSYGROUP = 组已存在，正常
      if (!(error instanceof Error) || !/BUSYGROUP/.test(error.message)) throw error;
    }
  }

  // ---- 核心侧：发布下行帧 ----

  /** 查账号当前在哪个推送实例（拆分模式下所有账号都该有映射；没有 = 连接已断/尚未注册） */
  async instanceOf(accountId: string): Promise<string | null> {
    return await this.client().hget("acct:instance", accountId);
  }

  /** 发布一条帧给指定实例的推送进程 */
  async publishFrame(channel: string, instanceId: string, accountIds: string[], json: string): Promise<void> {
    if (accountIds.length === 0) return;
    const key = `push:${channel}:${instanceId}`;
    await this.ensureGroup(key, GROUP_PUSH);
    this.seq += 1;
    await this.client().xadd(key, "*", "msg", JSON.stringify({ accountIds, json, seq: this.seq } satisfies PushFrameMessage));
  }

  /** 核心消费上行命令（消费者组，从 pending 续读） */
  async consumeCommands(handler: (cmd: CoreCommandMessage) => Promise<void> | void): Promise<void> {
    const key = "cmd:core";
    await this.ensureGroup(key, GROUP_CORE);
    const stream = this.client();
    const loop = async (): Promise<void> => {
      if (!this.enabled || this.stopped) return;
      try {
        const replies = await stream.xreadgroup("GROUP", GROUP_CORE, `core-${process.pid}`, "COUNT", 100, "STREAMS", key, ">");
        for (const [, entries] of replies ?? []) {
          for (const [id, fields] of entries) {
            if (!fields) continue;
            try {
              const raw = String(fields[fields.indexOf("msg") + 1] ?? "");
              const cmd = JSON.parse(raw) as CoreCommandMessage;
              if (cmd.op === "join") await stream.hset("acct:instance", cmd.accountId, cmd.instanceId);
              if (cmd.op === "leave") await stream.hdel("acct:instance", cmd.accountId);
              await handler(cmd);
            } catch (error) {
              this.logger.warn(`上行命令处理失败（id=${id}）：${error instanceof Error ? error.message : String(error)}`);
            } finally {
              await stream.xack(key, GROUP_CORE, id);
            }
          }
        }
      } catch (error) {
        this.logger.warn(`读上行命令流失败：${error instanceof Error ? error.message : String(error)}`);
      }
      setImmediate(() => void loop());
    };
    void loop();
  }

  // ---- 推送进程侧：订阅下行帧、发上行命令 ----

  /** 推送进程订阅自己那条下行流，逐帧回调（帧里带 accountIds，进程自己筛本地 socket） */
  async consumeFrames(channel: string, instanceId: string, handler: (msg: PushFrameMessage) => void): Promise<void> {
    const key = `push:${channel}:${instanceId}`;
    await this.ensureGroup(key, GROUP_PUSH);
    const groupConsumer = `${GROUP_PUSH}-${instanceId}`;
    const stream = this.client();
    const loop = async (): Promise<void> => {
      if (!this.enabled || this.stopped) return;
      try {
        const replies = await stream.xreadgroup("GROUP", GROUP_PUSH, groupConsumer, "COUNT", 100, "STREAMS", key, ">");
        for (const [, entries] of replies ?? []) {
          for (const [id, fields] of entries) {
            if (!fields) continue;
            try {
              const raw = String(fields[fields.indexOf("msg") + 1] ?? "");
              handler(JSON.parse(raw) as PushFrameMessage);
            } finally {
              await stream.xack(key, GROUP_PUSH, id);
            }
          }
        }
      } catch (error) {
        this.logger.warn(`读下行帧流失败：${error instanceof Error ? error.message : String(error)}`);
      }
      setImmediate(() => void loop());
    };
    void loop();
  }

  // ---- 核心侧：下发控制指令（踢号等） ----

  /** 下发一条控制指令到指定推送实例（踢号：让进程真正关闭账号 socket） */
  async publishControl(channel: string, instanceId: string, ctrl: PushControlMessage): Promise<void> {
    const key = `ctrl:${channel}:${instanceId}`;
    await this.ensureGroup(key, GROUP_PUSH);
    await this.client().xadd(key, "*", "msg", JSON.stringify(ctrl));
  }

  /** 推送进程订阅自己那条控制流 */
  async consumeControls(channel: string, instanceId: string, handler: (ctrl: PushControlMessage) => void): Promise<void> {
    const key = `ctrl:${channel}:${instanceId}`;
    await this.ensureGroup(key, GROUP_PUSH);
    const groupConsumer = `ctrl-${instanceId}`;
    const stream = this.client();
    const loop = async (): Promise<void> => {
      if (!this.enabled || this.stopped) return;
      try {
        const replies = await stream.xreadgroup("GROUP", GROUP_PUSH, groupConsumer, "COUNT", 100, "STREAMS", key, ">");
        for (const [, entries] of replies ?? []) {
          for (const [id, fields] of entries) {
            if (!fields) continue;
            try {
              const raw = String(fields[fields.indexOf("msg") + 1] ?? "");
              handler(JSON.parse(raw) as PushControlMessage);
            } finally {
              await stream.xack(key, GROUP_PUSH, id);
            }
          }
        }
      } catch (error) {
        this.logger.warn(`读控制流失败：${error instanceof Error ? error.message : String(error)}`);
      }
      setImmediate(() => void loop());
    };
    void loop();
  }

  /** 推送进程发一条上行命令 */
  async publishCommand(cmd: CoreCommandMessage): Promise<void> {
    const key = "cmd:core";
    await this.ensureGroup(key, GROUP_CORE);
    await this.client().xadd(key, "*", "msg", JSON.stringify(cmd));
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
      this.redis = null;
    }
  }
}
