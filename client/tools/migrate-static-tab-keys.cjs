/**
 * 把固定页签的业务键烘进各 prefab 的 TabStrip 组件（2026-12-16 静态页签收口）
 *
 * 背景：MailDialog 已用 `TabStrip.bindStatic()` 做到文案 / 顺序 / 摆位全来自 prefab。
 * 但成就 / 社交 / 任务 / 队伍 / 举报 / 排行榜六处仍由 TS 传 `keys + texts` 调 `setup()`，
 * 编辑器里改 prefab 会被运行时写回。这里把 keys 烘成组件字段，调用方改走 `bindStatic()`。
 *
 * 幂等：keys 已在位就不写文件。`--check` 只校验不落盘，供 CI / 审计调用。
 *
 * 真·动态页签（抽奖奖池名、衣柜「全部 N / 已拥有 M」）不在此列，继续走 setup({keys, texts})。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

const SPECS = [
  {
    file: "assets/ui/prefabs/dialogs/AchievementDialog.prefab",
    keys: ["battle", "growth", "explore"],
  },
  {
    file: "assets/ui/prefabs/dialogs/SocialDialog.prefab",
    keys: ["guild", "friends", "enemies", "nearby", "blocks"],
  },
  {
    file: "assets/ui/prefabs/dialogs/QuestDialog.prefab",
    keys: ["active", "available"],
  },
  {
    file: "assets/ui/prefabs/dialogs/PartyDialog.prefab",
    keys: ["members", "invite"],
  },
  {
    file: "assets/ui/prefabs/dialogs/ReportDialog.prefab",
    keys: ["abuse", "cheat", "name", "other"],
  },
  {
    file: "assets/ui/prefabs/dialogs/LeaderboardFrame.prefab",
    keys: ["level", "combat", "kills"],
  },
];

const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

function locateStrip(objs, spec) {
  const strips = objs.filter((o) => o && Array.isArray(o.slots));
  if (strips.length !== 1) {
    throw new Error(`${spec.file}: 期望恰好一枚 TabStrip，实际 ${strips.length} 枚`);
  }
  const strip = strips[0];
  if (strip.slots.length !== spec.keys.length) {
    throw new Error(`${spec.file}: prefab ${strip.slots.length} 颗页签，但烘键表 ${spec.keys.length} 个`);
  }
  return strip;
}

function main() {
  const checkOnly = process.argv.includes("--check");
  let failed = false;
  let changed = 0;

  for (const spec of SPECS) {
    const file = path.join(ROOT, spec.file);
    const raw = fs.readFileSync(file, "utf8");
    const objs = JSON.parse(raw);
    const strip = locateStrip(objs, spec);

    if (same(strip.keys, spec.keys)) {
      console.log(`${checkOnly ? "OK  " : "KEEP"} ${spec.file}: ${spec.keys.join("/")}`);
      continue;
    }
    if (checkOnly) {
      failed = true;
      console.error(`FAIL ${spec.file}: keys=${JSON.stringify(strip.keys ?? null)}，期望 ${JSON.stringify(spec.keys)}`);
      continue;
    }
    strip.keys = spec.keys.slice();
    fs.writeFileSync(file, `${JSON.stringify(objs, null, 2)}\n`);
    changed += 1;
    console.log(`BAKE ${spec.file}: ${spec.keys.join("/")}`);
  }

  if (failed) process.exitCode = 1;
  else if (!checkOnly) console.log(`static tab keys: ${changed} prefab(s) updated`);
}

main();
