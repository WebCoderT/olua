import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { STATUS_CODES, type IncomingMessage, type Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { shardOf, shardCountOf } from "../../common/utils/shard.util";
import { REALTIME_CLOSE, type RealtimeChannel } from "./realtime.protocol";
import { openTicket } from "./realtime-ticket.util";
import { PushTransportService, type PushFrameMessage, type PushControlMessage } from "./push-transport.service";

/**
 * 无状态推送进程（阶段二B，2026-12-16）
 *
 * 只做三件事：持有客户端 WS、把上行帧写命令流给计算核心、订阅下行流按 accountId 发给本地 socket。
 * **不装载任何游戏 service**（无 world/combat/presence），所以可以水平扩容、崩溃不影响状态。
 *
 * 一个进程服务「一个区 × 一个频道」（PUSH_ZONE_ID × PUSH_CHANNEL）：
 * - 不同区各有自己独立的一组三条 WS 进程，日志上下文带 `z<区>/<频道>`，分开看互不干扰；
 * - 验票校验票里的 zone == 本进程区（PUSH_ZONE_ID<=0 时不校验，兼容单区部署）；
 * - 实例 id 默认 `z<区>-<频道>-<pid>`，保证下行 stream key 全局唯一。
 */
@Injectable()
export class PushGatewayService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly channel: RealtimeChannel;
  private readonly zoneId: number;
  private readonly instanceId: string;
  private readonly logger: Logger;
  private server: WebSocketServer | null = null;
  private httpServer: HttpServer | null = null;
  private readonly sockets = new Map<string, WebSocket>();

  constructor(
    private readonly config: ConfigService,
    private readonly adapterHost: HttpAdapterHost,
    private readonly transport: PushTransportService,
  ) {
    const rawChannel = config.get<string>("pushChannel") ?? "self";
    this.channel = rawChannel === "map" || rawChannel === "combat" ? rawChannel : "self";
    this.zoneId = Number(config.get<number>("pushZoneId") ?? 0) || 0;
    const zoneTag = this.zoneId > 0 ? `z${this.zoneId}` : "zany";
    this.instanceId = config.get<string>("pushInstanceId") || `${zoneTag}-${this.channel}-${process.pid}`;
    // 日志上下文带区与频道：多区多进程时按 context 就能分开看日志
    this.logger = new Logger(`Push:${zoneTag}/${this.channel}`);
  }

  onApplicationBootstrap(): void {
    if (!this.transport.enabled) {
      this.logger.warn("拆分模式未开启（REALTIME_SPLIT!=true），推送进程不工作");
      return;
    }
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as HttpServer | undefined;
    if (!httpServer) {
      this.logger.error("拿不到 HTTP server，推送通道未挂载");
      return;
    }
    this.httpServer = httpServer;
    this.server = new WebSocketServer({ noServer: true });
    httpServer.on("upgrade", this.handleUpgrade);
    void this.transport.consumeFrames(this.channel, this.instanceId, (msg) => this.deliver(msg));
    void this.transport.consumeControls(this.channel, this.instanceId, (ctrl) => this.handleControl(ctrl));
    this.logger.log(`推送进程就绪：区 ${this.zoneId > 0 ? this.zoneId : "任意"} / 频道 ${this.channel} / 实例 ${this.instanceId}`);
  }

  /** 下行帧：只发给本进程持有的账号（其它实例的账号不归我管） */
  private deliver(msg: PushFrameMessage): void {
    for (const accountId of msg.accountIds) {
      const socket = this.sockets.get(accountId);
      if (!socket || socket.readyState !== WebSocket.OPEN) continue;
      socket.send(msg.json);
    }
  }

  /** 核心下发的控制指令：kick = 真正关闭账号的客户端 socket */
  private handleControl(ctrl: PushControlMessage): void {
    if (ctrl.op !== "kick") return;
    const socket = this.sockets.get(ctrl.accountId);
    if (!socket) return;
    this.logger.log(`收到核心 kick：账号 ${ctrl.accountId}（code=${ctrl.code}）${ctrl.reason}`);
    try {
      socket.close(ctrl.code, ctrl.reason);
    } catch {
      socket.terminate();
    }
  }

  /** WS 握手：解票 → 校验区/频道/分片 → 建连 → 注册账号 */
  private readonly handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const target = request.url ?? "/";
    const at = target.indexOf("?");
    const pathname = at === -1 ? target : target.slice(0, at);
    const search = at === -1 ? "" : target.slice(at + 1);
    if (!this.pathMatches(pathname)) {
      socket.destroy();
      return;
    }
    const ticket = new URLSearchParams(search).get("ticket");
    const payload = ticket ? openTicket(ticket, this.config.get<string>("jwtSecret") ?? "") : null;
    if (!payload || payload.e <= Date.now()) {
      this.refuse(socket, 401);
      return;
    }
    // 区隔离：连到 z5 的进程只能拿 z5 的票（PUSH_ZONE_ID<=0 = 不校验，兼容单区）
    if (this.zoneId > 0 && payload.z !== this.zoneId) {
      this.logger.warn(`拒绝跨区连接：票区 ${payload.z} ≠ 本进程区 ${this.zoneId}`);
      this.refuse(socket, 401);
      return;
    }
    const ticketChannel = payload.c ?? "self";
    if (ticketChannel !== this.channel) {
      this.refuse(socket, 401);
      return;
    }
    const shard = shardOf(payload.z, shardCountOf(this.config.get<number>("realtimeShardCount") ?? 1));
    if (shard !== (this.config.get<number>("realtimeShardIndex") ?? 0)) {
      this.refuse(socket, 421);
      return;
    }
    this.server?.handleUpgrade(request, socket, head, (client) => this.adopt(client as WebSocket, payload.a, payload.z));
  };

  /** 路径是否属于本频道（前缀匹配，兼容分片 s<k>） */
  private pathMatches(pathname: string): boolean {
    const prefix = `/${this.config.get<string>("apiPrefix") ?? "api"}/realtime`;
    const rest = pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length + 1) : pathname === prefix ? "" : null;
    if (rest === null) return false;
    if (this.channel === "self") return rest === "" || rest.startsWith("s");
    return rest === this.channel || rest.startsWith(`${this.channel}/`);
  }

  private adopt(socket: WebSocket, accountId: string, zoneId: number): void {
    const previous = this.sockets.get(accountId);
    if (previous) previous.close(REALTIME_CLOSE.REPLACED, "已在别处建立新的连接");
    this.sockets.set(accountId, socket);
    void this.transport.publishCommand({ op: "join", instanceId: this.instanceId, accountId, channel: this.channel, zoneId });
    // welcome 由推送进程直接发（客户端靠它启动心跳、标记 Connected、补发 worldJoin）。
    // 核心进程只负责计算，不参与握手 —— 这是推送层该做的事。
    socket.send(
      JSON.stringify({
        type: "welcome",
        data: { userId: accountId, heartbeatMs: this.config.get<number>("realtimeHeartbeatMs") ?? 30_000, serverTime: Date.now() },
      }),
    );
    this.logger.debug(`账号 ${accountId} 接入（当前 ${this.sockets.size} 条）`);

    socket.on("message", (raw) => {
      const text = String(raw);
      try {
        const parsed = JSON.parse(text) as { type?: string };
        if (parsed?.type === "ping") {
          socket.send(JSON.stringify({ type: "pong", data: { serverTime: Date.now() } }));
          // 客户端走的是 JSON ping（浏览器拿不到协议层 pong 帧），核心 sweep 靠虚拟 socket
          // 的 isAlive 判活、只认命令泵里的 pong 命令。这里必须把 ping 转成 pong 命令上送，
          // 否则核心每两个探测周期就误判心跳超时并 kick（日志里每 60s 一次的「心跳超时」）。
          void this.transport.publishCommand({ op: "pong", instanceId: this.instanceId, accountId, channel: this.channel, zoneId });
          return;
        }
      } catch {
        /* 坏帧也转发给核心判（它会回 error） */
      }
      void this.transport.publishCommand({ op: "message", instanceId: this.instanceId, accountId, channel: this.channel, zoneId, raw: text });
    });
    socket.on("pong", () => {
      void this.transport.publishCommand({ op: "pong", instanceId: this.instanceId, accountId, channel: this.channel, zoneId });
    });
    socket.on("close", () => {
      if (this.sockets.get(accountId) === socket) {
        this.sockets.delete(accountId);
        void this.transport.publishCommand({ op: "leave", instanceId: this.instanceId, accountId, channel: this.channel, zoneId });
        this.logger.debug(`账号 ${accountId} 断开（剩 ${this.sockets.size} 条）`);
      }
    });
    socket.on("error", () => undefined);
  }

  private refuse(socket: Duplex, status: number): void {
    const reason = STATUS_CODES[status] ?? "Unauthorized";
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  onModuleDestroy(): void {
    for (const socket of this.sockets.values()) {
      try {
        socket.close(REALTIME_CLOSE.GOING_AWAY, "服务正在关闭");
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
    if (this.httpServer) this.httpServer.off("upgrade", this.handleUpgrade);
  }
}
