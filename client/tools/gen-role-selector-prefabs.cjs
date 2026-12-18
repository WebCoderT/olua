#!/usr/bin/env node
/**
 * 生成选角页三份 prefab（#2213 P0 压轴）并幂等接线 RoleSelector.scene
 *
 * 改前 `RoleSelector.ts` 点「创建角色」才拼整块弹窗（createDialogPanel / createTextOptionRow /
 * refreshTextOptions / createVectorInputField / createToneButton），chips 与管理提示条也靠
 * `createNode + Graphics + createLabel` 现画；编辑器打开场景只看到空容器。
 *
 * 现在静态件唯一来源在本生成器：
 * - CreateRoleDialog.prefab：面板 / 标题 + 下划线 / 两行分组小字 / 5 枚文字胶囊（选中与
 *   未选中两套实体底板 + 文字烘死，node.name = SEX / OECCUPATION 枚举值）/ 名称输入框
 *   （lib/InputField.prefab 实例）/ 创建与取消按钮（lib/PrimaryButton.prefab 实例）；
 * - RoleChip.prefab：两态底板 + 三档职业色点 + 文字；
 * - ManageHint.prefab：琥珀提示胶囊（几何 / 配色 / 文案全烘死）。
 *
 * 同时幂等修改 RoleSelector.scene：RoleSelector 组件补三枚 prefab 引用；返回登录按钮的
 * 左向箭头烘成场景里三枚 FillRect 静态件（原 drawBackArrow 的 Graphics 现画整条删除）。
 * 历史 `gen-role-selector-scene.cjs` 已在 #2140 的 UI 生成器清理中删除，场景本体不再整份重烘，
 * 所以这里只做增量 patch —— 幂等，不改动场景既有 __id__。
 *
 * 用法：node client/tools/gen-role-selector-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const {
  PrefabBuilder,
  scriptType,
  prefabRef,
  TOKENS,
  color,
  vec3,
  size,
} = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

const DIALOG_UUID = "c14f8a62-7d35-4e19-9ab0-2f6d8c4e7b91";
const CHIP_UUID = "4d2b9e75-1a68-4c30-8f27-5b0d3a9e6c42";
const HINT_UUID = "b6e41c08-3d57-4a92-8e1f-7c2d5b9a0f63";

const DIALOG_REL = "ui/prefabs/dialogs/CreateRoleDialog.prefab";
const CHIP_REL = "ui/prefabs/dialogs/RoleChip.prefab";
const HINT_REL = "ui/prefabs/dialogs/ManageHint.prefab";

/** 几何快照 = configs/scenes.ts 的 roleSelectorLayout（.cjs 读不了 TS，改版面同步这里） */
const DIALOG = {
  w: 420,
  h: 440,
  title: { x: 0, y: 172, w: 300, h: 30, fontSize: T.fontSize.f20, text: "创建角色" },
  underline: { x: 0, y: 152, w: 44, h: 1 },
  group: { x: -192, y: [126, 44, -30], w: 200, h: 20, fontSize: T.fontSize.f14, texts: ["性别", "职业", "角色名称"] },
  sex: { x: [-54, 54], w: 96, h: 36, texts: ["男性", "女性"], keys: ["1", "2"] },
  occupation: { x: [-96, 0, 96], w: 86, h: 36, texts: ["战士", "魔法师", "道士"], keys: ["1", "2", "3"] },
  input: { x: 0, y: -68, w: 320, h: 44, placeholder: "输入角色名称" },
  buttons: [
    { name: "confirm_create_role_button", x: -88, y: -160, w: 160, h: 44, text: "创建" },
    { name: "cancel_create_role_button", x: 88, y: -160, w: 160, h: 44, text: "取 消" },
  ],
};
const CHIP = {
  w: 110,
  h: 32,
  dot: { x: -42.5, y: 0, d: 7 },
  label: { x: 6.5, y: 0, w: 82, h: 32, fontSize: T.fontSize.f12, text: "战士" },
  classColor: {
    warrior: color(201, 85, 58),
    mage: color(111, 143, 216),
    taoist: color(95, 168, 143),
  },
};
const HINT = {
  x: 0,
  y: 452,
  w: 660,
  h: 36,
  fontSize: T.fontSize.f12,
  text: "点击角色上方的删除按钮移除角色",
};
/** 返回登录箭头：原 drawBackArrow 在按钮局部 (-42,0)，按钮中心 (-739,-153) */
const ARROW = {
  parent: "role_selector_ui",
  x: -781,
  y: -153,
  w: 15,
  h: 1.5,
  barb: { x: -5.5, y: 2, w: 6, h: 1.5, sin45: Math.sin(Math.PI / 8), cos45: Math.cos(Math.PI / 8) },
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function prefabMeta(name, uuid) {
  return {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: name },
  };
}

