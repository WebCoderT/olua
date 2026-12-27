/**
 * 管理端实时监控 · WS 客户端（2026-12-16）
 *
 * 页面不直接碰 WebSocket：这里封装「取观察者票据 → 连实时进程 → 收 adminSnapshot →
 * 断线退避重连」。快照形状由服务端协议定义，前端只筛选当前角色那条展示，不另算属性。
 *
 * 地址：票据端点 POST /realtime/admin-ticket 与 WS 都走 VITE_API_BASE_URL（同源），
 * nginx 把 /api/realtime* 反代到实时进程。分片>1 时管理端 nginx 目前只反代基础路径
 * （没有 /s<k> 的 location），所以观察者固定连对应区所在分片；默认单分片部署不受影响。
 */
import { API_BASE_URL } from "./config";
import { http } from "./http";

/** 与服务端 RealtimeAdminSnapshotMessage 同形（手写镜像：这是 WS 帧，不进 OpenAPI 生成物） */
export interface AdminStatusEntry {
  id: string;
  label: string;
  stacks: number;
  remainingMs: number;
  permanent?: boolean;
  skillLevel: number;
  sourceSkill: string;
  expireAt: number;
}

export interface AdminRoleRealtime {
  accountId: string;
  roleId: string;
  name: string;
  level: number;
  totalLevel: number;
  occupation: string;
  sex: string;
  mapId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  bindGold: number;
  skillPoints: number;
  attributes: {
    maxHp: number;
    hpRecover: number;
    maxMp: number;
    physicalAttack: [number, number];
    magicAttack: [number, number];
    taoistAttack: [number, number];
    physicalDefense: [number, number];
    magicDefense: [number, number];
    taoistDefense: [number, number];
    critRate: number;
    critDamage: number;
    defIgnore: number;
    combat: number;
  };
  statuses: AdminStatusEntry[];
}

/** 实时副本房间计数的一条（与 `RealtimeAdminSnapshotMessage.data.dungeonRooms.byDungeon` 同形） */
export interface AdminDungeonRoomsEntry {
  /** 副本定义 id（空串 = 管理端手开的测试场，没有绑副本定义） */
  dungeonId: string;
  label: string;
  rooms: number;
}

export interface AdminSnapshot {
  serverTime: number;
  zoneId: number;
  roles: AdminRoleRealtime[];
  /** 本区当前开着的副本房间数（随快照一起推；连到旧服务端时可能没有该字段） */
  dungeonRooms?: {
    total: number;
    byDungeon: AdminDungeonRoomsEntry[];
  };
}

interface Ticket {
  ticket: string;
  expiresIn: number;
  shard: number;
}

type SnapshotListener = (snapshot: AdminSnapshot | null) => void;
type StatusListener = (connected: boolean) => void;

/** 单例连接（详情页只有一个，多个组件订阅同一份快照） */
class RealtimeMonitor {
  private socket: WebSocket | null = null;
  private stopped = true;
  private retryTimer: number | null = null;
  private attempts = 0;
  private readonly snapshotListeners = new Set<SnapshotListener>();
  private readonly statusListeners = new Set<StatusListener>();
  private latest: AdminSnapshot | null = null;

  onSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener);
    listener(this.latest);
    return () => this.snapshotListeners.delete(listener);
  }

  onConnection(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** 当前连接是否可用（决定「实时」角标） */
  get connected(): boolean {
    return this.socket !== null && this.socket.readyState === WebSocket.OPEN;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempts = 0;
    void this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    this.latest = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.onerror = null;
      try {
        socket.close(1000);
      } catch {
        /* 已经关了 */
      }
    }
    this.emitConnection(false);
  }

  private emitConnection(connected: boolean): void {
    for (const listener of this.statusListeners) listener(connected);
  }

  private emitSnapshot(snapshot: AdminSnapshot | null): void {
    this.latest = snapshot;
    for (const listener of this.snapshotListeners) listener(snapshot);
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer !== null) return;
    const delay = Math.min(1000 * 2 ** this.attempts, 15000);
    this.attempts += 1;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, delay);
  }

  private async open(): Promise<void> {
    let ticket: Ticket;
    try {
      ticket = await http.post<Ticket>("/realtime/admin-ticket");
    } catch {
      this.scheduleRetry();
      return;
    }
    if (this.stopped) return;
    // 同源：把 http(s) 换 ws(s)，拼 API_BASE_URL + 实时路径。
    // /realtime/admin 是观察者专属路径：拆分模式下 nginx 把它直连**计算核心**（绕过
    // 三个无状态 push 进程）—— adminSnapshot 由核心聚合计算，push 层碰不到。
    // 单进程/未拆分时该路径同样由实时进程接（core 认 admin 段，按票里的 r:"observer" 识别）。
    const wsBase = API_BASE_URL.replace(/^http/, "ws").replace(/\/$/, "");
    const url = `${wsBase}/realtime/admin?ticket=${encodeURIComponent(ticket.ticket)}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.emitConnection(true);
    };
    socket.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data)) as { type?: string; data?: unknown };
        if (frame.type === "adminSnapshot" && frame.data) {
          this.emitSnapshot(frame.data as AdminSnapshot);
        }
      } catch {
        /* 坏帧忽略 */
      }
    };
    socket.onerror = () => undefined;
    socket.onclose = () => {
      if (this.socket === socket) {
        this.socket = null;
        this.emitSnapshot(null);
        this.emitConnection(false);
        this.scheduleRetry();
      }
    };
  }
}

export const realtimeMonitor = new RealtimeMonitor();
