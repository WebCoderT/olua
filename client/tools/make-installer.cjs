#!/usr/bin/env node
/**
 * 打 Windows 安装包（make client-installer 的实现）。
 *
 * 用 Inno Setup 6（ISCC.exe）编译 client/build/installer/installer.iss，
 * 产出 client/build/installer/olua-setup-<版本>.exe。
 *
 * 前置：
 *   1. Cocos Creator 构建出 client/build/windows/proj/Release（make client-release-sync 保 data 完整）
 *   2. 已安装 Inno Setup 6（默认路径 C:\Program Files (x86)\Inno Setup 6），
 *      或用环境变量 INNO_SETUP 指定 ISCC.exe 所在目录
 *   3. client/build/installer/ChineseSimplified.isl 与 installer.iss 同目录
 *      （Program Files 无写权限，语言文件随脚本放在项目里）
 *
 * 版本号取 installer.iss 里的 #define MyAppVersion，可用 --version 覆盖（写入临时 iss）。
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ISS = path.join(ROOT, 'client', 'build', 'installer', 'installer.iss');
const OUT_DIR = path.dirname(ISS);
// 原生包 wss 根证书按约定不入库，只存在于打包机上
const NATIVE_CA = path.join(ROOT, 'client', 'assets', 'configs', 'native-ca.ts');

const ISCC_DIRS = [
  process.env.INNO_SETUP,
  'C:\\Program Files (x86)\\Inno Setup 6',
  'C:\\Program Files\\Inno Setup 6',
].filter(Boolean);

function die(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// 缺证书不中断打包（用户可自行决定是否继续发布），但必须显著告警：
// RealtimeClient 在原生包里依赖它做 wss 校验证书，缺了会无限「连接出错」。
function checkNativeCa() {
  if (!fs.existsSync(NATIVE_CA)) {
    console.warn('[警告] 未找到原生包根证书 client/assets/configs/native-ca.ts（该文件按约定不入库）。');
    console.warn('       缺它时 Windows 原生包 wss 会 certificate verify failed，进入游戏后连接出错并无限重连。');
    console.warn('       可从 client/tools/native-ca.example.ts 复制模板并填入 PEM，确认无误后再发布安装包。');
    return false;
  }
  const src = fs.readFileSync(NATIVE_CA, 'utf8');
  if (!src.includes('-----BEGIN CERTIFICATE-----')) {
    console.warn('[警告] client/assets/configs/native-ca.ts 里没有 PEM 证书内容，原生包 wss 校验证书会失败。');
    return false;
  }
  console.log('==> 原生包根证书已就绪（native-ca.ts）');
  return true;
}

const isccDir = ISCC_DIRS.find((d) => fs.existsSync(path.join(d, 'ISCC.exe')));
if (!isccDir) {
  die(`找不到 ISCC.exe（先安装 Inno Setup 6，或设置环境变量 INNO_SETUP 指向安装目录）`);
}
if (!fs.existsSync(ISS)) {
  die(`脚本不存在：${ISS}`);
}
checkNativeCa();

// 版本覆盖：--version x 或 --version=x（make ARGS=--version=x 传来是单 token），写入临时 iss
const argv = process.argv.slice(2);
const eqIdx = argv.findIndex((a) => a.startsWith('--version='));
let verArg = null;
if (eqIdx >= 0) {
  verArg = argv[eqIdx].slice('--version='.length);
} else {
  const i = argv.indexOf('--version');
  if (i >= 0 && argv[i + 1]) verArg = argv[i + 1];
}
let issToBuild = ISS;
let tmpIss = null;
if (verArg) {
  const ver = verArg.replace(/[^\w.\-]/g, '');
  tmpIss = path.join(OUT_DIR, 'installer.tmp.iss');
  fs.writeFileSync(tmpIss, fs.readFileSync(ISS, 'utf8').replace(
    /#define MyAppVersion "[^"]*"/,
    `#define MyAppVersion "${ver}"`,
  ));
  issToBuild = tmpIss;
  console.log(`==> 版本号覆盖为 ${ver}`);
}

console.log(`==> ISCC 编译 ${issToBuild}`);
const res = spawnSync(path.join(isccDir, 'ISCC.exe'), [issToBuild], {
  stdio: 'inherit',
  cwd: OUT_DIR, // 让 iss 里的相对路径（语言文件）以脚本目录解析
});
if (tmpIss) fs.rmSync(tmpIss, { force: true });
if (res.error || res.status !== 0) {
  die(`ISCC 失败 status=${res.status} ${res.error ? res.error.message : ''}`);
}
console.log('  安装包构建完成');
