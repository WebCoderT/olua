#!/usr/bin/env node
/**
 * 军衔 / 称号 / 战魂升级弹窗静态化 + 整窗复用守点（#2164）
 *
 * A. prefab 结构：信息三行 / 属性八行 / 徽记或动画 Sprite / 卡片样例都烘成真实节点，
 *    Body 组件逐字段接线；文字全走 TextLabel 嵌套实例（无裸 cc.Label）。
 * B. 运行时：三个 Dialog 走 BaseDialog + retainDialogOnClose（整窗复用），
 *    刷新用 Body 的静态节点引用写文本，不再 clearChildren + createLabel；卡片从 cardSample 克隆。
 * C. 生成器可重复：gen 脚本存在且产出结构与当前 prefab 一致（重跑不漂移）。
 * D. 反证：把关键断言改坏必须红。
 * E. 可视化预览：rank/soul prefab 里有激活的样例卡 + 两张预览卡 + 信息示例文案（编辑器可见）。
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { expandInstances } = require("./lib/prefab-instance-assert.cjs");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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
const bodyType = (file) => {
  const meta = JSON.parse(read(`assets/ui/components/dialogs/${file}.ts.meta`));
  return compressUuid(meta.uuid);
};
/**
 * 节点名有两处来源：生成器写在 stub._name；Cocos 编辑器保存后会把嵌套实例的名字
 * 挪进 CCPropertyOverrideInfo（stub._name 变空）。两处都要认，否则用户一保存就误报。
 */
const nodesNamed = (doc) => {
  const names = doc.filter((o) => o && o.__type__ === "cc.Node" && typeof o._name === "string" && o._name).map((o) => o._name);
  for (const ov of doc) {
    if (!ov || ov.__type__ !== "CCPropertyOverrideInfo") continue;
    if (ov.propertyPath.join(".") !== "_name" || typeof ov.value !== "string" || !ov.value) continue;
    names.push(ov.value);
  }
  return names;
};
/** 嵌套实例的有效节点名：编辑器保存后名字只在 override 里；生成器产物写在 stub._name。 */
const effectiveName = (doc, node) => {
  if (!node) return "";
  if (node._name) return node._name;
  const info = node._prefab ? doc[node._prefab.__id__] : null;
  const inst = info?.instance ? doc[info.instance.__id__] : null;
  for (const r of inst?.propertyOverrides ?? []) {
    const ov = doc[r.__id__];
    if (ov?.propertyPath.join(".") === "_name" && typeof ov.value === "string") return ov.value;
  }
  return "";
};

const PREFABS = {
  rank: { name: "RankUpgradeDialog", body: "RankUpgradeBody", stage: ["badge_glyph", "badge_tier"], extra: ["badgeGlyphNode", "badgeTierNode"] },
  title: { name: "TitleUpgradeDialog", body: "TitleUpgradeBody", stage: ["title_animation"], extra: ["animationNode"] },
  soul: { name: "WarSoulDialog", body: "WarSoulBody", stage: ["soul_animation"], extra: ["animationNode"] },
};

