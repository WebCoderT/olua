#!/usr/bin/env node
/**
 * 同步 Cocos Windows 构建产物到 exe 目录（make client-release-sync 的实现）。
 *
 * 背景：Creator 构建完成后，游戏数据（main.js/src/assets/jsb-adapter）在
 *   client/build/windows/data/，
 * 而引擎运行时只从 exe 同目录的 main.js / Resources/ / data/ 三个相对路径找脚本
 * （引擎 FileUtils.cpp 初始化默认搜索路径）。正常构建链最后会自动拷贝，
 * 但构建被中断时这一步会缺失，表现为「构建成功、点运行黑屏」、
 * 终端跑 exe 报 `Failed to require file 'main.js', not found`。
 *
 * 本脚本用 robocopy /E 增量同步（只拷差异文件，日常秒级），可随时反复执行。
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'client', 'build', 'windows', 'data');
const EXE = path.join(ROOT, 'client', 'build', 'windows', 'proj', 'Release', 'olua.exe');
const DST = path.join(EXE, '..', 'data');
const ROBOCOPY = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Robocopy.exe');

function die(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(SRC)) {
  die(`源目录不存在：${SRC}\n  先在 Cocos Creator 里完成一次构建`);
}
if (!fs.existsSync(EXE)) {
  die(`找不到 ${EXE}\n  先在 Cocos Creator 里完成构建（make 阶段产出 exe）`);
}

console.log(`==> 同步 data -> ${DST}（robocopy 增量，只拷差异）`);
const res = spawnSync(ROBOCOPY, [
  SRC, DST, '/E', '/MT:16', '/NFL', '/NDL', '/NP', '/NJH',
], { stdio: 'pipe', encoding: 'utf8' });

// robocopy 退出码：0-7 视为成功（1=有拷贝，0=无差异），≥8 是真错误
if (res.error || (res.status ?? 99) >= 8) {
  die(`robocopy 失败 status=${res.status} ${res.error ? res.error.message : ''}\n${res.stderr || ''}`);
}
console.log('  同步完成');
