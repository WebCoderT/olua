/**
 * 物品获取播报的「公告路径」（管理端公告模块配置模板的分类）
 *
 * 每条模板对应一种玩家获取物品的途径；物品编辑页勾上「获取时播报」后，
 * 服务端统一入包算子按本次入账途径取对应模板渲染，写一条播放指令：
 * - 实时进程广播 `announcementMarquee`，全服跑马灯滚一遍；
 * - 同时补一条 `chat` 帧（发送人「系统」），左下角聊天框留一条记录。
 *
 * 与后台手动播放 / 定时播放公告互不影响：它们写的是普通 `source`，
 * 本功能写的是 `GAIN_BROADCAST_SOURCE`，两条路径共用同一张指令表与轮询器。
 */
export const GAIN_BROADCAST_PATHS = [
  { key: "monster_drop", label: "怪物掉落" },
  { key: "gift_pack", label: "开启礼包" },
  { key: "mall", label: "商城购买" },
  { key: "quest", label: "任务奖励" },
  { key: "achievement", label: "成就奖励" },
  { key: "lottery", label: "抽奖" },
  { key: "mail", label: "邮件领取" },
  { key: "admin_grant", label: "运营补发" },
] as const;

export type GainBroadcastPath = (typeof GAIN_BROADCAST_PATHS)[number]["key"];

/** 兜底路径：调用方没标途径时归到「任务奖励」这一通用模板 */
export const GAIN_BROADCAST_FALLBACK_PATH: GainBroadcastPath = "quest";

/** 播放指令表里本功能专用的 `source`（实时进程据此额外发一条系统聊天消息） */
export const GAIN_BROADCAST_SOURCE = "gain_broadcast";

/** 默认模板：运营可在管理端按路径逐条改 */
export const GAIN_BROADCAST_DEFAULT_TEMPLATE = "恭喜{role}通过{way}获取到了{item}×{count}！";

/** 怪物掉落的专用默认模板：{monster} 取掉落账本里记下的怪物名 */
export const GAIN_BROADCAST_MONSTER_DROP_TEMPLATE = "恭喜{role}通过击杀怪物{monster}，获取到了掉落{item}×{count}！";

/** 按途径取默认模板（只有怪物掉落用专用文案，其余七类用通用文案） */
export function gainBroadcastDefaultTemplateOf(path: string): string {
  return path === "monster_drop" ? GAIN_BROADCAST_MONSTER_DROP_TEMPLATE : GAIN_BROADCAST_DEFAULT_TEMPLATE;
}

/** 模板支持的占位符（服务端只替换这五个，其余原样保留；{monster} 仅怪物掉落途径有值） */
export const GAIN_BROADCAST_PLACEHOLDERS = ["{role}", "{way}", "{item}", "{count}", "{monster}"] as const;

const PATH_LABELS: Record<string, string> = Object.fromEntries(GAIN_BROADCAST_PATHS.map((p) => [p.key, p.label]));

export function isGainBroadcastPath(value: unknown): value is GainBroadcastPath {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PATH_LABELS, value);
}

export function gainBroadcastPathLabel(key: string): string {
  return PATH_LABELS[key] ?? key;
}

export interface GainBroadcastTemplateConfig {
  content: string;
  enabled: boolean;
}

/**
 * 一条途径的生效模板：库里没配过时用默认模板且启用（空表是合法状态）。
 * 管理端展示与服务端播报共用这一个兜底，避免「管理端看着有模板、实际不播」。
 */
export function gainBroadcastTemplateConfigOf(
  row: { content: string; enabled: number } | undefined,
  path: string,
): GainBroadcastTemplateConfig {
  return {
    content: row?.content ?? gainBroadcastDefaultTemplateOf(path),
    enabled: row ? row.enabled === 1 : true,
  };
}

/**
 * 行为流水的 `source` → 八类播报途径
 *
 * 服务端统一入包算子 `placeGoodsIntoBag` 的每一个调用方都记了行为流水 source，
 * 这里把同一套 source 翻成模板路径，保证「流水记哪来的，播报就套哪条模板」。
 * 运营补发走邮件领取，由邮件侧显式传 `admin_grant` 覆盖默认的 `mail`。
 */
export function gainBroadcastPathOfSource(source: string): GainBroadcastPath {
  const s = String(source ?? "").trim();
  if (s.startsWith("gift:")) return "gift_pack";
  switch (s) {
    case "pick":
      return "monster_drop";
    case "mall":
      return "mall";
    case "lottery":
      return "lottery";
    case "achievement":
      return "achievement";
    case "mail":
    case "mail-auto":
      return "mail";
    case "admin":
    case "admin_grant":
      return "admin_grant";
    case "quest":
    case "dungeon":
    case "deliver":
      return "quest";
    default:
      return GAIN_BROADCAST_FALLBACK_PATH;
  }
}

/** 模板渲染：只替换约定的五个占位符，缺模板 / 停用时不播 */
export function renderGainBroadcastTemplate(
  template: string,
  vars: { role: string; way: string; item: string; count: number; monster?: string },
): string {
  return template
    .split("{role}").join(vars.role)
    .split("{way}").join(vars.way)
    .split("{item}").join(vars.item)
    .split("{count}").join(String(Math.max(1, Math.floor(vars.count))))
    .split("{monster}").join(vars.monster ?? "");
}
