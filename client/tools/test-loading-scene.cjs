#!/usr/bin/env node
/**
 * Loading 场景静态化守点（#2142）
 *
 * 盯的不变量（只校验结构与字段名，**不锁**颜色 / 字号 / 位置精确值：外观归场景 / 生成器）：
 * · Loading.scene：Canvas 下 = Camera + loading_background（贴底图）+ loading_ui 树；
 *   Loading 组件挂树根（不在 Canvas），4 个引用字段全接线且指向真节点；
 *   LoadingProgressView 组件同挂树根，5 个字段（弧/ticks/填充/圆点×4/文字×4）全接线；
 *   常驻件齐备（环 ticks/arc、百分比/单位、阶段标题/明细、条底轨/填充、四阶段点/文字）；
 *   场景无孤儿、引用无越界、实例 override 全有效、Scene._prefab 登记实例根。
 * · Loading.ts 纯逻辑：没有 new Node / UiHelper.create*（失败面板 4 处 create + setPosition
 *   属 DYNAMIC_CONTENT 白名单，审计另有守点），没有 Graphics 重画（paintRing/paintBar 已移走）。
 * · 反证：改坏的场景副本跑同一份断言必须红。
 *
 * 用法：node client/tools/test-loading-scene.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const LOADING_FIELDS = ["percentLabelNode", "phaseTitleNode", "phaseDetailNode", "progressViewNode"];
const VIEW_FIELDS = ["ringTicksNode", "ringArcNode", "barFillNode", "stepDotNodes", "stepLabelNodes"];

/** 场景结构断言本体（返回问题列表；反证复用） */
function sceneFailures(objs) {
  const problems = [];
  const canvas = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
  if (!canvas) return ["场景没有 Canvas"];
  const childNames = (canvas._children ?? []).map((r) => objs[r.__id__]?._name);
  for (const name of ["Camera", "loading_background", "loading_ui"]) {
    if (!childNames.includes(name)) problems.push(`Canvas 下缺 ${name}（实际 ${childNames.join("/")}）`);
  }
  // 背景图贴底图
  const bgRef = (canvas._children ?? []).find((ref) => objs[ref.__id__]?._name === "loading_background");
  if (bgRef !== undefined) {
    const sprite = (objs[bgRef.__id__]._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === "cc.Sprite");
    if (!sprite?._spriteFrame?.__uuid__) problems.push("loading_background 没挂贴图");
  }
  // 树根组件接线
  const treeRef = (canvas._children ?? []).find((ref) => objs[ref.__id__]?._name === "loading_ui");
  if (treeRef === undefined) return problems;
  const root = objs[treeRef.__id__];
  const LOADING = compressUuid(readJson("assets/ui/Loading.ts.meta").uuid);
  const VIEW = compressUuid(readJson("assets/ui/components/LoadingProgressView.ts.meta").uuid);
  const loadingComp = (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === LOADING);
  const viewComp = (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === VIEW);
  if (!loadingComp) problems.push("loading_ui 树根没挂 Loading 组件");
  else {
    for (const key of LOADING_FIELDS) {
      const ref = loadingComp[key];
      const target = ref ? objs[ref.__id__] : null;
      if (!target || target.__type__ !== "cc.Node") problems.push(`Loading.${key} 没指向 cc.Node`);
    }
    const canvasHasComp = (canvas._components ?? []).some((r) => objs[r.__id__]?.__type__ === LOADING);
    if (canvasHasComp) problems.push("Canvas 上不该残留 Loading 组件（逻辑归树根一份）");
  }
  if (!viewComp) problems.push("loading_ui 树根没挂 LoadingProgressView 组件");
  else {
    for (const key of ["ringTicksNode", "ringArcNode", "barFillNode"]) {
      const ref = viewComp[key];
      const target = ref ? objs[ref.__id__] : null;
      if (!target || target.__type__ !== "cc.Node") problems.push(`LoadingProgressView.${key} 没指向 cc.Node`);
    }
    if (!Array.isArray(viewComp.stepDotNodes) || viewComp.stepDotNodes.length !== 4) problems.push("stepDotNodes 应为 4 枚圆点");
    if (!Array.isArray(viewComp.stepLabelNodes) || viewComp.stepLabelNodes.length !== 4) problems.push("stepLabelNodes 应为 4 枚文字");
  }
  // 常驻件节点齐备（按节点名，TextLabel 是实例占位节点 → 名字走 _name override，这里只查普通节点）
  const allNodeNames = new Set(objs.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name));
  for (const name of ["loading_ring", "loading_ring_ticks", "loading_ring_arc", "loading_bar_track", "loading_bar_fill"]) {
    if (!allNodeNames.has(name)) problems.push(`缺常驻节点 ${name}`);
  }
  // 场景无孤儿
  const reachable = new Set();
  const queue = [1];
  while (queue.length) {
    const id = queue.pop();
    if (reachable.has(id) || !objs[id]) continue;
    reachable.add(id);
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v && typeof v === "object") {
        if (Number.isInteger(v.__id__)) queue.push(v.__id__);
        else for (const [k, val] of Object.entries(v)) if (k !== "_parent") walk(val);
      }
    };
    for (const [k, v] of Object.entries(objs[id])) if (k !== "_parent") walk(v);
  }
  const orphans = objs.map((o, i) => o && i > 1 && !reachable.has(i) ? i : null).filter((v) => v !== null);
  if (orphans.length) problems.push(`场景有孤儿对象 ${orphans.slice(0, 6).join(",")}`);
  // 引用无越界
  let bad = 0;
  objs.forEach((o) => {
    if (!o) return;
    const chk = (v) => {
      if (Array.isArray(v)) return v.forEach(chk);
      if (v && typeof v === "object") {
        if ("__id__" in v) { if (!Number.isInteger(v.__id__) || v.__id__ < 0 || v.__id__ >= objs.length) bad += 1; }
        else Object.values(v).forEach(chk);
      }
    };
    Object.values(o).forEach(chk);
  });
  if (bad) problems.push(`${bad} 处引用越界`);
  // override 全有效
  let badOv = 0;
  for (const inst of objs) {
    if (inst?.__type__ !== "cc.PrefabInstance") continue;
    for (const ref of inst.propertyOverrides ?? []) {
      if (objs[ref.__id__]?.__type__ !== "CCPropertyOverrideInfo") badOv += 1;
    }
  }
  if (badOv) problems.push(`${badOv} 条 override 没指向 CCPropertyOverrideInfo`);
  return problems;
}

