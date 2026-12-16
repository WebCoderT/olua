/**
 * 静态文案清理第三批守点（2026-12-16）
 *
 * 守住本批收口的四处第二真相不回潮：
 * - bottomNav 不再存按钮 label（功能名读 BottomBar.prefab 烘值）
 * - RoleSelector 清空选中态时恢复场景烘死的占位文案，不再读 configs/scenes
 * - noble-display 不再持有兜底字「贵」（prefab 里已有静态底字）
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const failures = [];
const check = (name, ok) => { if (!ok) failures.push(name); };

const bottomNav = read("assets/configs/bottomNav.ts");
check("bottomNav 不再存静态功能名", !/\blabel\s*:/.test(bottomNav) && !/["']角色["']|["']背包["']|["']技能["']/.test(bottomNav));
const bottomBar = read("assets/ui/components/hud/BottomBar.ts");
check("底栏飘字读 prefab 烘名", /navLabels\.get\(item\.key\)/.test(bottomBar));
check("底栏登记 prefab Label 原文", /getChildByName\(bottomBarPrefab\.nodes\.navLabel\)\?\.getComponent\(Label\)/.test(bottomBar));

const roleSelector = read("assets/ui/RoleSelector.ts");
check("选角清空态不再读 configs 占位", !/hero\.name\.placeholder|hero\.sub\.placeholderKey/.test(roleSelector));
check("选角记住场景烘死占位", /heroNameBase\s*=\s*this\.heroName\?\.string/.test(roleSelector) && /heroSubBase\s*=\s*this\.heroSub\?\.string/.test(roleSelector));
const scenes = read("assets/configs/scenes.ts");
check("scenes.hero 不再存占位文案", !/placeholder\s*:\s*["']选择角色["']/.test(scenes) && !/placeholderKey\s*:\s*["']role_select_sub_empty["']/.test(scenes));

const noble = read("assets/configs/noble-display.ts");
check("贵族兜底字不再写死在配置", !/["']贵["']/.test(noble));

const levelSources = [
  "assets/ui/components/hud/MonsterInfoPanel.ts",
  "assets/ui/components/hud/RoleExpBarView.ts",
  "assets/ui/components/dialogs/RebirthDialog.ts",
];
for (const rel of levelSources) {
  check(`${rel} 等级行读统一模板`, /getText\("label_level_value"/.test(read(rel)));
}
check("texts.ts 注册通用等级模板", /label_level_value:\s*["']\{level\} 级["']/.test(read("assets/configs/texts.ts")));

const guide = read("assets/configs/guide.ts");
check("guide.texts 不再存跳过/下一步/完成", !/\b(skip|next|finish)\s*:\s*["']/.test(guide.slice(guide.indexOf("export const guideConfig"))));
const overlay = read("assets/ui/components/GuideOverlay.ts");
check("引导按钮不再运行时setText", !/import ToneButton|button\.setText\(/.test(overlay));
try {
  execFileSync(process.execPath, [path.join(__dirname, "migrate-guide-static-buttons.cjs"), "--check"], { cwd: ROOT, stdio: "pipe" });
  check("GuideOverlay.prefab 烘死完成按钮", true);
} catch (err) {
  check("GuideOverlay.prefab 烘死完成按钮", false);
}

if (failures.length) {
  console.error(`静态文案第三批守点失败 ${failures.length} 条：`);
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exitCode = 1;
} else {
  console.log("静态文案第三批守点通过：底栏 / 选角占位 / 贵族兜底 / 引导按钮均只读 prefab/scene。");
}
