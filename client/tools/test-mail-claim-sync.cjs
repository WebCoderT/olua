#!/usr/bin/env node
/**
 * 邮件领取后同步服务端权威角色快照 + 刷新背包守点
 *
 * 背景：邮件附件由服务端 `grantAll` 直接改背包 / 元宝 / 经验，领取回执只带收件箱，
 * 不带整份背包网格。客户端若只更新收件箱，本地角色缓存仍是旧的 —— 玩家得重选
 * 角色（`RoleApi.select` 重取完整角色）才看得见附件。守点钉住领取后的权威对齐链路：
 * A. `claim` 成功 / `claimAll` 领到至少一封时触发同步；`read` / `remove` 不触发；
 * B. 同步走 `RoleApi.detail` → `cacheServerRole` → `updateRoleData` → `refreshBag`；
 * C. 失败静默，不改变领取结果；
 * D. 反证：拿掉 `refreshBag()` 后判定必须红。
 *
 * 用法：node client/tools/test-mail-claim-sync.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const store = read("assets/ui/core/MailStore.ts");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const method = (sig) => {
  const at = store.indexOf(sig);
  if (at < 0) return "";
  const next = store.indexOf("\n  static ", at + sig.length);
  return next < 0 ? store.slice(at) : store.slice(at, next);
};

const claim = method("static async claim(");
const claimAll = method("static async claimAll(");
const readMethod = method("static async read(");
const removeMethod = method("static async remove(");
const sync = method("private static async syncRoleAfterClaim(");
const run = method("private static async run(");

// ── A. 触发时机 ──
check("claim 成功后同步角色快照", /if \(result\.ok\) await this\.syncRoleAfterClaim\(\)/.test(claim));
check("claimAll 领到至少一封时同步角色快照", /if \(result\.claimedCount > 0\) await this\.syncRoleAfterClaim\(\)/.test(claimAll));
check("read / remove 不触发角色同步", !/syncRoleAfterClaim/.test(readMethod) && !/syncRoleAfterClaim/.test(removeMethod));
check("run 公共壳不承担角色同步（避免标已读/删除误触发）", !/syncRoleAfterClaim/.test(run));

// ── B. 权威对齐链路 ──
check("同步入口存在且取当前在线角色", /StorageManager\.findOnlineRole\(\)/.test(sync));
check("用 RoleApi.detail 静默拉服务端权威角色", /RoleApi\.detail\(online\.id,\s*\{\s*silent:\s*true\s*\}\)/.test(sync));
check("写回本地角色缓存与 revision", /StorageManager\.cacheServerRole\(fresh\)/.test(sync));
check("刷信息栏与订阅弹窗", /RoleUIManager\.updateRoleData\(role\)/.test(sync));
check("刷背包弹窗（开着也能立即看到附件）", /RoleUIManager\.refreshBag\(\)/.test(sync));
check("刷背包前先落缓存（refreshBag 读的是缓存里的角色）", sync.indexOf("cacheServerRole") < sync.indexOf("refreshBag"));

// ── C. 失败不改变领取结果 ──
check("同步失败被 catch 静默，不抛出影响领取", /try \{[\s\S]*\} catch \{\s*\/\/ 领取已成功/.test(sync));

// ── D. 反证 ──
const judge = (src) =>
  /if \(result\.ok\) await this\.syncRoleAfterClaim\(\)/.test(src) &&
  /if \(result\.claimedCount > 0\) await this\.syncRoleAfterClaim\(\)/.test(src) &&
  /RoleUIManager\.refreshBag\(\)/.test(src) &&
  /StorageManager\.cacheServerRole\(fresh\)/.test(src);
const broken = store.replace(/RoleUIManager\.refreshBag\(\);/, "");
check("反证：删掉 refreshBag 后判定必须红", broken !== store && !judge(broken));

if (failures) {
  console.log(`\n✗ 邮件领取同步守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n邮件领取同步守点：13 项通过");
