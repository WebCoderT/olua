#!/usr/bin/env node
/**
 * 全屏遮罩类弹窗 prefab 化单测（#1578 批 2a：确认框 / 死亡遮罩 / 登录公告）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用 /
 *    第一个子节点是**全屏遮罩**（这三个弹窗整块界面都在 prefab 里，不需要 editor_preview）/
 *    configs 契约（overlayDialogPrefabs）里的节点名全部在位 / 载体组件对得上
 *    （遮罩 = FillRect、面板 = VectorPlate 或三张 RoundRect、按钮 = ToneButton 且 label 已绑）
 * B. 接线：Game / Login / RoleSelector 的 @property + start 注入；三个场景 uuid == prefab meta；
 *    三个弹窗走 prefab、缺件时 console.warn + 退回旧路径；点击统一走 ToneButton.onTap
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西（空结果一律判失败）
 *
 * 说明：**不锁**配色 / 字号 / 摆位精确值 —— 外观归 prefab，编辑器里随便改（#1359 / #1517 口径）。
 * 唯一从源码读的数值是设计分辨率（`ScreenLayout.designResolution`）：遮罩必须正好盖满屏幕，
 * 那是结构而不是外观。
 *
 * 用法：node client/tools/test-overlay-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
const { isInstanceOf, overrideValue, geometry } = require("./lib/prefab-instance-assert.cjs");
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
/** 文字基础 prefab（#1676）：所有文字节点的实例都指向它 */
const TEXT_LABEL_UUID = JSON.parse(read("assets/ui/prefabs/lib/TextLabel.prefab.meta")).uuid;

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

/**
 * 从「某个嵌套实例」的 propertyOverrides 里读一个属性值（#1676）
 *
 * 文字改成 `TextLabel.prefab` 实例后，`_overflow` / `_enableWrapText` / 文案这些都在
 * override 上，Label 组件本身不在宿主 prefab 里 —— 断言必须按路径去 override 里读。
 */
const textOverride = (objs, node, path) => {
  const info = node && node._prefab ? objs[node._prefab.__id__] : null;
  const inst = info && info.instance ? objs[info.instance.__id__] : null;
  if (!inst) return undefined;
  const want = JSON.stringify(path);
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (ov && JSON.stringify(ov.propertyPath) === want) return ov.value;
  }
  return undefined;
};

/** 嵌套实例的 asset uuid（`PrefabInfo.asset.__uuid__`）；不是实例就 undefined */
const instUuidOf = (objs, node) => {
  const info = node?._prefab ? objs[node._prefab.__id__] : null;
  return info?.instance ? info.asset?.__uuid__ : undefined;
};
const libUuid = (rel) => JSON.parse(read(`assets/${rel}.meta`)).uuid;
const LIB_SCRIM = "ui/prefabs/lib/Scrim.prefab";
const LIB_PANEL = "ui/prefabs/lib/Panel.prefab";

