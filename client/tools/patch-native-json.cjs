#!/usr/bin/env node
/**
 * 修复 Cocos Creator 3.8.7 Windows 原生包「卡在 splash / Parse json failed!」。
 *
 * 根因（Cocos 引擎 bug，3.8.7 实测）：
 *   native 侧 `readJsonFile` 读 JSON 时先 UTF8ToUTF16，再走
 *   `Object::createJSONObject(std::u16string&&)`（cocos/bindings/jswrapper/v8/Object.cpp）。
 *   该函数用 `ExternalStringResource` 包住 u16 串交给 V8 的 external two-byte string，
 *   在 `v8::JSON::Parse` 之后**立刻 `freeMemory()` 清空数据**。
 *   大字符串（实测 > 约 11KB，本项目 Login.scene 的 import json 11.3KB）V8 惰性读取，
 *   数据被提前清掉 → JSON::Parse 返回空 → native 回调塞 "Parse json failed!" →
 *   bundle 反序列化失败 → 游戏停在 splash 进不去。
 *   同一文件 Python/Node 的 JSON.parse 都正常，只有 native 这条路径挂。
 *
 * 修法（不改 native、不用重编引擎）：
 *   把 jsb-adapter/engine-adapter.js 里 `readJsonFile` 的 native 分支
 *   换成 `readTextFile` + JS 侧 `JSON.parse`（同样异步、回调时机一致）。
 *
 * 幂等：已 patch 过（含 JSJSON: 标记）会跳过；找不到目标串会报错，
 *       提示引擎版本可能变了、别硬 patch。
 * 备份：首次 patch 前落 <file>.bak-jsonpatch。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = [
  path.join(ROOT, 'client', 'build', 'windows', 'proj', 'Release', 'data', 'jsb-adapter', 'engine-adapter.js'),
  path.join(ROOT, 'client', 'build', 'windows', 'data', 'jsb-adapter', 'engine-adapter.js'),
];

const NEEDLE_START = ":d['readJsonFile'](i,(k,l)=>{";
const NEEDLE_END = "},'readJsonSync'";
const MARK = 'JSJSON:';
const REPLACEMENT =
  ":d['readTextFile'](i,(k,l)=>{let m=null;if(!k)try{m=JSON['parse'](l);}" +
  "catch(n){cc['warn']('JSJSON:'+i+':'+n['message']),k=new Error(n['message']);}j&&j(k,m);})";

function patchOne(file) {
  if (!fs.existsSync(file)) {
    console.log(`  - 不存在，跳过：${file}`);
    return;
  }
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes(MARK)) {
    console.log(`  - 已修复，跳过：${file}`);
    return;
  }
  const start = src.indexOf(NEEDLE_START);
  const end = src.indexOf(NEEDLE_END, start);
  if (start < 0 || end < 0) {
    console.error(`  ✗ 定位不到 readJsonFile 分支（引擎版本/打包流程可能变了）：${file}`);
    process.exitCode = 1;
    return;
  }
  fs.copyFileSync(file, `${file}.bak-jsonpatch`);
  fs.writeFileSync(file, src.slice(0, start) + REPLACEMENT + src.slice(end), 'utf8');
  console.log(`  ✓ 已修复：${file}`);
}

console.log('==> 修复 native readJsonFile 大 JSON 解析失败（改用 JS JSON.parse）');
for (const f of FILES) patchOne(f);