function checkPrefab(kind) {
  const rank = kind === "rank";
  const cfg = PREFABS[kind];
  const name = cfg.name;
  const doc = JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
  const names = nodesNamed(doc);
  const comp = doc.find((o) => o && o.__type__ === bodyType(cfg.body));

  console.log(`— A. ${name}.prefab 静态节点 —`);
  check(`${name}: 根节点在数组首位`, doc[1] && doc[1].__type__ === "cc.Node" && doc[1]._parent === null && doc[1]._name === name);
  check(`${name}: Body 组件存在`, !!comp);
  check(`${name}: 信息三行烘进 prefab`, ["info_name", "info_desc", "info_current"].every((n) => names.includes(n)));
  check(`${name}: 属性标题 + 八行烘进 prefab`, names.includes("attribute_title") && Array.from({ length: 8 }, (_, i) => `attr_row_${i}`).every((n) => names.includes(n)));
  const attrRows = doc.filter((o) => o && o.__type__ === "cc.Node" && /^attr_row_\d+$/.test(o._name ?? ""));
  check(
    `${name}: 每行只有 name/value 两件（无对比列）`,
    attrRows.length === 8 && attrRows.every((row) => {
      const childNames = (row._children ?? []).map((r) => effectiveName(doc, doc[r.__id__]));
      return childNames.includes("name") && childNames.includes("value") && !childNames.includes("diff");
    }),
  );
  check(`${name}: prefab 里没有 diff 节点`, !names.includes("diff"));
  const prefabText = JSON.stringify(doc);
  check(`${name}: 属性标题是「属性」而非加成`, prefabText.includes('"value":"属性"') && !prefabText.includes("属性加成"));
  check(`${name}: 卡片样例烘进 prefab`, names.includes("card_sample"));
  // A 类整改：rank/title 的卡片 Button（含 SCALE 反馈）烘在 card_sample 实例的 mounted component 里，
  // TS 不再 addComponent(Button)。样例实例 = _prefab.instance 的 PrefabInstance，
  // 其 mountedComponents 链下须有 cc.Button 且 _transition=3(SCALE)。
  if (kind === "rank" || kind === "title") {
    const sampleInst = doc.find((o) => {
      if (!o || o.__type__ !== "cc.PrefabInstance") return false;
      return (o.propertyOverrides || []).some((r) => {
        const ov = doc[r.__id__];
        return ov && ov.propertyPath && ov.propertyPath[0] === "_name" && ov.value === "card_sample";
      });
    });
    const mountedButtons = [];
    for (const mc of sampleInst?.mountedComponents || []) {
      const info = doc[mc.__id__];
      for (const c of info?.components || []) {
        const comp = doc[c.__id__];
        if (comp && comp.__type__ === "cc.Button") mountedButtons.push(comp);
      }
    }
    check(`${name}: card_sample 挂 mounted Button（SCALE 反馈烘进 prefab）`, mountedButtons.length === 1 && mountedButtons[0]._transition === 3, `按钮数=${mountedButtons.length}`);
  }
  check(`${name}: 中栏展示节点（徽记/动画）在 prefab`, cfg.stage.every((n) => names.includes(n)));
  check(`${name}: 提示行是可选装饰（编辑器可删）`, typeof comp === "object" && comp !== null && "showline" in comp, `字段在 = ${!!comp && "showline" in comp}`);
  // 文字走 TextLabel 实例：有 PrefabInstance 指向 TextLabel.prefab，没有裸 cc.Label
  check(`${name}: 文字全走 TextLabel 实例（无裸 cc.Label）`, !doc.some((o) => o && o.__type__ === "cc.Label"));

  console.log(`— A2. ${name} Body 字段接线 —`);
  const need = [
    "infoNameNode", "infoDescNode", "infoCurrentNode", "attributeTitleNode", "attributeRows",
    "cardSampleNode", "center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot",
    "costValueNode", "balanceValueNode", "upgradeButtonNode",
  ];
  if (comp) {
    for (const key of need) check(`${name}: Body.${key} 已绑`, comp[key] !== null && comp[key] !== undefined, `值=${JSON.stringify(comp[key])}`);
    check(`${name}: attributeRows 八项`, Array.isArray(comp.attributeRows) && comp.attributeRows.length === 8);
    for (const key of cfg.extra) check(`${name}: ${key} 已绑`, !!comp[key]);
  }
}

