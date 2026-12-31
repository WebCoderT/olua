import { getText } from "./texts";

/**
 * 公告跑马灯的滚动参数（#1955）
 *
 * ## 口径
 * - 一条播放指令 = 文字从视口右缘外滚到左缘外 = 一遍；滚完即隐藏（用户定「滚一遍就停」）；
 * - 滚动距离与时长由 **prefab 里的视口宽度 / 文字宽度** 现算，不写死像素和秒数；
 * - 这里只放纯函数，不碰 cc / 网络 / 存储 —— 进沙箱单测（test-announcement-marquee.cjs）。
 *
 * ## 为什么布局不放这里
 * 条高 / 颜色 / 字号 / 标签位置是静态外观，全烘在 `AnnouncementMarquee.prefab`（#1810）。
 * 本文件只管「怎么滚」这个**运行时行为**：横向速度、离场留白、起点/终点/时长的算法。
 */
export const announcementMarquee = {
  /** 横向滚速（像素/秒）：1920 宽的视口约 17 秒一遍，慢到能读完一整句公告 */
  speedPxPerSec: 112,
  /** 文字完全离开视口后额外多走的留白（像素），避免贴着边缘戛然而止 */
  edgeGap: 24,
};

/**
 * 跑马灯优先级（服务端按播放指令来源判定并随帧下发，客户端零决策）
 *
 * - `high`：公告列表配置的手动 / 定时公告，可打断正在滚动的；
 * - `normal`：物品获取播报，正在滚动时直接丢弃（不排队），滚完后新到的帧才播。
 */
export type AnnouncementMarqueePriority = "high" | "normal";

/** 一条跑马灯的滚动计划（组件拿到后只管 tween，不再做任何决策） */
export interface AnnouncementMarqueePlan {
  /** 文字节点起点 x（视口右缘外，相对视口中心） */
  startX: number;
  /** 文字节点终点 x（视口左缘外，相对视口中心） */
  endX: number;
  /** 滚一遍的时长（秒） */
  durationSec: number;
}

/**
 * 现算一遍滚动的计划。
 *
 * 起点 = 视口半宽 + 文字半宽 + 留白（整段文字在右缘外待发）；
 * 终点 = 它的相反数（整段文字从左缘外退场）；
 * 时长 = 距离 / 速度。宽度非法（prefab 缺件 / 文字还没排版）时返回 null，
 * 让组件丢弃这一帧而不摆一条空跑马灯——客户端不为此写任何兜底存储。
 */
export function planAnnouncementMarquee(
  viewportWidth: number,
  textWidth: number,
  speedPxPerSec: number = announcementMarquee.speedPxPerSec,
): AnnouncementMarqueePlan | null {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return null;
  if (!Number.isFinite(textWidth) || textWidth <= 0) return null;
  if (!Number.isFinite(speedPxPerSec) || speedPxPerSec <= 0) return null;
  const edge = viewportWidth / 2 + textWidth / 2 + announcementMarquee.edgeGap;
  return {
    startX: edge,
    endX: -edge,
    durationSec: (2 * edge) / speedPxPerSec,
  };
}

/**
 * 估算一行文本在给定字号下的像素宽度（组件据此把 Label 撑到能完整显示整段公告）。
 *
 * 中文 / 全角按一个字宽算，ASCII 按 0.55 字宽算（Arial 的实测近似），
 * 上下限各留 1 个字宽。服务端已经把正文换行压成空格，这里收到的必是单行。
 */
export function marqueeTextWidth(text: string, glyphPx: number): number {
  if (!Number.isFinite(glyphPx) || glyphPx <= 0) return 0;
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) > 255 ? 1 : 0.55;
  }
  return Math.max(glyphPx, units * glyphPx + glyphPx);
}

/**
 * 公告（玩家侧展示）
 *
 * 职责边界：本文件只把「服务端拉回来的公告」变成**界面可以直接渲染的数据** ——
 * 排序、级别标签、时间窗文案、未读标记。拉取在 ui 层（ui/components/dialogs/Announcement*），
 * 已读记录在 ui/core/AnnouncementReadStore，这里既不碰网络也不碰存储。
 *
 * 为什么不直接把服务端字段丢给界面：「重要在前」「什么算未读」都是**展示口径**，
 * 服务端不关心；收敛到这里才能进沙箱单测（见 client/tools/test-announcement.cjs）。
 *
 * 输入的字段口径与公共接口 `GET /announcements/active` 一致（只有展示需要的那些，
 * 没有 enabled / 发布人 / 内部时间戳）。这里刻意用**结构类型**声明而不是 import
 * ui/utils/net 的生成模型：configs 不依赖 ui 层（见 configs 目录约定）。
 */
