#!/usr/bin/env node
/**
 * 任务追踪栏 prefab 化单测（#1632 批 4）
 *
 * A. prefab 结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 口径：根锚点上对齐且高 = 标题行 + 最多行数（命中区）、细线槽只有 UITransform（Graphics 现画）、
 *    「详」按钮是 ToneButton 载体且 tone = gold
 * C. 接线：Game 一个 @property + start 注入 + import；Game.scene uuid == prefab meta
 * D. 门面：prefab 优先、缺件 console.warn 后退回旧工厂；重画只清运行时生成的行（标题行常驻）；
 *    计数走视图组件、「详」点击只注册一次
 *
 * 用法：node client/tools/test-hud-quest-tracker-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");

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
const metaUuid = (rel) => JSON.parse(read(rel)).uuid;

try {
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const trackerSource = read("assets/ui/components/hud/QuestTracker.ts");
  const viewSource = read("assets/ui/components/hud/QuestTrackerView.ts");

  // #1676：文字是 `TextLabel.prefab` 的嵌套实例，展开成实体节点 + Label 后再断言（读的就是盘上 override）
  const objs = flattenText(read("assets/ui/prefabs/hud/QuestTracker.prefab"));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const root = nodes[0];
  const rootIdx = objs.indexOf(root);
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);

  //#region A. 结构七件套

  check("QuestTracker：根节点排第一个 cc.Node 且无父", Boolean(root) && root._parent === null);
  check("QuestTracker：Prefab.data 指向根", objs[0]?.data?.__id__ === rootIdx);
  const infos = objs.filter((o) => o.__type__ === "cc.PrefabInfo");
  check("QuestTracker：每条 PrefabInfo.root 都指向根", infos.filter((info) => !info.instance).every((info) => info.root.__id__ === rootIdx));
  check("QuestTracker：PrefabInfo 数 == 节点数", infos.length === nodes.length);
  // flattenText 展开出来的文字组件来自 TextLabel.prefab（CompPrefabInfo 在那边），不参与统计
  const comps = objs.filter((o) => o && !o.__textInstanceOf && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo", "cc.PrefabInstance"].includes(o.__type__) && !["cc.TargetInfo", "CCPropertyOverrideInfo"].includes(o.__type__));
  check("QuestTracker：CompPrefabInfo 数 == 组件数", objs.filter((o) => o.__type__ === "cc.CompPrefabInfo").length === comps.length);
  const indegree = new Map();
  for (const o of objs) {
    for (const key of ["_prefab", "__prefab"]) {
      const ref = o?.[key];
      if (ref && typeof ref === "object" && "__id__" in ref) indegree.set(ref.__id__, (indegree.get(ref.__id__) ?? 0) + 1);
    }
  }
  const badHosts = objs.filter((o, i) => (o?.__type__ === "cc.PrefabInfo" || o?.__type__ === "cc.CompPrefabInfo") && !(o.__type__ === "cc.PrefabInfo" && o.instance) && indegree.get(i) !== 1);
  check("QuestTracker：每条 Info 恰好一个宿主", badHosts.length === 0, `异常 ${badHosts.length} 条`);
  let dangling = 0;
  objs.forEach((o) => {
    if (!o) return;
    for (const value of Object.values(o)) {
      if (value && typeof value === "object" && "__id__" in value && !(value.__id__ >= 0 && value.__id__ < objs.length)) dangling += 1;
    }
  });
  check("QuestTracker：无 dangling 引用", dangling === 0, `${dangling} 处`);
  const unhosted = objs.filter((o, i) => o && o.__type__ !== "cc.Node" && o.node && !(objs[o.node.__id__]?._components ?? []).some((r) => r.__id__ === i));
  check("QuestTracker：每个组件都被宿主节点引用", unhosted.length === 0, `${unhosted.length} 个`);

  //#endregion

  //#region B. 契约节点与口径

  const rootUt = compOf(root, "cc.UITransform");
  check("QuestTracker：根宽 330（栏宽）", rootUt?._contentSize.width === 330);
  // 命中区口径：标题行 + 最多 4 行 × 24 = 116，锚点上对齐（行从标题行往下排）
  check("QuestTracker：根高 116 = 标题行 20 + 4×24（命中区罩住最多 4 行）", rootUt?._contentSize.height === 116);
  check("QuestTracker：根锚点上对齐（0.5, 1）", rootUt?._anchorPoint.x === 0.5 && rootUt?._anchorPoint.y === 1);

  const title = byName("QuestHeadTitle");
  const count = byName("QuestHeadCount");
  const rule = byName("QuestHeadRule");
  const detail = byName("QuestDetailButton");
  check("QuestTracker：标题 / 计数 / 细线 / 「详」四件都在", Boolean(title && count && rule && detail));
  check("QuestTracker：四个零件都是根的直系子节点", [title, count, rule, detail].every((n) => n?._parent?.__id__ === rootIdx));
  check("QuestTracker：标题左对齐且拉开字距", compOf(title, "cc.Label")?._horizontalAlign === 0 && compOf(title, "cc.Label")?._spacingX === 2);
  // 细线是逐条 alpha 递减的矢量几何 → 槽位只留 UITransform
  check("QuestTracker：细线槽只有 UITransform（Graphics 现画）", Boolean(compOf(rule, "cc.UITransform")) && !compOf(rule, "cc.Graphics"));
  check("QuestTracker：细线槽宽 224（右缘给「详」按钮留 34）", compOf(rule, "cc.UITransform")?._contentSize.width === 224);
  // #1689：按钮收口成 `lib/ToneButton.prefab` 实例，有效值读 override（组件不在宿主 prefab 里）
  const detailBtn = buttonPropsOf(objs, detail);
  check("QuestTracker：「详」按钮是 lib/PrimaryButton.prefab 实例（外观统一 primary）", detailBtn.isInstance && detailBtn.tone === "primary", `${detailBtn.tone}`);

  const view = compOf(root, compressUuid(metaUuid("assets/ui/components/hud/QuestTrackerView.ts.meta")));
  check("QuestTracker：视图组件在根上", Boolean(view));
  // #1676：文字 @property 改成 `xxxNode: Node`（Label 在 TextLabel.prefab 里）
  for (const [key, type, nodeName] of [["titleLabelNode", "cc.Node", title], ["countLabelNode", "cc.Node", count], ["rule", "cc.Node", rule], ["detail", "cc.Node", detail]]) {
    const target = objs[view?.[key]?.__id__];
    check(`QuestTracker：@property ${key} 已绑且指向 ${nodeName?._name}`, Boolean(target) && target.__type__ === type && (type !== "cc.Node" || target._name === nodeName._name), key);
  }

  //#endregion

  //#region C. 接线

  // #1829 起实例直接住 Game.scene：Game 收 @property(Node)，构造时把场景节点交给门面
  check("Game：声明 @property questTrackerNode", /@property\(\{ type: Node \}\)\s*\n\s*questTrackerNode: Node \| null/.test(game));
  check("Game：构造 QuestTracker 传场景节点", /new QuestTracker\(/.test(game) && /this\.questTrackerNode!/.test(game));
  check("Game：import QuestTracker", /import QuestTracker from "\.\/components\/hud\/QuestTracker"/.test(game));
  const metaId = metaUuid("assets/ui/prefabs/hud/QuestTracker.prefab.meta");
  const sceneObjs = JSON.parse(gameScene);
  const gameComp = sceneObjs.find((o) => o && typeof o.questTrackerNode?.__id__ === "number");
  check("Game.scene：questTrackerNode 指到实例根", !!gameComp);
  const stub = gameComp && sceneObjs[gameComp.questTrackerNode.__id__];
  const info = stub && stub._prefab ? sceneObjs[stub._prefab.__id__] : null;
  check("Game.scene：questTrackerNode 绑定的是 QuestTracker.prefab", !!info && info.asset?.__uuid__ === metaId,
    info && `asset=${info.asset?.__uuid__} meta=${metaId}`);

  //#endregion

  //#region D. 门面 / 视图

  check("QuestTracker：prefab 优先（场景实例传入）", /this\.view = QuestTracker\.mount\(this, this\.onOpenDetail, trackerNode\)/.test(trackerSource));
  check("QuestTracker：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[quest-tracker\] 场景节点未注入[\s\S]{0,400}console\.warn\("\[quest-tracker\] prefab 缺[\s\S]{0,120}return null;/.test(trackerSource));
  // 换任务不能把 prefab 里的标题行一起清掉
  check("QuestTracker：清行时跳过 prefab 实例节点", /const keep = this\.view\?\.node;/.test(trackerSource) && /if \(child === keep\) return;/.test(trackerSource));
  // 只看「有没有真的调用」（注释里提到旧实现不算）——标题行常驻，重画只清运行时生成的行
  check("QuestTracker：重画不再整块 clearChildren（标题行常驻）", !/^\s*clearChildren\(this\);/m.test(trackerSource) && /this\.clearRows\(\);/.test(trackerSource));
  check("QuestTracker：prefab 路径标题行只填计数", /this\.view\.setCount\(`\$\{total\} \/ \$\{count\}`\)/.test(trackerSource));
  check("QuestTracker：「详」点击在挂载时接一次（不随重画重复注册）", /view\.detail!\.on\(Node\.EventType\.TOUCH_END/.test(trackerSource) && trackerSource.indexOf("view.detail!.on(") < trackerSource.indexOf("private clearRows()"));
  check("QuestTrackerView：细线按槽位宽度现画（12 条 alpha 递减）", /RULE_STEPS = 12/.test(viewSource) && /graphics\.rect\(-width \/ 2 \+ i \* stepWidth/.test(viewSource));

  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 单测自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ 任务追踪栏 prefab：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ 任务追踪栏 prefab：全部通过");
}
