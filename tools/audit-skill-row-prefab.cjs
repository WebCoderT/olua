#!/usr/bin/env node
/**
 * 弹窗预览区的「引用」守点（#1651 → #1659）
 *
 * 为什么需要它：`SkillListDialog.prefab` 的 `editor_preview` 里那三行技能行与整块外壳，
 * 从 #1659 起都是**嵌套 prefab 实例**（`cc.PrefabInstance`）—— 预览就是目标 prefab 本体，
 * 改 `SkillRow.prefab` / `DialogFrame.prefab` 预览跟着变。但实例是可以被「手工展开」
 * 或退回手拼的（编辑器里一断链就退化成普通节点），那时预览又变成一份不再更新的复制，
 * 而任何其它测试都不会红 —— 那正是 #1651 修过的问题（改前预览行带底板、真实行没有）。
 *
 * 本守点查：
 * 1. `SkillListDialog.prefab` 的 `editor_preview` 下：3 行是 `SkillRow.prefab` 的实例、
 *    1 块外壳是 `DialogFrame.prefab` 的实例（占位节点必须没有 `_name`/`_children`/`_components`，
 *    有就是被展开成了复制），且实例登记在根 PrefabInfo 的 `nestedPrefabInstanceRoots` 里
 * 2. 外壳实例带 `_contentSize`（= 弹窗尺寸）与标题/眉题文案的 override；三行带 `_lpos` + 名字
 * 3. `SkillRow` 组件的五个 `@property` 引用都不为 null（半残 prefab 打开就是一行空白）
 * 4. 弹窗本体 prefab 的 `SkillListBody.rowPrefab` 非空、且 uuid == `SkillRow.prefab.meta`
 *    （#1655：属性面板里能看见 / 能跳转的那一条；`Game.scene` 不许再有第二份）
 * 5. 预览用的几何快照（`lib/skill-row-parts.cjs` 的 `SKILL_ROW`）逐 key 等于
 *    `configs/layout/dialogs/character.ts` 的 `skillListDialogLayout.row`
 *
 * 红了怎么修：
 *   实例断了 → `node client/tools/gen-simple-list-dialog-prefabs.cjs`
 *   几何漂了 → 先把 `lib/skill-row-parts.cjs` 的 `SKILL_ROW` 改成 configs 的值，再跑上面那条
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const ASSETS = path.join(CLIENT, "assets");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Cocos 的压缩 uuid（前 5 位原样 + 每 3 个 hex 压成 2 个 base64） */
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
}

/** 递归列出目录下所有文件（绝对路径） */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 压缩 uuid → 脚本相对 assets 的路径（报错时可读；查不到就原样） */
function scriptNames() {
  const map = new Map();
  for (const file of walk(ASSETS)) {
    if (!file.endsWith(".ts.meta")) continue;
    const meta = JSON.parse(fs.readFileSync(file, "utf8"));
    if (meta.uuid) map.set(compressUuid(meta.uuid), path.relative(ASSETS, file).replace(/\.meta$/, ""));
  }
  return map;
}

function readPrefab(rel) {
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) throw new Error(`${rel}: 找不到无父根节点`);
  return { objs, rootIdx };
}

const errors = [];
const names = scriptNames();

// ── 1. 弹窗预览区：三行技能 + 一整块外壳，都必须是**嵌套实例**（#1659） ──
const rowMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/dialogs/SkillRow.prefab.meta"), "utf8"));
const frameMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/dialogs/DialogFrame.prefab.meta"), "utf8"));
const { prefabFileIds } = require(path.join(CLIENT, "tools/lib/prefab-builder.cjs"));
const rowIds = prefabFileIds("ui/prefabs/dialogs/SkillRow.prefab");
const frameIds = prefabFileIds("ui/prefabs/dialogs/DialogFrame.prefab");

const dialog = readPrefab("ui/prefabs/dialogs/SkillListDialog.prefab");
const row = readPrefab("ui/prefabs/dialogs/SkillRow.prefab");
const rootInfo = dialog.objs[dialog.objs[dialog.rootIdx]._prefab.__id__];
const registered = new Set((rootInfo.nestedPrefabInstanceRoots ?? []).map((ref) => ref.__id__));

/** 占位节点 → `{ uuid, inst }`；不是实例就返回 null（被展开 / 退回手拼的节点） */
function instanceAt(objs, id) {
  const node = objs[id];
  const info = node._prefab && objs[node._prefab.__id__];
  if (!info || !info.instance || !info.asset?.__uuid__) return null;
  return { uuid: info.asset.__uuid__, inst: objs[info.instance.__id__] };
}

