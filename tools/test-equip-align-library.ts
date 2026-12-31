/**
 * 对齐工作台的「装备行 → 条目」映射单测（#1614）
 *
 * 跑法：`node --experimental-strip-types tools/test-equip-align-library.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 为什么值得焊：这一层是「数据库里的装备能不能出现在工作台上」的唯一通道。
 * 字段接错是**静默**的 —— 页面照样渲染，只是拿内观图集当外观图集、或者把 `{x,y}` 当成
 * `[x,y]`（`normalizePositions` 会给 8 个 `[0,0]`，看起来就是「所有装备都调好了」）。
 * 反证：把 `out` 改成 `row.inAtlas`，第 1 条立刻红。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import type { Atlas } from "../admin/src/pages/equipAlign/atlas.ts";
import { frameBaseOf, hasDualSexFrames, standFrameNameOf } from "../admin/src/pages/equipAlign/atlas.ts";
import type { AlignEquipmentRow } from "../admin/src/pages/equipAlign/equipment-map.ts";
import { ALIGN_SLOTS, toLibraryEquipment } from "../admin/src/pages/equipAlign/equipment-map.ts";
import { pointToNormalized, pointsToWorkbench } from "../admin/src/pages/equipAlignIn/points.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

/** 一件「字段全不一样」的样本：任何一处接错都能看出来 */
const ROW: AlignEquipmentRow = {
  id: "clothes_00001",
  slot: "cloth",
  label: "新手衣服",
  sex: "2",
  outAtlas: "equipment/clothes/0000002/out",
  inAtlas: "equipment/clothes/0000002/in",
  outScale: 1.25,
  outPositions: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
  inScaleX: 1.3,
  inScaleY: 0.8,
  inPosX: -72.5,
  inPosY: 48,
};

console.log("equipAlign 装备清单映射");

ok("外观图集进 out 与 atlas，内观图集进 in（三个字段不串）", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.out, "equipment/clothes/0000002/out");
  assert.equal(item.atlas, "equipment/clothes/0000002/out");
  assert.equal(item.in, "equipment/clothes/0000002/in");
});

ok("id / 名称 / 部位 / 性别原样透传（内观对齐据此自动匹配男女裸模）", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.key, "clothes_00001");
  assert.equal(item.label, "新手衣服");
  assert.equal(item.slot, "cloth");
  assert.equal(item.sex, "2");
});

ok("outPositions 从 {x,y} 转成 [x,y]，顺序不变", () => {
  const item = toLibraryEquipment(ROW);
  assert.deepEqual(item.outPositions, [
    [1, 2],
    [3, 4],
  ]);
});

ok("outPositions 缺省是空数组（8 项长度由页面的 normalizePositions 补，不在这里）", () => {
  const item = toLibraryEquipment({ ...ROW, outPositions: undefined as unknown as AlignEquipmentRow["outPositions"] });
  assert.deepEqual(item.outPositions, []);
});

ok("内观缩放 / 位置按列拆开（x 与 y 不互换）", () => {
  const item = toLibraryEquipment(ROW);
  assert.deepEqual(item.inScale, [1.3, 0.8]);
  assert.deepEqual(item.inPosition, [-72.5, 48]);
});

ok("缩放 0 / 负数兜底成 1（乘 0 会让整张图消失）", () => {
  const item = toLibraryEquipment({ ...ROW, outScale: 0, inScaleX: -2, inScaleY: 0 });
  assert.equal(item.outScale, 1);
  assert.deepEqual(item.inScale, [1, 1]);
});

ok("正常缩放原样保留", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.outScale, 1.25);
});

ok("manual 恒为 false（出厂语义：没手调过；绝对位置由页面按 kind 给 fallback）", () => {
  assert.equal(toLibraryEquipment(ROW).manual, false);
});

ok("只拉 cloth / weapon 两种部位（对齐 id 只认这两个前缀 + role）", () => {
  assert.deepEqual([...ALIGN_SLOTS], ["cloth", "weapon"]);
});

