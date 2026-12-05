#!/usr/bin/env node
/**
 * 活动入口条守点单测（#1958）
 *
 * 现场：ActStrip（「活动」标签 + 幸运抽奖/世界首领/行会争霸三砖）原是 SmallMap.prefab 的
 * 子树。#1958 把它拆成独立 prefab + 独立 HUD 组件（ActivityStrip），在 Game.scene 单独挂载。
 *
 * 本测试锁的是**形状与接线**（文案值/配色按 #1958 现值钉死 —— 它们就是从 SmallMap.prefab
 * 逐字段镜像来的，回归任意一个都说明拆分变了视觉）：
 * 1. prefab 结构：根几何（304×30 / (788,549)）、三砖名字与摆位、lottery 金描边、Dot 挂抽奖砖
 *    且默认隐藏；叶子全是 lib 实例（TextLabel/RoundPlate/Circle），零内联手画节点；
 * 2. SmallMap.prefab 已摘除 ActStrip 子树（无回潮、无 Act 前缀残留、引用完整）；
 * 3. configs 契约：actStripPrefab 三路径 ↔ prefab 节点名；smallMapPrefab 不再持有活动条键；
 * 4. 组件接线：ActivityStrip 收养 + 三砖（第一砖开抽奖、锁定砖弹提示）+ setLotteryDot；
 *    SmallMap.ts 不再有活动条职责（createActStrip / setLotteryDot / LotteryDialog）；
 * 5. 场景与登记：Game.scene 第 7 件 HUD 实例 + Game 绑定 + gen-game-scene / catalog / 基线；
 * 6. 断言自检（反证）：对 prefab 变异（描边换暗色 / 红点点亮 / 砖序颠倒），断言必须变红 ——
 *    防止断言因字段名写错而永远绿。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let failed = 0;
function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}
function checkEqual(actual, expected, label) {
  check(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

/** lib 资产索引缓存：uuid → { nodeFile, compOwner, rootId }（fileId → 宿主 stub 用） */
const LIB_INDEX = new Map();
function libIndex(uuid) {
  if (LIB_INDEX.has(uuid)) return LIB_INDEX.get(uuid);
  const libDir = path.join(PROJECT_ROOT, "assets/ui/prefabs/lib");
  let rel = null;
  for (const meta of fs.readdirSync(libDir).filter((f) => f.endsWith(".meta"))) {
    if (JSON.parse(fs.readFileSync(path.join(libDir, meta), "utf8")).uuid === uuid) {
      rel = path.join("assets/ui/prefabs/lib", meta.replace(/\.meta$/, ""));
      break;
    }
  }
  if (!rel) throw new Error(`找不到 uuid=${uuid} 对应的 lib prefab`);
  const objs = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8"));
  const nodeFile = new Map(); // 节点 id → fileId
  const compOwner = new Map(); // 组件 fileId → 所属节点 id
  for (const [id, o] of objs.entries()) {
    if (!o) continue;
    if (o.__type__ === "cc.Node") {
      if (o._prefab) nodeFile.set(objs[o._prefab.__id__]?.fileId, id);
      for (const c of o._components ?? []) {
        const comp = objs[c.__id__];
        // lib 资产内组件的 compInfo 是 cc.CompPrefabInfo，挂在组件的 `__prefab` 字段（引擎约定）
        const compInfo = comp && (comp.__prefab ?? comp._prefab);
        if (compInfo) compOwner.set(objs[compInfo.__id__]?.fileId, id);
      }
    }
  }
  const rootId = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const index = { nodeFile, compOwner, rootId };
  LIB_INDEX.set(uuid, index);
  return index;
}

/**
 * 把嵌套实例的 override 浅展开到 stub 节点上，断言读起来与「真实展开后的节点」一致。
 *
 * override 的 localID 是 **lib prefab 内部对象**的 fileId（节点级 = PrefabInfo.fileId，
 * 组件级 = 组件 compInfo 的 fileId）—— 所以要按实例的资产 uuid 解析 lib prefab，
 * 把「根节点自身的 fileId / 挂在根上的组件 fileId」映射回宿主 stub；
 * 指向实例内部（非根）的 override 与本层无关（ActStrip 没有挂进实例内部的用法）。
 */
