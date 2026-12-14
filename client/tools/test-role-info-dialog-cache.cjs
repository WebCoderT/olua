#!/usr/bin/env node
/**
 * 角色信息弹窗的开关卡顿优化必须保持，防止回退成「每次开关都整窗重建」。
 *
 * 守四点：
 * A. RoleInfoDialog 开整窗缓存（retainDialogOnClose），首次 build / 重开 reopen 分离，
 *    reopen 只刷数据不 instantiate；洗点确认框在 onClose 收掉。
 * B. RoleInfoBody 提供 refreshAll（不重绑事件），fillSlot 带装备指纹幂等短路，
 *    装备没变就整槽跳过 clearChildren + createGood。
 * C. RoleInShowView.updateCloth / updateWeapon 带指纹判重，几何/装备没变就不 destroy 重建；
 *    但 #527 的「开弹窗拉一次内观几何」语义仍在（syncInAlign 保留 refreshInAlign）。
 * D. 共享的 SpriteSlot.prefab 没有被改（16 处引用，改它波及其他界面）。
 *
 * 用法：node client/tools/test-role-info-dialog-cache.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const dialog = read("assets/ui/components/dialogs/RoleInfoDialog.ts");
const body = read("assets/ui/components/dialogs/RoleInfoBody.ts");
const inShow = read("assets/ui/components/panel/RoleInShowView.ts");
const spriteSlot = JSON.parse(read("assets/ui/prefabs/lib/SpriteSlot.prefab"));

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

// A. 整窗缓存 + build/reopen 分离
check("RoleInfoDialog 开启关闭保留", /retainDialogOnClose\s*=\s*true/.test(dialog));
check("openFrame 传了 reopen 回调", /openFrame\([\s\S]*?\n\s*\);/.test(dialog) && /\(\)\s*=>\s*this\.reopen\(\)/.test(dialog));
check("首次 build 独立方法", /private build\(dialog: Node\)/.test(dialog));
check("重开 reopen 只刷数据不 instantiate", /private reopen\(\)/.test(dialog) && !/instantiate/.test(dialog.slice(dialog.indexOf("private reopen("), dialog.indexOf("private createInShow("))));
check("reopen 调 bodyView.refreshAll", /this\.bodyView\?\.refreshAll\(role\)/.test(dialog));
check("洗点确认框在 onClose 收掉", /protected onClose\(\)[\s\S]*?confirmDialog\?\.destroy\(\)/.test(dialog));

// B. 槽内幂等
check("RoleInfoBody 提供 refreshAll", /public refreshAll\(role: Role\)/.test(body));
check("refreshAll 不重绑（只 updateEquipment/Attributes/Alloc）", !/bindSlots|bindAlloc/.test(body.slice(body.indexOf("public refreshAll("), body.indexOf("/** 单个槽位刷新"))));
check("fillSlot 有装备指纹短路", /slotRendered\.get\(type\)/.test(body) && /fingerprint/.test(body));
const fillSlotBody = body.slice(body.indexOf("private fillSlot("), body.indexOf("/** 由 bind 注入的一键换装回调"));
check("指纹短路在清子节点之前", /const fingerprint[\s\S]*?if \(this\.slotRendered\.get\(type\) === fingerprint\) return;[\s\S]*?removeFromParent/.test(fillSlotBody));
check("换装会更新指纹", /slotRendered\.set\(type, fingerprint\)/.test(body));

// C. 内观指纹判重 + 保留几何刷新语义
check("updateCloth 指纹判重", /private clothKey/.test(inShow) && /key === this\.clothKey/.test(inShow));
check("updateWeapon 指纹判重", /private weaponKey/.test(inShow) && /key === this\.weaponKey/.test(inShow));
check("指纹覆盖几何（refreshInAlign 覆写字段）", /pos: source\.inPosition/.test(inShow) && /pos: weapon\.inPosition/.test(inShow));
check("弹窗仍调 refreshInAlign（#527 语义保留）", /refreshInAlign\(\)/.test(dialog));
check("syncInAlign 回执走幂等 refreshInShow", /syncInAlign\(\)[\s\S]*?refreshInShow\(latest\)/.test(dialog));

// D. 共享 prefab 未被改（仍只有根节点、无静态子节点）
const root = spriteSlot.find((x) => x && x.__type__ === "cc.Node" && x._name === "SpriteSlot");
check("SpriteSlot.prefab 保持单节点（无静态子节点）", !!root && (!root._children || root._children.length === 0));

if (failures === 0) {
  console.log("[role-info-dialog-cache] PASS");
} else {
  console.error(`[role-info-dialog-cache] FAIL (${failures})`);
  process.exitCode = 1;
}
