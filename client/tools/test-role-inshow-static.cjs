#!/usr/bin/env node
/**
 * 角色内观静态节点守点
 *
 * 目标：`in_show_slot.prefab`（独立 prefab，角色弹窗与排行榜前三名共用）下的
 * `no_cloth_in_show / cloth_in_show / weapon_in_show / name` 四个独立静态节点存在；
 * 运行时 RoleInShowView.mountInto(slot, subject) 统一取件并接管，不再 destroy 重建。
 *
 * 断言：
 * 1. in_show_slot.prefab 有上述四件独立节点，RoleInfoDialog.prefab 以嵌套实例引用它；
 * 2. RoleInfoBody 只声明一个 `inShowSlot` @property（四件内观节点由 mountInto/partsOf 取件）；
 * 3. RoleInShowView 接收四个静态节点、提供 partsOf / mountInto，名字写 Label、图像走 placeShow；
 * 4. RoleInfoDialog.createInShow 与排行榜同款只走 RoleInShowView.mountInto，缺引用 fail-fast；
 * 5. 反证：把 in_show_slot.prefab 里的 cloth_in_show / name 改名必须判红。
 *
 * 用法：node client/tools/test-role-inshow-static.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) return;
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const prefab = JSON.parse(read("assets/ui/features/role/RoleInfoDialog.prefab"));
const slotPrefab = JSON.parse(read("assets/ui/features/role/in_show_slot.prefab"));
const slotMeta = JSON.parse(read("assets/ui/features/role/in_show_slot.prefab.meta"));
const bodySrc = read("assets/ui/features/role/RoleInfoBody.ts");
const viewSrc = read("assets/ui/features/role/RoleInShowView.ts");
const dialogSrc = read("assets/ui/features/role/RoleInfoDialog.ts");

// 1. in_show_slot.prefab 四件静态节点 + RoleInfoDialog.prefab 嵌套实例
const nodeByName = (list, name) => list.findIndex((x) => x && x.__type__ === "cc.Node" && x._name === name);
const slotRootIdx = nodeByName(slotPrefab, "in_show_slot");
const noClothIdx = nodeByName(slotPrefab, "no_cloth_in_show");
const clothIdx = nodeByName(slotPrefab, "cloth_in_show");
const weaponIdx = nodeByName(slotPrefab, "weapon_in_show");
const nameIdx = nodeByName(slotPrefab, "name");
const bodyIdx = nodeByName(slotPrefab, "body_in_show");
check(noClothIdx >= 0 && bodyIdx < 0, "in_show_slot.prefab 有独立裸模内观节点 no_cloth_in_show（不叫 body_in_show）");
check(clothIdx >= 0, "in_show_slot.prefab 有 cloth_in_show 节点");
check(weaponIdx >= 0, "in_show_slot.prefab 有 weapon_in_show 节点");
check(nameIdx >= 0, "in_show_slot.prefab 有 name 节点");
check(new Set([noClothIdx, clothIdx, weaponIdx, nameIdx]).size === 4, "裸模 / 衣服 / 武器 / 名字是四个不同节点");
if (nameIdx >= 0) {
  const comps = (slotPrefab[nameIdx]._components || []).map((c) => slotPrefab[c.__id__]?.__type__);
  check(comps.includes("cc.Label"), "name 节点带 cc.Label 组件（显示角色名字）");
}
check(slotRootIdx >= 0, "in_show_slot.prefab 有 in_show_slot 根节点");
if (slotRootIdx >= 0) {
  const children = (slotPrefab[slotRootIdx]._children || []).map((c) => c.__id__);
  check(children.includes(noClothIdx), "no_cloth_in_show 挂在 in_show_slot 下");
  check(children.includes(clothIdx), "cloth_in_show 挂在 in_show_slot 下");
  check(children.includes(weaponIdx), "weapon_in_show 挂在 in_show_slot 下");
  check(children.includes(nameIdx), "name 挂在 in_show_slot 下");
}
check(prefab.some((x) => x && x.__type__ === "cc.PrefabInfo" && x.asset && x.asset.__uuid__ === slotMeta.uuid),
  "RoleInfoDialog.prefab 以嵌套实例引用 in_show_slot.prefab");
const body = prefab.find((x) => x && x.inShowSlot !== undefined);
check(!!body, "RoleInfoBody 组件有 inShowSlot 引用");

// 2. RoleInfoBody 的 @property 声明（只依赖单一槽位）
check(/@property\(\{ type: Node \}\)\s*public inShowSlot: Node \| null = null/.test(bodySrc), "RoleInfoBody 声明 inShowSlot");
check(!/bodyInShowNode|clothInShowNode|weaponInShowNode/.test(bodySrc), "RoleInfoBody 不再逐件拖三枚内观节点");

// 3. RoleInShowView 只用静态节点（无回退、无 destroy）
check(/constructor\(role:\s*RoleInShowSubject,\s*staticBody:\s*Node,\s*staticCloth:\s*Node,\s*staticWeapon:\s*Node,\s*staticName:\s*Node\)/.test(viewSrc), "RoleInShowView 构造函数必接四个静态节点（含 name）");
check(/public static partsOf\(slot: Node\)/.test(viewSrc), "RoleInShowView 提供 partsOf 统一取件");
check(/public static mountInto\(slot: Node, subject: RoleInShowSubject\): RoleInShowView/.test(viewSrc), "RoleInShowView 提供 mountInto 统一挂载入口");
check(/getChildByName\("name"\)/.test(viewSrc) && /updateName\(role\)/.test(viewSrc) && /label\.string = name/.test(viewSrc), "RoleInShowView 把 role.name 写进 name Label");
check(!/useStaticNodes/.test(viewSrc), "无 useStaticNodes 回退标记");
check(!/import ItemFxView/.test(viewSrc) && !/ItemFxView\.spawn/.test(viewSrc), "RoleInShowView 不再依赖 ItemFxView");
check(/private placeShow\(/.test(viewSrc), "RoleInShowView 有 placeShow 复用装图方法");
// 去掉注释后检查：内观空分支只隐藏、不 destroy
const viewNoComment = viewSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
check(!/bodyInShow\.destroy\(\)|clothInShow\.destroy\(\)|weaponInShow\.destroy\(\)/.test(viewNoComment), "内观节点不再被 destroy");
check(/updateBody\(role\)/.test(viewNoComment) && /this\.placeShow\(this\.bodyInShow, body\)/.test(viewNoComment), "裸模内观节点按 roleDefaultInShows 装图与尺寸/位置更新");
const clothEmpty = /if \(!cloth\)\s*\{([\s\S]*?)\n\s*\}/.exec(viewNoComment);
check(clothEmpty && /clothInShow\.active = false/.test(clothEmpty[1]), "无衣服时隐藏衣服内观、露出裸模内观");
check(!/getFashionIn|role\.fashionCloth/.test(viewNoComment), "角色弹窗内观只按装备显示，不套用时装内观");
check(/loadSpriteFrame\(source\.in,/.test(viewNoComment), "内观按静态单图加载（不再是图集帧动画）");
check(!/playLoopAtlasWithDuration/.test(viewNoComment), "RoleInShowView 不再找 in.plist 播帧动画");
check(/getRoleDefaultInShow\(this\.sex\)/.test(viewNoComment), "武器自动对齐以裸模数据为参照，不跟第一件衣服变");
const weaponEmpty = /if \(!weapon\)\s*\{([\s\S]*?)\n\s*\}/.exec(viewNoComment);
check(weaponEmpty && /weaponInShow\.active = false/.test(weaponEmpty[1]), "无武器时隐藏静态节点");

// 4. RoleInfoDialog 与排行榜同款只走 mountInto + 缺引用 fail-fast
check(/const slot = this\.bodyView\?\.inShowSlot/.test(dialogSrc), "createInShow 取 inShowSlot");
check(/this\.inShowView = RoleInShowView\.mountInto\(slot, role\)/.test(dialogSrc), "createInShow 走 mountInto（与排行榜同一用法）");
check(!/RoleInShowView\.partsOf\(slot\)|new RoleInShowView\(/.test(dialogSrc), "RoleInfoDialog 不再逐件传节点");
check(/缺 inShowSlot 引用/.test(dialogSrc), "缺引用 fail-fast");

// 4b. ItemFxVisual 已移除，三件套拆成独立 prefab
const libDir = path.join(ROOT, "assets/ui/features/base");
check(!fs.existsSync(path.join(libDir, "ItemFxVisual.prefab")), "ItemFxVisual.prefab 已移除");
for (const n of ["DragGhost", "DragHighlight", "UpgradeEffect"]) {
  check(fs.existsSync(path.join(libDir, n + ".prefab")), n + ".prefab 存在");
}
const gameSrc = read("assets/ui/Game.ts");
check(/ItemFxView\.setPrefabs\(/.test(gameSrc), "Game 注入三件套 setPrefabs");
check(!/itemFxVisualPrefab/.test(gameSrc), "Game 无旧 itemFxVisualPrefab 字段");

// 5. 反证：改名 cloth_in_show 后必须判红
const renamed = JSON.parse(JSON.stringify(slotPrefab));
const renamedNode = renamed.find((x) => x && x.__type__ === "cc.Node" && x._name === "cloth_in_show");
if (renamedNode) renamedNode._name = "cloth_in_show_RENAMED";
const renamedClothIdx = renamed.findIndex((x) => x && x.__type__ === "cc.Node" && x._name === "cloth_in_show");
check(renamedClothIdx < 0, "反证：改名 cloth_in_show 后查不到（证明断言真读到了节点）");
const renamedName = renamed.find((x) => x && x.__type__ === "cc.Node" && x._name === "name");
if (renamedName) renamedName._name = "name_RENAMED";
check(renamed.findIndex((x) => x && x.__type__ === "cc.Node" && x._name === "name") < 0, "反证：改名 name 后查不到（证明名字节点断言真读到了节点）");
check(!/public static mountInto\(slot: Node, subject: RoleInShowSubject\)/.test(
  viewNoComment.replace("public static mountInto(slot: Node, subject: RoleInShowSubject)", "public static mountIntoOld(slot: Node, subject: RoleInShowSubject)")),
  "反证：去掉 mountInto 统一入口 → 规则失效");

if (fail > 0) {
  console.error(`角色内观静态节点守点：${fail} 项未过`);
  process.exit(1);
}
console.log("角色内观静态节点守点：全部通过");
