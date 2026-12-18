#!/usr/bin/env node
/**
 * 生成网络诊断文本 prefab：NetDiagnostics.prefab（#2284）
 *
 * 改前 `NetDiagnostics.mount()` 运行时 `new Node` + `addComponent(UITransform/Label)` +
 * 写死 `fontSize 18 / lineHeight 22 / color(120,200,255,230) / setPosition(-948,524)`，
 * 编辑器打开看不到诊断文本长什么样，且违反 #2213「TS 不写静态几何 / 颜色 / 字号」。
 *
 * 现在左上角坐标、字号、行高、字色与文本框全烘进这一份 prefab：root 挂
 * `NetDiagnosticsView`（持 TextLabel 实例节点），运行时只 `instantiate` + 缺件 fail-fast +
 * `setText(summary())` 写**动态**诊断字符串。
 *
 * 几何 / 字号快照 = 改造前 NetDiagnostics.ts 的 `hudPosition(designResolution)` 与 Label 字段：
 *   designResolution = 1920×1080 → x = -1920/2 + 12 = -948，y = 1080/2 - 16 = 524。
 * （.cjs 读不了 TS，改版面同步这里与 test-net-diagnostics-prefab.cjs。）
 *
 * 顺带幂等 patch `Game.scene` 的 `netDiagnosticsPrefab` 字段（Game.start 注入）。
 * 用法：node client/tools/gen-net-diagnostics-prefab.cjs（幂等，fileId 由路径派生）
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta、场景引用两处同源 */
const PREFAB_UUID = "d3f8c210-4a6b-4c8e-9f21-7b0e5a4d6c31";
const REL = "ui/prefabs/hud/NetDiagnostics.prefab";
const SCENE = "scenes/Game.scene";
const VIEW_COMP = scriptType("ui/components/hud/NetDiagnosticsView.ts.meta");

/** 版面快照（原 TS 里的静态样式值） */
const HUD = {
  name: "NetDiagnostics",
  x: -948,
  y: 524,
  w: 900,
  h: 24,
  fontSize: T.fontSize.f18,
  lineHeight: 22,
  textColor: color(120, 200, 255, 230),
  sample: "RTT — | players 帧龄 — | monsterAi 帧龄 — | 插值落后 0px",
};

function ensureMeta(rel, uuid, rootName) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({
      ver: "1.1.50", importer: "prefab", imported: true, uuid,
      files: [".json"], subMetas: {}, userData: { syncNodeName: rootName },
    }, null, 2) + "\n");
  }
}

/** 幂等写入 Game.scene 的 netDiagnosticsPrefab 字段（挂在 routeLinePrefab 之后） */
function patchScene() {
  const file = path.join(ASSETS, SCENE);
  let src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const field = `"netDiagnosticsPrefab": {\n      "__uuid__": "${PREFAB_UUID}",\n      "__expectedType__": "cc.Prefab"\n    },\n    `;
  if (src.includes('"netDiagnosticsPrefab"')) {
    if (!src.includes(PREFAB_UUID)) throw new Error("Game.scene 已有 netDiagnosticsPrefab 但 uuid 不符，人工核对");
    return;
  }
  const anchor = `"routeLinePrefab": {\n      "__uuid__": "b0b45ec1-b01d-4593-a28e-d51131c42d9d",\n      "__expectedType__": "cc.Prefab"\n    },\n    `;
  if (!src.includes(anchor)) throw new Error("Game.scene 找不到 routeLinePrefab 锚点，人工核对");
  src = src.replace(anchor, anchor + field);
  fs.writeFileSync(file, src);
}

const b = new PrefabBuilder(HUD.name);
// 左上角锚点：坐标烘死（原 hudPosition 对 designResolution 的换算结果）
const root = b.group(HUD.name, null, {
  x: HUD.x, y: HUD.y, w: HUD.w, h: HUD.h, anchor: [0, 1],
});
// 样例文案非空白（#2180）：打开 prefab 就看到诊断行；运行时由 setText 覆盖
const text = b.text("net_diagnostics_text", root, {
  x: 0, y: 0, w: HUD.w, h: HUD.h,
  fontSize: HUD.fontSize, lineHeight: HUD.lineHeight,
  color: HUD.textColor, hAlign: 0, vAlign: 0, overflow: 0,
  text: HUD.sample,
});
// 视图组件：只持有文本节点引用，setText 只写动态 string
b.custom(VIEW_COMP, root, { labelNode: { __id__: text } });

const out = b.finish("ui/prefabs/hud");
ensureMeta(`${REL}.meta`, PREFAB_UUID, HUD.name);
patchScene();
console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components} dangling=0；Game.scene 已登记 netDiagnosticsPrefab`);
