#!/usr/bin/env node
/**
 * 地图预览标记 prefab 化的逻辑守点（#2213）
 *
 * 只校验源码行为与 prefab 结构接线，不读素材 / 外观资源：
 * 三枚标记文字模板与视口 Mask 烘进 prefab，Dialog 只 instantiate + 写 string + 摆位，
 * 缺 prefab / 缺件 fail-fast，不再 addComponent(Mask/Graphics) 或旧工厂降级。
 */
const fs = require("node:fs");
const path = require("node:path");
const { scriptType } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

const LABELS = [
  { name: "MapNpcLabel", field: "npcLabelPrefab", fill: { r: 198, g: 58, b: 32, a: 255 } },
  { name: "MapTeleportLabel", field: "teleportLabelPrefab", fill: { r: 111, g: 191, b: 142, a: 255 } },
  { name: "MapSpawnAreaLabel", field: "spawnAreaLabelPrefab", fill: { r: 232, g: 200, b: 135, a: 255 } },
];

try {
  const dialog = code(read("assets/ui/components/dialogs/MapPreviewDialog.ts"));
  const body = code(read("assets/ui/components/dialogs/MapPreviewBody.ts"));
  const generator = read("tools/gen-map-marker-labels.cjs");
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");

  // 1. 运行时零拼 UI / 零补组件 / 零降级
  check(!/GameUiHelper\.createText\(/.test(dialog), "Dialog 不再 createText 现造标记文字");
  check(!/addComponent\((Mask|Graphics|UITransform|Label)/.test(dialog + body), "Dialog / Body 不 addComponent 引擎 UI 组件");
  check(!/ensureClip\s*\(/.test(dialog + body), "Body.ensureClip 已删除（Mask 烘进 prefab）");
  check(!/mountBodyFallback|按旧工厂降级|降级路径/.test(dialog + body), "旧工厂降级路径已删除");
  check(/throw new Error\("MapPreviewDialog\.prefab 未注入/.test(dialog), "prefab 未注入直接抛错");
  check(/throw new Error\(`MapPreviewDialog\.prefab 引用不全/.test(dialog), "prefab 缺件直接抛错");
  check(/!markerGraphics/.test(dialog) && /throw new Error\("\[map-preview\] small_map_markers 缺少 Graphics/.test(dialog), "标记层 Graphics 缺失直接抛错");

  // 2. 组件只 instantiate + 写 string + 摆位 / 逆缩放
  check(/private addMarkerLabel\(prefab: Prefab/.test(dialog), "Dialog 有统一的标记模板实例化出口");
  check(/label\.string = text/.test(dialog) && /node\.setPosition\(x, y, 0\)/.test(dialog) && /node\.setScale\(1 \/ zoom/.test(dialog), "addMarkerLabel 只写文本 / 摆位 / 逆缩放");
  check(!/fontSize\s*=|\.color\s*=|outlineWidth\s*=/.test((dialog.split("private addMarkerLabel")[1] ?? "").split("private buildMarkers")[0]), "addMarkerLabel 不写静态样式");

  // 3. Body 增三枚 Prefab 引用并纳入 isComplete
  for (const s of LABELS) {
    check(new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*public ${s.field}: Prefab \\| null = null`).test(body), `Body 声明 ${s.field}`);
    check(/isComplete\(\): boolean \{[\s\S]{0,420}/.test(body) && new RegExp(`this\\.${s.field}`).test(body.split("isComplete()")[1] ?? ""), `isComplete 覆盖 ${s.field}`);
    check(new RegExp(`${s.name}: "world"`).test(catalog), `prefab-catalog 登记 ${s.name}`);
    check(new RegExp(`"dialogs/${s.name}\\.prefab": 0`).test(baseline), `prefab-composition-baseline 登记 ${s.name}`);
    check(new RegExp(`${s.name}`).test(generator), `生成器登记 ${s.name}`);
  }

  // 4. prefab 结构：Mask 烘入 + 三枚模板引用接线 + 0 dangling
  const hostRel = "assets/ui/prefabs/dialogs/MapPreviewDialog.prefab";
  const host = JSON.parse(read(hostRel));
  const valid = (o) => (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < o.length;
  const hostValid = valid(host);
  let hostDangling = 0;
  host.forEach((o) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !hostValid(o[k])) hostDangling += 1;
    }
    for (const k of ["_children", "_components"]) (o[k] ?? []).forEach((r) => { if (!hostValid(r)) hostDangling += 1; });
  });
  check(hostDangling === 0, "MapPreviewDialog.prefab 0 dangling 引用");

  const viewportId = host.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "map_viewport");
  const viewportComps = (host[viewportId]?._components ?? []).map((r) => host[r.__id__]);
  check(viewportComps.some((c) => c && c.__type__ === "cc.Mask"), "map_viewport 烘入 cc.Mask");
  const markerId = host.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "small_map_markers");
  const markerComps = (host[markerId]?._components ?? []).map((r) => host[r.__id__]);
  check(markerComps.some((c) => c && c.__type__ === "cc.Graphics"), "small_map_markers 烘入 cc.Graphics");

  const bodyType = scriptType("ui/components/dialogs/MapPreviewBody.ts.meta");
  const bodyComp = host.find((o) => o && o.__type__ === bodyType);
  check(!!bodyComp, "MapPreviewDialog.prefab 挂 MapPreviewBody");

  for (const s of LABELS) {
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${s.name}.prefab.meta`));
    const ref = bodyComp && bodyComp[s.field];
    check(!!ref && ref.__uuid__ === meta.uuid && ref.__expectedType__ === "cc.Prefab", `Body.${s.field} 指向 ${s.name}.prefab`);

    const prefab = JSON.parse(read(`assets/ui/prefabs/dialogs/${s.name}.prefab`));
    const labelComp = prefab.find((o) => o && o.__type__ === "cc.Label");
    check(!!labelComp, `${s.name} 烘入 cc.Label`);
    check(labelComp && labelComp._fontSize === 12, `${s.name} 字号烘在 prefab`);
    check(labelComp && labelComp._enableOutline === true && labelComp._outlineWidth === 2, `${s.name} 描边烘在 prefab`);
    check(labelComp && labelComp._color?.r === s.fill.r && labelComp._color?.g === s.fill.g && labelComp._color?.b === s.fill.b, `${s.name} 文字配色烘在 prefab`);

    const pValid = valid(prefab);
    let dangling = 0;
    prefab.forEach((o) => {
      if (!o) return;
      for (const k of Object.keys(o)) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !pValid(o[k])) dangling += 1;
      }
      for (const k of ["_children", "_components"]) (o[k] ?? []).forEach((r) => { if (!pValid(r)) dangling += 1; });
    });
    check(dangling === 0, `${s.name}.prefab 0 dangling 引用`);
  }

  if (failures === 0) {
    console.log("PASS：地图预览标记 prefab 化逻辑守点（模板烘焙 / Mask / fail-fast / 0 dangling）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
