#!/usr/bin/env node
/**
 * 新手引导遮罩层 prefab 化单测（#1943）
 *
 * #1929 全量体检唯一 TRUE_ISSUE：`GuideOverlay.createBubble()` 在 constructor 里
 * `new Node + addComponent(Graphics)` 手拼固定气泡骨架（底板 + 三 Label + 两按钮），
 * 无 prefab、无生成器、`Game.ts` 无条件 `new GuideOverlay()`（非缺件兜底）。
 * #1943 把静态骨架烘进 `GuideOverlay.prefab`（生成器 `gen-guide-overlay-prefab.cjs`），
 * 代码改为「instantiate + 按节点名绑定 + 只写数据/挖洞/功能定位」。
 *
 * 断言分三层（形状 / 结构 / 接线进断言，像素外观不进）：
 *
 * A. prefab 形态：节点契约齐全（mask/frame 带 Graphics 且 fillColor/lineWidth/strokeColor
 *    烘死）、bubble 尺寸 = configs/guide.layout、底板带 GuideBubbleBg、三枚 TextLabel 实例
 *    （字号 override、desc 锚点在顶边）、两枚 ToneButton 实例（text 属性烘死）
 * B. 代码侧手拼清零：GuideOverlay.ts 无 `new Node` / `addComponent(Graphics)` /
 *    已删方法名（createBubble / ensureButton / createMiddleButton）；组合根注入与摘除对称
 * C. 接线 + 反证：Game.scene 的 guideOverlayPrefab 字段引用 prefab 的 uuid；
 *    反证（改坏内存副本：删掉 bubble_bg 的绘制组件 / title 丢字号 override /
 *    next 按钮丢 text override）必须被同一套判据判红 —— 守点改坏要拦得住
 *
 * 用法：node client/tools/test-guide-overlay-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
/** 组件 __type__ 是压缩 uuid（scriptType），不是类名 —— 判定统一走这一份 */
const { scriptType } = require("./lib/prefab-builder.cjs");
const BG_COMP_TYPE = scriptType("ui/components/common/GuideBubbleBg.ts.meta");

const ASSETS = path.join(__dirname, "..", "assets");
const PREFAB_REL = "ui/prefabs/GuideOverlay.prefab";
const OVERLAY_TS = path.join(ASSETS, "ui/components/GuideOverlay.ts");
const GAME_SCENE = path.join(ASSETS, "scenes/Game.scene");
/** prefab 固定 uuid（生成器与 Game.scene 绑定共用；改动 = 三处一起改） */
const UUID = "5d7fe55d-bcc3-4c22-8be9-446b87358b0b";

let failed = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`  PASS ${name}`);
  else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const load = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const findNode = (objs, name) => objs.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
/** 节点上的组件对象（按类型找） */
const compOf = (objs, nodeId, type) => {
  const node = objs[nodeId];
  for (const ref of node?._components ?? []) {
    const c = objs[ref.__id__];
    if (c && c.__type__ === type) return c;
  }
  return null;
};

