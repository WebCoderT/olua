#!/usr/bin/env node
/**
 * 右键菜单业务规则守点（2026-12-20 用户拍板）
 *
 * 三条规则：
 * 1. **装备没有右键菜单**：左右键都直接穿戴（useGood 内部对装备走 equipFromBag）；
 * 2. **其他物品**：左键使用，右键菜单只有「使用 / 批量使用」两项；
 * 3. 样式按物品详情弹窗口径：九宫格背景直接挂根节点，随内容高度伸缩。
 *
 * 本守点锁住：
 * - 配置表 buildContextMenu 只产出 use / useAll，装备整行 false；
 * - BagDialog 点击分发：装备右键走 useGood 不弹菜单；空菜单不弹；
 * - prefab 根节点有九宫格 Sprite、Panel 自带 baked_vector_plate 被隐藏；
 * - 反证：把可用性改回装备可弹 / 加回 sell 项，必须判红。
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

const cfg = read("assets/configs/context-menu.ts");
const bag = read("assets/ui/components/dialogs/BagDialog.ts");
const prefab = JSON.parse(read("assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"));

// 1. 可用性表：装备整行 false，其他类只有 use / useAll 可为 true
const equipRow = /\[GOOD_TYPE\.EQUIPMENT\]:\s*\{([^}]*)\}/.exec(cfg);
check(!!equipRow, "可用性表含 EQUIPMENT 行");
if (equipRow) {
  const row = equipRow[1];
  check(!/use:\s*true/.test(row) && !/useAll:\s*true/.test(row), "装备 use/useAll 均为 false");
  check(!/equip:\s*true/.test(row), "装备 equip 为 false（不进菜单）");
}
const availBlock = /CONTEXT_MENU_AVAILABILITY[^=]*=\s*\{([\s\S]*?)\n\};/.exec(cfg);
check(!!availBlock, "可用性表存在");
if (availBlock) {
  const body = availBlock[1];
  check(!/sell:\s*true/.test(body), "任何大类都不允许 sell 进菜单");
  check(!/discard:\s*true/.test(body), "任何大类都不允许 discard 进菜单");
  check(!/equip:\s*true/.test(body), "任何大类都不允许 equip 进菜单");
}

// 2. buildContextMenu 只产出 use / useAll（sell 价签判断已删）
check(!/action === "sell"/.test(cfg), "buildContextMenu 无 sell 价签分支");
check(/action === "useAll"/.test(cfg) && /count > 1/.test(cfg), "useAll 仅数量 > 1 时出现");

// 3. BagDialog 点击分发：装备右键直接穿戴、空菜单不弹
check(/isEquipment\(good\)/.test(bag), "BagDialog 引入 isEquipment 判装备");
check(/action === "menu" && good && isEquipment\(good\)/.test(bag), "装备右键走穿戴分支");
check(/StorageManager\.useGood\(row, col\)/.test(bag), "装备右键调 useGood（内部穿戴）");
check(/buildContextMenu\(good, count\)\.length === 0/.test(bag), "空菜单不弹");

// 4. prefab 根节点九宫格背景（与物品详情同款 uuid）
const root = prefab[1];
const rootSprite = root._components.map((c) => prefab[c.__id__]).find((x) => x && x.__type__ === "cc.Sprite");
check(!!rootSprite, "右键菜单根节点挂 cc.Sprite");
if (rootSprite) {
  check(/0b733b0a/.test(JSON.stringify(rootSprite._spriteFrame)), "根节点背景是登录同款九宫格图");
  check(rootSprite._type === 1, "根节点 Sprite 为 SLICED（九宫格）");
}
// Panel 自带 baked_vector_plate 被隐藏（propertyOverride _active=false）
const overrides = prefab.filter((x) => x && x.__type__ === "CCPropertyOverrideInfo");
check(
  overrides.some((o) => Array.isArray(o.propertyPath) && o.propertyPath[0] === "_active" && o.value === false),
  "Panel 自带背景被 propertyOverride 隐藏",
);

// 5. 几何常量彻底删除 + 摆位读真实尺寸（修点外部关不掉）
check(!/CONTEXT_MENU_GEOMETRY|contextMenuHeight/.test(cfg), "configs 无几何常量与手算高度");
const menuSrc = read("assets/ui/components/dialogs/ContextMenu.ts");
check(!/CONTEXT_MENU_GEOMETRY|contextMenuHeight|GEOMETRY\./.test(menuSrc), "ContextMenu 不再引用几何常量");
check(/getComponent\(Layout\)\?\.updateLayout\(true\)/.test(menuSrc), "摆位前强制 Layout 收拢");
check(/menuSize\.width \/ 2/.test(menuSrc) && /menuSize\.height \/ 2/.test(menuSrc), "摆位读真实 contentSize");

// 6. 反证：把装备可用性改回 true，检测正则必须能抓到（防止测试形同虚设）
const fakeEquip = (body) => body.replace("use: false", "use: true");
if (equipRow) {
  check(/use:\s*true/.test(fakeEquip(equipRow[1])), "反证：装备改可使用后检测正则必须命中");
}

if (fail) {
  console.error(`\n右键菜单规则守点失败：${fail} 项`);
  process.exit(1);
}
console.log("右键菜单规则守点通过：装备无菜单 / 其他仅使用+批量 / 根节点九宫格 / 反证均成立");
