/**
 * 公告常量（**唯一来源**）
 *
 * 级别只用来决定「展示时的醒目程度」与「列表排序」，不参与权限判断 ——
 * 所以它是个普通的展示枚举，随时可以加档（加档只需在这里 + 管理端选项目）。
 */
import { GAIN_BROADCAST_SOURCE } from "./announcement-template";
export const AnnouncementLevel = {
  /** 普通公告 */
  NORMAL: "normal",
  /** 重要公告（列表排在前，界面标红） */
  IMPORTANT: "important",
} as const;

export type AnnouncementLevelValue = (typeof AnnouncementLevel)[keyof typeof AnnouncementLevel];

/** 全部级别（DTO 枚举校验与文档 inline enum 共用） */
export const ANNOUNCEMENT_LEVELS: AnnouncementLevelValue[] = Object.values(AnnouncementLevel);

/** 标题与正文长度上限（DTO 校验与建表注释共用同一组数字） */
export const ANNOUNCEMENT_TITLE_MAX = 60;
export const ANNOUNCEMENT_CONTENT_MAX = 2000;

/**
 * 投放范围（#963）
 *
 * - `zone`：只投给**当前区**（管理端请求头 `X-Zone-Id` 指定的那个），默认；
 * - `all`：全服（所有区都能看到），需要 `announcement:publish-all`。
 *
 * 客户端**不传 zoneId**：范围是「两个语义之一」，具体是哪个区由服务端按请求上下文算 ——
 * 让客户端传 id 等于给了它一个「往别区发公告」的口子。
 */
export const AnnouncementScope = {
  ZONE: "zone",
  ALL: "all",
} as const;

export type AnnouncementScopeValue = (typeof AnnouncementScope)[keyof typeof AnnouncementScope];

/** 全部投放范围（DTO 枚举校验与文档 inline enum 共用） */
export const ANNOUNCEMENT_SCOPES: AnnouncementScopeValue[] = Object.values(AnnouncementScope);

/**
 * 跑马灯播放模式（#1955）
 *
 * - `off`：不参与定时播放（默认）；仍可手动点「播放」。
 * - `once`：**单次时间点** —— `playAt` 到点推一次；推过即止（靠幂等键，不会因重启/多进程重复推）。
 * - `daily`：**每日时刻** —— 每天 `playDailyTime`（本地 "HH:MM"）到点推一次；同一天只推一次。
 *
 * 手动播放与定时播放共用一张播放指令表：手动每次点都写一行（连点 N 次滚 N 次），
 * 定时靠『公告 id + 幂等键』去重。客户端只认帧、不存任何状态。
 */
export const AnnouncementPlayMode = {
  OFF: "off",
  ONCE: "once",
  DAILY: "daily",
} as const;

export type AnnouncementPlayModeValue = (typeof AnnouncementPlayMode)[keyof typeof AnnouncementPlayMode];

/** 全部播放模式（DTO 枚举校验与文档 inline enum 共用） */
export const ANNOUNCEMENT_PLAY_MODES: AnnouncementPlayModeValue[] = Object.values(AnnouncementPlayMode);

/** 每日时刻格式：本地 "HH:MM"（00:00 ~ 23:59） */
export const ANNOUNCEMENT_DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 播放指令来源（写进指令表，便于运营排查「这一条是谁触发的」） */
export const AnnouncementPlaySource = {
  MANUAL: "manual",
  ONCE: "once",
  DAILY: "daily",
} as const;

/**
 * 跑马灯播放优先级（服务端按指令来源判定并随帧下发，客户端零决策）
 *
 * - `high`：公告列表里配置的手动 / 单次 / 每日公告，可打断正在滚动的跑马灯；
 * - `normal`：物品获取播报，客户端正在滚动时直接丢弃（不排队、不打断），
 *   等这一遍滚完、后续新帧到达才继续滚。
 */
export const ANNOUNCEMENT_MARQUEE_HIGH_PRIORITY = "high";
export const ANNOUNCEMENT_MARQUEE_NORMAL_PRIORITY = "normal";
export type AnnouncementMarqueePriority =
  | typeof ANNOUNCEMENT_MARQUEE_HIGH_PRIORITY
  | typeof ANNOUNCEMENT_MARQUEE_NORMAL_PRIORITY;

/** 指令来源 → 跑马灯优先级：只有物品获取播报是 normal，公告列表各来源都是 high */
export function announcementMarqueePriorityOf(source: string): AnnouncementMarqueePriority {
  return source === GAIN_BROADCAST_SOURCE
    ? ANNOUNCEMENT_MARQUEE_NORMAL_PRIORITY
    : ANNOUNCEMENT_MARQUEE_HIGH_PRIORITY;
}