//#region A. prefab 形态
{
  const objs = load(path.join(ASSETS, PREFAB_REL));
  // 生成器烘的是 guide_overlay；编辑器按 meta.syncNodeName 回写后是 GuideOverlay。两者都合法。
  const meta = JSON.parse(fs.readFileSync(path.join(ASSETS, PREFAB_REL + ".meta"), "utf8"));
  const rootNames = ["guide_overlay", meta.userData?.syncNodeName].filter(Boolean);
  const root = objs.find((o) => o && o.__type__ === "cc.Node" && rootNames.includes(o._name));
  check("根节点存在（生成器名 / 编辑器回写名）", !!root, `allowed=${rootNames.join(",")}`);

  // mask / frame：Graphics 载体 + 配色/线宽烘死（挖洞指令运行时画，prefab 里不该有路径）
  for (const [name, expect] of [
    ["guide_mask", { fill: [0, 0, 0, 150] }],
    ["guide_frame", { lineWidth: 3, stroke: [255, 214, 102, 255] }],
  ]) {
    const node = findNode(objs, name);
    check(`${name} 节点存在`, !!node);
    if (!node) continue;
    const gfx = compOf(objs, objs.indexOf(node), "cc.Graphics");
    check(`${name} 带 cc.Graphics`, !!gfx);
    if (!gfx) continue;
    if (expect.fill) {
      const f = gfx._fillColor;
      check(`${name} fillColor 烘死 (${expect.fill})`, !!f && f.a === expect.fill[3] && f.g === expect.fill[1], JSON.stringify(f));
    }
    if (expect.lineWidth) check(`${name} lineWidth=${expect.lineWidth}`, gfx._lineWidth === expect.lineWidth);
    if (expect.stroke) {
      const s = gfx._strokeColor;
      check(`${name} strokeColor 烘死 (金)`, !!s && s.r === expect.stroke[0] && s.g === expect.stroke[1], JSON.stringify(s));
    }
    const pathCount = Array.isArray(gfx._paths) ? gfx._paths.length : 0;
    check(`${name} 无烘焙路径（指令运行时画）`, pathCount === 0, `paths=${pathCount}`);
  }

  // bubble：尺寸 560×210（configs/guide.layout 镜像）+ 底板带 GuideBubbleBg
  const bubble = findNode(objs, "guide_bubble");
  check("guide_bubble 存在", !!bubble);
  if (bubble) {
    const ut = compOf(objs, objs.indexOf(bubble), "cc.UITransform");
    check("bubble 尺寸 560×210", !!ut && ut._contentSize.width === 560 && ut._contentSize.height === 210, JSON.stringify(ut?._contentSize));
    const bgNode = (bubble._children ?? []).map((r) => objs[r.__id__]).find((n) => n && n._name === "guide_bubble_bg");
    check("guide_bubble_bg 存在", !!bgNode);
    if (bgNode) {
      const bgComp = (bgNode._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === BG_COMP_TYPE);
      check("底板带 GuideBubbleBg 组件", !!bgComp, bgComp?.__type__);
    }
  }

  // 三枚 TextLabel 实例（PrefabInfo.asset 指 TextLabel 资产；字号 override 烘在 PrefabInstance 上；desc 锚点顶边）
  const textLabelUuid = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/lib/TextLabel.prefab.meta"), "utf8")).uuid;
  /** 占位节点 → { info: PrefabInfo, inst: PrefabInstance }（overrides 在 inst 上） */
  const instanceOf = (objs, node) => {
    const info = node && node._prefab ? objs[node._prefab.__id__] : null;
    return info && info.instance ? { info, inst: objs[info.instance.__id__] } : null;
  };
  const overridesOf = (objs, inst) => (inst.propertyOverrides ?? []).map((r) => objs[r.__id__]);
  for (const [name, fontSize, anchorTop] of [
    ["guide_title", 26, false],
    ["guide_desc", 20, true],
    ["guide_progress", 20, false],
  ]) {
    const node = findNode(objs, name);
    check(`${name} 存在`, !!node);
    if (!node) continue;
    const pair = instanceOf(objs, node);
    check(`${name} 是嵌套实例`, !!pair);
    if (!pair) continue;
    check(`${name} 指向 TextLabel.prefab`, pair.info.asset?.__uuid__ === textLabelUuid, `uuid=${pair.info.asset?.__uuid__}`);
    const labelOv = overridesOf(objs, pair.inst).find((ov) => (ov.propertyPath ?? []).slice(-1)[0] === "_fontSize");
    check(`${name} 字号 ${fontSize} 烘死`, !!labelOv && labelOv.value === fontSize, JSON.stringify(labelOv?.value));
    if (anchorTop) {
      const anchorOv = overridesOf(objs, pair.inst).find((ov) => (ov.propertyPath ?? []).slice(-1)[0] === "_anchorPoint");
      check("desc 锚点在顶边 (0.5,1)", !!anchorOv && anchorOv.value.y === 1, JSON.stringify(anchorOv?.value));
    }
  }

  // 两枚 ToneButton 实例：text 属性烘死（跳过/下一步）
  const toneButtonUuid = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/lib/ToneButton.prefab.meta"), "utf8")).uuid;
  for (const [name, text] of [["guide_skip", "跳过引导"], ["guide_next", "下一步"]]) {
    const node = findNode(objs, name);
    check(`${name} 存在`, !!node);
    if (!node) continue;
    const pair = instanceOf(objs, node);
    check(`${name} 是嵌套实例`, !!pair);
    if (!pair) continue;
    check(`${name} 指向 ToneButton.prefab`, pair.info.asset?.__uuid__ === toneButtonUuid, `uuid=${pair.info.asset?.__uuid__}`);
    const textOv = overridesOf(objs, pair.inst).find((ov) => {
      const p = (ov.propertyPath ?? []).slice(-1)[0] ?? "";
      return p === "text" && ov.value === text;
    });
    check(`${name} 文案「${text}」烘在 text 属性`, !!textOv);
  }
}
//#endregion