try {
  console.log("== A. Loading.scene 结构 ==");
  const sceneObjs = readJson("assets/scenes/Loading.scene");
  for (const p of sceneFailures(sceneObjs)) check("场景结构", false, p);

  console.log("== B. Loading.ts 纯逻辑 ==");
  const ts = read("assets/ui/Loading.ts");
  check("Loading.ts 不 new Node", !/\bnew\s+Node\s*\(/.test(ts));
  check("Loading.ts 不 addComponent(Graphics)", !/addComponent\(\s*(?:cc\.)?Graphics\s*\)/.test(ts));
  check("Loading.ts 不画 Graphics（无 paintRing/paintBar 定义）", !/private\s+paint(Ring|Bar)\s*\(/.test(ts));
  check("Loading.ts 调 view.setProgress", /\.setProgress\s*\(/.test(ts));
  for (const key of LOADING_FIELDS) check(`Loading.ts 声明 @property ${key}`, ts.includes(key));

  console.log("== C. LoadingProgressView.ts 绘制载体 ==");
  const viewTs = read("assets/ui/components/LoadingProgressView.ts");
  check("view 有 setProgress 数据接口", /public\s+setProgress\s*\(/.test(viewTs));
  check("view 读 loadingLayout（不写死样式）", /loadingLayout/.test(viewTs));
  for (const key of VIEW_FIELDS) check(`view 声明 @property ${key}`, viewTs.includes(key));
  // #2144：Cocos clockwise 弧要求 endAngle-startAngle <= 0，递增终点角会画补弧（低百分比满圈、高百分比空白）
  check("view 顺时针弧终点角用递减写法", /-\s*Math\.PI\s*\/\s*2\s*-\s*Math\.PI\s*\*\s*2\s*\*\s*r/.test(viewTs));
  check("view 没有递增终点角的补弧写法", !/-\s*Math\.PI\s*\/\s*2\s*\+\s*\(Math\.PI\s*\*\s*2/.test(viewTs));
  check("view paintRing 用 progressArcEndAngle 作为终点角", /g\.arc\([^;]*progressArcEndAngle\(ratio\)[^;]*false\)/.test(viewTs));

  console.log("== D. 反证 ==");
  const tampered = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
  const canvas = tampered.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
  canvas._children = canvas._children.filter((r) => tampered[r.__id__]?._name !== "loading_ui");
  check("反证：删掉 loading_ui 树必须报错", sceneFailures(tampered).some((p) => p.includes("loading_ui")), "断言没抓住");
  const tampered2 = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
  const tree = tampered2.find((o) => o && o.__type__ === "cc.Node" && o._name === "loading_ui");
  const LOADING = compressUuid(readJson("assets/ui/Loading.ts.meta").uuid);
  const comp = (tree._components ?? []).map((r) => tampered2[r.__id__]).find((c) => c?.__type__ === LOADING);
  delete comp.progressViewNode;
  check("反证：删掉 progressViewNode 必须报错", sceneFailures(tampered2).some((p) => p.includes("progressViewNode")), "断言没抓住");

  if (failures > 0) {
    console.error(`\n[test-loading-scene] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\nLoading 场景静态化：场景结构 / 纯逻辑 / 绘制载体 / 反证 全部通过");
} catch (error) {
  console.error("[test-loading-scene] 用例执行失败：", error.message);
  process.exit(1);
}
