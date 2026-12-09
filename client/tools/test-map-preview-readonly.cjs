#!/usr/bin/env node
/**
 * 世界地图点节点 → 只读预览目标图（#2053）守点
 *
 * 行为链：世界地图点未锁定节点 → 关世界地图 → 开目标图的地图预览；
 * 目标图是当前图时仍是可交互那份（寻路 / 传送不丢），别的图只读（不画实时点位、
 * 不响应点地寻路 / 传送），锁定节点只提示不打开。
 *
 * 盯四件事：
 * 1. **纯函数真行为**：编译真实 `ui/utils/map/tmxPixelSize.ts`，TMX 头解析出整图像素
 *    （格数 × 单格尺寸）；坏 XML / 缺尺寸返回 null（不猜尺寸，宁可不画标记）。
 * 2. **目标图几何来源**：MapPreviewDialog 只读态从**目标图 TMX 头**拿整图像素范围，
 *    `createPreviewProjection` 据此投影，不读 AutoBattle 当前地图节点。
 * 3. **交互隔离**：只读态 `update` 早退（不画角色 / 怪物点）、`handleClick` 早退
 *    （不寻路 / 不传送），但缩放 / 拖拽照旧；关闭时清掉预览图 id 与几何。
 * 4. **接线**：WorldMapDialog 的回调带 mapId、锁定分支不回调；SmallMap 先关世界地图
 *    再以 mapId 开预览；标题 / 预览图 / 标记 / 提示行都跟着目标图走。
 * 5. **带目标图重开决策（真行为）**：从弹窗里的「世界地图」按钮进总览时旧弹窗还开着，
 *    `open(mapId)` 必须先关再建，否则「已打开就跳过」吞掉目标图，看到的还是当前图。
 *
 * 反证：把纯函数改成恒返回 null / 恒 reuse，把只读早退删掉、把回调改回无参，对应判据必须判红。
 *
 * 用法：node client/tools/test-map-preview-readonly.cjs（找不到 tsc 时用 TSC=… 指定）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (label, ok, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出方法体（含签名，注释里的同名字样不算） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译零依赖纯函数模块（沙箱里只要它一个文件；跑真行为，不靠正则猜） */
function compilePure(sourceText, relPath, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-pure-${tag}`);
  const outDir = path.join(sandbox, "out");
  const assetsDir = path.join(sandbox, "assets");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(path.join(assetsDir, relPath)), { recursive: true });
  const entry = path.join(assetsDir, relPath);
  fs.writeFileSync(entry, sourceText);
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        rootDir: assetsDir,
        outDir,
        types: [],
      },
      files: [entry],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const outFile = path.join(outDir, relPath.replace(/\.ts$/, ".js"));
  if (!fs.existsSync(outFile)) {
    throw new Error(`${relPath} 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return require(outFile);
}
const compileTmxSize = (src, tag) => compilePure(src, "ui/utils/map/tmxPixelSize.ts", tag);
const compilePreviewOpen = (src, tag) => compilePure(src, "ui/utils/map/previewOpen.ts", tag);