/** 实例上的 override 列表：`localID` 是目标 prefab 内部的 fileId */
function overridesOf(objs, inst) {
  return (inst.propertyOverrides ?? []).map((ref) => {
    const ov = objs[ref.__id__];
    const target = objs[ov.targetInfo.__id__];
    return { localID: target.localID[0], path: ov.propertyPath.join("."), value: ov.value };
  });
}

/** `editor_preview`（必须是根的第一个子节点，Body 的 onLoad 整块隐藏它） */
const previewId = (function find(id) {
  const node = dialog.objs[id];
  if (node._name === "editor_preview") return id;
  for (const child of node._children ?? []) {
    const hit = find(child.__id__);
    if (hit >= 0) return hit;
  }
  return -1;
})(dialog.rootIdx);
if (previewId < 0) throw new Error("SkillListDialog.prefab 里找不到 editor_preview");

const previewChildren = (dialog.objs[previewId]._children ?? []).map((ref) => ref.__id__);
const rows = [];
const shells = [];
for (const id of previewChildren) {
  const found = instanceAt(dialog.objs, id);
  if (!found) continue;
  if (found.uuid === rowMeta.uuid) rows.push({ id, ...found });
  else if (found.uuid === frameMeta.uuid) shells.push({ id, ...found });
}

if (rows.length !== 3) {
  errors.push(
    `editor_preview 下应有 3 个 SkillRow.prefab 实例，实际 ${rows.length} 个 —— ` +
      `重跑 client/tools/gen-simple-list-dialog-prefabs.cjs（预览行必须是实例，不能是节点复制）`,
  );
}
if (shells.length !== 1) {
  errors.push(
    `editor_preview 下应有 1 个 DialogFrame.prefab 实例（弹窗外壳），实际 ${shells.length} 个 —— ` +
      `重跑 client/tools/gen-simple-list-dialog-prefabs.cjs`,
  );
}

// 预览区不许再有「照着外壳画」的节点：留着就说明又退回复制版了（改了 DialogFrame 也不会跟着变）
for (const id of previewChildren) {
  const name = dialog.objs[id]._name ?? "";
  if (/^preview_(plate|title|eyebrow|close|title_rule)$/.test(name)) {
    errors.push(`editor_preview 下还有手画的 "${name}" —— 外壳应该只有一枚 DialogFrame 实例（#1659）`);
  }
}

for (const row of rows) {
  const stub = dialog.objs[row.id];
  // 实例占位节点只有 _parent/_prefab/__editorExtras__(+ _name 供静态工具读)；
  // 出现 _children/_components 就是被展开成复制节点了
  for (const key of ["_children", "_components"]) {
    if (key in stub) errors.push(`预览行的实例占位节点带了 "${key}" —— 它已经不是引用，是被展开的复制节点了`);
  }
  if (!registered.has(row.id)) errors.push(`预览行没有登记在根 PrefabInfo 的 nestedPrefabInstanceRoots 里（编辑器不认它是实例）`);
  const ovs = overridesOf(dialog.objs, row.inst);
  if (!ovs.some((ov) => ov.localID === rowIds.nodes.SkillRow && ov.path === "_lpos")) {
    errors.push("预览行没有 _lpos override —— 三行会叠在同一个位置上");
  }
  if (!ovs.some((ov) => ov.localID === rowIds.nodes.SkillRow && ov.path === "_name")) {
    errors.push("预览行没有 _name override —— 层级里三行会同名，排查时分不清");
  }
}

const dialogSize = (() => {
  const rootNode = dialog.objs[dialog.rootIdx];
  const ut = (rootNode._components ?? [])
    .map((ref) => dialog.objs[ref.__id__])
    .find((comp) => comp?.__type__ === "cc.UITransform");
  return ut?._contentSize ?? null;
})();
for (const shell of shells) {
  const ovs = overridesOf(dialog.objs, shell.inst);
  const sizeOv = ovs.find((ov) => ov.localID === frameIds.comps["DialogFrame|cc.UITransform"] && ov.path === "_contentSize");
  if (!sizeOv) {
    errors.push("外壳实例没有 _contentSize override —— 预览会按 DialogFrame.prefab 的默认尺寸（600×500）画，比弹窗大一圈");
  } else if (dialogSize && (sizeOv.value.width !== dialogSize.width || sizeOv.value.height !== dialogSize.height)) {
    errors.push(
      `外壳实例的尺寸 override 是 ${sizeOv.value.width}×${sizeOv.value.height}，` +
        `弹窗根节点是 ${dialogSize.width}×${dialogSize.height}（改了弹窗尺寸忘了同步）`,
    );
  }
  const titleOv = ovs.find((ov) => ov.localID === frameIds.comps["Title|cc.Label"] && ov.path === "_string");
  if (!titleOv || !titleOv.value) {
    errors.push("外壳实例没有标题文案 override —— 预览里标题会是 DialogFrame.prefab 的占位字「标题」");
  }
}
const preview = rows;