// ---- 外观工作台：只画客户端显示区 40×70 基准框 + 轮廓，不画多余对齐线 ----
ok("外观基准框与客户端 roleBody.size 一致（40×70），清单不留旧碰撞盒字段", () => {
  const bodyCatalog = JSON.parse(readFileSync(path.join(ROOT, "admin/src/data/equip-align.catalog.json"), "utf8")).body;
  assert.deepEqual(bodyCatalog, { width: 40, height: 70 });
  const role = readFileSync(path.join(ROOT, "client/assets/configs/role.ts"), "utf8");
  assert.ok(/size:\s*Size\.ZERO\.clone\(\)\.set\(40,\s*70\)/.test(role));
});

ok("外观对齐画布删掉网格 / 画布框 / 裁剪框 / 地面线 / 手位 / 碰撞盒，只留显示区与轮廓", () => {
  const render = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/render.ts"), "utf8");
  const page = readFileSync(path.join(ROOT, "admin/src/pages/EquipAlignPage.tsx"), "utf8");
  for (const dead of [
    "guides.canvas",
    "guides.content",
    "guides.feet",
    "guides.hands",
    "guides.origin",
    "guides.frame",
    "COLORS.grid",
    "25 * k",
  ]) {
    assert.ok(!render.includes(dead), `render.ts 不应再有 ${dead}`);
  }
  assert.ok(render.includes("guides.display") && render.includes("COLORS.displayRect"));
  assert.ok(/const DEFAULT_GUIDES: Guides = \{ display: true, solid: true, itemTop: true \}/.test(page));
});

// ---- 内观工作台的 200×260 基准框与底边锚点（与客户端 in_show_slot.prefab 同源）----
const catalog = JSON.parse(readFileSync(path.join(ROOT, "admin/src/data/equip-align.catalog.json"), "utf8")) as {
  inShow: Record<string, unknown> & {
    displayRect: { center: [number, number]; size: [number, number] };
    points: Array<{ name: string; pos: [number, number] }>;
  };
};
const prefab = JSON.parse(
  readFileSync(path.join(ROOT, "client/assets/ui/features/role/in_show_slot.prefab"), "utf8"),
) as Array<Record<string, any>>;
const roleDialogPrefab = JSON.parse(
  readFileSync(path.join(ROOT, "client/assets/ui/features/role/RoleInfoDialog.prefab"), "utf8"),
) as Array<Record<string, any>>;
const slotMeta = JSON.parse(
  readFileSync(path.join(ROOT, "client/assets/ui/features/role/in_show_slot.prefab.meta"), "utf8"),
) as { uuid: string };
const transformOf = (node: Record<string, any>) =>
  prefab[node._components.find((c: { __id__: number }) => prefab[c.__id__].__type__ === "cc.UITransform").__id__];
const nodeOf = (name: string) => {
  const index = prefab.findIndex((entry) => entry.__type__ === "cc.Node" && entry._name === name);
  assert.ok(index >= 0, `in_show_slot.prefab 找不到 ${name}`);
  return prefab[index];
};
const slot = nodeOf("in_show_slot");
const slotTransform = transformOf(slot);
const slotSize: [number, number] = [slotTransform._contentSize.width, slotTransform._contentSize.height];

ok("内观基准框尺寸与客户端 in_show_slot 一致（200×260），且清单不含背景 / 圆盘", () => {
  assert.deepEqual(slotSize, [200, 260]);
  assert.deepEqual(catalog.inShow.displayRect.size, slotSize);
  assert.deepEqual(catalog.inShow.displayRect.center, [0, 130]);
  assert.deepEqual(Object.keys(catalog.inShow).sort(), ["baseClothKey", "displayRect", "points"]);
  assert.ok(
    roleDialogPrefab.some((entry) => entry.__type__ === "cc.PrefabInfo" && entry.asset?.__uuid__ === slotMeta.uuid),
    "RoleInfoDialog.prefab 以嵌套实例引用 in_show_slot.prefab",
  );
});

