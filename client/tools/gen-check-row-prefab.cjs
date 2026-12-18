#!/usr/bin/env node
/**
 * 生成勾选行 prefab：CheckRow.prefab（#2213）
 *
 * 改前 `CheckRow extends Node` 在 constructor 里 `setContentSize / createSprite /
 * createLabel / setAnchorPoint / setPosition`，`appendCheckGrid` 再 `UiHelper.createNode`
 * 拼三列行容器；编辑器打开自动回收 / 自动使用本体 prefab 只看到手绘样例。
 *
 * 现在唯一来源是本生成器：
 * - `CheckRow.prefab` 烘底板、两态勾选图（登录页 PNG 的 spriteFrame 直接烘进
 *   `SpriteSlot` 实例）、行文字示例、整行点击区；组件只写动态文本 / 切两态 / 绑事件；
 * - 两枚本体 prefab 的内容容器改成三列 GRID Layout（摆位全交给 Layout），塞一枚
 *   inactive 的嵌套样例行；旧内联 `recycle_static_grid` / `autouse_static_grid` 摘除；
 * - 两个 Body 的 `checkRowPrefab` 字段写死指向 CheckRow.prefab。
 *
 * 幂等：目标结构已在位就跳过；重跑不产生新的 fileId / uuid。
 *
 * 用法：node client/tools/gen-check-row-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, size, vec3, TOKENS } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta 与两个 Body 的组件字段引用同源 */
const ROW_UUID = "b4a1c47e-08d2-4f6b-9f3a-6e2c5d8170b4";
const ROW_REL = "ui/prefabs/dialogs/CheckRow.prefab";
const ROW_SCRIPT = "ui/components/panel/CheckRow.ts.meta";
const SAMPLE = "check_row_static_sample";

/** 三列网格快照（原 economy.ts 的 list.width 478 − padding×2，列距 6 → 格宽 153） */
const GRID = { cellWidth: 153, cellHeight: 26, spacingX: 6, spacingY: 0, columns: 3 };
const ROW = { w: GRID.cellWidth, h: GRID.cellHeight, iconSize: 16 };

const HOSTS = [
  {
    rel: "ui/prefabs/dialogs/AutoUseDialog.prefab",
    body: "ui/components/dialogs/AutoUseBody.ts.meta",
    content: "auto_use_list_content",
    oldSample: "autouse_static_grid",
  },
  {
    rel: "ui/prefabs/dialogs/AutoRecycleDialog.prefab",
    body: "ui/components/dialogs/AutoRecycleBody.ts.meta",
    content: "auto_recycle_list_content",
    oldSample: "recycle_static_grid",
  },
];

/** 从 png.meta 现读 spriteFrame uuid（素材换图不用改生成器） */
function frameOf(pngRel) {
  const metaPath = path.join(ASSETS, pngRel + ".meta");
  if (!fs.existsSync(metaPath)) throw new Error(`缺素材 meta：${pngRel}.meta`);
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  const frame = Object.values(meta.subMetas ?? {}).find((m) => m && m.name === "spriteFrame");
  if (!frame?.uuid) throw new Error(`${pngRel}.meta 里没有 spriteFrame 子资源`);
  return { __uuid__: frame.uuid, __expectedType__: "cc.SpriteFrame" };
}

function ensureMeta() {
  const file = path.join(ASSETS, ROW_REL + ".meta");
  const meta = {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: ROW_UUID,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "CheckRow" },
  };
  if (fs.existsSync(file)) {
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    if (old.uuid !== ROW_UUID) throw new Error(`${ROW_REL}.meta 的 uuid 与生成器常量不一致`);
    return;
  }
  fs.writeFileSync(file, JSON.stringify(meta, null, 2) + "\n");
}

