#!/usr/bin/env node
/**
 * 网络诊断文本 prefab 化的逻辑守点（#2284）
 *
 * 只守「接线 + 组件行为 + 幂等」，不读 prefab / 场景的样式数据（观感靠人眼）：
 * - 静态控制器不再 new Node / addComponent / 写 fontSize/lineHeight/color/setPosition；
 * - setPrefab 注入 + instantiate + 缺件 fail-fast，运行时只写动态 label.string；
 * - 组件 isComplete 校验、setText 只写 string；
 * - Game 注入 prefab；catalog / baseline 登记齐全；
 * - 生成器二次运行内容 hash 一致（CRLF→LF 规范化），产物 0 dangling。
 */
const fs = require("node:fs");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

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
  const candidates = [
    process.env.TSC,
    path.join(os.homedir(), ".workbuddy/binaries/node/workspace/node_modules/typescript/bin/tsc"),
    path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** 真编译组件模块，cc 用最小垫片（只提供装饰器与基类） */
function compileView(sourceText) {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc：用 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-net-diag-view-${process.pid}`);
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "NetDiagnosticsView.ts"), sourceText);
  fs.writeFileSync(path.join(srcDir, "cc.d.ts"), 'declare module "cc" { export const _decorator: any; export class Component {} export class Label {} export class Node {} }\n');
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), 'module.exports = { _decorator: { ccclass: () => (c) => c, property: () => () => {} }, Component: class {}, Label: class {}, Node: class {} };\n');
  fs.writeFileSync(path.join(sandbox, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2019", module: "CommonJS", moduleResolution: "node",
      experimentalDecorators: true, strict: false, skipLibCheck: true,
      noEmitOnError: false, rootDir: srcDir, outDir, types: [],
    },
    files: [path.join(srcDir, "NetDiagnosticsView.ts"), path.join(srcDir, "cc.d.ts")],
  }));
  const result = spawnSync(process.execPath, [tsc, "-p", path.join(sandbox, "tsconfig.json")], { encoding: "utf8" });
  const outFile = path.join(outDir, "NetDiagnosticsView.js");
  if (!fs.existsSync(outFile)) throw new Error(`NetDiagnosticsView 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  return require(outFile).default;
}

try {
  const diagSrc = read("assets/ui/utils/net/NetDiagnostics.ts");
  const diag = code(diagSrc);
  const viewSrc = read("assets/ui/components/hud/NetDiagnosticsView.ts");
  const view = code(viewSrc);
  const game = code(read("assets/ui/Game.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const generator = read("tools/gen-net-diagnostics-prefab.cjs");
  const scene = read("assets/scenes/Game.scene");

  // 1. 静态控制器：零运行时 UI 构建 / 零静态几何与颜色写入
  const uiBuild = /new\s+Node\s*\(|addComponent\s*\(|setContentSize\s*\(|setPosition\s*\(|setScale\s*\(|setAnchor|fontSize\s*=|\.color\s*=|lineHeight\s*=|new\s+Color\s*\(/;
  check(!uiBuild.test(diag), "NetDiagnostics 无 new Node / addComponent / 静态几何字号颜色写入");
  check(!/hudPosition|new\s+Vec[23]\s*\(|designResolution|UiHelper/.test(diag), "hudPosition / Vec / designResolution 依赖已删除");

  // 2. prefab 注入 + 实例化 + 缺件 fail-fast + 只写动态文本
  check(/private static prefab: Prefab \| null = null/.test(diag), "静态 prefab 槽位存在");
  check(/static setPrefab\(prefab: Prefab \| null\): void/.test(diag), "提供 setPrefab 供 Game 注入");
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(diag), "mount 走 instantiate(prefab)");
  check(/NetDiagnostics\.prefab 未注入/.test(diag) && /引用不全/.test(diag), "缺 prefab / 缺件 fail-fast");
  check(/view\.setText\(this\.summary\(\)\)/.test(diag), "mount / tick 只把 summary() 交给视图 setText");
  check(/@property\(\{ type: Prefab \}\)\s*netDiagnosticsPrefab: Prefab \| null = null/.test(game), "Game 声明 netDiagnosticsPrefab");
  check(/NetDiagnostics\.setPrefab\(this\.netDiagnosticsPrefab\)/.test(game), "Game.start 注入 prefab");

  // 3. 组件源码：isComplete 校验 + setText 只写 string
  check(/labelNode: Node \| null = null/.test(view), "组件声明 labelNode @property");
  check(/isComplete\(\): boolean/.test(view) && /return !!this\.label/.test(view), "isComplete 校验 label 存在");
  const setText = methodBody(view, "public setText(text: string): void");
  check(/this\.label\.string = text/.test(setText) && !/color|fontSize|setContentSize/.test(setText), "setText 只写动态 string");

  // 4. 真行为：编译组件并驱动 isComplete / setText
  const View = compileView(viewSrc);
  const v = Object.create(View.prototype);
  v.labelNode = null;
  check(v.isComplete() === false, "labelNode 空时 isComplete 为假");
  const label = { string: "" };
  v.labelNode = { getComponent: (t) => (t && t.name === "Label" ? label : label) };
  check(v.isComplete() === true, "labelNode 带 Label 组件时 isComplete 为真");
  v.setText("RTT 12ms");
  check(label.string === "RTT 12ms", "setText 把文本写进 Label.string");

  // 5. 登记与生成器
  check(/NetDiagnostics: "hud"/.test(catalog), "prefab 分类登记为 hud 域");
  check(/"hud\/NetDiagnostics\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/b\.text\("net_diagnostics_text"/.test(generator), "生成器烘文本实例");
  check(/fontSize: T\.fontSize\.f18/.test(generator) && /lineHeight: 22/.test(generator), "生成器烘字号 / 行高");
  check(/x: -948/.test(generator) && /y: 524/.test(generator), "生成器烘左上角坐标");
  check(/color\(120, 200, 255, 230\)/.test(generator), "生成器烘字色");
  check(/b\.custom\(VIEW_COMP, root/.test(generator) && /b\.finish\("ui\/prefabs\/hud"\)/.test(generator), "生成器写组件槽位并落 hud 目录");
  check(/"netDiagnosticsPrefab"/.test(scene), "Game.scene 已绑定 netDiagnosticsPrefab");

  // 6. 幂等：生成器二次运行内容 hash 一致（产物按 CR→LF 规范化后比较）
  const prefabPath = path.join(PROJECT_ROOT, "assets/ui/prefabs/hud/NetDiagnostics.prefab");
  check(fs.existsSync(prefabPath), "NetDiagnostics.prefab 已生成");
  const norm = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
  const before = crypto.createHash("sha256").update(norm(prefabPath)).digest("hex");
  const beforeScene = crypto.createHash("sha256").update(norm(path.join(PROJECT_ROOT, "assets/scenes/Game.scene"))).digest("hex");
  const genPath = path.join(PROJECT_ROOT, "tools/gen-net-diagnostics-prefab.cjs");
  const run = spawnSync(process.execPath, [genPath], { encoding: "utf8", cwd: PROJECT_ROOT });
  check(run.status === 0 && /dangling=0/.test(run.stdout || ""), `生成器二次运行成功且 0 dangling（${(run.stdout || "").trim()}）`);
  const after = crypto.createHash("sha256").update(norm(prefabPath)).digest("hex");
  const afterScene = crypto.createHash("sha256").update(norm(path.join(PROJECT_ROOT, "assets/scenes/Game.scene"))).digest("hex");
  check(before === after && beforeScene === afterScene, "二次运行内容 hash 一致（CRLF→LF 规范化）");

  if (failures === 0) {
    console.log("PASS：网络诊断 prefab 化逻辑守点（注入 / fail-fast / 动态文本 / 登记 / 幂等）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
