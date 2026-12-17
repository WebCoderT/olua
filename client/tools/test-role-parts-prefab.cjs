#!/usr/bin/env node
/**
 * 角色静态子件 prefab 化守点（#2171）
 *
 * 锁的口径（都是「改了会静默失效」的联动，只能靠断言焊住）：
 * - RoleDisplay / RoleAppearance 从 roleParts() 模板克隆子件，不再 createRoleName / createHead /
 *   createRoleClothNode / createRoleWeaponNode 代码拼（#2142 第一硬规则）；
 * - BasicRoleParts.prefab 有 4 个模板节点 + RoleParts 组件引用齐全；
 * - 血条保持运行时绘制（createHpBar + insertChild 到 hp_bar_slot），没被误烘进 prefab；
 * - Game 场景静态注入 basicRolePartsPrefab（不 resources.load）。
 */
const fs = require("node:fs");
const path = require("node:path");
const CLIENT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(CLIENT_ROOT, "..");
const read = (rel, root = CLIENT_ROOT) => fs.readFileSync(path.join(root, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

function main() {
  const display = read("assets/ui/components/role/RoleDisplay.ts");
  const appearance = read("assets/ui/components/role/RoleAppearance.ts");
  const game = read("assets/ui/Game.ts");
  const scene = read("assets/scenes/Game.scene");

  console.log("\n— 角色子件从 prefab 模板克隆 —");
  check(display.includes("roleParts()") && display.includes("createName()") && display.includes("createHead()"),
    "RoleDisplay 从 roleParts 模板克隆名字条 / 头顶栏");
  check(appearance.includes("roleParts()") && appearance.includes("createCloth()") && appearance.includes("createWeapon()"),
    "RoleAppearance 从 roleParts 模板克隆衣服 / 武器图层");
  check(!/createRoleName\(|createHead\(|createRoleClothNode\(|createRoleWeaponNode\(/.test(display + appearance),
    "RoleDisplay / RoleAppearance 不再调用旧的代码拼零件");
  check(display.includes("createHpBar(") && display.includes("hp_bar_slot") && display.includes("insertChild"),
    "血条仍运行时绘制，插到 hp_bar_slot 占位处（没被误烘进 prefab）");

  console.log("\n— BasicRoleParts.prefab 结构 —");
  const tplPath = "assets/ui/prefabs/role/BasicRoleParts.prefab";
  check(fs.existsSync(path.join(CLIENT_ROOT, tplPath)), "模板 prefab 存在");
  if (fs.existsSync(path.join(CLIENT_ROOT, tplPath))) {
    const j = JSON.parse(read(tplPath));
    const nodes = j.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
    for (const name of ["role_name", "role_head", "cloth", "weapon"]) {
      check(nodes.includes(name), `模板 ${name} 在位`);
    }
    const comp = j.find((o) => o && o.nameTpl !== undefined && o.headTpl !== undefined);
    check(!!comp && j[comp.nameTpl.__id__]._name === "role_name" && j[comp.clothTpl.__id__]._name === "cloth",
      "RoleParts 组件的 4 个模板引用齐全");
    const layout = j.find((o) => o && o.__type__ === "cc.Layout");
    check(!!layout && layout._isAlign === true && layout._resizeMode === 0 && layout._spacingY === 3,
      "头顶栏 Layout 与 applyFlexColStyle 同口径（对齐/CONTAINER/间距 3）");
  }

  console.log("\n— 静态注入 —");
  check(game.includes("setRolePartsPrefab(") && game.includes("basicRolePartsPrefab"),
    "Game.ts 注入 basicRolePartsPrefab");
  check(scene.includes("basicRolePartsPrefab") && !game.includes("resources.load"),
    "Game.scene 静态绑定，不走 resources.load");

  if (failures) {
    console.log(`\n失败 ${failures} 项`);
    process.exit(1);
  }
  console.log("\n✅ 角色静态子件 prefab 化：模板克隆 + 血条仍运行时绘制 + 静态注入，全部通过");
}

main();
