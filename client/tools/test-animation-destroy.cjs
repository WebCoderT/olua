#!/usr/bin/env node
/**
 * 帧动画节点销毁前的「停状态」守点（#560 / #1716）
 *
 * 为什么值得钉：Cocos 3.8.7 里带循环片段的节点 `destroy()` 后，引擎不保证把 AnimationState 从
 * **全局** AnimationManager 摘掉（`Animation.onDestroy → state.destroy()` 只在「正在播」时才
 * `removeAnimation`；运行时 `addComponent` 出来的组件连 `onDestroy` 都不一定走）。残留状态每帧
 * 往已销毁的 Sprite 写 `spriteFrame`，控制台就是一帧一条空指针：
 *
 *   `Sprite._applySpriteSize` → `Cannot read properties of null (reading 'setContentSize')`
 *   `Simple.updateVertexData` → `Cannot read properties of null (reading 'width')`
 *
 * 唯一可靠的做法是自己挂在 `NODE_DESTROYED` 上把状态停干净。这里钉住三件事：
 *
 * 1. 守卫仍挂在所有播放入口的公共路径（`useAnimation`）上，钩子仍是 `NODE_DESTROYED → stopTree`；
 * 2. `stopTree` 取的是整棵子树的 `Animation`；
 * 3. **停状态不能按 `clip.name` 反查**（#1716 的回归点）：`addClip(clip, name)` 的状态名是调用方
 *    给的别名，而片段按「资源 + 帧率」跨节点共享缓存，`clip.name` 只记得第一个别名。角色选择界面
 *    的预览帧 / 选中光圈就是「别名带节点名、图集共享」，按片段名查会漏停 → 正是上面那两条报错。
 *
 * 用法：node client/tools/test-animation-destroy.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const HELPER = "assets/ui/helpers/AnimationHelper.ts";
const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");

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

/** 去掉注释再断言：注释里会提到被替代的旧写法（按 `clip.name` 反查那段就在注释里） */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出一个方法/函数的函数体（含签名行到闭合括号） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

function main() {
  const raw = read(HELPER);
  const src = stripComments(raw);

  //#region 一、守卫本身还在（#560）
  const useAnimation = methodBody(src, "private static useAnimation(");
  check("useAnimation 存在（所有播放入口的公共路径）", !!useAnimation);
  check("useAnimation 里先挂守卫再返回动画组件", /this\.guardDestroy\(node\)/.test(useAnimation) && /getComponent\(Animation\)/.test(useAnimation));

  const guard = methodBody(src, "private static guardDestroy(");
  check("guardDestroy 存在", !!guard);
  check(
    "guardDestroy 钩在 NODE_DESTROYED 上（引擎先发事件、再销毁子节点与组件）",
    /Node\.EventType\.NODE_DESTROYED/.test(guard) && /stopTree\(/.test(guard),
  );
  check("guardDestroy 幂等（WeakSet 去重，避免重复挂钩子）", /WeakSet/.test(src) && /destroyGuarded\.has\(node\)/.test(guard));

  const stopTree = methodBody(src, "static stopTree(");
  check("stopTree 取整棵子树的 Animation 组件", /getComponentsInChildren\(Animation\)/.test(stopTree));
  check("stopTree 逐个组件交给 stopStates", /stopStates\(/.test(stopTree));
  //#endregion

  //#region 二、停状态读「真实状态名」，不按片段名猜（#1716）
  const stopStates = methodBody(src, "static stopStates(");
  check("stopStates 存在", !!stopStates);
  check("stopStates 遍历 statesOf 给出的全部状态", /this\.statesOf\(animate\)/.test(stopStates));
  check("stopStates 只停「正在播」的（停过的再 stop 无意义）", /isPlaying/.test(stopStates) && /\.stop\(\)/.test(stopStates));
  check(
    "stopStates 不再按 clip.name 反查状态（别名 ≠ 片段名时会漏停）",
    !/getState\(clip\.name\)/.test(stopStates),
  );

  const statesOf = methodBody(src, "private static statesOf(");
  check("statesOf 存在（状态枚举只此一处）", !!statesOf);
  check("statesOf 读引擎的状态表 _nameToState（键 = 真实状态名）", /_nameToState/.test(statesOf));
  check(
    "statesOf 的状态表分支在片段名兜底之前（兜底只是保险，不是主路径）",
    statesOf.indexOf("_nameToState") >= 0 && statesOf.indexOf("_nameToState") < statesOf.indexOf("getState(clip.name)"),
  );
  check("statesOf 保留兜底路径（读不到内部表时不空转）", /getState\(clip\.name\)/.test(statesOf));
  //#endregion

  finish("动画销毁前停状态守点通过");
}

main();
