#!/usr/bin/env node
/**
 * 世界地图弹窗 prefab 化单测（#1572）
 *
 * A. prefab 结构：根节点排第一 / data 与 PrefabInfo.root 指向真实根 / PrefabInfo·CompPrefabInfo 接线唯一 /
 *    `editor_preview` 是根的**第一个**子节点（#1494 编辑器改名坑 + #1517 预览块盖住真内容坑）/
 *    契约节点齐全（worldMap.ts 的 worldMapDialogPrefab.nodes 为单一真相）/ 两张卡模板 inactive /
 *    WorldMapBody 的 @property 引用全部绑上
 * B. 接线：Game @property + start 注入；场景 uuid == prefab meta；弹窗走 prefab、缺件退回旧路径；
 *    填卡片只写文案（不重建静态件）；预览块运行时隐藏
 * C. 反证：节点名 / uuid 写错必须拿不到东西（空结果一律判失败）
 *
 * 说明：**不锁**颜色 / 字号 / 位置精确值 —— 外观归 prefab，编辑器里随便改（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-world-map-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { isTextNode } = require("./lib/prefab-text-assert.cjs");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { isInstanceOf, geometry } = require("./lib/prefab-instance-assert.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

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

/** 取源码里一个方法体（按大括号配对；签名里的对象字面量不会截断 —— #1517 踩过 slice 截断的坑） */
const methodBody = (src, signature) => {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  let i = src.indexOf("{", start + signature.length);
  if (i < 0) return "";
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    if (src[j] === "{") depth += 1;
    else if (src[j] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(i + 1, j);
    }
  }
  return "";
};

