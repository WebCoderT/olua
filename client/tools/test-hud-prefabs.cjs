#!/usr/bin/env node
/**
 * HUD prefab 化第二批单测（#1361：小地图 / 底部栏 / 聊天窗 / 消息记录）
 *
 * A. prefab 结构：四个 prefab 节点契约齐全、VectorPlate 组件在位、引用完整；
 *    —— 注意**不锁**颜色/字号/位置精确值：外观归 prefab，编辑器里随便改（#1359 口径）
 * B. 接线：Game 四个 @property + 场景 uuid == prefab meta；代码不再自定位/自配色
 *    （根位置与子组件摆位全部由 prefab 承载，配置里不留死字段）
 */
const { flattenText, isTextNode } = require("./lib/prefab-text-assert.cjs");
// #1795：小地图 / 消息记录的 Sprite 类静态件换成 lib 实例后，先展开再按实体节点断言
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

/**
 * #1391 接线契约（泛化，DialogFoot 两次实测教训）：节点必有 PrefabInfo（_prefab）、
 * 组件必有 CompPrefabInfo（__prefab）、节点不得带 __prefab / 组件不得带 _prefab、
 * children 只指节点 / components 只指组件 / 组件 node 指回节点（三向一致性）、
 * 每个 Info 恰好被一个宿主引用（入度 = 1）、引用不越界。
 * 漏接线编辑器里看不出问题，一运行 instantiate 就崩 isChildOf。
 */
