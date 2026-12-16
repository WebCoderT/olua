/**
 * 静态页签收口审计（2026-12-16）
 *
 * 守两件事：
 * 1. 六处固定页签的业务键已烘进 prefab（migrate-static-tab-keys.cjs --check）；
 * 2. 对应 TS 调用点只走 bindStatic，不再把静态 texts 传给 TabStrip.setup。
 *
 * 真·动态页签（抽奖奖池 / 衣柜计数）仍走 setup({keys, texts})，这里显式放行。
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const failures = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures.push(`${name}${detail ? `：${detail}` : ""}`);
};

// 1. prefab 烘值（迁移脚本自身是唯一键表，--check 只校验不落盘）
try {
  execFileSync(process.execPath, [path.join(__dirname, "migrate-static-tab-keys.cjs"), "--check"], {
    cwd: ROOT,
    stdio: "pipe",
  });
  check("六份 prefab 已烘 static tab keys", true);
} catch (err) {
  check("六份 prefab 已烘 static tab keys", false, String(err.stdout || err.message).trim());
}

// 2. 固定页签调用点：bindStatic 且不再传 texts
const STATIC_CALLS = [
  "assets/ui/components/dialogs/AchievementDialog.ts",
  "assets/ui/components/dialogs/SocialDialog.ts",
  "assets/ui/components/dialogs/QuestDialog.ts",
  "assets/ui/components/dialogs/PartyDialog.ts",
  "assets/ui/components/dialogs/ReportDialogBody.ts",
  "assets/ui/components/dialogs/LeaderboardDialog.ts",
];
for (const rel of STATIC_CALLS) {
  const src = read(rel);
  check(`${rel} 走 bindStatic`, /bindStatic(?:<[^>]+>)?\s*\(\s*\{/.test(src));
  check(`${rel} 不再传静态 texts`, !/bindStatic(?:<[^>]+>)?\s*\(\s*\{[\s\S]{0,400}?texts\s*:/.test(src));
}

// 3. 动态页签保留 setup（防止误伤）
const DYNAMIC_CALLS = [
  "assets/ui/components/dialogs/LotteryDialog.ts",
  "assets/ui/components/dialogs/GrowthWardrobeDialog.ts",
];
for (const rel of DYNAMIC_CALLS) {
  check(`${rel} 保留动态 setup`, /\.setup\s*\(\s*\{[\s\S]{0,400}?texts\s*:/.test(read(rel)));
}

// 4. 动态角标读 prefab 原文案，不再读刚删掉的静态配置字段
const strip = read("assets/ui/components/dialogs/TabStrip.ts");
check("TabStrip 暴露 bakedText", /public\s+bakedText\s*\(/.test(strip));
check("bindStatic 抓 prefab 原文案", /bakedTexts\.set\(\s*keys\[i\]/.test(strip));
const chatSrc = read("assets/ui/components/dialogs/ChatDialog.ts");
check("动态角标不再读 chatTexts.tabs", !/const\s+base\s*=\s*texts\.tabs\[/.test(chatSrc));
check("chip 文案不再读 chatTexts.tabs", !/chipLabel\.string\s*=\s*`\$\{texts\.tabs\[/.test(chatSrc));

const configBlock = (src, name) => {
  const m = src.match(new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\n\\};`));
  return m ? m[1] : "";
};
const social = read("assets/configs/social.ts");
check("socialTexts 不再存静态页签名", !/\btabs\s*:/.test(configBlock(social, "socialTexts")));
check("chatTexts 不再存静态页签名", !/\btabs\s*:/.test(configBlock(social, "chatTexts")));
check("reportTexts 不再存静态类别文案", !/\bcategories\s*:/.test(configBlock(social, "reportTexts")));
check("achievementTexts 不再存静态页签名", !/\btabs\s*:/.test(read("assets/configs/achievement.ts")));

if (failures.length) {
  console.error(`静态页签收口审计失败 ${failures.length} 条：`);
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exitCode = 1;
} else {
  console.log("静态页签收口审计通过：六处固定页签只读 prefab，两处动态页签保留 setup。");
}
