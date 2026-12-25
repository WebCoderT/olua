/**
 * 玩家互见外观 / 朝向同步守点（tools/test-player-sync-appearance.ts，issue #1978）
 *
 * 钉的是「协议与接线」而不是数值（表现效果归人眼看，见 cocos 渲染纪律）：
 * 一、协议三端同形：RealtimePlayerAppearance 的 ti/rk/ne/st、条目 d、上报 dir 在
 *     服务端协议与客户端 CombatChannel 两侧都在；
 * 二、朝向白名单与服务端 8 向枚举逐一同形（坏值不广播）；
 * 三、服务端接线：readAppearance 读齐四件套（状态走 snapshotOf）、toEntry 带 d、
 *     转向进增量判据、外观键含全部外显；
 * 四、客户端接线：上报带 facing、远端视图广播方向优先于差量、名牌 / 军衔 / 特效走
 *     共享件（mountTitleShow / StatusEffectLayer），主角与远端同一份代码；
 * 五、共享件真实存在且被两侧消费（StatusManager 收敛到 StatusEffectLayer，不再自带装配）。
 *
 * 改守点必须反证：`git stash` 后跑应打红（或 `git show master:文件` 还原对照）。
 * 跑法：node --experimental-strip-types --no-warnings tools/test-player-sync-appearance.ts
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";

const repo = path.resolve(import.meta.dirname, "..");
let passed = 0;

function check(condition: boolean, label: string, extra?: string) {
  assert.ok(condition, extra ? `${label}（实际：${extra}）` : label);
  passed += 1;
}

function read(rel: string): string {
  return fs.readFileSync(path.join(repo, rel), "utf8");
}

//#region 一、协议三端同形

const protocol = read("server/src/modules/realtime/realtime.protocol.ts");
const channel = read("client/assets/ui/utils/net/CombatChannel.ts");

for (const field of ["ti", "rk", "ne", "st"]) {
  check(
    protocol.includes(`RealtimePlayerAppearance`) && new RegExp(`\\n  ${field}:`).test(protocol.slice(protocol.indexOf("RealtimePlayerAppearance"))),
    `服务端外观协议带缩写 ${field}（#1978）`,
  );
  check(
    new RegExp(`\\n  ${field}:`).test(channel.slice(channel.indexOf("export interface PlayerAppearance"))),
    `客户端外观协议带缩写 ${field}（#1978）`,
  );
}
check(/\n  d: string;/.test(protocol.slice(protocol.indexOf("export interface RealtimePlayerEntry"))), "服务端条目带朝向缩写 d");
check(/\n  d: string;/.test(channel.slice(channel.indexOf("export interface PlayerEntry"))), "客户端条目带朝向缩写 d");
check(protocol.includes("dir?: string;"), "服务端 pos 上报帧带 dir（可选，旧客户端兼容）");
check(channel.includes(`dir = ""`), "客户端 sendPosition 带 dir 缺省参数");

//#endregion

//#region 二、朝向白名单与客户端枚举同形

const presence = read("server/src/modules/realtime/player-presence.service.ts");
const animation = read("client/assets/types/animation.ts");

const whitelistMatch = presence.match(/PLAYER_DIRECTIONS[^=]*= \[([^\]]*)\]/);
assert.ok(whitelistMatch, "服务端朝向白名单存在");
const whitelist = (whitelistMatch[1].match(/"([a-z_]+)"/g) ?? []).map((item) => item.slice(1, -1));
const enumBlock = animation.slice(animation.indexOf("export enum DIRECTION"), animation.indexOf("export enum ACTION"));
const enumValues = (enumBlock.match(/= "([a-z_]+)"/g) ?? []).map((item) => item.slice(3, -1));
check(whitelist.length === 8, "白名单正好 8 向", String(whitelist.length));
check(
  JSON.stringify(whitelist) === JSON.stringify(enumValues),
  "白名单与客户端 DIRECTION 枚举逐一同形",
  `${JSON.stringify(whitelist)} vs ${JSON.stringify(enumValues)}`,
);
check(presence.includes("PLAYER_DIRECTIONS.includes(dir)"), "白名单校验真的被 sanitizeDir 用上");

//#endregion

//#region 三、服务端接线

check(presence.includes("this.roleStatuses.snapshotOf"), "状态清单走 RoleStatusService.snapshotOf（含贵族虚拟状态口径）");
check(presence.includes("data.nobleEffect"), "贵族特效从 RoleDto 注入的 data.nobleEffect 读（与 HTTP 详情同源）");
check(presence.includes("data.titleWorn") && presence.includes('data.rank'), "佩戴称号 / 军衔从存档读");
check(presence.includes("d: entry.dir"), "广播条目原样转发上报朝向");
check(presence.includes("entry.dir !== entry.sentDir"), "朝向变化进增量判据（站着转身也广播）");
// 模板串里的 `${...}` 不能直接写进本守点的字符串（会被当插值求值），用拼接拼出源码字面量
const keyNeedle = "$" + "{appearance.ti}|$" + "{appearance.rk}";
check(presence.includes(keyNeedle) && appearanceKeyHasExtras(presence), "外观比较键含 ti / rk / ne / st（换外显即广播）");
check(presence.includes("st: [...entry.appearance.st]"), "广播前复制状态数组（别让广播对象跟着在场表变）");

function appearanceKeyHasExtras(source: string): boolean {
  const start = source.indexOf("private appearanceKey");
  const returnAt = source.indexOf("return", start);
  // 取整条 return 语句（到分号为止）：模板串里的 `${...}` 会把「找第一个 }」的切法切歪
  const line = source.slice(returnAt, source.indexOf(";", returnAt) + 1);
  return line.includes("appearance.st.join") && line.includes("${noble}");
}

//#endregion

//#region 四、客户端接线

const game = read("client/assets/ui/Game.ts");
check(game.includes("this.roleDisplay?.facing ?? "), "上报帧带主角当前朝向（facing）");

const other = read("client/assets/ui/core/OtherPlayerManager.ts");
check(other.includes("view.netDir"), "远端视图存广播朝向");
check(other.includes('const direction = view.netDir as DIRECTION;'), "广播方向优先于位移差量");
check(other.includes("new StatusEffectLayer(node"), "远端视图挂 StatusEffectLayer（与主角同一份装配）");
check(other.includes("view.effects.tick()"), "每帧驱动特效跟随");
check(other.includes("view.effects.destroyAll()"), "远端玩家离场摘掉身上特效（特效层不在宿主下）");
check(other.includes("GameUiHelper.mountTitleShow"), "名牌装配走共享件");
check(other.includes("GameUiHelper.getRankHeadText"), "军衔红字走共享文案");
check(other.includes("MAX_REMOTE_EFFECTS"), "单视图特效挂载数封顶（护栏）");
check(other.includes("config?.effect ?? null"), "状态特效按 id 查配置（与主角 applyFromServer 同源）");

//#endregion

//#region 五、共享件真实存在且被两侧消费

const layer = read("client/assets/ui/core/StatusEffectLayer.ts");
for (const method of ["apply(", "tick()", "destroyAll()", "setOwner(", "setFacingProvider("]) {
  check(layer.includes(method), `StatusEffectLayer 带 ${method}`);
}
check(layer.includes("JSON.stringify(record) === JSON.stringify(this.recordOf(slot))"), "同记录复用在播特效（不闪）");
check(layer.includes("loadFramesForEffect"), "特效装载走 AnimationHelper.loadFramesForEffect（唯一入口）");

const manager = read("client/assets/ui/core/StatusManager.ts");
check(!manager.includes("private static effectNodes"), "StatusManager 不再自带特效装配（收敛到共享层）");
check(manager.includes("this.layer.apply(this.NOBLE_SLOT, record)"), "贵族常驻特效走共享层");
check(manager.includes("this.layer.apply(statusId, config.effect ?? null)"), "状态特效走共享层");

const growthParts = read("client/assets/ui/helpers/parts/growth-parts.ts");
check(growthParts.includes("export function mountTitleShow"), "mountTitleShow 是导出的共享件");
check(growthParts.includes("export const TITLE_SHOW"), "TITLE_SHOW 常量随共享件走");

const roleDisplay = read("client/assets/ui/components/role/RoleDisplay.ts");
// #2178：主角经 headHost() 取宿主（兼容 role_head 容器/平铺根节点两种 prefab 结构），
// 仍走同一份共享件 mountTitleShow —— 断言改为「调用共享件 + 经 headHost 适配」，不钉死变量名。
check(/GameUiHelper\.mountTitleShow\(head, role\.titleWorn\)/.test(roleDisplay) && roleDisplay.includes("this.headHost()"),
  "主角名牌也走共享件（与远端同一份代码，#2178 经 headHost 适配）");
check(!roleDisplay.includes("const TITLE_SHOW"), "RoleDisplay 本地副本已删（共享件是唯一来源）");

//#endregion

//#region 六、动作表现补全（#1981）：时间戳对齐 / 去抖 / 步频 / 死亡复活受击

check(presence.includes("ts: action.ts ?? Date.now()"), "动作时间戳在 recordAction 盖服务端钟（结算路径不传）");
check(presence.includes("movingStreak >= 2") && presence.includes("movingOut"), "走站去抖在服务端：连续 2 拍才翻转对外 mv（客户端零改动）");
check(presence.includes("mv: entry.movingOut"), "广播条目发的是去抖后的对外值");
// #2391：动作速度改为全局 speed_settings（快照 speedSettings 段），互见帧不再转发存档 speedRate
check(!presence.includes("function speedRateOf") && !/appearance\.sr\b/.test(presence), "速度倍率 sr 已下线（不再转发存档 data.speedRate，走全局 speed_settings）");
check(!/RealtimePlayerAppearance[\s\S]*?\n  sr\?:/.test(protocol), "服务端互见外观协议不再有 sr 字段（#2391）");

check(
  channel.includes("ts?: number;") && !channel.includes("sr?: Record<string, number>;"),
  "客户端帧类型带 ts、不再带 sr（#2391 下线，速度走全局配置）",
);

check(other.includes("MAX_ACTION_DELAY_MS"), "动作事件延迟播放有上限（迟到不补播）");
check(
  other.includes("action.ts + networkConfig.realtime.interpolation.renderDelay - ServerClock.now()"),
  "出手动画按「施法时刻 + 渲染延迟」对齐位置插值时间轴",
);
check(other.includes("setTimeout") && other.includes("isValid(view.node)"), "延迟播放前复查视图仍在场（离场不演）");
check(!other.includes("sanitizeSpeedRate") && other.includes("speedSettings.roleSpeedRate"), "远端步频共用全局 speed_settings.roleSpeedRate（互见帧不再带 sr，两端同步）");
check(other.includes("view.dead = true") && other.includes("view.appearance.die("), "hp 跨 0 播死亡（停最后一帧）");
check(other.includes("view.appearance.revive()"), "血量回正复活起身");
check(other.includes("static playInjuredFor(") && other.includes("view.dead) return;"), "远端受击入口存在且死亡期间不播");

const monsterManager = read("client/assets/ui/core/MonsterManager.ts");
check(monsterManager.includes("onOtherPlayerHit"), "别人挨打经钩子路由（不走直调，避免与 OtherPlayerManager 环形 import）");
check(game.includes("MonsterManager.onOtherPlayerHit = (accountId) => OtherPlayerManager.playInjuredFor(accountId)"), "组合根把受击钩子接到互见视图");

//#endregion

console.log(`PASS test-player-sync-appearance.ts（${passed} checks）`);
