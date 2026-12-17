#!/usr/bin/env node
/**
 * 生成 ui/prefabs/dialogs/QuestRow.prefab（任务列表的一行，唯一结构源）
 *
 * 改前任务行由 `QuestDialog.createRow()` 运行时手拼（`UiHelper.createNode` + Graphics
 * 现画底板/徽章/角标 + `addChild` 三列 Label 与按钮 + `setContentSize`/`setPosition`），
 * 几何/字号/颜色散在 TS 的 `layout.row` 里，与 `QuestDialog.prefab` 里
 * `quest_static_grid_row_*` 三行静态样例是两套外观（#2209）。现在整套骨架烘进本 prefab：
 *
 * - 两态行底（普通 / 可交付）、name/meta/reward 三列文字、行首三档类型徽章（主/日/周）、
 *   接取 / 交付按钮（lib/PrimaryButton.prefab 实例）、进行中角标 —— 全部常驻节点；
 * - 运行时 `QuestRow.apply()` 只写动态文本、切 active、绑点击，不画 Graphics / 不写几何
 *   （#1810 用户硬规则）。
 *
 * 几何口径 = TaskDialog.prefab 下方 `quest_static_grid_row_*` 静态三行（唯一外观真相）：
 * 542×70、圆角 6、fill(34,26,17)/border(110,82,40)、name/meta 左缘 -207（y 16/-14，
 * f14/f11，色 237,226,204）、reward 右对齐（x 121，f12，金/可交付玉）。
 *
 * 顺带幂等 patch `QuestDialog.prefab`：`quest_list_content` 下补一枚 QuestRow 静态样例行
 * （编辑器所见即所得），并给本体 QuestBody 组件补 `rowPrefab` 引用。
 *
 * 用法：node client/tools/gen-quest-row-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 任务行 prefab 固定 uuid（meta / 本体字段引用两处同源） */
const ROW_PREFAB_UUID = "a7d3e91b-4c82-4f16-8b0d-5e2c7a9f3b68";

