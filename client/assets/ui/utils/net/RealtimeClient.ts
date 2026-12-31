import { native, sys } from "cc";
import { networkConfig } from "../../../configs/network";
import { getText } from "../../../configs/texts";
import { ApiRoutes } from "./ApiRoutes";
import { RealtimeApi } from "./Api";
import ApiError from "./ApiError";
import { REALTIME_CLOSE } from "./ApiCodes";
import CombatChannel from "./CombatChannel";
import NetDiagnostics from "./NetDiagnostics";
import ServerClock from "./ServerClock";
import Session from "./Session";

/**
 * 原生包（Windows 等）的 WebSocket 走 Cocos 的 libwebsockets + OpenSSL 自行校验证书，
 * 不像浏览器那样读系统证书库；不传 CA 就会在建连阶段 certificate verify failed，
 * 表现成「连接出错 / connection error」并无限重连。
 *
 * 引擎 JSB 的 WebSocket 构造函数第三个参数接受一个 CA 文件路径
 * （见 jsb_websocket.cpp：new WebSocket(url, protocols, caFilePath)），web 端会忽略它。
 *
 * 证书文件 native-ca.ts 按约定不入库，所以这里不能静态 import（新克隆会编译失败）。
 * 有证书的机器上，assets 下那个脚本会把 PEM 挂到全局；这里在建连时才读：
 * 有就把 PEM 写到可写目录并把路径交给 WebSocket，没有就只告警、不传第三个参数。
 */
function nativeCaFilePath(): string {
  if (!sys.isNative) return "";
  const pem = (globalThis as { __OLUA_NATIVE_CA_PEM__?: string }).__OLUA_NATIVE_CA_PEM__;
  if (!pem) {
    console.warn("[realtime] 未找到 native-ca 根证书，原生包 wss 校验证书会失败（打包时会再次告警）");
    return "";
  }
  const path = `${native.fileUtils.getWritablePath()}ca-bundle.crt`;
  if (!native.fileUtils.isFileExist(path)) {
    native.fileUtils.writeStringToFile(pem, path);
  }
  return path;
}

/**
 * 实时通道的客户端一半（服务端那一半见 `server/src/modules/realtime`，验收在 #33）
 *
 * 只做「把管子接上并养活着」：取票据 → 建连 → **应用层**心跳 → 指数退避重连。
 * 通道上跑什么业务消息（战斗指令 / 结算结果）是 #34 的事，这里不认识它们的形状。
 *
 * ## 为什么是「先取票据再连」
 * WS 握手没有 `Authorization` 头的便利。把能用 7 天的访问令牌塞进 URL query 是明确的坏做法
 * （代理日志、浏览器历史、Referer 都会留痕），所以服务端在中间放了一张**一次性票据**：
 * 取票走普通的 `POST /realtime/ticket`（令牌由请求层统一注入），票据默认 30 秒过期、用掉即删。
 *
 * ## 两种「连不上」必须分开处理（这是本类的主要逻辑）
 * 1. **令牌失效**（`401` / `40100` 系）—— 请求层已经把人送回登录场景了，重连没有意义：停。
 * 2. **票据过期 / 网络抖动** —— 票据是一次性的、只活几十秒，重连失败大多是因为它过期了；
 *    此时**只需重新取一张票**，绝不能把玩家踢回登录页（他什么都没做错）。
 *
 * ## 被顶掉（close 4000）不抢回来
 * 服务端一个账号只留一条连接（新连接把旧的关掉）。被顶掉的那条**不该立刻重连**，
 * 否则两个客户端会互相踢、来回刷。所以收到 `4000` 就停在这里，等下次进游戏再说。
 *
 * ## 心跳为什么是应用层的
 * 浏览器拿不到协议层的 ping/pong 帧（那是 `ws` 自己处理的），客户端要量往返、要判断
 * 「多久没响应算掉线」，只能自己发。间隔以服务端 `welcome` 给的 `heartbeatMs` 为准 ——
 * 服务端改间隔不必跟着改客户端（见 configs/network.realtime 的说明）。
 */

/** 实时通道的连接状态 */
export enum RealtimeStatus {
  /** 未启动，或已主动停止 */
  Idle = "idle",
  /** 正在取票据 / 建连 / 退避等待中 */
  Connecting = "connecting",
  /** 已连上（收到过 welcome） */
  Connected = "connected",
  /** 掉线了 */
  Disconnected = "disconnected",
}

/**
 * 状态变化的说明
 *
 * 三个布尔各管一件事，接线方（ui/Game）据此决定提示哪一句 —— 都在这里判完，
 * RealtimeClient 自己不弹提示（它不认识界面）。
 */
export interface RealtimeStatusChange {
  status: RealtimeStatus;
  /** 断开之后是否还会自动重连（false = 已放弃：被别处顶掉 / 令牌失效 / 主动停止） */
  willRetry: boolean;
  /** 进入 `Connected` 时：这次是「断线之后又连回来」（首次连上为 false） */
  reconnected: boolean;
  /**
   * 进入 `Disconnected` 时：这次是「**本来连着**、刚掉」
   *
   * 重连失败（压根没连上过）不算 —— 否则服务端挂掉的期间会提示刷屏。
   */
  lost: boolean;
  /** 断开的说明（服务端的 close reason 或关闭码），只用于日志与排查 */
  reason?: string;
}