ok("通用点位默认含手 / 头 / 脚，按显示区归一化存储、换算往返一致", () => {
  const points = catalog.inShow.points;
  assert.deepEqual(
    points.map((point) => point.name),
    ["手", "头", "脚"],
  );
  for (const point of points) {
    assert.ok(Math.abs(point.pos[0]) <= 1 && Math.abs(point.pos[1]) <= 1, `${point.name} 点位应在显示区内`);
  }
  const displayRect = { center: [0, 130] as [number, number], size: [200, 260] as [number, number] };
  const workbench = pointsToWorkbench(displayRect, points);
  assert.deepEqual(workbench[0].pos, [-50, 146.9]);
  assert.deepEqual(workbench[2].pos, [0, 0]);
  for (let i = 0; i < points.length; i += 1) {
    assert.deepEqual(pointToNormalized(displayRect, workbench[i].pos), points[i].pos);
  }
  // 显示区尺寸变化时点位按比例跟随，而不是写死游戏坐标
  const bigger = { center: [10, 5] as [number, number], size: [600, 620] as [number, number] };
  assert.deepEqual(pointsToWorkbench(bigger, points)[2].pos, [10, -305]);
});

ok("客户端 in_show_slot 与内观三层节点锚点均在底边中点 (0.5, 0)，默认位置 = 框底 (0, 0)", () => {
  assert.deepEqual([slotTransform._anchorPoint.x, slotTransform._anchorPoint.y], [0.5, 0]);
  for (const name of ["no_cloth_in_show", "cloth_in_show", "weapon_in_show"]) {
    const node = nodeOf(name);
    const transform = transformOf(node);
    assert.deepEqual([transform._anchorPoint.x, transform._anchorPoint.y], [0.5, 0]);
    assert.deepEqual([node._lpos.x, node._lpos.y], [0, 0]);
    // 底边锚点 + (0, 画布高/2) = 节点框中心，默认落点下框中心 = displayRect.center (0, 130)
    assert.equal(node._lpos.y + transform._contentSize.height / 2, catalog.inShow.displayRect.center[1]);
  }
});

// ---- 外观对齐画布取帧：新套装整表与老布局都要能显示 ----
const fakeAtlas = (names: string[]): Atlas =>
  ({ frames: new Map(names.map((name) => [name, null])) }) as unknown as Atlas;

ok("站立首帧按图集实际键选：新整表 00000/00008/… 与老布局帧名 d0_00/… 都能取到", () => {
  const flatNames = Array.from({ length: 8 }, (_, dir) =>
    [0, 1, 2, 3].map((i) => String(dir * 8 + i).padStart(5, "0") + ".png"),
  ).flat();
  const legacyNames = Array.from({ length: 8 }, (_, dir) => `d${dir}_00.png`);
  for (let dir = 0; dir < 8; dir += 1) {
    assert.equal(standFrameNameOf(fakeAtlas(flatNames), dir), String(dir * 8).padStart(5, "0") + ".png");
    assert.equal(standFrameNameOf(fakeAtlas(legacyNames), dir), `d${dir}_00.png`);
  }
  // 女款整表（role/girl 与女衣服）整体 +600 起，取站立帧必须按图集最小帧号推基准
  const girlNames = flatNames.map((name) => String(Number(name.slice(0, 5)) + 600).padStart(5, "0") + ".png");
  for (let dir = 0; dir < 8; dir += 1) {
    assert.equal(standFrameNameOf(fakeAtlas(girlNames), dir), String(600 + dir * 8).padStart(5, "0") + ".png");
  }
  // 绘制层必须走 standFrameNameOf；写死 frameNameOf 会让新衣服取不到帧、画布只剩裸模
  const renderSource = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/render.ts"), "utf8");
  assert.ok(renderSource.includes("standFrameNameOf"));
  assert.ok(!renderSource.includes("frameNameOf("));
});

