#!/usr/bin/env node
/**
 * 死码清理守点（一次清理 6 条 #deadcode-cleanup）
 *
 * 背景：`code-prune`（ts-prune）扫出 29 条候选，逐条全仓复核后确认 6 条是真死码，
 * 其余 23 条是被守点 / 管理端 / 客户端引用或协议契约（合理形态，不能删）。
 * 这 6 条的共性是「功能有活的新实现，旧符号成了无人调用的遗留」：
 *
 *   · playerSkillIds          → 建号技能已改 basicAttackSkillIds()（只给基础攻击）
 *   · MONSTER_CARD_STAR_SORT  → 卡片星级排序未登记到白名单，死规格
 *   · AnnouncementPlaySourceValue / LotteryDrawCount → 只留类型别名无人用（宿主对象活着）
 *   · RED_PACKET_COOLDOWN_MS  → 红包冷却改读 runtime_params.item_use.redPacketMs
 *   · BAG_CELL_COUNT          → 满包判据各处直接用 BAG_ROWS × BAG_COLS
 *
 * 守两件事：
 * 1. 这 6 个符号不得在源码里重新出现（防误加回）；
 * 2. 替代实现必须还在（不然就是删了功能而不是删了死码）。
 *
 * 用法：node tools/audit-dead-symbols.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

const dead = [
  'playerSkillIds',
  'MONSTER_CARD_STAR_SORT',
  'AnnouncementPlaySourceValue',
  'LotteryDrawCount',
  'RED_PACKET_COOLDOWN_MS',
  'BAG_CELL_COUNT',
];

// 全仓源码（排除 node_modules / dist / library / temp）
const exts = ['.ts', '.tsx', '.cjs', '.js'];
const skip = new Set(['node_modules', 'dist', 'library', 'temp', '.git', 'build', 'coverage']);
const files = [];
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (exts.includes(path.extname(e.name))) files.push(p);
  }
}
for (const d of ['server/src', 'admin/src', 'client/assets', 'tools']) walk(path.join(ROOT, d));

const texts = new Map();
const self = path.resolve(__filename);
for (const f of files) {
  if (path.resolve(f) === self) continue; // 守点自己列出了符号名，排除
  try { texts.set(f, fs.readFileSync(f, 'utf8')); } catch { /* 忽略读不了的文件 */ }
}

// 1. 死符号不得重现
for (const sym of dead) {
  const re = new RegExp('\\b' + sym + '\\b');
  const hits = [...texts].filter(([, txt]) => re.test(txt)).map(([f]) => path.relative(ROOT, f));
  check(hits.length === 0, `${sym} 不得重新出现（命中：${hits.join(', ')}）`);
}

// 2. 替代实现必须还在
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
check(/function basicAttackSkillIds\s*\(/.test(read('server/src/common/runtime-config-cache.ts')), '建号技能替代实现 basicAttackSkillIds 必须在');
check(/AnnouncementPlaySource\s*=/.test(read('server/src/common/constants/announcement.ts')), '公告来源对象 AnnouncementPlaySource 必须保留');
check(/LOTTERY_DRAW_COUNTS\s*=/.test(read('server/src/common/constants/lottery.ts')), '抽数常量 LOTTERY_DRAW_COUNTS 必须保留');
check(/redPacket:\s*["']redPacketMs["']/.test(read('server/src/modules/roles/roles.service.ts')), '红包冷却动态读取 redPacketMs 必须在');
check(/export const BAG_ROWS\s*=\s*6/.test(read('server/src/modules/roles/role-data.util.ts')), '背包尺寸 BAG_ROWS 必须保留');

if (failures) {
  console.error(`\n死码守点失败：${failures} 项`);
  process.exit(1);
}
console.log('死码守点通过：6 条符号已清除，替代实现均在');
