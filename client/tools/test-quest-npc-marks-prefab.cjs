#!/usr/bin/env node
/**
 * NPC 头顶任务标记 prefab 化的逻辑守点（#2230 / #2213 子项）
 *
 * 只守逻辑接线与组件行为，不读 prefab / 场景 / meta 的外观数据：
 * - 静态控制器不再 createLabel / 写颜色字号，只 instantiate + 摆世界坐标 + apply；
 * - 组件 apply 只切 prefab 两态 active 与整块显隐（编译真实组件验证行为）；
 * - setPrefab 由 Game 注入，QuestStore 订阅与 reset/detach 清理口径不变；
 * - catalog / baseline / 生成器登记齐全，静态预览不残留旧样例。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 历史说明里会提到旧写法，守点只看剥掉注释后的代码 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

/** 按大括号配对切出方法体 */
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
function compileMark(sourceText) {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc：用 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-quest-npc-mark-${process.pid}`);
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "QuestNpcMark.ts"), sourceText);
  fs.writeFileSync(
    path.join(srcDir, "cc.d.ts"),
    'declare module "cc" { export const _decorator: any; export class Component {} export class Node {} }\n',
  );
  fs.writeFileSync(
    path.join(sandbox, "node_modules/cc/index.js"),
    'module.exports = { _decorator: { ccclass: () => (c) => c, property: () => () => {} }, Component: class {}, Node: class {} };\n',
  );
  fs.writeFileSync(
    path.join(sandbox, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        experimentalDecorators: true,
        strict: false,
        skipLibCheck: true,
        noEmitOnError: false,
        rootDir: srcDir,
        outDir,
        types: [],
      },
      files: [path.join(srcDir, "QuestNpcMark.ts"), path.join(srcDir, "cc.d.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tsc, "-p", path.join(sandbox, "tsconfig.json")], {
    encoding: "utf8",
  });
  const outFile = path.join(outDir, "QuestNpcMark.js");
  if (!fs.existsSync(outFile)) {
    throw new Error(`QuestNpcMark 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return require(outFile).default;
}

