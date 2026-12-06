#!/usr/bin/env node
/**
 * 输入框 DOM 覆盖层（光标）落位守点（#2043）
 *
 * 现象：网页端点开输入框后，闪烁光标落在输入框**下方**几十像素。
 * 根因：Web 端 EditBox 编辑时引擎建一个绝对定位的 DOM `<input>`，位置由
 * `edit-box-impl._updateMatrix()` 用「世界矩阵 × 相机 RT × 视口 / dpr」算 —— 本项目
 * 「UILayer 每帧跟着主角搬 + 相机跟随」的结构下算不准；#2041 让编辑态真正成立后才暴露。
 *
 * 守四件事：
 *  1. **换算数学**（编译真实 text-input-rect.ts 验算）：屏幕坐标（物理像素、原点左下）→
 *     视口 CSS 矩形（CSS 像素、原点左上）；y 翻向、按「CSS / 像素」比例缩放、canvas 页内偏移；
 *     对角点顺序无关；canvas 尺寸为 0 时返回 null（退化）。
 *  2. **落位来源**：DomInputOverlay 用相机 `worldToScreen` + UITransform 两角自己算，
 *     不再信引擎的 `_updateMatrix`（本项目会偏）。
 *  3. **压过引擎**：所有几何样式写 `!important`（引擎写的是普通行内样式）、`position: fixed`、
 *     `transform: none`、`line-height = 高度`（光标与 Label 垂直居中一致）；不写 `display`
 *     （结束编辑时引擎照常隐藏覆盖层）。
 *  4. **接线与生命周期**：TextInputState 的 BEGAN 延一拍对齐、ENDED / 销毁清登记；
 *     窗口 resize 重算；非浏览器平台不碰 DOM。
 *
 * 反证（改完必须红）：把 `!important` 去掉 / 删掉 BEGAN 的接线 / 改用节点矩阵而不是
 * `worldToScreen` / 去掉 `sys.isBrowser` 门禁，都要判红。
 *
 * 用法：node client/tools/test-editbox-overlay.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const RECT = "assets/ui/utils/input/text-input-rect.ts";
const OVERLAY = "assets/ui/utils/input/DomInputOverlay.ts";
const STATE = "assets/ui/utils/input/TextInputState.ts";

const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 按大括号配对切出一个方法/函数的函数体（含签名行到闭合括号） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start);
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
  const candidates = [process.env.TSC, path.join(CLIENT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(creatorRoot, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译纯换算模块（零 cc 依赖，直接 require 验算） */
