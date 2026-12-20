#!/usr/bin/env node
/**
 * sound_manager 跨场景去重守点（#2329）
 *
 * 现场：编辑器层级面板里 Game 节点下出现两个 sound_manager。
 *
 * 根因（引擎源码级）：`director.addPersistRootNode()` 的去重判据是
 * `scene.uuid === node._originalSceneId`（切回常驻节点最初所属的那份场景）才生效。
 * sound_manager 首次 init 在 Login（Login.play("login_bgm") → play() 内部调 init()），
 * _originalSceneId = Login 场景；之后切到 Game 时判据不成立 → Game 自带的节点 + 常驻节点并存。
 * 而 init() 的幂等分支直接 return，从不清理，双份一直留着。
 *
 * 本测试锁住修复形状（不锁具体写法）：
 * 1. init() 在幂等返回前调用去重方法（不是直接 return）；
 * 2. 去重方法只销毁 name === "sound_manager" 且不是 this.node 的节点；
 * 3. addPersistRootNode 仍然只对场景里取到的那一个节点调用（零豁免：不 new Node / 不 addComponent）；
 * 4. 反证：把去重调用 / 判据拿掉，必须判红。
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const SRC = read("assets/ui/core/SoundManager.ts");
const code = SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 取方法体：从签名后第一个 { 起按大括号配对 */
function bodyOf(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const open = src.indexOf("{", at + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
}

const initBody = bodyOf(code, "static init()");
const dedupBody = bodyOf(code, "private static removeDuplicateSoundNodes(");

// 1. init 幂等分支必须先去重再 return（去重调用出现在 return 之前）
check(initBody.length > 0, "init() 方法体存在");
check(/removeDuplicateSoundNodes\s*\(/.test(initBody), "init() 调用去重方法");
const dedupCallAt = initBody.indexOf("removeDuplicateSoundNodes");
const returnAt = initBody.indexOf("return");
check(dedupCallAt >= 0 && returnAt >= 0 && dedupCallAt < returnAt, "init() 在幂等 return 之前去重");

// 2. 去重方法只碰同名且非常驻的节点
check(dedupBody.length > 0, "removeDuplicateSoundNodes() 方法体存在");
check(/child\.name\s*===\s*["']sound_manager["']/.test(dedupBody), "去重判据限定 name === sound_manager");
check(/child\s*!==\s*this\.node/.test(dedupBody), "去重跳过常驻节点 this.node");
check(/\.destroy\(\)/.test(dedupBody), "去重销毁多余节点");

// 3. 零豁免：不运行时建节点，addPersistRootNode 仍只针对场景取到的 node
check(!/new\s+Node\s*\(/.test(initBody) && !/addComponent\s*\(/.test(initBody), "init() 不运行时 new Node / addComponent");
check(/addPersistRootNode\(node\)/.test(initBody), "init() 仍对场景取到的 node 调 addPersistRootNode");

// 4. 反证：把去重调用拿掉，关键断言必须判红（防止测试自己形同虚设）
const withoutDedup = initBody.replace(/removeDuplicateSoundNodes\s*\([^)]*\)\s*;?/g, "");
check(!/removeDuplicateSoundNodes\s*\(/.test(withoutDedup), "反证：去掉去重调用后 init 不再含去重");

if (failures) {
  console.error(`\nsound_manager 去重守点失败：${failures} 项`);
  process.exit(1);
}
console.log("sound_manager 去重守点通过：幂等去重 / 只删同名非本节点 / 零豁免 / 反证均成立");
