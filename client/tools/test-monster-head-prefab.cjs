#!/usr/bin/env node
/**
 * 怪物头顶 UI prefab 化的逻辑 + 结构守点（#2271）
 *
 * - 源码接线：monster-parts 不再拼头顶 / MonsterManager 走 instantiate + View.apply，
 *   死亡隐藏不再按 children 下标翻子件；Game 场景静态注入 prefab；
 * - prefab 结构：血条外槽是 GlassPanel 实例、两段文字是 TextLabel 实例、样例文案在位、
 *   序列化 0 dangling、生成器二次运行幂等；
 * - 组件行为：真编译 MonsterHeadView / MonsterHpBar，用 cc 垫片驱动 place / setName /
 *   apply / setRatio，确认只写动态文本与比例，几何与配色仍读 prefab 的 @property。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

function findTsc() {
  const candidates = [
    process.env.TSC,
    path.join(os.homedir(), ".workbuddy/binaries/node/workspace/node_modules/typescript/bin/tsc"),
    path.join(ROOT, "node_modules/typescript/bin/tsc"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** 真编译两个组件，cc 用最小垫片（只提供装饰器、基类与用到的引擎类型） */
function compileComponents(sources) {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc：用 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-monster-head-${process.pid}`);
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(srcDir), { recursive: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  for (const [name, text] of Object.entries(sources)) fs.writeFileSync(path.join(srcDir, name), text);
  fs.writeFileSync(
    path.join(srcDir, "cc.d.ts"),
    `declare module "cc" {
      export const _decorator: any;
      export class Component { node: any; addComponent(type: any): any; getComponent(type: any): any; }
      export class Node { name: string; active: boolean; getComponent(type: any): any; setPosition(x: number, y: number, z?: number): void; }
      export class Label { string: string; }
      export class Graphics { clear(): void; fill(): void; roundRect(x: number, y: number, w: number, h: number, r: number): void; fillColor: any; }
      export class UITransform { contentSize: { width: number; height: number }; }
      export class Color { constructor(r?: number, g?: number, b?: number, a?: number); }
      export function isValid(value: any): boolean;
    }\n`,
  );
  fs.writeFileSync(
    path.join(sandbox, "node_modules/cc/index.js"),
    `class Component { addComponent() { return null; } getComponent() { return null; } }
     class Node { getComponent() { return null; } setPosition(x, y) { this.pos = [x, y]; } }
     module.exports = {
       _decorator: { ccclass: () => (c) => c, property: () => undefined, executeInEditMode: (c) => c },
       Component, Node, Label: class {}, Graphics: class {}, UITransform: class {}, Color: class {},
       isValid: (v) => !!v && v.valid !== false,
     };\n`,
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
      files: [
        path.join(srcDir, "cc.d.ts"),
        ...Object.keys(sources).map((name) => path.join(srcDir, name)),
      ],
    }),
  );
  const result = spawnSync(process.execPath, [tsc, "-p", path.join(sandbox, "tsconfig.json")], { encoding: "utf8" });
  const files = Object.keys(sources).filter((n) => n.endsWith(".ts")).map((n) => path.join(outDir, n.replace(/\.ts$/, ".js")));
  if (files.some((f) => !fs.existsSync(f))) {
    throw new Error(`组件编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return files.map((f) => require(f).default);
}

/** 所有 `__id__` 引用都必须落在本 prefab 的数组内 */
function danglingOf(objs) {
  const bad = [];
  objs.forEach((o, i) => {
    if (!o || typeof o !== "object") return;
    for (const key of Object.keys(o)) {
      const ref = o[key];
      if (ref && typeof ref === "object" && "__id__" in ref && (!Number.isInteger(ref.__id__) || ref.__id__ < 0 || ref.__id__ >= objs.length)) {
        bad.push(`${i}.${key}`);
      }
    }
    for (const key of ["_children", "_components", "propertyOverrides", "nestedPrefabInstanceRoots"]) {
      (o[key] ?? []).forEach((ref, j) => {
        if (ref && typeof ref === "object" && "__id__" in ref && (!Number.isInteger(ref.__id__) || ref.__id__ < 0 || ref.__id__ >= objs.length)) bad.push(`${i}.${key}[${j}]`);
      });
    }
  });
  return bad;
}

/** 找某条 property override 的值（按属性路径） */
function overrideValues(objs, pathKey) {
  const out = [];
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.PrefabInstance") continue;
    for (const ref of o.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      if (ov && JSON.stringify(ov.propertyPath) === JSON.stringify([pathKey])) out.push(ov.value);
    }
  }
  return out;
}