export interface AnnouncementInput {
  id: string;
  title: string;
  content: string;
  /** 级别：important 重要 / 其余按普通处理（服务端当前只有 normal / important 两档） */
  level: string;
  /** 生效开始时间（毫秒）；null = 立即生效 */
  startsAt: number | null;
  /** 生效结束时间（毫秒，不含）；null = 不设截止 */
  endsAt: number | null;
}

/** 重要级别（服务端 configs/announcement 同口径；客户端只用来分流展示） */
export const announcementImportantLevel = "important";

/** 界面渲染用的公告 */
export interface AnnouncementView {
  id: string;
  title: string;
  content: string;
  level: string;
  /** 级别标签的文案 key（取文案见 configs/texts，配色见 layout 的 levelColors） */
  levelTextKey: string;
  /** 时间窗的人读文案（模板已填好） */
  timeText: string;
  /** 相对**本地已读记录**是否未读 */
  unread: boolean;
}

/** 是否是重要公告（登录页提醒只摊开这一类） */
export function isImportant(level: string): boolean {
  return level === announcementImportantLevel;
}

/**
 * 级别标签的文案 key
 *
 * 只给「重要」单独一条文案，其余（含服务端以后新加的级别）一律按普通渲染：
 * 级别是运营侧的口径，客户端多一档就多一处要同步的样式，宁可回落也不自己发明。
 */
export function getAnnouncementLevelTextKey(level: string): string {
  return isImportant(level) ? "label_announcement_level_important" : "label_announcement_level_normal";
}

/**
 * 排序：重要在前，同级保持服务端给的相对次序
 *
 * 服务端的 `listActive` 已经是「重要在前 + 发布时间倒序」——但**发布时间不在公共接口的字段里**，
 * 客户端只有生效时间窗。拿时间窗当排序键会得到一套自造的、与运营预期不一致的顺序
 * （「立即生效」的那条按字面比谁都早），所以这里不自造口径，只做级别分层，
 * 同级用原始下标兜底 → 同一份输入永远同一个顺序（不依赖 Array.sort 的稳定性）。
 */
export function sortAnnouncements<T extends AnnouncementInput>(list: readonly T[]): T[] {
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => levelRank(a.item.level) - levelRank(b.item.level) || a.index - b.index)
    .map((entry) => entry.item);
}

/** 分层用：重要 0 / 普通 1 */
function levelRank(level: string): number {
  return isImportant(level) ? 0 : 1;
}

/**
 * 组装渲染数据（排序 + 级别标签 + 时间窗文案 + 未读标记）
 *
 * @param list 服务端返回的生效中公告
 * @param readIds 本地已读的公告 id（见 ui/core/AnnouncementReadStore）
 */
export function buildAnnouncementViews(list: readonly AnnouncementInput[], readIds: readonly string[]): AnnouncementView[] {
  const read = new Set<string>(readIds);
  return sortAnnouncements(list).map((item) => ({
    id: item.id,
    title: item.title,
    content: item.content,
    level: item.level,
    levelTextKey: getAnnouncementLevelTextKey(item.level),
    timeText: formatAnnouncementWindow(item.startsAt, item.endsAt),
    unread: !read.has(item.id),
  }));
}

/** 登录页提醒要摊开的那几条：只取重要公告（顺序沿用 buildAnnouncementViews 的结果） */
export function pickNoticeAnnouncements(views: readonly AnnouncementView[]): AnnouncementView[] {
  return views.filter((view) => isImportant(view.level));
}

/** 未读条数（入口小红点与公告板标题用同一个口径） */
export function countUnread(views: readonly AnnouncementView[]): number {
  let count = 0;
  views.forEach((view) => {
    if (view.unread) count += 1;
  });
  return count;
}

/**
 * 时间窗的人读文案（`开始 → 结束`）
 *
 * 两个 null 分别代表「立即生效」与「不设截止」—— 服务端就是这么表达的（见公告表的两个可空列），
 * 客户端不把 null 折算成某个具体时间，否则「长期有效」会被显示成某天到期。
 */
export function formatAnnouncementWindow(startsAt: number | null, endsAt: number | null): string {
  const from = startsAt === null ? getText("label_announcement_immediate") : formatAnnouncementTime(startsAt);
  const to = endsAt === null ? getText("label_announcement_longterm") : formatAnnouncementTime(endsAt);
  return getText("label_announcement_window", { from, to });
}

/**
 * 时间点文本（本地时区的 MM-DD HH:mm）
 *
 * 不显示年份：公告都是「当下正在生效」的，跨年的公告在游戏里没有可读性收益，
 * 多两个数字反而挤掉标题的位置。
 */
export function formatAnnouncementTime(ms: number): string {
  const date = new Date(ms);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}
