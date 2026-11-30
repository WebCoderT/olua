#!/usr/bin/env node
/**
 * 角色信息弹窗 prefab 化单测（#1517）
 *
 * 用户口径：「和 NpcDialog 一样，能看到正常的 UI 图，而不是一个空的」。所以这套断言的重点不是
 * 「有个 prefab 文件」，而是**编辑器打开后能看见什么**：
 *   A1 根 / 契约 —— 根是第一个 cc.Node（#1494）、data 与 PrefabInfo.root 指向无父节点（#1426）、接线完整（#1391）
 *   A2 预览块 —— editor_preview 在根的最底下（否则盖住真内容），真底板 / 标题 / 眉题 / 关闭键 /
 *      两条金线 / 页脚小字 / 内观占位 / 自动穿戴占位都在，且**文案与 configs 逐字一致**
 *   A3 实体件 —— 13 个装备槽（槽位名与底图来自服务端槽位表）、8 行基础属性（键序来自
 *      goodShowAttributesLabel）、3 个入口按钮（几何来自 roleInfoDialogLayout），以及 8 个 @property 引用
 *   B  接线 —— Game.ts 注入、Game.scene uuid、RoleInfoBody 运行时隐藏预览块且只填数据
 *   C  反证 —— 节点名 / 组件 uuid 写错必须拿不到，集合断言不能是「怎么写都绿」
 *
 * 期望值一律从配置层现算（equipmentSlotLayout / roleAttributeListLayout / roleInfoDialogLayout /
 * goodShowAttributesLabel / equipmentSlots 快照 / texts），不在这里抄第二份数字。
 *
 * 用法：node client/tools/test-role-info-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { prepare, check, finish } = require("./lib/configs-sandbox.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readMeta = (rel) => JSON.parse(read(rel));

/**
 * 本脚本的断言口：**名称在前、条件在后**
 *
 * `configs-sandbox` 的 `check` 是「条件在前」（`check(ok, label)`），两种顺序混用时写反一次
 * 就会变成「字符串当条件恒真」的假绿 —— 这里显式对调一次，调用点统一按人读得懂的顺序写。
 */
const expect = (label, ok, detail = "") => check(ok, label, detail);

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16);
    const b = parseInt(s[i + 1], 16);
    const c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

