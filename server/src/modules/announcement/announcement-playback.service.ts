import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import {
  ANNOUNCEMENT_DAILY_TIME_PATTERN,
  AnnouncementPlayMode,
  AnnouncementPlaySource,
} from "../../common/constants/announcement";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { AnnouncementPlaybackRepository } from "../../database/repositories/announcement-playback.repository";
import { AnnouncementRepository } from "../../database/repositories/announcement.repository";
import { AnnouncementRow } from "../../database/rows";

/**
 * 公告跑马灯播放调度（#1955）
 *
 * 负责两件事：
 * 1. **手动播放**：`play(id)` 把该公告的「标题：正文全文」写成一条指令（连点 N 次 = N 行）。
 * 2. **定时播放**：定时器扫 `announcements` 里 `play_mode = once|daily` 的公告，到点写指令。
 *
 * 两条路都只**写指令表**，不直接接触 WS —— 存档进程写库、实时进程轮询推帧，跨进程唯一通道
 * 仍是共享 SQLite（与踢下线 / 区状态 / 角色同步同一套机制）。
 *
 * 幂等：
 * - 手动每次用新 uuid → 连点不丢失；
 * - `once` 用 `once:<id>:<playAt>` → 同一时间点无论扫多少遍只写一行；
 * - `daily` 用 `daily:<id>:<YYYY-MM-DD>` → 同一天只写一行。
 * 唯一索引 `idx_announce_playback_dedupe` 是最后一道闸（进程重启 / 多进程重扫不会重复播）。
 *
 * 定时器与 `MailSchedulerService` 同构：`setInterval().unref()`、`running` 互斥、`tick(now)` 注入
 * 当前时刻便于 e2e 精确断言（不靠 wall-clock 等待）。
 */
@Injectable()
export class AnnouncementPlaybackService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AnnouncementPlaybackService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly announcements: AnnouncementRepository,
    private readonly playbacks: AnnouncementPlaybackRepository,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    const interval = this.pollMs();
    if (interval <= 0) {
      this.logger.warn(
        "ANNOUNCEMENT_PLAY_POLL_MS 非正数：跑马灯定时播放调度未启动（手动播放仍可用）",
      );
      return;
    }
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * 手动播放一条公告：写一条指令，返回是否真的写入。
   *
   * 公告不存在 → 404（与 e2e 口径一致）。**不校验 enabled / 生效时间窗** ——
   * 运营手动点「播放」就是要立刻滚一遍，哪怕这条公告当前处于停用 / 已过期。
   */
  play(id: string): { seq: number } {
    const row = this.announcements.findById(id);
    if (!row) throw BizException.notFound(BizCode.ANNOUNCEMENT_NOT_FOUND, "公告不存在");
    const now = Date.now();
    const dedupeKey = `manual:${randomUUID()}`;
    const written = this.playbacks.enqueue({
      announcement_id: row.id,
      text: marqueeTextOf(row),
      zone_id: row.zone_id,
      source: AnnouncementPlaySource.MANUAL,
      dedupe_key: dedupeKey,
      created_at: now,
    });
    if (!written) {
      // 手动用 uuid，理论上不会撞；真撞了是异常，记下来但不抛（不该让运营的点击失败）
      this.logger.warn(`手动播放指令 dedupe 冲突：${dedupeKey}`);
    }
    return { seq: this.playbacks.findByDedupe(dedupeKey)?.seq ?? 0 };
  }

  /**
   * 扫一遍到点的定时播放配置，写指令。返回本轮新写入的指令数。
   *
   * `now` 可注入：e2e 用固定时刻精确断言「到点写一行 / 同一天第二遍不再写」。
   */
  tick(now: number = Date.now()): number {
    if (this.running) return 0;
    this.running = true;
    try {
      const rows = this.announcements.listPlaybackConfigured();
      let written = 0;
      for (const row of rows) {
        if (this.fireIfDue(row, now)) written += 1;
      }
      return written;
    } finally {
      this.running = false;
    }
  }

  /** 单条公告判到点并写指令（幂等由唯一索引兜底） */
  private fireIfDue(row: AnnouncementRow, now: number): boolean {
    const mode = row.play_mode;
    if (mode === AnnouncementPlayMode.ONCE) {
      if (row.play_at === null || row.play_at > now) return false;
      return this.playbacks.enqueue({
        announcement_id: row.id,
        text: marqueeTextOf(row),
        zone_id: row.zone_id,
        source: AnnouncementPlaySource.ONCE,
        dedupe_key: `once:${row.id}:${row.play_at}`,
        created_at: now,
      });
    }
    if (mode === AnnouncementPlayMode.DAILY) {
      if (!row.play_daily_time || !ANNOUNCEMENT_DAILY_TIME_PATTERN.test(row.play_daily_time)) return false;
      const local = localClockOf(now);
      if (local.time < row.play_daily_time) return false;
      return this.playbacks.enqueue({
        announcement_id: row.id,
        text: marqueeTextOf(row),
        zone_id: row.zone_id,
        source: AnnouncementPlaySource.DAILY,
        dedupe_key: `daily:${row.id}:${local.day}`,
        created_at: now,
      });
    }
    return false;
  }

  private pollMs(): number {
    return Number(this.config.get<number>("announcementPlaybackPollMs") ?? 5 * 1000);
  }
}

/**
 * 跑马灯滚动文本：`标题：正文全文`（#1955 用户定）。
 *
 * 正文里的换行压成空格（跑马灯是单行），去掉首尾空白；标题与正文用中文冒号连接。
 * 这一步在**服务端**做 —— 客户端零决策零拼装，收到的 `text` 直接滚。
 */
export function marqueeTextOf(row: AnnouncementRow): string {
  const title = (row.title ?? "").trim();
  const content = (row.content ?? "").replace(/[\r\n]+/g, " ").trim();
  if (!content) return title;
  return title ? `${title}：${content}` : content;
}

/**
 * 本地时钟（每日播放时刻按运营所在时区，即服务端本地时区）。
 *
 * `day` 用本地 YYYY-MM-DD：跨天时 `daily` 的幂等键自然变化，次日同一时刻能再播一次。
 * `time` 用本地 HH:MM：与 `play_daily_time` 同口径，直接字符串比较即可。
 */
export function localClockOf(now: number): { day: string; time: string } {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { day, time };
}
