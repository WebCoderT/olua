#!/usr/bin/env node
/**
 * HUD 血蓝经验 prefab 化单测（#1632 批 2 收口）
 *
 * A. 两份 prefab 的结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 槽位口径：经验条槽 / 球槽只有 UITransform（矢量条与球是 Graphics 现画，prefab 里不该有 Graphics）
 * C. 接线：Game 两个 @property + start 两处注入 + import；Game.scene 两个 uuid == prefab meta
 * D. 门面：三条门面都「prefab 优先、缺件 console.warn 后退回旧工厂」，血蓝共用一份 prefab
 *    且液面色必须在节点进场景（onLoad 画球）**之前**给 —— 否则蓝球会画成血球的色
 *
 * 说明：**不锁**精确像素与配色值（外观归 prefab），只锁结构与绑定。
 *
 * 用法：node client/tools/test-hud-vitals-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");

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

const loadPrefab = (file) => {
  const objs = flattenText(read(`assets/ui/prefabs/hud/${file}.prefab`));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, compsOf, compOf, sizeOf };
};

const checkStructure = (name, file) => {
  const p = loadPrefab(file);
  const root = p.nodes[0];
  const rootIdx = p.objs.indexOf(root);
  check(`${name}：根节点排第一个 cc.Node`, Boolean(root) && root._parent === null);
  check(`${name}：Prefab.data 指向根`, p.objs[0]?.data?.__id__ === rootIdx);
  const infos = p.objs.filter((o) => o.__type__ === "cc.PrefabInfo");
  check(`${name}：每条 PrefabInfo.root 都指向根`, infos.filter((info) => !info.instance).every((info) => info.root.__id__ === rootIdx));
  check(`${name}：PrefabInfo 数 == 节点数`, infos.length === p.nodes.length);
  const comps = p.objs.filter((o) => o && !o.__textInstanceOf && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo", "cc.PrefabInstance"].includes(o.__type__) && !["cc.TargetInfo", "CCPropertyOverrideInfo"].includes(o.__type__));
  check(`${name}：CompPrefabInfo 数 == 组件数`, p.objs.filter((o) => o.__type__ === "cc.CompPrefabInfo").length === comps.length);
  const indegree = new Map();
  for (const o of p.objs) {
    for (const key of ["_prefab", "__prefab"]) {
      const ref = o?.[key];
      if (ref && typeof ref === "object" && "__id__" in ref) indegree.set(ref.__id__, (indegree.get(ref.__id__) ?? 0) + 1);
    }
  }
  const badHosts = p.objs.filter((o, i) => (o?.__type__ === "cc.PrefabInfo" || o?.__type__ === "cc.CompPrefabInfo") && !(o.__type__ === "cc.PrefabInfo" && o.instance) && indegree.get(i) !== 1);
  check(`${name}：每条 Info 恰好一个宿主`, badHosts.length === 0, `异常 ${badHosts.length} 条`);
  let dangling = 0;
  p.objs.forEach((o) => {
    if (!o) return;
    for (const value of Object.values(o)) {
      if (value && typeof value === "object" && "__id__" in value && !(value.__id__ >= 0 && value.__id__ < p.objs.length)) dangling += 1;
    }
  });
  check(`${name}：无 dangling 引用`, dangling === 0, `${dangling} 处`);
  const unhosted = p.objs.filter((o, i) => o && o.__type__ !== "cc.Node" && o.node && !(p.objs[o.node.__id__]?._components ?? []).some((r) => r.__id__ === i));
  check(`${name}：每个组件都被宿主节点引用`, unhosted.length === 0, `${unhosted.length} 个`);
  return { ...p, root, rootIdx };
};

try {
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const expSource = read("assets/ui/components/hud/RoleExpBar.ts");
  const expViewSource = read("assets/ui/components/hud/RoleExpBarView.ts");
  const hpSource = read("assets/ui/components/hud/RoleHpOrb.ts");
  const mpSource = read("assets/ui/components/hud/RoleMpOrb.ts");
  const orbViewSource = read("assets/ui/components/hud/RoleOrbView.ts");

  //#region A. RoleExpBar

  const exp = checkStructure("RoleExpBar", "RoleExpBar");
  const expLevel = exp.byName("ExpLevel");
  const expBar = exp.byName("ExpBar");
  const expPercent = exp.byName("ExpPercent");
  check("RoleExpBar：等级 / 条槽 / 百分比三件都在", Boolean(expLevel && expBar && expPercent));
  check("RoleExpBar：三个零件都是根的直系子节点", [expLevel, expBar, expPercent].every((n) => n?._parent?.__id__ === exp.rootIdx));
  check("RoleExpBar：根 256×5（与挂机条 / 技能栏同宽）", exp.sizeOf(exp.root)?.width === 256 && exp.sizeOf(exp.root)?.height === 5);
  // 条是矢量几何（填充宽度随进度变）→ 槽位只留 UITransform，Graphics 由视图组件 onLoad 现画
  check("RoleExpBar：条槽只有 UITransform（Graphics 现画，不烘进 prefab）", Boolean(exp.compOf(expBar, "cc.UITransform")) && !exp.compOf(expBar, "cc.Graphics"));
  check("RoleExpBar：条槽尺寸 180×5（总宽 − 两端文字 − 两个间距）", exp.sizeOf(expBar)?.width === 180 && exp.sizeOf(expBar)?.height === 5);
  check("RoleExpBar：等级 / 百分比都是 Label", Boolean(exp.compOf(expLevel, "cc.Label") && exp.compOf(expPercent, "cc.Label")));

  const expView = exp.compOf(exp.root, compressUuid(metaUuid("assets/ui/components/hud/RoleExpBarView.ts.meta")));
  check("RoleExpBar：视图组件在根上", Boolean(expView));
  for (const [key, type] of [["bar", "cc.Node"], ["levelLabelNode", "cc.Node"], ["percentLabelNode", "cc.Node"]]) {
    const target = exp.objs[expView?.[key]?.__id__];
    check(`RoleExpBar：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }
  check("RoleExpBar：@property fillColor 是内联颜色（不是引用）", expView?.fillColor?.__type__ === "cc.Color");

  //#endregion

  //#region A. RoleOrb

  const orb = checkStructure("RoleOrb", "RoleOrb");
  const orbSlot = orb.byName("OrbSlot");
  const orbValue = orb.byName("OrbValue");
  const orbCaption = orb.byName("OrbCaption");
  check("RoleOrb：球槽 / 数值 / 小标题三件都在", Boolean(orbSlot && orbValue && orbCaption));
  check("RoleOrb：根 90×90（与 hpOrb / mpOrb 配置一致）", orb.sizeOf(orb.root)?.width === 90 && orb.sizeOf(orb.root)?.height === 90);
  check("RoleOrb：球槽只有 UITransform（球体是 Graphics 现画）", Boolean(orb.compOf(orbSlot, "cc.UITransform")) && !orb.compOf(orbSlot, "cc.Graphics"));
  check("RoleOrb：球槽 90×90（直径取自 prefab）", orb.sizeOf(orbSlot)?.width === 90 && orb.sizeOf(orbSlot)?.height === 90);
  // 数值压在液面上：没有 2px 深色描边会糊成一片（口径同 createHpText）
  check("RoleOrb：数值文字带 2px 描边", orb.compOf(orbValue, "cc.Label")?._enableOutline === true && orb.compOf(orbValue, "cc.Label")?._outlineWidth === 2);
  check("RoleOrb：小标题在球下方并拉开字距", orbCaption?._lpos?.y === -56 && orb.compOf(orbCaption, "cc.Label")?._spacingX === 2);

  const orbView = orb.compOf(orb.root, compressUuid(metaUuid("assets/ui/components/hud/RoleOrbView.ts.meta")));
  check("RoleOrb：视图组件在根上", Boolean(orbView));
  for (const [key, type] of [["orb", "cc.Node"], ["valueLabelNode", "cc.Node"], ["captionNode", "cc.Node"]]) {
    const target = orb.objs[orbView?.[key]?.__id__];
    check(`RoleOrb：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }
  check("RoleOrb：液面两端色是 @property（血蓝共用一份 prefab，色不能烘死）", orbView?.fillTop?.__type__ === "cc.Color" && orbView?.fillBottom?.__type__ === "cc.Color");

  //#endregion

  //#region B. 接线

  for (const field of ["roleExpBarPrefab", "roleOrbPrefab"]) {
    check(`Game：声明 @property ${field}`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}: Prefab \\| null`).test(game));
  }
  check("Game：start 注入 RoleExpBarView", /RoleExpBarView\.setPrefab\(this\.roleExpBarPrefab\)/.test(game));
  check("Game：start 注入 RoleOrbView", /RoleOrbView\.setPrefab\(this\.roleOrbPrefab\)/.test(game));
  check("Game：import RoleExpBarView / RoleOrbView", /import RoleExpBarView from "\.\/components\/hud\/RoleExpBarView"/.test(game) && /import RoleOrbView from "\.\/components\/hud\/RoleOrbView"/.test(game));

  const sceneUuidOf = (field) => {
    const m = new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "([^"]+)",\\s*\\n\\s*"__expectedType__": "cc\\.Prefab"`).exec(gameScene);
    return m?.[1] ?? null;
  };
  for (const [field, meta] of [["roleExpBarPrefab", "RoleExpBar.prefab.meta"], ["roleOrbPrefab", "RoleOrb.prefab.meta"]]) {
    const bound = sceneUuidOf(field);
    const metaId = metaUuid(`assets/ui/prefabs/hud/${meta}`);
    check(`Game.scene：${field} 绑定的是 ${meta}`, bound === metaId, `scene=${bound} meta=${metaId}`);
  }

  //#endregion

  //#region C. 门面 / 视图

  check("RoleExpBar：走 prefab 挂载", /this\.view = mountRoleExpBar\(this\)/.test(expSource));
  check("RoleExpBar：缺件才走旧工厂现拼", /if \(!this\.view\) this\.mountLegacy\(\)/.test(expSource) && /createVectorBar\("exp"/.test(expSource));
  check("RoleExpBar：刷新分流到视图组件", /this\.view\.setValues\(role\.level, rate\)/.test(expSource));
  check("RoleExpBarView：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[role-exp-bar\] prefab 未注入[\s\S]{0,400}console\.warn\("\[role-exp-bar\] prefab 缺[\s\S]{0,100}return null;/.test(expViewSource));
  check("RoleExpBarView：条画在槽位里（createVectorBar 现画）", /GameUiHelper\.createVectorBar\("exp", this\.pendingRate/.test(expViewSource) && /this\.bar\.addChild\(bar\.node\)/.test(expViewSource));

  check("RoleHpOrb：走 prefab 挂载并给血球液面色", /mountRoleOrb\(this, layout\.caption\.text, T\.hpHi, T\.ember\[1\]\)/.test(hpSource));
  check("RoleMpOrb：走 prefab 挂载并给蓝球液面色", /mountRoleOrb\(this, layout\.caption\.text, T\.mpHi, T\.frostDeep\)/.test(mpSource));
  check("RoleHpOrb / RoleMpOrb：缺件才走旧工厂现拼", /if \(!this\.view\) this\.mountLegacy\(layout\)/.test(hpSource) && /if \(!this\.view\) this\.mountLegacy\(layout\)/.test(mpSource));
  check("RoleHpOrb：旧路径仍是 createRoundOrb", /createRoundOrb\(0, new Vec2\(\), layout\.size, T\.hpHi, T\.ember\[1\]\)/.test(hpSource));
  check("RoleMpOrb：旧路径仍是 createRoundOrb", /createRoundOrb\(0, new Vec2\(\), layout\.size, T\.mpHi, T\.frostDeep\)/.test(mpSource));
  check("RoleOrbView：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[role-orb\] prefab 未注入[\s\S]{0,400}console\.warn\("\[role-orb\] prefab 缺[\s\S]{0,100}return null;/.test(orbViewSource));
  check("RoleOrbView：球画在槽位里（createRoundOrb 现画，进度用待应用值）", /GameUiHelper\.createRoundOrb\(this\.pendingRate, new Vec2\(\), contentSize/.test(orbViewSource) && /this\.orb\.addChild\(orb\.node\)/.test(orbViewSource));
  // 门面在构造函数里就 setValues 一次（节点还没进场景、onLoad 未跑）—— 进度必须记下来等画完补上，
  // 否则血蓝球会停在满格直到下次掉血、经验条停在 100%
  check("RoleOrbView：构造期进度不丢（pendingRate 记下再补）", /this\.pendingRate = rate/.test(orbViewSource));
  check("RoleExpBarView：构造期进度不丢（pendingRate 记下再补）", /this\.pendingRate = rate/.test(expViewSource) && /createVectorBar\("exp", this\.pendingRate/.test(expViewSource));

  // 关键时序：颜色与小标题必须在 addChild（进场景触发 onLoad 画球）之前给，否则蓝球画成血球的色
  const colorsAt = orbViewSource.indexOf("view.setColors(fillTop, fillBottom)");
  const captionAt = orbViewSource.indexOf("view.setCaption(captionText)");
  const addChildAt = orbViewSource.indexOf("host.addChild(instance)");
  check("RoleOrbView：液面色 / 小标题在 addChild 之前给（画球前）", colorsAt > 0 && captionAt > 0 && addChildAt > 0 && colorsAt < addChildAt && captionAt < addChildAt);
  check("RoleOrbView：毛坯节点尺寸按 prefab 根节点给", /instance\.getComponent\(UITransform\)\?\.contentSize/.test(orbViewSource) && /host\.getComponent\(UITransform\) \?\? host\.addComponent\(UITransform\)/.test(orbViewSource));

  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 单测自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ HUD 血蓝经验 prefab：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ HUD 血蓝经验 prefab：全部通过");
}