/** 一行文字胶囊：node.name = 枚举 key；选中 / 未选中两套底板与文字全烘死 */
function addPillRow(b, row, spec) {
  return spec.keys.map((key, i) => {
    const pill = b.group(key, row, { x: spec.x[i], y: 0, w: spec.w, h: spec.h });
    const on = b.group("pill_on", pill, { w: spec.w, h: spec.h, active: i === 0 });
    b.glassPanel("pill_on_bg", on, {
      w: spec.w, h: spec.h, fill: T.surface[3], border: T.gold[3], radius: spec.h / 2,
    });
    b.text("pill_on_label", on, {
      text: spec.texts[i], x: 0, y: 0, w: spec.w, h: spec.h,
      fontSize: T.fontSize.f14, color: T.text[1],
    });
    const off = b.group("pill_off", pill, { w: spec.w, h: spec.h, active: i !== 0 });
    b.glassPanel("pill_off_bg", off, {
      w: spec.w, h: spec.h, fill: T.surface[2], border: T.line[2], radius: spec.h / 2,
    });
    b.text("pill_off_label", off, {
      text: spec.texts[i], x: 0, y: 0, w: spec.w, h: spec.h,
      fontSize: T.fontSize.f14, color: T.text[3],
    });
    return pill;
  });
}