const assertPrefabWiring = (objs, label) => {
  // 传进来的可能是 flattenText 展开后的视图（文字节点的 Info 在 TextLabel.prefab 里）
  const flattened = objs.some((o) => o && o.__textInstanceOf);
  let bad = 0;
  for (const o of objs) {
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= objs.length)) bad++;
      Object.keys(v).forEach((k) => walk(v[k]));
    };
    walk(o);
  }
  check(`${label} 引用完整`, bad === 0, `非法引用 ${bad} 处`);
  const indegree = {};
  for (const [idx, o] of objs.entries()) {
    if (o.__textInstanceOf) continue;
    if (o.__type__ === "cc.Node") {
      check(`${label} 节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o));
      const info = o._prefab && objs[o._prefab.__id__];
      check(`${label} 节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId);
      for (const c of o._children || []) check(`${label} children[${c.__id__}] 指向节点`, objs[c.__id__] && objs[c.__id__].__type__ === "cc.Node");
      for (const c of o._components || []) check(`${label} components[${c.__id__}] 指向组件`, objs[c.__id__] && objs[c.__id__].__type__ !== "cc.Node" && "node" in objs[c.__id__]);
      if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
    } else if (o.__type__ !== "cc.Prefab" && "node" in o) {
      check(`${label} 组件 ${o.__type__}[${idx}] 无 _prefab`, !("_prefab" in o));
      check(`${label} 组件 ${o.__type__}[${idx}] node 指向节点`, o.node && objs[o.node.__id__] && objs[o.node.__id__].__type__ === "cc.Node");
      const info = o.__prefab && objs[o.__prefab.__id__];
      check(`${label} 组件 ${o.__type__}[${idx}] 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
      if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
    }
  }
  for (const [idx, o] of objs.entries()) {
    if (flattened && o.__type__ === "cc.PrefabInfo" && o.instance) continue;
    if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
      check(`${label} ${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用（必须恰好 1 个）`);
    }
  }
};

// VectorPlate.ts 的压缩 uuid（脚本组件在 prefab 里的 __type__）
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

try {
  const hud = read("assets/configs/hud.ts");
  const vectorPlateType = compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid);
  const mapEntryButtonType = compressUuid(JSON.parse(read("assets/ui/components/hud/MapEntryButton.ts.meta")).uuid);
  const sceneText = read("assets/scenes/Game.scene");
  const game = read("assets/ui/Game.ts");

  // 契约节点名从 hud.ts 解析（单一真相，测试不手抄节点名）
  const contractOf = (name) => {
    const m = new RegExp(`export const ${name} = \\{[\\s\\S]*?nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(hud);
    if (!m) throw new Error(`hud.ts 缺 ${name} 契约`);
    const entries = [...m[1].matchAll(/(\w+): ("[^"]+"|\[[^\]]*\])/g)];
    return Object.fromEntries(entries.map(([_, k, v]) => [k, JSON.parse(v.replace(/'/g, '"'))]));
  };
  const contracts = {
    smallMapPrefab: contractOf("smallMapPrefab"),
    bottomBarPrefab: contractOf("bottomBarPrefab"),
    chatBoxPrefab: contractOf("chatBoxPrefab"),
    messageLogPrefab: contractOf("messageLogPrefab"),
  };

  // #1471：契约值支持「相对根的多段路径」（含 "/" 按路径逐段下走）；不带 "/" 的仍是全局节点名
  const resolvePath = (objs, path) => {
    if (!path.includes("/")) return objs.find((o) => o.__type__ === "cc.Node" && o._name === path) ?? null;
    let cur = objs.find((o) => o.__type__ === "cc.Node" && !o._parent);
    for (const seg of path.split("/")) {
      if (!cur) return null;
      const childIds = (cur._children ?? []).map((c) => c.__id__);
      cur = childIds.map((id) => objs[id]).find((o) => o && o._name === seg) ?? null;
    }
    return cur;
  };

  const PREFABS = [
    ["SmallMap", contracts.smallMapPrefab],
    ["BottomBar", contracts.bottomBarPrefab],
    ["ChatBox", contracts.chatBoxPrefab],
    ["MessageLog", contracts.messageLogPrefab],
  ];

  // ── A. prefab 结构 ──
  for (const [name, contract] of PREFABS) {
    const objs = expandInstances(flattenText(read(`assets/ui/prefabs/hud/${name}.prefab`)));
    const meta = JSON.parse(read(`assets/ui/prefabs/hud/${name}.prefab.meta`));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    check(`${name} 有根节点`, !!byName(name) && !byName(name)._parent);
    // 引用完整性
    let bad = 0;
    for (const o of objs) {
      const walk = (v) => {
        if (!v || typeof v !== "object") return;
        if (Array.isArray(v)) return v.forEach(walk);
        if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= objs.length)) bad++;
        Object.keys(v).forEach((k) => walk(v[k]));
      };
      walk(o);
    }
    check(`${name} 引用完整`, bad === 0, `非法引用 ${bad} 处`);
    // 契约节点齐全（数组值逐项；对象值取字符串；#1471 起支持多段路径）
    const flatten = (v) => (Array.isArray(v) ? v : [v]);
    for (const [key, value] of Object.entries(contract)) {
      for (const p of flatten(value)) {
        check(`${name} 缺契约节点 ${key}="${p}"`, !!resolvePath(objs, p));
      }
    }
    // 场景注入：ChatBox 仍走 @property(Prefab) uuid（弹窗按需实例化，#1361）；
    // SmallMap / BottomBar / MessageLog #1829 起实例直接住在 Game.scene —— 断言 Game 组件的
    // <field>Node 指向 hud/<Name>.prefab 的实例根（PrefabInfo.asset == prefab meta uuid）
    const sceneObjs = JSON.parse(sceneText);
    if (name === "ChatBox") {
      const field = "chatBoxPrefab";
      const sceneUuid = new RegExp(`"${field}"\\s*:\\s*\\{\\s*"__uuid__"\\s*:\\s*"([0-9a-f-]+)"`).exec(sceneText);
      check(`Game.scene 注入 ${field}`, !!sceneUuid);
      check(`${field} 场景 uuid == prefab meta uuid`, !!sceneUuid && sceneUuid[1] === meta.uuid,
        sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);
    } else {
      const field = `${name.charAt(0).toLowerCase() + name.slice(1)}Node`;
      const comp = sceneObjs.find((o) => o && typeof o[field]?.__id__ === "number");
      check(`Game.scene 注入 ${field}`, !!comp);
      const stub = comp && sceneObjs[comp[field].__id__];
      const info = stub && stub._prefab ? sceneObjs[stub._prefab.__id__] : null;
      check(`${field} 指向 ${name}.prefab 实例根`, !!info && info.asset?.__uuid__ === meta.uuid,
        info && `asset=${info.asset?.__uuid__} meta=${meta.uuid}`);
    }
  }

  // ChatBox/Box 仍是可序列化的 VectorPlate 面板（弹窗，不在常驻 HUD 换板范围）
  {
    const objs = expandInstances(flattenText(read("assets/ui/prefabs/hud/ChatBox.prefab")));
    const target = objs.find((o) => o.__type__ === "cc.Node" && o._name === "Box");
    const hasVp = target && target._components.some((c) => objs[c.__id__].__type__ === vectorPlateType);
    check("ChatBox/Box 挂 VectorPlate（面板外观可编辑器改）", !!hasVp);
  }
  // 常驻 HUD 右上角小地图 / 右下角消息记录底板 = 左上角信息栏同款半透明黑板：
  // VectorPlate 的渐变采样恒 alpha=255 画不出半透明，故换成静态 Sprite（surface.glass）。
  // 展开实例后带 cc.Sprite、颜色 = rgba(25,18,9,219)、绑定 npc-solid 白图；不得再有 VectorPlate。
  for (const [file, node] of [["SmallMap", "Panel"], ["MessageLog", "Plate"]]) {
    const objs = expandInstances(flattenText(read(`assets/ui/prefabs/hud/${file}.prefab`)));
    const target = objs.find((o) => o.__type__ === "cc.Node" && o._name === node);
    const sprite = target && target._components.map((c) => objs[c.__id__]).find((o) => o && o.__type__ === "cc.Sprite");
    const glass = sprite && sprite._color;
    check(`${file}/${node} 为半透明黑板（Sprite + surface.glass）`,
      !!sprite && !!glass && glass.r === 25 && glass.g === 18 && glass.b === 9 && glass.a === 219,
      glass ? `rgba(${glass.r},${glass.g},${glass.b},${glass.a})` : "无 Sprite");
    check(`${file}/${node} 底板不再挂 VectorPlate（渐变画不出半透明）`,
      !target || !target._components.some((c) => objs[c.__id__] && objs[c.__id__].__type__ === vectorPlateType));
    const frame = sprite && sprite._spriteFrame && sprite._spriteFrame.__uuid__;
    check(`${file}/${node} 底板绑定 npc-solid 白图`, !!frame && frame.startsWith("3c6f7b8e-4d21-4f9a-9c30-8b5e2a1d7f44"), frame ?? "无图");
  }

  // ── A2. #1471/#1475：SmallMap 内容区静态层在 prefab（编辑器所见即运行时所得；用户版四层装饰件已删）──
  {
    // #1795：底图 / 网格 / 面板都已是 lib 实例，展开成实体节点后才能读 spriteFrame / UIOpacity
    const smObjs = expandInstances(flattenText(read("assets/ui/prefabs/hud/SmallMap.prefab")));
    const smPaths = contracts.smallMapPrefab; // 契约本体就是 nodes 映射
    // 视口下三个动态层按运行时同构顺序排列（底图 → 网格 → 路线层）
    const viewNode = resolvePath(smObjs, smPaths.view);
    const viewChildNames = (viewNode?._children ?? []).map((c) => smObjs[c.__id__]?._name);
    check(
      "SmallMap/small_map_view 子层顺序 = 底图/网格/路线",
      JSON.stringify(viewChildNames) === JSON.stringify([
        "small_map_image", "small_map_grid", "small_map_route",
      ]),
      JSON.stringify(viewChildNames),
    );
    // #1475：用户删掉的四个装饰层不得回流（prefab 为唯一来源，代码不在运行时加回来）
    for (const gone of ["small_map_placeholder", "small_map_scrim", "small_map_view_frame", "small_map_vignette"]) {
      check(`SmallMap 已删装饰层不回流：${gone}`, !smObjs.some((o) => o.__type__ === "cc.Node" && o._name === gone));
    }
    // 两张静态层的 Sprite 都绑了真实纹理（uuid 必须能在对应 .meta 里找到 —— 断链 = 编辑器里丢图）
    const frameOf = (path) => {
      const node = resolvePath(smObjs, path);
      const comp = node && node._components.map((c) => smObjs[c.__id__]).find((o) => o.__type__ === "cc.Sprite");
      return comp && comp._spriteFrame && comp._spriteFrame.__uuid__;
    };
    for (const [key, metaName] of [
      [smPaths.image, "smallmap-placeholder.jpg"],
      [smPaths.grid, "smallmap-grid.png"],
    ]) {
      const meta = JSON.parse(read(`assets/ui/prefabs/hud/${metaName}.meta`));
      const uuid = frameOf(key);
      check(`SmallMap ${metaName} spriteFrame 绑定正确`, !!uuid && `${meta.uuid}@f9941` === uuid, uuid ?? "无 spriteFrame");
    }
    // 底图节点带 UIOpacity（压暗 0.5）
    const imageNode = resolvePath(smObjs, smPaths.image);
    check("SmallMap small_map_image 带 UIOpacity", !!imageNode && imageNode._components.some((c) => smObjs[c.__id__].__type__ === "cc.UIOpacity"));
    // 坐标点层直挂 MapViewAnchor（不在视口内：Mask 不裁点位，点位永远盖在底图上）
    const dotsNode = resolvePath(smObjs, smPaths.dots);
    const dotsParent = dotsNode && smObjs[dotsNode._parent.__id__];
    check("SmallMap small_map_dots 直挂 MapViewAnchor", !!dotsParent && dotsParent._name === "MapViewAnchor");
  }

  // #1363：BottomBar 的静态视觉在 prefab —— BackdropAnchor 是常驻 HUD 半透明黑板、Vsep0/Vsep1 挂 VerticalRule
  const verticalRuleType = compressUuid(JSON.parse(read("assets/ui/components/common/VerticalRule.ts.meta")).uuid);
  const bottomBarObjs = expandInstances(JSON.parse(read("assets/ui/prefabs/hud/BottomBar.prefab")));
  for (const [node, type, label] of [
    ["Vsep0", verticalRuleType, "VerticalRule"],
    ["Vsep1", verticalRuleType, "VerticalRule"],
  ]) {
    const target = bottomBarObjs.find((o) => o.__type__ === "cc.Node" && o._name === node);
    const has = target && target._components.some((c) => bottomBarObjs[c.__id__] && bottomBarObjs[c.__id__].__type__ === type);
    check(`BottomBar/${node} 挂 ${label}（prefab 所见即运行时所得）`, !!has);
  }
  // 常驻 HUD 背景统一为左上角信息栏同款半透明黑板（SpriteSlot + surface.glass）：
  // BackdropAnchor 排在 index 0（最底层），展开实例后带 cc.Sprite，颜色 = rgba(25,18,9,219)。
  const backdropNode = bottomBarObjs.find((o) => o.__type__ === "cc.Node" && o._name === "BackdropAnchor");
  const backdropSprite = backdropNode && backdropNode._components
    .map((c) => bottomBarObjs[c.__id__]).find((o) => o && o.__type__ === "cc.Sprite");
  const glass = backdropSprite && backdropSprite._color;
  check("BottomBar/BackdropAnchor 为半透明黑板（SpriteSlot + surface.glass）",
    !!backdropSprite && !!glass && glass.r === 25 && glass.g === 18 && glass.b === 9 && glass.a === 219,
    glass ? `rgba(${glass.r},${glass.g},${glass.b},${glass.a})` : "无 Sprite");
  // SpriteSlot.prefab 默认 spriteFrame=null；不绑白图的 Sprite 不渲染 → 底板透明（本轮实测根因）
  const backdropFrame = backdropSprite && backdropSprite._spriteFrame && backdropSprite._spriteFrame.__uuid__;
  check("BottomBar/BackdropAnchor 绑 npc-solid 白图（无 frame 则 Sprite 不渲染）",
    typeof backdropFrame === "string" && backdropFrame.startsWith("3c6f7b8e-"),
    backdropFrame || "无 frame");
  check("BottomBar/BackdropAnchor 是根节点首个子节点（压在最底层）",
    (() => {
      const root = bottomBarObjs.find((o) => o.__type__ === "cc.Node" && !o._parent);
      return !!root && !!root._children.length && bottomBarObjs[root._children[0].__id__]?._name === "BackdropAnchor";
    })());
  const verticalRuleSrc = read("assets/ui/components/common/VerticalRule.ts");
  check("VerticalRule 外观 @property 化 + 编辑器可见",
    /public fadeRange/.test(verticalRuleSrc) && /executeInEditMode/.test(verticalRuleSrc));

  // VectorPlate 是可序列化的属性组件 + 编辑器可见
  const vp = read("assets/ui/components/common/VectorPlate.ts");
  check("VectorPlate 全外观 @property 化", /@property\n  public fillColor/.test(vp) && /@property\n  public showRivet/.test(vp));
  check("VectorPlate executeInEditMode（编辑器里可见）", /executeInEditMode/.test(vp));

  // ── A2. #1407 rail 入口单按钮 prefab（MapEntryButton，口径同 #1387） ──
  {
    const labelPathM = /export const mapEntryButton = \{[\s\S]*?labelNode: ("[^"]+")/.exec(hud);
    check("hud.ts 有 mapEntryButton 契约", !!labelPathM);
    const labelPath = labelPathM ? JSON.parse(labelPathM[1]) : "";

    const objs = JSON.parse(read("assets/ui/prefabs/hud/MapEntryButton.prefab"));
    const meta = JSON.parse(read("assets/ui/prefabs/hud/MapEntryButton.prefab.meta"));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    check("MapEntryButton 有根节点", !!byName("MapEntryButton") && !byName("MapEntryButton")._parent);
    check(`MapEntryButton 文字节点 ${labelPath} 在位`, !!byName(labelPath));
    const types = objs.map((o) => o.__type__);
    check("MapEntryButton 底板组件在位", types.includes(mapEntryButtonType), "外观组件缺失（prefab 改脚本 uuid 要同步 meta）");
    // #1676：文案是 TextLabel.prefab 的实例（Label 在目标 prefab 里，宿主只有占位节点）
    check("MapEntryButton 文字节点是 TextLabel 实例", isTextNode(objs, byName(labelPath)));
    check("MapEntryButton 有 cc.Graphics", types.includes("cc.Graphics"));
    assertPrefabWiring(objs, "MapEntryButton");
    // 外观组件 executeInEditMode（编辑器里底板可见，prefab 所见即运行时所得）
    const compSrc = read("assets/ui/components/hud/MapEntryButton.ts");
    check("MapEntryButton 外观 @property 化 + 编辑器可见",
      /@property\n  public fillColor/.test(compSrc) && /executeInEditMode/.test(compSrc));
    // 场景注入 uuid == prefab meta uuid
    const sceneUuid = /"mapEntryButtonPrefab"\s*:\s*\{\s*"__uuid__"\s*:\s*"([0-9a-f-]+)"/.exec(sceneText);
    check("Game.scene 注入 mapEntryButtonPrefab", !!sceneUuid);
    check("mapEntryButtonPrefab 场景 uuid == prefab meta uuid", !!sceneUuid && sceneUuid[1] === meta.uuid,
      sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);
  }

  // ── A3. #1416 聊天窗元素内容 prefab 化：ChatBox 扩展结构 + ChatMessageRow 新 prefab ──
  {
    const chatBox = JSON.parse(read("assets/ui/prefabs/hud/ChatBox.prefab"));
    assertPrefabWiring(chatBox, "ChatBox");
    const chatNodes = chatBox.filter((o) => o.__type__ === "cc.Node");
    const chatByName = (n) => chatNodes.find((x) => x._name === n);
    // #1391 系教训：手写/扩展 prefab 必须过三向接线断言（ChatBox 里全是裸 Graphics + Label 静态件）
    for (const p of ["MessageAnchor", "Chip", "InputFrame", "SendButton", "BackButton", "TabWorld", "TabMap", "TabGuild", "TabPrivate"]) {
      check(`ChatBox 缺内容节点 ${p}`, !!chatByName(p));
    }
    check("ChatBox BackButton 默认隐藏（私聊会话态才显示）", chatByName("BackButton")._active === false);
    // 稿 14-chat：356×302 常驻窗（无开关/无遮罩/无收起键）
    const utOf = (n) => {
      const node = chatByName(n);
      const ut = (node?._components ?? []).map((r) => chatBox[r.__id__]).find((c) => c.__type__ === "cc.UITransform");
      return ut?._contentSize;
    };
    check("ChatBox 根尺寸 = 稿 356×302", (() => {
      const ut = utOf("ChatBox");
      return ut?.width === 356 && ut?.height === 302;
    })(), JSON.stringify(utOf("ChatBox")));
    check("TabPrivate 67×22（装下未读角标），其余 44×22", utOf("TabPrivate")?.width === 67 && utOf("TabWorld")?.width === 44);
    check("Chip 与 BackButton 同槽位互换显隐（−146,−127）", (() => {
      const chip = chatByName("Chip")._lpos;
      const back = chatByName("BackButton")._lpos;
      return chip.x === -146 && chip.y === -127 && back.x === -146 && back.y === -127;
    })());
    // #1853 清屏功能整体删除：prefab 无节点/无文案、契约不登记（反证）
    check("ChatBox 不再有 ClearButton 节点", !chatByName("ClearButton"));
    check("ChatBox prefab 无「清屏」文案", !JSON.stringify(chatBox).includes("清屏"));
    check("hud.ts 不再登记 clearButton 契约", !/clearButton\s*:/.test(hud));
    for (const p of ["Chip", "SendButton", "TabWorld"]) {
      const labelNode = chatByName(p)._children.map((c) => chatBox[c.__id__]).find((o) => o._name === "Label");
      check(`ChatBox ${p} 带文字子节点`, !!labelNode);
    }
    const tabsAnchorId = chatByName("TabsAnchor") && chatBox.findIndex((o, i) => o === chatByName("TabsAnchor"));
    check("ChatBox 四页签都挂 TabsAnchor（参与同一锚点摆位）",
      tabsAnchorId >= 0 && ["TabWorld", "TabMap", "TabGuild", "TabPrivate"].every((p) => chatByName(p)._parent.__id__ === tabsAnchorId));
  }
  {
    // ChatMessageRow：新 prefab，契约节点 + 接线 + 注入链
    const rowContractM = /export const chatMessageRowPrefab = \{[\s\S]*?nodes: \{([\s\S]*?)\n  \},/.exec(hud);
    check("hud.ts 有 chatMessageRowPrefab 契约", !!rowContractM);
    const rowNodes = rowContractM ? [...rowContractM[1].matchAll(/(\w+): ("[^"]+")/g)].map((m) => JSON.parse(m[2])) : [];
    const objs = JSON.parse(read("assets/ui/prefabs/hud/ChatMessageRow.prefab"));
    const meta = JSON.parse(read("assets/ui/prefabs/hud/ChatMessageRow.prefab.meta"));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    check("ChatMessageRow 有根节点", !!byName("ChatMessageRow") && !byName("ChatMessageRow")._parent);
    for (const p of rowNodes) check(`ChatMessageRow 缺契约节点 ${p}`, !!byName(p));
    // #1676：三列文案都是 TextLabel 实例
    check("ChatMessageRow 三列都是 TextLabel 实例", ["Time", "Name", "Text"].every((p) => isTextNode(objs, byName(p))));
    assertPrefabWiring(objs, "ChatMessageRow");
    const sceneUuid = /"chatMessageRowPrefab"\s*:\s*\{\s*"__uuid__"\s*:\s*"([0-9a-f-]+)"/.exec(sceneText);
    check("Game.scene 注入 chatMessageRowPrefab", !!sceneUuid);
    check("chatMessageRowPrefab 场景 uuid == prefab meta uuid", !!sceneUuid && sceneUuid[1] === meta.uuid,
      sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);
  }

  // ── B. 接线 ──
  // #1829 起小地图 / 底栏 / 消息记录的实例直接住 Game.scene：Game 收 @property(Node)；
  // ChatBox / rail 按钮 / 消息行仍是按需实例化的 prefab（uuid 注入）
  for (const field of ["smallMapNode", "bottomBarNode", "messageLogNode"]) {
    check(`Game 有 @property(Node) ${field}`,
      new RegExp(`@property\\(\\{\\s*type:\\s*Node\\s*\\}\\)[\\s\\S]{0,220}${field}`).test(game));
  }
  for (const field of ["chatBoxPrefab", "mapEntryButtonPrefab", "chatMessageRowPrefab"]) {
    check(`Game 有 @property(Prefab) ${field}`,
      new RegExp(`@property\\(\\{\\s*type:\\s*Prefab\\s*\\}\\)[\\s\\S]{0,220}${field}`).test(game));
  }
  check("Game 已删 HUD prefab 字段不回流（实例住场景，#1829）",
    !/\b(smallMapPrefab|bottomBarPrefab|messageLogPrefab): Prefab/.test(game));
  check("Game 已删子件 @property growthEntryPrefab 不回流（成长入口在 BottomBar.prefab，#1813）",
    !/\bgrowthEntryPrefab: Prefab/.test(game));
  check("Game 构造 BottomBar 传场景节点 + 聊天 prefab + 消息行 prefab（#1829 实例住场景）",
    /new BottomBar\(role, this\.bottomBarNode!, this\.chatBoxPrefab!, this\.chatMessageRowPrefab\)/.test(game));
  check("Game 构造 SmallMap 传场景节点 + rail 按钮 prefab", /new SmallMap\(this\.roleDisplay, this\.smallMapNode!, this\.mapEntryButtonPrefab!\)/.test(game));
  check("Game 构造 MessageLog 传场景节点", /new MessageLog\(this\.messageLogNode!\)/.test(game));

  // 代码不再自定位 / 不再引用已搬进 prefab 的配置
  const smallMap = read("assets/ui/components/hud/SmallMap.ts");
  check("SmallMap 根位置取场景实例位置（收养后即销毁壳体）", /this\.setPosition\(mapNode\.position\.x, mapNode\.position\.y, 0\)/.test(smallMap));
  check("SmallMap 不再引用配置定位（position/entryGridPosition/positionBar/contentPosition）",
    !/smallMapLayout\.(position|entryGridPosition|positionBar|contentPosition)/.test(smallMap));
  // #1407：rail 按钮样式来自 MapEntryButton prefab —— createRailTextButton 手拼必须删，
  // createRailButton 只写文案与字体注入（颜色/字号/几何零覆写）
  check("SmallMap rail 按钮来自 instantiate prefab", /createRailButton\(entryPrefab, key\)/.test(smallMap)
    && /const button = instantiate\(entryPrefab\) as Node/.test(smallMap));
  check("SmallMap 手拼 rail 按钮已删（工厂只剩 prefab 一条路径）", !/createRailTextButton/.test(smallMap));
  // #1471/#1475：内容区静态层走 prefab 接线 + 兜底（prefab 优先复用，缺件才旧工厂重建）
  for (const key of ["view", "image", "grid", "route", "dots"]) {
    check(`SmallMap createMapArea 接线内容区 ${key} 节点`, new RegExp(`paths\\.${key}\\)`).test(smallMap));
  }
  check("SmallMap Mask 缺才补挂（prefab 只烘节点，不猜引擎默认枚举）",
    /!this\.mapView\.getComponent\(Mask\)\) this\.mapView\.addComponent\(Mask\)/.test(smallMap));
  check("SmallMap 底图 UIOpacity 复用 prefab 已挂的（不再每次 addComponent）",
    /imageNode\.getComponent\(UIOpacity\) \?\? imageNode\.addComponent\(UIOpacity\)/.test(smallMap));
  const railButtonBody = smallMap.split("private createRailButton")[1]?.split("\n  }")[0] ?? "";
  check("SmallMap createRailButton 只写文案与字体注入",
    railButtonBody !== "" && /map_entry_\$\{key\}/.test(railButtonBody) && /applyDefaultFont\(label\)/.test(railButtonBody)
      && !/fillColor|fontSize|textColor/.test(railButtonBody));

  const bottomBar = read("assets/ui/components/hud/BottomBar.ts");
  // #1813：几何全在 prefab，门面只 setParent —— 不再自定位 / 设尺寸（#1829 实例来自场景）
  check("BottomBar 几何全在 prefab（门面只 setParent）", /barNode\.setParent\(this\)/.test(bottomBar)
    && !/setContentSize|this\.setPosition\(/.test(bottomBar));
  check("BottomBar 不再引用配置定位（position/settingsButton/backdrop/separators）",
    !/bottomBarLayout\./.test(bottomBar));
  check("BottomBar 底衬/分隔线视觉在 prefab（不再代码画）", !/createHudBackdrop|createVerticalRule/.test(bottomBar));
  // #1813：子件实例由 BottomBarView 引用给出，门面按引用分发
  check("BottomBar 子件来自 BottomBarView 引用（不再挂锚点拼装）",
    /barNode\.getComponent\(BottomBarView\)/.test(bottomBar)
      && /view\.navButtons/.test(bottomBar) && /view\.hpOrb/.test(bottomBar));

  for (const f of ["RoleExpBar", "RoleHpOrb", "RoleMpOrb"]) {
    const src = read(`assets/ui/components/hud/${f}.ts`);
    check(`${f} 不再自定位`, !/this\.setPosition\(/.test(src));
  }
  for (const f of ["BottomNavBar", "ShortcutKeyBar"]) {
    const src = read(`assets/ui/components/hud/${f}.ts`);
    check(`${f} 行容器不再 new 节点 / 自摆位（摆位全在 prefab，#1813）`,
      !/new Node\(|setPosition|setContentSize|applyRowStyle/.test(src) && /prefab|prefab 里|实例/.test(src));
  }
  const autoFight = read("assets/ui/helpers/parts/role-parts.ts");
  check("AutoFightButton 样式工厂不再自定位", !/node\.setPosition\(layout\.position\.x/.test(autoFight));

  const chat = read("assets/ui/components/dialogs/ChatDialog.ts");
  check("ChatDialog 窗体来自 prefab", /instantiate\(this\.chatPrefab\) as Node/.test(chat));
  check("ChatDialog 窗体挡穿透保留", /blockClickThrough\(this\.dialog\)/.test(chat));
  check("ChatDialog 不再走 createChatBox / 配置停靠位", !/createChatBox|layout\.position/.test(chat));

  const mlog = read("assets/ui/components/hud/MessageLog.ts");
  check("MessageLog 收养场景实例子件（#1829 不再 instantiate）", /logNode\.children\.slice\(\)/.test(mlog) && /logNode\.destroy\(\)/.test(mlog));
  check("MessageLog 根位置基准是场景实例根位（rootHome）", /this\.rootHome = \{ x: logNode\.position\.x/.test(mlog));
  check("MessageLog 不再引用配置停靠位", !/layout\.position/.test(mlog));
  check("MessageLog 行区整块重建（不再 clearChildren(this) 炸掉静态骨架）", /clearChildren\(this\.rowsAnchor\)/.test(mlog));

  // 配置不留死字段（搬进 prefab 的定位/配色项从 configs 移除）
  check("hud.ts 不留底部栏死定位", !/settingsButton: \{|positions: \[new Vec2\(-60/.test(hud));
  check("hud.ts 不留消息记录死定位", !/position: new Vec2\(764, -386\)|rivet: \{ offset: 9/.test(hud));
  // #1861：entryGrid 随 smallMapLayout 整体删除（几何内联进 SmallMap，配置不再有这段）

  // ── A4. #1436 组件库批次二样板：Badge prefab ──
  {
    const meta = JSON.parse(read("assets/ui/prefabs/lib/Badge.prefab.meta"));
    const objs = JSON.parse(read("assets/ui/prefabs/lib/Badge.prefab"));
    assertPrefabWiring(objs, "Badge");
    // #1426 反证：data / PrefabInfo.root 必须指向「无父 cc.Node」，不能写死 index 1（那是组件）
    const head = objs[0];
    const rootObj = objs[head.data.__id__];
    const prefabInfo = objs.find((o) => o.__type__ === "cc.PrefabInfo");
    check("Badge prefab.data 指向无父节点", rootObj && rootObj.__type__ === "cc.Node" && rootObj._parent === null,
      `data=${head.data.__id__} -> ${rootObj && rootObj.__type__}`);
    check("Badge PrefabInfo.root 与 data 一致", prefabInfo && prefabInfo.root.__id__ === head.data.__id__);
    check("Badge 根节点名正确", rootObj && rootObj._name === "Badge");
    // Badge 组件六档 tone + showPlate 开关 + executeInEditMode（编辑器里可视化可改）
    const badgeSrc = read("assets/ui/components/common/Badge.ts");
    check("Badge 六档 tone 定义齐全",
      /"default" \| "gold" \| "jade" \| "ember" \| "amber" \| "muted"/.test(badgeSrc));
    check("Badge showPlate / full / fontSize 均 @property",
      /@property\n  public showPlate/.test(badgeSrc) && /@property\n  public full/.test(badgeSrc) && /@property\n  public fontSize/.test(badgeSrc));
    check("Badge executeInEditMode 编辑器可见", /executeInEditMode/.test(badgeSrc));
    check("Badge 纯文字角标满叠换 ember 色", /!this\.showPlate && this\.full \? T\.ember\[4\]/.test(badgeSrc));
    // Game 注入 uuid == prefab meta uuid
    const sceneUuid = /"badgePrefab"\s*:\s*\{\s*"__uuid__"\s*:\s*"([0-9a-f-]+)"/.exec(sceneText);
    check("Game.scene 注入 badgePrefab", !!sceneUuid);
    check("badgePrefab 场景 uuid == prefab meta uuid", !!sceneUuid && sceneUuid[1] === meta.uuid,
      sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);
    check("Game.ts 注入 Badge.setPrefab", /Badge\.setPrefab\(this\.badgePrefab\)/.test(game));
    // 背包验证场接入：createGoodStackBadge 走 instantiate(prefab) + 降级保留
    const parts = read("assets/ui/helpers/parts/item-parts.ts");
    check("背包数量角标走 Badge.prefab 实例化", /Badge\.getPrefab\(\)/.test(parts) && /instantiate\(prefab\)/.test(parts));
    check("背包角标接入保留 markClickThrough", /markClickThrough\(node\)/.test(parts));
    check("背包角标接入保留旧工厂降级", /UiHelper\.createLabel\("good_stack_badge"/.test(parts));
  }

  // ── A5. #1436 批次二：Slot / Card / ListRow prefab ──
  const batch2 = [
    { name: "Slot", prop: "slotPrefab", factory: "createRoleBagCell", source: "assets/ui/helpers/parts/item-parts.ts", expect: /getComponent\(Slot\)\?\.repaint\(\)/ },
    { name: "Card", prop: "cardPrefab", factory: "createGrowthCard", source: "assets/ui/helpers/parts/growth-parts.ts", expect: /getComponent\(Card\)\?\.apply\(spec/ },
    { name: "ListRow", prop: "listRowPrefab", factory: "createRow", source: "assets/ui/components/dialogs/QuestDialog.ts", expect: /getComponent\(ListRow\)\?\.apply\(row/ },
  ];
  for (const item of batch2) {
    const meta = JSON.parse(read(`assets/ui/prefabs/lib/${item.name}.prefab.meta`));
    const objs = flattenText(read(`assets/ui/prefabs/lib/${item.name}.prefab`));
    assertPrefabWiring(objs, item.name);
    // #1426 反证：data / PrefabInfo.root 必须指向「无父 cc.Node」
    const head = objs[0];
    const rootObj = objs[head.data.__id__];
    const prefabInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo");
    check(`${item.name} prefab.data 指向无父节点`, rootObj && rootObj.__type__ === "cc.Node" && rootObj._parent === null,
      `data=${head.data.__id__} -> ${rootObj && rootObj.__type__}`);
    check(`${item.name} PrefabInfo.root 与 data 一致`, prefabInfo && prefabInfo.root.__id__ === head.data.__id__);
    check(`${item.name} 根节点名正确`, rootObj && rootObj._name === item.name);
    // 组件 executeInEditMode + setPrefab（编辑器可视化可改 + Game 静态注入）
    const src = read(`assets/ui/components/common/${item.name}.ts`);
    check(`${item.name} executeInEditMode 编辑器可见`, /executeInEditMode/.test(src));
    check(`${item.name} setPrefab/getPrefab 静态注入口`, /static setPrefab/.test(src) && /static getPrefab/.test(src));
    // Game 注入 uuid == prefab meta uuid
    const sceneUuid = new RegExp(`"${item.prop}"\\s*:\\s*\\{\\s*"__uuid__"\\s*:\\s*"([0-9a-f-]+)"`).exec(sceneText);
    check(`Game.scene 注入 ${item.prop}`, !!sceneUuid);
    check(`${item.prop} 场景 uuid == prefab meta uuid`, !!sceneUuid && sceneUuid[1] === meta.uuid,
      sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);
    check(`Game.ts 注入 ${item.name}.setPrefab`, new RegExp(`${item.name}\\.setPrefab\\(this\\.${item.prop}\\)`).test(game));
    // 接入工厂：实例化 prefab + 降级保留
    const factorySrc = read(item.source);
    check(`${item.factory} 走 ${item.name}.prefab 实例化`, new RegExp(`${item.name}\\.getPrefab\\(\\)`).test(factorySrc) && /instantiate\(prefab\)/.test(factorySrc));
    check(`${item.factory} 接入保留旧工厂降级`, /getPrefab\(\)/.test(factorySrc) && /isValid\(prefab\)/.test(factorySrc));
    check(`${item.factory} 组件 apply/重画接线`, item.expect.test(factorySrc));
  }
  // Card 选中态切换走组件（updateRankCard → paintGrowthCard → Card.setState，不重建 100 张卡）
  const growth = read("assets/ui/helpers/parts/growth-parts.ts");
  check("paintGrowthCard 分流到 Card 组件", /card\.getComponent\(Card\)/.test(growth) && /component\.setState\(activated, selected, stateText\)/.test(growth));
  check("Card 提供 setState 轻量重画", /public setState\(activated: boolean, selected: boolean, stateText: string\)/.test(read("assets/ui/components/common/Card.ts")));
  // 生成器入库（可复现 + 可审计）
  const genSrc = read("tools/gen-lib-prefabs-batch2.cjs");
  check("批次二生成器入库且覆盖三件", /new PrefabBuilder\("Slot"\)/.test(genSrc) && /new PrefabBuilder\("Card"\)/.test(genSrc) && /new PrefabBuilder\("ListRow"\)/.test(genSrc));

  //#region migrate 域四份 prefab：嵌套实例必须带 _name override（#1919）
  // 引擎展开嵌套实例时占位节点名会被目标 prefab 根名覆盖（"SpriteSlot"/"Panel"），
  // 没有 _name override 的实例运行时按名查找全断（BottomBar 走 @property 绑定不受影响，
  // RoleInfoBar / SmallMap 走 getChildByPath 按名找 → 4 条告警的根因）。
  const MIGRATE_PREFABS = ["assets/ui/prefabs/NpcDialog.prefab", "assets/ui/prefabs/hud/MessageLog.prefab", "assets/ui/prefabs/hud/RoleInfoBar.prefab", "assets/ui/prefabs/hud/SmallMap.prefab"];
  for (const rel of MIGRATE_PREFABS) {
    const objs = JSON.parse(read(rel));
    const stubs = objs.filter((o) => o && o.__type__ === "cc.Node" && o._prefab && objs[o._prefab.__id__]?.instance);
    const missing = stubs.filter((node) => {
      const instObj = objs[objs[node._prefab.__id__].instance.__id__];
      return !(instObj?.propertyOverrides ?? []).some((ref) => objs[ref.__id__]?.propertyPath?.[0] === "_name");
    });
    check(`${rel.split("/").pop()}：全部嵌套实例带 _name override（缺即运行时名字退回 lib 根名）`, missing.length === 0);
  }
  //#endregion
} catch (error) {
  failures += 1;
  console.log("  [!!] 单测抛异常：", error && error.stack ? error.stack.split("\n").slice(0, 3).join("\n") : error);
}

if (failures > 0) {
  console.log(`FAIL：${failures} 项`);
  process.exit(1);
}
console.log("PASS：HUD 第二批四块 prefab 结构 / 注入接线 / 零样式覆写全部通过");
