#!/usr/bin/env node
/**
 * 进图首帧怪物落场的尖峰必须被摊平，且动画片段按需装，不再一帧全建。
 *
 * 守三点：
 * A. 进图 world 全量快照与 enter 帧只入队，不在收到帧的那一帧直接 spawn 几百只怪；
 * B. Game.update 每帧按与角色的距离优先落场一批（数量走 loadingConfig），
 *    AOI leave / 快照清场 / 换图都要能把还没落场的排队项撤掉，不出现「建了立刻删」；
 * C. 怪物节点首装只有待机片段，走路/攻击/受伤/死亡由 MonsterAI 切动作前按需补装，
 *    不再每只怪一上来 addClip 5 动作 × 8 方向 = 40 个动画状态。
 *
 * 用法：node client/tools/test-monster-spawn-batching.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const slice = (source, start, end) => {
  const from = source.indexOf(start);
  if (from < 0) return "";
  const to = end ? source.indexOf(end, from + start.length) : -1;
  return source.slice(from, to < 0 ? undefined : to);
};

const manager = read("assets/ui/core/MonsterManager.ts");
const ai = read("assets/ui/core/MonsterAI.ts");
const helper = read("assets/ui/helpers/AnimationHelper.ts");
const parts = read("assets/ui/helpers/parts/monster-parts.ts");
// #2294：怪物视图骨架的构造实现收进 prefab 组件载体 PrefabCarrierOps（view-bindings 只做零样式数据接口），MapVisualOps 只做转发
const viewBindings = read("assets/ui/carriers/PrefabCarrierOps.ts");
const game = read("assets/ui/Game.ts");
const loading = read("assets/configs/loading.ts");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

// A. 进图帧只入队
const worldBlock = slice(manager, "static applyWorldState(", "// 场上有、快照里没有");
const enterBlock = slice(manager, "static applyEntityEnter(", "static applyEntityLeave(");
const leaveBlock = slice(manager, "static applyEntityLeave(", "/** 入队");
const resetBlock = slice(manager, "static reset()", "/** 生成一只怪物");
check("world 全量快照不再当帧直接 spawn", !!worldBlock && !/this\.spawn\(/.test(worldBlock));
check("world 全量快照按实例入队", /this\.enqueueSpawn\(/.test(worldBlock));
check("快照里已死的怪撤销排队", /this\.cancelPending\(entry\.instanceId\)/.test(worldBlock));
check("enter 帧也走入队", /this\.enqueueSpawn\(/.test(enterBlock) && !/this\.spawn\(/.test(enterBlock));
check("leave 帧撤销尚未落场的排队项", /this\.cancelPending\(instanceId\)/.test(leaveBlock));
check("换图清场清空待落场队列", /this\.pendingSpawns\.clear\(\)/.test(resetBlock));
check("快照清场也撤销队列里的残留", /Array\.from\(this\.pendingSpawns\.keys\(\)\)/.test(worldBlock + manager));

// B. 每帧限量、按距离优先
const flushBlock = slice(manager, "static flushPendingSpawns(", "/** 按实例 id 摘掉一只怪");
check("提供分帧落场入口", !!flushBlock && /static flushPendingSpawns\(origin: Vec3 \| null\)/.test(flushBlock));
check("单帧落场数量来自配置", /loadingConfig\.monsterSpawnPerFrame/.test(flushBlock));
check("按与角色的距离平方排序", /dxa \* dxa \+ dya \* dya - \(dxb \* dxb \+ dyb \* dyb\)/.test(flushBlock));
check("出队后二次确认未重复落场", /if \(this\.instanceIndex\.has\(item\.instanceId\)\) continue;/.test(flushBlock));
check("配置里有 monsterSpawnPerFrame", /monsterSpawnPerFrame:\s*\d+/.test(loading));
check("Game.update 每帧驱动落场", /MonsterManager\.flushPendingSpawns\(/.test(game));

// C. 动画片段按需装
check("AnimationHelper 提供首装待机的怪物入口", /static useMonsterAnimationPartial\(/.test(helper));
check("AnimationHelper 提供切动作补装入口", /static ensureMonsterAction\(/.test(helper));
check("怪物身体不再整包装片段（#2294 迁到 view-bindings 数据接口）", /useMonsterAnimationPartial\(/.test(viewBindings) && !/useMonsterAnimation\(/.test(viewBindings));
const playActionBlock = slice(ai, "private static playAction(", "/** 取怪物身体里的动画组件");
check("playAction 切动作前补装片段", /this\.ensureActionClips\(node, animate, action\)/.test(playActionBlock));
check("死亡动画第一次播前补装", /this\.ensureActionClips\(node, animate, ACTION\.DIE\)/.test(ai));
check("生成节点时登记动画来源", /MonsterAI\.setAnimationSource\(monsterNode, monster\.out, monster\.speedRate\)/.test(manager));
check("动画来源按节点存弱引用", /animationSources = new WeakMap<Node/.test(ai));
// #2346：prefab 化后 Animation 组件不烘在 prefab 里，createMonsterNode 必须自己补装，
// 且 fail-fast 只能检查 prefab 静态槽，不能检查运行时才补装的 view.animation
const createBlock = slice(manager, "private static createMonsterNode(", "return node;\n  }");
check("prefab 缺件检查只看动画槽 + 头顶完整", /if \(!view \|\| !view\.animationNode \|\| !view\.isHeadComplete\(\)\)/.test(createBlock));
check(
  "createMonsterNode 在动画节点上补装 Animation 组件（首装待机）",
  /AnimationHelper\.useMonsterAnimationPartial\(\s*getAnimationName\(ACTION\.STAND, DIRECTION\.DOWN\),\s*view\.animationNode,\s*monster\.out,\s*monster\.speedRate,\s*\)/.test(createBlock),
  "Animation 组件由 AnimationHelper 运行时补装，prefab 里只有 Sprite，不能用 view.animation 判缺件",
);

if (failures === 0) {
  console.log("\nPASS：怪物分帧落场 + 动画片段按需装载。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