function buildDialog() {
  const b = new PrefabBuilder("CreateRoleDialog");
  const root = b.group("CreateRoleDialog", null, { w: DIALOG.w, h: DIALOG.h });
  b.glassPanel("create_role_panel", root, {
    w: DIALOG.w, h: DIALOG.h, fill: T.surface[2], border: T.line[3], radius: T.radius.r3,
  });
  const title = DIALOG.title;
  b.text("create_role_title", root, {
    x: title.x, y: title.y, w: title.w, h: title.h,
    text: title.text, fontSize: title.fontSize, color: T.text[1],
  });
  const u = DIALOG.underline;
  b.fillRect("create_role_title_line", root, {
    x: u.x, y: u.y, w: u.w, h: u.h, fill: T.gold[3],
  });
  const g = DIALOG.group;
  g.texts.forEach((text, i) => {
    b.text(`create_role_group_${i}`, root, {
      x: g.x, y: g.y[i], w: g.w, h: g.h, text,
      fontSize: g.fontSize, color: T.text[3], hAlign: 0, anchor: [0, 0.5],
    });
  });

  const sexRow = b.group("sex_options", root, { y: 92, w: 216, h: DIALOG.sex.h });
  const sexPills = addPillRow(b, sexRow, DIALOG.sex);
  const occRow = b.group("occupation_options", root, { y: 10, w: 278, h: DIALOG.occupation.h });
  const occupationPills = addPillRow(b, occRow, DIALOG.occupation);

  const input = DIALOG.input;
  const nameInput = b.instance(root, {
    rel: "ui/prefabs/lib/InputField.prefab",
    name: "role_create_name_input",
    overrides: [
      { node: "InputField", path: ["_lpos"], value: vec3(input.x, input.y) },
      { comp: "InputField|cc.UITransform", path: ["_contentSize"], value: size(input.w, input.h) },
      { comp: "plate|cc.UITransform", path: ["_contentSize"], value: size(input.w, input.h) },
      { comp: "edit|cc.UITransform", path: ["_contentSize"], value: size(input.w - 2, input.h) },
      { node: "TEXT_LABEL", path: ["_lpos"], value: vec3(-(input.w - 2) / 2, input.h / 2) },
      { comp: "TEXT_LABEL|cc.UITransform", path: ["_contentSize"], value: size(input.w - 2, input.h) },
      { node: "PLACEHOLDER_LABEL", path: ["_lpos"], value: vec3(-(input.w - 2) / 2, input.h / 2) },
      { comp: "PLACEHOLDER_LABEL|cc.UITransform", path: ["_contentSize"], value: size(input.w - 2, input.h) },
      { comp: "edit|cc.EditBox", path: ["_placeholder"], value: input.placeholder },
      { comp: "PLACEHOLDER_LABEL|cc.Label", path: ["_string"], value: input.placeholder },
    ],
  });

  const buttons = DIALOG.buttons.map((o) => b.toneButton(o.name, root, {
    x: o.x, y: o.y, w: o.w, h: o.h, fontSize: T.fontSize.f14, text: o.text,
  }));

  b.custom(scriptType("ui/components/dialogs/CreateRoleDialog.ts.meta"), root, {
    sexPills: sexPills.map((id) => ({ __id__: id })),
    occupationPills: occupationPills.map((id) => ({ __id__: id })),
    nameInputNode: { __id__: nameInput },
    createButtonNode: { __id__: buttons[0].node },
    cancelButtonNode: { __id__: buttons[1].node },
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta(`${DIALOG_REL}.meta`, prefabMeta("CreateRoleDialog", DIALOG_UUID));
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

function buildChip() {
  const b = new PrefabBuilder("RoleChip");
  const root = b.group("RoleChip", null, { w: CHIP.w, h: CHIP.h });
  const normal = b.glassPanel("chip_bg", root, {
    w: CHIP.w, h: CHIP.h, fill: T.surface.sunken, border: T.line[2], radius: T.radius.r2,
  });
  const empty = b.glassPanel("chip_bg_empty", root, {
    w: CHIP.w, h: CHIP.h, fill: T.surface.sunken, border: T.line[1], radius: T.radius.r2, active: false,
  });
  const dotSpec = { x: CHIP.dot.x, y: CHIP.dot.y, w: CHIP.dot.d, h: CHIP.dot.d };
  const warrior = b.fillCircle("chip_dot_warrior", root, { ...dotSpec, fill: CHIP.classColor.warrior });
  const mage = b.fillCircle("chip_dot_mage", root, { ...dotSpec, fill: CHIP.classColor.mage, active: false });
  const taoist = b.fillCircle("chip_dot_taoist", root, { ...dotSpec, fill: CHIP.classColor.taoist, active: false });
  const label = b.text("chip_label", root, {
    x: CHIP.label.x, y: CHIP.label.y, w: CHIP.label.w, h: CHIP.label.h,
    text: CHIP.label.text, fontSize: CHIP.label.fontSize, color: T.text[2],
  });
  b.custom(scriptType("ui/components/dialogs/RoleChip.ts.meta"), root, {
    textNode: { __id__: label },
    normalBgNode: { __id__: normal },
    emptyBgNode: { __id__: empty },
    warriorDotNode: { __id__: warrior },
    mageDotNode: { __id__: mage },
    taoistDotNode: { __id__: taoist },
  });
  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta(`${CHIP_REL}.meta`, prefabMeta("RoleChip", CHIP_UUID));
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

function buildHint() {
  const b = new PrefabBuilder("ManageHint");
  const root = b.group("ManageHint", null, { x: HINT.x, y: HINT.y, w: HINT.w, h: HINT.h });
  b.glassPanel("manage_hint_plate", root, {
    w: HINT.w, h: HINT.h, fill: T.surface[3], border: T.amber, radius: HINT.h / 2,
  });
  b.text("manage_hint_label", root, {
    x: 0, y: 0, w: HINT.w, h: HINT.h, text: HINT.text, fontSize: HINT.fontSize, color: T.amber,
  });
  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta(`${HINT_REL}.meta`, prefabMeta("ManageHint", HINT_UUID));
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

// ── RoleSelector.scene 增量接线（历史整份生成器已删除） ──────────────

/** 场景普通节点（无 PrefabInfo，不需要补 PrefabInfo / CompPrefabInfo） */
function sceneNode(objs, name, parentId, x, y, w, h, rot = null) {
  const id = objs.length;
  objs.push({
    __type__: "cc.Node",
    _name: name,
    _objFlags: 0,
    __editorExtras__: {},
    _parent: { __id__: parentId },
    _children: [],
    _active: true,
    _components: [],
    _prefab: null,
    _lpos: vec3(x, y),
    _lrot: rot ?? { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 },
    _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
    _mobility: 0,
    _layer: 33554432,
    _euler: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 },
    _id: "",
  });
  const ui = objs.length;
  objs.push({
    __type__: "cc.UITransform",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: id },
    _enabled: true,
    __prefab: null,
    _priority: 0,
    _contentSize: size(w, h),
    _anchorPoint: { __type__: "cc.Vec2", x: 0.5, y: 0.5 },
    _id: "",
  });
  objs[id]._components.push({ __id__: ui });
  objs[parentId]._children.push({ __id__: id });
  return id;
}

/** FillRect 组件载体：Graphics 绘制指令不进场景，静态直线由组件按自身尺寸画 */
function addFillRect(objs, nodeId, fill) {
  const g = objs.length;
  objs.push({
    __type__: "cc.Graphics",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: nodeId },
    _enabled: true,
    __prefab: null,
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _lineWidth: 1,
    _strokeColor: color(0, 0, 0),
    _lineJoin: 2,
    _lineCap: 0,
    _fillColor: color(255, 255, 255),
    _miterLimit: 10,
    _id: "",
  });
  const c = objs.length;
  objs.push({
    __type__: scriptType("ui/components/common/FillRect.ts.meta"),
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: nodeId },
    _enabled: true,
    __prefab: null,
    fillColor: fill,
    _id: "",
  });
  objs[nodeId]._components.push({ __id__: g }, { __id__: c });
}

/** chips 容器补横向 Layout：实例按 prefab 尺寸入列，TS 不再算 cursor / setPosition */
function ensureChipLayout(objs) {
  const nodeId = objs.findIndex((o) => o && o.__type__ === "cc.Node"
    && o._name === "role_hero_chips" && !o._prefab);
  if (nodeId < 0) throw new Error("RoleSelector.scene 找不到 role_hero_chips");
  const hasLayout = (objs[nodeId]._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.Layout");
  if (hasLayout) return;
  const comp = objs.length;
  objs.push({
    __type__: "cc.Layout",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: nodeId },
    _enabled: true,
    __prefab: null,
    _resizeMode: 0,
    _layoutType: 1,
    _cellSize: size(40, 40),
    _startAxis: 0,
    _paddingLeft: 0,
    _paddingRight: 0,
    _paddingTop: 0,
    _paddingBottom: 0,
    _spacingX: 8,
    _spacingY: 0,
    _verticalDirection: 1,
    _horizontalDirection: 0,
    _constraint: 0,
    _constraintNum: 2,
    _affectedByScale: false,
    _isAlign: false,
    _id: "",
  });
  objs[nodeId]._components.push({ __id__: comp });
  console.log("patch RoleSelector.scene：role_hero_chips 补 Horizontal Layout");
}

function patchScene() {
  const file = path.join(ASSETS, "scenes/RoleSelector.scene");
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const component = objs.find((o) => o && o.__type__ === scriptType("ui/RoleSelector.ts.meta"));
  if (!component) throw new Error("RoleSelector.scene 找不到 RoleSelector 组件");
  component.createRoleDialogPrefab = prefabRef(DIALOG_REL);
  component.roleChipPrefab = prefabRef(CHIP_REL);
  component.manageHintPrefab = prefabRef(HINT_REL);
  ensureChipLayout(objs);

  if (!objs.some((o) => o && o._name === "back_to_login_arrow")) {
    const parent = objs.findIndex((o) => o && o.__type__ === "cc.Node"
      && o._name === ARROW.parent && !o._prefab);
    if (parent < 0) throw new Error(`RoleSelector.scene 找不到 ${ARROW.parent}`);
    const arrow = sceneNode(objs, "back_to_login_arrow", parent, ARROW.x, ARROW.y, ARROW.w, ARROW.h);
    const line = sceneNode(objs, "back_to_login_arrow_line", arrow, 0, 0, ARROW.w, ARROW.h);
    addFillRect(objs, line, T.text[3]);
    const b = ARROW.barb;
    const quatUp = { __type__: "cc.Quat", x: 0, y: 0, z: b.sin45, w: b.cos45 };
    const quatDown = { __type__: "cc.Quat", x: 0, y: 0, z: -b.sin45, w: b.cos45 };
    const upper = sceneNode(objs, "back_to_login_arrow_upper", arrow, b.x, b.y, b.w, b.h, quatUp);
    const lower = sceneNode(objs, "back_to_login_arrow_lower", arrow, b.x, -b.y, b.w, b.h, quatDown);
    addFillRect(objs, upper, T.text[3]);
    addFillRect(objs, lower, T.text[3]);
    console.log("patch RoleSelector.scene：三枚 prefab 引用 + 返回箭头静态件");
  } else {
    console.log("patch RoleSelector.scene：引用已接、箭头已在位（幂等）");
  }
  fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
}

buildDialog();
buildChip();
buildHint();
patchScene();
