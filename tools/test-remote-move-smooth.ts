/**
 * 远端移动平滑守点（tools/test-remote-move-smooth.ts，issue #1983）
 *
 * 钉的是「漂移修复的两处机制」：
 * 一、SnapshotInterpolator 真行为（纯函数类，node 沙箱直接跑）：
 *     - 停止不外插（最后一条快照 moving=false 时，渲染时刻跑过它就停在原地——急停过冲根除）；
 *     - 移动中照常外插（丢帧时沿最后一段速度推进，上限 maxExtrapolate）；
 *     - 线性插值主路径不受影响（段中采样位置精确）。
 * 二、自适应上报节拍接线（Game.reportPosition）：移动中 10Hz / 站立 4Hz，
 *     CombatChannel 内部节流 100ms 不与之打架。
 *
 * 改守点必须反证：`git stash` 后跑应打红（或 `git show master:文件` 还原对照）。
 * 跑法：node --experimental-strip-types --no-warnings tools/test-remote-move-smooth.ts
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import SnapshotInterpolator from "../client/assets/ui/core/SnapshotInterpolator.ts";

const repo = path.resolve(import.meta.dirname, "..");
let passed = 0;

function check(condition: boolean, label: string, extra?: string) {
  assert.ok(condition, extra ? `${label}（实际：${extra}）` : label);
  passed += 1;
}

function read(rel: string): string {
  return fs.readFileSync(path.join(repo, rel), "utf8");
}

//#region 一、SnapshotInterpolator 真行为

/** 匀速段构造器：from 出发、速度 v 每秒，第 i 条快照在 from + v·i·span 处 */
function pushLine(interp: SnapshotInterpolator, from: { x: number; y: number }, vx: number, vy: number, t0: number, spanMs: number, count: number, moving: boolean): void {
  for (let i = 0; i < count; i += 1) {
    interp.push(t0 + i * spanMs, from.x + (vx * (i * spanMs)) / 1000, from.y + (vy * (i * spanMs)) / 1000, moving);
  }
}

{
  // 停止不外插（#1983）：最后一条快照 moving=false 且位置越过最后一条移动快照
  // （他在两次上报之间走完最后一段并停下）——渲染时刻跑过它 50ms → 停在 x=20，
  // 绝不沿段速度（10→20 那段的 50px/s）再往前滑。没护栏时这里会外插到 22.5。
  const interp = new SnapshotInterpolator(4, 100);
  pushLine(interp, { x: 0, y: 0 }, 100, 0, 0, 100, 2, true); // 0/100ms，x 0→10
  interp.push(300, 20, 0, false); // 两次上报之间走到 x=20 并停下（唯一一次停位上报）
  const late = interp.sample(350); // 落后最新快照 50ms
  check(late !== null && late.x === 20 && late.y === 0 && !late.moving, "停止后渲染时刻越过最新快照：原地不外插", JSON.stringify(late));
}

{
  // 移动中照常外插：最后一条 moving=true，渲染时刻跑过它 → 沿段速度推进，最多 maxExtrapolate
  const interp = new SnapshotInterpolator(4, 100);
  pushLine(interp, { x: 0, y: 0 }, 100, 0, 0, 100, 3, true); // 100px/s，最后一条 200ms 处 x=20
  const ahead = interp.sample(260); // 越过 60ms
  check(ahead !== null && Math.abs(ahead.x - 26) < 1e-6, "移动中越过最新快照：沿段速度外插", JSON.stringify(ahead));
  const capped = interp.sample(400); // 越过 200ms > 上限 100ms → 夹到 100ms
  check(capped !== null && Math.abs(capped.x - 30) < 1e-6, "外插不超过 maxExtrapolate 上限", JSON.stringify(capped));
}