function expandOverrides(objs) {
  const stubs = objs.filter((o) => o && o.__type__ === "cc.Node");
  const stubOfPrefabInfo = new Map(); // PrefabInfo id → stub id
  for (const [id, o] of objs.entries()) {
    if (o && o.__type__ === "cc.PrefabInfo") stubOfPrefabInfo.set(id, o.root?.__id__);
  }
  for (const [id, o] of objs.entries()) {
    if (!o || o.__type__ !== "cc.PrefabInstance") continue;
    const info = objs[o.propertyOverrides?.[0]?.__id__];
    // PrefabInstance 对应的 stub（PrefabInfo.root 指向占位节点）
    const piId = objs.findIndex((x) => x && x.__type__ === "cc.PrefabInfo" && x.instance?.__id__ === id);
    const assetUuid = objs[piId]?.asset?.__uuid__;
    const index = libIndex(assetUuid);
    const stubId = stubOfPrefabInfo.get(piId);
    const stub = stubId !== undefined ? objs[stubId] : null;
    if (!stub) continue;
    for (const ref of o.propertyOverrides ?? []) {
      const item = objs[ref.__id__];
      const fileId = objs[item.targetInfo.__id__]?.localID?.[0];
      const nodeOwner = index.nodeFile.get(fileId);
      const compOwner = index.compOwner.get(fileId);
      const owner = nodeOwner ?? compOwner;
      if (owner !== index.rootId) continue; // 实例内部子节点：不属于本层
      const key = item.propertyPath.join(".");
      if (key === "_lpos" || key === "_active" || key === "_name") stub[key] = item.value;
      else {
        stub._ov = stub._ov ?? {};
        stub._ov[key] = item.value;
      }
    }
  }
  return stubs;
}