function compileRect() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-text-input-rect");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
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
        noEmitOnError: false,
        rootDir: path.join(CLIENT_ROOT, "assets"),
        outDir,
        types: [],
      },
      files: [path.join(CLIENT_ROOT, RECT)],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const compiled = path.join(outDir, "ui/utils/input/text-input-rect.js");
  if (!fs.existsSync(compiled)) {
    throw new Error(`text-input-rect 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return compiled;
}

try {
  //#region 一、换算数学（编译真实模块）
  console.log("— 一、屏幕坐标 → 视口 CSS 矩形（真行为）—");
  const { screenCornersToCssRect } = require(compileRect());

  // dpr = 1：像素尺寸 = CSS 尺寸，y 要上下翻
  const unit = screenCornersToCssRect({ x: 0, y: 0 }, { x: 200, y: 100 }, {
    left: 0, top: 0, width: 1920, height: 1080, pixelWidth: 1920, pixelHeight: 1080,
  });
  check("dpr=1：左下角贴画布左缘 → left 0", !!unit && unit.left === 0, JSON.stringify(unit));
  check("dpr=1：尺寸不缩放", !!unit && unit.width === 200 && unit.height === 100, JSON.stringify(unit));
  check("dpr=1：屏幕 y=100（距底）→ CSS top 980（1080−100）", !!unit && unit.top === 980, JSON.stringify(unit));
  check("dpr=1：scaleY = 1", !!unit && unit.scaleY === 1, JSON.stringify(unit));

  // retina dpr = 2：CSS 尺寸是像素的一半
  const retina = screenCornersToCssRect({ x: 1000, y: 200 }, { x: 1200, y: 300 }, {
    left: 0, top: 0, width: 1920, height: 1080, pixelWidth: 3840, pixelHeight: 2160,
  });
  check("dpr=2：像素 1000 → CSS 500", !!retina && retina.left === 500, JSON.stringify(retina));
  check("dpr=2：top 按 CSS/像素比例翻向 ((2160−300)/2)", !!retina && retina.top === 930, JSON.stringify(retina));
  check("dpr=2：宽高按比例缩半", !!retina && retina.width === 100 && retina.height === 50, JSON.stringify(retina));
  check("dpr=2：scaleY = 0.5", !!retina && retina.scaleY === 0.5, JSON.stringify(retina));

  // canvas 在页面里的偏移（页头 / 居中布局）要原样带上
  const offset = screenCornersToCssRect({ x: 100, y: 0 }, { x: 200, y: 40 }, {
    left: 120, top: 64, width: 960, height: 540, pixelWidth: 1920, pixelHeight: 1080,
  });
  check("canvas 页内偏移计入（120 + 100×0.5 = 170）", !!offset && offset.left === 170, JSON.stringify(offset));
  check("canvas 页内偏移计入（64 + (1080−40)×0.5 = 584）", !!offset && offset.top === 584, JSON.stringify(offset));

  // 对角点顺序无关（锚点不同时两个角的传入顺序可能反过来）
  const swapped = screenCornersToCssRect({ x: 200, y: 100 }, { x: 0, y: 0 }, {
    left: 0, top: 0, width: 1920, height: 1080, pixelWidth: 1920, pixelHeight: 1080,
  });
  check("对角点顺序无关（min/max 取值）", !!swapped && JSON.stringify(swapped) === JSON.stringify(unit), JSON.stringify(swapped));

  // 非等比（宽高缩放不同）：宽用 scaleX、高用 scaleY
  const uneven = screenCornersToCssRect({ x: 0, y: 0 }, { x: 1000, y: 500 }, {
    left: 0, top: 0, width: 500, height: 1000, pixelWidth: 2000, pixelHeight: 1000,
  });
  check("宽高各自按自己的比例换算", !!uneven && uneven.width === 250 && uneven.height === 500, JSON.stringify(uneven));

  // 退化：canvas 未上屏 / 尺寸为 0 → null（调用方退回引擎落位，不写坏样式）
  const box = { left: 0, top: 0, width: 1920, height: 1080, pixelWidth: 1920, pixelHeight: 1080 };
  check(screenCornersToCssRect({ x: 0, y: 0 }, { x: 1, y: 1 }, { ...box, pixelWidth: 0 }) === null, "像素宽为 0 → null");
  check(screenCornersToCssRect({ x: 0, y: 0 }, { x: 1, y: 1 }, { ...box, height: 0 }) === null, "CSS 高为 0 → null");
  //#endregion

  //#region 二、落位来源：自己换算，不信引擎 matrix
  console.log("— 二、DomInputOverlay 用 worldToScreen 自己算 —");
  const overlaySrc = stripComments(read(OVERLAY));
  check("DomInputOverlay 模块存在", overlaySrc.length > 0);
  check("用渲染相机的 worldToScreen（物理像素口径）", /camera\.worldToScreen\(/.test(overlaySrc));
  check(
    "取 UITransform 的左下 / 右上两角（含锚点，世界矩阵变换）",
    /getWorldMatrix\(\)/.test(overlaySrc) && /anchorX \* width/.test(overlaySrc) && /anchorY \* height/.test(overlaySrc),
  );
  check("换算交给纯模块 screenCornersToCssRect", /screenCornersToCssRect\(/.test(overlaySrc));
  check(
    "canvas 像素尺寸与 CSS 盒子都读（不碰 devicePixelRatio）",
    /canvas\.width/.test(overlaySrc) && /getBoundingClientRect\(\)/.test(overlaySrc) && !/devicePixelRatio/.test(overlaySrc),
  );
  const cameraOf = methodBody(overlaySrc, "function sceneCamera(");
  check("相机从当前场景取（每个场景只有一台）", /getComponentsInChildren\(Camera\)/.test(cameraOf));
  const align = methodBody(overlaySrc, "export function alignDomInputOverlay(");
  check("找不到 DOM input / canvas / 相机时静默跳过（不抛、不写坏样式）", /if \(!element\) return;/.test(align) && /if \(!canvas \|\| !camera\) return;/.test(align));
  check("非浏览器平台不碰 DOM（sys.isBrowser 门禁）", /if \(!sys\.isBrowser\) return;/.test(align));
  check("只对齐当前编辑框（别的框的 ENDED 不会把它的覆盖层挪走）", /editingBox !== editBox/.test(align) && /isValid\(editBox, true\)/.test(align));
  //#endregion

  //#region 三、压过引擎：important / fixed / 不写 display
  console.log("— 三、样式写法（行内 important 压过引擎的普通行内样式）—");
  const apply = methodBody(overlaySrc, "function applyStyle(");
  check("applyStyle 存在", !!apply);
  check("position: fixed（不吃父元素定位上下文、不受页面滚动影响）", /setProperty\("position", "fixed", "important"\)/.test(apply));
  check(
    "left / top / width / height 全部 important",
    /setProperty\("left", `\$\{rect\.left\}px`, "important"\)/.test(apply)
      && /setProperty\("top", `\$\{rect\.top\}px`, "important"\)/.test(apply)
      && /setProperty\("width", `\$\{rect\.width\}px`, "important"\)/.test(apply)
      && /setProperty\("height", `\$\{rect\.height\}px`, "important"\)/.test(apply),
  );
  check("transform 清成 none（压过引擎写的 matrix）", /setProperty\("transform", "none", "important"\)/.test(apply));
  check("bottom / right 归 auto（引擎把 bottom 设成 0，留着会二次偏移）", /setProperty\("bottom", "auto", "important"\)/.test(apply) && /setProperty\("right", "auto", "important"\)/.test(apply));
  check("padding / margin / border 归零（引擎布局与 CSS 盒模型不要叠加）", /setProperty\("padding", "0", "important"\)/.test(apply) && /setProperty\("margin", "0", "important"\)/.test(apply));
  check("line-height = 高度（光标与 Label 的 verticalAlign CENTER 同高）", /setProperty\("line-height", `\$\{rect\.height\}px`, "important"\)/.test(apply));
  check("字号按「Label 字号 × 世界缩放 × CSS/世界」换算（光标高度跟着文字）", /textLabel\.fontSize/.test(apply) && /getWorldScale\(\)\.y/.test(apply));
  check("不覆盖 display（结束编辑时引擎照常 display: none）", !/setProperty\("display"/.test(overlaySrc));
  //#endregion

  //#region 四、接线与生命周期
  console.log("— 四、TextInputState 接线 + 延一拍 + resize —");
  const begin = methodBody(overlaySrc, "export function beginDomInputOverlay(");
  check("编辑开始时登记本轮编辑框", /editingBox = editBox/.test(begin));
  check("延一拍再对齐（引擎先派发 BEGAN，再 _showDom + focus）", /setTimeout\(\(\) => alignDomInputOverlay\(editBox\), 0\)/.test(begin));
  check("窗口 resize 时重算", /addEventListener\("resize"/.test(overlaySrc) && /alignDomInputOverlay\(editingBox\)/.test(overlaySrc));
  const end = methodBody(overlaySrc, "export function endDomInputOverlay(");
  check("结束编辑只清登记（覆盖层由引擎隐藏）", /editingBox = null/.test(end));

  const stateSrc = stripComments(read(STATE));
  const beganHandler = stateSrc.slice(stateSrc.indexOf("EDITING_DID_BEGAN"), stateSrc.indexOf("EDITING_DID_ENDED"));
  check("TextInputState：BEGAN 里对齐覆盖层", /beginDomInputOverlay\(editBox\)/.test(beganHandler));
  const endedHandler = stateSrc.slice(stateSrc.indexOf("EDITING_DID_ENDED"), stateSrc.indexOf("NODE_DESTROYED"));
  check("TextInputState：ENDED 里清登记", /endDomInputOverlay\(editBox\)/.test(endedHandler));
  const destroyedHandler = methodBody(stateSrc, "node.once(Node.EventType.NODE_DESTROYED");
  check("TextInputState：输入框销毁时也清登记", /endDomInputOverlay\(editBox\)/.test(destroyedHandler));
  check("TextInputState 引入 DomInputOverlay", /from "\.\/DomInputOverlay"/.test(stateSrc));

  for (const rel of [RECT, OVERLAY]) {
    check(`${path.basename(rel)} 带 meta（Cocos 才会导入）`, fs.existsSync(path.join(CLIENT_ROOT, `${rel}.meta`)));
  }
  //#endregion

  //#region 五、反证
  console.log("— 五、反证（改回旧形态必红）—");
  const noImportant = apply.replace(/setProperty\("transform", "none", "important"\)/, 'setProperty("transform", "none")');
  check("反证：transform 去掉 important 会被拦（引擎 matrix 会盖回来）", noImportant !== apply && !/setProperty\("transform", "none", "important"\)/.test(noImportant));
  const noSync = stateSrc.replace("beginDomInputOverlay(editBox);", "");
  check("反证：BEGAN 不接对齐会被拦", noSync !== stateSrc && !/beginDomInputOverlay\(editBox\)/.test(noSync.slice(noSync.indexOf("EDITING_DID_BEGAN"), noSync.indexOf("EDITING_DID_ENDED"))));
  const byMatrix = overlaySrc.split("camera.worldToScreen(").join("camera.");
  check("反证：不用 worldToScreen 会被拦（改成读节点 matrix 就是引擎那套错算法）", byMatrix !== overlaySrc && !/camera\.worldToScreen\(/.test(byMatrix));
  //#endregion

  if (failures > 0) {
    console.log(`输入框光标落位守点 —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log("输入框光标落位守点全部通过（换算数学 / 落位来源 / 压过引擎 / 接线与生命周期）");
} catch (error) {
  console.log(`  [!!] 执行异常：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
