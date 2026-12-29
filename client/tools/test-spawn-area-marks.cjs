#!/usr/bin/env node
/**
 * 刷怪区在地图弹窗上的「四角角标 + 两行字」守点（#1778）
 *
 * 现场：地图弹窗以前只在区域中心画一行怪物名，既看不出这块地叫什么，也看不出范围有多大；
 * 管理端同理，区域名只躺在 `<title>` 悬停提示里。改法是把 `name` / `w` / `h` 补进快照，
 * 客户端画四个 L 形角标 + 「区域名 / 怪物等级」两行。
 *
 * 守四件事：
 * 1. 几何（真函数）：4 个角各 2 段、手臂朝框内、窄框上两臂夹到半宽/半高（否则左右角标交叉成一条线）；
 * 2. 文案：第一行区域名（空着回落怪物名）、第二行按模板出等级，等级未知时**不写 Lv.0**；
 * 3. 接线：客户端类型 / 快照清洗 / 弹窗绘制 / 布局配置都真的用了这些字段与纯函数，
 *    且角标绘制**不许 clear**（同一张 Graphics 上还画着 NPC 白点）；
 * 4. 两端契约：服务端 `MapSpawnAreaPointDto` 与 `spawnAreaPointDtoOf` 同时给出 name/w/h ——
 *    少一个，客户端画出来的框就会退化成 0 尺寸（静默、不报错）。
 *
 * 用法：node client/tools/test-spawn-area-marks.cjs
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// 本脚本在 client/tools/ 下：client/ 即 Cocos 工程根
const PROJECT_ROOT = path.resolve(__dirname, "..");
const SERVER_ROOT = path.resolve(PROJECT_ROOT, "..", "server");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

//#region 编译纯函数（自带 tsc 沙箱；几何模块只依赖 TS，没有 cc）

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(creatorRoot, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译 `assets/ui/utils/layout/spawnAreaMarks.ts`，返回产物目录 */
function compileMarks() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-spawn-area-marks");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(sandbox, { recursive: true });
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2019",
          module: "CommonJS",
          moduleResolution: "node",
          strict: false,
          skipLibCheck: true,
          esModuleInterop: true,
          noEmitOnError: false,
          rootDir: path.join(PROJECT_ROOT, "assets"),
          outDir,
          types: [],
        },
        files: [path.join(PROJECT_ROOT, "assets/ui/utils/layout/spawnAreaMarks.ts")],
      },
      null,
      2,
    ),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`spawnAreaMarks 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  return outDir;
}

//#endregion

//#region 断言小工具

let failed = 0;
function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed += 1;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

/** 按大括号配对切方法 / 函数体（注释里的同名字样不算） */
function bodyOf(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  const open = source.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return "";
}

const near = (a, b) => Math.abs(a - b) < 1e-6;

//#endregion

console.log("— 一、几何：四角角标 —");
const outDir = compileMarks();
const { spawnAreaCornerSegments, spawnAreaLabelLines, SPAWN_AREA_CORNER_COUNT, SPAWN_AREA_SEGMENTS_PER_CORNER } = require(
  path.join(outDir, "ui/utils/layout/spawnAreaMarks.js"),
);

const box = { cx: 0, cy: 0, width: 100, height: 40 };
const arm = 10;
const segments = spawnAreaCornerSegments(box, arm);
check(
  segments.length === SPAWN_AREA_CORNER_COUNT * SPAWN_AREA_SEGMENTS_PER_CORNER,
  `4 个角 × 2 臂 = 8 段`,
  `实际 ${segments.length} 段`,
);

// 8 段里 4 横 4 竖；横臂贴着上下边、竖臂贴着左右边
const horizontals = segments.filter((s) => near(s.y1, s.y2));
const verticals = segments.filter((s) => near(s.x1, s.x2));
check(horizontals.length === 4 && verticals.length === 4, "横臂 / 竖臂各 4 段", `横 ${horizontals.length} 竖 ${verticals.length}`);
check(
  horizontals.every((s) => near(s.y1, 20) || near(s.y1, -20)),
  "横臂都贴在框的上下边（y = ±height/2）",
);
check(
  verticals.every((s) => near(s.x1, 50) || near(s.x1, -50)),
  "竖臂都贴在框的左右边（x = ±width/2）",
);
check(
  segments.every((s) => near(Math.hypot(s.x2 - s.x1, s.y2 - s.y1), arm)),
  "每臂长度 = arm",
);

// 手臂朝框内：横臂终点比起点更靠近中心；竖臂同理
check(
  horizontals.every((s) => Math.abs(s.x2) < Math.abs(s.x1)),
  "横臂一律朝框内（终点比起点更靠中线）",
);
check(
  verticals.every((s) => Math.abs(s.y2) < Math.abs(s.y1)),
  "竖臂一律朝框内",
);

// 窄框夹取：arm 比半宽还长时不许越过中线
const narrow = spawnAreaCornerSegments({ cx: 0, cy: 0, width: 12, height: 8 }, 100);
check(narrow.length === 8, "极窄框也出 8 段（不退化成空）");
check(
  narrow.every((s) => Math.abs(s.x2) <= 6 + 1e-6 && Math.abs(s.y2) <= 4 + 1e-6),
  "窄框上两臂被夹到半宽 / 半高，不在中线交叉",
);
check(spawnAreaCornerSegments({ cx: 0, cy: 0, width: 0, height: 40 }, 10).length === 0, "宽 0 的区域不画角标");
check(spawnAreaCornerSegments(box, 0).length === 0, "arm 0 不画角标");

// 整体平移：角标跟着中心走
const shifted = spawnAreaCornerSegments({ cx: 30, cy: -12, width: 100, height: 40 }, arm);
check(
  shifted.every((s, i) => near(s.x1 - segments[i].x1, 30) && near(s.y1 - segments[i].y1, -12)),
  "框平移时角标整体跟着平移",
);

console.log("— 二、文案：区域名 / 等级 —");
const LvFormat = "Lv.{level}";
const two = spawnAreaLabelLines("鹿区", "鹿", 12, LvFormat);
check(two.length === 2 && two[0] === "鹿区" && two[1] === "Lv.12", "两行 = 区域名 + 等级", JSON.stringify(two));
const fallback = spawnAreaLabelLines("  ", "鹿", 7, LvFormat);
check(fallback[0] === "鹿", "区域名空着时回落怪物名", JSON.stringify(fallback));
const noLevel = spawnAreaLabelLines("鹿区", "鹿", 0, LvFormat);
check(noLevel.length === 1 && noLevel[0] === "鹿区", "等级未知时只出一行（不写 Lv.0）", JSON.stringify(noLevel));
const empty = spawnAreaLabelLines("", "", 5, LvFormat);
check(empty.length === 0, "区域名与怪物名都空时不出标签", JSON.stringify(empty));
check(spawnAreaLabelLines("鹿区", "鹿", 12, "{level} 级")[1] === "12 级", "等级文案走模板（不硬编码 Lv.）");

console.log("— 三、接线：客户端 —");
const dialog = read("assets/ui/features/map-preview/MapPreviewDialog.ts");
const buildMarkers = bodyOf(dialog, "private buildMarkers(markerLayer: Node)");
check(!!buildMarkers, "能切到 buildMarkers 方法体");
check(buildMarkers.includes("spawnAreaCornerSegments("), "绘制刷怪区时调用了一次纯函数算角标");
check(buildMarkers.includes("spawnAreaLabelLines("), "两行文案走纯函数");
check(buildMarkers.includes("projection.scaleX") && buildMarkers.includes("projection.scaleY"), "区域宽高按投影比例换成预览区像素");
check(buildMarkers.includes("marker.spawnCornerArm") && buildMarkers.includes("marker.spawnCornerWidth"), "手臂长度 / 线宽来自 MARKER_STYLE 常量");
check(/marker\.spawnCornerArm\s*\/\s*zoom/.test(buildMarkers), "角标按 1/zoom 逆缩放（放大地图不吹大角标）");
// #2213：行高 / 字号 / 配色烘进 MapSpawnAreaLabel.prefab，运行时不再回填
const areaLabelPrefab = JSON.parse(read("assets/ui/features/map-preview/MapSpawnAreaLabel.prefab"));
const areaLabel = areaLabelPrefab.find((o) => o && o.__type__ === "cc.Label");
check(!!areaLabel && areaLabel._lineHeight === 14 && areaLabel._fontSize === 12, "两行文本框行高 / 字号烘进 MapSpawnAreaLabel.prefab");
check(!/label\.lineHeight\s*=/.test(buildMarkers), "行高不再运行时回填");

// #2294：绘制实现收进 prefab 组件载体 PrefabCarrierOps（view-bindings 只做零样式数据接口），MapDrawOps 只保留业务转发
const corners = bodyOf(read("assets/ui/carriers/PrefabCarrierOps.ts"), "export function paintSpawnCorners");
check(!!corners, "能切到 drawSpawnAreaCorners 方法体");
check(!corners.includes(".clear()"), "补画角标时不许 clear（同一张 Graphics 上还有白点）");
check(corners.includes("graphics.stroke()"), "角标是描线（stroke）而不是填充");

const mapperSource = read("assets/configs/game-config.ts");
/** 取 `spawnAreas:` 这一段（到 `teleports:` 之前）—— 它不是函数，按大括号切会被 `({` 提前截断 */
const mapperStart = mapperSource.indexOf("spawnAreas: (row.spawnAreas ?? [])");
const mapperEnd = mapperSource.indexOf("teleports: (row.teleports", mapperStart);
const mapper = mapperStart >= 0 && mapperEnd > mapperStart ? mapperSource.slice(mapperStart, mapperEnd) : "";
check(!!mapper, "能定位快照里的 spawnAreas 清洗段");
check(
  mapper.includes("name: String(area.name ?? \"\")") && mapper.includes("w: Number(area.w) || 0") && mapper.includes("h: Number(area.h) || 0"),
  "快照清洗保留 name / w / h",
);

const types = bodyOf(read("assets/types/map.ts"), "export interface MapSpawnAreaPoint");
check(
  types.includes("name: string") && types.includes("w: number") && types.includes("h: number"),
  "MapSpawnAreaPoint 类型带 name / w / h",
);

// #1865：布局配置已删 —— 等级文案模板进 texts.ts，角标几何进 MapPreviewDialog 的 MARKER_STYLE
const texts = read("assets/configs/texts.ts");
check(
  /map_preview_monster_level:\s*"Lv\.\{level\}"/.test(texts),
  "等级文案模板在 texts.ts 里（含 {level} 占位）",
);
check(
  /spawnCornerArm:\s*\d/.test(dialog) && /spawnCornerWidth:\s*[\d.]+/.test(dialog),
  "角标长度 / 线宽在 MapPreviewDialog 的 MARKER_STYLE 常量里",
);

console.log("— 四、两端契约：服务端快照 —");
const serverRead = (rel) => fs.readFileSync(path.join(SERVER_ROOT, rel), "utf8");
const dto = serverRead("src/modules/map/dto/map.dto.ts");
const dtoBody = bodyOf(dto, "export class MapSpawnAreaPointDto");
check(!!dtoBody, "能切到 MapSpawnAreaPointDto 类体");
check(dtoBody.includes("name: string") && dtoBody.includes("w: number") && dtoBody.includes("h: number"), "DTO 声明 name / w / h");
const dtoOf = bodyOf(serverRead("src/modules/map/map.service.ts"), "private spawnAreaPointDtoOf(area: MapSpawnAreaRow)");
check(!!dtoOf, "能切到 spawnAreaPointDtoOf 方法体");
check(
  dtoOf.includes("name: area.name") && dtoOf.includes("w: area.w") && dtoOf.includes("h: area.h"),
  "下发时真的把三列填进去了（漏一个 = 客户端画 0 尺寸框，静默）",
);

if (failed) {
  console.log(`\n!! 有 ${failed} 项断言不通过`);
  process.exitCode = 1;
} else {
  console.log("\nPASS：刷怪区四角 / 两行文案 / 两端契约全部通过。");
}
