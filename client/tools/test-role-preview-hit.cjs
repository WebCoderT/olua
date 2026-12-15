#!/usr/bin/env node
/**
 * 选角立绘「透明命中区吞按钮」守点
 *
 * 中间舞台立绘 createRolePreview 的容器按 layout.size(760×800) 建，调用方再
 * setScale(layout.scale=1.9) → 实际命中区约 1444×1520，左缘伸到 x≈248，
 * 正好盖住左栏「进入游戏」按钮右半边（按钮 AABB x 56..386）。
 * 只要这枚纯展示节点绑了点击音（TOUCH_END）或 blockClickThrough（MOUSE_UP），
 * TOUCH_START 就会被它独占 —— 按钮收不到 TOUCH_END，cc.Button 的 SCALE 反馈也没了，
 * 表现为「点按钮右侧没反应，连缩放都不动；点左侧才有效」。
 *
 * 口径：只有角色卡里的缩略立绘是可点元素；舞台大立绘必须传 interactive=false。
 *
 * 用法：node client/tools/test-role-preview-hit.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 去注释后再断言：注释里写的示例/旧写法不能造成假绿或假红 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const parts = stripComments(read("assets/ui/helpers/parts/role-parts.ts"));
const sel = stripComments(read("assets/ui/RoleSelector.ts"));

const fnBody = (src) => src.split("export function createRolePreview(")[1]?.split(/\n  \}/)[0] ?? "";
const stageBody = (src) => src.split("private renderStageChar(")[1]?.split(/\n  \}/)[0] ?? "";
const cardBody = (src) => src.split("private createRoleCard(")[1]?.split(/\n  \}/)[0] ?? "";

/** 交互绑定必须整体受 interactive 闸控制 */
const guarded = (src) =>
  /if\s*\(\s*interactive\s*\)\s*\{[\s\S]*?SoundManager\.bindClick\(role\)[\s\S]*?blockClickThrough\(role\)[\s\S]*?\}/.test(fnBody(src));
/** 舞台调用必须显式关掉交互 */
const stageOff = (src) => /createRolePreview\([\s\S]*?layout\.size\s*,\s*false\s*,?\s*\)/.test(stageBody(src));

check("createRolePreview 有 interactive 开关且默认 true", /interactive\s*=\s*true/.test(fnBody(parts)));
check("点击音 / 鼠标拦截整体受 interactive 闸控制", guarded(parts), "无闸绑定会让透明大立绘独占 TOUCH_START");
check("角色卡缩略立绘仍可点（默认交互）", /createRolePreview\([\s\S]*?cardLayout\.preview\.size\s*\)/.test(cardBody(sel)));
check("舞台大立绘显式传 interactive=false", stageOff(sel), "舞台立绘纯展示，绑命中会吞掉进游戏按钮右半边");

// ── 反证：两处改坏都必须红 ──
check("反证：去掉 interactive 闸要红", !guarded(parts.replace("if (interactive) {", "if (true) {")) && guarded(parts));
check(
  "反证：舞台改回可点要红",
  !stageOff(sel.replace(/layout\.size\s*,\s*false\s*,?/, "layout.size, true,")) && stageOff(sel),
);

if (failures === 0) {
  console.log("\nPASS：选角立绘命中区（卡片可点 / 舞台纯展示 / 反证）全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
