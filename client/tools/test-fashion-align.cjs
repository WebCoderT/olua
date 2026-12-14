#!/usr/bin/env node
/**
 * 时装内外观对齐守点（#2088）
 *
 * 时装是自带武器的全身图，和衣服 / 武器一样要人眼调站位：
 * · 服务端：equip_aligns / equip_in_aligns 的 id 形态放行 `fashion:<id>`；
 * · 客户端：两套覆写都写进 fashionData，重置即删行回落到中性几何；
 * · ConfigLoader：进图与开角色弹窗都把覆写落地；
 * · 管理端：外观 / 内观两个工作台都有「时装」页签，清单来自 fashions 表。
 *
 * 用法：node client/tools/test-fashion-align.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT = path.resolve(__dirname, "..");
const REPO = path.resolve(CLIENT, "..");
const readClient = (rel) => fs.readFileSync(path.join(CLIENT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO, rel), "utf8");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  // ── 服务端：同表不同前缀 ──
  const outDto = readRepo("server/src/modules/game-config/dto/equip-align.dto.ts");
  const inDto = readRepo("server/src/modules/game-config/dto/equip-in-align.dto.ts");
  check(/\(cloth\|weapon\|fashion\):\[a-z0-9_\]\+/.test(outDto), "外观对齐 id 放行 fashion: 前缀");
  check(/\(cloth\|weapon\|fashion\):\[a-z0-9_\]\+/.test(inDto), "内观对齐 id 放行 fashion: 前缀");

  // ── 客户端：覆写目标与消费点 ──
  const snapshot = readClient("assets/configs/apply-snapshot.ts");
  check(/export function applyFashionAlignRows/.test(snapshot), "有时装外观对齐覆写入口");
  check(/export function applyFashionInAlignRows/.test(snapshot), "有时装内观对齐覆写入口");
  check(/export function resetFashionAlignRows/.test(snapshot) && /export function resetFashionInAlignRows/.test(snapshot), "两套覆写都能重置（删行 = 出厂）");
  check(/const FASHION_PREFIX = "fashion:"/.test(snapshot), "只吃 fashion: 前缀的行，不误伤装备");
  check(/fashionData\.find\(/.test(snapshot), "按 id 落回真正的时装行");

  const config = readClient("assets/configs/game-config.ts");
  check(/outPositions\?: Vec2\[\]/.test(config) && /inPosition\?: Vec2/.test(config), "FashionDataEntry 带几何字段");

  const loader = readClient("assets/ui/utils/net/ConfigLoader.ts");
  check(/applyFashionAlignRows\(alignRows\)/.test(loader), "进图拉到外观几何后落地时装覆写");
  check(/applyFashionInAlignRows\(inAlignRows\)/.test(loader) && /applyFashionInAlignRows\(rows\)/.test(loader), "进图与开弹窗都落地时装内观覆写");

  const appearance = readClient("assets/ui/components/role/RoleAppearance.ts");
  const inShow = readClient("assets/ui/components/panel/RoleInShowView.ts");
  check(/fashion\?\.outPositions \? fashion :/.test(appearance), "外观按工作台几何摆，没调过回落默认身体");
  check(/inPosition: fashion\?\.inPosition/.test(inShow), "内观按工作台几何摆，没调过用画布中心");

  // ── 管理端：两个工作台都能挑时装 ──
  const source = readClient("../admin/src/pages/equipAlign/fashion-source.ts");
  check(/fashionsApi\.list\(/.test(source), "时装清单来自 fashions 表");
  check(/slot: "fashion"/.test(source), "工作台条目按 fashion 前缀保存");

  for (const page of ["EquipAlignPage.tsx", "EquipInAlignPage.tsx"]) {
    const text = readClient(`../admin/src/pages/${page}`);
    check(/useLibraryFashions\(\)/.test(text), `${page} 接了时装清单`);
    check(/KIND_LABELS[\s\S]{0,120}fashion: "时装"/.test(text), `${page} 有「时装」分类`);
    check(/\[[^\]]*"fashion"[^\]]*\] as Kind\[\]/.test(text), `${page} 页签里有时装`);
  }

  if (failures === 0) console.log("PASS：时装内外观对齐三端契约（服务端 / 客户端 / 管理端）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
