#!/usr/bin/env node
/**
 * 移动脚步音的循环停不下来的回归单测（#1631）
 *
 * 现场：挂机 / 打怪时被怪打死，脚步循环音卡住一直响，复活后恢复。
 * 三个成因都在「停止」这条路上，所以这里锁的是**状态机形状**（不锁数值、不锁时长）：
 *
 * 1. `SoundManager.stopLoop` 必须：① 先递增代际、② 只在真的在播时 `stop()`、
 *    ③ **不置空 clip**（否则每次起停都重建 player，且 `stop()` 会打断还没落地的 `play()`，
 *    引擎随后在下一次点击补播一个再没人停得掉的循环元素）。登录曲那条路仍要清 clip。
 * 2. `SoundManager.startLoop` 必须在 `await` **之前**取代际号、**之后**核对 ——
 *    否则「起播还没落地就被停」时续体会把循环重新拉起来。
 * 3. `Game.tickMoveSound` 必须：死亡立刻硬停（不走宽限）、站立走宽限、
 *    并且每帧兜底「没在动却在响就停」；停止幂等。
 *
 * 改这里必须跟着改代码注释里的账（`MOVE_LOOP_STOP_GRACE_MS` 为什么存在）。
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (passMessage) => {
  if (failures > 0) {
    console.log(`${passMessage} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(passMessage);
};

/**
 * 取一个方法的方法体（按大括号配对，字符串与注释先抹掉）
 *
 * 不能直接拿「文件里有没有这句话」当断言：同一句话在类注释 / 别的途径里出现会假绿。
 * 这里从签名处起找到第一个 `{`，配平到对应的 `}`。
 */
