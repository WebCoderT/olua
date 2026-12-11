#!/usr/bin/env node
/**
 * HUD 战斗浮层 prefab 化单测（#1632 批 3）
 *
 * A. 三份 prefab 的结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 载体与槽位口径：底板是 GlassPanel、血条槽只有 UITransform（矢量条现画）、
 *    两张贴图是空 Sprite（运行时按 configs 填帧）、光圈名 == 动画名
 * C. 接线：Game 三个 @property + start 三处注入 + import；Game.scene 三个 uuid == prefab meta
 * D. 控制器：三条都「prefab 优先、缺件 console.warn 后退回旧工厂」；摇杆手柄必须挂进场景
 *
 * 状态图标条不在本册（#1760）：图标直接挂 `RoleInfoBar.prefab` 的 `StatusIcons`，
 * 归 `test-role-info-bar.cjs` 守。
 *
 * 说明：**不锁**精确像素与配色值（外观归 prefab），只锁结构与绑定。
 *
 * 用法：node client/tools/test-hud-battle-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { expandInstances } = require("./lib/prefab-instance-assert.cjs");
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
  // #1795：底板/底座/手柄/图标改成 lib 实例，展开成运行时视图后按名读组件/尺寸
  const objs = expandInstances(flattenText(read(`assets/ui/prefabs/hud/${file}.prefab`)));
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
  // 展开出来的运行时组件（带 __instanceOf）不是盘上真实组件，不参与 CompPrefabInfo 配对
  const comps = p.objs.filter((o) => o && !o.__textInstanceOf && !o.__instanceOf && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo", "cc.PrefabInstance"].includes(o.__type__) && !["cc.TargetInfo", "CCPropertyOverrideInfo"].includes(o.__type__));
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
  const infoSource = read("assets/ui/components/hud/MonsterInfoPanel.ts");
  const indicatorSource = read("assets/ui/components/hud/MonsterSelectIndicator.ts");
  const glassType = compressUuid(metaUuid("assets/ui/components/common/GlassPanel.ts.meta"));
  const viewType = (file) => compressUuid(metaUuid(`assets/ui/components/hud/${file}.ts.meta`));

  //#region A. MonsterInfoPanel

  const info = checkStructure("MonsterInfoPanel", "MonsterInfoPanel");
  const infoBg = info.byName("MonsterInfoBg");
  const infoName = info.byName("MonsterName");
  const infoLevel = info.byName("MonsterLevel");
  const infoHpBar = info.byName("MonsterHpBar");
  const infoHpText = info.byName("MonsterHpText");
  const infoAvatarFrame = info.byName("MonsterAvatarFrame");
  const infoAvatarPic = info.byName("MonsterAvatarPic");
  check("MonsterInfoPanel：底板 / 名称 / 等级 / 血条槽 / 血量文字 / 头像框 / 贴图槽都在", Boolean(infoBg && infoName && infoLevel && infoHpBar && infoHpText && infoAvatarFrame && infoAvatarPic));
  check("MonsterInfoPanel：底板是 GlassPanel 载体", Boolean(info.compOf(infoBg, glassType)));
  check("MonsterInfoPanel：根 276×80（面板配置尺寸）", info.sizeOf(info.root)?.width === 276 && info.sizeOf(info.root)?.height === 80);
  // 位置真相在 prefab 根（#1913：宿主只是动态容器，不再 setPosition）
  check("MonsterInfoPanel：根位置 = 屏幕上方居中（0/484）", info.root._lpos.x === 0 && info.root._lpos.y === 484);
  // 血条是矢量几何（填充宽度随血量变）→ 槽位只留 UITransform
  check("MonsterInfoPanel：血条槽只有 UITransform（Graphics 现画，不烘进 prefab）", Boolean(info.compOf(infoHpBar, "cc.UITransform")) && !info.compOf(infoHpBar, "cc.Graphics"));
  check("MonsterInfoPanel：血条槽 190×14（文字盖在条内不裁字）", info.sizeOf(infoHpBar)?.width === 190 && info.sizeOf(infoHpBar)?.height === 14);
  check("MonsterInfoPanel：名称左对齐（0 = LEFT）", info.compOf(infoName, "cc.Label")?._horizontalAlign === 0);
  // 等级位要同时装得下怪物「15 级」与玩家「3转300级[1000级]」（#2131）：
  // CLAMP 会把玩家串的后半句 `[累计]` 直接裁掉，只有 SHRINK 才是「超宽缩字号」
  const infoLevelLabel = info.compOf(infoLevel, "cc.Label");
  check("MonsterInfoPanel：等级位 SHRINK（2 = 超宽自动缩字号，不裁字）", infoLevelLabel?._overflow === 2);
  check("MonsterInfoPanel：等级位加宽到 84（玩家等级串放得下）", (info.sizeOf(infoLevel)?.width ?? 0) >= 84);
  // 头像框几何/描边色在 prefab，帧随怪物变 → 贴图槽是空 Sprite（运行时只换 spriteFrame）
  check("MonsterInfoPanel：头像框 56×64", info.sizeOf(infoAvatarFrame)?.width === 56 && info.sizeOf(infoAvatarFrame)?.height === 64);
  check("MonsterInfoPanel：头像贴图槽是空 Sprite（CUSTOM，帧运行时换）", Boolean(info.compOf(infoAvatarPic, "cc.Sprite")) && info.compOf(infoAvatarPic, "cc.Sprite")?._spriteFrame === null && info.compOf(infoAvatarPic, "cc.Sprite")?._sizeMode === 0);
  check("MonsterInfoPanel：头像贴图槽 52×60（框内缩 2px 留描边）", info.sizeOf(infoAvatarPic)?.width === 52 && info.sizeOf(infoAvatarPic)?.height === 60);

  const infoView = info.compOf(info.root, viewType("MonsterInfoPanelView"));
  check("MonsterInfoPanel：视图组件在根上", Boolean(infoView));
  for (const [key, type] of [["plateNode", "cc.Node"], ["nameLabelNode", "cc.Node"], ["levelLabelNode", "cc.Node"], ["hpBar", "cc.Node"], ["hpTextNode", "cc.Node"], ["avatarFrameNode", "cc.Node"], ["avatarPicNode", "cc.Node"]]) {
    const target = info.objs[infoView?.[key]?.__id__];
    check(`MonsterInfoPanel：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }
  check("MonsterInfoPanel：@property hpFill / avatarBorder 是内联颜色", infoView?.hpFill?.__type__ === "cc.Color" && infoView?.avatarBorder?.__type__ === "cc.Color");

  //#endregion

  //#region A. MonsterSelectIndicator

  const indicator = checkStructure("MonsterSelectIndicator", "MonsterSelectIndicator");
  const effect = indicator.byName("monster_select_effect");
  check("MonsterSelectIndicator：光圈节点在位", Boolean(effect));
  // 节点名就是动画名（playLoopWithFrames 的首参），改名要同步门面
  check("MonsterSelectIndicator：光圈是空 Sprite（图集帧运行期播）", Boolean(indicator.compOf(effect, "cc.Sprite")) && indicator.compOf(effect, "cc.Sprite")?._spriteFrame === null);
  check("MonsterSelectIndicator：光圈 Sprite 是 RAW（与角色外观同口径）", indicator.compOf(effect, "cc.Sprite")?._sizeMode === 2);
  const indicatorView = indicator.compOf(indicator.root, viewType("MonsterSelectIndicatorView"));
  check("MonsterSelectIndicator：视图组件在根上且光圈已绑", Boolean(indicatorView) && indicator.objs[indicatorView?.effect?.__id__] === effect);

  //#endregion

  //#region B. 接线

  // 怪物面板 / 选中光圈按需实例化（@property(Prefab) + setPrefab 注入）
  for (const field of ["monsterInfoPanelPrefab", "monsterSelectIndicatorPrefab"]) {
    check(`Game：声明 @property ${field}`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}: Prefab \\| null`).test(game));
  }
  for (const [cls, field] of [["MonsterInfoPanel", "monsterInfoPanelPrefab"], ["MonsterSelectIndicator", "monsterSelectIndicatorPrefab"]]) {
    check(`Game：start 注入 ${cls}`, new RegExp(`${cls}\\.setPrefab\\(this\\.${field}\\)`).test(game));
  }
  check("Game：两个门面都已 import", /import MonsterInfoPanel from/.test(game) && /import MonsterSelectIndicator from/.test(game));
  check("Game：状态图标条不再注入 prefab（#1760：直接住 RoleInfoBar）", !/statusIconBarPrefab/.test(game));
  // 摇杆已整体删除（#1857）：场景不留 joystickNode 字段、Game 不构造摇杆
  check("Game：不再引用 Joystick", !/Joystick/.test(game) && !/joystickNode/.test(game));

  for (const [field, meta] of [
    ["monsterInfoPanelPrefab", "MonsterInfoPanel.prefab.meta"],
    ["monsterSelectIndicatorPrefab", "MonsterSelectIndicator.prefab.meta"],
  ]) {
    const sceneUuidOf = (f) => {
      const m = new RegExp(`"${f}": \\{\\s*\\n\\s*"__uuid__": "([^"]+)",\\s*\\n\\s*"__expectedType__": "cc\\.Prefab"`).exec(gameScene);
      return m?.[1] ?? null;
    };
    const bound = sceneUuidOf(field);
    const metaId = metaUuid(`assets/ui/prefabs/hud/${meta}`);
    check(`Game.scene：${field} 绑定的是 ${meta}`, bound === metaId, `scene=${bound} meta=${metaId}`);
  }

  //#endregion

  //#region C. 控制器

  check("MonsterInfoPanel：prefab 优先", /this\.view = MonsterInfoPanel\.mount\(this\)/.test(infoSource));
  check("MonsterInfoPanel：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[monster-info\] prefab 未注入[\s\S]{0,400}console\.warn\("\[monster-info\] prefab 缺[\s\S]{0,120}return null;/.test(infoSource));
  // #1913 legacy 全量重建路径已退役：没有 clearContent，换目标只填值（含头像帧）
  check("MonsterInfoPanel：换目标不再清空重建（无 clearContent）", !/clearContent/.test(infoSource));
  check("MonsterInfoPanel：prefab 路径换目标只填值不重建", /this\.view\.setMonster\(monster\.label/.test(infoSource));
  check("MonsterInfoPanel：头像帧运行时只换 spriteFrame", /this\.view\.setAvatar\(monster\.icon\)/.test(infoSource));
  check("MonsterInfoPanel：每帧血量只走 view（legacy 已退役）", /this\.view\?\.setHp\(/.test(infoSource) && !/legacy/.test(infoSource));

  check("MonsterSelectIndicator：prefab 优先", /const view = MonsterSelectIndicator\.mount\(this\)/.test(indicatorSource));
  check("MonsterSelectIndicator：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[monster-select\] prefab 未注入[\s\S]{0,400}console\.warn\("\[monster-select\] prefab 缺[\s\S]{0,120}return null;/.test(indicatorSource));
  check("MonsterSelectIndicator：动画名仍取光圈节点名", /AnimationHelper\.playLoopWithFrames\(this\.effectNode\.name/.test(indicatorSource));

  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 单测自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ HUD 战斗浮层 prefab：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ HUD 战斗浮层 prefab：全部通过");
}
