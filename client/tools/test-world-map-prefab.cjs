#!/usr/bin/env node
/**
 * 世界地图弹窗 prefab 化单测（稿 27 新版：删右侧列表，地图铺满 + 标题 / 图例 / 底部详情横条）
 *
 * A. prefab 结构：根节点排第一 / data 与 PrefabInfo.root 指向真实根 / PrefabInfo·CompPrefabInfo 接线唯一 /
 *    契约节点齐全（worldMap.ts 的 worldMapDialogPrefab.nodes 为单一真相）/ 标题与图例文字是 TextLabel 实例 /
 *    图例色点是 Circle / RoundPlate 实例 / WorldMapBody 的四件 @property 引用全绑上 / 右栏与卡片模板**不存在**。
 * B. 接线：Game @property + start 注入；场景 uuid == prefab meta；弹窗走 prefab、fail fast；
 *    地图区绘制走 paintRoute / paintNodes；详情横条走 bodyView.setHere；卡片构建代码已整体退役。
 * C. 反证：节点名 / uuid 写错必须拿不到东西（空结果一律判失败）。
 *
 * 说明：**不锁**颜色 / 字号 / 位置精确值 —— 外观归 prefab，编辑器里随便改（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-world-map-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { isTextNode, flattenText } = require("./lib/prefab-text-assert.cjs");
const { previewRemnantErrors, NESTED_SHELL_PREFABS } = require("./lib/prefab-shell-assert.cjs");
const { isInstanceOf, expandInstances } = require("./lib/prefab-instance-assert.cjs");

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

/** 取源码里一个方法体（按大括号配对） */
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
  const worldMapConfig = read("assets/configs/worldMap.ts");
  const sceneText = read("assets/scenes/Game.scene");
  const game = read("assets/ui/Game.ts");
  const dialog = read("assets/ui/components/dialogs/WorldMapDialog.ts");
  const body = read("assets/ui/components/dialogs/WorldMapBody.ts");

  // 契约节点名从 worldMap.ts 解析（单一真相）
  const contractMatch = /export const worldMapDialogPrefab = \{[\s\S]*?nodes: \{([\s\S]*?)\n  \},\n\};/.exec(worldMapConfig);
  if (!contractMatch) throw new Error("worldMap.ts 缺 worldMapDialogPrefab 契约");
  const contract = Object.fromEntries([...contractMatch[1].matchAll(/(\w+): ("[^"]+")/g)].map(([_, k, v]) => [k, JSON.parse(v)]));
  check(
    "契约清单齐全",
    ["mapArea", "hereBar", "hereLabel", "hereGo", "titleMain", "titleSub", "legend", "legendCity", "legendField", "legendHigh", "legendRoute"].every((k) => k in contract),
  );

  const TYPES = {
    body: compressUuid(JSON.parse(read("assets/ui/components/dialogs/WorldMapBody.ts.meta")).uuid),
    roundRect: compressUuid(JSON.parse(read("assets/ui/components/common/RoundRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    fillCircle: compressUuid(JSON.parse(read("assets/ui/components/common/FillCircle.ts.meta")).uuid),
  };

  // 编辑器回写会清掉实例 stub 的 `_name`，真名只活在 propertyOverrides 里（#1927）。
  // 结构类断言看盘上原数组；按名找节点 / 走子树看展开视图（与运行时一致）。
  const rawObjs = JSON.parse(read("assets/ui/prefabs/dialogs/WorldMapDialog.prefab"));
  const objs = expandInstances(flattenText(rawObjs));
  const rawOf = (node) => (node ? rawObjs[objs.indexOf(node)] ?? null : null);
  const meta = JSON.parse(read("assets/ui/prefabs/dialogs/WorldMapDialog.prefab.meta"));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);

  //#region A. prefab 结构

  console.log("\n— A. prefab 结构 —");

  const root = byName("WorldMapDialog");
  check("根节点 WorldMapDialog 存在且无父", !!root && !root._parent);
  check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
  check("cc.Prefab.data 指向根节点", rawObjs[0].__type__ === "cc.Prefab" && rawObjs[0].data.__id__ === objs.indexOf(root));
  const ownInfos = rawObjs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance);
  check("全部 PrefabInfo.root 指向根节点", ownInfos.every((o) => o.root.__id__ === objs.indexOf(root)), `${ownInfos.length} 条`);

  let dangling = 0;
  for (const o of rawObjs) {
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= rawObjs.length)) dangling += 1;
      Object.keys(v).forEach((k) => walk(v[k]));
    };
    walk(o);
  }
  check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

  const indegree = {};
  for (const [idx, o] of rawObjs.entries()) {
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
  for (const [idx, o] of rawObjs.entries()) {
    if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
      check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
    }
  }

  // 形态（#1689）：真壳实例首位、无预览块、无页脚
  const rootChildren = childrenOf(root);
  check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
  check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
  const remnantErrs = previewRemnantErrors(rawObjs, { label: "WorldMapDialog", allowShell: NESTED_SHELL_PREFABS.includes("WorldMapDialog") });
  check("无预览块 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
  // 地图上的连线 / 图节点 / 选中圈都是运行时画的（数据来自服务端快照）
  check("prefab 里没有示意地图圆点（FillCircle）", !rawObjs.some((o) => o.__type__ === TYPES.fillCircle));

  // 契约节点
  const CONTRACT_KEYS = ["mapArea", "hereBar", "hereLabel", "hereGo", "titleMain", "titleSub", "legend", "legendCity", "legendField", "legendHigh", "legendRoute"];
  for (const key of CONTRACT_KEYS) {
    check(`契约节点 ${contract[key]} 在位`, !!byName(contract[key]), "prefab 改层级 / 改名要同步 worldMap.ts");
  }
  const areaNode = byName(contract.mapArea);
  check("地图区是根的直属子节点", areaNode?._parent?.__id__ === objs.indexOf(root));
  const here = byName(contract.hereBar);
  check("详情横条是根的直属子节点", here?._parent?.__id__ === objs.indexOf(root));
  const hereChildren = childrenOf(here).map((n) => n._name);
  check("详情横条含 here_label / here_go", hereChildren.includes(contract.hereLabel) && hereChildren.includes(contract.hereGo));
  check("详情横条常驻 active（不再由 onLoad 显形）", here?._active !== false);

  // 标题 / 详情文案都是 TextLabel 实例
  for (const key of ["titleMain", "titleSub", "hereLabel", "hereGo"]) {
    check(`${contract[key]} 是 TextLabel 实例`, isTextNode(rawObjs, rawOf(byName(contract[key]))));
  }
  // 图例四项的色点：主城 / 野外 / 高段是圆点（Circle 实例），步行链路是短线（RoundPlate 实例）
  for (const [key, isCircle] of [["legendCity", true], ["legendField", true], ["legendHigh", true], ["legendRoute", false]]) {
    const group = byName(contract[key]);
    const mark = childrenOf(group).find((n) => /_dot$|_mark$/.test(n._name));
    check(`图例 ${contract[key]} 色点实例在位`, !!mark, group ? childrenOf(group).map((n) => n._name).join(",") : "组不存在");
    if (mark) {
      check(`图例 ${contract[key]} 载体是 ${isCircle ? "Circle" : "RoundPlate"}`, isInstanceOf(rawObjs, rawOf(mark), isCircle ? "Circle" : "RoundPlate"),
        `${mark._name}`);
    }
    const label = childrenOf(group).find((n) => n._name === `${contract[key]}_label`);
    check(`图例 ${contract[key]} 文案是 TextLabel 实例`, !!label && isTextNode(rawObjs, rawOf(label)));
  }

  // 右栏 / 卡片模板已整体退役（稿 27 删右侧列表）
  check("右栏容器 world_map_side 已删除", !byName("world_map_side"));
  check("城卡模板 zone_card_city 已删除", !byName("zone_card_city"));
  check("聚合卡模板 zone_card 已删除", !byName("zone_card"));

  // WorldMapBody 引用
  const bodyComp = rawObjs.find((o) => o.__type__ === TYPES.body);
  check("WorldMapBody 组件在位", !!bodyComp);
  const refs = ["mapArea", "hereBar", "hereLabelNode", "hereGoNode"];
  check("WorldMapBody 四件引用已绑定", !!bodyComp && refs.every((k) => bodyComp[k] && typeof bodyComp[k].__id__ === "number"), "组件引用字段缺失（prefab 里没绑上）");
  if (bodyComp) {
    check("WorldMapBody 不再引用 side / 卡片模板", !("side" in bodyComp) && !("cityCardTemplate" in bodyComp) && !("fieldCardTemplate" in bodyComp));
    check("WorldMapBody.hereLabelNode 指向文字实例", isTextNode(rawObjs, rawObjs[bodyComp.hereLabelNode.__id__]));
    check("WorldMapBody.hereGoNode 指向文字实例", isTextNode(rawObjs, rawObjs[bodyComp.hereGoNode.__id__]));
    check("WorldMapBody.mapArea 指向地图区节点", objs[bodyComp.mapArea.__id__] === areaNode);
    check("WorldMapBody.hereBar 指向详情横条", objs[bodyComp.hereBar.__id__] === here);
  }

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");

  check("Game 有 worldMapDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*worldMapDialogPrefab/.test(game));
  check("Game start 注入 WorldMapBody.setPrefab", /WorldMapBody\.setPrefab\(this\.worldMapDialogPrefab\)/.test(game));
  check("Game 导入 WorldMapBody", /import WorldMapBody from "\.\/components\/dialogs\/WorldMapBody"/.test(game));

  const sceneMatch = /"worldMapDialogPrefab": \{\s*\n\s*"__uuid__": "([0-9a-f-]+)"/.exec(sceneText);
  check("Game.scene 绑定 worldMapDialogPrefab", !!sceneMatch, "场景里没绑 prefab 引用");
  if (sceneMatch) check("场景 uuid == prefab meta", sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);

  check("弹窗实例化 prefab（不是手拼）", /instantiate\(prefab\)/.test(dialog));
  check("弹窗缺 prefab 时 fail fast（#1857 批 2）", /WorldMapBody\.getPrefab\(\)/.test(dialog) && /throw new Error\([\s\S]*fail fast/.test(dialog) && !/this\.buildLegacy\(/.test(dialog));
  check("弹窗不再有 buildLegacy（fail fast）", !/private buildLegacy\(/.test(dialog));
  check("prefab 路径往地图区绘制", /this\.paintRoute\(mapArea\)/.test(dialog) && /this\.paintNodes\(mapArea\)/.test(dialog));
  check("右栏卡片构建已退役（deriveCards / buildCards 不再调用）", !/deriveCards\(/.test(dialog) && !/buildCards\(/.test(dialog));
  check("详情横条走 bodyView.setHere", /this\.bodyView!?\.setHere\(text, color, goText\)/.test(dialog));
  // #2053：点节点关世界地图 → 开目标图预览（回调带 mapId；锁定节点不打开）
  check("预览回调带 mapId", /openPreview: \(\(mapId: string\) => void\) \| null/.test(dialog));
  check("未锁定节点转开目标图预览", /this\.openPreview\?\.\(mapId\)/.test(dialog));
  const selectBody = methodBody(dialog, "private selectNode(mapId: string)");
  const lockedAt = selectBody.indexOf("if (mapLevelLocked");
  const previewAt = selectBody.indexOf("this.openPreview", lockedAt + 1);
  // 锁定分支 = 从 if (mapLevelLocked 到 openPreview 调用之前：必须提前 return，且不得走到打开预览
  const lockedBranch = lockedAt < 0 ? "" : selectBody.slice(lockedAt, previewAt < 0 ? undefined : previewAt);
  check("锁定节点只提示不打开", lockedBranch.includes("return;") && !lockedBranch.includes("openPreview"), lockedBranch);

  check("WorldMapBody 无卡片构建逻辑", !/buildCards\(/.test(body) && !/clearCards\(/.test(body) && !/instantiate\(template\)/.test(body));
  check("WorldMapBody 无右栏 / 卡片 @property", !/public side\b/.test(body) && !/cityCardTemplate/.test(body) && !/fieldCardTemplate/.test(body));
  check("WorldMapBody.setHere 换文案（不重建节点）", /setHere\(/.test(body) && /this\.hereLabel\.string = text/.test(body));

  // 反证：切方法体写错必须拿空串（空串一律判失败）
  const mountBody = methodBody(dialog, "private mount(dialog: Node)");
  check("反证：mount 方法体切分可信", mountBody.includes("instantiate(prefab)") && !mountBody.includes("private buildLegacy"));

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");

  check("反证：旧右栏节点名拿不到", !byName("world_map_side"));
  check("反证：不存在的节点名拿不到", !byName("不存在的节点名"));
  check("反证：不存在的组件 uuid 判不出", !rawObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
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