try {
  const marks = code(read("assets/ui/core/QuestNpcMarks.ts"));
  const markSource = read("assets/ui/core/QuestNpcMark.ts");
  const mark = code(markSource);
  const game = code(read("assets/ui/Game.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const generator = read("tools/gen-quest-npc-mark-prefab.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 静态控制器：零手拼 UI / 零静态几何与颜色写入
  const uiBuild = /UiHelper\.create|addComponent\(|setContentSize\(|setPosition\(|setScale\(|setAnchor|fontSize\s*=|\.color\s*=|lineHeight\s*=/;
  check(!uiBuild.test(marks), "QuestNpcMarks 无 createLabel / 静态几何 / 颜色字号写入");
  check(!/createLabel|label\.color/.test(marks), "createLabel 与 label.color 已删除");

  // 2. prefab 注入 + 实例化 + 地图层摆位（唯一位移）
  check(/private static prefab: Prefab \| null = null/.test(marks), "静态 prefab 槽位存在");
  check(/static setPrefab\(prefab: Prefab \| null\): void/.test(marks), "提供 setPrefab 供 Game 注入");
  check(/instantiate\(this\.prefab\)/.test(marks), "attach 走 instantiate(prefab)");
  check(/node\.setWorldPosition\((?:new Vec3\(origin\.x \+ MARK\.offset\.x, origin\.y \+ MARK\.offset\.y, origin\.z\)|engineVec3\(plainPoint3\(origin\.x \+ MARK\.offset\.x, origin\.y \+ MARK\.offset\.y, origin\.z\)\))\)/.test(marks), "世界坐标 = NPC 坐标 + offset（唯一位移）");
  check(/LayerManager\.addToMapLayer\(node\)/.test(marks), "实例挂地图层");
  check(/QuestNpcMark\.prefab 未注入/.test(marks) && /QuestNpcMark @property 引用不全/.test(marks), "缺 prefab / 缺件 fail-fast");
  check(/@property\(\{ type: Prefab \}\)\s*questNpcMarkPrefab: Prefab \| null = null/.test(game), "Game 声明 questNpcMarkPrefab");
  check(/QuestNpcMarks\.setPrefab\(this\.questNpcMarkPrefab\)/.test(game), "Game.start 注入 prefab");

  // 3. 服务端权威口径与订阅 / 清理链路不变
  check(/QuestStore\.onChange\(\(\) => this\.paint\(npcId\)\)/.test(marks), "保留 QuestStore.onChange 订阅");
  check(/entry\.view\.apply\(QuestStore\.markOf\(npcId\)\)/.test(marks), "paint 只把 markOf 交给组件 apply");
  check(/Array\.from\(this\.marks\.keys\(\)\)/.test(marks), "reset 沿用 Array.from 口径");
  check(/entry\.unsubscribe\(\)/.test(marks) && /entry\.node\.destroy\(\)/.test(marks), "detach 退订并销毁实例");

  // 4. 组件源码：apply 只切 active
  check(!uiBuild.test(mark) && !/\.string\s*=|\.color\s*=/.test(mark), "QuestNpcMark 不写静态文字 / 几何 / 颜色");
  check(/availableNode: Node \| null = null/.test(mark) && /readyNode: Node \| null = null/.test(mark), "组件声明两态节点 @property");
  check(/isComplete\(\): boolean/.test(mark) && /this\.availableNode && this\.readyNode/.test(mark), "isComplete 校验两件齐全");
  const apply = methodBody(mark, "public apply(mark:");
  check(/this\.node\.active = mark !== null/.test(apply), "整块显隐只写 active");
  check(/this\.availableNode\.active = mark === "!"/.test(apply) && /this\.readyNode\.active = mark === "\?"/.test(apply), "两态只切 active");
  check(!/color|fontSize|setContentSize|string/.test(apply), "apply 内没有颜色 / 字号 / 文本 / 几何写入");

  // 5. 真行为：编译组件并驱动三态
  const QuestNpcMark = compileMark(markSource);
  const view = Object.create(QuestNpcMark.prototype);
  const available = { active: true };
  const ready = { active: false };
  const root = { active: true };
  view.node = root;
  view.availableNode = available;
  view.readyNode = ready;
  check(view.isComplete() === true, "两态节点齐全时 isComplete 为真");
  view.apply("?");
  check(root.active && !available.active && ready.active, "mark=?: 可交付玉态亮、可接金态灭");
  view.apply("!");
  check(root.active && available.active && !ready.active, "mark=!: 可接金态亮、可交付玉态灭");
  view.apply(null);
  check(!root.active && !available.active && !ready.active, "mark=null: 整块隐藏");

  // 6. 登记与生成器
  check(/QuestNpcMark: "hud"/.test(catalog), "prefab 分类登记为 hud 域");
  check(/"hud\/QuestNpcMark\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/b\.text\("quest_npc_mark_available"/.test(generator) && /b\.text\("quest_npc_mark_ready"/.test(generator), "生成器烘两态文字节点");
  check(/fontSize: T\.fontSize\.f20/.test(generator) && /w: 40,\s*h: 26/.test(generator) && /T\.gold\[4\]/.test(generator) && /T\.badge\.jade\.text/.test(generator), "生成器烘字号 / 文本框 / 两档颜色");
  check(/b\.custom\(scriptType\("ui\/core\/QuestNpcMark\.ts\.meta"\)/.test(generator) && /b\.finish\("ui\/prefabs\/hud"\)/.test(generator), "生成器写组件槽位并落 hud 目录");
  check(!/sample:\s*"quest_npc_mark|quest_npc_mark_static/.test(staticPreviews), "静态预览生成器无旧样例");

  if (failures === 0) {
    console.log("PASS：NPC 头顶标记 prefab 化逻辑守点（实例化 / 摆位 / apply 三态 / 订阅清理 / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
