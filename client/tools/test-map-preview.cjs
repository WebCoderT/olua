#!/usr/bin/env node
/**
 * 地图预览图路径回归单测（#1493；行为断言跑的是真实函数 `configs/layout/images.ts`）
 *
 * 背景：**资源目录 ≠ 地图 id**（#1401 派生图）。地图本体（TMX / 图层图）早就按
 * `mapSrcOf(id)`（快照下发的 `src`）加载，但预览图这条支路还在拿 id 拼
 * `map/<id>/preview` —— 派生图（id `00001` / 目录 `40`）在 HUD 小地图、地图预览弹窗、
 * 管理端卡片与画布上一律破图（磁盘上根本没有 `map/00001/`）。
 *
 * 盯的不变量（改取图规则后必须全绿）：
 * · 传资源路径 `map/40/40` → `map/40/preview`（目录取自 src 的前缀，不是 id）
 * · 传裸 id `0` → `map/0/preview`（快照未到时出厂图 id == 目录，照旧能显示）
 * · 空串 / 只有斜杠 → 空串（不许拼出 `map//preview`）
 * · 末尾多余斜杠不产生空目录段
 * · 两个客户端调用点必须**经过 `mapSrcOf`**（防回退成按 id 拼）
 * · 管理端 `api/gameData.mapPreview` 与客户端同一规则（它是这条路径约定的镜像）
 *
 * 用法：node client/tools/test-map-preview.cjs
 * 找不到 tsc 时可用 TSC=/path/to/typescript/bin/tsc 指定。
 */
const fs = require("fs");
const path = require("path");
const { PROJECT_ROOT, prepare, check, finish, fail } = require("./lib/configs-sandbox.cjs");

const ADMIN = path.resolve(PROJECT_ROOT, "..", "admin");

/** 读一份源码（守点用） */
function read(rel) {
  return fs.readFileSync(rel, "utf8");
}

/**
 * 取一个类方法 / 函数的函数体（按大括号配对）
 *
 * 不做正则一把梭：方法体里嵌着模板串与对象字面量，只有配对着数括号才切得准。
 * 名字写错时返回空串 —— 断言会立刻红，不会「找不到就当通过」。
 */
function bodyOf(src, header) {
  const at = src.indexOf(header);
  if (at < 0) return "";
  const open = src.indexOf("{", at + header.length);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
}

function main() {
  let outDir;
  try {
    outDir = prepare("olua-map-preview-path", ["configs/layout/images.ts"]);
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }
  const { mapPreviewImage } = require(path.join(outDir, "configs/layout/images.js"));

  console.log("\n— A. 预览图路径按资源目录推 —");

  check(
    mapPreviewImage("map/40/40") === "map/40/preview",
    "派生图：src map/40/40 → map/40/preview（目录取 src，不是 id）",
    mapPreviewImage("map/40/40"),
  );
  check(
    mapPreviewImage("map/00000/00000") === "map/00000/preview",
    "id 与目录同名（00000）：src 推出的路径与按 id 拼的一致",
    mapPreviewImage("map/00000/00000"),
  );
  check(mapPreviewImage("0") === "map/0/preview", "裸 id 兜底：0 → map/0/preview", mapPreviewImage("0"));
  check(mapPreviewImage("") === "", "空串 → 空串（不拼 map//preview）", JSON.stringify(mapPreviewImage("")));
  check(mapPreviewImage("/") === "", "只有斜杠 → 空串", JSON.stringify(mapPreviewImage("/")));
  check(
    mapPreviewImage("map/40/40/") === "map/40/preview",
    "末尾多余斜杠不产生空目录段",
    mapPreviewImage("map/40/40/"),
  );
  check(
    mapPreviewImage("map/40/40") !== mapPreviewImage("map/00001/00001"),
    "反证：目录不同则路径不同（否则这条规则等于没生效）",
    `${mapPreviewImage("map/40/40")} ≠ ${mapPreviewImage("map/00001/00001")}`,
  );

  console.log("\n— B. 客户端调用点必须走快照 src —");
  const smallMap = bodyOf(read(path.join(PROJECT_ROOT, "assets/ui/components/hud/SmallMap.ts")), "private loadMapImage(");
  const previewDialog = bodyOf(
    read(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/MapPreviewDialog.ts")),
    "private loadPreviewImage(",
  );
  check(smallMap.length > 0, "切到 SmallMap.loadMapImage 方法体（按大括号配对）", `${smallMap.length} 字符`);
  check(previewDialog.length > 0, "切到 MapPreviewDialog.loadPreviewImage 方法体", `${previewDialog.length} 字符`);
  check(smallMap.includes("mapSrcOf("), "SmallMap 底图经 mapSrcOf 取资源目录（不是裸 mapId）");
  check(previewDialog.includes("mapSrcOf("), "预览弹窗底图经 mapSrcOf 取资源目录（不是裸 mapId）");
  check(!/mapPreviewImage\(\s*mapId\s*\)/.test(smallMap), "SmallMap 没有直接拿 mapId 拼预览图（回退即红）");
  check(!/mapPreviewImage\(\s*mapId\s*\)/.test(previewDialog), "预览弹窗没有直接拿 mapId 拼预览图（回退即红）");

  console.log("\n— C. 管理端同一规则 —");
  const adminBody = bodyOf(read(path.join(ADMIN, "src/api/gameData.ts")), "export function mapPreview(");
  check(adminBody.length > 0, "切到 admin mapPreview 函数体", `${adminBody.length} 字符`);
  check(adminBody.includes('lastIndexOf("/")'), "管理端预览图也按「最后一个斜杠前」取目录，不是拼 id");
  check(!adminBody.includes("`map/${id}/preview`"), "管理端没有残留按 id 拼的旧写法");

  // 管理端四处调用点：卡片 / 画布 / 监控 / 实体目录，都必须把资源路径交给 mapPreview
  const callSites = [
    ["src/pages/MapsPage.tsx", "mapPreview(item.src)", "地图卡片"],
    ["src/components/map/MapCanvas.tsx", "mapPreview(detail.src)", "详情画布"],
    ["src/components/map/MapMonitor.tsx", "mapPreview(src)", "监控面板"],
    ["src/components/entity/catalog.ts", "mapSummary(id)?.src", "实体目录图标"],
  ];
  for (const [file, needle, label] of callSites) {
    const src = read(path.join(ADMIN, file));
    check(src.includes(needle), `${label}：${needle}`, src.includes(needle) ? "" : "没找到（可能被改回按 id 拼）");
  }

  finish("✅ 地图预览图路径：7 条行为 + 6 条守点全部通过");
}

main();
