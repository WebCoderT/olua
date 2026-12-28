#!/usr/bin/env node
/**
 * 切图保活守点（2026-12-16）：换地图重载 Game 场景时不断开 WS，状态不被服务端误清
 *
 * 现场：切图走 map-transition.applyMapChange → SceneManager.loadScene("Game") → Loading → Game。
 * 旧 Game 场景 onDestroy 调 RealtimeClient.stop() → socket.close → 服务端 socket close 处理器
 * clearStatusesOf（离线不保留 buff）→ role_status 行被删 → 重连后状态图标 / 属性加成全丢。
 * 切图只是换地图，不该丢状态：MapTransition 置保活标记、Game.onDestroy 消费并跳过 stop()，
 * socket 跨场景存活，新场景 start() 幂等复用 + GameMap 主动 worldJoin 换图。
 *
 * 守四件事（结构断言，不锁数值）：
 * 1. RealtimeClient 有 keepAliveOnSceneReload / consumeKeepAlive（置位 + 一次性消费 + TTL）；
 * 2. MapTransition.applyMapChange 在 loadScene("Game") 前置位；
 * 3. Game.onDestroy 里 stop() 被保活分支包住（命中跳过、非切图仍 stop）；
 * 4. 反证：删任一环 → 判红。
 *
 * 用法：node client/tools/test-map-keepalive.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const clientSrc = read("assets/ui/utils/net/RealtimeClient.ts");
const transSrc = strip(read("assets/ui/core/storage/map-transition.ts"));
const gameSrc = strip(read("assets/ui/Game.ts"));

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

function main() {
  console.log("— 一、RealtimeClient 保活标记 API —");
  check(/static keepAliveOnSceneReload\(\)/.test(clientSrc), "有 keepAliveOnSceneReload 置位方法");
  check(/static consumeKeepAlive\(\): boolean/.test(clientSrc), "有 consumeKeepAlive 一次性消费方法");
  check(/KEEP_ALIVE_TTL_MS/.test(clientSrc) && /keepAliveUntil\s*=\s*Date\.now\(\) \+/.test(clientSrc), "标记带 TTL（防残留）");
  check(/this\.keepAliveUntil = 0;\s*return fresh/.test(strip(clientSrc)), "消费后清零（一次性）");

  console.log("— 二、切图路径置位 —");
  check(/import RealtimeClient from .*RealtimeClient/.test(transSrc), "map-transition 引入 RealtimeClient");
  const applyChange = transSrc.slice(transSrc.indexOf("applyMapChange("), transSrc.indexOf("consumeLanding()"));
  const keepIdx = applyChange.indexOf("keepAliveOnSceneReload()");
  const loadIdx = applyChange.indexOf('loadScene("Game")');
  check(keepIdx >= 0, "applyMapChange 调 keepAliveOnSceneReload()");
  check(keepIdx >= 0 && loadIdx >= 0 && keepIdx < loadIdx, "置位在 loadScene(\"Game\") 之前");

  console.log("— 三、onDestroy 消费并跳过 stop —");
  check(/consumeKeepAlive\(\)/.test(gameSrc), "Game.onDestroy 调 consumeKeepAlive()");
  // stop() 必须落在 if (consumeKeepAlive()) 的 else 分支里（命中跳过、非切图仍停）
  const keepIf = gameSrc.indexOf("if (RealtimeClient.consumeKeepAlive())");
  const elseStop = gameSrc.indexOf("} else {", keepIf);
  const stopAfter = gameSrc.indexOf("RealtimeClient.stop()", keepIf);
  check(keepIf >= 0 && elseStop > keepIf && stopAfter > elseStop, "stop() 在 else 分支（非切图才断）");

  console.log("— 四、反证 —");
  // 反证 A：把全部置位行删掉（applyMapChange 与 relocateByServer 两处）→ 二段判红
  {
    const bad = transSrc.replace(/RealtimeClient\.keepAliveOnSceneReload\(\);/g, "");
    const badApply = bad.slice(bad.indexOf("applyMapChange("), bad.indexOf("consumeLanding()"));
    check(!/keepAliveOnSceneReload\(\)/.test(badApply), "反证 A：删置位 → 判红");
  }
  // 反证 B：把 stop() 移出 else（无条件 stop）→ 三段判红
  {
    const bad = gameSrc.replace(
      /if \(RealtimeClient\.consumeKeepAlive\(\)\) \{[\s\S]*?\} else \{\s*RealtimeClient\.stop\(\);\s*\}/,
      "RealtimeClient.stop();",
    );
    const badKeepIf = bad.indexOf("if (RealtimeClient.consumeKeepAlive())");
    check(badKeepIf < 0 || !/} else {[\s\S]*RealtimeClient\.stop\(\)/.test(bad), "反证 B：无条件 stop → 判红");
  }
  // 反证 C：消费不清零（标记残留）→ 一段判红
  {
    const bad = strip(clientSrc).replace(/this\.keepAliveUntil = 0;\s*return fresh;/, "return fresh;");
    check(!/this\.keepAliveUntil = 0;\s*return fresh/.test(bad), "反证 C：不清零 → 判红");
  }

  if (failures === 0) console.log("\nPASS：切图保活（置位 / 消费 / 跳过 stop / 反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
