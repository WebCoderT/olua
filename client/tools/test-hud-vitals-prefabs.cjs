#!/usr/bin/env node
/**
 * HUD 血蓝经验 prefab 化单测（#1632 批 2 收口）
 *
 * A. 两份 prefab 的结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 槽位口径：经验条槽只有 UITransform（矢量条是 Graphics 现画）；球槽静态挂两张 Sprite 图片
 *    （#2201：hp_mp_frame 底框 + hp_mp 液面烘进 prefab，prefab 里不该有 Graphics）
 * C. 接线：Game 两个 @property + start 两处注入 + import；Game.scene 两个 uuid == prefab meta
 * D. 门面：经验条 / 血蓝球由 BottomBar 按 prefab 实例装配（薄适配层已并入 BottomBar），
 *    缺件只 console.warn；血蓝共用一份 prefab，外观（图片 / 配色 / 几何）全归 prefab，
 *    TS 只写数值与液面比例数据，门面不再传绘制色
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
  // 经验条 / 血蓝球的门面装配已并进 BottomBar（薄适配层 RoleExpBar / RoleHpOrb / RoleMpOrb 已删）
  const barSource = read("assets/ui/components/hud/BottomBar.ts");
  const expViewSource = read("assets/ui/components/hud/RoleExpBarView.ts");
  const orbViewSource = read("assets/ui/components/hud/RoleOrbView.ts");

  //#region A. RoleExpBar

  const exp = checkStructure("RoleExpBar", "RoleExpBar");
  const expLevel = exp.byName("ExpLevel");
  const expBar = exp.byName("ExpBar");
  const expPercent = exp.byName("ExpPercent");
  check("RoleExpBar：等级 / 条槽 / 百分比三件都在", Boolean(expLevel && expBar && expPercent));
  check("RoleExpBar：三个零件都是根的直系子节点", [expLevel, expBar, expPercent].every((n) => n?._parent?.__id__ === exp.rootIdx));
  check("RoleExpBar：根 874×5（#1839 稿 `.exp` 贯穿中段）", exp.sizeOf(exp.root)?.width === 874 && exp.sizeOf(exp.root)?.height === 5);
  // 条是矢量几何（填充宽度随进度变）→ 槽位只留 UITransform，Graphics 由视图组件 onLoad 现画
  check("RoleExpBar：条槽只有 UITransform（Graphics 现画，不烘进 prefab）", Boolean(exp.compOf(expBar, "cc.UITransform")) && !exp.compOf(expBar, "cc.Graphics"));
  check("RoleExpBar：条槽尺寸 798×5（总宽 − 两端文字 − 两个间距）", exp.sizeOf(expBar)?.width === 798 && exp.sizeOf(expBar)?.height === 5);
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
  const orbFrame = orb.byName("OrbFrame");
  const orbFill = orb.byName("OrbFill");
  check("RoleOrb：球槽静态挂 OrbFrame / OrbFill 两张图片（不再运行时画球）",
    Boolean(orbFrame && orbFill && orb.compOf(orbFrame, "cc.Sprite") && orb.compOf(orbFill, "cc.Sprite")) && !orb.compOf(orbSlot, "cc.Graphics"));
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
  check("RoleOrb：液面图片 @property 绑定到 Sprite（TS 只写 fillRange）", orb.objs[orbView?.fillSprite?.__id__]?.__type__ === "cc.Sprite");

  //#endregion

  //#region B. 接线

  check("Game：已删子件 @property roleExpBarPrefab / roleOrbPrefab 不回流（外观进 BottomBar.prefab，#1813）",
    !/\broleExpBarPrefab: Prefab/.test(game) && !/\broleOrbPrefab: Prefab/.test(game));
  check("Game.scene：孤儿字段 roleExpBarPrefab / roleOrbPrefab 已清", !/"(roleExpBarPrefab|roleOrbPrefab)"/.test(gameScene));

  //#endregion

  //#region C. 门面 / 视图（#1813：实例节点由 BottomBarView 引用给出，门面只传数据）

  check("RoleExpBar：外观取自传入的 prefab 实例节点", /node\.getComponent\(RoleExpBarView\)/.test(barSource) && /view\.isComplete\(\)/.test(barSource));
  check("RoleExpBar：不再走 mount 挂载（实例已在 prefab 里）", !/mountRoleExpBar/.test(barSource) && !/mountRoleExpBar/.test(expViewSource));
  check("RoleExpBar：刷新分流到视图组件（进度现算）", /this\.expBar\?\.setValues\(role\.level, getCurrentLevelExpRate\(role\.level, role\.exp\)\)/.test(barSource));
  check("RoleExpBarView：静态注入口已删", !/static setPrefab/.test(expViewSource));

  check("血球：外观取自 prefab 实例节点，门面不再传绘制色", /node\.getComponent\(RoleOrbView\)/.test(barSource) && /bindOrb\(view\.hpOrb!, "role_orb_hp_caption"/.test(barSource));
  check("蓝球：外观取自 prefab 实例节点，门面不再传绘制色", /bindOrb\(view\.mpOrb!, "role_orb_mp_caption"/.test(barSource));
  check("血球：小标题「生命」在构造期给（画球前，文案走 texts）", /"role_orb_hp_caption"/.test(barSource) && /view\.setCaption\(getText\(captionKey\)\)/.test(barSource));
  check("蓝球：小标题「法力」在构造期给（画球前，文案走 texts）", /"role_orb_mp_caption"/.test(barSource) && /view\.setCaption\(getText\(captionKey\)\)/.test(barSource));
  check("血球 / 蓝球：不再走 mount 挂载", !/mountRoleOrb/.test(barSource) && !/mountRoleOrb/.test(orbViewSource));
  check("RoleOrbView：静态注入口已删", !/static setPrefab/.test(orbViewSource));
  check("RoleOrbView：构造期进度不丢（pendingRate 记下再补）", /this\.pendingRate = progress/.test(orbViewSource));
  const orbViewCode = orbViewSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  check("RoleOrbView：球体外观不再由 TS 绘制（无 createRoundOrb / addChild / Graphics）", !/createRoundOrb|addChild|Graphics/.test(orbViewCode));
  check("RoleOrbView：进度只写 Sprite.fillRange（数据接口）", /fillSprite\.fillRange\s*=/.test(orbViewSource));
  check("role-parts：createRoundOrb 运行时画球入口已删", !/export function createRoundOrb/.test(read("assets/ui/helpers/parts/role-parts.ts")));
  check("RoleExpBarView：构造期进度不丢（pendingRate 记下再补）", /this\.pendingRate = rate/.test(expViewSource));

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