try {
  const worldMapConfig = read("assets/configs/layout/worldMap.ts");
  const sceneText = read("assets/scenes/Game.scene");
  const game = read("assets/ui/Game.ts");
  const dialog = read("assets/ui/components/dialogs/WorldMapDialog.ts");
  const body = read("assets/ui/components/dialogs/WorldMapBody.ts");
  const roundRect = read("assets/ui/components/common/RoundRect.ts");

  // 契约节点名从 worldMap.ts 解析（单一真相，测试不手抄节点名）
  const contractMatch = /export const worldMapDialogPrefab = \{[\s\S]*?nodes: \{([\s\S]*?)\n  \},\n\};/.exec(worldMapConfig);
  if (!contractMatch) throw new Error("worldMap.ts 缺 worldMapDialogPrefab 契约");
  const contract = Object.fromEntries([...contractMatch[1].matchAll(/(\w+): ("[^"]+")/g)].map(([_, k, v]) => [k, JSON.parse(v)]));
  check(
    "契约清单齐全",
    ["mapArea", "side", "hereBar", "hereLabel", "hereGo", "cityCard", "fieldCard", "cardTitle", "cardDesc", "cardCount"].every((k) => k in contract),
  );

  const TYPES = {
    body: compressUuid(JSON.parse(read("assets/ui/components/dialogs/WorldMapBody.ts.meta")).uuid),
    roundRect: compressUuid(JSON.parse(read("assets/ui/components/common/RoundRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    fillCircle: compressUuid(JSON.parse(read("assets/ui/components/common/FillCircle.ts.meta")).uuid),
  };

  const objs = JSON.parse(read("assets/ui/prefabs/dialogs/WorldMapDialog.prefab"));
  const meta = JSON.parse(read("assets/ui/prefabs/dialogs/WorldMapDialog.prefab.meta"));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);

  //#region A. prefab 结构

  console.log("\n— A. prefab 结构 —");

  const root = byName("WorldMapDialog");
  check("根节点 WorldMapDialog 存在且无父", !!root && !root._parent);
  check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
  check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));
  // 嵌套实例的 PrefabInfo.root 指向**占位节点**（不是本 prefab 的根），要排除（#1662）
  const ownInfos = objs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance);
  check("全部 PrefabInfo.root 指向根节点", ownInfos.every((o) => o.root.__id__ === objs.indexOf(root)), `${ownInfos.length} 条`);

  let dangling = 0;
  for (const o of objs) {
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
      Object.keys(v).forEach((k) => walk(v[k]));
    };
    walk(o);
  }
  check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

  // #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好一个宿主
  const indegree = {};
  for (const [idx, o] of objs.entries()) {
    if (o.__type__ === "cc.Node") {
      check(`节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o));
      const info = o._prefab && objs[o._prefab.__id__];
      check(`节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId && !!info.root && !!info.asset);
      if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
    } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o) {
      check(`组件 ${o.__type__} 无 _prefab`, !("_prefab" in o));
      const host = o.node && objs[o.node.__id__];
      check(`组件 ${o.__type__} node 指向节点`, !!host && host.__type__ === "cc.Node");
      const info = o.__prefab && objs[o.__prefab.__id__];
      check(`组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
      if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
    }
  }
  for (const [idx, o] of objs.entries()) {
    if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
      check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
    }
  }

  // 形态（#1689）：prefab 只留真实静态件 —— 没有 editor_preview、没有外壳实例、没有页脚
  const rootChildren = childrenOf(root);
  check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
  check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
  const remnantErrs = previewRemnantErrors(objs, { label: "WorldMapDialog", allowShell: NESTED_SHELL_PREFABS.includes("WorldMapDialog") });
  check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
  // 地图上的连线 / 图节点 / 选中圈都是运行时画的（数据来自服务端快照）：prefab 里不许有示意
  check("prefab 里没有示意地图圆点（FillCircle）", !objs.some((o) => o.__type__ === TYPES.fillCircle));

  // 契约节点
  for (const key of ["mapArea", "side", "hereBar", "hereLabel", "hereGo", "cityCard", "fieldCard"]) {
    check(`契约节点 ${contract[key]} 在位`, !!byName(contract[key]), "prefab 改层级 / 改名要同步 worldMap.ts");
  }
  const areaNode = byName(contract.mapArea);
  check("地图区是根的直属子节点", areaNode?._parent?.__id__ === objs.indexOf(root));
  const sideNode = byName(contract.side);
  check("右栏是根的直属子节点", sideNode?._parent?.__id__ === objs.indexOf(root));
  const here = byName(contract.hereBar);
  check("「你在」条挂在右栏下", here?._parent?.__id__ === objs.indexOf(sideNode));
  const hereChildren = childrenOf(here).map((n) => n._name);
  check("「你在」条含 here_label / here_go", hereChildren.includes(contract.hereLabel) && hereChildren.includes(contract.hereGo));
  // 「你在」条由 WorldMapBody.onLoad 按快照内容显形：prefab 里先收起来（无快照时不显示空条）
  check("「你在」条 prefab 里 inactive（onLoad 显形）", here?._active === false);

  // 卡片模板：inactive、挂在右栏、名字对、三段文案子节点齐全
  for (const key of ["cityCard", "fieldCard"]) {
    const tpl = byName(contract[key]);
    check(`${contract[key]} 是 inactive 模板`, !!tpl && tpl._active === false);
    check(`${contract[key]} 挂在右栏下`, tpl?._parent?.__id__ === objs.indexOf(sideNode));
    const names = childrenOf(tpl).map((n) => n._name);
    check(`${contract[key]} 三段文案齐全`, [contract.cardTitle, contract.cardDesc, contract.cardCount].every((n) => names.includes(n)));
    const plate = childrenOf(tpl).find((n) => n._name === `${contract[key]}_plate`);
    check(`${contract[key]} 底板 = lib/RoundPlate.prefab 实例`, isInstanceOf(objs, plate, "RoundPlate"));
    const plateGeo = geometry(objs, plate);
    check(`${contract[key]} 底板尺寸 = 卡片尺寸`, plateGeo.width === 192 && plateGeo.height === 66, `${plateGeo.width}×${plateGeo.height}`);
    // #1676：三段文案都是 TextLabel 实例（Label 在目标 prefab 里，宿主只有占位节点）
    check(`${contract[key]} 三段文案都是 TextLabel 实例`, childrenOf(tpl).filter((n) => [contract.cardTitle, contract.cardDesc, contract.cardCount].includes(n._name)).every((n) => isTextNode(objs, n)));
  }

  // WorldMapBody 引用
  const bodyComp = objs.find((o) => o.__type__ === TYPES.body);
  check("WorldMapBody 组件在位", !!bodyComp);
  // #1676：文字 @property 改成 `<name>Node`（Label 在 TextLabel.prefab 里现取）
  const refs = ["mapArea", "side", "hereBar", "hereLabelNode", "hereGoNode", "cityCardTemplate", "fieldCardTemplate"];
  check("WorldMapBody 七件引用已绑定", !!bodyComp && refs.every((k) => bodyComp[k] && typeof bodyComp[k].__id__ === "number"), "组件引用字段缺失（prefab 里没绑上）");
  if (bodyComp) {
    check("WorldMapBody.hereLabelNode 指向文字实例", isTextNode(objs, objs[bodyComp.hereLabelNode.__id__]));
    check("WorldMapBody.hereGoNode 指向文字实例", isTextNode(objs, objs[bodyComp.hereGoNode.__id__]));
    check("WorldMapBody.mapArea 指向 mapArea 节点", objs[bodyComp.mapArea.__id__] === areaNode);
    check("WorldMapBody.cityCardTemplate 指向城卡模板", objs[bodyComp.cityCardTemplate.__id__] === byName(contract.cityCard));
  }

  //#endregion

  //#region B. 接线（Game 注入 + 弹窗走 prefab + 降级）

  console.log("\n— B. 接线 —");

  check("Game 有 worldMapDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*worldMapDialogPrefab/.test(game));
  check("Game start 注入 WorldMapBody.setPrefab", /WorldMapBody\.setPrefab\(this\.worldMapDialogPrefab\)/.test(game));
  check("Game 导入 WorldMapBody", /import WorldMapBody from "\.\/components\/dialogs\/WorldMapBody"/.test(game));

  const sceneMatch = /"worldMapDialogPrefab": \{\s*\n\s*"__uuid__": "([0-9a-f-]+)"/.exec(sceneText);
  check("Game.scene 绑定 worldMapDialogPrefab", !!sceneMatch, "场景里没绑 prefab 引用");
  if (sceneMatch) check("场景 uuid == prefab meta", sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);

  check("弹窗实例化 prefab（不是手拼）", /instantiate\(prefab\)/.test(dialog));
  check("弹窗缺 prefab 时 console.warn + 降级", /WorldMapBody\.getPrefab\(\)/.test(dialog) && /console\.warn\("\[world-map\]/.test(dialog) && /this\.buildLegacy\(dialog\)/.test(dialog));
  check("弹窗保留旧路径 buildLegacy", /private buildLegacy\(dialog: Node\)/.test(dialog));
  check("prefab 路径往地图区绘制", /this\.paintRoute\(mapArea\)/.test(dialog) && /this\.paintNodes\(mapArea\)/.test(dialog));
  check("卡片由 WorldMapBody 建（不重建静态件）", /view\.buildCards\(this\.deriveCards\(\)\)/.test(dialog));
  check("「你在」条走 bodyView.setHere", /this\.bodyView\.setHere\(text, color, goText\)/.test(dialog));

  check("WorldMapBody 里不再有预览块引用（#1689）", !/editorPreview/.test(body));
  check("WorldMapBody 运行时显形「你在」条", /onLoad\(\)[\s\S]*?hereBar\.active = true/.test(body));
  check("WorldMapBody 克隆卡片模板", /instantiate\(template\)/.test(body));
  check("WorldMapBody 克隆后置 active", /card\.active = true/.test(body));
  check("WorldMapBody 卡片高度取 prefab 节点", /getComponent\(UITransform\)\?\.contentSize\.height/.test(body));
  check("WorldMapBody 间距取配置（唯一来源）", /worldMapLayout\.sideCard\.gap/.test(body));
  check("WorldMapBody 卡片文案按契约名字找", /nodes\.cardTitle/.test(body) && /nodes\.cardDesc/.test(body) && /nodes\.cardCount/.test(body));

  // 组件实现守点（RoundRect 是「Graphics 不进 prefab」的载体）
  check("RoundRect 有 executeInEditMode", /@executeInEditMode/.test(roundRect));
  check("RoundRect 用 roundRect 绘制", /g\.roundRect\(/.test(roundRect));
  check("RoundRect 先填后描边（与旧工厂同序）", roundRect.indexOf("g.fill()") < roundRect.indexOf("g.stroke()"));

  // 反证：切方法体写错必须拿空串（空串一律判失败）
  const mountBody = methodBody(dialog, "private mount(dialog: Node)");
  check("反证：mount 方法体切分可信", mountBody.includes("instantiate(prefab)") && !mountBody.includes("private buildLegacy"));

  //#endregion

  //#region C. 反证（断言写错必须红）

  console.log("\n— C. 反证 —");

  check("反证：不存在的节点名拿不到", !byName("不存在的节点名"));
  check("反证：不存在的组件 uuid 判不出", !objs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  const badContract = /export const worldMapDialogPrefabNonexistent = \{/.exec(worldMapConfig);
  check("反证：契约名写错拿不到", !badContract);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：世界地图弹窗 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