// ── 3. SkillRow 组件的 @property 引用 ──
const rowScript = names.entries();
let rowType = null;
for (const [type, rel] of rowScript) {
  if (rel === "ui/components/dialogs/SkillRow.ts") rowType = type;
}
if (!rowType) {
  errors.push("找不到 SkillRow.ts.meta（脚本 meta 丢了？）");
} else {
  const comp = row.objs.find((o) => o && o.__type__ === rowType);
  if (!comp) {
    errors.push("SkillRow.prefab 根节点上没有 SkillRow 组件");
  } else {
    // #1676：文字 @property 改成 `<name>Node`（Label 在 TextLabel.prefab 里现取）
    for (const key of ["iconNode", "nameLabelNode", "descLabelNode", "shortcutLabelNode", "upgradeButton"]) {
      if (!comp[key] || typeof comp[key].__id__ !== "number") {
        errors.push(`SkillRow.prefab 的 ${key} 引用为空 —— 打开弹窗会是一行空白，且 isComplete() 会挡下来`);
      }
    }
  }
}

// ── 4. 本体 prefab 上的字段引用（#1655：属性面板里那条「技能行 Prefab」） ──
const bodyScript = [...names.entries()].find(([, rel]) => rel === "ui/components/dialogs/SkillListBody.ts");
if (!bodyScript) {
  errors.push("找不到 SkillListBody.ts.meta（脚本 meta 丢了？）");
} else {
  const bodyComp = dialog.objs.find((o) => o && o.__type__ === bodyScript[0]);
  if (!bodyComp) {
    errors.push("SkillListDialog.prefab 的根节点上没有 SkillListBody 组件");
  } else if (!bodyComp.rowPrefab?.__uuid__) {
    errors.push(
      "SkillListDialog.prefab 的 SkillListBody.rowPrefab 为空 —— 属性面板里看不到「技能行 Prefab」，" +
        "运行时 createRow 会抛「rowPrefab 为空」",
    );
  } else if (bodyComp.rowPrefab.__uuid__ !== rowMeta.uuid) {
    errors.push(
      `SkillListBody.rowPrefab 指向 ${bodyComp.rowPrefab.__uuid__}，` +
        `但 SkillRow.prefab.meta 的 uuid 是 ${rowMeta.uuid}（重跑弹窗生成器）`,
    );
  }
}

// 一条引用只能有一个地方：场景里的旧注入（#1651）必须已经删干净，否则两处各指一份、迟早不一致
const scenePath = path.join(ASSETS, "scenes/Game.scene");
const scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
if (scene.some((o) => o && o.skillRowPrefab !== undefined)) {
  errors.push(
    "Game.scene 里还有 skillRowPrefab —— #1655 起这条引用只在本体 prefab 的 SkillListBody 上，" +
      "场景里那份是第二来源（Game.ts 删了字段而场景没保存就会留下它）",
  );
}


// ── 5. 预览几何快照 vs configs（几何的唯一来源仍是 configs，cjs 读不了 TS 只能快照） ──
//
// `lib/skill-row-parts.cjs` 把 `skillListDialogLayout.row` 抄成常量给生成器用。
// 抄一份就有漂的可能：改了 configs 忘了同步，编辑器里打开 prefab 看到的尺寸与真机不一致 ——
// 而这条「看不见」的错不会有任何其它测试变红，所以在这里按 key 逐个对。
const { SKILL_ROW } = require(path.join(CLIENT, "tools/lib/skill-row-parts.cjs"));