ok("男女分目录与合表按性别取帧：男 0 起、女 600 起，合表按 sex 选基准", () => {
  const male = fakeAtlas(["00000.png", "00008.png", "00016.png"]);
  const female = fakeAtlas(["00600.png", "00608.png", "00616.png"]);
  const combined = fakeAtlas([...male.frames.keys(), ...female.frames.keys()]);
  assert.equal(frameBaseOf(male), 0);
  assert.equal(frameBaseOf(female), 600);
  assert.equal(hasDualSexFrames(male), false);
  assert.equal(hasDualSexFrames(female), false);
  assert.equal(hasDualSexFrames(combined), true);
  assert.equal(frameBaseOf(combined, "1"), 0);
  assert.equal(frameBaseOf(combined, "2"), 600);
  assert.equal(standFrameNameOf(male, 2, 0, "2"), "00016.png");
  assert.equal(standFrameNameOf(female, 2, 0, "1"), "00616.png");
  assert.equal(standFrameNameOf(combined, 2, 0, "1"), "00016.png");
  assert.equal(standFrameNameOf(combined, 2, 0, "2"), "00616.png");
});

ok("装备配置列表 / 实体图鉴只在老外观布局下播 d0 站立帧，新套装退回静态 icon", () => {
  for (const file of ["admin/src/pages/EquipmentsPage.tsx", "admin/src/components/entity/catalog.ts"]) {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    assert.ok(source.includes("hasLegacyStandAtlas"), `${file} 应走老布局判定`);
    assert.ok(!source.includes("${outAtlas}/stand") || source.includes("hasLegacyStandAtlas(outAtlas)"));
  }
  const rule = readFileSync(path.join(ROOT, "admin/src/api/gameData.ts"), "utf8");
  assert.ok(rule.includes('return leaf !== "in" && leaf !== "out";'));
});

ok("裸模（role/boy、role/girl）改走整表 out.plist，老外观目录仍走 stand/stand", () => {
  const source = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/assets.ts"), "utf8");
  assert.ok(
    source.includes('FLAT_ATLAS_LEAVES.has(leaf)') &&
      source.includes('atlasPath.startsWith("role/")') &&
      source.includes('atlasPath.startsWith("fashion/")') &&
      source.includes("`${joined}/stand/stand`"),
  );
});

ok("男女裸模静态内观进对齐清单，武器基准改用裸模而非第一件衣服", () => {
  const catalog = JSON.parse(readFileSync(path.join(ROOT, "admin/src/data/equip-align.catalog.json"), "utf8"));
  assert.deepEqual(
    catalog.role.map((item: { id: string; in?: string; inPosition: number[] }) => [`role:${item.id}`, item.in, item.inPosition]),
    [
      ["role:1", "role/boy/in", [-8.98, -26.25]],
      ["role:2", "role/girl/in", [-8.98, -15.2]],
    ],
  );
  const model = readFileSync(path.join(ROOT, "admin/src/pages/equipAlignIn/model.ts"), "utf8");
  assert.ok(model.includes("export function itemsFromRoles"));
  const page = readFileSync(path.join(ROOT, "admin/src/pages/EquipInAlignPage.tsx"), "utf8");
  assert.ok(page.includes("itemsFromRoles(CATALOG.role)"));
  assert.ok(page.includes("baseRole"));
  assert.ok(!page.includes("baseCloth"));
  assert.ok(!page.includes("按第一件衣服给初值"));
});

ok("衣服与武器内观按性别自动匹配 role:2（女）/ role:1（男），时装不自动分男女", () => {
  const page = readFileSync(path.join(ROOT, "admin/src/pages/EquipInAlignPage.tsx"), "utf8");
  assert.ok(page.includes('if (activeItem.kind !== "cloth" && activeItem.kind !== "weapon") return null;'));
  assert.ok(page.includes('activeItem.sex === "2" ? "2" : activeItem.sex === "1" ? "1" : ""'));
  assert.ok(page.includes("matchedRole ?? itemsByKind.role.find"));
  assert.ok(page.includes("按装备性别自动匹配"));
  const model = readFileSync(path.join(ROOT, "admin/src/pages/equipAlignIn/model.ts"), "utf8");
  assert.ok(model.includes("sex?: string"));
});

