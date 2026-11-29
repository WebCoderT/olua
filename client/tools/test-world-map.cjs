#!/usr/bin/env node
/**
 * 世界地图三主城体系守点（#1423）
 *
 * 校验四个层面：
 * A. 配置 worldMapLayout：62 节点齐全且与服务端出厂 map_id 集合一致；客户端**不存地图名**（名字真相是快照）
 * B. 服务端改名：MAP_DEFAULTS 62 条新名与 config-sync.sql 出厂一致；oneoff 脚本在位
 * C. 接线：SmallMap rail「world」→ WorldMapDialog / M 键注册与摘除 / openPreview 先关总览再开预览
 * D. 组件形状：一节点一渲染组件（#1394 教训）/ BaseDialog 登记（ESC 可关）/ 当前图节点转预览
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const eq = (name, actual, want) => check(name, actual === want, `实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(want)}`);

try {
  const layoutSrc = read("assets/configs/layout/worldMap.ts");
  const dialogSrc = read("assets/ui/components/dialogs/WorldMapDialog.ts");
  const smallMapSrc = read("assets/ui/components/hud/SmallMap.ts");
  const gameSrc = read("assets/ui/Game.ts");
  const mapConfigSrc = read("../server/src/common/constants/map-config.ts");
  const syncSql = read("../server/data/config-sync.sql");

  //#region A. 配置：节点清单

  console.log("\n— A. 配置节点清单 —");

  // 62 个 mapId（字符串），0..61 各一次
  const nodeIds = [...layoutSrc.matchAll(/mapId: "(\d+)"/g)].map((m) => Number(m[1]));
  eq("worldMapLayout 节点数 = 62", nodeIds.length, 62);
  const missing = [];
  for (let i = 0; i < 62; i++) if (!nodeIds.includes(i)) missing.push(i);
  check("mapId 0..61 无缺漏", missing.length === 0, missing.length ? `缺 ${missing.join(",")}` : "");

  // 与服务端出厂 maps 的 map_id 集合一致（config-sync.sql 权威）
  const sqlIds = [...syncSql.matchAll(/INSERT INTO "maps" \([^\n]*VALUES \('(\d+)'/g)].map((m) => Number(m[1]));
  check("配置节点与服务端出厂 map_id 集合一致",
    sqlIds.length === 62 && nodeIds.every((id) => sqlIds.includes(id)),
    `sql ${sqlIds.length} 条`);

  // 客户端不存地图名：nodes/zoneLabels 段不得出现 name:"中文"（名字真相是快照；域卡 desc 是 UI 文案不受限）
  const nodesSeg = layoutSrc.slice(layoutSrc.indexOf("nodes: ["), layoutSrc.indexOf("route:"));
  check("nodes 不落地图名（快照下发才是真相）", !/name: "[^"]+"/.test(nodesSeg));

  // 节点坐标落在地图区内（x ∈ [-380,380] / y ∈ [-235,235]，SVG 换算后的 Cocos 坐标）
  const coords = [...nodesSeg.matchAll(/new Vec2\((-?[\d.]+), (-?[\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  check("62 节点都有坐标", coords.length === 62, `实际 ${coords.length}`);
  const out = coords.filter(([x, y]) => Math.abs(x) > 380 || Math.abs(y) > 235);
  check("节点坐标都在地图区内", out.length === 0, out.length ? JSON.stringify(out.slice(0, 3)) : "");

  //#endregion

  //#region B. 服务端改名真相

  console.log("\n— B. 服务端改名真相 —");

  const defaults = [...mapConfigSrc.matchAll(/\{ id: "(\d+)", label: "([^"]+)"/g)];
  eq("MAP_DEFAULTS 条数", defaults.length, 62);
  const labelOf = new Map(defaults.map((m) => [Number(m[1]), m[2]]));
  // 三主城锚点新名（用户拍板的三城 + 新手村/中立区）
  check("新手村 = 青溪村", (labelOf.get(0) || "").startsWith("青溪村"), labelOf.get(0));
  check("图 9 = 洛阳(主城)", labelOf.get(9) === "洛阳(主城)", labelOf.get(9));
  check("图 33 = 苏州(主城)", labelOf.get(33) === "苏州(主城)", labelOf.get(33));
  check("图 46 = 大理(主城)", labelOf.get(46) === "大理(主城)", labelOf.get(46));
  check("图 61 = 摘星台(中立区)", labelOf.get(61) === "摘星台(中立区)", labelOf.get(61));
  // 出厂名无旧名残留
  const olds = ["望星台", "八卦台", "卧龙城", "环水花庭", "沙瀑废村", "楼阁石台"];
  const leaked = olds.filter((o) => (labelOf.get(9) || "").includes(o) || defaults.some((m) => m[2].includes(o)));
  check("MAP_DEFAULTS 无旧名残留", leaked.length === 0, leaked.join(","));
  // config-sync.sql 与 MAP_DEFAULTS 同名（62 行全部一致）
  let sqlDiffs = 0;
  for (const m of syncSql.matchAll(/INSERT INTO "maps" \([^\n]*VALUES \('(\d+)', '([^']*)'/g)) {
    if (labelOf.get(Number(m[1])) !== undefined && labelOf.get(Number(m[1])) !== m[2]) sqlDiffs++;
  }
  eq("config-sync.sql 与 MAP_DEFAULTS 名字一致（差异数 0）", sqlDiffs, 0);
  // oneoff 脚本在位且读编译产物（单一真相）
  const oneoff = read("../server/scripts/oneoff-rename-maps.cjs");
  check("oneoff-rename-maps.cjs 在位", oneoff.includes("oneoff-rename-maps"));
  check("oneoff 脚本读 MAP_DEFAULTS 编译产物（不抄第二份表）", oneoff.includes("MAP_DEFAULTS") && oneoff.includes("map-config.js"));
  check("oneoff 脚本默认干跑（--apply 才写）", oneoff.includes('apply = args.apply === true'));

  //#endregion

  //#region C. 接线

  console.log("\n— C. 接线 —");

  check("SmallMap 持有 worldMapDialog 实例", /private worldMapDialog: WorldMapDialog/.test(smallMapSrc));
  check("SmallMap 构造注入 openPreview 回调（先关总览再开本图预览，两窗不叠）",
    /this\.worldMapDialog = new WorldMapDialog\(\(\) => \{\s*\n\s*this\.worldMapDialog\.close\(\);\s*\n\s*this\.mapPreviewDialog\.open\(\);/.test(smallMapSrc));
  check("rail「world」按钮改开世界地图总览",
    /key === "world"\) bindPointerAction\(button, \(\) => this\.openWorldMapDialog\(\), this\)/.test(smallMapSrc));
  check("小地图区域点击仍开本图预览（能力不丢）",
    /bindPointerAction\(this\.dotsGraphics\.node, \(\) => this\.mapPreviewDialog\.open\(\), this\)/.test(smallMapSrc));
  check("toggleWorldMap 公开（M 键转发入口）", /toggleWorldMap\(\) \{\s*\n\s*this\.openWorldMapDialog\(\);/.test(smallMapSrc));
  check("Game M 键注册在 onEscKeyDown 同一监听（#1412 教训：单监听分流）",
    /event\.keyCode === KeyCode\.KEY_M\) this\.smallMap\?\.toggleWorldMap\(\)/.test(gameSrc));
  check("Game 监听注册与摘除成对",
    /input\.on\(Input\.EventType\.KEY_DOWN, this\.onEscKeyDown, this\)/.test(gameSrc)
    && /input\.off\(Input\.EventType\.KEY_DOWN, this\.onEscKeyDown, this\)/.test(gameSrc));

  //#endregion

  //#region D. 组件形状

  console.log("\n— D. 组件形状 —");

  check("WorldMapDialog 走 BaseDialog（openFrame → 内部 addDialogToUILayer，ESC 可关）",
    /extends BaseDialog/.test(dialogSrc) && /this\.openFrame\(/.test(dialogSrc));
  check("WorldMapDialog 不自行登记图层（BaseDialog 统一登记）",
    !/LayerManager/.test(dialogSrc));
  // 一节点一渲染组件：blobs/route/glow/dot 各自独立节点 addComponent(Graphics)
  const gAdds = [...dialogSrc.matchAll(/(\w+)\.addComponent\(Graphics\)/g)].map((m) => m[1]);
  check("每个 Graphics 都在独立节点上（一节点一渲染组件，#1394 教训）",
    /const layer = new Node\("world_map_blobs"\)/.test(dialogSrc)
    && /const layer = new Node\("world_map_route"\)/.test(dialogSrc)
    && !/area\.addComponent\(Graphics\)/.test(dialogSrc));
  check("area 容器自身无 Graphics（容器只做摆位）",
    !/area\.addComponent\(Graphics\)/.test(dialogSrc));
  check("名字运行时取 mapLabelOf（不落本地）",
    /mapLabelOf\(entry\.mapId\)/.test(dialogSrc) && /mapLabelOf\(currentMapId\)/.test(dialogSrc));
  check("锁定态走 mapLevelLocked（等级 + 角色等级两参口径）",
    /mapLevelLocked\(level, roleLevel\)/.test(dialogSrc));
  check("当前图节点转开本图预览（openPreview 回调）",
    /if \(mapId === currentMapId\) \{[\s\S]*?this\.openPreview\?\.\(\)/.test(dialogSrc));
  check("无直达传送（先全靠走路，#1423 拍板）",
    !/teleport|Teleport/.test(dialogSrc));
  check("布局零字面量坐标（摆位全在 worldMapLayout）",
    !/new Vec3\(-?\d{2,},/.test(dialogSrc.replace(/\/\/.*$/gm, "")));

  //#endregion

  //#region E. 反证（守点写错必须红）

  console.log("\n— E. 反证 —");

  // 反证 1：节点清单少一条必须被发现（模拟漏掉 id 37）
  const fakeIds = nodeIds.filter((id) => id !== 37);
  const fakeMissing = [];
  for (let i = 0; i < 62; i++) if (!fakeIds.includes(i)) fakeMissing.push(i);
  check("反证：漏一个节点时「无缺漏」断言必红", fakeMissing.length === 1 && fakeMissing[0] === 37);

  // 反证 2：锚点名写错（洛阳→洛阳城）必须被判不一致
  check("反证：锚点名写错必红", "洛阳城(主城)" !== labelOf.get(9));

  // 反证 3：sql 差异计数器对人为差异敏感（构造一行假差异）
  let fakeDiffs = 0;
  const fakeLabel = new Map(labelOf);
  fakeLabel.set(9, "假名");
  for (const m of syncSql.matchAll(/INSERT INTO "maps" \([^\n]*VALUES \('(\d+)', '([^']*)'/g)) {
    if (fakeLabel.get(Number(m[1])) !== undefined && fakeLabel.get(Number(m[1])) !== m[2]) fakeDiffs++;
  }
  check("反证：构造差异时差异数 > 0", fakeDiffs >= 1);

  //#endregion
} catch (error) {
  failures += 1;
  console.error("守点测试自身出错：", error);
}

if (failures > 0) {
  console.log(`\nFAIL：${failures} 项`);
  process.exit(1);
}
console.log("\nPASS：世界地图三主城守点全部通过");