/** `WebSocket.OPEN` 的取值（协议固定为 1；不直接用 `WebSocket.OPEN` 是为了在没有全局构造器的环境里也能判） */
const SOCKET_OPEN = 1;

/**
 * 实时通道的握手路径
 *
 * 服务端把网关挂在**取票据接口的同一段路径**下（`realtime.protocol.ts` 的 `REALTIME_PATH`
 * 同时给 HTTP 路由与 WS 升级路径用），所以这里从**生成的路由**去掉末段取到 ——
 * 客户端不再写第二份路径字面量（`tools/audit-api-hardcode.cjs` 守着「路径只来自生成物」）。
 * 生成物改了写法（比如票据路由不再挂在网关下）时，`test-realtime.cjs` 会当场报出来。
 */
export function realtimePath(): string {
  const ticketRoute = ApiRoutes.realtime.ticket;
  const cut = ticketRoute.lastIndexOf("/");
  return cut > 0 ? ticketRoute.slice(0, cut) : ticketRoute;
}

/**
 * 把 `configs/network.baseUrl` 换成 ws 形态的根地址
 *
 * `http→ws` / `https→wss`（换成 wss 是硬要求：https 页面里连 ws 会被浏览器直接拦掉）。
 * 线上 baseUrl 是**同源相对地址**（`/api`），这种形态没有协议与主机，得借当前页面的补上。
 */