try {
  const noticeBodySrc = read("assets/ui/components/dialogs/AnnouncementNoticeBody.ts");
  const screenLayout = read("assets/ui/utils/layout/ScreenLayout.ts");
  const game = read("assets/ui/Game.ts");
  const login = read("assets/ui/Login.ts");
  const roleSelector = read("assets/ui/RoleSelector.ts");
  const toneButtonSrc = read("assets/ui/components/common/ToneButton.ts");
  const scenes = {
    game: read("assets/scenes/Game.scene"),
    // #1815 起登录页整版静态化，#1819 起界面直接建进 Login.scene：Login 组件挂在场景 login_ui 树根
    login: read("assets/scenes/Login.scene"),
    roleSelector: read("assets/scenes/RoleSelector.scene"),
  };

  // 设计分辨率（唯一分辨率：遮罩尺寸必须等于它）
  const resolutionMatch = /export const designResolution = new Size\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(screenLayout);
  if (!resolutionMatch) throw new Error("ScreenLayout.ts 里找不到 designResolution");
  const screen = { width: Number(resolutionMatch[1]), height: Number(resolutionMatch[2]) };

  // 契约（单一真相在 configs）：`confirm: { name: "ConfirmDialog", nodes: { k: "v", ... } }`
  const contractSrc = /export const overlayDialogPrefabs = \{([\s\S]*?)\n\};/.exec(noticeBodySrc);
  if (!contractSrc) throw new Error("AnnouncementNoticeBody.ts 缺 overlayDialogPrefabs 契约");
  const groups = {};
  for (const m of contractSrc[1].matchAll(/\n  (confirm|death|notice): \{\n    name: "([^"]+)",\n    nodes: \{([\s\S]*?)\n    \},\n  \},/g)) {
    groups[m[1]] = { name: m[2], nodes: Object.fromEntries([...m[3].matchAll(/(\w+): "([^"]+)"/g)].map(([_, k, v]) => [k, JSON.parse(`"${v}"`)])) };
  }
  check("契约三组齐全", ["confirm", "death", "notice"].every((k) => !!groups[k]), `拿到 ${Object.keys(groups).join("/")}`);
  check(
    "契约节点键齐全",
    ["mask", "panel", "title"].every((k) => k in (groups.confirm?.nodes ?? {})) &&
      ["mask", "panel", "base", "band", "border", "title", "subtitle"].every((k) => k in (groups.death?.nodes ?? {})) &&
      ["mask", "panel", "list", "item", "itemTitle", "itemMeta", "itemBody", "confirm"].every((k) => k in (groups.notice?.nodes ?? {})),
  );

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    roundRect: compressUuid(JSON.parse(read("assets/ui/components/common/RoundRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    confirmBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/ConfirmDialogBody.ts.meta")).uuid),
    deathBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DeathDialogBody.ts.meta")).uuid),
    noticeBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/AnnouncementNoticeBody.ts.meta")).uuid),
  };

  /** Body 的 @property 契约（组件 API 的一部分，测试自己登记，不从源码抽） */
  const BODY_REFS = {
    confirm: ["mask", "panel", "titleNode", "messageNode", "closeButtonNode", "confirmButtonNode", "cancelButtonNode"],
    death: ["mask", "panel", "titleNode", "subtitleNode", "reviveInPlaceButtonNode", "reviveSafeButtonNode"],
    notice: ["mask", "panel", "titleNode", "listSlot", "itemTemplate", "confirmButtonNode"],
  };
  const BODY_TYPES = { confirm: TYPES.confirmBody, death: TYPES.deathBody, notice: TYPES.noticeBody };
  /** 指向**文字实例根节点**的引用字段（#1676：文字统一是 `TextLabel.prefab` 实例，Body 按节点引用） */
  const TEXT_REFS = {
    confirm: ["titleNode", "messageNode"],
    death: ["titleNode", "subtitleNode"],
    notice: ["titleNode"],
  };
  /** Body 的按钮引用 → 契约里的节点键（两边的命名口径不同：Body 用字段名，契约用节点短名） */
  const BUTTON_REFS = {
    confirm: { closeButtonNode: "close", confirmButtonNode: "ok", cancelButtonNode: "cancel" },
    death: { reviveInPlaceButtonNode: "reviveInPlace", reviveSafeButtonNode: "reviveSafe" },
    notice: { confirmButtonNode: "confirm" },
  };

  for (const key of ["confirm", "death", "notice"]) {
    const group = groups[key];
    if (!group) continue;
    console.log(`\n— A. ${group.name} 结构 —`);
    const objs = flattenText(read(`assets/ui/prefabs/dialogs/${group.name}.prefab`));
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${group.name}.prefab.meta`));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
    const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]);
    const root = byName(group.name);

    check("根节点存在且无父、名字 = 契约", !!root && !root._parent, `根是 ${root?._name}`);
    check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
    check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));
    // 嵌套实例的 PrefabInfo.root 指向**实例根**（stub），不是 prefab 根 —— 只有非实例的那些才指向根
    check(
      "全部 PrefabInfo.root 指向根节点（嵌套实例的指向实例根）",
      objs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance).every((o) => o.root.__id__ === objs.indexOf(root)) &&
        objs.filter((o) => o.__type__ === "cc.PrefabInfo" && o.instance).every((o) => typeof o.root.__id__ === "number"),
    );

    let dangling = 0;
    for (const o of objs) {
      for (const [k, v] of Object.entries(o ?? {})) {
        if (!v || typeof v !== "object") continue;
        // 数组元素可能是字符串（`cc.TargetInfo.localID` 是 fileId 字符串数组），先判类型再查 `__id__`
        if (Array.isArray(v)) v.forEach((r) => { if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= objs.length)) dangling += 1; });
        else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
      }
    }
    check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

    // #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好一个宿主
    const indegree = {};
    for (const [idx, o] of objs.entries()) {
      // flattenText 展开出来的文字节点来自 TextLabel.prefab，PrefabInfo 在那边，这里跳过
      if (o.__textInstanceOf) continue;
      if (o.__type__ === "cc.Node") {
        check(`节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o));
        const info = o._prefab && objs[o._prefab.__id__];
        check(`节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId && !!info.root && !!info.asset);
        if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
      } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o) {
        check(`组件 ${o.__type__} 无 _prefab`, !("_prefab" in o));
        const info = o.__prefab && objs[o.__prefab.__id__];
        check(`组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
        if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
      }
    }
    for (const [idx, o] of objs.entries()) {
      if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
        // 嵌套实例（含 #1676 展开后的文字实例）的 PrefabInfo 归属由 cc.PrefabInstance 表达，
        // 节点上的 _prefab 在展开后已清掉 —— 这类 Info 不参与「唯一宿主」统计
        if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
        check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
      }
    }

    // 第一个子节点 = 全屏遮罩（这三个弹窗整块界面都在 prefab 里，没有 editor_preview）
    const rootChildren = childrenOf(root);
    check("第一个子节点是遮罩", rootChildren[0]?._name === group.nodes.mask, `实际是 ${rootChildren[0]?._name}`);
    check("不该有 editor_preview（会与真界面叠两层）", !byName("editor_preview"));
    const mask = byName(group.nodes.mask);
    // #1795：遮罩是 `lib/Scrim.prefab` 的实例 —— 半透明色与 FillRect 载体只有那一份，
    // 每份弹窗只 override 尺寸（旧形态是每个生成器各画一遍 fillRect）
    check("遮罩是 lib/Scrim.prefab 的实例（颜色与载体只有一份）", instUuidOf(objs, mask) === libUuid(LIB_SCRIM), `${instUuidOf(objs, mask)}`);
    const maskSize = textOverride(objs, mask, ["_contentSize"]);
    check(
      "遮罩尺寸 override = 设计分辨率",
      maskSize?.width === screen.width && maskSize?.height === screen.height,
      `遮罩 ${maskSize?.width}×${maskSize?.height} / 屏幕 ${screen.width}×${screen.height}`,
    );

    // 契约节点全部在位 + 面板载体
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 system.ts");
    }
    const panel = byName(group.nodes.panel);
    check("面板是根的直属子节点", panel?._parent?.__id__ === objs.indexOf(root));
    if (key === "death") {
      // 死亡面板 = 深底 + 上半亮带 + 描边 三层（绘制顺序 = 子节点顺序）
      const layerNames = childrenOf(panel).slice(0, 3).map((n) => n._name);
      check("死亡面板三层顺序 = 底 → 带 → 描边", layerNames.join(",") === [group.nodes.base, group.nodes.band, group.nodes.border].join(","), layerNames.join(","));
      check("死亡面板三层都是 RoundPlate 实例", [group.nodes.base, group.nodes.band, group.nodes.border].every((n) => isInstanceOf(objs, byName(n), "RoundPlate")));
      check("描边层只描边（填充透明）", (() => {
        const border = byName(group.nodes.border);
        return overrideValue(objs, border, "fillColor")?.a === 0 && overrideValue(objs, border, "lineWidth") > 0;
      })());
    } else if (key === "confirm") {
      // #1795：确认框的面板是 `lib/Panel.prefab` 的实例（圆角 / 描边 / 铆钉只有一份）
      check("面板是 lib/Panel.prefab 的实例", instUuidOf(objs, panel) === libUuid(LIB_PANEL), `${instUuidOf(objs, panel)}`);
      const panelSize = textOverride(objs, panel, ["_contentSize"]);
      check("面板尺寸 override = configs 的 420×210", panelSize?.width === 420 && panelSize?.height === 210, `${panelSize?.width}×${panelSize?.height}`);
    } else {
      check("面板是 lib/Panel.prefab 实例", isInstanceOf(objs, panel, "Panel"));
      check("面板尺寸 override = configs 的 600×460（稿 10 `.notice`）", (() => {
        const g = geometry(objs, panel);
        return g.width === 600 && g.height === 460;
      })());
    }

    // 按钮：都是 ToneButton 组件，且 label 指向自己的文案 Label
    for (const [field, contractKey] of Object.entries(BUTTON_REFS[key])) {
      const nodeName = group.nodes[contractKey];
      const button = byName(nodeName);
      // #1689：按钮是 `lib/ToneButton.prefab` 的实例，组件与文字子件都在实例内部
      const tone = buttonPropsOf(objs, button);
      check(`按钮 ${nodeName} 是 lib/ToneButton.prefab 实例（不许再手搓一份）`, tone.isInstance);
      check(`按钮 ${nodeName} 档位 = primary（统一 PrimaryButton，无 tone override）`, tone.tone === "primary", `${tone.tone}`);
      check(`按钮 ${nodeName} 的文案 override 在位`, !!tone.text, `${tone.text}`);
    }

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyComp = objs.find((o) => o.__type__ === BODY_TYPES[key]);
    check(`${group.name} 有 Body 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS[key].every((f) => bodyComp[f] && typeof bodyComp[f].__id__ === "number");
    check("Body @property 全绑", refsComplete, BODY_REFS[key].filter((f) => !bodyComp?.[f]).join(","));
    // 引用缺一个就别继续按 id 取对象 —— 一处缺失报一条，不要拿异常把后面的断言全吞掉
    if (bodyComp && refsComplete) {
      for (const f of TEXT_REFS[key]) {
        const node = objs[bodyComp[f].__id__];
        // flattenText 会把文字实例展开成实体节点，并打上 __textInstanceOf 标记
        check(`Body.${f} 指向 TextLabel 实例根节点`, !!node && node.__textInstanceOf === TEXT_LABEL_UUID);
      }
      // #1689：按钮是 lib 实例，@property 只能指节点（组件在实例内部，宿主引不到）
      for (const f of Object.keys(BUTTON_REFS[key])) {
        check(`Body.${f} 指向 ToneButton 实例`, buttonPropsOf(objs, objs[bodyComp[f].__id__]).isInstance);
      }
      check("Body.mask 指向遮罩节点", objs[bodyComp.mask.__id__] === mask);
      check("Body.panel 指向面板节点", objs[bodyComp.panel.__id__] === panel);
    }

    // 公告列表：槽位 + 条目模板（inactive、纵向 Layout 按内容撑高、三段 Label 换行）
    if (key === "notice") {
      const item = byName(group.nodes.item);
      check("条目模板 inactive", item?._active === false);
      const layout = compsOf(item).find((c) => c.__type__ === "cc.Layout");
      check("条目模板是纵向 Layout", !!layout && layout._layoutType === 2);
      check("条目模板按内容撑高（CONTAINER）", layout?._resizeMode === 1);
      const itemChildren = childrenOf(item).map((n) => n._name);
      check(
        "条目模板三段文案齐全",
        [group.nodes.itemTitle, group.nodes.itemMeta, group.nodes.itemBody].every((n) => itemChildren.includes(n)),
        itemChildren.join(","),
      );
      for (const n of [group.nodes.itemTitle, group.nodes.itemMeta, group.nodes.itemBody]) {
        const node = byName(n);
        // flattenText 已把实例展开成实体 Label（值来自 override），直接读组件即可
        const label = compsOf(node).find((c) => c.__type__ === "cc.Label");
        check(`${n} 是 TextLabel 实例`, node?.__textInstanceOf === TEXT_LABEL_UUID, `${node?.__textInstanceOf}`);
        check(`${n} 换行 + 高度自适应`, label?._overflow === 3 && label?._enableWrapText === true);
      }
      check("列表槽位是面板的直属子节点", byName(group.nodes.list)?._parent?.__id__ === objs.indexOf(panel));
    }

    // 场景 / prefab 绑定：uuid == meta（公告的注入点随 #1815/#1819 静态化进了 Login.scene）
    const fieldOf = key === "confirm" ? "confirmDialogPrefab" : key === "death" ? "deathDialogPrefab" : "announcementNoticePrefab";
    const sceneText = key === "notice" ? scenes.login : scenes.game;
    const sceneName = key === "notice" ? "Login.scene" : "Game.scene";
    const sceneMatch = new RegExp(`"${fieldOf}": \\{\\s*\\n?\\s*"__uuid__": "([0-9a-f-]+)"`).exec(sceneText);
    check(`${sceneName} 绑定 ${fieldOf}`, !!sceneMatch, `${sceneName} 里没绑`);
    if (sceneMatch) check(`绑定 uuid == ${group.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  check("Game 有 confirmDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*confirmDialogPrefab/.test(game));
  check("Game 有 deathDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*deathDialogPrefab/.test(game));
  check("Game start 注入 ConfirmDialogBody", /ConfirmDialogBody\.setPrefab\(this\.confirmDialogPrefab\)/.test(game));
  check("Game start 注入 DeathDialogBody", /DeathDialogBody\.setPrefab\(this\.deathDialogPrefab\)/.test(game));
  check("Login 有 announcementNoticePrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*announcementNoticePrefab/.test(login));
  check("Login start 注入 AnnouncementNoticeBody", /AnnouncementNoticeBody\.setPrefab\(this\.announcementNoticePrefab\)/.test(login));
  check("RoleSelector 有 confirmDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*confirmDialogPrefab/.test(roleSelector));
  check("RoleSelector start 注入 ConfirmDialogBody", /ConfirmDialogBody\.setPrefab\(this\.confirmDialogPrefab\)/.test(roleSelector));
  // 确认框在选角页也用：RoleSelector.scene 必须绑定同一份 prefab
  const rsMatch = /"confirmDialogPrefab": \{\s*\n\s*"__uuid__": "([0-9a-f-]+)"/.exec(scenes.roleSelector);
  check("RoleSelector.scene 绑定 confirmDialogPrefab", !!rsMatch);
  if (rsMatch) check("RoleSelector 与 Game 绑的是同一份确认框 prefab", rsMatch[1] === JSON.parse(read("assets/ui/prefabs/dialogs/ConfirmDialog.prefab.meta")).uuid);

  const dialogSources = {
    confirm: read("assets/ui/components/dialogs/ConfirmDialog.ts"),
    death: read("assets/ui/components/dialogs/DeathDialog.ts"),
    notice: read("assets/ui/components/dialogs/AnnouncementNoticeDialog.ts"),
  };
  for (const [key, src] of Object.entries(dialogSources)) {
    const getter = key === "confirm" ? "ConfirmDialogBody" : key === "death" ? "DeathDialogBody" : "AnnouncementNoticeBody";
    check(`${key}：取 prefab 走 Body.getPrefab`, new RegExp(`${getter}\\.getPrefab\\(\\)`).test(src));
    check(`${key}：实例化 prefab`, /instantiate\(prefab\)/.test(src));
    if (key === "notice") {
      // 公告提醒不在批 2 范围（createLegacy 仍是唯一降级），保留原断言
      check(`${key}：缺件 console.warn 后降级`, /console\.warn\("/.test(src));
    } else {
      check(`${key}：缺件 fail fast`, /throw new Error\([\s\S]*fail fast/.test(src));
    }
  }
  check("确认框缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.confirm) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.confirm));
  check("死亡弹窗缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.death) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.death));
  check("公告提醒保留旧路径 createLegacy", /private createLegacy\(views: AnnouncementView\[\]\): Node/.test(dialogSources.notice));

  check("ToneButton 提供 onTap（prefab 按钮的点击入口）", /public onTap\(handler: \(\) => void, target\?: unknown\): void/.test(toneButtonSrc));
  check("onTap 里显式补鼠标通道拦截", /onTap[\s\S]{0,200}blockClickThrough\(this\.node\)/.test(toneButtonSrc));
  check("三个弹窗的按钮都走 onTap", Object.values(dialogSources).every((src) => /\.onTap\(/.test(src)));
  check("公告条目按模板克隆（不手搭节点）", /cloneItem\(/.test(dialogSources.notice) && /setItemTexts\(/.test(dialogSources.notice));

  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");

  const confirmObjs = JSON.parse(read("assets/ui/prefabs/dialogs/ConfirmDialog.prefab"));
  check("反证：不存在的节点名拿不到", !confirmObjs.some((o) => o.__type__ === "cc.Node" && o._name === "不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !confirmObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in (groups.confirm?.nodes ?? {})));
  check("反证：错 uuid 的 meta 与场景对不上", "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/DeathDialog.prefab.meta")).uuid);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：三个全屏遮罩弹窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