function buildRowPrefab() {
  const unchecked = frameOf("resources/ui/login/icon-checkbox.png");
  const checked = frameOf("resources/ui/login/icon-checkbox-checked.png");
  const b = new PrefabBuilder("CheckRow");
  const root = b.group("CheckRow", null, { w: ROW.w, h: ROW.h });

  // 底板与整行点击区都在 prefab 里；组件只绑事件，不画几何
  addGlassPanel(b, root, {
    name: "check_row_plate",
    w: ROW.w,
    h: ROW.h,
    radius: T.radius.r1,
    fill: T.surface.sunken,
    border: T.line[1],
  });

  // 两态勾选图：两个实体节点 + 各自烘死的 spriteFrame，运行时只切 active
  const iconX = -ROW.w / 2 + 4 + ROW.iconSize / 2;
  const uncheckedNode = addSpriteSlot(b, root, {
    name: "check_row_unchecked",
    x: iconX,
    y: 0,
    w: ROW.iconSize,
    h: ROW.iconSize,
    frame: unchecked,
    sizeMode: 3,
  });
  const checkedNode = addSpriteSlot(b, root, {
    name: "check_row_checked",
    x: iconX,
    y: 0,
    w: ROW.iconSize,
    h: ROW.iconSize,
    frame: checked,
    sizeMode: 3,
    active: false,
  });

  // 示例文案烘死；运行时 apply() 按数据覆盖（字号 / 颜色只在 prefab 里）
  const labelNode = b.text("check_row_label", root, {
    x: -ROW.w / 2 + 24,
    y: 0,
    w: ROW.w - 24,
    h: ROW.h,
    fontSize: T.fontSize.f12,
    color: T.text[1],
    hAlign: 0,
    text: "金创药",
  });

  b.custom(scriptType(ROW_SCRIPT), root, {
    labelNode: { __id__: labelNode },
    uncheckedNode: { __id__: uncheckedNode },
    checkedNode: { __id__: checkedNode },
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta();
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 从父节点摘掉旧的内联样例（保留对象本身，只断开可达链，避免重排 __id__） */
function detach(objs, name) {
  const id = patch.findNode(objs, name);
  if (id < 0) return false;
  objs[id]._active = false;
  const parentId = objs[id]._parent && objs[id]._parent.__id__;
  if (Number.isInteger(parentId) && Array.isArray(objs[parentId]?._children)) {
    objs[parentId]._children = objs[parentId]._children.filter((r) => r.__id__ !== id);
  }
  return true;
}

/** 旧样例摘掉后同步删掉根 PrefabInfo 里已不可达的 nestedPrefabInstanceRoots */
function pruneNestedRoots(ctx) {
  const { b } = ctx;
  const objs = b.objs;
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) return;
  const reachable = new Set();
  const walk = (id) => {
    if (!Number.isInteger(id) || reachable.has(id)) return;
    reachable.add(id);
    for (const c of objs[id]?._children ?? []) walk(c.__id__);
  };
  walk(rootIdx);
  const kept = b.nestedRoots.filter((id) => reachable.has(id));
  if (kept.length === b.nestedRoots.length) return;
  b.nestedRoots = kept;
  const rootInfo = objs[objs[rootIdx]._prefab?.__id__];
  if (rootInfo) rootInfo.nestedPrefabInstanceRoots = kept.map((id) => ({ __id__: id }));
}

/** 内容容器改成 GRID：三列摆位在 prefab 里定死，运行时只 addChild */
function setGridLayout(objs, contentId) {
  const ref = (objs[contentId]._components ?? []).find((r) => objs[r.__id__]?.__type__ === "cc.Layout");
  if (!ref) throw new Error(`${objs[contentId]._name}: 找不到 Layout`);
  Object.assign(objs[ref.__id__], {
    _resizeMode: 1,
    _layoutType: 3,
    _cellSize: size(GRID.cellWidth, GRID.cellHeight),
    _startAxis: 0,
    _spacingX: GRID.spacingX,
    _spacingY: GRID.spacingY,
    _verticalDirection: 1,
    _horizontalDirection: 0,
    _constraint: 0,
    _constraintNum: GRID.columns,
    _isAlign: false,
  });
}

function patchHost(spec) {
  const ctx = patch.load(spec.rel);
  const { b } = ctx;
  const contentId = patch.findNode(b.objs, spec.content);
  if (contentId < 0) throw new Error(`${spec.rel}: 找不到内容容器 ${spec.content}`);

  detach(b.objs, spec.oldSample);
  pruneNestedRoots(ctx);
  setGridLayout(b.objs, contentId);

  if (!patch.hasChild(b.objs, contentId, SAMPLE)) {
    b.instance(contentId, {
      rel: ROW_REL,
      name: SAMPLE,
      overrides: [
        { node: "CheckRow", path: ["_lpos"], value: vec3(0, 0) },
        { node: "CheckRow", path: ["_active"], value: false },
      ],
    });
  }

  const body = b.objs.find((o) => o && o.__type__ === scriptType(spec.body));
  if (!body) throw new Error(`${spec.rel}: 找不到 ${path.basename(spec.body, ".ts.meta")} 组件`);
  body.checkRowPrefab = { __uuid__: ROW_UUID, __expectedType__: "cc.Prefab" };

  const r = patch.commit(ctx);
  console.log(`patch ${spec.rel} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

function main() {
  buildRowPrefab();
  HOSTS.forEach(patchHost);
}

if (require.main === module) main();
module.exports = { main, ROW_UUID, ROW_REL, SAMPLE };