//#region B. 代码侧手拼清零（纯源码断言：方法名已删 + 违规模式不回潮）
{
  const src = fs.readFileSync(OVERLAY_TS, "utf8");
  const code = src.split("\n").map((l) => {
    const t = l.trim();
    return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") ? "" : l;
  }).join("\n");
  check("GuideOverlay 无 new Node 手拼", !/\bnew\s+Node\s*\(/.test(code));
  check("GuideOverlay 无 addComponent(Graphics)", !/addComponent\(\s*(?:cc\.)?Graphics\s*\)/.test(code));
  check("GuideOverlay 无 UiHelper.createLabel/Node 直拼", !/UiHelper\.create(?:Label|Node)\s*\(/.test(code));
  check("已删方法名不回潮（createBubble/ensureButton）", !/createBubble|ensureButton/.test(code));
  check("GameUiHelper.createMiddleButton 不再被 GuideOverlay 调用", !/createMiddleButton/.test(code));
  check("static setPrefab 存在（组合根注入）", /static setPrefab\(/.test(src));
  check("缺注入 fail-fast", /prefab 未注入/.test(src) && /throw new Error/.test(src));
  // #1945：Label / 按钮在 guide_bubble 子树，Cocos getChildByName 只查直接子节点。
  const nestedBindOk = (source) =>
    /findNamed\(\s*this,\s*name\s*\)/.test(source) && !/this\.getChildByName\(\s*name\s*\)/.test(source);
  check("required 递归查名（不用 getChildByName 直查）", nestedBindOk(src));
  check("反证：退回 getChildByName 直查会被拦", !nestedBindOk(src.replace("findNamed(this, name)", "this.getChildByName(name)")));
  check("文案走 ToneButton.setText", /getComponent\(ToneButton\)/.test(src) && /setText\(/.test(code));

  const gameSrc = fs.readFileSync(path.join(ASSETS, "ui/Game.ts"), "utf8");
  check("Game.ts 注入 GuideOverlay.setPrefab(...)", /GuideOverlay\.setPrefab\(this\.guideOverlayPrefab\)/.test(gameSrc));
  check("Game.ts 摘除对称（onDestroy setPrefab(null)）", /GuideOverlay\.setPrefab\(null\)/.test(gameSrc));
  check("Game.ts 有 guideOverlayPrefab @property 字段", /guideOverlayPrefab: Prefab \| null = null;/.test(gameSrc));
}
//#endregion

//#region C. 接线 + 反证（改坏内存副本必须被同一套判据判红）
{
  // 接线：Game.scene 的 guideOverlayPrefab 字段引用 prefab meta 的 uuid
  const meta = JSON.parse(fs.readFileSync(path.join(ASSETS, PREFAB_REL + ".meta"), "utf8"));
  check("prefab meta uuid 固定", meta.uuid === UUID, meta.uuid);
  const scene = load(GAME_SCENE);
  const field = scene.find((o) => o && o.guideOverlayPrefab !== undefined)?.guideOverlayPrefab;
  check("Game.scene 绑定 guideOverlayPrefab", !!field && field.__uuid__ === UUID, JSON.stringify(field));

  // 反证判据（与 A 区同款判据抽成函数）：改坏 → 必须报红
  const bubbleBgOk = (objs) => {
    const bubble = findNode(objs, "guide_bubble");
    if (!bubble) return false;
    const bgNode = (bubble._children ?? []).map((r) => objs[r.__id__]).find((n) => n && n._name === "guide_bubble_bg");
    if (!bgNode) return false;
    return (bgNode._components ?? []).some((r) => {
      const c = objs[r.__id__];
      return c && c.__type__ === BG_COMP_TYPE;
    });
  };
  const titleFontSizeOk = (objs) => {
    const node = findNode(objs, "guide_title");
    const info = node && node._prefab ? objs[node._prefab.__id__] : null;
    const inst = info && info.instance ? objs[info.instance.__id__] : null;
    if (!inst) return false;
    return (inst.propertyOverrides ?? []).some((r) => {
      const ov = objs[r.__id__];
      return (ov.propertyPath ?? []).slice(-1)[0] === "_fontSize" && ov.value === 26;
    });
  };
  const nextTextOk = (objs) => {
    const node = findNode(objs, "guide_next");
    const info = node && node._prefab ? objs[node._prefab.__id__] : null;
    const inst = info && info.instance ? objs[info.instance.__id__] : null;
    if (!inst) return false;
    return (inst.propertyOverrides ?? []).some((r) => {
      const ov = objs[r.__id__];
      const p = (ov.propertyPath ?? []).slice(-1)[0] ?? "";
      return p === "text" && ov.value === "下一步";
    });
  };

  const good = load(path.join(ASSETS, PREFAB_REL));
  check("判据对真件不误报", bubbleBgOk(good) && titleFontSizeOk(good) && nextTextOk(good));

  // 反证 1：删掉 bubble_bg 的 GuideBubbleBg 组件（底板没画的人）→ 必须拦下
  const bad1 = load(path.join(ASSETS, PREFAB_REL));
  {
    const bubble = findNode(bad1, "guide_bubble");
    const bgNode = (bubble._children ?? []).map((r) => bad1[r.__id__]).find((n) => n && n._name === "guide_bubble_bg");
    const compRef = (bgNode._components ?? []).find((r) => bad1[r.__id__]?.__type__ === BG_COMP_TYPE);
    bgNode._components = bgNode._components.filter((r) => r !== compRef);
  }
  check("反证：底板丢 GuideBubbleBg 会被拦", !bubbleBgOk(bad1));

  // 反证 2：title 字号 override 改值 → 必须拦下
  const bad2 = load(path.join(ASSETS, PREFAB_REL));
  {
    const node = findNode(bad2, "guide_title");
    const inst = bad2[bad2[node._prefab.__id__].instance.__id__];
    const ov = (inst.propertyOverrides ?? []).map((r) => bad2[r.__id__]).find((o) => (o.propertyPath ?? []).slice(-1)[0] === "_fontSize");
    ov.value = 99;
  }
  check("反证：title 字号被改会被拦", !titleFontSizeOk(bad2));

  // 反证 3：next 按钮文案 override 丢掉 → 必须拦下
  const bad3 = load(path.join(ASSETS, PREFAB_REL));
  {
    const node = findNode(bad3, "guide_next");
    const inst = bad3[bad3[node._prefab.__id__].instance.__id__];
    inst.propertyOverrides = (inst.propertyOverrides ?? []).filter((r) => {
      const ov = bad3[r.__id__];
      const p = (ov.propertyPath ?? []).slice(-1)[0] ?? "";
      return !(p === "text" && ov.value === "下一步");
    });
  }
  check("反证：next 文案 override 被删会被拦", !nextTextOk(bad3));
}
//#endregion

console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
process.exit(failed ? 1 : 0);
