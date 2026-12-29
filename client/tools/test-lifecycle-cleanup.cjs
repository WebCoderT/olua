/**
 * 场景卸载生命周期收口守点（#1857 批 7）
 *
 * 盯住三件事：
 *  A. Game.onDestroy 与世界实体清账同源：怪物 / 掉落物的静态 Map 随退场景一起清，
 *     不能只靠 GameMap 的切图路径（回选角 / 退出走不到）。
 *  B. 会话级 Store 的 clear/reset 连订阅一起清：场景卸载会绕过弹窗 onClose，
 *     清仓后再 emit/notify 就是往已销毁节点回调。
 *  C. 角色旧档补齐只做一次：findOnlineRole 是热路径（每帧死亡检测 + 战斗帧落账），
 *     补齐靠 WeakSet 幂等短路，不是每次读都整表规整。
 *
 * 反证：把 A 的 reset 行删掉、把 B 的清订阅改成 emit、把 C 的短路行删掉，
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

/** 切方法体：从签名后的第一个大括号按配对取到收尾，避免注释里的同名干扰 */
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

const gameOk = (src) => {
  const destroy = methodBody(src, "onDestroy() {");
  return /MonsterManager\.reset\(\)/.test(destroy) && /DropManager\.reset\(\)/.test(destroy);
};

const storeOk = (src, signature) => {
  const body = methodBody(src, signature);
  return /this\.listeners = \[\]/.test(body) && !/this\.(emit|notify)\(\)|this\.listeners\.forEach/.test(body);
};

const cacheOk = (src) => {
  const ensure = methodBody(src, "static ensureRoleDefaults(role: Role) {");
  const find = methodBody(src, "static findOnlineRole() {");
  return (
    /private static migratedRoles = new WeakSet<Role>\(\)/.test(src) &&
    /if \(this\.migratedRoles\.has\(role\)\) return;/.test(ensure) &&
    /this\.migratedRoles\.add\(role\)/.test(ensure) &&
    /this\.ensureRoleDefaults\(role\)/.test(find)
  );
};

try {
  const game = read("assets/ui/Game.ts");
  const map = read("assets/ui/features/map-world/GameMap.ts");
  const cache = read("assets/ui/core/storage/role-cache.ts");

  console.log("— A. 世界实体随场景清账 —");
  check("Game.onDestroy 清怪物 / 掉落物", gameOk(game), "只靠 GameMap 切图路径不够，退场景走不到");
  const mapBody = map.slice(0, 3000);
  check("切图路径同一组 reset", /MonsterManager\.reset\(\)/.test(mapBody) && /DropManager\.reset\(\)/.test(mapBody));

  console.log("— B. 会话级 Store 订阅收口 —");
  const stores = [
    ["MailStore", "static clear(): void {"],
    ["AchievementStore", "static clear(): void {"],
    ["LeaderboardStore", "static clear(): void {"],
    ["SocialStore", "static clear(): void {"],
    ["PartyStore", "static clear(): void {"],
    ["GuideStore", "static reset(): void {"],
  ];
  for (const [name, signature] of stores) {
    check(`${name} 清仓清 listeners 且不再通知`, storeOk(read(`assets/ui/core/${name}.ts`), signature));
  }

  console.log("— C. 角色补齐幂等 —");
  check("WeakSet 短路 / 打标 / 读路径仍补齐", cacheOk(cache));

  console.log("— D. 反证 —");
  // CRLF/LF 两种行尾都要能删（源码是 CRLF，硬编码 \n 会匹配 0 次导致反证失效，#2177）
  const brokenGame = game.replace(/ {4}MonsterManager\.reset\(\);\r?\n {4}DropManager\.reset\(\);\r?\n?/, "");
  check("反证：删掉 onDestroy 的 reset 后判定必须红", brokenGame !== game && !gameOk(brokenGame));
  const mail = read("assets/ui/core/MailStore.ts");
  // 源码有 CRLF/LF 两种换行，反证用正则替换避开行尾差异
  const brokenMail = mail.replace(/(\s*)this\.listeners = \[\];(\s*\}\s*\/\*\* 订阅变化)/, "$1this.emit();$2");
  check("反证：MailStore 清仓改回 emit 后判定必须红", brokenMail !== mail && !storeOk(brokenMail, "static clear(): void {"));
  const brokenCache = cache.replace(/\s*if \(this\.migratedRoles\.has\(role\)\) return;/, "");
  check("反证：删掉幂等短路后判定必须红", brokenCache !== cache && !cacheOk(brokenCache));
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ 生命周期收口守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 生命周期收口守点：世界实体清账 / Store 订阅收口 / 补齐幂等 / 反证均通过（#1857 批 7）");