ok("衣服与武器外观对齐也按性别自动匹配 role:2（女）/ role:1（男），时装不自动分男女", () => {
  const page = readFileSync(path.join(ROOT, "admin/src/pages/EquipAlignPage.tsx"), "utf8");
  assert.ok(page.includes('if (activeItem.kind !== "cloth" && activeItem.kind !== "weapon") return null;'));
  assert.ok(page.includes('activeItem.sex === "2" ? "2" : activeItem.sex === "1" ? "1" : ""'));
  assert.ok(page.includes("matchedRole ?? roleList.find"));
  assert.ok(page.includes("按装备性别自动匹配"));
  assert.ok(page.includes("sex: item.sex"));
  assert.ok(page.includes('activeItem.kind === "role"') && page.includes("? activeItem"));
  assert.ok(page.includes("调裸模时以自身已提交位置作参照"));
  assert.ok(page.includes("裸模自比"));
  const map = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/equipment-map.ts"), "utf8");
  assert.ok(map.includes("sex?: string"));
});

ok("服务端内观对齐 id 正则收 role:1 / role:2，且不收其它性别码", () => {
  const dto = readFileSync(path.join(ROOT, "server/src/modules/game-config/dto/equip-in-align.dto.ts"), "utf8");
  const match = /export const EQUIP_IN_ALIGN_ID_PATTERN =\s*(\/.*\/);/.exec(dto);
  assert.ok(match, "找不到 EQUIP_IN_ALIGN_ID_PATTERN");
  const pattern = new RegExp(match[1].slice(1, -1));
  for (const valid of ["role:1", "role:2", "cloth:603ee7c7-3b54-413b-90d7-68beca077f66", "fashion:abc_1"]) {
    assert.ok(pattern.test(valid), `${valid} 应合法`);
  }
  for (const invalid of ["role:3", "role:boy", "cloth:bad id"]) {
    assert.ok(!pattern.test(invalid), `${invalid} 应非法`);
  }
});

ok("动态内观（fashion/<编号>/inner）按 plist 拆帧，工作台只画首帧衣服", () => {
  const assets = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/assets.ts"), "utf8");
  assert.ok(assets.includes('if (await probeUrl(inAtlasUrls(resRoot, inPath).plist))'), "loadInImage 应先探同名 plist");
  assert.ok(assets.includes("return loadInAtlas(resRoot, inPath);"), "有 plist 时按图集解析，不能把整张货架图当一帧");
  const page = readFileSync(path.join(ROOT, "admin/src/pages/EquipInAlignPage.tsx"), "utf8");
  assert.ok(page.includes("firstFrameName(itemAtlas)"), "工作台只取首帧绘制");
});

ok("一体时装外观（fashion/<编号>）读站立段 stand.plist，不退回旧 /stand/stand", () => {
  const assets = readFileSync(path.join(ROOT, "admin/src/pages/equipAlign/assets.ts"), "utf8");
  assert.ok(assets.includes('atlasPath.startsWith("fashion/")'), "atlasUrls 应识别一体时装路径");
  const fashionBranch = assets.indexOf('atlasPath.startsWith("fashion/")');
  const legacyBranch = assets.indexOf("`${joined}/stand/stand`");
  assert.ok(
    fashionBranch > 0 && fashionBranch < legacyBranch,
    "fashion/ 分支必须优先于老 /stand/stand 分支，否则时装仍会请求 404",
  );
  assert.ok(assets.includes("? `${joined}/stand`"), "外观对齐只读 stand 动作图集");
});

console.log(`\n${passed} 条通过`);