{
  // 线性插值主路径不受影响：段中采样精确落在直线上
  const interp = new SnapshotInterpolator(4, 100);
  pushLine(interp, { x: 0, y: 0 }, 200, 100, 0, 100, 2, true); // 0→100ms，x 0→20、y 0→10
  const mid = interp.sample(50);
  check(mid !== null && Math.abs(mid.x - 10) < 1e-6 && Math.abs(mid.y - 5) < 1e-6 && mid.moving, "段中线性插值位置精确", JSON.stringify(mid));
}

{
  // 既有护栏不回归：同 t 覆盖（防零长段）、旧帧丢弃（缓冲单调）
  const interp = new SnapshotInterpolator(4, 100);
  interp.push(0, 0, 0, false);
  interp.push(100, 10, 0, true);
  interp.push(100, 12, 0, true); // 同 t 覆盖
  interp.push(50, 99, 99, true); // 比最后一条旧 → 丢弃
  const newest = interp.newest;
  check(newest !== null && newest.x === 12 && newest.t === 100, "同 t 覆盖生效、旧帧丢弃", JSON.stringify(newest));
}

//#endregion

//#region 二、自适应上报节拍接线（#1983）

const game = read("client/assets/ui/Game.ts");
check(game.includes("REPORT_TICK_MOVING = 0.1"), "移动中上报节拍 10Hz 常量（与广播同频）");
check(game.includes("REPORT_TICK_IDLE = 0.25"), "站立上报节拍 4Hz 常量");
check(game.includes("lastReportMoving ? Game.REPORT_TICK_MOVING : Game.REPORT_TICK_IDLE"), "节拍按上一拍的移动标记自适应切换");
check(game.includes("this.lastReportMoving = moving"), "移动标记回写（下一拍据此选节拍）");

const channel = read("client/assets/ui/utils/net/CombatChannel.ts");
check(/POSITION_INTERVAL = 100;/.test(channel), "CombatChannel 内部节流 100ms（不与 10Hz 上报打架）");

const interpolator = read("client/assets/ui/core/SnapshotInterpolator.ts");
check(interpolator.includes("if (!to.moving) return { x: to.x, y: to.y, moving: false }"), "外插分支前有停止护栏（#1983）");
check(interpolator.includes("Math.min(this.maxExtrapolate"), "移动中丢帧的外插行为保留");
check(/\(t: number, x: number, y: number, moving: boolean\)/.test(interpolator), "快照仍携带 moving 标记");

//#endregion

//#region 三、条目级上报时刻 ts（#1985：插值段回到真实上报间隔）

check(channel.includes("ts?: number;"), "客户端 PlayerEntry 带可选 ts（旧服务端兼容回落）");
check(
  channel.indexOf("ts?: number;") < channel.indexOf("  d: string;") &&
  channel.indexOf("ts?: number;") > channel.indexOf("mv: boolean;"),
  "客户端 ts 字段位序在 mv 与 d 之间（protocol-slim 序列敏感比对）",
);
const protocol = read("server/src/modules/realtime/realtime.protocol.ts");
check(/\n  ts: number;/.test(protocol.slice(protocol.indexOf("export interface RealtimePlayerEntry"))), "服务端 RealtimePlayerEntry 带必填 ts");
const presence = read("server/src/modules/realtime/player-presence.service.ts");
check(presence.includes("ts: entry.updatedAt"), "服务端 toEntry 用 updatedAt 盖上报时刻（心跳 / 懒刷新不刷它）");

const other = read("client/assets/ui/core/OtherPlayerManager.ts");
check(other.includes("typeof entry.ts === \"number\" ? entry.ts : t"), "快照时间条目 ts 优先、缺省回落帧级 t（旧服务端老行为）");
check(
  other.includes("this.snapshotTime(entry, t), entry.x, entry.y, entry.mv"),
  "upsert 压缓冲走 snapshotTime",
);
check(
  other.split("positions.push(this.snapshotTime(entry, t)").length === 3,
  "create 与 upsert 两处压缓冲共用同一时间口径",
);

//#endregion

console.log(`PASS test-remote-move-smooth.ts（${passed} checks）`);