try {
  console.log("\n— 一、TMX 头解析纯函数（真行为）—");
  const tmxSrc = read("assets/ui/utils/map/tmxPixelSize.ts");
  const { mapPixelSizeFromTmx } = compileTmxSize(tmxSrc, "real");

  const sample = `<?xml version="1.0"?><map version="1.10" width="81" height="93" tilewidth="48" tileheight="32" orientation="orthogonal"><layer name="ground"/></map>`;
  const size = mapPixelSizeFromTmx(sample);
  check("标准 TMX 头解析出整图像素（81×48 / 93×32）", !!size && size.width === 3888 && size.height === 2976, JSON.stringify(size));
  const single = `<MAP WIDTH='10' HEIGHT='20' TILEWIDTH='32' TILEHEIGHT='32'>`;
  const s2 = mapPixelSizeFromTmx(single);
  check("大小写 / 单引号 / 属性乱序也认", !!s2 && s2.width === 320 && s2.height === 640, JSON.stringify(s2));
  check("无 map 标签 → null", mapPixelSizeFromTmx("<html></html>") === null);
  check("缺 tile 尺寸 → null", mapPixelSizeFromTmx('<map width="10" height="10">') === null);
  check("0 尺寸 → null", mapPixelSizeFromTmx('<map width="0" height="10" tilewidth="32" tileheight="32">') === null);
  check("空串 → null", mapPixelSizeFromTmx("") === null);
  // 反证：把解析改成恒 null，真行为断言必须挂
  const broken = compileTmxSize(tmxSrc.replace("return width > 0 && height > 0 ? { width, height } : null;", "return null;"), "broken");
  check("反证：解析恒 null 时标准头拿不到尺寸", broken.mapPixelSizeFromTmx(sample) === null);

  console.log("\n— 一·五、带目标图打开的决策（真行为；#2053 回归）—");
  const openSrc = read("assets/ui/utils/map/previewOpen.ts");
  const { previewOpenDecision } = compilePreviewOpen(openSrc, "open-real");
  check("已开 + 带 mapId → 必须先关再建（原 bug：被『已打开就跳过』吞掉）", previewOpenDecision(true, "00106") === "reopen");
  check("已开 + 无 mapId → 沿用原窗口（Tab / 点小地图的 toggle）", previewOpenDecision(true) === "reuse" && previewOpenDecision(true, "") === "reuse");
  check("未开 + 带 mapId → 正常新建", previewOpenDecision(false, "00106") === "open");
  check("未开 + 无 mapId → 正常新建", previewOpenDecision(false) === "open");
  // 反证：把决策改成恒 reuse（即回归前的写法），真行为断言必须挂
  const brokenOpen = compilePreviewOpen(openSrc.replace('if (isOpen && mapId) return "reopen";', 'if (isOpen && mapId) return "reuse";'), "open-broken");
  check("反证：恒 reuse 时带 mapId 拿不到 reopen", brokenOpen.previewOpenDecision(true, "00106") !== "reopen");

  console.log("\n— 二、MapPreviewDialog 只读态 —");
  const dialogSrc = read("assets/ui/components/dialogs/MapPreviewDialog.ts");
  const cleanDialog = stripComments(dialogSrc);

  check("open 收可选 mapId", /open\(mapId\?: string\)/.test(cleanDialog));
  check("open 带 mapId 时先按决策关旧窗（不吞目标图）", /previewOpenDecision\(.*mapId.*\) === "reopen"\) this\.close\(\)/.test(cleanDialog), cleanDialog.slice(cleanDialog.indexOf("open(mapId?"), cleanDialog.indexOf("open(mapId?") + 320));
  check("目标图 = 当前图时落回交互态（mapId 清空）", /this\.previewMapId = mapId && mapId !== currentMapId \? mapId : ""/.test(cleanDialog));
  check("标题跟随目标图", /mapLabelOf\(titleMapId\)/.test(cleanDialog));
  check("预览图装载跟随目标图", /this\.loadPreviewImage\(titleMapId, mount\)/.test(cleanDialog));
  check("标记读目标图快照配置", /maps\.get\(this\.previewMapId \|\| AutoBattle\.getMapId\(\)\)/.test(cleanDialog));
  check("只读态加载目标图 TMX 头", /loadPreviewBounds\(this\.previewMapId, mount\)/.test(cleanDialog) && /mapPixelSizeFromTmx\(asset\.tmxXmlStr\)/.test(cleanDialog));
  // 方法带对象返回类型，methodBody 会切到返回类型那个 `{` —— 这里按整文件搜投影那几行
  const projectionAt = cleanDialog.indexOf("const bounds = this.previewMapId ? this.previewBounds");
  const projection = projectionAt >= 0 ? cleanDialog.slice(projectionAt, projectionAt + 400) : "";
  check("投影用目标图几何（不是当前图节点）", /this\.previewMapId \? this\.previewBounds/.test(projection) && /getMapWorldRect\(map\)/.test(projection), projection.slice(0, 200));
  check("异步回来时校验弹窗 / 目标图未变", /this\.previewMapId !== mapId/.test(cleanDialog));

  const updateBody = methodBody(cleanDialog, "update() {");
  check("只读态 update 早退（不画实时点）", /if \(this\.previewMapId\) return;/.test(updateBody), updateBody.slice(0, 160));
  const handleClick = cleanDialog.slice(cleanDialog.indexOf("const handleClick ="), cleanDialog.indexOf("viewport.on("));
  check("只读态点地不寻路 / 不传送", /if \(this\.previewMapId\) return;/.test(handleClick));
  check("只读提示行走文案（不误导成可寻路）", /map_preview_readonly_hint/.test(cleanDialog));
  check("关闭时清预览图 id / 几何", /this\.previewMapId = "";[\s\S]{0,80}this\.previewBounds = null/.test(methodBody(cleanDialog, "close()")));

  console.log("\n— 三、接线：世界地图 → 目标图预览 —");
  const worldSrc = read("assets/ui/components/dialogs/WorldMapDialog.ts");
  const smallSrc = read("assets/ui/components/hud/SmallMap.ts");
  check("WorldMapDialog 回调带 mapId", /openPreview: \(\(mapId: string\) => void\) \| null/.test(worldSrc));
  const selectNode = methodBody(stripComments(worldSrc), "private selectNode(mapId: string)");
  check("未锁定节点回调带 mapId", /this\.openPreview\?\.\(mapId\)/.test(selectNode), selectNode.slice(0, 400));
  check("锁定分支不回调（只提示）", (() => {
    const lockedAt = selectNode.indexOf("if (mapLevelLocked");
    const openAt = selectNode.indexOf("openPreview");
    const locked = selectNode.slice(lockedAt, openAt);
    return lockedAt >= 0 && openAt > lockedAt && locked.includes("return;") && !/openPreview/.test(locked);
  })());
  check("SmallMap 先关世界地图再开目标图预览", /this\.worldMapDialog\.close\(\);[\s\S]{0,160}this\.mapPreviewDialog\.close\(\);[\s\S]{0,80}this\.mapPreviewDialog\.open\(mapId\)/.test(smallSrc));
  check("反证：回调改回无参时判据红", !/openPreview\?\.\(\)/.test(worldSrc));

  // 文案 key 存在（不是代码里写死的中文）
  const texts = read("assets/configs/texts.ts");
  check("只读提示 key 在 texts.ts 登记", /map_preview_readonly_hint:/.test(texts));

  // 新脚本必须有 .meta（Cocos 不导入无 meta 的 ts）
  check("tmxPixelSize.ts.meta 在位", fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/utils/map/tmxPixelSize.ts.meta")));
  check("previewOpen.ts.meta 在位", fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/utils/map/previewOpen.ts.meta")));
} catch (error) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (error && error.stack ? error.stack : error));
}

if (failures) {
  console.log(`\n✗ 世界地图→目标图只读预览守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 世界地图→目标图只读预览守点：TMX 头解析 / 目标图几何 / 交互隔离 / 接线全部通过（#2053）");
