#!/usr/bin/env node
/**
 * 管理端图集 rotated 识别守点（#1508）
 *
 * 盯的不变量：
 * A. **plist 布尔判定**：真实 `admin/src/components/plistBool.ts` 编译后直接跑 ——
 *    标准写法 `<key>rotated</key><true/>` 必须判 true（空元素的 textContent 是空串，
 *    拿它跟 "true" 比永远不成立，这就是管理端预览鬼影的根因）；`<false/>`、缺失 key 判 false；
 *    `<string>true</string>` 这类方言兜底也认。
 * B. **两个解析点都接线**：`GameImage.parseFirstFrame`（缩略图 / 对齐工作台）与
 *    `FrameAnimation.parseAtlasFrames`（帧动画播放）都走 `plistBoolIn`，且源码里不再出现
 *    `=== "true"` 这种文本比对。
 * C. **反证**：把旧写法放回同一棵树上必须判 false（证明这条守点不是空断言）。
 *
 * 用法：node client/tools/test-atlas-rotated.cjs
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { PROJECT_ROOT, findTsc, check, finish, fail } = require("./lib/configs-sandbox.cjs");

/** configs-sandbox 的 PROJECT_ROOT 指 client/；本脚本要读 admin/，用仓库根 */
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

//#region 编译真实的 plistBool.ts（不 import 任何东西，tsc 一编就能在 node 里跑）

function compilePlistBool() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc（可用环境变量 TSC 指定）");
  const sandbox = path.join(os.tmpdir(), "olua-admin-plist-bool");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(sandbox, { recursive: true });
  const srcDir = path.join(REPO_ROOT, "admin/src/components");
  fs.writeFileSync(
    path.join(sandbox, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2019",
          module: "CommonJS",
          moduleResolution: "node",
          strict: true,
          skipLibCheck: true,
          lib: ["ES2019", "DOM"],
          outDir,
          rootDir: srcDir,
          types: [],
        },
        files: [path.join(srcDir, "plistBool.ts")],
      },
      null,
      2,
    ),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", path.join(sandbox, "tsconfig.json")], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stdout || "");
    console.error(result.stderr || "");
    throw new Error(`plistBool.ts 编译失败（tsc 退出码 ${result.status}）`);
  }
  return path.join(outDir, "plistBool.js");
}

//#endregion

//#region 假 DOM：只实现 plistBoolIn 用到的四个字段（tagName / textContent / children / nextElementSibling）

const el = (tagName, textContent = "", children = []) => ({ tagName, textContent, children });

/** 按 plist 的 key/value 交替结构拼一个 dict 元素 */
function dictOf(pairs) {
  const children = [];
  for (const [name, value] of pairs) {
    const key = el("key", name);
    key.nextElementSibling = value;
    children.push(key, value);
  }
  return el("dict", "", children);
}

/** #1508 之前的写法（拿文本比 "true"）：留在这里专门做反证 */
const legacyRotatedOf = (parent, name) => {
  for (const child of parent.children) {
    if (child.tagName === "key" && child.textContent === name) return child.nextElementSibling?.textContent === "true";
  }
  return false;
};

//#endregion

const main = () => {
  let plistBoolIn;
  try {
    ({ plistBoolIn } = require(compilePlistBool()));
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }

  console.log("\n— A. plist 布尔判定（真实 plistBool.ts） —");

  const trueDict = dictOf([["rotated", el("true")]]);
  const falseDict = dictOf([["rotated", el("false")]]);
  const stringTrueDict = dictOf([["rotated", el("string", "true")]]);
  const stringOneDict = dictOf([["rotated", el("string", "1")]]);
  const absentDict = dictOf([["frame", el("string", "{{0,0},{10,20}}")]]);
  const reorderedDict = dictOf([
    ["frame", el("string", "{{0,0},{10,20}}")],
    ["rotated", el("true")],
    ["sourceSize", el("string", "{10,20}")],
  ]);

  check(trueDict.children[1].textContent === "", "前置：<true/> 的 textContent 确实是空串（文本比「true」必错）", `实际 ${JSON.stringify(trueDict.children[1].textContent)}`);
  check(plistBoolIn(trueDict, "rotated") === true, "<true/> 判 true");
  check(plistBoolIn(falseDict, "rotated") === false, "<false/> 判 false");
  check(plistBoolIn(stringTrueDict, "rotated") === true, "<string>true</string> 方言兜底判 true");
  check(plistBoolIn(stringOneDict, "rotated") === true, "<string>1</string> 方言兜底判 true");
  check(plistBoolIn(absentDict, "rotated") === false, "没有这个 key 时判 false（不抛）");
  check(plistBoolIn(reorderedDict, "rotated") === true, "key 不在第一项也能取到（同 dict 其它字段不影响）");

  console.log("\n— B. 两个解析点都走 plistBoolIn —");

  const gameImageSrc = read("admin/src/components/GameImage.tsx");
  const frameAnimationSrc = read("admin/src/components/FrameAnimation.tsx");

  check(/plistBoolIn\(first, "textureRotated"\) \|\| plistBoolIn\(first, "rotated"\)/.test(gameImageSrc),
    "GameImage.parseFirstFrame 用 plistBoolIn 判 rotated");
  check(/plistBoolIn\(node, "textureRotated"\) \|\| plistBoolIn\(node, "rotated"\)/.test(frameAnimationSrc),
    "FrameAnimation.parseAtlasFrames 用 plistBoolIn 判 rotated");
  check(!/=== "true"/.test(gameImageSrc) && !/=== "true"/.test(frameAnimationSrc),
    "两个解析点都不再拿文本比「true」（旧写法的指纹）");
  check(/atlasSourceRect\(frame\)/.test(read("admin/src/components/atlasDraw.ts")),
    "atlasDraw 是唯一样本取样/旋转入口（rotated 语义只在这里实现）");

  console.log("\n— C. 反证（旧写法在同一棵树上必须判错） —");

  check(legacyRotatedOf(trueDict, "rotated") === false, "反证：旧写法把 <true/> 判成 false（正是 #1508 的 bug）");
  // 反向：把旧写法塞回源码时，B 段那条「不许文本比」会红
  const fakeSrc = gameImageSrc + '\nconst bad = text(first, "rotated") === "true";\n';
  check(/=== "true"/.test(fakeSrc), "反证：源码混回 === 「true」时「不许文本比」断言必红");

  finish("PASS：管理端 rotated 识别守点全部通过");
};

main();
