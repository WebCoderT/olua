#!/usr/bin/env node
/**
 * 技能行 prefab 与弹窗内预览行的结构一致性守点（#1651）
 *
 * 为什么需要它：`SkillRow.prefab` 与 `SkillListDialog.prefab` 里那三行 `preview_skill_row_N`
 * 是**两份节点树**（本仓库没有节点级嵌套 prefab 的先例，手写 `cc.PrefabInstance` 无法在
 * 无 GUI 环境验证）。两份树由 `client/tools/lib/skill-row-parts.cjs` 的同一个函数产出，
 * 但只要有人改了 `SkillRow.prefab` 却没重跑弹窗生成器（或反过来），预览就又会和真实漂开 ——
 * 那正是 #1651 要修的问题（改前预览行带底板、真实行没有）。
 *
 * 本守点比对：
 * 1. `SkillRow.prefab` 根下的子节点树（名字 + 组件集合）== 弹窗里每个 `preview_skill_row_N`
 * 2. `SkillRow` 组件的五个 `@property` 引用都不为 null（半残 prefab 打开就是一行空白）
 * 3. 弹窗本体 prefab 的 `SkillListBody.rowPrefab` 非空、且 uuid == `SkillRow.prefab.meta`
 *    （#1655：这条引用是属性面板里能看见 / 能跳转的那一条；`Game.scene` 不许再有第二份）
 * 4. 预览用的几何快照（`lib/skill-row-parts.cjs` 的 `SKILL_ROW`）逐 key 等于
 *    `configs/layout/dialogs/character.ts` 的 `skillListDialogLayout.row`
 *    —— cjs 读不了 TS 只能抄常量，抄一份就有漂的可能，而漂了只在编辑器里看出来
 *
 * 红了怎么修：
 *   结构不一致 → `node client/tools/gen-skill-row-prefab.cjs && node client/tools/gen-simple-list-dialog-prefabs.cjs`
 *   几何漂了   → 先把 `lib/skill-row-parts.cjs` 的 `SKILL_ROW` 改成 configs 的值，再跑上面两条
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

/** 节点树签名：名字 + 组件集合（脚本组件换成路径），逐层缩进 */
function signature(objs, rootIdx, names, depth = 0, out = []) {
  const node = objs[rootIdx];
  const comps = (node._components ?? [])
    .map((ref) => objs[ref.__id__]?.__type__)
    .filter((type) => type && type !== "cc.CompPrefabInfo")
    .map((type) => names.get(type) ?? type)
    .sort();
  out.push(`${"  ".repeat(depth)}${node._name} [${comps.join(",")}]`);
  for (const child of node._children ?? []) signature(objs, child.__id__, names, depth + 1, out);
  return out;
}

/** 子节点树签名（不含根的名字：独立 prefab 叫 SkillRow、预览行叫 preview_skill_row_N） */
function childSignature(objs, rootIdx, names) {
  const lines = [];
  for (const child of objs[rootIdx]._children ?? []) signature(objs, child.__id__, names, 0, lines);
  return lines.join("\n");
}

/** 根节点的组件集合（不含名字） */
function rootComponents(objs, rootIdx, names) {
  return (objs[rootIdx]._components ?? [])
    .map((ref) => objs[ref.__id__]?.__type__)
    .filter((type) => type && type !== "cc.CompPrefabInfo")
    .map((type) => names.get(type) ?? type)
    .sort()
    .join(",");
}

function readPrefab(rel) {
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) throw new Error(`${rel}: 找不到无父根节点`);
  return { objs, rootIdx };
}

const errors = [];
const names = scriptNames();

// ── 1. 独立 prefab 的结构 ──
const row = readPrefab("ui/prefabs/dialogs/SkillRow.prefab");
const rowTree = childSignature(row.objs, row.rootIdx, names);
const rowRootComps = rootComponents(row.objs, row.rootIdx, names);

// ── 2. 弹窗里的预览行（在 editor_preview 下面，不是根的直接子节点） ──
const dialog = readPrefab("ui/prefabs/dialogs/SkillListDialog.prefab");
const preview = [];
(function collect(id) {
  const node = dialog.objs[id];
  if ((node._name ?? "").startsWith("preview_skill_row_")) preview.push(id);
  for (const child of node._children ?? []) collect(child.__id__);
})(dialog.rootIdx);
preview.sort((a, b) => dialog.objs[a]._name.localeCompare(dialog.objs[b]._name));

if (preview.length !== 3) {
  errors.push(
    `SkillListDialog.prefab 里应有 3 行 preview_skill_row_*，实际 ${preview.length} 行 —— ` +
      `重跑 client/tools/gen-simple-list-dialog-prefabs.cjs`,
  );
}
for (const id of preview) {
  const name = dialog.objs[id]._name;
  if (rootComponents(dialog.objs, id, names) !== rowRootComps) {
    errors.push(
      `${name} 的根组件与 SkillRow.prefab 不一致：\n` +
        `    预览: ${rootComponents(dialog.objs, id, names)}\n` +
        `    prefab: ${rowRootComps}`,
    );
  }
  const tree = childSignature(dialog.objs, id, names);
  if (tree !== rowTree) {
    errors.push(
      `${name} 的子节点树与 SkillRow.prefab 不一致（改一边没重跑另一边）：\n` +
        `    --- 预览 ---\n${tree}\n    --- SkillRow.prefab ---\n${rowTree}`,
    );
  }
}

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
    for (const key of ["iconNode", "nameLabel", "descLabel", "shortcutLabel", "upgradeButton"]) {
      if (!comp[key] || typeof comp[key].__id__ !== "number") {
        errors.push(`SkillRow.prefab 的 ${key} 引用为空 —— 打开弹窗会是一行空白，且 isComplete() 会挡下来`);
      }
    }
  }
}

// ── 4. 本体 prefab 上的字段引用（#1655：属性面板里那条「技能行 Prefab」） ──
const prefabMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/dialogs/SkillRow.prefab.meta"), "utf8"));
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
  } else if (bodyComp.rowPrefab.__uuid__ !== prefabMeta.uuid) {
    errors.push(
      `SkillListBody.rowPrefab 指向 ${bodyComp.rowPrefab.__uuid__}，` +
        `但 SkillRow.prefab.meta 的 uuid 是 ${prefabMeta.uuid}（重跑弹窗生成器）`,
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
  `✓ SkillRow.prefab 与 ${preview.length} 行预览结构一致；本体 prefab 的 rowPrefab 引用正常（几何同 configs）`,
);
