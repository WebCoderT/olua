import { createHash, randomUUID } from "node:crypto";

/**
 * 全站数据库行 id 的唯一生成口径（2026-12-27 起统一为 UUID v4）。
 *
 * 所有「服务端分配 id」的表都走这里（`TEXT PRIMARY KEY`，36 位带连字符的 UUID）：
 * - 不再用 `Date.now()` 当 id（同一毫秒会撞、肉眼像时间戳）；
 * - 不再给业务表拼前缀 / 自增号（`g_xxx`、`p_xxx`、`mc_xxx`、`mail_xxx`、`max(id)+1` 都是旧口径）；
 * - 与账号 / 角色 / 审计 / 邮件等已有 UUID 主键保持同一种形状。
 *
 * 配置表里原来的业务编号（地图 `"930"`、技能 `"1000"`、物品 `"good_00001"` 等）不在此列：
 * 它们是被资源目录 / 快照 / 存档引用的业务编码（`code`），不是行 id。
 */
export function newId(): string {
  return randomUUID();
}

/**
 * 存量配置行迁到 UUID 主键时用的**稳定** UUID（按「域 + 业务编号」派生，不是随机数）。
 *
 * 为什么不用 `newId()`：各台机器的本地库各自迁移一遍，随机 UUID 会让同一条配置在不同机器上
 * 拿到不同 id，导出 `config-sync.sql` 时整段都是假 diff。派生出来的 id 形状与 `randomUUID()`
 * 完全一致（v4 形状），但「同一个域 + 同一个编号 = 同一个 id」，迁移结果处处相同。
 * 只给一次性迁移用；新行一律 `newId()`。
 */
export function stableIdOf(scope: string, key: string): string {
  const hex = createHash("sha1").update(`olua:${scope}:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
