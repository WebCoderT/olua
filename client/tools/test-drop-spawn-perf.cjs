#!/usr/bin/env node
/**
 * 掉落落场分帧 + 图标帧缓存守点
 *
 * 历史坑：world.drops 全量快照（maxGroundPerMap=1000）与死亡 dropSpawn 一批掉落，
 * 一帧内 forEach(spawnOne) 全建节点（instantiate prefab + 图标 / 光柱加载）→ 肉眼卡顿。
 * 本守点锁住：掉落走 pendingSpawns 队列分帧；图标帧有缓存且并发 load 合并。
 *
 * 断言：
 * 1. loading.ts 有 dropSpawnPerFrame 配置；
 * 2. DropManager 有 pendingSpawns 队列、入队方法、flush 方法，且 applySnapshot / onDropSpawn 走入队；
 * 3. update 里调 flushPendingSpawns，removeDropNode 撤 pending；
 * 4. SpriteResourceOps 有 frameCache + loadingCallbacks 合并并发；
 * 5. 反证：把 applySnapshot 改回 forEach(spawnOne) 必须判红。
 *
 * 用法：node client/tools/test-drop-spawn-perf.cjs
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) return;
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const loading = read("assets/configs/loading.ts");
const drop = read("assets/ui/core/DropManager.ts");
const sprite = read("assets/ui/components/common/SpriteResourceOps.ts");

// 1. 配置
check(/dropSpawnPerFrame:\s*\d+/.test(loading), "loading.ts 有 dropSpawnPerFrame 配置");
check(/loadingConfig\.dropSpawnPerFrame/.test(drop), "DropManager 读取 dropSpawnPerFrame");

// 2. 队列与入队
check(/pendingSpawns = new Map<string, DropSnapshot>\(\)/.test(drop), "DropManager 有 pendingSpawns 队列");
check(/private static enqueueSpawn\(snapshot: DropSnapshot\)/.test(drop), "有 enqueueSpawn 入队方法");
check(/private static flushPendingSpawns\(\)/.test(drop), "有 flushPendingSpawns 消费方法");
check(/drops\.forEach\(\(snapshot\) => this\.enqueueSpawn\(snapshot\)\)/.test(drop), "applySnapshot 走入队");
check(/frame\.drops\.forEach\(\(snapshot\) => this\.enqueueSpawn\(snapshot\)\)/.test(drop), "onDropSpawn 走入队");
// 快照/增量不再直接 forEach(spawnOne)
check(!/drops\.forEach\(\(snapshot\) => this\.spawnOne\(snapshot\)\)/.test(drop), "applySnapshot 不再直接 spawnOne");
check(!/frame\.drops\.forEach\(\(snapshot\) => this\.spawnOne\(snapshot\)\)/.test(drop), "onDropSpawn 不再直接 spawnOne");

// 3. update 消费 + remove 撤队列
check(/this\.flushPendingSpawns\(\);/.test(drop), "update 消费待落场队列");
check(/this\.pendingSpawns\.delete\(dropId\);/.test(drop), "removeDropNode 撤销 pending");

// 4. 图标帧缓存
check(/frameCache = new Map<string, SpriteFrame>\(\)/.test(sprite), "有 frameCache 缓存");
check(/loadingCallbacks = new Map<string, Array<.*SpriteFrame.*>>/.test(sprite), "有并发 load 合并");
check(/const cached = frameCache\.get\(src\)/.test(sprite), "命中缓存直接回调");
check(/frameCache\.set\(src, loaded\)/.test(sprite), "加载成功后写缓存");

// 5. 反证：把 applySnapshot 的入队改回直接 spawnOne 后必须判红
const broken = drop.replace(
  "drops.forEach((snapshot) => this.enqueueSpawn(snapshot));",
  "drops.forEach((snapshot) => this.spawnOne(snapshot));",
);
check(/drops\.forEach\(\(snapshot\) => this\.spawnOne\(snapshot\)\)/.test(broken), "反证：改回直接 spawnOne 后判红");

if (fail > 0) {
  console.error(`掉落落场性能守点：${fail} 项未过`);
  process.exit(1);
}
console.log("掉落落场性能守点：全部通过");