try {
  //#region 配置层（现算期望值）

  console.log("\n— 配置层（沙箱编译真实模块，不抄数字）—");
  const outDir = prepare("olua-role-info-prefab", [
    "configs/good.ts",
    "configs/texts.ts",
    "configs/layout/panels.ts",
    "configs/layout/dialogs/character.ts",
  ]);
  const { equipmentSlots } = require(path.join(outDir, "configs/equipments.js"));
  const { goodShowAttributesLabel } = require(path.join(outDir, "configs/good.js"));
  const { getText } = require(path.join(outDir, "configs/texts.js"));
  const { equipmentSlotLayout, roleAttributeListLayout } = require(path.join(outDir, "configs/layout/panels.js"));
  const { roleInfoDialogLayout, roleInfoDialogPrefab } = require(path.join(outDir, "configs/layout/dialogs/character.js"));
  // prefab 里的固定节点名一律读契约（configs 的 roleInfoDialogPrefab.nodes），不在测试里抄第二份
  const pre = roleInfoDialogPrefab.nodes;

  expect(equipmentSlots.size > 0, "装备槽位表非空（快照已按线上同一条路灌好）", `${equipmentSlots.size} 个部位`);
  expect(goodShowAttributesLabel.size > 0, "基础属性显示名表非空", `${goodShowAttributesLabel.size} 行`);

  //#endregion

  //#region A. prefab 结构与「编辑器里看得见的东西」

  console.log("\n— A. prefab 结构 —");
  const objs = JSON.parse(read("assets/ui/prefabs/dialogs/RoleInfoDialog.prefab"));
  const meta = readMeta("assets/ui/prefabs/dialogs/RoleInfoDialog.prefab.meta");
  const bodyType = compressUuid(readMeta("assets/ui/components/dialogs/RoleInfoBody.ts.meta").uuid);
  const toneType = compressUuid(readMeta("assets/ui/components/common/ToneButton.ts.meta").uuid);
  const plateType = compressUuid(readMeta("assets/ui/components/common/VectorPlate.ts.meta").uuid);
  const rectType = compressUuid(readMeta("assets/ui/components/common/FillRect.ts.meta").uuid);
  const circleType = compressUuid(readMeta("assets/ui/components/common/FillCircle.ts.meta").uuid);

  const nodeOf = (name) => objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
  const compsOf = (nodeId) => ((objs[nodeId] || {})._components || []).map((c) => objs[c.__id__]);
  const compOfNode = (nodeId, type) => {
    const hit = compsOf(nodeId).find((c) => c && c.__type__ === type);
    if (!hit) return null;
    return { comp: hit, id: objs.indexOf(hit) };
  };
  const nameOfRef = (ref) => (ref && objs[ref.__id__] && objs[ref.__id__]._name) || "";
  const nodeIdsOf = (ref) => (ref && objs[ref.__id__] ? objs[ref.__id__]._children || [] : []).map((c) => c.__id__);
  const labelTextOf = (nodeId) => {
    const label = compOfNode(nodeId, "cc.Label");
    return label ? label.comp._string : "";
  };
  const sizeOf = (nodeId) => {
    const ut = compOfNode(nodeId, "cc.UITransform");
    return ut ? ut.comp._contentSize : { width: -1, height: -1 };
  };

  const rootId = objs[0].data.__id__;
  const root = objs[rootId];
  expect("data 指向根节点（无父 cc.Node）", !!root && root.__type__ === "cc.Node" && root._parent === null, JSON.stringify(objs[0].data));
  expect("根节点名 = RoleInfoDialog", root && root._name === "RoleInfoDialog");
  // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根，根排别的节点之后会被改名
  const firstNode = objs.findIndex((o) => o && o.__type__ === "cc.Node");
  expect("根节点是数组里第一个 cc.Node", firstNode === rootId, `首个节点 ${firstNode} / 根 ${rootId}`);
  const rootSize = sizeOf(rootId);
  expect("根尺寸 = roleInfoDialogLayout.size", rootSize.width === roleInfoDialogLayout.size.width && rootSize.height === roleInfoDialogLayout.size.height,
    `${rootSize.width}×${rootSize.height} vs ${roleInfoDialogLayout.size.width}×${roleInfoDialogLayout.size.height}`);
  // 底板由 DialogFrame 提供 —— 本体根再挂一块就是双层壳
  expect("根节点不挂底板（外壳由 DialogFrame 提供，避免双层底板）", !compOfNode(rootId, plateType));

  const bodyComp = compOfNode(rootId, bodyType);
  expect("根节点挂 RoleInfoBody 组件", !!bodyComp);
  const bodySource = read("assets/ui/components/dialogs/RoleInfoBody.ts");
  expect("RoleInfoBody 声明 setPrefab/getPrefab 注入口",
    /static setPrefab\(prefab: Prefab \| null\)/.test(bodySource) && /static getPrefab\(\): Prefab \| null/.test(bodySource));

  // —— 预览块：编辑器里看到的就是它 ——
  const children = (root._children || []).map((c) => c.__id__);
  const previewId = nodeOf(pre.editorPreview);
  expect(`有预览块 ${pre.editorPreview}`, previewId > 0);
  expect("预览块是根的第一个子节点（画在最底下，不盖真内容）", children[0] === previewId, `首子节点 ${children[0]} / 预览块 ${previewId}`);
  expect("预览块挂真底板 VectorPlate（与 DialogFrame 同一个组件）",
    nodeOf("preview_plate") > 0 && !!compOfNode(nodeOf("preview_plate"), plateType));
  expect("预览块尺寸 = 弹窗尺寸", sizeOf(previewId).width === rootSize.width && sizeOf(previewId).height === rootSize.height);

  const titleId = nodeOf("preview_title");
  expect("预览块有标题且文案 = roleInfoDialogLayout.title", titleId > 0 && labelTextOf(titleId) === roleInfoDialogLayout.title, labelTextOf(titleId));
  const eyebrowId = nodeOf("preview_eyebrow");
  expect("预览块有眉题且文案 = roleInfoDialogLayout.eyebrow", eyebrowId > 0 && labelTextOf(eyebrowId) === roleInfoDialogLayout.eyebrow, labelTextOf(eyebrowId));
  expect("预览块有关闭键 ×", nodeOf("preview_close") > 0 && labelTextOf(nodeOf("preview_close")) === "×");
  expect("预览块有标题短金线（FillRect）", nodeOf("preview_title_rule") > 0 && !!compOfNode(nodeOf("preview_title_rule"), rectType));
  expect("预览块有页脚分隔线（FillRect）", nodeOf("preview_foot_rule") > 0 && !!compOfNode(nodeOf("preview_foot_rule"), rectType));
  // 页脚两端文案：改了 configs/texts 而没改 prefab 的话，编辑器里看到的是过期文案
  expect("页脚左文案 = configs/texts.role_info_foot_left",
    labelTextOf(nodeOf("preview_foot_left")) === getText("role_info_foot_left"), labelTextOf(nodeOf("preview_foot_left")));
  expect("页脚右文案 = configs/texts.role_info_foot_right",
    labelTextOf(nodeOf("preview_foot_right")) === getText("role_info_foot_right"), labelTextOf(nodeOf("preview_foot_right")));
  expect("预览块有内观占位（运行时被 RoleInShowView 顶替）", nodeOf("preview_in_show") > 0);
  // 「自动穿戴」行两条路径都是运行时 CheckRow 现建（真实节点挂在 body 本体上），
  // 预览块里这一行的名字刻意加 preview_ 前缀 —— 免得和运行时那一行同名混淆；
  // 但文案必须与 configs/texts 一致，否则编辑器里看到的是过期文案。
  const autoWearId = nodeOf("preview_auto_wear");
  expect("预览块有「自动穿戴」占位行，且挂在预览块下", autoWearId > 0 && objs[autoWearId]._parent.__id__ === previewId);
  expect("「自动穿戴」占位行文案 = configs/texts.label_auto_wear",
    labelTextOf(nodeIdsOf({ __id__: autoWearId })[1]) === getText("label_auto_wear"),
    labelTextOf(nodeIdsOf({ __id__: autoWearId })[1]));
  expect("预览块里没有与运行时同名的 auto_wear_row（不抢节点）", nodeOf(roleInfoDialogLayout.autoWearRow.name) < 1);
  // 预览块必须在运行时整块隐藏，否则会跟 DialogFrame 的底板/标题叠成两层
  expect("RoleInfoBody.onLoad 隐藏预览块（否则运行时叠两层壳）",
    /if \(this\.editorPreview\) this\.editorPreview\.active = false;/.test(bodySource));

  // —— 13 个装备槽：名字与底图都以服务端槽位表为准 ——
  console.log("\n— A. 装备槽（13 格）—");
  const sides = equipmentSlotLayout.sides;
  const expectedBySide = new Map(sides.map((side) => [side, []]));
  equipmentSlots.forEach((slot, type) => {
    const bucket = expectedBySide.get(slot.position);
    if (bucket) bucket.push(type);
  });
  const seenSlots = [];
  for (const side of sides) {
    const group = equipmentSlotLayout.groups[side];
    const groupId = nodeOf(group.name);
    expect(`分组节点 ${group.name} 存在`, groupId > 0);
    const groupPos = objs[groupId]._lpos;
    expect(`${group.name} 位置 = equipmentSlotLayout.groups.${side}.position`,
      groupPos.x === group.position.x && groupPos.y === group.position.y, `${groupPos.x},${groupPos.y}`);
    const groupSize = sizeOf(groupId);
    expect(`${group.name} 尺寸 = equipmentSlotLayout.groups.${side}.size`,
      groupSize.width === group.size.width && groupSize.height === group.size.height, `${groupSize.width}×${groupSize.height}`);
    const layout = compOfNode(groupId, "cc.Layout");
    expect(`${group.name} 挂 Layout（与 apply${group.horizontal ? "Row" : "Column"}Style 同款）`,
      !!layout && layout.comp._layoutType === (group.horizontal ? 1 : 2) && layout.comp._resizeMode === 0);
    expect(`${group.name} 间距 = equipmentSlotLayout.slotSpacing`,
      !!layout && (group.horizontal ? layout.comp._spacingX : layout.comp._spacingY) === equipmentSlotLayout.slotSpacing,
      layout && JSON.stringify({ x: layout.comp._spacingX, y: layout.comp._spacingY }));

    const expected = expectedBySide.get(side);
    const actual = nodeIdsOf({ __id__: groupId });
    expect(`${group.name} 槽位数 = 槽位表 ${side} 段`,
      actual.length === expected.length, `prefab ${actual.length} / 表 ${expected.length}`);
    expect(`${group.name} 槽位顺序与槽位表一致`,
      actual.map((id) => objs[id]._name).join(",") === expected.join(","),
      actual.map((id) => objs[id]._name).join(","));
    for (const id of actual) {
      seenSlots.push(objs[id]._name);
      const slotSize = sizeOf(id);
      expect(`槽位 ${objs[id]._name} 尺寸 = equipmentSlotLayout.slotSize`,
        slotSize.width === equipmentSlotLayout.slotSize.width && slotSize.height === equipmentSlotLayout.slotSize.height,
        `${slotSize.width}×${slotSize.height}`);
      // 底图：prefab 里的图只为「编辑器里看得见」，运行时仍按槽位表 imageSrc 覆写
      const config = equipmentSlots.get(objs[id]._name);
      const sprite = compOfNode(id, "cc.Sprite");
      const expectedFrame = config ? readMeta(`assets/resources/${config.imageSrc}.png.meta`).uuid + "@f9941" : "";
      expect(`槽位 ${objs[id]._name} 烘了槽位表对应的底图`,
        !!sprite && !!sprite.comp._spriteFrame && sprite.comp._spriteFrame.__uuid__ === expectedFrame,
        sprite && sprite.comp._spriteFrame && sprite.comp._spriteFrame.__uuid__);
    }
  }
  const allSlotTypes = Array.from(equipmentSlots.keys()).map(String).sort();
  expect("13 个部位在 prefab 里各出现且只出现一次", seenSlots.slice().sort().join(",") === allSlotTypes.join(","),
    `prefab ${seenSlots.length} 个 / 表 ${allSlotTypes.length} 个`);

  // —— 8 行基础属性 ——
  console.log("\n— A. 基础属性（8 行）—");
  const listId = nodeOf(roleAttributeListLayout.name);
  expect(`属性列表节点 ${roleAttributeListLayout.name} 存在`, listId > 0);
  const listPos = objs[listId]._lpos;
  expect("属性列表位置 = roleAttributeListLayout.position", listPos.x === roleAttributeListLayout.position.x && listPos.y === roleAttributeListLayout.position.y,
    `${listPos.x},${listPos.y}`);
  const listUt = compOfNode(listId, "cc.UITransform");
  expect("属性列表锚点上中点（applyRoleAttributeListStyle 同口径）", !!listUt && listUt.comp._anchorPoint.x === 0.5 && listUt.comp._anchorPoint.y === 1);
  expect("属性列表宽度 = roleAttributeListLayout.size.width", !!listUt && listUt.comp._contentSize.width === roleAttributeListLayout.size.width);
  const listLayout = compOfNode(listId, "cc.Layout");
  expect("属性列表 Layout = 纵向 / CONTAINER / 内边距与行距取配置",
    !!listLayout && listLayout.comp._layoutType === 2 && listLayout.comp._resizeMode === 1
    && listLayout.comp._paddingTop === roleAttributeListLayout.padding && listLayout.comp._spacingY === roleAttributeListLayout.spacing,
    listLayout && JSON.stringify({ t: listLayout.comp._layoutType, r: listLayout.comp._resizeMode, p: listLayout.comp._paddingTop, s: listLayout.comp._spacingY }));

  const attrKeys = Array.from(goodShowAttributesLabel.keys());
  const listChildren = nodeIdsOf({ __id__: listId });
  expect(`属性列表首件 = 分组标题 ${pre.attributeTitle}`, listChildren.length > 0 && objs[listChildren[0]]._name === pre.attributeTitle);
  expect("属性行数 = goodShowAttributesLabel 条目数", listChildren.length - 1 === attrKeys.length, `prefab ${listChildren.length - 1} / 表 ${attrKeys.length}`);
  expect("属性行名与键序 = goodShowAttributesLabel 的键序",
    listChildren.slice(1).map((id) => objs[id]._name).join(",") === attrKeys.join(","),
    listChildren.slice(1).map((id) => objs[id]._name).join(","));
  for (const id of listChildren.slice(1)) {
    const key = objs[id]._name;
    const rowKids = nodeIdsOf({ __id__: id });
    expect(`属性行 ${key} 三件齐全（金点 / 名称 / 数值）`, rowKids.length === 3, `${rowKids.length} 件`);
    expect(`属性行 ${key} 的名称与数值子件名 = 契约`,
      !!objs[rowKids[1]] && objs[rowKids[1]]._name === pre.attributeName && !!objs[rowKids[2]] && objs[rowKids[2]]._name === pre.attributeValue,
      rowKids.map((kid) => objs[kid]._name).join(","));
    // 金点是 FillCircle 组件画的 —— Graphics 绘制指令不进 prefab，这里必须是组件载体
    expect(`属性行 ${key} 的金点是 FillCircle 组件`, !!compOfNode(rowKids[0], circleType));
    expect(`属性行 ${key} 的名称文案 = goodShowAttributesLabel`,
      labelTextOf(rowKids[1]) === goodShowAttributesLabel.get(key), labelTextOf(rowKids[1]));
    expect(`属性行 ${key} 字号 = roleAttributeListLayout.rowFontSize`,
      (compOfNode(rowKids[1], "cc.Label") || { comp: {} }).comp._fontSize === roleAttributeListLayout.rowFontSize);
  }

  // 自绘组件（VectorPlate / FillRect / FillCircle）的节点必须**自带 cc.Graphics**：
  // 三个组件都是 `getComponent(Graphics) ?? addComponent(Graphics)`，不烘的话编辑器打开 prefab
  // 就会真往资产里加组件 —— 用户什么都没改，prefab 先变脏（#1494 同类体验问题）。
  const selfDrawn = ["preview_plate", "preview_title_rule", "preview_foot_rule", "preview_in_show_plate"]
    .map((name) => nodeOf(name))
    .concat(listChildren.slice(1).map((id) => nodeIdsOf({ __id__: id })[0]));
  expect("自绘节点都自带 cc.Graphics（否则编辑器一打开就把 prefab 弄脏）",
    selfDrawn.every((id) => id > 0 && !!compOfNode(id, "cc.Graphics")),
    `缺 ${selfDrawn.filter((id) => !compOfNode(id, "cc.Graphics")).length} 处`);

  // —— 3 个入口按钮 ——
  console.log("\n— A. 三个入口 —");
  const entries = [
    ["attr", roleInfoDialogLayout.attrButton],
    ["social", roleInfoDialogLayout.socialButton],
    ["fashion", roleInfoDialogLayout.fashionButton],
  ];
  for (const [key, config] of entries) {
    const id = nodeOf(config.name);
    expect(`入口 ${config.name} 存在`, id > 0);
    const pos = objs[id]._lpos;
    expect(`入口 ${config.name} 位置 = 配置`, pos.x === config.position.x && pos.y === config.position.y, `${pos.x},${pos.y}`);
    const size = sizeOf(id);
    expect(`入口 ${config.name} 尺寸 = entryButton.size`, size.width === roleInfoDialogLayout.entryButton.size.width && size.height === roleInfoDialogLayout.entryButton.size.height);
    const tone = compOfNode(id, toneType);
    expect(`入口 ${config.name} 是 ToneButton 且档位 = ghost`, !!tone && tone.comp.tone === "ghost", tone && tone.comp.tone);
    expect(`入口 ${config.name} 字号 = entryButton.fontSize`, !!tone && tone.comp.fontSize === roleInfoDialogLayout.entryButton.fontSize);
    const button = compOfNode(id, "cc.Button");
    expect(`入口 ${config.name} 挂 cc.Button 且缩放反馈（SCALE）`, !!button && button.comp._transition === 3);
    // ToneButton.label 是 @property({type: Label}) —— 序列化的是**组件**引用，不是节点
    const labelCompId = tone && tone.comp.label ? tone.comp.label.__id__ : -1;
    const labelNodeId = labelCompId > 0 && objs[labelCompId] ? (objs[labelCompId].node || {}).__id__ : -1;
    expect(`入口 ${config.name} 的 ToneButton 指向自己的文字子件`,
      labelNodeId > 0 && objs[labelNodeId]._name === `${config.name}_label`, objs[labelNodeId] && objs[labelNodeId]._name);
    expect(`入口 ${config.name} 文案 = 配置`, labelCompId > 0 && objs[labelCompId]._string === config.text, labelCompId > 0 ? objs[labelCompId]._string : "");
  }

  // —— 八个 @property 引用 ——
  console.log("\n— A. @property 接线 —");
  const refs = {
    editorPreview: pre.editorPreview,
    inShowSlot: pre.inShowSlot,
    leftSlots: equipmentSlotLayout.groups.left.name,
    rightSlots: equipmentSlotLayout.groups.right.name,
    bottomSlots: equipmentSlotLayout.groups.bottom.name,
    attributeList: roleAttributeListLayout.name,
    attrButton: roleInfoDialogLayout.attrButton.name,
    socialButton: roleInfoDialogLayout.socialButton.name,
    fashionButton: roleInfoDialogLayout.fashionButton.name,
  };
  for (const [prop, expectedName] of Object.entries(refs)) {
    expect(`@property ${prop} → ${expectedName}`, nameOfRef(bodyComp.comp[prop]) === expectedName, nameOfRef(bodyComp.comp[prop]));
  }
  expect("isComplete() 校验的八个引用与上面一致（少一个就退回旧路径）",
    Object.keys(refs).every((prop) => prop === "editorPreview" || new RegExp(`this\\.${prop}\\b`).test(/public isComplete\(\)[\s\S]*?\n  \}/.exec(bodySource)[0])),
    "isComplete 里缺引用");

  // #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
  let wiringErrors = 0;
  for (const [idx, o] of objs.entries()) {
    if (!o) continue;
    if (o.__type__ === "cc.Node") {
      const info = o._prefab && objs[o._prefab.__id__];
      if ("__prefab" in o || !info || info.__type__ !== "cc.PrefabInfo" || !info.fileId || !info.root) wiringErrors += 1;
    } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)) {
      const info = o.__prefab && objs[o.__prefab.__id__];
      if (!info || info.__type__ !== "cc.CompPrefabInfo" || !info.fileId) wiringErrors += 1;
      else if (!o.node || !objs[o.node.__id__] || !(objs[o.node.__id__]._components || []).some((c) => c.__id__ === idx)) wiringErrors += 1;
    }
  }
  expect("prefab 接线完整（节点 PrefabInfo / 组件 CompPrefabInfo 一一对应）", wiringErrors === 0, `异常 ${wiringErrors} 处`);
  expect("所有 PrefabInfo.root 都指向根节点",
    objs.every((o) => !o || o.__type__ !== "cc.PrefabInfo" || (o.root && o.root.__id__ === rootId)));

  //#endregion

  //#region B. 代码接线

  console.log("\n— B. 代码接线 —");
  const game = read("assets/ui/Game.ts");
  expect("Game.ts 声明 roleInfoDialogPrefab @property",
    /@property\(\{ type: Prefab \}\)\s*\n\s*roleInfoDialogPrefab: Prefab \| null = null;/.test(game));
  expect("Game.start 注入给 RoleInfoBody", /RoleInfoBody\.setPrefab\(this\.roleInfoDialogPrefab\)/.test(game));
  const sceneText = read("assets/scenes/Game.scene");
  const sceneUuid = /"roleInfoDialogPrefab"\s*:\s*\{\s*"__uuid__"\s*:\s*"([0-9a-f-]+)"/.exec(sceneText);
  expect("Game.scene 绑定 prefab uuid", !!sceneUuid, sceneUuid && sceneUuid[1]);
  expect("场景 uuid == prefab meta uuid", !!sceneUuid && sceneUuid[1] === meta.uuid, sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);

  const dialog = read("assets/ui/components/dialogs/RoleInfoDialog.ts");
  expect("弹窗本体走 prefab（RoleInfoBody.getPrefab + instantiate）",
    /RoleInfoBody\.getPrefab\(\)/.test(dialog) && /instantiate\(prefab\)/.test(dialog));
  expect("prefab 缺失时不整窗崩，只 warn + 降级", /console\.warn\("\[role-info\]/.test(dialog) && /if \(!mounted\) this\.buildLegacy/.test(dialog));
  expect("prefab 引用不全也降级（isComplete 校验）", /view\.isComplete\(\)/.test(dialog));
  expect("prefab 路径的 Label 注入默认字体（#1407 同口径）", /applyDefaultFont\(label\)/.test(dialog));
  expect("属性行按契约里的 name / value 子件写值（不写字面量，节点名只有 configs 一处）",
    /row\.getChildByName\(nodes\.attributeName\)/.test(bodySource)
    && /row\.getChildByName\(nodes\.attributeValue\)/.test(bodySource)
    && !/getChildByName\("name"\)/.test(bodySource) && !/getChildByName\("value"\)/.test(bodySource));
  expect("槽位名当 EQUIPMENT_TYPE 用且过滤非槽位子件", /SLOT_TYPES\.has\(type\)/.test(bodySource));
  expect("槽位底图运行时仍按服务端 imageSrc 覆写（prefab 里的图只是预览）",
    /config\.imageSrc/.test(bodySource) && /loadSprite\(config\.imageSrc/.test(bodySource));

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  expect("反证：节点名写错拿不到", nodeOf(`${pre.editorPreview}X`) < 1 && nodeOf(`${equipmentSlotLayout.groups.left.name}X`) < 1);
  const wrongType = compressUuid(readMeta("assets/ui/components/dialogs/DialogFrame.ts.meta").uuid);
  expect("反证：组件 uuid 写错与 RoleInfoBody 不相等", wrongType !== bodyType);
  // 集合断言不能是「怎么写都绿」：随便少一个部位必须判不等
  const missing = seenSlots.slice(1).sort().join(",");
  expect("反证：少一个部位时集合断言语义正确（缺一格必须不等）", missing !== allSlotTypes.join(","));
  expect("反证：属性键序写错（少一行）时断言语义正确",
    listChildren.slice(2).map((id) => objs[id]._name).join(",") !== attrKeys.join(","));

  //#endregion
} catch (error) {
  expect("单测抛异常", false, error && error.stack ? error.stack.split("\n").slice(0, 3).join(" | ") : String(error));
}

finish("PASS：prefab 结构 / 编辑器可见内容 / 接线 / 反证全部通过");