function bodyOf(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const open = src.indexOf("{", at + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
}

/** 抹掉注释与字符串，避免「注释里写了这句」也算过 */
function codeOnly(body) {
  return body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/`[^`]*`/g, '""')
    .replace(/"[^"\n]*"/g, '""');
}

/** 某个串在方法体里的下标（-1 = 没有），传入的 body 已去注释 */
const at = (body, needle) => body.indexOf(needle);

function main() {
  const soundSrc = read("assets/ui/core/SoundManager.ts");
  const gameSrc = read("assets/ui/Game.ts");

  //#region SoundManager：循环音的停止与起播
  const stopLoop = bodyOf(soundSrc, "static stopLoop()");
  const startLoop = bodyOf(soundSrc, "static async startLoop(key: string)");
  const stopMusic = bodyOf(soundSrc, "static stopMusic()");
  const isLoopPlaying = bodyOf(soundSrc, "static isLoopPlaying()");
  const stopLoopCode = codeOnly(stopLoop);
  const startLoopCode = codeOnly(startLoop);

  check("SoundManager 有 stopLoop 方法", !!stopLoop);
  check("SoundManager 有 startLoop 方法", !!startLoop);
  check("SoundManager 有 isLoopPlaying（调用方拿它做兜底）", /return\s+!!this\.loop\?\.playing/.test(codeOnly(isLoopPlaying)));

  // ① 代际号：stop 时递增，且在 stop 之前（先作废 in-flight 起播，再停）
  check("stopLoop 递增代际号", stopLoopCode.includes("this.loopGeneration++"));
  const genAt = at(stopLoopCode, "this.loopGeneration++");
  const stopAt = at(stopLoopCode, "this.loop.stop()");
  check("stopLoop 先递增代际号再 stop（顺序不能反）", genAt >= 0 && stopAt > genAt, `gen=${genAt} stop=${stopAt}`);
  check("stopLoop 清 loopKey（防重入）", at(stopLoopCode, "this.loopKey = null") >= 0);
  check(
    "stopLoop 先清状态再停声音（中途抛异常也不会留下「键还在」的脏状态）",
    at(stopLoopCode, "this.loopKey = null") < stopAt,
  );

  // ② 只在真的在播时 stop：不许出现裸的 this.loop.stop()
  check("stopLoop 只在 playing 时 stop（不打断未落地的 play）", /if\s*\(this\.loop\.playing\)\s*\{/.test(stopLoopCode));
  const stopCalls = (stopLoopCode.match(/this\.loop\.stop\(\)/g) || []).length;
  check("stopLoop 里没有第二处裸 stop()", stopCalls === 1, `出现 ${stopCalls} 次`);

  // ③ 正常停止保留 clip（起停走 pause/play 快路径）；只有「起播还没落地」才清
  check(
    "stopLoop 只在「起播还没落地」时清 clip",
    /if \(pending && this\.loop\.clip\) this\.loop\.clip = null/.test(stopLoopCode),
  );
  check(
    "stopLoop 用局部 pending 快照（先落标记再判断，不会被中途改写）",
    /const pending = this\.loopPending;/.test(stopLoopCode) && /this\.loopPending = false;/.test(stopLoopCode),
  );
  check("stopMusic 仍清 music.clip（6MB 登录曲不留常驻内存）", /this\.music\.clip\s*=\s*null/.test(codeOnly(stopMusic)));

  // ④ 起播：await 之前取号、之后核对
  const takeGen = at(startLoopCode, "const generation = ++this.loopGeneration");
  const firstAwait = at(startLoopCode, "await ");
  const verifyGen = at(startLoopCode, "generation !== this.loopGeneration");
  check("startLoop 在 await 之前取代际号", takeGen >= 0 && firstAwait > takeGen, `gen=${takeGen} await=${firstAwait}`);
  check("startLoop 在 await 之后核对代际号", verifyGen > firstAwait, `await=${firstAwait} verify=${verifyGen}`);
  check(
    "startLoop 的核对必须早于 clip/play（作废要真的拦住起播）",
    verifyGen < at(startLoopCode, "this.loop.clip = clip"),
  );
  // ⑤ 起播落地前要立 loopPending（stopLoop 靠它决定「清 clip 作废加载」）
  check(
    "startLoop 在 play() 之后立 loopPending（未落地窗口的标记）",
    at(startLoopCode, "this.loopPending = true") > at(startLoopCode, "this.loop.play()"),
  );
  //#endregion

  //#region Game：脚步音状态机
  const tick = bodyOf(gameSrc, "private tickMoveSound()");
  const stopMove = bodyOf(gameSrc, "private stopMoveSound()");
  const tickCode = codeOnly(tick);
  const stopMoveCode = codeOnly(stopMove);

  check("Game 有 tickMoveSound", !!tick);
  check("Game 有 stopMoveSound（幂等停止的唯一出口）", !!stopMove);

  // 死亡立刻硬停：!alive 分支里直接走停止，且这一支在宽限判断之前
  check("tickMoveSound 区分「活着」与「在移动」", /const alive = [^;]*isDead\(\)/.test(tickCode));
  check("tickMoveSound 死亡立即停（不走宽限）", /if\s*\(!alive\)\s*\{\s*this\.stopMoveSound\(\);\s*return;/.test(tickCode.replace(/\s+/g, " ")));
  const deadStopAt = at(tickCode, "if (!alive)");
  const graceAt = at(tickCode, "MOVE_LOOP_STOP_GRACE_MS");
  check("死亡分支必须早于宽限判断（否则要等宽限才静音）", deadStopAt >= 0 && graceAt > deadStopAt, `dead=${deadStopAt} grace=${graceAt}`);

  // 站立宽限：常量有定义、tick 里用它判时间
  check("有 MOVE_LOOP_STOP_GRACE_MS 常量", /const MOVE_LOOP_STOP_GRACE_MS = \d+/.test(gameSrc));
  check("站立停走宽限（不在状态翻转点硬停）", at(tickCode, "this.moveSoundIdleSince") >= 0 && /Date\.now\(\) - this\.moveSoundIdleSince < MOVE_LOOP_STOP_GRACE_MS/.test(tickCode));

  // 每帧兜底：没在动却在响 → 停（漏掉的停止最多活一个宽限周期）
  check(
    "tickMoveSound 站立分支把「循环还在响」也算成有事要收尾",
    /!this\.moveLoopRunning && !SoundManager\.isLoopPlaying\(\)/.test(tickCode),
  );
  check(
    "tickMoveSound 兜底最终走 stopMoveSound（不是自己拼状态）",
    (tickCode.match(/this\.stopMoveSound\(\)/g) || []).length >= 2,
    `调用 ${(tickCode.match(/this\.stopMoveSound\(\)/g) || []).length} 次`,
  );
  // 宽限期再点一次地面仍要「响一声」：起步标记必须立刻落下，不能被宽限拖住
  check(
    "站立时立刻清 moveSoundMoving（宽限只留给循环音）",
    /this\.moveSoundMoving = false;/.test(tickCode) && at(tickCode, "this.moveSoundMoving = false;") > at(tickCode, "if (!alive)"),
  );

  // 停止幂等：状态干净且循环没响时不重复 stop
  check(
    "stopMoveSound 幂等（有状态或循环还在响才 stopLoop）",
    /hadState \|\| SoundManager\.isLoopPlaying\(\)/.test(stopMoveCode),
  );
  check("stopMoveSound 清掉宽限计时", /this\.moveSoundIdleSince = 0/.test(stopMoveCode));

  // 离开场景走同一出口：不许在 onDestroy 里裸调 SoundManager.stopLoop()
  const onDestroy = bodyOf(gameSrc, "onDestroy()");
  check("onDestroy 走 stopMoveSound（状态与声音一起清）", /this\.stopMoveSound\(\)/.test(codeOnly(onDestroy)));
  check("onDestroy 不再裸调 SoundManager.stopLoop（否则状态机留着脏标记）", !/SoundManager\.stopLoop\(\)/.test(codeOnly(onDestroy)));
  //#endregion

  finish("移动脚步音状态机（#1631）");
}

main();
