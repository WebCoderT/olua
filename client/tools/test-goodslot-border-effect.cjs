#!/usr/bin/env node
/**
 * GoodSlotView 的 equipment_border 必须应用装备外观页配的偏移 / 缩放。
 *
 * 历史教训：GoodSlot 化时 fillBorder 只拿 resolved.key 加载图集，
 * 把老 applyEquipmentBorderTo 里的 applyEffectToNode(border, resolved.effect) 漏掉了，
 * 管理端配了 scale=1.9 也完全不生效。本守点把「快照 → 解析 → 应用 → 复位」四段钉住。
 *
 * 用法：node client/tools/test-goodslot-border-effect.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const view = read("assets/ui/components/common/GoodSlotView.ts");
const border = read("assets/configs/border.ts");
const snapshot = read("assets/configs/apply-snapshot.ts");
const prefab = JSON.parse(read("assets/ui/prefabs/lib/GoodSlot.prefab"));
const adminPage = fs.readFileSync(
  path.join(ROOT, "..", "admin", "src", "pages", "EquipmentAppearanceKindPage.tsx"),
  "utf8",
);
const workbench = fs.readFileSync(
  path.join(ROOT, "..", "admin", "src", "components", "AppearanceEffectWorkbench.tsx"),
  "utf8",
);

// A. 应用函数：x/y 写 position，scale 写节点 scale（sizeMode 非 CUSTOM 时改 contentSize 不保证生效）
check("GoodSlotView 引入缺省效果", /DEFAULT_APPEARANCE_EFFECT/.test(view));
check(
  "applyBorderEffect 写 position + scale",
  /function applyBorderEffect\(node: Node, effect: AppearanceEffect\): void \{\s*node\.setPosition\(new Vec3\(effect\.x, effect\.y, 0\)\);\s*node\.setScale\(new Vec3\(effect\.scale, effect\.scale, 1\)\);\s*\}/.test(view),
);

// B. fillBorder 用 resolved.effect，不再只认 key
check(
  "fillBorder 应用边框 effect",
  /applyBorderEffect\(node, resolved\.effect \?\? DEFAULT_APPEARANCE_EFFECT\)/.test(view),
);
check(
  "fillBorder 仍在有合法资源时才显示",
  /if \(!resource \|\| !resolved\) return;/.test(view),
);

// C. 每次 apply 复位，避免带偏移的旧边框残留到空槽 / 无配置物品
check("apply 复位边框效果", /resetBorderEffect\(this\.borderNode!\)/.test(view));
check("空槽路径在复位之后", /resetBorderEffect\(this\.borderNode!\);\s*if \(!data\.good\) return;/.test(view));

// D. 快照链路仍在：服务端 equipmentAppearance → 两张边框映射表（带 effect）
check("border.ts 解析 effect", /parseAppearanceEffect\(item\.effect/.test(border));
check("BorderPick 带 effect", /interface BorderPick \{[\s\S]*?effect: AppearanceEffect;/.test(border));
check(
  "resolveEquipmentBorder 返回整条 pick（含 effect）",
  /customEquipmentBorders\.get\(id\) \?\? customEquipmentBorders\.get\(getEquipmentBaseKey\(id\)\)/.test(border) &&
    /prefixSuffixBorders\.get\(`\$\{equipment\.prefix\}\|\$\{equipment\.suffix\}`\) \?\? null/.test(border),
);
check("快照消费 equipmentAppearance", /applyAppearanceSection\(snapshot\.equipmentAppearance\)/.test(snapshot));

// E. 客户端绘制口径必须与工作台一致：equipment_border 固定 48×48（CUSTOM=0），
//    工作台按 ×3 放大画（48 游戏像素 = 144 页面像素），提示里要写清，避免误以为基准框是 144 游戏像素。
const borderNodeIndex = prefab.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "equipment_border");
const borderNode = prefab[borderNodeIndex];
const borderTransform = prefab[borderNode?._components?.find((c) => prefab[c.__id__]?.__type__ === "cc.UITransform")?.__id__];
const borderSprite = prefab[borderNode?._components?.find((c) => prefab[c.__id__]?.__type__ === "cc.Sprite")?.__id__];
check(
  "equipment_border UITransform = 48×48 中心锚点",
  borderTransform?._contentSize?.width === 48 &&
    borderTransform?._contentSize?.height === 48 &&
    borderTransform?._anchorPoint?.x === 0.5 &&
    borderTransform?._anchorPoint?.y === 0.5,
);
check("equipment_border Sprite sizeMode = CUSTOM", borderSprite?._sizeMode === 0);
check(
  "工作台提示写明 ×3 放大口径",
  /页面 144px.*拖动 1 游戏像素 = 页面 3px/.test(adminPage),
);
check(
  "工作台画布上方常驻显示游戏/页面像素换算",
  /预览 ×\{props\.zoom\}/.test(workbench) &&
    /Math\.round\(props\.box\.width \* props\.zoom\)/.test(workbench),
);

if (failures === 0) {
  console.log("PASS：GoodSlot 边框效果从快照到 equipment_border 节点完整接线，且与工作台 48×48 / ×3 口径一致。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