/** 从 `character.ts` 里取出 `skillListDialogLayout.row` 的对象字面量并解析成普通对象 */
function readRowConfig() {
  const file = path.join(ASSETS, "configs/layout/dialogs/character.ts");
  // 先去掉注释：注释里有全角冒号与括号，混进「键: 值」的切分会误判
  const src = fs
    .readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  const anchor = src.indexOf("export const skillListDialogLayout");
  if (anchor < 0) throw new Error(`${file}: 找不到 skillListDialogLayout`);
  // 用带行首缩进的匹配：`row:` 会命中 `eyebrow: "快捷键 · K"` 里的尾巴
  const rowMatch = /\n\s*row:\s*\{/.exec(src.slice(anchor));
  if (!rowMatch) throw new Error(`${file}: skillListDialogLayout 里找不到 row`);
  const open = anchor + rowMatch.index + rowMatch[0].length - 1;
  let depth = 0;
  let close = open;
  for (; close < src.length; close++) {
    if (src[close] === "{") depth++;
    else if (src[close] === "}" && --depth === 0) break;
  }
  const body = src.slice(open, close + 1);

  const cursor = { i: 0 };
  const isKeyChar = (ch) => /[A-Za-z0-9_$]/.test(ch);
  const skipJunk = () => {
    while (cursor.i < body.length && /[\s,]/.test(body[cursor.i])) cursor.i++;
  };
  const parseObject = () => {
    const out = {};
    cursor.i++; // {
    for (;;) {
      skipJunk();
      if (cursor.i >= body.length || body[cursor.i] === "}") {
        cursor.i++;
        return out;
      }
      const start = cursor.i;
      while (cursor.i < body.length && isKeyChar(body[cursor.i])) cursor.i++;
      const key = body.slice(start, cursor.i);
      skipJunk();
      if (body[cursor.i] !== ":") {
        cursor.i++;
        continue;
      }
      cursor.i++;
      skipJunk();
      if (body[cursor.i] === "{") {
        out[key] = parseObject();
        continue;
      }
      const valueStart = cursor.i;
      while (cursor.i < body.length && body[cursor.i] !== "," && body[cursor.i] !== "}") cursor.i++;
      const raw = body.slice(valueStart, cursor.i).trim();
      // 数值字面量，或字号令牌 `T.fontSize.f10`（令牌的值就是它自己的数字）
      const token = /^T\.fontSize\.f(\d+)$/.exec(raw);
      out[key] = token ? Number(token[1]) : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : null;
    }
  };
  return parseObject();
}

const rowConfig = readRowConfig();
const expectedGeometry = [
  ["width", rowConfig.width, SKILL_ROW.width],
  ["iconSize", rowConfig.iconSize, SKILL_ROW.iconSize],
  ["iconInsetLeft", rowConfig.iconInsetLeft, SKILL_ROW.iconInsetLeft],
  ["gap", rowConfig.gap, SKILL_ROW.gap],
  ["insetRight", rowConfig.insetRight, SKILL_ROW.insetRight],
  ["desc.width", rowConfig.desc?.width, SKILL_ROW.desc.width],
  ["desc.nameHeight", rowConfig.desc?.nameHeight, SKILL_ROW.desc.nameHeight],
  ["desc.gap", rowConfig.desc?.gap, SKILL_ROW.desc.gap],
  ["desc.lineHeight", rowConfig.desc?.lineHeight, SKILL_ROW.desc.lineHeight],
  ["desc.paddingY", rowConfig.desc?.paddingY, SKILL_ROW.desc.paddingY],
  ["desc.fontSize", rowConfig.desc?.fontSize, SKILL_ROW.desc.fontSize],
  ["desc.nameFontSize", rowConfig.desc?.nameFontSize, SKILL_ROW.nameFontSize],
  ["upgrade.width", rowConfig.upgrade?.width, SKILL_ROW.upgrade.width],
  ["upgrade.height", rowConfig.upgrade?.height, SKILL_ROW.upgrade.height],
  ["shortcut.width", rowConfig.shortcut?.width, SKILL_ROW.shortcut.width],
  ["shortcut.fontSize", rowConfig.shortcut?.fontSize, SKILL_ROW.shortcut.fontSize],
];
for (const [key, fromConfig, fromSnapshot] of expectedGeometry) {
  if (fromConfig === null || fromConfig === undefined) {
    errors.push(`configs 的 skillListDialogLayout.row.${key} 读不出来（解析器跟不上写法了？）`);
  } else if (fromConfig !== fromSnapshot) {
    errors.push(
      `预览几何漂了：row.${key} 在 configs 是 ${fromConfig}，` +
        `lib/skill-row-parts.cjs 的快照是 ${fromSnapshot} —— 改完 configs 要同步快照再重跑两个生成器`,
    );
  }
}

if (errors.length) {
  console.error("✗ 技能行 prefab 与预览行不一致：\n");
  for (const message of errors) console.error(`  ${message}\n`);
  console.error("修法：node client/tools/gen-skill-row-prefab.cjs && node client/tools/gen-simple-list-dialog-prefabs.cjs");
  process.exit(1);
}

console.log(
  `✓ 预览区 = 1 枚 DialogFrame 实例 + ${rows.length} 枚 SkillRow 实例（含尺寸/文案/位置覆盖）；` +
    `本体 prefab 的 rowPrefab 引用正常（几何同 configs）`,
);
