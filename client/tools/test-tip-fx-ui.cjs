#!/usr/bin/env node
/**
 * tip-fx 静态 UI 工厂收敛守点（#2287）
 *
 * - 源级：tip-fx.ts 不再手拼 UI（无 createNode / createLabel / createSprite / addComponent /
 *   setContentSize / setAnchorPoint / 改 fontSize / 改 color），八个静态工厂全走 prefab + View；
 * - 动态反馈：showDamageText / showCombatDelta / showSkillTip / showExpGain 保留且走 FloatingTextView；
 * - 调用方：169 处 GameUiHelper 飘字调用未删（抽查主要分布在各 service / dialog / core）；
 * - prefab：三份公共件 0 dangling、九种飘字槽烘死、View 组件挂载、四场景注入；
 * - 三件套登记齐全；生成器二次运行内容 hash 不变（CRLF→LF 规范化）。
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (rel) => JSON.parse(read(rel));
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");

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

try {
  const tip = code(read("assets/ui/helpers/parts/tip-fx.ts"));

  // 一、源级：不再手拼 UI
  check(!/\bcreateNode\s*\(|\bcreateLabel\s*\(|\bcreateSprite\s*\(|\bUiHelper\./.test(tip), "tip-fx.ts 不再调用静态节点工厂");
  check(!/\baddComponent\s*\(|\bsetContentSize\s*\(|\bsetAnchorPoint\s*\(/.test(tip), "tip-fx.ts 不再 addComponent / 改尺寸锚点");
  check(!/\.fontSize\s*=[^=]|\.color\s*=[^=]|_outlineWidth\s*=/.test(tip), "tip-fx.ts 不再注入字号 / 颜色 / 描边");
  check(!/createStatusPlate|createGlassPlate|createTipLabel/.test(tip), "tip-fx.ts 已删旧底板 / 提示工厂");

  // 二、八个静态工厂保留为薄转发
  const factories = ["createErrorTip", "createErrorTipText", "createTip", "createTipText", "createFloatingTip", "mountFloatingTip", "createSkillEffect", "createStatusIcon"];
  factories.forEach((name) => check(new RegExp(`export function ${name}\\b`).test(tip), `保留导出 ${name}`));
  check(/FloatingTextView\.spawn/.test(tip), "createTip / 错误提示走 FloatingTextView");
  check(/FloatingTextView\.mount/.test(tip), "mountFloatingTip 走 FloatingTextView.mount");
  check(/SkillEffectView\.spawn/.test(tip), "createSkillEffect 走 SkillEffectView");
  check(/StatusIconView\.spawn/.test(tip), "createStatusIcon 走 StatusIconView");

  // 三、动态反馈保留且走 prefab + View
  ["showDamageText", "showCombatDelta", "showSkillTip", "showExpGain", "TIPS"].forEach((name) =>
    check(new RegExp(`export (function|const) ${name}\\b`).test(tip), `保留动态反馈 ${name}`));
  check((tip.match(/FloatingTextView\.spawn/g) || []).length >= 5, "五种以上飘字反馈走 prefab + View");

  // 四、调用方 169 处飘字调用未删（抽查主要分布文件仍调用）
  const tipCallers = [
    "assets/ui/core/storage/bag-service.ts",
    "assets/ui/core/storage/growth-service.ts",
    "assets/ui/components/dialogs/SocialDialog.ts",
    "assets/ui/components/dialogs/GuildPanel.ts",
    "assets/ui/Login.ts",
    "assets/ui/core/SkillManager.ts",
    "assets/ui/core/AutoBattle.ts",
    "assets/ui/components/dialogs/MailDialog.ts",
    "assets/ui/Game.ts",
  ];
  tipCallers.forEach((rel) => {
    const src = code(read(rel));
    check(/GameUiHelper\.create(ErrorTip|ErrorTipText|Tip|TipText)\s*\(/.test(src), `${rel} 飘字调用仍在`);
  });

  // 五、prefab 结构 / 三件套 / 场景接线
  const { scriptType } = require("./lib/prefab-builder.cjs");
  const viewTypes = {
    "lib/FloatingText.prefab": "ui/components/common/FloatingTextView.ts.meta",
    "lib/SkillEffect.prefab": "ui/components/common/SkillEffectView.ts.meta",
    "lib/StatusIcon.prefab": "ui/components/common/StatusIconView.ts.meta",
  };
  for (const [rel, metaRel] of Object.entries(viewTypes)) {
    const objs = json(`assets/ui/prefabs/${rel}`);
    check(danglingOf(objs).length === 0, `${rel} 0 dangling（${danglingOf(objs).slice(0, 5).join(",")}）`);
    check(objs.some((o) => o && o.__type__ === scriptType(metaRel)), `${rel} 根挂 View 组件`);
  }
  const floating = json("assets/ui/prefabs/lib/FloatingText.prefab");
  ["tip_message", "tip_error", "damage", "damage_blocked", "damage_miss", "combat_up", "combat_down", "skill", "exp"]
    .forEach((name) => check(floating.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `FloatingText 烘死 ${name}`));
  check(floating.some((o) => o && o.__type__ === "cc.UIOpacity"), "FloatingText 烘死 UIOpacity");
  const tipMessageId = floating.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "tip_message");
  const tipMessageLabel = floating.find((o) => o && o.__type__ === "cc.Label" && o.node?.__id__ === tipMessageId);
  check(tipMessageLabel?._overflow === 2, "tip_message 缩字策略烘死在 prefab（SHRINK）");
  const status = json("assets/ui/prefabs/lib/StatusIcon.prefab");
  ["status_plate", "status_art"].forEach((name) => check(status.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `StatusIcon 烘死 ${name}`));

  for (const [scene, fields] of Object.entries({
    Game: ["floatingTextPrefab", "skillEffectPrefab", "statusIconPrefab"],
    Login: ["floatingTextPrefab"],
    RoleSelector: ["floatingTextPrefab"],
    Loading: ["floatingTextPrefab"],
  })) {
    const src = read(`assets/scenes/${scene}.scene`);
    fields.forEach((field) => check(src.includes(`"${field}"`), `${scene}.scene 接线 ${field}`));
  }
  ["Game", "Login", "RoleSelector", "Loading"].forEach((scene) => {
    const src = read(`assets/ui/${scene}.ts`);
    check(src.includes("FloatingTextView.setPrefab"), `${scene}.ts 注入 FloatingTextView`);
  });

  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = require("./lib/prefab-content.cjs");
  ["FloatingText", "SkillEffect", "StatusIcon"].forEach((name) => {
    check(catalog.includes(`"${name}"`), `catalog 登记 ${name}`);
    check(baseline.includes(`"lib/${name}.prefab": 0`), `baseline 登记 ${name}`);
    check(Boolean(content.STATIC_SAMPLES.find((s) => s.prefab === `lib/${name}.prefab`)), `content 登记 ${name}`);
  });

  // 六、生成器幂等（二次运行 hash 不变）
  const generator = path.join(ROOT, "tools/gen-tip-fx-prefabs.cjs");
  const files = [
    "assets/ui/prefabs/lib/FloatingText.prefab", "assets/ui/prefabs/lib/SkillEffect.prefab",
    "assets/ui/prefabs/lib/StatusIcon.prefab", "assets/scenes/Game.scene",
    "assets/scenes/Login.scene", "assets/scenes/RoleSelector.scene", "assets/scenes/Loading.scene",
  ].map((rel) => path.join(ROOT, rel));
  const before = files.map(sha);
  const r = spawnSync(process.execPath, [generator], { encoding: "utf8", cwd: ROOT });
  const after = files.map(sha);
  check(r.status === 0 && before.every((h, i) => h === after[i]), `生成器二次运行内容 hash 不变（${r.stderr || ""}）`);

  if (failures === 0) console.log("PASS：tip-fx 静态 UI 收敛守点全部通过。");
  else {
    console.log(`FAIL：${failures} 项未通过`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.stack || error.message}`);
  process.exitCode = 1;
}
