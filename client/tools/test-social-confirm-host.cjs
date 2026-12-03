/**
 * 社交三件确认框同构段收口守点（#1857 批 6）
 *
 * 好友 / 队伍 / 帮会三件都要「弹不可逆操作的二选一 → 关窗 / 再弹一个前收掉旧的」。
 * 原先逐字复制 `confirmDialog` 字段 + `confirm`/`closeConfirm` 两个方法（jscpd ≥120 token 命中），
 * 现收进 dialog-kit 的组合件 ConfirmHost；三件只留薄委托方法（守点 test-dialog-confirm-guard
 * 要求 `this.confirm(` 与 `closeConfirm()` 在方法体内可见）。继承体系不同（两个 BaseDialog +
 * 一个普通类），故用组合而非继承基类。
 *
 * 反证：把委托改回自拼、把 ConfirmHost 的主体掏空、给某件加回 confirmDialog 字段，
 * 同一判定必须红 —— 证明守点抓得住回归。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

/** 切方法体：从签名后的第一个大括号按配对取到收尾 */
function methodBody(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
}

const THREE = ["SocialDialog", "PartyDialog", "GuildPanel"];

/** ConfirmHost 自身：确认框主体在这里，且只有一份 */
function hostOk(src) {
  return (
    /export class ConfirmHost \{/.test(src) &&
    /private dialog: Node \| null = null;/.test(src) &&
    /new ConfirmDialog\(\{/.test(src) &&
    /LayerManager\.addDialogToUILayer\(dialog\)/.test(src) &&
    /getText\("label_confirm_ok"\)/.test(src) &&
    /this\.dialog = null;[\s\S]*onConfirm\(\)/.test(src) &&
    /closeConfirm\(\): void \{/.test(src) &&
    /if \(this\.dialog && isValid\(this\.dialog\)\) this\.dialog\.destroy\(\);/.test(src)
  );
}

/** 某件：持有 ConfirmHost、confirm/closeConfirm 薄委托、没有自己的 confirmDialog 字段 */
function dialogOk(src) {
  const confirm = methodBody(src, "private confirm(title: string, message: string, onConfirm: () => void)");
  const close = methodBody(src, "private closeConfirm()");
  return (
    /private confirmHost = new ConfirmHost\(\)/.test(src) &&
    /this\.confirmHost\.confirm\(title, message, onConfirm\)/.test(confirm) &&
    /this\.confirmHost\.closeConfirm\(\)/.test(close) &&
    !/new ConfirmDialog\(/.test(src) &&
    !/confirmDialog/.test(src)
  );
}

try {
  const kit = read("assets/ui/components/dialogs/dialog-kit.ts");
  console.log("— A. ConfirmHost 承载确认框主体 —");
  check("dialog-kit 导出 ConfirmHost，主体完整", hostOk(kit), "主体应只有一份，在组合件里");

  console.log("— B. 三件薄委托、字段清零 —");
  for (const name of THREE) {
    const src = read(`assets/ui/components/dialogs/${name}.ts`);
    check(`${name} 持有 ConfirmHost 且委托、无自拼/旧字段`, dialogOk(src));
  }

  console.log("— D. 反证 —");
  const brokenKit = kit
    .replace("    LayerManager.addDialogToUILayer(dialog);", "    // 反证：去掉挂层")
    .replace(/new ConfirmDialog\(\{[\s\S]*?\n    \}\);/, "const dialog = null;");
  check("反证：掏空 ConfirmHost 主体后判定必须红", brokenKit !== kit && !hostOk(brokenKit));

  const social = read("assets/ui/components/dialogs/SocialDialog.ts");
  const brokenSocial = social.replace(
    "    this.confirmHost.confirm(title, message, onConfirm);",
    "    const dialog = new ConfirmDialog({ title, message, confirmText: '', cancelText: '', onConfirm, onCancel: () => {} });",
  );
  check("反证：SocialDialog 委托改回自拼后判定必须红", brokenSocial !== social && !dialogOk(brokenSocial));

  const guild = read("assets/ui/components/dialogs/GuildPanel.ts");
  const brokenGuild = guild.replace(
    "  private confirmHost = new ConfirmHost();",
    "  private confirmDialog: Node | null = null;\n  private confirmHost = new ConfirmHost();",
  );
  check("反证：GuildPanel 加回 confirmDialog 字段后判定必须红", brokenGuild !== guild && !dialogOk(brokenGuild));
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ 社交确认框收口守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 社交三件确认框收口守点：ConfirmHost 主体 / 三件薄委托 / 反证均通过（#1857 批 6）");
