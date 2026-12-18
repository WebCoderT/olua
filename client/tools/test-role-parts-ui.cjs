#!/usr/bin/env node
/**
 * role-parts 运行时 UI 收敛守点（#2276）
 *
 * - 源码接线：role-parts 只留动画/文案/常量/类型；所有静态 UI 工厂的调用方改走 prefab + View；
 * - prefab 结构：矢量条 / 角色立绘 / 升级角标都烘进 prefab，0 dangling，三件套登记齐全；
 * - 生成器幂等：四份生成器二次运行内容 hash 不变（CRLF→LF 规范化）；
 * - 组件行为：真编译 VectorBarFill，用 cc 垫片驱动 setFill，确认只写比例、不改颜色/几何。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");
const json = (rel) => JSON.parse(read(rel));

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

function danglingOf(objs) {
  const bad = [];
  const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
  objs.forEach((o, i) => {
    if (!o || typeof o !== "object") return;
    Object.keys(o).forEach((k) => {
      const ref = o[k];
      if (ref && typeof ref === "object" && "__id__" in ref && !valid(ref)) bad.push(`${i}.${k}`);
    });
    for (const k of ["_children", "_components", "propertyOverrides", "nestedPrefabInstanceRoots"]) {
      (o[k] ?? []).forEach((ref, j) => {
        if (ref && typeof ref === "object" && "__id__" in ref && !valid(ref)) bad.push(`${i}.${k}[${j}]`);
      });
    }
  });
  return bad;
}

function findTsc() {
  const candidates = [
    process.env.TSC,
    path.join(os.homedir(), ".workbuddy/binaries/node/workspace/node_modules/typescript/bin/tsc"),
    path.join(ROOT, "node_modules/typescript/bin/tsc"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function compileFill() {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc：用 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-role-parts-${process.pid}`);
  fs.rmSync(sandbox, { recursive: true, force: true });
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.mkdirSync(path.join(srcDir), { recursive: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(srcDir, "VectorBarFill.ts"), read("assets/ui/components/hud/VectorBarFill.ts"));
  fs.writeFileSync(path.join(srcDir, "cc.d.ts"), `declare module "cc" {
    export const _decorator: any;
    export class Component { node: any; getComponent(type: any): any; }
    export class Graphics { clear(): void; fill(): void; roundRect(x: number, y: number, w: number, h: number, r: number): void; fillColor: any; }
    export class UITransform { contentSize: { width: number; height: number }; }
    export class Color { constructor(r?: number, g?: number, b?: number, a?: number); }
  }\n`);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), `class Component {}
    module.exports = { _decorator: { ccclass: () => (c) => c, property: () => undefined, executeInEditMode: (c) => c }, Component, Graphics: class {}, UITransform: class {}, Color: class {} };\n`);
  fs.writeFileSync(path.join(sandbox, "tsconfig.json"), JSON.stringify({
    compilerOptions: { target: "ES2019", module: "CommonJS", moduleResolution: "node", experimentalDecorators: true, strict: false, skipLibCheck: true, rootDir: srcDir, outDir, types: [] },
    files: [path.join(srcDir, "cc.d.ts"), path.join(srcDir, "VectorBarFill.ts")],
  }));
  const r = spawnSync(process.execPath, [tsc, "-p", path.join(sandbox, "tsconfig.json")], { encoding: "utf8" });
  const out = path.join(outDir, "VectorBarFill.js");
  if (!fs.existsSync(out)) throw new Error(`VectorBarFill 编译失败（tsc ${r.status}）\n${r.stdout || ""}${r.stderr || ""}`);
  return require(out).default;
}

try {
  const parts = code(read("assets/ui/helpers/parts/role-parts.ts"));
  const removed = ["createAttributeLabel", "createEquipmentUpgradeHint", "createRolePreview", "setRolePreviewSelected", "showRoleSelectEffect", "createRoleFrameSprite", "createVectorBar", "createHpBar", "createVectorDot", "createHead", "createRoleName", "createRoleClothNode", "createRoleWeaponNode"];
  removed.forEach((name) => check(!new RegExp(`export function ${name}\\b`).test(parts), `role-parts 已删 ${name}`));
  check(!/addComponent\(|createNode\(|createLabel\(|createSprite\(|setContentSize\(|setAnchorPoint\(/.test(parts), "role-parts 不再手拼 UI");
  check(/export function replayRoleLoop/.test(parts) && /export function getRankHeadText/.test(parts) && /export interface BottomNavButtonConfig/.test(parts), "动画 / 文案 / 类型保留");
  check(/export function useRoleAnimation/.test(parts) && /export function useMonsterAnimation/.test(parts), "两条动画入口保留");
  check(!/export const ROLE_NAME_STYLE/.test(parts), "#2295：样式常量 ROLE_NAME_STYLE 已删除（烘进 BasicRole.prefab）");

  const callers = {
    "assets/ui/components/hud/RoleExpBarView.ts": ["createVectorBar"],
    "assets/ui/components/hud/MonsterInfoPanelView.ts": ["createVectorBar", "createHpBar"],
    "assets/ui/components/common/NobleProgressView.ts": ["createVectorBar"],
    "assets/ui/components/role/RoleDisplay.ts": ["createHpBar"],
    "assets/ui/core/OtherPlayerManager.ts": ["createHpBar"],
    "assets/ui/components/dialogs/RoleInfoBody.ts": ["createEquipmentUpgradeHint"],
    "assets/ui/RoleSelector.ts": ["createRolePreview", "setRolePreviewSelected"],
    "assets/ui/helpers/parts/tip-fx.ts": ["createVectorDot", "createAutoBattleTip"],
    "assets/ui/core/AutoBattleTips.ts": ["createAutoBattleTip"],
  };
  Object.entries(callers).forEach(([rel, names]) => {
    const src = code(read(rel));
    names.forEach((name) => check(!new RegExp(`\\b${name}\\b`).test(src), `${rel} 不再引用 ${name}`));
  });
  check(/hpFill\?\.setFill\(|barFill\?\.setFill\(/.test(read("assets/ui/components/hud/RoleExpBarView.ts") + read("assets/ui/components/hud/MonsterInfoPanelView.ts") + read("assets/ui/components/common/NobleProgressView.ts")), "三个进度 View 只喂比例");
  check(/instantiateRolePreview/.test(read("assets/ui/RoleSelector.ts")) && /RolePreviewView/.test(read("assets/ui/RoleSelector.ts")), "立绘走 prefab 实例化 + View");
  check(/getChildByName\("equipment_upgrade_hint"\)/.test(read("assets/ui/components/dialogs/RoleInfoBody.ts")), "升级角标复用 prefab 常驻节点");
  check(/throw new Error/.test(read("assets/ui/core/AutoBattleTips.ts")), "自动提示缺 prefab / 缺件 fail-fast");

  const preview = json("assets/ui/prefabs/role/RolePreview.prefab");
  const previewViewType = require("./lib/prefab-builder.cjs").scriptType("ui/components/role/RolePreviewView.ts.meta");
  check(danglingOf(preview).length === 0, `RolePreview.prefab 0 dangling（${danglingOf(preview).join(",")}）`);
  check(preview.some((o) => o && o.__type__ === previewViewType), "RolePreview 根节点挂 RolePreviewView");
  ["stand_animation", "show_animation", "select_effect"].forEach((name) => {
    check(preview.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `RolePreview 烘死 ${name}`);
  });
  const fillType = require("./lib/prefab-builder.cjs").scriptType("ui/components/hud/VectorBarFill.ts.meta");
  const hasFill = (rel, nodeName) => {
    const objs = json(rel);
    const id = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === nodeName);
    return id >= 0 && objs.some((o) => o && o.__type__ === fillType && o.node?.__id__ === id);
  };
  check(hasFill("assets/ui/prefabs/hud/RoleExpBar.prefab", "exp_bar_fill"), "经验条填充烘进 prefab");
  check(hasFill("assets/ui/prefabs/hud/MonsterInfoPanel.prefab", "monster_hp_fill"), "怪物血条填充烘进 prefab");
  check(hasFill("assets/ui/prefabs/dialogs/NobleDialog.prefab", "noble_recharge_fill"), "贵族进度填充烘进 prefab");
  check(hasFill("assets/ui/prefabs/role/BasicRole.prefab", "role_hp_bar_fill"), "角色头顶血条填充烘进 prefab");
  const roleInfo = read("assets/ui/prefabs/dialogs/RoleInfoDialog.prefab");
  check((roleInfo.match(/equipment_upgrade_hint/g) ?? []).length >= 13, "13 枚装备槽都烘了升级角标");
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = require("./lib/prefab-content.cjs");
  check(/RolePreview: "role"/.test(catalog) && /"role\/RolePreview\.prefab": 0/.test(baseline), "catalog / baseline 登记 RolePreview");
  check(Boolean(content.STATIC_SAMPLES.find((s) => s.prefab === "role/RolePreview.prefab")), "content 三件套登记 RolePreview");

  // 生成器二次运行幂等
  const generators = [
    ["tools/gen-vector-bar-fills.cjs", ["assets/ui/prefabs/hud/RoleExpBar.prefab", "assets/ui/prefabs/hud/MonsterInfoPanel.prefab", "assets/ui/prefabs/dialogs/NobleDialog.prefab"]],
    ["tools/gen-basic-role-prefab.cjs", ["assets/ui/prefabs/role/BasicRole.prefab"]],
    ["tools/gen-role-preview-prefab.cjs", ["assets/ui/prefabs/role/RolePreview.prefab", "assets/scenes/RoleSelector.scene"]],
    ["tools/gen-role-info-upgrade-hints.cjs", ["assets/ui/prefabs/dialogs/RoleInfoDialog.prefab"]],
  ];
  for (const [gen, files] of generators) {
    const before = files.map((f) => sha(path.join(ROOT, f)));
    const r = spawnSync(process.execPath, [path.join(ROOT, gen)], { encoding: "utf8" });
    const after = files.map((f) => sha(path.join(ROOT, f)));
    check(r.status === 0 && before.every((h, i) => h === after[i]), `${path.basename(gen)} 二次运行幂等`);
  }

  // 组件行为：setFill 只改比例，不改 prefab 序列化的颜色 / 圆角 / 内缩
  const Fill = compileFill();
  const rects = [];
  let clears = 0;
  const graphics = { clear() { clears += 1; }, fill() {}, roundRect(...args) { rects.push(args); }, fillColor: null };
  const fill = Object.create(Fill.prototype);
  fill.insetX = 0;
  fill.insetY = 0;
  fill.radius = 6;
  fill.ratio = 1;
  fill.fillColor = { r: 194, g: 146, b: 69, a: 255 };
  fill.graphics = graphics;
  fill.getComponent = (type) => (type && type.name === "UITransform" ? { contentSize: { width: 100, height: 10 } } : graphics);
  fill.setFill(0.5);
  check(rects.length === 1 && rects[0][0] === -50 && rects[0][2] === 50 && rects[0][3] === 10, "50% 从内缘起、宽度按内宽折算");
  check(fill.fillColor.r === 194 && fill.radius === 6 && fill.insetX === 0, "setFill 不改 prefab 的颜色 / 圆角 / 内缩");
  fill.setFill(0);
  check(rects.length === 1 && clears >= 2, "0 比例清空不画");

  if (failures === 0) console.log("PASS：role-parts UI 收敛守点（工厂清零 / prefab 接线 / 幂等 / 组件行为）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.stack || error.message}`);
  process.exitCode = 1;
}
