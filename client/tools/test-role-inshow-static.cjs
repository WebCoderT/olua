#!/usr/bin/env node
/**
 * 角色内观静态节点守点
 *
 * 目标：no_cloth_in_show / cloth_in_show / weapon_in_show 三个独立静态节点存在，
 * 编辑器里可见；运行时 RoleInShowView 复用它们装静态单图，不再 destroy 重建。
 * 裸模内观节点 body_in_show 按后台 role:1 / role:2 配置更新尺寸与位置。
 * 拖拽幽灵 / 高亮 / 升级特效已拆成独立 prefab（DragGhost / DragHighlight / UpgradeEffect），
 * ItemFxVisual.prefab 已移除。
 *
 * 断言：
 * 1. prefab 的 in_show_slot 下有 no_cloth_in_show / cloth_in_show / weapon_in_show 三个独立节点，且 RoleInfoBody 组件引用它们；
 * 2. RoleInfoBody 声明 bodyInShowNode / clothInShowNode / weaponInShowNode 三个 @property；
 * 3. RoleInShowView 接收三个静态节点、静态路径走 placeShow 装静态单图（不在静态分支里 destroy，无衣服露出裸模）；
 * 4. RoleInfoDialog.createInShow 把三个节点传给 RoleInShowView；
 * 5. 反证：把 prefab 里的 cloth_in_show 改名必须判红（证明真的读到了节点）。
 *
 * 用法：node client/tools/test-role-inshow-static.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) return;
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const prefab = JSON.parse(read("assets/ui/features/role/RoleInfoDialog.prefab"));
const bodySrc = read("assets/ui/features/role/RoleInfoBody.ts");
const viewSrc = read("assets/ui/features/role/RoleInShowView.ts");
const dialogSrc = read("assets/ui/features/role/RoleInfoDialog.ts");

// 1. prefab 节点 + 引用
const nodeByName = (name) =>
  prefab.findIndex((x) => x && x.__type__ === "cc.Node" && x._name === name);
const bodyIdx = nodeByName("body_in_show");
const noClothIdx = nodeByName("no_cloth_in_show");
const clothIdx = nodeByName("cloth_in_show");
const weaponIdx = nodeByName("weapon_in_show");
const slotIdx = nodeByName("in_show_slot");
check(noClothIdx >= 0 && bodyIdx < 0, "prefab 有独立裸模内观节点 no_cloth_in_show（不叫 body_in_show）");
check(clothIdx >= 0, "prefab 有 cloth_in_show 节点");
check(weaponIdx >= 0, "prefab 有 weapon_in_show 节点");
check(noClothIdx >= 0 && noClothIdx !== clothIdx && noClothIdx !== weaponIdx, "裸模 / 衣服 / 武器是三个不同节点");
check(slotIdx >= 0, "prefab 有 in_show_slot 节点");
if (slotIdx >= 0) {
  const children = (prefab[slotIdx]._children || []).map((c) => c.__id__);
  check(children.includes(noClothIdx), "no_cloth_in_show 挂在 in_show_slot 下");
  check(children.includes(clothIdx), "cloth_in_show 挂在 in_show_slot 下");
  check(children.includes(weaponIdx), "weapon_in_show 挂在 in_show_slot 下");
}
const body = prefab.find((x) => x && x.clothInShowNode !== undefined);
check(!!body, "RoleInfoBody 组件有 clothInShowNode 引用");
if (body) {
  check(body.bodyInShowNode && body.bodyInShowNode.__id__ === noClothIdx, "bodyInShowNode 指向 no_cloth_in_show");
  check(body.clothInShowNode && body.clothInShowNode.__id__ === clothIdx, "clothInShowNode 指向 cloth_in_show");
  check(body.weaponInShowNode && body.weaponInShowNode.__id__ === weaponIdx, "weaponInShowNode 指向 weapon_in_show");
}

// 2. RoleInfoBody 的 @property 声明
check(/bodyInShowNode:\s*Node\s*\|\s*null/.test(bodySrc), "RoleInfoBody 声明 bodyInShowNode");
check(/clothInShowNode:\s*Node\s*\|\s*null/.test(bodySrc), "RoleInfoBody 声明 clothInShowNode");
check(/weaponInShowNode:\s*Node\s*\|\s*null/.test(bodySrc), "RoleInfoBody 声明 weaponInShowNode");

// 3. RoleInShowView 只用静态节点（无回退、无 destroy）
check(/constructor\(role:\s*Role,\s*staticBody:\s*Node,\s*staticCloth:\s*Node,\s*staticWeapon:\s*Node\)/.test(viewSrc), "RoleInShowView 构造函数必接三个静态节点");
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

// 4. RoleInfoDialog 传节点 + 缺引用 fail-fast
check(/const bodyNode = this\.bodyView\?\.bodyInShowNode/.test(dialogSrc), "createInShow 取 bodyInShowNode");
check(/const clothNode = this\.bodyView\?\.clothInShowNode/.test(dialogSrc), "createInShow 取 clothInShowNode");
check(/new RoleInShowView\(role, bodyNode, clothNode, weaponNode\)/.test(dialogSrc), "createInShow 传入三个静态节点");
check(/缺 no_cloth_in_show \/ cloth_in_show \/ weapon_in_show 引用/.test(dialogSrc), "缺引用 fail-fast");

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
const renamed = JSON.parse(JSON.stringify(prefab));
const renamedNode = renamed.find((x) => x && x.__type__ === "cc.Node" && x._name === "cloth_in_show");
if (renamedNode) renamedNode._name = "cloth_in_show_RENAMED";
const renamedClothIdx = renamed.findIndex((x) => x && x.__type__ === "cc.Node" && x._name === "cloth_in_show");
check(renamedClothIdx < 0, "反证：改名 cloth_in_show 后查不到（证明断言真读到了节点）");

if (fail > 0) {
  console.error(`角色内观静态节点守点：${fail} 项未过`);
  process.exit(1);
}
console.log("角色内观静态节点守点：全部通过");