/** 按规范化内容取摘要：Cocos 编辑器写 CRLF、生成器写 LF，裸字节 hash 会把换行差异误判成非幂等 */
function sha(file) {
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  return require("node:crypto").createHash("sha256").update(text).digest("hex");
}

try {
  const parts = code(read("assets/ui/helpers/parts/monster-parts.ts"));
  const manager = code(read("assets/ui/core/MonsterManager.ts"));
  const game = code(read("assets/ui/Game.ts"));
  const scene = read("assets/scenes/Game.scene");
  const viewSrc = read("assets/ui/components/hud/MonsterHeadView.ts");
  const barSrc = read("assets/ui/components/hud/MonsterHpBar.ts");
  const view = code(viewSrc);
  const bar = code(barSrc);
  const generator = read("tools/gen-monster-head-prefab.cjs");
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = require("./lib/prefab-content.cjs");
  const { flattenText } = require("./lib/prefab-text-assert.cjs");
  const { scriptType } = require("./lib/prefab-builder.cjs");
  const prefabRel = "assets/ui/prefabs/hud/MonsterHead.prefab";
  const prefabFile = path.join(ROOT, prefabRel);
  const objs = JSON.parse(fs.readFileSync(prefabFile, "utf8"));
  const flat = flattenText(objs);
  const textView = (name) => {
    const id = flat.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
    const label = flat.find((o) => o && o.__type__ === "cc.Label" && o.node?.__id__ === id);
    return id >= 0 ? label : null;
  };

  // 1. 运行时拼装已清掉
  check(!/createMonsterHead|createMonsterName/.test(parts), "monster-parts 已删头顶两个拼装函数");
  check(!/createHpBar|createFlexCol\("monster_head"/.test(parts), "monster-parts 不再引用 createHpBar / 头顶 flexCol");
  check(!/GameUiHelper\.createMonsterHead|GameUiHelper\.createMonsterName/.test(manager), "MonsterManager 不再调旧拼装函数");
  check(!/children\[0\]|children\[1\]|getChildByName\("monster_head"\)/.test(manager), "updateHead / 死亡隐藏不再按 children 下标取件");
  check(/instantiate\(this\.monsterHeadPrefab\)/.test(manager) && /view\.apply\(/.test(manager), "spawn 走 instantiate + View.apply");
  check(/setMonsterHeadPrefab\(this\.monsterHeadPrefab\)/.test(game), "Game.start 注入头顶 prefab");
  check(/@property\(\{ type: Prefab \}\)\s*monsterHeadPrefab/.test(game), "Game 声明 monsterHeadPrefab");
  const uuid = JSON.parse(fs.readFileSync(`${prefabFile}.meta`, "utf8")).uuid;
  check(scene.includes(`"__uuid__": "${uuid}"`) && /"monsterHeadPrefab"/.test(scene), "Game.scene 以 prefab uuid 静态绑定");

  // 2. 组件源码：只写动态文本 / 比例 / 数据摆位，样式读 prefab
  const forbidden = /setContentSize\(|setAnchorPoint\(|fontSize\s*=|\.color\s*=|\.lineHeight\s*=|addComponent\((UITransform|Label|Graphics|Sprite|Layout)/;
  check(!forbidden.test(view), "MonsterHeadView 不碰尺寸 / 锚点 / 字号 / 颜色 / 组件");
  check(/public apply\(hpText: string, ratio: number\)/.test(view) && /this\.hpBar\?\.setRatio\(ratio\)/.test(view), "apply 只写血量文字与比例");
  check(/@property\(\{ type: Node \}\)/.test(view) && /getComponent\(Label\)/.test(view), "@property 节点引用 + 现取 Label");
  check(/public place\(headY: number, nameY: number\)/.test(view) && /contentSize\.height \+ 14|headY/.test(manager), "头顶 = 整高 + 14 由数据摆位");
  check(/MonsterHpBar/.test(bar) && /public setRatio\(value: number\)/.test(bar) && /@property/.test(bar), "血条绘制组件只读 @property 与比例");

  // 3. prefab 结构 / 样例 / 登记
  check(danglingOf(objs).length === 0, `prefab 序列化 0 dangling（实际 ${danglingOf(objs).join(",")}）`);
  const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check(!!root && objs.some((o) => o && o.node?.__id__ === objs.indexOf(root) && o.__type__ === scriptType("ui/components/hud/MonsterHeadView.ts.meta")), "根节点挂 MonsterHeadView");
  check(/GLASS_REL = "ui\/prefabs\/lib\/GlassPanel\.prefab"/.test(generator) && /b\.instance\(head, \{\s*rel: GLASS_REL/.test(generator), "血条外槽用 GlassPanel 实例");
  check(overrideValues(objs, "_contentSize").some((v) => v?.width === 80 && v?.height === 4) && overrideValues(objs, "_lpos").some((v) => v?.y === 13), "血条 80×4 / y=+13 烘进实例 override");
  check(/b\.custom\(BAR_TYPE/.test(generator) && objs.some((o) => o && o.__type__ === scriptType("ui/components/hud/MonsterHpBar.ts.meta")), "填充组件序列化在 prefab 上");
  check(textView("monster_hp_text")?._string === "10 / 20" && textView("monster_hp_text")?._fontSize === 8, "血量文字样例 10 / 20（8 号）烘死");
  check(textView("monster_name_aggressive")?._color?.r === 255 && textView("monster_name_aggressive")?._color?.g === 0, "主动攻击名字红色烘死");
  check(textView("monster_name_passive")?._color?.r === 255 && textView("monster_name_passive")?._color?.b === 0, "被动名字黄色烘死");
  const spec = content.STATIC_SAMPLES.find((s) => s.prefab === "hud/MonsterHead.prefab");
  check(!!spec && content.staticSampleErrors(objs, spec).length === 0, "prefab-content 静态样例登记齐全且文案在位");
  check(/MonsterHead: "hud"/.test(catalog) && /"hud\/MonsterHead\.prefab": 0/.test(baseline), "catalog / composition-baseline 登记");
  check(/b\.finish\("ui\/prefabs\/hud"\)/.test(generator), "生成器落 hud 目录");

  // 4. 生成器二次运行幂等
  const before = sha(prefabFile);
  const rerun = spawnSync(process.execPath, [path.join(ROOT, "tools/gen-monster-head-prefab.cjs")], { encoding: "utf8" });
  check(rerun.status === 0 && sha(prefabFile) === before, "生成器二次运行结果不变（幂等）");

  // 5. 真行为：驱动组件
  const [View, Bar] = compileComponents({ "MonsterHeadView.ts": viewSrc, "MonsterHpBar.ts": barSrc });
  check(typeof View === "function" && typeof Bar === "function" && !!Bar.prototype, "两个组件编译导出可构造");
  const label = (text) => ({ string: text });
  const fakeNode = (comp) => ({ active: true, getComponent: () => comp, setPosition(x, y) { this.pos = [x, y]; } });
  const headAnchor = fakeNode(null);
  const nameAnchor = fakeNode(null);
  const hpNode = fakeNode(label(""));
  const fillNode = fakeNode(null);
  const aggressiveNode = fakeNode(label(""));
  const passiveNode = fakeNode(label(""));
  const ratios = [];
  fillNode.getComponent = () => ({ setRatio: (r) => ratios.push(r) });
  const v = Object.create(View.prototype);
  v.headAnchorNode = headAnchor;
  v.nameAnchorNode = nameAnchor;
  v.hpTextNode = hpNode;
  v.hpFillNode = fillNode;
  v.aggressiveNameNode = aggressiveNode;
  v.passiveNameNode = passiveNode;
  check(v.isComplete(), "View 六件引用齐全");
  v.place(114, 57);
  check(headAnchor.pos[1] === 114 && nameAnchor.pos[1] === 57, "place 只按怪物高度摆两块锚点");
  v.setName("沃玛战士", true);
  check(aggressiveNode.active && !passiveNode.active && hpNode.getComponent().string === "", "setName 切主动红态且不碰血条文字");
  v.apply("7 / 20", 0.35);
  check(hpNode.getComponent().string === "7 / 20" && ratios[0] === 0.35, "apply 写血量文字与比例");
  v.setHeadVisible(false);
  check(!headAnchor.active && nameAnchor.active, "死亡只藏头顶条，名字保留");

  const rects = [];
  let cleared = 0;
  const graphics = { clear() { cleared += 1; }, fill() {}, roundRect(...args) { rects.push(args); }, fillColor: null };
  const barView = Object.create(Bar.prototype);
  barView.insetX = 2;
  barView.insetY = 1;
  barView.radius = 1;
  barView.ratio = 1;
  barView.graphics = graphics;
  barView.getComponent = (type) => (type && type.name === "UITransform" ? { contentSize: { width: 80, height: 4 } } : graphics);
  barView.setRatio(0.5);
  check(rects.length === 1 && rects[0][0] === -38 && rects[0][2] === 38 && rects[0][3] === 2, "50% 血条从左内缘起、宽度按内宽折算");
  barView.setRatio(0);
  check(rects.length === 1 && cleared >= 2, "0 血清空不画");

  if (failures === 0) console.log("PASS：怪物头顶 UI prefab 化守点（拼装清零 / 注入 / 样例 / 幂等 / 组件行为）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.stack || error.message}`);
  process.exitCode = 1;
}
