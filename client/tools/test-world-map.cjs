#!/usr/bin/env node
/**
 * 世界地图守点（#1423 立；#1470 节点与连线改快照下发后收口；#1495 补坐标口径与弧度）
 *
 * 校验四个层面：
 * A. 配置驱动：worldMapLayout 硬编码 62 图节点清单已退役；弹窗节点 / 连线读快照
 *    `worldMapNodes` / `worldMapEdges`（实 / 虚两种线型都画）；契约清单带这两段；
 *    坐标换算统一走 `toAreaPoint`（不许手写 `H/2 - y` —— 那是上下镜像的根因）；
 *    弧度链路（控制点 / 采样 / 沿弧切段）与管理端 `<path>` 编织在位
 * B. 服务端改名：MAP_DEFAULTS 62 条新名与 config-sync.sql 出厂一致；oneoff 脚本在位
 * C. 接线：SmallMap rail「world」→ WorldMapDialog / M 键注册与摘除 / openPreview 先关总览再开预览
 * D. 组件形状：一节点一渲染组件（#1394 教训）/ BaseDialog 登记（ESC 可关）/ 当前图节点转预览
 *
 * 换算与曲线的**几何关系**（角点映射 / 法线方向 / 弧长切段）由 `test-world-map-geometry.cjs`
 * 直接编译真实纯函数断言；本文件只管「组件有没有用那条唯一的路」。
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
  const gameCfgSrc = read("assets/configs/game-config.ts");
  const mapConfigSrc = read("../server/src/common/constants/map-config.ts");
  const syncSql = read("../server/data/config-sync.sql");

  //#region A. 配置：节点 / 连线配置驱动（#1470）

  console.log("\n— A. 节点与连线配置驱动 —");

  // 硬编码 62 图节点清单已退役：摆位真相在库（world_map_nodes），经快照下发
  check("worldMapLayout 不再有硬编码节点清单（#1470 退役）", !/mapId: "\d+"/.test(layoutSrc));
  // 弹窗读快照两段；空 = 空画布（#1470 拍板不兜底旧布局）
  check("弹窗节点读 worldMapNodes（快照下发）", /for \(const entry of worldMapNodes\)/.test(dialogSrc));
  check("弹窗连线读 worldMapEdges", /for \(const edge of worldMapEdges\)/.test(dialogSrc));
  check("实线 / 虚线两种线型都画", /edge\.style === "solid"/.test(dialogSrc) && /edge\.style === "dashed"/.test(dialogSrc));
  // 契约清单带两段（服务端少发一段会被 checkSnapshotContract 在登录时拦下）
  check("SNAPSHOT_SECTIONS 带 worldMapNodes / worldMapEdges",
    /key: "worldMapNodes"/.test(gameCfgSrc) && /key: "worldMapEdges"/.test(gameCfgSrc));
  check("apply-snapshot 落 worldMap 两段",
    /applyWorldMapRows\(snapshot\.worldMapNodes, snapshot\.worldMapEdges\)/.test(read("assets/configs/apply-snapshot.ts")));

  // #1495：坐标换算只有一条路 —— 三处（连线端点 / 节点 / 选中圈）都必须走 toAreaPoint，
  // 且组件里不许再出现「entry.y 参与加减」（手写翻转公式的指纹）。
  // 为什么查调用点数而不是查公式文本：把 `H/2 - y` 换个写法（`280 - entry.y`）就绕过了文本匹配，
  // 但绕不过「三处都用同一个函数」——实测改一处回手写，这条必红。
  const areaPointCalls = (dialogSrc.match(/toAreaPoint\(/g) ?? []).length;
  check("弹窗三处坐标换算都走 toAreaPoint（连线端点 / 节点 / 选中圈）", areaPointCalls >= 3, `实际 ${areaPointCalls} 处`);
  check("组件里不再手写 entry.y 的翻转运算", !/[+-]\s*entry\.y/.test(dialogSrc));
  // #1495：弧度链路三件套（控制点 → 采样 → 沿弧切段）都得在，少一件弧线就画不出来
  check("连线弧度走 worldMapCurve（控制点 + 采样 + 切段）",
    /edgeControlPoint\(/.test(dialogSrc) && /sampleQuadratic\(/.test(dialogSrc) && /dashSegments\(/.test(dialogSrc));
  // #1495：管理端连线用 <path>（二次贝塞尔）+ 中点控制柄；退回 <line> 弧度就没法画。
  // 注意网格用的是 <line>，所以只能查验「连线路径走 edgePath」，不能断言全文没有 line 标签。
  const worldMapPageSrc = read("../admin/src/pages/WorldMapPage.tsx");
  check("管理端连线走 edgePath（可画弧）+ 有弧度控制柄",
    /d=\{edgePath\(/.test(worldMapPageSrc) && /startCurveDrag/.test(worldMapPageSrc));

  // #1503：主城 / 中立区节点的等级行只有 `Lv.N`。原先拼的「主城 / 中立区」是配置里写死的类型词，
  // 不是数据 —— 用户对着自己的地图名看只会觉得「这是哪来的」。模板必须**恰好**是 Lv.${level}，
  // 带任何尾巴（空格 + 后缀 / 标点）都算回退。
  const lvLabel = (dialogSrc.match(/`\$\{entry\.mapId\}_lv`, `[^`]*`/) ?? [])[0] ?? "";
  eq("锚点等级行只显示等级（不带类型后缀）", lvLabel, "`${entry.mapId}_lv`, `Lv.${level}`");
  check("布局里不再有 anchorSuffix（类型后缀退役）", !/anchorSuffix/.test(layoutSrc));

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
  // 一节点一渲染组件：route/glow/dot 各自独立节点 addComponent(Graphics)
  const gAdds = [...dialogSrc.matchAll(/(\w+)\.addComponent\(Graphics\)/g)].map((m) => m[1]);
  check("每个 Graphics 都在独立节点上（一节点一渲染组件，#1394 教训）",
    /const layer = new Node\("world_map_route"\)/.test(dialogSrc)
    && !/area\.addComponent\(Graphics\)/.test(dialogSrc));
  // 写死装饰已退役（#1478）：域块色带 / 域名标注 / 写死域卡不再出现在配置与组件里
  check("配置不再有域块色带 / 域名标注 / 写死域卡（#1478 退役）",
    !/blobs|zoneLabels|zoneCards/.test(layoutSrc));
  check("弹窗不再画装饰层", !/paintBlobs|paintZoneLabels/.test(dialogSrc));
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

  // 反证 1：布局里混回硬编码节点清单必须被 A 段抓到（模拟回退一行旧数据）
  const fakeLayout = layoutSrc + '\n  nodes: [{ mapId: "0", position: new Vec2(0, 0) }],\n';
  check("反证：布局混入 mapId 字面量时「退役」断言必红", /mapId: "\d+"/.test(fakeLayout));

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

  // 反证 4：把手写翻转公式塞回组件，A 段那条「不手写 entry.y 翻转」必须红
  // （断言本体是 `!hasFlippedY`，所以这里验证 hasFlippedY 为 true —— 即断言会失败）
  const fakeDialog = dialogSrc + "\nconst bad = 280 - entry.y;\n";
  check("反证：组件里混回 entry.y 翻转运算时「不手写」断言必红", /[+-]\s*entry\.y/.test(fakeDialog));

  // 反证 5：等级行塞回类型后缀，A 段那条「只显示等级」必须红（断言本体是严格相等）
  const fakeLvDialog = dialogSrc.replace("`Lv.${level}`", "`Lv.${level} 主城`");
  const fakeLvLabel = (fakeLvDialog.match(/`\$\{entry\.mapId\}_lv`, `[^`]*`/) ?? [])[0] ?? "";
  check("反证：等级行塞回后缀时「只显示等级」断言必红", fakeLvLabel !== "`${entry.mapId}_lv`, `Lv.${level}`");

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
