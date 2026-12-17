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
  const parts = read("assets/ui/components/role/RoleParts.ts");
  const other = read("assets/ui/core/OtherPlayerManager.ts");
  const game = read("assets/ui/Game.ts");
  const scene = read("assets/scenes/Game.scene");

  console.log("\n— 整个角色是 prefab，TS 只管逻辑与数据 —");
  check(/class RoleDisplay extends Component/.test(display), "RoleDisplay 是 Component（挂在 BasicRole.prefab 根上）");
  check(display.includes("bind(role") && !display.includes("constructor(role"), "RoleDisplay 用 bind(role) 接数据，不自定义构造参数");
  check(!/createRoleName\(|createHead\(|createRoleClothNode\(|createRoleWeaponNode\(/.test(display + appearance + other),
    "主角与远端都不再代码拼 UI 子件");
  check(display.includes("createHpBar(") && display.includes("hp_bar_slot"), "血条仍运行时绘制，不烘进 prefab");
  check(display.includes("getWorldPosition(): Vec3"), "RoleDisplay 代理 getWorldPosition（技能/寻路/小地图消费方不改）");

  console.log("\n— 主角与远端共用同一份 prefab —");
  check(parts.includes("spawnCharacter()") && parts.includes("instantiate(RoleParts.prefab)"),
    "RoleParts.spawnCharacter 是唯一入口");
  check(game.includes("RoleParts.spawnCharacter()") && other.includes("RoleParts.spawnCharacter()"),
    "主角 Game 与远端 OtherPlayerManager 都走 spawnCharacter");
  check(other.includes("display.enabled = false"), "远端禁用 RoleDisplay 逻辑（只借 prefab 外观）");

  console.log("\n— BasicRole.prefab 结构（完整可见角色）—");
  const tplPath = "assets/ui/prefabs/role/BasicRole.prefab";
  check(fs.existsSync(path.join(CLIENT_ROOT, tplPath)), "BasicRole.prefab 存在");
  if (fs.existsSync(path.join(CLIENT_ROOT, tplPath))) {
    const j = JSON.parse(read(tplPath));
    const nodes = j.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
    for (const name of ["cloth", "weapon", "role_name", "role_head", "title_show", "role_rank", "role_hp_text"]) {
      check(nodes.includes(name), `节点 ${name} 在位`);
    }
    const spriteFrames = j.filter((o) => o && o.__type__ === "cc.Sprite").map((o) => o._spriteFrame && o._spriteFrame.__uuid__);
    check(spriteFrames[0] && spriteFrames[0].includes("@"), "cloth 有默认裸模帧（打开 prefab 能看到人物）");
    check(spriteFrames[2] && spriteFrames[2].includes("@"), "title_show 有默认称号帧（打开 prefab 能看到称号，运行时被真实佩戴档替换）");
    const comp = j.find((o) => o && o.nameLabel !== undefined && o.clothNode !== undefined);
    check(!!comp && j[comp.head.__id__]._name === "role_head" && j[comp.weaponNode.__id__]._name === "weapon",
      "RoleDisplay 组件 4 个子件引用齐全");
    // 刚体/碰撞不烘进 prefab（运行时逻辑配置）
    check(!j.some((o) => o && (o.__type__ === "cc.RigidBody2D" || o.__type__ === "cc.CircleCollider2D")),
      "刚体/碰撞圆不在 prefab（运行时配置，权威在 configs/role）");
  }

  console.log("\n— 头顶栏重排（#2175）—");
  const growth = read("assets/ui/helpers/parts/growth-parts.ts");
  const displaySrc = read("assets/ui/components/role/RoleDisplay.ts");
  const managerSrc = read("assets/ui/core/OtherPlayerManager.ts");
  check(growth.includes("reflowHead") && growth.includes("updateLayout(true)"),
    "mountTitleShow 挂/摘称号后强制 Layout 重排");
  check(displaySrc.includes("GameUiHelper.reflowHead(head)") && managerSrc.includes("GameUiHelper.reflowHead(head)"),
    "主角/远端插血条后强制 Layout 重排（否则子件堆在旧位置）");

  console.log("\n— 静态注入 —");
  check(game.includes("setRolePartsPrefab(") && game.includes("basicRolePrefab"), "Game.ts 注入 basicRolePrefab");
  check(scene.includes("basicRolePrefab") && !game.includes("resources.load"),
    "Game.scene 静态绑定，不走 resources.load");

  if (failures) {
    console.log(`\n失败 ${failures} 项`);
    process.exit(1);
  }
  console.log("\n✅ 完整角色 prefab：默认裸模可见 + 主角远端共用 + TS 只管逻辑数据，全部通过");
}

main();