/** 行几何（= QuestDialog.prefab 静态三行 + layout.row 快照；.cjs 读不了 TS，改版面同步这里） */
const QUEST_ROW = {
  width: 542,
  height: 70,
  radius: 6,
  fill: color(34, 26, 17),
  border: color(110, 82, 40),
  readyFill: color(111, 191, 142, 26),
  readyBorder: color(111, 191, 142, 115),
  name: { x: -207, y: 16, w: 300, h: 20, fontSize: 14, color: color(237, 226, 204) },
  meta: { x: -207, y: -14, w: 300, h: 18, fontSize: 11, color: color(237, 226, 204) },
  reward: { x: 121, y: 0, w: 130, h: 34, fontSize: 12, color: color(232, 200, 135), readyColor: color(111, 191, 142) },
  /** 行首类型徽章（静态三行没有，#2190 加；左边距让出徽章后文字左缘仍 -207） */
  kind: { x: -252, y: 0, w: 20, h: 20, radius: 4, fontSize: 11 },
  /** 行内动作区（#2203：按钮走 lib/PrimaryButton.prefab 实例） */
  action: { x: 230, y: 0, w: 64, h: 24, fontSize: 11 },
  badge: { x: 230, y: 0, w: 56, h: 20, radius: 4, fontSize: 10 },
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

/** 行首类型徽章（圆角底 + 居中字，配色烘死，运行时只切 active） */
function addKindBadge(b, parentId, name, ch, fill, border, textColor, active) {
  const k = QUEST_ROW.kind;
  const g = b.group(name, parentId, { x: k.x, y: k.y, w: k.w, h: k.h, active });
  b.roundRect(`${name}_plate`, g, { w: k.w, h: k.h, radius: k.radius, fill, stroke: border, lineWidth: 1 });
  b.text(`${name}_label`, g, { w: k.w, h: k.h, text: ch, fontSize: k.fontSize, color: textColor, hAlign: 1, vAlign: 1 });
  return g;
}

/** 进行中角标（灰底 + 居中字，纯展示不可点） */
function addActiveBadge(b, parentId) {
  const a = QUEST_ROW.badge;
  const g = b.group("quest_row_active_badge", parentId, { x: a.x, y: a.y, w: a.w, h: a.h, active: false });
  b.roundRect("quest_row_active_badge_plate", g, { w: a.w, h: a.h, radius: a.radius, fill: T.surface[3], lineWidth: 0 });
  b.text("quest_row_active_badge_label", g, { w: a.w, h: a.h, text: "进行中", fontSize: a.fontSize, color: T.text[3], hAlign: 1, vAlign: 1 });
  return g;
}

function buildRowPrefab() {
  const b = new PrefabBuilder("QuestRow");
  const R = QUEST_ROW;
  const root = b.group("QuestRow", null, { w: R.width, h: R.height });

  // 两态行底（互斥常驻，运行时只切 active）
  const bgNormal = b.glassPanel("quest_row_bg_normal", root, {
    w: R.width, h: R.height, fill: R.fill, border: R.border, radius: R.radius,
  });
  const bgReady = b.glassPanel("quest_row_bg_ready", root, {
    w: R.width, h: R.height, fill: R.readyFill, border: R.readyBorder, radius: R.radius, active: false,
  });

  // 三列动态文字（位置 / 尺寸 / 字号 / 颜色全烘在 prefab，锚点左对齐照静态三行）
  const name = b.text("quest_row_name", root, {
    x: R.name.x, y: R.name.y, w: R.name.w, h: R.name.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: R.name.fontSize, color: R.name.color, text: "初入江湖",
  });
  const meta = b.text("quest_row_meta", root, {
    x: R.meta.x, y: R.meta.y, w: R.meta.w, h: R.meta.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: R.meta.fontSize, color: R.meta.color, text: "主线 · 等级 5",
  });
  const reward = b.text("quest_row_reward", root, {
    x: R.reward.x, y: R.reward.y, w: R.reward.w, h: R.reward.h, hAlign: 2, vAlign: 1,
    fontSize: R.reward.fontSize, color: R.reward.color, text: "经验 500\n绑元 100",
  });

  // 行首类型徽章（主 / 日 / 周，三档互斥；配色用 T.badge token）
  const kindMain = addKindBadge(b, root, "quest_row_kind_main", "主", T.badge.gold.fill, T.badge.gold.border, T.badge.gold.text, true);
  const kindDaily = addKindBadge(b, root, "quest_row_kind_daily", "日", T.badge.jade.fill, T.badge.jade.border, T.badge.jade.text, false);
  const kindWeekly = addKindBadge(b, root, "quest_row_kind_weekly", "周", color(217, 162, 39), color(232, 200, 135), color(26, 18, 6), false);

  // 行内动作按钮（lib/PrimaryButton.prefab 实例，外观由库件唯一决定）
  const a = QUEST_ROW.action;
  const accept = b.toneButton("quest_row_accept", root, { x: a.x, y: a.y, w: a.w, h: a.h, fontSize: a.fontSize, text: "接 取" });
  const submit = b.toneButton("quest_row_submit", root, { x: a.x, y: a.y, w: a.w, h: a.h, fontSize: a.fontSize, text: "交 付", active: false });
  const activeBadge = addActiveBadge(b, root);

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/QuestRow.ts.meta"), root, {
    bgNormalNode: ref(bgNormal),
    bgReadyNode: ref(bgReady),
    nameLabelNode: ref(name),
    metaLabelNode: ref(meta),
    rewardLabelNode: ref(reward),
    kindMainNode: ref(kindMain),
    kindDailyNode: ref(kindDaily),
    kindWeeklyNode: ref(kindWeekly),
    acceptNode: ref(accept.node),
    submitNode: ref(submit.node),
    activeBadgeNode: ref(activeBadge),
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/QuestRow.prefab.meta", {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: ROW_PREFAB_UUID,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "QuestRow" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/**
 * 幂等 patch 任务弹窗本体：
 * - `quest_list_content` 下清掉旧三行静态样例（`quest_static_grid`），放一枚 QuestRow 静态样例行；
 * - 给本体 QuestBody 组件补 `rowPrefab` 引用。
 */
function patchDialogPrefab() {
  const rel = "ui/prefabs/dialogs/QuestDialog.prefab";
  const ctx = patch.load(rel);
  const { b } = ctx;
  const objs = b.objs;

  const nodeName = (id) => {
    const n = objs[id];
    if (!n || n.__type__ !== "cc.Node") return "";
    if (n._name && n._name !== "TextLabel") return n._name;
    const info = n._prefab && objs[n._prefab.__id__];
    const inst = info?.instance && objs[info.instance.__id__];
    const ov = (inst?.propertyOverrides ?? []).map((r) => objs[r.__id__]).find((o) => o?.propertyPath?.[0] === "_name");
    return typeof ov?.value === "string" ? ov.value : (n._name || "");
  };
  const childNamed = (parentId, name) => {
    for (const ref of objs[parentId]?._children ?? []) if (nodeName(ref.__id__) === name) return ref.__id__;
    return -1;
  };

  const content = patch.findNode(objs, "quest_list_content");
  if (content < 0) throw new Error(`${rel}: quest_list_content 不存在`);

  // 旧静态三行容器一次性移除（运行时不再依赖它，编辑器里以 QuestRow 样例为准）
  const oldGrid = childNamed(content, "quest_static_grid");
  if (oldGrid >= 0) {
    const parent = objs[content];
    parent._children = parent._children.filter((r) => r.__id__ !== oldGrid);
  }

  // 样例行：一枚 QuestRow 嵌套实例（编辑器所见即所得，运行时 clearChildren 后重建）
  const oldSample = childNamed(content, "quest_row_sample");
  if (oldSample < 0) {
    b.instance(content, {
      rel: "ui/prefabs/dialogs/QuestRow.prefab",
      name: "quest_row_sample",
      overrides: [
        { node: "QuestRow", path: ["_name"], value: "quest_row_sample" },
        { node: "QuestRow", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 } },
      ],
    });
  }

  // 两个空态文案（烘在 prefab，运行时只切 active）
  // 挂在 quest_list 视口下、与 content 平级 —— content 每次 clearChildren 重建行不碰它们
  const list = patch.findNode(objs, "quest_list");
  if (list < 0) throw new Error(`${rel}: quest_list 不存在`);
  const empties = [
    { node: "quest_active_empty", text: "（没有进行中的任务：去「可接」看一眼）" },
    { node: "quest_available_empty", text: "（暂时没有能接的任务：升级或先完成前置）" },
  ];
  const emptyIds = {};
  for (const e of empties) {
    let id = childNamed(list, e.node);
    if (id < 0) {
      id = b.text(e.node, list, {
        x: 0, y: 0, w: 542, h: 32, text: e.text,
        fontSize: T.fontSize.f11, color: color(237, 226, 204), hAlign: 1, vAlign: 1, active: false,
      });
    }
    emptyIds[e.node] = id;
  }

  const body = objs.find((o) => o && "tabBarNode" in o && "content" in o && "scroll" in o);
  if (!body) throw new Error(`${rel}: 找不到 QuestBody 组件`);
  body.rowPrefab = { __uuid__: ROW_PREFAB_UUID, __expectedType__: "cc.Prefab" };
  body.activeEmptyNode = { __id__: emptyIds.quest_active_empty };
  body.availableEmptyNode = { __id__: emptyIds.quest_available_empty };

  const r = patch.commit(ctx);
  console.log(`patch ${rel} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildRowPrefab();
patchDialogPrefab();
