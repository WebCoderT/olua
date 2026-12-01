#!/usr/bin/env node
/**
 * HUD 战斗浮层 prefab 化单测（#1632 批 3）
 *
 * A. 四份 prefab 的结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 载体与槽位口径：底板是 GlassPanel、血条槽只有 UITransform（矢量条现画）、
 *    两张贴图是空 Sprite（运行时按 configs 填帧）、状态行带横向 Layout、光圈名 == 动画名
 * C. 接线：Game 四个 @property + start 四处注入 + import；Game.scene 四个 uuid == prefab meta
 * D. 控制器：四条都「prefab 优先、缺件 console.warn 后退回旧工厂」；摇杆手柄必须挂进场景
 *
 * 说明：**不锁**精确像素与配色值（外观归 prefab），只锁结构与绑定。
 *
 * 用法：node client/tools/test-hud-battle-prefabs.cjs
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
  const joystickSource = read("assets/ui/components/hud/Joystick.ts");
  const infoSource = read("assets/ui/components/hud/MonsterInfoPanel.ts");
  const statusSource = read("assets/ui/components/hud/StatusIconBar.ts");
  const indicatorSource = read("assets/ui/components/hud/MonsterSelectIndicator.ts");
  const glassType = compressUuid(metaUuid("assets/ui/components/common/GlassPanel.ts.meta"));
  const viewType = (file) => compressUuid(metaUuid(`assets/ui/components/hud/${file}.ts.meta`));

  //#region A. Joystick

  const joy = checkStructure("Joystick", "Joystick");
  const joyBg = joy.byName("JoystickBg");
  const joyHandle = joy.byName("JoystickHandle");
  check("Joystick：底座 / 手柄两件都在", Boolean(joyBg && joyHandle));
  check("Joystick：根 175×172（底座底图尺寸 = 触摸命中范围）", joy.sizeOf(joy.root)?.width === 175 && joy.sizeOf(joy.root)?.height === 172);
  check("Joystick：底座与手柄都是空 Sprite（贴图运行期按 configs 填帧）", Boolean(joy.compOf(joyBg, "cc.Sprite") && joy.compOf(joyHandle, "cc.Sprite")));
  check("Joystick：两张 Sprite 都没有烘死帧", joy.compOf(joyBg, "cc.Sprite")?._spriteFrame === null && joy.compOf(joyHandle, "cc.Sprite")?._spriteFrame === null);
  check("Joystick：手柄 72×73（拖动留出空间）", joy.sizeOf(joyHandle)?.width === 72 && joy.sizeOf(joyHandle)?.height === 73);

  const joyView = joy.compOf(joy.root, viewType("JoystickView"));
  check("Joystick：视图组件在根上", Boolean(joyView));
  for (const [key, type] of [["background", "cc.Sprite"], ["handle", "cc.Sprite"]]) {
    const target = joy.objs[joyView?.[key]?.__id__];
    check(`Joystick：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }

  //#endregion

  //#region A. MonsterInfoPanel

  const info = checkStructure("MonsterInfoPanel", "MonsterInfoPanel");
  const infoBg = info.byName("MonsterInfoBg");
  const infoName = info.byName("MonsterName");
  const infoLevel = info.byName("MonsterLevel");
  const infoHpBar = info.byName("MonsterHpBar");
  const infoHpText = info.byName("MonsterHpText");
  check("MonsterInfoPanel：底板 / 名称 / 等级 / 血条槽 / 血量文字五件都在", Boolean(infoBg && infoName && infoLevel && infoHpBar && infoHpText));
  check("MonsterInfoPanel：底板是 GlassPanel 载体", Boolean(info.compOf(infoBg, glassType)));
  check("MonsterInfoPanel：根 276×80（面板配置尺寸）", info.sizeOf(info.root)?.width === 276 && info.sizeOf(info.root)?.height === 80);
  // 血条是矢量几何（填充宽度随血量变）→ 槽位只留 UITransform
  check("MonsterInfoPanel：血条槽只有 UITransform（Graphics 现画，不烘进 prefab）", Boolean(info.compOf(infoHpBar, "cc.UITransform")) && !info.compOf(infoHpBar, "cc.Graphics"));
  check("MonsterInfoPanel：血条槽 190×14（文字盖在条内不裁字）", info.sizeOf(infoHpBar)?.width === 190 && info.sizeOf(infoHpBar)?.height === 14);
  check("MonsterInfoPanel：名称左对齐（0 = LEFT）", info.compOf(infoName, "cc.Label")?._horizontalAlign === 0);

  const infoView = info.compOf(info.root, viewType("MonsterInfoPanelView"));
  check("MonsterInfoPanel：视图组件在根上", Boolean(infoView));
  for (const [key, type] of [["plate", glassType], ["nameLabelNode", "cc.Node"], ["levelLabelNode", "cc.Node"], ["hpBar", "cc.Node"], ["hpTextNode", "cc.Node"]]) {
    const target = info.objs[infoView?.[key]?.__id__];
    check(`MonsterInfoPanel：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }
  check("MonsterInfoPanel：@property hpFill 是内联颜色", infoView?.hpFill?.__type__ === "cc.Color");

  //#endregion

  //#region A. StatusIconBar / MonsterSelectIndicator

  const status = checkStructure("StatusIconBar", "StatusIconBar");
  const statusRow = status.byName("StatusIcons");
  check("StatusIconBar：行容器在位", Boolean(statusRow));
  check("StatusIconBar：根 240×26（角色信息栏状态条尺寸）", status.sizeOf(status.root)?.width === 240 && status.sizeOf(status.root)?.height === 26);
  check("StatusIconBar：行容器 26×26（单图标尺寸，首个图标中心落在原点）", status.sizeOf(statusRow)?.width === 26 && status.sizeOf(statusRow)?.height === 26);
  const layoutComp = status.compOf(statusRow, "cc.Layout");
  check("StatusIconBar：行是横向 Layout 且间距 4", layoutComp?._layoutType === 1 && layoutComp?._spacingX === 4);
  check("StatusIconBar：横向对齐打开（图标从容器左边界起排）", layoutComp?._isAlign === true);
  const statusView = status.compOf(status.root, viewType("StatusIconBarView"));
  check("StatusIconBar：视图组件在根上且 row 已绑", Boolean(statusView) && status.objs[statusView?.row?.__id__] === statusRow);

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

  for (const field of ["joystickPrefab", "monsterInfoPanelPrefab", "statusIconBarPrefab", "monsterSelectIndicatorPrefab"]) {
    check(`Game：声明 @property ${field}`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}: Prefab \\| null`).test(game));
  }
  for (const [cls, field] of [["Joystick", "joystickPrefab"], ["MonsterInfoPanel", "monsterInfoPanelPrefab"], ["StatusIconBar", "statusIconBarPrefab"], ["MonsterSelectIndicator", "monsterSelectIndicatorPrefab"]]) {
    check(`Game：start 注入 ${cls}`, new RegExp(`${cls}\\.setPrefab\\(this\\.${field}\\)`).test(game));
  }
  check("Game：四个门面都已 import", /import Joystick from "\.\/components\/hud\/Joystick"/.test(game) && /import StatusIconBar from "\.\/components\/hud\/StatusIconBar"/.test(game) && /import MonsterInfoPanel from/.test(game) && /import MonsterSelectIndicator from/.test(game));

  const sceneUuidOf = (field) => {
    const m = new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "([^"]+)",\\s*\\n\\s*"__expectedType__": "cc\\.Prefab"`).exec(gameScene);
    return m?.[1] ?? null;
  };
  for (const [field, meta] of [
    ["joystickPrefab", "Joystick.prefab.meta"],
    ["monsterInfoPanelPrefab", "MonsterInfoPanel.prefab.meta"],
    ["statusIconBarPrefab", "StatusIconBar.prefab.meta"],
    ["monsterSelectIndicatorPrefab", "MonsterSelectIndicator.prefab.meta"],
  ]) {
    const bound = sceneUuidOf(field);
    const metaId = metaUuid(`assets/ui/prefabs/hud/${meta}`);
    check(`Game.scene：${field} 绑定的是 ${meta}`, bound === metaId, `scene=${bound} meta=${metaId}`);
  }

  //#endregion

  //#region C. 控制器

  check("Joystick：prefab 优先", /const view = Joystick\.mount\(this, transform\)/.test(joystickSource));
  check("Joystick：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[joystick\] prefab 未注入[\s\S]{0,400}console\.warn\("\[joystick\] prefab 缺[\s\S]{0,120}return null;/.test(joystickSource));
  // 手柄必须挂进场景：原来只 new 不 setParent，手机端摇杆根本没有手柄
  check("Joystick：旧路径也把手柄挂上来（原来漏了 setParent）", /this\.handle = GameUiHelper\.createImage\("joystick_handle"[\s\S]{0,200}this\.addChild\(this\.handle\);/.test(joystickSource));
  check("Joystick：prefab 路径的手柄来自视图组件", /this\.handle = view\.handle!\.node;/.test(joystickSource));

  check("MonsterInfoPanel：prefab 优先", /this\.view = MonsterInfoPanel\.mount\(this\)/.test(infoSource));
  check("MonsterInfoPanel：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[monster-info\] prefab 未注入[\s\S]{0,400}console\.warn\("\[monster-info\] prefab 缺[\s\S]{0,120}return null;/.test(infoSource));
  // 换目标不能把 prefab 里那套静态件一起清掉（只清头像 / 技能行）
  check("MonsterInfoPanel：清内容时跳过 prefab 实例节点", /if \(this\.view\) keep\.add\(this\.view\.node\);/.test(infoSource));
  check("MonsterInfoPanel：prefab 路径换目标只填值不重建", /this\.view\.setMonster\(monster\.label/.test(infoSource));
  check("MonsterInfoPanel：每帧血量刷新两条路都覆盖", /this\.view\.setHp\(rate, text\)/.test(infoSource) && /legacy\.setProgress\(rate\)/.test(infoSource));

  check("StatusIconBar：prefab 优先", /const view = StatusIconBar\.mount\(this\)/.test(statusSource));
  check("StatusIconBar：缺注入 / 缺件都告警并返回 null", /console\.warn\("\[status-icon-bar\] prefab 未注入[\s\S]{0,400}console\.warn\("\[status-icon-bar\] prefab 缺[\s\S]{0,120}return null;/.test(statusSource));
  check("StatusIconBar：关系走视图组件的 row", /this\.row = view\.row!;/.test(statusSource));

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