function wsOriginOf(baseUrl: string): string {
  if (/^https:\/\//.test(baseUrl)) return baseUrl.replace(/^https:\/\//, "wss://");
  if (/^http:\/\//.test(baseUrl)) return baseUrl.replace(/^http:\/\//, "ws://");
  const scope = globalThis as unknown as { location?: { protocol?: string; host?: string } };
  const scheme = scope.location?.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${scope.location?.host ?? ""}${baseUrl}`;
}

/**
 * 拼一条完整的实时连接地址（主机与路径都从 configs/network.baseUrl 推出来）
 *
 * `shard`（#770 按区分片）：票里带「这个账号该连哪个实时进程」，非 0 时要把它拼进路径
 * （服务端的 `shardSegment()` = `s<号>`，nginx 按这段前缀分流到对应进程）。
 * **0 不拼**：不分片的部署与老服务端都只认 `…/realtime`，少拼一段就少一个兼容分支。
 */
export function buildRealtimeUrl(ticket: string, shard = 0): string {
  return buildChannelUrl(ticket, shard, "self");
}

/** 频道连接类型（阶段二 三通道） */
export type RealtimeChannel = "self" | "map" | "combat";

/**
 * 拼一条频道连接地址（阶段二 三通道）
 *
 * 路径形态：self = `/realtime[/s<k>]`；map/combat = `/realtime/<channel>[/s<k>]`。
 * 频道段在分片之前，与服务端 shardOfPath / channelOfPath 的解析一致。
 */
function buildChannelUrl(ticket: string, shard: number, channel: RealtimeChannel): string {
  const base = networkConfig.baseUrl.replace(/\/+$/, "");
  const root = realtimePath();
  const withChannel = channel === "self" ? root : `${root}/${channel}`;
  const path = shard > 0 ? `${withChannel}/s${shard}` : withChannel;
  return `${wsOriginOf(base)}${path}?ticket=${encodeURIComponent(ticket)}`;
}

/** 服务端会发过来的帧（只声明本类要认的字段，多出来的原样忽略） */
interface ServerFrame {
  type?: string;
  data?: unknown;
}

/**
 * 广播频道连接（阶段二 三通道）
 *
 * 与 self 的 socket 不同：这两条只做「握手 + 心跳 + 收帧转发」，不参与顶号/重连状态机。
 * 断线单独退避重连；收帧按类型转发到 CombatChannel 对应 dispatch。
 */
interface BroadcastSocket {
  channel: "map" | "combat";
  socket: WebSocket;
  heartbeatMs: number;
  welcomeSeen: boolean;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryAttempts: number;
  pingTimer: ReturnType<typeof setInterval> | null;
}

export default class RealtimeClient {
  private static socket: WebSocket | null = null;
  /** 阶段二（三通道）map/combat 两条广播连接（self 仍是上面的 socket，逻辑零改动） */
  private static broadcastSockets: Partial<Record<"map" | "combat", BroadcastSocket>> = {};
  /** 最近一次取票的三频道票据（广播连接重连时复用取票；票据一次性，重连一律重新取票） */
  private static lastTicketResult: { ticket: string; shard: number; channels: Record<string, string> } | null = null;
  private static currentStatus: RealtimeStatus = RealtimeStatus.Idle;
  /** true = 已停（不在跑）。初始为 true，start() 才置 false */
  private static stopped = true;
  /** 本次会话有没有连上过（用于区分「首次连上」与「断线后连回来」） */
  private static everConnected = false;
  /** 连续失败次数（退避用；连上即清零） */
  private static attempts = 0;
  /**
   * 连续「连错分片」的次数（#770）
   *
   * 4003 是**确定性的**失败（票里的区与进程对不上），重取票重连一次就好，所以不退避。
   * 但万一服务端两侧对不上（比如运维改了分片数却没重启存档进程），不退避就成了热循环 ——
   * 连续几次之后按普通掉线走退避，至少不会自己把服务端打满。连上即清零。
   */
  private static wrongShardRetries = 0;
  private static userId: string | null = null;
  private static handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private static pingTimer: ReturnType<typeof setInterval> | null = null;
  private static pongTimer: ReturnType<typeof setTimeout> | null = null;
  /** 最近一次 ping 的发出时刻（#767 RTT 采样用；null = 不采样） */
  private static pingSentAt: number | null = null;
  private static retryTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * 「接下来这次 Game 场景卸载是切图重载，不要断连」标记（2026-12-16）
   *
   * 切图走 SceneManager.loadScene("Game") → Loading → Game，旧场景 onDestroy 会调 stop()，
   * 而 stop() 的 socket.close 触发服务端 `clearStatusesOf`（离线不保留 buff）—— 状态被误清、
   * 属性加成回退。切图只是换个地图，不该丢状态：由 MapTransition 置位、Game.onDestroy 消费，
   * 命中的那一次跳过 stop()，socket 跨场景存活，新场景 start() 幂等复用。
   *
   * 带 TTL：切图失败（配置没就绪被弹回 Loading / 场景被切走）时标记不该残留到下一次
   * 真正离开游戏，否则 stop() 被跳过、回选角后还挂着一条连接。
   */
  private static keepAliveUntil = 0;
  private static readonly KEEP_ALIVE_TTL_MS = 60_000;

  /** 标记「接下来一次 Game 场景卸载是切图，连接需要跨场景保活」（MapTransition 调） */
  static keepAliveOnSceneReload(): void {
    this.keepAliveUntil = Date.now() + RealtimeClient.KEEP_ALIVE_TTL_MS;
  }

  /**
   * Game.onDestroy 问一次：这次卸载要不要保活？取走即清（一次性）。
   * 命中时调用方跳过 stop()，其余场景态照常解绑/清理。
   */
  static consumeKeepAlive(): boolean {
    const fresh = this.keepAliveUntil > 0 && Date.now() < this.keepAliveUntil;
    this.keepAliveUntil = 0;
    return fresh;
  }

  /** 状态变化出口（接线方在这里提示玩家；不接也能跑，只是没人看见） */
  static onStatusChange: ((change: RealtimeStatusChange) => void) | null = null;

  /**
   * 落一条连接日志（文案取自 texts 的 realtime_log_*）
   *
   * 只走 console，供诊断；连接状态另有 onStatusChange 供 HUD 指示灯消费。
   */
  private static log(text: string): void {
    console.info(`[realtime] ${text}`);
  }

  /** 常驻 UI 的状态订阅者（多播；与上面的单槽互不干扰，各自决定怎么呈现） */
  private static statusListeners = new Set<(change: RealtimeStatusChange) => void>();

  /**
   * 订阅实时通道状态变化（HUD 状态指示灯这类**多路消费者**的入口；
   * `onStatusChange` 是提示接线的单槽，两边独立触发、互不覆盖）
   *
   * 注册时**立刻**用当前状态回调一次（订阅者不用自己摸初始值）；返回退订函数 ——
   * 订阅方销毁前必须先退订（#1188：销毁期 emit 回调摸已销毁字段是崩溃源）。
   */
  static addStatusListener(listener: (change: RealtimeStatusChange) => void): () => void {
    this.statusListeners.add(listener);
    listener({ status: this.currentStatus, willRetry: false, reconnected: false, lost: false });
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /** 当前状态 */
  static get status(): RealtimeStatus {
    return this.currentStatus;
  }

  /** 当前连接代表的账号 id（没连上为 null） */
  static get onlineUserId(): string | null {
    return this.userId;
  }

  /**
   * 开始连接（幂等：已经在跑就直接返回）
   *
   * 调用时机：进入游戏场景（`ui/Game.start`）。**没登录就别连** —— 那只会拿到 401，
   * 而请求层对 401 的处理是把人送回登录场景（从一个没登录的地方被拽走很奇怪）。
   */
  static start(): void {
    if (!this.stopped) return;
    if (!Session.isLoggedIn) {
      console.info("[realtime] 未登录，不建立实时连接");
      return;
    }
    this.stopped = false;
    this.attempts = 0;
    this.wrongShardRetries = 0;
    this.log(getText("realtime_log_start"));
    void this.open();
  }

  /**
   * 停止连接并收尾（幂等）
   *
   * 调用时机：离开游戏场景（`ui/Game.onDestroy`）。这里**先摘回调再 close**：
   * 否则这条自己发起的 close 会被 onClose 当成掉线，又安排一次重连。
   */
  static stop(): void {
    this.stopped = true;
    this.clearTimers();
    // 阶段二（三通道）：摘掉两条广播连接（先清定时器与回调再 close，避免触发重连）
    for (const channel of ["map", "combat"] as const) {
      const state = this.broadcastSockets[channel];
      if (!state) continue;
      if (state.retryTimer) clearTimeout(state.retryTimer);
      if (state.pingTimer) clearInterval(state.pingTimer);
      state.socket.onclose = null;
      state.socket.onmessage = null;
      try {
        state.socket.close(1000);
      } catch {
        /* 已经关了 */
      }
      this.broadcastSockets[channel] = null;
    }
    this.lastTicketResult = null;
    const socket = this.socket;
    this.socket = null;
    this.userId = null;
    this.everConnected = false;
    this.attempts = 0;
    this.wrongShardRetries = 0;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000);
      } catch {
        // 已经关了 / 还没连上：没有需要收尾的东西
      }
    }
    this.emit(RealtimeStatus.Idle, {});
  }

  //#region 建连

  /** 取一张票据，然后建连；失败按退避重试 */
  private static async open(): Promise<void> {
    if (this.stopped) return;
    this.emit(RealtimeStatus.Connecting, {});
    let ticket: string;
    let shard: number;
    let channels: Record<string, string> = {};
    try {
      // 静默：重连是后台自己跑的，失败提示由 onStatusChange 统一发一条，不能让请求层每次都弹
      const result = await RealtimeApi.ticket({ silent: true });
      ticket = result.ticket;
      // 分片（#770）：票里带着「这个账号该连哪个实时进程」，非 0 时拼进路径
      shard = result.shard ?? 0;
      // 阶段二（三通道）：三频道票据（老服务端不带 → 空对象，广播帧仍走 self）
      channels = result.channels ?? {};
    } catch (error) {
      const detail = error instanceof ApiError ? error.describe() : String(error);
      console.warn(`[realtime] 取连接票据失败：${detail}`);
      this.log(getText("realtime_log_ticket_failed", { detail }));
      // 令牌失效：请求层已经把人送回登录场景了，再连也取不到票 —— 停在这里
      if (error instanceof ApiError && error.needRelogin) {
        this.stop();
        return;
      }
      this.scheduleRetry();
      return;
    }
    if (this.stopped) return;
    // 阶段二（三通道）：记住这次的三频道票据，供广播连接建连/重连用
    this.lastTicketResult = { ticket, shard, channels };
    this.connect(ticket, shard);
    this.openBroadcastChannels();
  }

  /** 建 map/combat 两条轻量广播连接（self 的 connect 不受影响） */
  private static openBroadcastChannels(): void {
    const t = this.lastTicketResult;
    if (!t) return;
    for (const channel of ["map", "combat"] as const) {
      const channelTicket = t.channels[channel];
      if (!channelTicket) continue; // 老服务端不发 channels：跳过，广播帧仍走 self（兼容）
      this.openOneBroadcast(channel, channelTicket, t.shard);
    }
  }

  private static openOneBroadcast(channel: "map" | "combat", ticket: string, shard: number): void {
    // 已有连接就不重复建（幂等：重连/重复 start 不叠连接）
    if (this.broadcastSockets[channel]?.socket) return;
    const url = buildChannelUrl(ticket, shard, channel);
    let socket: WebSocket;
    try {
      const WsWithCa = WebSocket as unknown as new (url: string, protocols?: string[], caFilePath?: string) => WebSocket;
      socket = new WsWithCa(url, [], nativeCaFilePath());
    } catch {
      this.retryBroadcast(channel);
      return;
    }
    const state: BroadcastSocket = { channel, socket, heartbeatMs: 0, welcomeSeen: false, retryTimer: null, retryAttempts: 0, pingTimer: null };
    this.broadcastSockets[channel] = state;
    socket.onopen = () => undefined; // welcome 到达才算握手完成
    socket.onmessage = (event: MessageEvent) => this.onBroadcastFrame(state, event.data);
    socket.onerror = () => undefined;
    socket.onclose = () => {
      if (this.broadcastSockets[channel]?.socket !== socket) return; // 被替换/主动停：不重连
      this.broadcastSockets[channel] = null;
      if (!this.stopped) this.retryBroadcast(channel);
    };
  }

  /** 广播连接收帧：welcome 起心跳，其它帧按类型转发到 CombatChannel 的 dispatch */
  private static onBroadcastFrame(state: BroadcastSocket, raw: unknown): void {
    const frame = this.parseFrame(raw);
    if (!frame || !frame.type) return;
    if (frame.type === "welcome") {
      state.welcomeSeen = true;
      state.retryAttempts = 0;
      const data = (frame.data ?? {}) as { heartbeatMs?: unknown };
      state.heartbeatMs = this.heartbeatMsOf(data.heartbeatMs);
      // 广播连接也按节拍 ping（服务端 pong 回同一条连接）
      state.pingTimer = setInterval(() => {
        if (state.socket.readyState === SOCKET_OPEN) state.socket.send(JSON.stringify({ type: "ping" }));
      }, state.heartbeatMs);
      // map 连接就绪：若 self 也已连，现在可以发 worldJoin（world 帧有 map 连接接了）
      if (state.channel === "map") this.maybeResendWorldJoin();
      return;
    }
    if (frame.type === "pong" || frame.type === "error") return;
    this.dispatchBroadcastFrame(frame.type, frame.data);
  }

  /** 把广播帧转到 CombatChannel 对应 dispatch（map/combat 帧全集，见协议映射） */
  private static dispatchBroadcastFrame(type: string, data: unknown): void {
    switch (type) {
      case "world":
        CombatChannel.dispatchWorld(data);
        break;
      // world.reload：self 的 onFrame 同样不处理（现状忽略），这里保持一致
      case "monster-ai":
        CombatChannel.dispatchMonsterAi(data);
        break;
      case "dropSpawn":
        CombatChannel.dispatchDropSpawn(data);
        break;
      case "dropRemove":
        CombatChannel.dispatchDropRemove(data);
        break;
      case "dropNotice":
        CombatChannel.dispatchDropNotice(data);
        break;
      case "players":
        CombatChannel.dispatchPlayers(data);
        break;
      default:
        // 广播连接理论上只收上述帧；其它帧（welcome/pong/error）上面已处理，
        // 剩余的一律忽略——不转给 self 的 dispatch，避免重复处理。
        break;
    }
  }

  /**
   * 三条连接就绪后补发 worldJoin（阶段二）
   *
   * world 帧走 map 连接，所以必须 self 已连 + map 已 welcome 才发，否则 world 帧会丢。
   * combat 连接不阻塞：players 是增量广播，它建好后自然收到；先发 worldJoin 不影响。
   * 服务端 worldJoin 幂等（重复 join 只是重新播种），这里不额外去重。
   */
  private static maybeResendWorldJoin(): void {
    if (this.currentStatus !== RealtimeStatus.Connected) return;
    // 老服务端不发 channels → broadcastSockets.map 不存在 → 不等待（world 帧走 self）
    const mapState = this.broadcastSockets.map;
    if (mapState && !mapState.welcomeSeen) return;
    CombatChannel.resendWorldJoin();
  }

  /** 广播连接断线退避重连：重新取票（票据一次性），拿到新票后只重建这一条 */
  private static retryBroadcast(channel: "map" | "combat"): void {
    const state = this.broadcastSockets[channel];
    if (state?.retryTimer) clearTimeout(state.retryTimer);
    const delay = Math.min(1000 * 2 ** (state?.retryAttempts ?? 0), 15000);
    if (state) state.retryAttempts += 1;
    const timer = setTimeout(() => {
      if (this.stopped) return;
      void RealtimeApi.ticket({ silent: true })
        .then((result) => {
          if (this.stopped) return;
          const t = result.channels?.[channel];
          if (t) this.openOneBroadcast(channel, t, result.shard ?? 0);
        })
        .catch(() => this.retryBroadcast(channel));
    }, delay);
    if (state) state.retryTimer = timer;
  }

  /** 拿票据去建连（地址由 configs/network.baseUrl 推出来，客户端不写第二份地址） */
  private static connect(ticket: string, shard = 0): void {
    const url = buildRealtimeUrl(ticket, shard);
    // 完整网址写 console 便于排查「连到了哪」：票据是一次性短时凭证（30 秒过期、用掉即删）
    this.log(getText("realtime_log_connecting", { url }));
    let socket: WebSocket;
    try {
      // DOM 的类型定义只声明 1~2 个参数，Cocos 的 JSB 实现多了第三个 caFilePath（web 会忽略）
      const WsWithCa = WebSocket as unknown as new (
        url: string,
        protocols?: string | string[],
        caFilePath?: string,
      ) => WebSocket;
      socket = new WsWithCa(url, [], nativeCaFilePath());
    } catch (error) {
      // 地址拼不出来 / 环境没有 WebSocket（原生包没勾 WebSocket 模块就是在这里炸）：
      // 按网络抖动处理，退避之后再试
      console.warn(`[realtime] 建立连接失败：${String(error)}`);
      this.log(getText("realtime_log_connect_failed", { detail: String(error) }));
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => this.armHandshakeTimeout();
    socket.onmessage = (event: MessageEvent) => this.onFrame(event.data);
    // onerror 之后紧跟一条 close（浏览器不给细节），统一在 onClose 里处理，这里只记一笔
    socket.onerror = () => {
      console.warn("[realtime] 连接出错");
      this.log(getText("realtime_log_socket_error"));
    };
    socket.onclose = (event: CloseEvent) => this.onClose(event.code, event.reason);
  }

  /**
   * 握手超时兜底
   *
   * 连上了却没等到 `welcome`（半开的连接、卡在中途的代理）不会自己变成失败 ——
   * 不定时收掉的话这条连接会一直占着，而客户端还以为自己在「连接中」。
   */
  private static armHandshakeTimeout(): void {
    this.clearHandshakeTimer();
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      console.warn("[realtime] 握手超时（没等到 welcome），重建连接");
      this.log(getText("realtime_log_handshake_timeout"));
      this.closeSocket();
    }, networkConfig.realtime.handshakeTimeout);
  }

  //#endregion

  //#region 收帧与心跳

  private static onFrame(raw: unknown): void {
    const frame = this.parseFrame(raw);
    if (!frame) return;
    if (frame.type === "welcome") {
      // 先取「这次是首次连上还是断线回来」，再更新标记
      const reconnected = this.everConnected;
      this.everConnected = true;
      this.attempts = 0;
      this.wrongShardRetries = 0;
      const data = (frame.data ?? {}) as { heartbeatMs?: unknown; userId?: unknown; serverTime?: unknown };
      const heartbeatMs = this.heartbeatMsOf(data.heartbeatMs);
      this.userId = typeof data.userId === "string" ? data.userId : null;
      // 时钟粗校准（#769）：welcome 自带服务端时刻。没有 RTT 补偿，误差 ≤ 半个 RTT —— 第一个
      // pong 会用「发出时刻 + 半程」细校准一次，在那之前插值也能跑（只是整体偏几十毫秒）
      if (typeof data.serverTime === "number") ServerClock.sync(data.serverTime);
      this.clearHandshakeTimer();
      this.clearPongTimer();
      this.armPing(heartbeatMs);
      console.info(`[realtime] 已连接（账号 ${this.userId ?? "?"}，心跳 ${heartbeatMs}ms）`);
      this.log(getText("realtime_log_connected", { user: this.userId ?? "?", heartbeat: heartbeatMs }));
      // 补发最近一次进图登记：断线回来服务端不记得这个观看者了；
      // **首次连接也要发** —— 建图常比连接快（#493），那时 spawnAll 已经把图 id 记进 lastJoin
      // 但没有通道可发，只能在这里补上。没有 lastJoin（还没进过图）时是无操作。
      // 阶段二（三通道）：world 帧发给 map 连接，所以要等 self + map 都 welcome 才发 worldJoin，
      // 否则 world 帧发到尚未建好的 map 连接会丢。
      this.maybeResendWorldJoin();
      this.emit(RealtimeStatus.Connected, { reconnected });
      return;
    }
    if (frame.type === "settle") {
      // 战斗结算（#34）：形状的解释在 CombatChannel，这里只做转发
      CombatChannel.dispatchSettle(frame.data);
      return;
    }
    if (frame.type === "world") {
      // 世界快照（#35）：进图应答与重生广播同形，形状的解释在 CombatChannel
      CombatChannel.dispatchWorld(frame.data);
      return;
    }
    if (frame.type === "mapEnterResult") {
      // 换图判定（#606）：服务端说能不能去这张图，决定权在调用方（CombatChannel 的等待者）
      CombatChannel.dispatchMapEnterResult(frame.data);
      return;
    }
    if (frame.type === "dungeonEnterResult") {
      // 副本进入判定（NPC「打开副本」按钮）：形状解释在 CombatChannel
      CombatChannel.dispatchDungeonEnterResult(frame.data);
      return;
    }
    if (frame.type === "changeChannelResult") {
      // 换线判定（#1000 / #1016）：成功也回这一帧，真换房时紧跟着还有一帧 world
      CombatChannel.dispatchChangeChannelResult(frame.data);
      return;
    }
    if (frame.type === "monster-ai") {
      // 怪物 AI 广播（#323）：位置增量 + 普攻命中事件，形状的解释在 CombatChannel
      CombatChannel.dispatchMonsterAi(frame.data);
      return;
    }
    if (frame.type === "players") {
      // 玩家互见广播（#324）：同图玩家的位置 / 血量 / 移动标记互见，形状的解释在 CombatChannel
      CombatChannel.dispatchPlayers(frame.data);
      return;
    }
    if (frame.type === "entityEnter") {
      // AOI 进出视野（#810）：刚走进视野的怪与玩家，形状的解释在 CombatChannel
      CombatChannel.dispatchEntityEnter(frame.data);
      return;
    }
    if (frame.type === "entityLeave") {
      // AOI 离开视野（#810）：只带 id，客户端拆节点
      CombatChannel.dispatchEntityLeave(frame.data);
      return;
    }
    if (frame.type === "statuses") {
      // 本人状态快照（#826 第三批）：被怪物挂上眩晕 / 灼烧时服务端主动推，
      // 不经过 settle —— 不接这条的话要等下一次出手被拒才知道自己被控了
      CombatChannel.dispatchStatuses(frame.data);
      return;
    }
    if (frame.type === "picked") {
      // 拾取结果（#325）：格子级入包的应答，形状的解释在 CombatChannel
      CombatChannel.dispatchPicked(frame.data);
      return;
    }
    if (frame.type === "dropSpawn") {
      // 掉落出现（#802）：同图广播，含击杀者自己 —— 铺地只走这一条（#804）
      CombatChannel.dispatchDropSpawn(frame.data);
      return;
    }
    if (frame.type === "dropRemove") {
      // 掉落消失（#802）：被捡走 / 过期 / 单图超限被挤掉，客户端按 id 收节点
      CombatChannel.dispatchDropRemove(frame.data);
      return;
    }
    if (frame.type === "dropNotice") {
      // 稀有掉落全服公告（#802）：用现有系统飘字展示，不进聊天
      CombatChannel.dispatchDropNotice(frame.data);
      return;
    }
    if (frame.type === "announcementMarquee") {
      // 公告跑马灯（#1955）：管理端手动/定时推送的一条播放指令，滚一遍即弃
      CombatChannel.dispatchAnnouncementMarquee(frame.data);
      return;
    }
    if (frame.type === "chat") {
      // 聊天广播（#395）：世界 / 帮会 / 私聊同形，形状的解释在 CombatChannel
      CombatChannel.dispatchChat(frame.data);
      return;
    }
    if (frame.type === "quest") {
      // 任务进度（#396）：只推给本人，形状的解释在 CombatChannel
      CombatChannel.dispatchQuest(frame.data);
      return;
    }
    if (frame.type === "party") {
      // 队伍快照（#399）：只在变化时发，空 partyId = 我此刻不在队伍
      CombatChannel.dispatchParty(frame.data);
      return;
    }
    if (frame.type === "partyInvite") {
      // 组队邀请（#399）：只发给被邀请人
      CombatChannel.dispatchPartyInvite(frame.data);
      return;
    }
    if (frame.type === "expGain") {
      // 队友击杀我分到的经验（#399）：服务端已入账，这里只负责让经验条与基线上跟上
      CombatChannel.dispatchExpGain(frame.data);
      return;
    }
    if (frame.type === "roleUpdate") {
      // 角色权威快照（#541）：属性 / 战斗力 / 货币 / 等级血蓝以服务端为准，形状的解释在 CombatChannel
      CombatChannel.dispatchRoleUpdate(frame.data);
      return;
    }
    if (frame.type === "posCorrect") {
      // 位置修正（#811）：服务端不认我刚才上报的位置（超速 / 穿墙），权威坐标随帧带回
      CombatChannel.dispatchPosCorrect(frame.data);
      return;
    }
    if (frame.type === "path") {
      // 寻路回执（#811）：服务端算好的路点，取代本地 A* 的结果
      CombatChannel.dispatchPath(frame.data);
      return;
    }
    if (frame.type === "minimapTeleportResult") {
      // 小地图右键瞬移裁决：服务端按 map_collisions 裁定落点，ok 才准落地
      CombatChannel.dispatchMinimapTeleportResult(frame.data);
      return;
    }
    if (frame.type === "error") {
      // 服务端的拒绝（聊天限频 / 组队失败 / 参数不合法…）：**必须让玩家看见**，
      // 否则点完按钮什么都不发生，只能反复点（#495）。形状的解释在 CombatChannel。
      CombatChannel.dispatchServerError(frame.data);
      this.clearPongTimer(); // error 说明对端还在说话，同样算「连接活着」
      return;
    }
    // pong 是心跳应答 —— 算「这条连接活着」，撤掉超时判据（error 同理，但它在上面单列了一支）
    if (frame.type === "pong") {
      // RTT 采样（#767）：ping 发出 → pong 回来的本地往返。诊断关着时 noteRtt 是空操作
      if (this.pingSentAt !== null) {
        NetDiagnostics.noteRtt(Date.now() - this.pingSentAt);
        // 时钟细校准（#769）：pong 也带服务端时刻，配上「我方发出时刻」能把单程时延扣掉
        // （welcome 那次没得扣，只能算粗的）。插值的渲染时刻全靠这个偏差
        const data = (frame.data ?? {}) as { serverTime?: unknown };
        if (typeof data.serverTime === "number") ServerClock.sync(data.serverTime, this.pingSentAt);
        this.pingSentAt = null;
      }
      this.clearPongTimer();
      return;
    }
    this.clearPongTimer();
  }

  /**
   * 发送一条客户端消息（cast / targetsReset 这类业务帧）
   *
   * 连接不在 OPEN 态时静默丢弃并返回 false —— 调用方（CombatChannel）的 active 判据
   * 就以连接状态为准，正常到不了这里；真到了（状态刚刚翻转）丢一条也无妨，
   * 客户端的出手本来就要以「服务端回的结算」为准。
   */
  static send(message: object): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  /**
   * 起心跳定时器（间隔取服务端 welcome 给的值，兜底见 configs/network.realtime）
   *
   * 定时器只负责「按节拍去 ping」，掉线判定在 ping 里挂的应答超时上（见 ping 的说明）。
   */
  private static armPing(interval: number): void {
    this.clearPingTimer();
    this.pingTimer = setInterval(() => this.ping(), interval);
  }

  /**
   * 发一次心跳
   *
   * **上一发还没回音时不发第二发**，也不重置判据 —— 否则心跳间隔比应答超时短时
   * （服务端给的 `heartbeatMs` 可能就是这样），每发一次都把超时判据往后推，
   * 「一直没人应」就永远等不到判据触发（这个坑是 test-realtime 的 E 组抓出来的）。
   */
  private static ping(): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN) return;
    if (this.pongTimer) return;
    // 发出时刻先记（#767 RTT 采样 + #769 时钟校准都要用它；诊断关着时 noteRtt 自己会空操作）
    this.pingSentAt = Date.now();
    socket.send(JSON.stringify({ type: "ping" }));
    this.pongTimer = setTimeout(() => {
      this.pongTimer = null;
      // socket 层不会自己发现对端没了（拔网线 / NAT 表过期都会留下一条「看起来还在」的连接）
      console.warn("[realtime] 心跳无应答，判为掉线");
      this.log(getText("realtime_log_pong_timeout"));
      this.closeSocket();
    }, networkConfig.realtime.pongTimeout);
  }

  private static parseFrame(raw: unknown): ServerFrame | null {
    if (typeof raw !== "string") return null;
    try {
      const parsed = JSON.parse(raw) as ServerFrame;
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      // 不认识的帧不该让连接断掉（协议里也是这个口径：不认识的消息回 error 帧、不断开）
      console.warn("[realtime] 收到不是合法 JSON 的帧");
      return null;
    }
  }

  private static heartbeatMsOf(fromServer: unknown): number {
    if (typeof fromServer === "number" && fromServer > 0) return fromServer;
    return networkConfig.realtime.pingInterval;
  }

  //#endregion

  //#region 掉线与重连

  private static onClose(code: number, reason: string): void {
    const wasConnected = this.currentStatus === RealtimeStatus.Connected;
    this.clearTimers();
    this.socket = null;
    this.userId = null;
    // 自己停的（stop）已经在 stop() 里收过尾，onClose 不会被走到；这里兜一层
    if (this.stopped) return;

    if (code === REALTIME_CLOSE.REPLACED) {
      // 别处已经连上了：抢回来只会互相踢。停在这里，等下次进游戏再连
      this.stopped = true;
      console.warn("[realtime] 本连接已被顶掉（账号已在别处连接），不再重连");
      this.log(getText("realtime_log_replaced"));
      this.emit(RealtimeStatus.Disconnected, { lost: wasConnected, willRetry: false, reason: reason || `close=${code}` });
      return;
    }

    // 区维护 / 区被合并（#961）：重连也会被同样的理由拒掉，只会变成空转的重连风暴。
    // 停在这里，由上层（维护提示 / 回登录页）接管 —— 完整交互在 #962 做。
    if (code === REALTIME_CLOSE.MAINTENANCE || code === REALTIME_CLOSE.ZONE_MERGED) {
      this.stopped = true;
      console.warn(`[realtime] 本区暂不可进（${reason || `close=${code}`}），不再重连`);
      this.log(getText("realtime_log_zone_blocked", { reason: reason || `close=${code}` }));
      this.emit(RealtimeStatus.Disconnected, { lost: wasConnected, willRetry: false, reason: reason || `close=${code}` });
      return;
    }

    // 连错分片（#770）：重新取票就能拿到正确的 shard，所以**不退避、立刻重开一次**。
    // 不能按普通掉线走退避 —— 那是给「网络不好」的，这里的失败是确定性的、重试一次就好。
    // 连着重试几次还错（服务端两侧口径不一致）就退回退避，别把自己变成压服务端的那只手。
    if (code === REALTIME_CLOSE.WRONG_SHARD && this.wrongShardRetries < 2) {
      this.wrongShardRetries += 1;
      console.info(`[realtime] 连接落在错误的分片上（第 ${this.wrongShardRetries} 次），重新取票后立即重连`);
      this.log(getText("realtime_log_wrong_shard", { count: this.wrongShardRetries }));
      this.attempts = 0;
      void this.open();
      return;
    }

    console.warn(`[realtime] 连接断开（${reason || `close=${code}`}），退避后重连`);
    this.log(getText("realtime_log_disconnected", { reason: reason || `close=${code}` }));
    this.emit(RealtimeStatus.Disconnected, { lost: wasConnected, willRetry: true, reason: reason || `close=${code}` });
    this.scheduleRetry();
  }

  /**
   * 安排一次重连：指数退避（首个间隔取自配置，此后每失败一次翻倍，封顶见配置）
   *
   * 退避是必须的：服务端重启 / 网络断掉时，不打退避的重连会变成每秒几十次的空转，
   * 而客户端自己就成了把服务端拖住的那只手。
   */
  private static scheduleRetry(): void {
    if (this.stopped) return;
    this.clearRetryTimer();
    const { reconnectBaseDelay, reconnectMaxDelay } = networkConfig.realtime;
    const delay = Math.min(reconnectBaseDelay * Math.pow(2, this.attempts), reconnectMaxDelay);
    this.attempts += 1;
    this.log(getText("realtime_log_retry", { attempt: this.attempts, delay }));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, delay);
  }

  /** 主动收掉当前连接（之后的 onClose 会统一安排重连） */
  private static closeSocket(): void {
    const socket = this.socket;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      // 已经关了：close 事件的回调仍会到，不用在这里补
    }
  }

  //#endregion

  //#region 工具

  private static emit(status: RealtimeStatus, extra: { reconnected?: boolean; lost?: boolean; willRetry?: boolean; reason?: string }): void {
    this.currentStatus = status;
    const change: RealtimeStatusChange = {
      status,
      willRetry: extra.willRetry ?? false,
      reconnected: extra.reconnected ?? false,
      lost: extra.lost ?? false,
      reason: extra.reason,
    };
    this.onStatusChange?.(change);
    for (const listener of this.statusListeners) listener(change);
  }

  private static clearHandshakeTimer(): void {
    if (!this.handshakeTimer) return;
    clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
  }

  private static clearPingTimer(): void {
    if (!this.pingTimer) return;
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private static clearPongTimer(): void {
    if (!this.pongTimer) return;
    clearTimeout(this.pongTimer);
    this.pongTimer = null;
  }

  private static clearRetryTimer(): void {
    if (!this.retryTimer) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private static clearTimers(): void {
    this.clearHandshakeTimer();
    this.clearPingTimer();
    this.clearPongTimer();
    this.clearRetryTimer();
  }

  //#endregion
}