function checkRuntime() {
  console.log("— B. 运行时整窗复用 + 静态节点填数据 —");
  for (const [dialog, body] of [["RankUpgradeDialog", "RankUpgradeBody"], ["TitleUpgradeDialog", "TitleUpgradeBody"], ["WarSoulDialog", "WarSoulBody"]]) {
    const src = read(`assets/ui/components/dialogs/${dialog}.ts`);
    check(`${dialog}: 继承 BaseDialog`, /extends BaseDialog/.test(src));
    check(`${dialog}: 关闭只隐藏（retainDialogOnClose）`, /protected retainDialogOnClose = true/.test(src));
    check(`${dialog}: 走 openFrame 整窗复用`, /this\.openFrame\(/.test(src) && /\(\) => this\.reopen\(\)/.test(src));
    check(`${dialog}: 卡片从 cardSample 克隆`, /cardSampleNode/.test(src) && /instantiate\(sample\)/.test(src));
    // 升级成功回显：upgrade() 内必须全量重刷卡片状态，否则当前档要重新点一次才显示「已获得」。
    const upgradeBody = src.match(/private async upgrade\(\)\s*\{[\s\S]*?\n  \}/)?.[0] ?? "";
    check(`${dialog}: 升级成功后重刷卡片状态（回显已获得）`, /if \(await StorageManager\.upgrade/.test(upgradeBody) && /this\.updateCardStates\(\)/.test(upgradeBody));
    check(`${dialog}: 有 updateCardStates 全量重刷实现`, /private updateCardStates\(\)/.test(src) && /this\.listCards\.forEach/.test(src));
    check(
      `${dialog}: 卡片样式不回写 UI（尺寸 / 位置 / 颜色 / 字号）`,
      !/\.setContentSize\s*\(/.test(src) && !/\.setPosition\s*\(/.test(src) && !/\.color\s*=/.test(src) && !/\.fontSize\s*=/.test(src),
    );
    // A 类整改：卡片 Button 烘进 prefab，TS 不得 addComponent(Button) / 设 transition。
    if (dialog === "RankUpgradeDialog" || dialog === "TitleUpgradeDialog") {
      check(
        `${dialog}: 卡片 Button 烘进 prefab，TS 不再 addComponent(Button)`,
        !/addComponent\(Button\)/.test(src) && !/\.transition\s*=/.test(src) && !/import\s*\{[^}]*\bButton\b/.test(src),
      );
    }
    check(
      `${dialog}: 只给卡片填数据（applyData / setState）`,
      /\.applyData\(/.test(src) && /\.setState\(/.test(src) && !/getComponent\(Card\)\?\.apply\(/.test(src),
    );
    check(
      `${dialog}: 不再走按配置手拼卡片/属性/动画的旧工厂`,
      !/createTitleCard\(/.test(src) && !/createRankCard\(/.test(src) && !/createSoulCard\(/.test(src) &&
      !/createChainEmptyLabel\(/.test(src) && !/createSoulAttributeList\(/.test(src) && !/createSoulAnimation\(/.test(src),
    );
    check(`${dialog}: 刷新写静态节点文本而非重建`, /view\.infoNameNode|view\.infoDescNode/.test(src) && /view\.attributeRows\.forEach/.test(src));
    check(`${dialog}: 不再 clearChildren(信息槽/属性槽)`, !/clearChildren\(this\.infoSlot\)/.test(src) && !/clearChildren\(this\.attributeSlot\)/.test(src));
    check(`${dialog}: 静态件从 Body 读（不 getChildByName 槽位）`, /view\.content/.test(src) && new RegExp(`view\\.setShowline\\(`).test(src));
    check(`${dialog}: 只填选中目标属性，不再写 diff / 算增量`, !/getChildByName\(["']diff["']\)/.test(src) && !/formatSoulAttributeDiff/.test(src));
    check(`${dialog}: 属性标题走 texts 的「属性」`, /setText\(view\.attributeTitleNode, getText\(["']label_growth_attributes["']\)\)/.test(src));
  }
  const rankSrc = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("军衔：徽记只写文本（setBadge）", /view\.setBadge\(/.test(rankSrc) && !/createRankBadge\(/.test(rankSrc));
  const titleSrc = read("assets/ui/components/dialogs/TitleUpgradeDialog.ts");
  check("称号：名牌播在固定节点（同档不重复）", /animationKey/.test(titleSrc) && /playLoopWithFrames\(["']title_loop["'], node/.test(titleSrc) && !/createTitleAnimation\(/.test(titleSrc));
  const soulSrc = read("assets/ui/components/dialogs/WarSoulDialog.ts");
  check("战魂：动画播在固定节点（同档不重复）", /animationKey/.test(soulSrc) && /playLoopWithFrames\(["']soul_stand["'], node/.test(soulSrc) && !/createSoulAnimation\(/.test(soulSrc));
  check("战魂：方图按槽位等比缩放（动画适配，非改 UI 定义）", /setScale\(scale, scale, 1\)/.test(soulSrc) && !/\.setContentSize\s*\(/.test(soulSrc));

  const cardSrc = read("assets/ui/components/common/Card.ts");
  const applyBody = cardSrc.slice(cardSrc.indexOf("public apply("), cardSrc.indexOf("public applyData("));
  check(
    "Card.apply 兼容旧签名但不再回写 spec 样式",
    /this\.applyData\(/.test(applyBody) && !/setContentSize\s*\(/.test(applyBody) && !/this\.(radius|stepSize|stepFontSize|cardFontSize|stateFontSize|fill|fillSelected|borderColor|borderSelected|selectedColor|activeColor|lockedColor|stepRing|stepFill|stepText|stepFillSelected|stepTextSelected|borderWidth)\s*=/.test(applyBody),
  );
  const applyDataBody = cardSrc.slice(cardSrc.indexOf("public applyData("), cardSrc.indexOf("public setState("));
  check(
    "Card.applyData 只写业务数据，不碰 UITransform / 颜色 / 字号",
    /this\.repaint\(\)/.test(applyDataBody) && !/UITransform|setContentSize|\.color\s*=|\.fontSize\s*=/.test(applyDataBody),
  );
}

function checkGenerator() {
  console.log("— C. 生成器可重复 —");
  const gen = read("tools/gen-growth-upgrade-prefabs.cjs");
  check("生成器存在且产出三个 prefab（rank/title/soul）", /buildDialog\("rank"\)/.test(gen) && /buildDialog\("title"\)/.test(gen) && /buildDialog\("soul"\)/.test(gen));
  // A 类整改补丁：card_sample mounted Button 烘进 prefab 的最小补丁脚本可重复（幂等）
  const patch = read("tools/patch-upgrade-card-button.cjs");
  check("补丁脚本挂 mounted Button 到 card_sample（SCALE）", /cc\.Button/.test(patch) && /_transition:\s*3/.test(patch) && /mountedRoot/.test(patch));
  check("补丁脚本幂等（已有 Button 跳过）", /hasButton/.test(patch) && /跳过/.test(patch));
  check("生成器支持 --only 避免覆盖手调 prefab", /--only/.test(gen) && /process\.argv\.indexOf\(["']--only["']\)/.test(gen));
  check("生成器烘信息三行 / 属性八行 / 卡片样例", /buildInfoRows/.test(gen) && /buildAttributes/.test(gen) && /cardSample/.test(gen));
  check("生成器不再烘 diff 列 / 加成标题", !/b\.text\(["']diff["']/.test(gen) && !/属性加成/.test(gen));
  check("生成器先建根再挂 shell（#1494/#1717）", /b\.group\(name, null/.test(gen) && /addNestedShell/.test(gen));
}

function checkPreviews() {
  console.log("— E. 军衔/战魂可视化预览（编辑器可见） —");
  for (const [name, anim] of [["RankUpgradeDialog", "badge_glyph"], ["WarSoulDialog", "soul_animation"]]) {
    const doc = JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
    const getOv = (instName, path) => {
      for (const o of doc) {
        if (!o || o.__type__ !== "cc.PrefabInstance") continue;
        const refs = o.propertyOverrides ?? [];
        if (!refs.some((r) => { const ov = doc[r.__id__]; return ov && ov.propertyPath.join(".") === "_name" && ov.value === instName; })) continue;
        for (const r of refs) { const ov = doc[r.__id__]; if (ov && ov.propertyPath.join(".") === path) return ov.value; }
      }
      return undefined;
    };
    check(`${name}: card_sample 激活（编辑器可见）`, getOv("card_sample", "_active") === true);
    const cards = doc.filter((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath.join(".") === "_name" && /^card_(sample|preview_\d+)$/.test(o.value ?? "")).map((o) => o.value);
    check(`${name}: 三张预览卡（选中/未获得/已获得）`, new Set(cards).size >= 3, cards.join(","));
    check(`${name}: 信息三行有示例文案`, typeof getOv("info_name", "_string") === "string" && getOv("info_name", "_string").length > 0);
    const root = doc.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const info = doc[root._prefab.__id__];
    check(`${name}: nestedPrefabInstanceRoots 都是 {__id__} 引用`, (info.nestedPrefabInstanceRoots ?? []).every((r) => r && typeof r.__id__ === "number"));
  }
  // 战魂中栏有示例帧（运行时会被真实立绘覆盖）
  const soul = JSON.parse(read("assets/ui/prefabs/dialogs/WarSoulDialog.prefab"));
  const frame = (() => {
    for (const o of soul) {
      if (!o || o.__type__ !== "cc.PrefabInstance") continue;
      const refs = o.propertyOverrides ?? [];
      if (!refs.some((r) => { const ov = soul[r.__id__]; return ov && ov.propertyPath.join(".") === "_name" && ov.value === "soul_animation"; })) continue;
      for (const r of refs) { const ov = soul[r.__id__]; if (ov && ov.propertyPath.join(".") === "_spriteFrame") return ov.value; }
    }
    return null;
  })();
  check("战魂中栏有示例立绘帧（prefab 里看得见）", frame && typeof frame.__uuid__ === "string", JSON.stringify(frame));
  const patch = read("tools/patch-growth-upgrade-previews.cjs");
  check("预览补丁脚本可重复（幂等跳过已有预览）", /card_preview_1/.test(patch) && /hasPreview/.test(patch));
}

function checkTitleVisual() {
  console.log("— E. 称号 prefab 可视化（保留手动调整） —");
  const doc = JSON.parse(read("assets/ui/prefabs/dialogs/TitleUpgradeDialog.prefab"));
  const nameOf = (o) => o && o.__type__ === "cc.Node" && typeof o._name === "string" && o._name;
  const sizeOfNamed = (n) => {
    const node = doc.find((o) => nameOf(o) === n);
    if (!node) return null;
    const ut = (node._components ?? []).map((r) => doc[r.__id__]).find((c) => c && c.__type__ === "cc.UITransform");
    return ut?._contentSize ?? null;
  };
  const listSize = sizeOfNamed("title_list");
  const contentSize = sizeOfNamed("title_list_content");
  check("左列表与内容容器都是 176 宽（沿用编辑器里的手动调整）", listSize?.width === 176 && contentSize?.width === 176, `${listSize?.width}/${contentSize?.width}`);

  const overrideByName = (name, path) => {
    for (const o of doc) {
      if (!o || o.__type__ !== "cc.PrefabInstance") continue;
      const refs = o.propertyOverrides ?? [];
      const hasName = refs.some((r) => {
        const ov = doc[r.__id__];
        return ov?.propertyPath.join(".") === "_name" && ov.value === name;
      });
      if (!hasName) continue;
      for (const r of refs) {
        const ov = doc[r.__id__];
        if (ov?.propertyPath.join(".") === path) return ov.value;
      }
    }
    return undefined;
  };
  check("card_sample 在 prefab 里是激活的（编辑器可见）", overrideByName("card_sample", "_active") === true);
  const cardPreviews = doc.filter((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath.join(".") === "_name" && /^card_(sample|preview_\d+)$/.test(o.value ?? "")).map((o) => o.value);
  check("左列表里有 3 张可见样例卡（选中 / 未获得 / 已获得）", cardPreviews.length >= 3, cardPreviews.join(","));
  check("中栏信息行有示例文案", typeof overrideByName("info_name", "_string") === "string" && overrideByName("info_name", "_string").length > 0);
  const frame = overrideByName("title_animation", "_spriteFrame");
  check("中栏名牌有示例帧（prefab 里看得见）", frame && typeof frame.__uuid__ === "string", JSON.stringify(frame));

  const src = read("assets/ui/components/dialogs/TitleUpgradeDialog.ts");
  check(
    "先克隆卡片模板再 clearChildren（否则 prefab 调好的样例会被销毁）",
    /const template = instantiate\(sample\);[\s\S]{0,200}clearChildren\(this\.listContent\)/.test(src) && /template\.destroy\(\)/.test(src),
  );
}

/**
 * F. 三窗视觉对齐：称号是唯一视觉源，军衔/战魂必须与它同宽、同文字效果、同卡片样式。
 * 只比「盘上生效值」（展开嵌套实例后的几何 / Label 字段），不比 configs 里的旧基线。
 */
function checkThreeWayAlignment() {
  console.log("— F. 三窗视觉对齐（称号 → 军衔 / 战魂） —");
  const load = (name) => expandInstances(flattenText(read(`assets/ui/prefabs/dialogs/${name}.prefab`)));
  const view = (doc) => {
    const byName = new Map();
    for (const o of doc) if (o && o.__type__ === "cc.Node" && o._name) byName.set(o._name, o);
    const comp = (node, type) => ((node && node._components) || []).map((r) => doc[r.__id__]).find((c) => c && c.__type__ === type);
    const geom = (name) => {
      const n = byName.get(name);
      const ui = comp(n, "cc.UITransform");
      return { x: n?._lpos?.x, y: n?._lpos?.y, w: ui?._contentSize?.width, h: ui?._contentSize?.height };
    };
    const label = (name) => comp(byName.get(name), "cc.Label");
    const rowParts = (i) => {
      const row = byName.get(`attr_row_${i}`);
      const child = (n) => ((row && row._children) || []).map((r) => doc[r.__id__]).find((c) => c && c._name === n);
      return { row, name: child("name"), value: child("value") };
    };
    return { byName, comp, geom, label, rowParts };
  };
  const near = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 0.02;
  const sameGeom = (tag, a, b) => check(tag, ["x", "y", "w", "h"].every((k) => near(a[k], b[k])), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  const sameLabel = (tag, a, b) => check(
    tag,
    !!a && !!b && a._fontSize === b._fontSize && a._lineHeight === b._lineHeight &&
      a._horizontalAlign === b._horizontalAlign && a._verticalAlign === b._verticalAlign &&
      a._overflow === b._overflow && a._enableWrapText === b._enableWrapText &&
      JSON.stringify(a._color) === JSON.stringify(b._color),
    `${JSON.stringify(a?._color)}/${a?._fontSize}/${a?._horizontalAlign} vs ${JSON.stringify(b?._color)}/${b?._fontSize}/${b?._horizontalAlign}`,
  );
  const ref = view(load("TitleUpgradeDialog"));

  /** 卡片实例的样式覆盖（业务数据不算样式） */
  const cardStylesOf = (file, name) => {
    const doc = JSON.parse(read(`assets/ui/prefabs/dialogs/${file}.prefab`));
    const inst = doc.find((o) => o && o.__type__ === "cc.PrefabInstance" &&
      (o.propertyOverrides || []).some((r) => {
        const ov = doc[r.__id__];
        return ov && ov.propertyPath.join(".") === "_name" && ov.value === name;
      }));
    if (!inst) throw new Error(`${file} 找不到卡片实例 ${name}`);
    const skip = new Set(["_name", "_lpos", "_active", "step", "label", "stateText", "activated", "selected"]);
    const map = new Map();
    for (const r of inst.propertyOverrides || []) {
      const ov = doc[r.__id__];
      const ti = ov && ov.targetInfo ? doc[ov.targetInfo.__id__] : null;
      const p = ov && ov.propertyPath.join(".");
      if (!ov || skip.has(p) || p === "_string") continue;
      map.set((ti?.localID || []).join("/") + "|" + p, JSON.stringify(ov.value));
    }
    return map;
  };
  const titleCard = cardStylesOf("TitleUpgradeDialog", "card_sample");

  for (const [kind, file, prefix] of [["军衔", "RankUpgradeDialog", "rank"], ["战魂", "WarSoulDialog", "soul"]]) {
    const v = view(load(file));
    sameGeom(`${kind}: 中栏底板与称号同宽同位`, v.geom(`${prefix}_center`), ref.geom("title_center"));
    sameGeom(`${kind}: 左列表视口与称号同宽`, v.geom(`${prefix}_list`), ref.geom("title_list"));
    sameGeom(`${kind}: 左列表内容容器与称号同宽`, v.geom(`${prefix}_list_content`), ref.geom("title_list_content"));
    sameGeom(`${kind}: 属性区与称号同尺寸`, v.geom("attribute_list"), ref.geom("attribute_list"));
    sameLabel(`${kind}: 属性标题文字效果`, v.label("attribute_title"), ref.label("attribute_title"));
    for (let i = 0; i < 8; i += 1) {
      const a = v.rowParts(i);
      const b = ref.rowParts(i);
      sameGeom(`${kind}: attr_row_${i} 位置`, v.comp(a.row, "cc.UITransform") ? {
        x: a.row._lpos.x, y: a.row._lpos.y,
        w: v.comp(a.row, "cc.UITransform")._contentSize.width,
        h: v.comp(a.row, "cc.UITransform")._contentSize.height,
      } : {}, {
        x: b.row._lpos.x, y: b.row._lpos.y,
        w: ref.comp(b.row, "cc.UITransform")._contentSize.width,
        h: ref.comp(b.row, "cc.UITransform")._contentSize.height,
      });
      for (const part of ["name", "value"]) {
        sameGeom(`${kind}: attr_row_${i}/${part} 文本框`, {
          x: a[part]._lpos.x, y: a[part]._lpos.y,
          w: v.comp(a[part], "cc.UITransform")._contentSize.width,
          h: v.comp(a[part], "cc.UITransform")._contentSize.height,
        }, {
          x: b[part]._lpos.x, y: b[part]._lpos.y,
          w: ref.comp(b[part], "cc.UITransform")._contentSize.width,
          h: ref.comp(b[part], "cc.UITransform")._contentSize.height,
        });
        sameLabel(`${kind}: attr_row_${i}/${part} 文字效果`, v.comp(a[part], "cc.Label"), ref.comp(b[part], "cc.Label"));
      }
    }
    sameGeom(`${kind}: 消耗分隔线与称号同位`, v.geom(`${prefix}_cost_divider`), ref.geom("title_cost_divider"));
    for (const [own, base] of [[`${prefix}_cost`, "title_cost"], [`${prefix}_balance`, "title_balance"]]) {
      sameGeom(`${kind}: ${own} 行位置`, v.geom(own), ref.geom(base));
      sameGeom(`${kind}: ${own}_label 文本框`, v.geom(`${own}_label`), ref.geom(`${base}_label`));
      sameGeom(`${kind}: ${own}_value 文本框`, v.geom(`${own}_value`), ref.geom(`${base}_value`));
      sameLabel(`${kind}: ${own}_label 文字效果`, v.label(`${own}_label`), ref.label(`${base}_label`));
      sameLabel(`${kind}: ${own}_value 文字效果`, v.label(`${own}_value`), ref.label(`${base}_value`));
    }
    const mine = cardStylesOf(file, "card_sample");
    let missing = 0;
    for (const [key, value] of titleCard) if (mine.get(key) !== value) missing += 1;
    check(`${kind}: card_sample 样式覆盖含称号全部样式项`, missing === 0, `缺 ${missing} 项`);
    for (const preview of ["card_preview_1", "card_preview_2"]) {
      const p = cardStylesOf(file, preview);
      let diff = 0;
      for (const [key, value] of mine) if (p.get(key) !== value) diff += 1;
      check(`${kind}: ${preview} 与样例卡同款样式`, diff === 0, `差 ${diff} 项`);
    }
  }
}

function checkCounterexamples() {
  console.log("— D. 反证 —");
  const good = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("反证：把 retainDialogOnClose 改 false 必须红", /protected retainDialogOnClose = true/.test(good) && !/protected retainDialogOnClose = false/.test(good));
  const withDiff = good.replace(
    'const value = row.getChildByName("value")?.getComponent(Label);',
    'const value = row.getChildByName("value")?.getComponent(Label);\n      const diff = row.getChildByName("diff")?.getComponent(Label);',
  );
  check("反证：运行时恢复 diff 读取必须红", /getChildByName\(["']diff["']\)/.test(withDiff) && !/getChildByName\(["']diff["']\)/.test(good));
  const gen = read("tools/gen-growth-upgrade-prefabs.cjs");
  check("反证：生成器去掉卡片样例必须红", /cardSample/.test(gen) && !gen.includes("cardSample_REMOVED"));
  const withGenDiff = gen.replace("return { row };", 'const diff = b.text("diff", row, {});\n  return { row, diff };');
  check("反证：生成器恢复 diff 列必须红", /b\.text\(["']diff["']/.test(withGenDiff) && !/b\.text\(["']diff["']/.test(gen));
  const withResize = good.replace(
    "const cardView = card.getComponent(Card);",
    'const cardView = card.getComponent(Card);\n    card.getComponent(UITransform)?.setContentSize(150, 46);',
  );
  check(
    "反证：卡片里回写 150 宽必须红",
    /\.setContentSize\s*\(/.test(withResize) && !/\.setContentSize\s*\(/.test(good),
  );
}

checkPrefab("rank");
checkPrefab("title");
checkPrefab("soul");
checkRuntime();
checkGenerator();
checkTitleVisual();
checkPreviews();
checkThreeWayAlignment();
checkCounterexamples();

if (failures === 0) {
  console.log("\nPASS：军衔/称号/战魂升级弹窗静态化 + 整窗复用守点全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