/** 按 #1958 拆分口径断言 ActStrip.prefab 的形状（正常跑绿，变异后必须红） */
function assertStripShape(objs, label) {
  const stubs = expandOverrides(objs);
  const of = (name) => stubs.find((n) => n._name === name);
  const ok = [];
  const root = of("ActStrip");
  const rootUi = (root?._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
  ok.push(rootUi?._contentSize?.width === 304 && rootUi?._contentSize?.height === 30, "根 304×30");
  ok.push(root?._lpos?.x === 788 && root?._lpos?.y === 549, "根位置 (788,549)");
  ok.push(of("ActLabel")?._ov?.["_string"] === "活动", "ActLabel 文字");
  ok.push(of("ActLottery")?._lpos?.x === -72 && of("ActBoss")?._lpos?.x === 20 && of("ActGuild")?._lpos?.x === 112, "三砖摆位");
  // 描边配色（act--hot 金描边 vs 锁定暗色）与红点
  ok.push(of("ActLotteryLogo")?._ov?.["strokeColor"]?.g === 162, "lottery 金描边");
  ok.push(of("ActBossLogo")?._ov?.["strokeColor"]?.g === 42 && of("ActGuildLogo")?._ov?.["strokeColor"]?.g === 42, "锁定砖暗描边");
  ok.push(of("ActBossGlyph")?._ov?.["_string"] === "首" && of("ActGuildGlyph")?._ov?.["_string"] === "会", "砖面单字");
  ok.push(of("ActLotteryName")?._ov?.["_string"] === "幸运抽奖", "lottery 功能名");
  const dot = of("ActLotteryDot");
  ok.push(dot && dot._active === false, "红点默认隐藏");
  ok.push(dot && dot._ov?.["fillColor"]?.r === 224, "红点橙红");
  const bad = ok.filter((v) => !v);
  if (bad.length) console.log(`  ${label}: ${bad.length} 项不满足`);
  return bad.length === 0;
}

try {
  console.log("— 一、ActStrip.prefab 结构（#1958 拆分口径）—");
  const prefabObjs = JSON.parse(read("assets/ui/prefabs/hud/ActStrip.prefab"));
  check(assertStripShape(prefabObjs, "正常 prefab"), "prefab 形状断言全绿");
  const nodes = prefabObjs.filter((o) => o && o.__type__ === "cc.Node");
  const isInstance = (name) => {
    const n = nodes.find((x) => x._name === name);
    return Boolean(n && n._prefab && prefabObjs[n._prefab.__id__]?.instance);
  };
  for (const name of ["ActLabel", "ActLotteryLogo", "ActLotteryGlyph", "ActLotteryName", "ActLotteryDot", "ActBossLogo", "ActBossName", "ActGuildLogo", "ActGuildName"]) {
    check(isInstance(name), `${name} 是 lib 实例（不手拼，#1810）`);
  }
  // 零内联手画节点（实例与纯容器不算；ActStrip 内连 Mask 都没有）
  const RENDER = new Set(["cc.Sprite", "cc.Label", "cc.RichText", "cc.Graphics", "cc.Button", "cc.EditBox", "cc.ProgressBar", "cc.Toggle", "cc.UIOpacity"]);
  const inline = prefabObjs.filter((o, id) => {
    if (!o || o.__type__ !== "cc.Node" || o._parent === null || id === 0) return false;
    if (o._prefab && prefabObjs[o._prefab.__id__]?.instance) return false;
    const comps = (o._components ?? []).map((r) => prefabObjs[r.__id__]?.__type__).filter(Boolean);
    return comps.some((t) => RENDER.has(t));
  });
  checkEqual(inline.length, 0, "prefab 零内联手画节点");

  console.log("— 二、SmallMap.prefab 已摘除（无回潮）—");
  const smallMapObjs = JSON.parse(read("assets/ui/prefabs/hud/SmallMap.prefab"));
  const smNodes = smallMapObjs.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
  check(!smNodes.includes("ActStrip"), "SmallMap 无 ActStrip 节点（拆分后回潮必须红）");
  check(!smNodes.some((n) => n && n.startsWith("Act")), "SmallMap 无任何 Act 前缀残留");
  // 根 children 不含 ActStrip；全文件引用完整（无 undefined / 越界 __id__）
  const rootRef = smallMapObjs[1]._children.map((c) => smallMapObjs[c.__id__]?._name);
  check(!rootRef.includes(undefined) && !rootRef.includes("ActStrip"), "根 children 干净", rootRef.join(","));
  let dangling = 0;
  for (const o of smallMapObjs) {
    JSON.stringify(o, (k, v) => {
      if (v && typeof v === "object" && "__id__" in v && (!Number.isInteger(v.__id__) || v.__id__ < 0 || v.__id__ >= smallMapObjs.length)) dangling++;
      return v;
    });
  }
  checkEqual(dangling, 0, "SmallMap.prefab 引用完整（摘除手术无悬挂）");

  console.log("— 三、configs 契约三处对齐 —");
  const hudConfig = read("assets/configs/hud.ts");
  const actSection = hudConfig.slice(hudConfig.indexOf("actStripPrefab"), hudConfig.indexOf("};", hudConfig.indexOf("actStripPrefab")));
  check(/label: "ActLabel"/.test(actSection), "configs 契约：标签路径");
  check(/tiles: \["ActLottery", "ActBoss", "ActGuild"\]/.test(actSection), "configs 契约：三砖顺序");
  check(/lotteryDot: "ActLottery\/ActLotteryDot"/.test(actSection), "configs 契约：红点路径（抽奖砖下）");
  const smSection = hudConfig.slice(hudConfig.indexOf("smallMapPrefab"), hudConfig.indexOf("};", hudConfig.indexOf("smallMapPrefab")));
  check(!/actStrip|actTiles|lotteryDot/.test(smSection), "smallMapPrefab 不再持有活动条键（职责已拆走）");

  console.log("— 四、组件接线（源码断言）—");
  const strip = read("assets/ui/components/hud/ActivityStrip.ts");
  check(/anchor\.destroy\(\)/.test(strip) && /setParent\(this\)/.test(strip), "收养场景实例（壳体销毁）");
  check(/setPosition\(anchor\.position\.x, anchor\.position\.y, 0\)/.test(strip), "根位置以 prefab 为准");
  check(/new LotteryDialog\(\)/.test(strip), "抽奖弹窗归活动条持有");
  check(/index === 0[\s\S]*?lotteryDialog\.open\(\)/.test(strip), "第一砖开抽奖");
  check(/act_locked_tip/.test(strip), "锁定砖弹「暂未开放」");
  check(/setLotteryDot\(visible: boolean\)/.test(strip) && /getChildByPath\(actStripPrefab\.nodes\.lotteryDot\)/.test(strip),
    "红点显隐按契约路径取（修复旧 getChildByName 拿不到子层的问题）");
  const smallMap = read("assets/ui/components/hud/SmallMap.ts");
  check(!/createActStrip|setLotteryDot|LotteryDialog/.test(smallMap), "SmallMap.ts 无活动条职责残留");
  const game = read("assets/ui/Game.ts");
  check(/actStripNode: Node \| null = null/.test(game), "Game @property 注入 actStripNode");
  check(/new ActivityStrip\(this\.actStripNode!\)/.test(game), "构造活动条（收养场景实例）");
  check(/LayerManager\.addToUILayer\(this\.activityStrip\)/.test(game), "挂进 UI 层");
  check(/this\.activityStrip = null;/.test(game), "onDestroy 清引用");

  console.log("— 五、场景与登记 —");
  const scene = JSON.parse(read("assets/scenes/Game.scene"));
  const { scriptType } = require("./lib/prefab-builder.cjs");
  const stripStub = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "act_strip");
  check(!!stripStub, "Game.scene 有 act_strip 实例");
  const gameComp = scene.find((o) => o && o.__type__ === scriptType("ui/Game.ts.meta"));
  check(!!gameComp && gameComp.actStripNode?.__id__ === scene.indexOf(stripStub), "Game 组件 actStripNode 指向场景实例");
  const sceneGen = readRepo("client/tools/gen-game-scene.cjs");
  check(/name: "act_strip", rel: "ui\/prefabs\/hud\/ActStrip\.prefab", field: "actStripNode"/.test(sceneGen),
    "gen-game-scene.cjs 登记 act_strip");
  const catalog = readRepo("client/tools/lib/prefab-catalog.cjs");
  check(/ActStrip: "hud"/.test(catalog), "prefab catalog 登记在 hud 域");
  const baseline = JSON.parse(readRepo("client/tools/lib/prefab-composition-baseline.json"));
  checkEqual(baseline["hud/ActStrip.prefab"], 0, "composition 基线登记（内联手画 0）");

  console.log("— 六、断言自检（变异反证：断言必须能红）—");
  const mutate = (fn) => {
    const copy = JSON.parse(JSON.stringify(prefabObjs));
    fn(copy);
    return assertStripShape(copy, "变异副本");
  };
  // 找 lottery Logo 实例的描边 override（TargetInfo 指向 RoundPlate 根 fileId）
  const darkenStroke = (objs) => {
    for (const o of objs) {
      if (o && o.__type__ === "cc.PrefabInstance") {
        for (const ref of o.propertyOverrides ?? []) {
          const info = objs[ref.__id__];
          if (info.propertyPath?.[0] === "strokeColor") info.value = { __type__: "cc.Color", r: 10, g: 42, b: 20, a: 255 };
        }
      }
    }
  };
  check(!mutate(darkenStroke), "描边换暗色 → 断言红");
  check(!mutate((objs) => {
    for (const o of objs) {
      if (o && o.__type__ === "cc.PrefabInstance") {
        for (const ref of o.propertyOverrides ?? []) {
          const info = objs[ref.__id__];
          if (info.propertyPath?.join(".") === "_active") info.value = true;
        }
      }
    }
  }), "红点点亮 → 断言红");
  check(!mutate((objs) => {
    // 三砖是纯容器（非实例），摆位在 stub 节点的 _lpos 上 —— 变异直接挪节点
    for (const o of objs) {
      if (o && o.__type__ === "cc.Node" && (o._name === "ActLottery" || o._name === "ActBoss")) {
        o._lpos = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
      }
    }
  }), "砖位归零 → 断言红");

  if (failed === 0) console.log("\nPASS：活动入口条（prefab 结构 / SmallMap 摘除 / 契约 / 接线 / 场景登记 / 变异自检）全部通过。");
  else {
    console.log(`\n失败 ${failed} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
