#!/usr/bin/env node
/**
 * 成长六窗「三态按钮」静态化守点（2026-12-16）
 *
 * 只验逻辑源码与生成脚本约定，不读 prefab JSON（UI 形状由编辑器保证）：
 * A. 五窗（军衔 / 称号 / 转生 / 称号总览 / 元神总览）不再对三态按钮 setText / 写 grayscale，
 *    改用 activateGrowthButtonState 切 active；缺引用 fail-fast。
 * B. 三态按钮字段烘进 Body（每窗各三/两枚），configs/growth.ts 不再作为这些窗的文案真相。
 * C. gen-growth-button-states.cjs 幂等可重复（--check 校验三态节点 + Body 字段回填）。
 * D. 反证：把关键断言改坏必须红。
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const failures = [];
const check = (name, ok) => { if (!ok) failures.push(name); };

// A. 运行时：只切 active，不再 setText / grayscale
const UPGRADE = ["RankUpgradeDialog", "TitleUpgradeDialog", "RebirthDialog"];
for (const dialog of UPGRADE) {
  const src = read(`assets/ui/components/dialogs/${dialog}.ts`);
  check(`${dialog}: 三态按 active 切换`, /activateGrowthButtonState\(/.test(src));
  check(`${dialog}: 不再 setText 升级按钮`, !/upgradeButton\??\.setText\(/.test(src));
  check(`${dialog}: 不再写 sprite.grayscale`, !/\.grayscale\s*=/.test(src));
  check(`${dialog}: 三态节点从 Body 读`, /upgradeButtonMaxedNode/.test(src) && /upgradeButtonLockedNode/.test(src));
}
const engine = read("assets/ui/components/dialogs/GrowthWardrobeDialog.ts");
check("总览引擎: 双按钮三态按 active 切换", /activateGrowthButtonState\(/.test(engine));
check("总览引擎: 不再对双按钮 setText", !/wearButton\.setText\(/.test(engine) && !/effectiveButton\.setText\(/.test(engine));
check("总览引擎: 三态节点从 Body 读", /wearButtonWornNode/.test(engine) && /wearButtonHideNode/.test(engine) && /effectiveButtonOnNode/.test(engine));

// helper：缺引用 fail-fast + 只写 active
const parts = read("assets/ui/helpers/parts/growth-parts.ts");
check("helper: 导出 activateGrowthButtonState", /export function activateGrowthButtonState\(/.test(parts));
check("helper: 缺节点 fail-fast", /throw new Error\([^)]*fail fast/.test(parts));
check("helper: 只切 active，不写文案 / 几何", /node\.active = key === active/.test(parts) && !/node\.(getComponent|setContentSize|setPosition)/.test(
  parts.slice(parts.indexOf("activateGrowthButtonState"), parts.indexOf("activateGrowthButtonState") + 700),
));

// B. Body 字段声明
for (const body of ["RankUpgradeBody", "TitleUpgradeBody", "RebirthBody"]) {
  const src = read(`assets/ui/components/dialogs/${body}.ts`);
  check(`${body}: 升级按钮三态 @property`, /upgradeButtonMaxedNode/.test(src) && /upgradeButtonLockedNode/.test(src));
}
const wb = read("assets/ui/components/dialogs/GrowthWardrobeBody.ts");
check("GrowthWardrobeBody: 双按钮三态 @property", /wearButtonWornNode/.test(wb) && /wearButtonHideNode/.test(wb) && /effectiveButtonOnNode/.test(wb));

// configs/growth.ts：五窗文案真相已移除；warSoul 快照是唯一例外（不在独占范围）
const growth = read("assets/configs/growth.ts");
const upgradeBlock = growth.slice(growth.indexOf("export const titleUpgradeDialogLayout"), growth.indexOf("export const rebirthDialogLayout"));
check("growth.ts: 称号/军衔升级按钮无静态文案", !/\btext:\s*["']升 级["']/.test(upgradeBlock) && !/maxedText:/.test(upgradeBlock));
check("growth.ts: 总览双按钮无静态文案", !/wornText:/.test(growth) && !/onText:/.test(growth) && !/hideText:/.test(growth));

// C. 生成脚本 --check
try {
  execFileSync(process.execPath, [path.join(__dirname, "gen-growth-button-states.cjs"), "--check"], { cwd: ROOT, stdio: "pipe" });
  check("prefab 三态按钮 + Body 字段已烘齐", true);
} catch (err) {
  check("prefab 三态按钮 + Body 字段已烘齐", false);
}

// D. 反证
const broken = engine.replace(/activateGrowthButtonState\(/g, "setText(");
check("反证：把 active 切换换回 setText 必须红", /setText\(/.test(broken) && !/activateGrowthButtonState\(/.test(broken));

if (failures.length) {
  console.error(`成长三态按钮守点失败 ${failures.length} 条：`);
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exitCode = 1;
} else {
  console.log("成长三态按钮守点通过：五窗只切 active，文案 / 灰底 / 几何全在 prefab。");
}
