#!/usr/bin/env node
/**
 * 生成 AchievementRow.prefab（成就列表的一行，唯一结构源）
 *
 * 行结构全部烘进 prefab：两种行底（普通 / 已达成暖底）、名称 / 描述 / 进度三列、
 * 隐藏成就静态提示、四套状态按钮（领取 / 领取中 / 已领取 / 未达成）。运行时
 * `AchievementRow.apply()` 只写动态文本、切 active、绑点击 —— 不画 Graphics、不写颜色字号几何
 * （#1810 用户硬规则）。四态常驻节点，编辑器里都能看到、直接改。
 *
 * 几何快照 ACH_ROW 对齐旧 `AchievementDialog.ts` 内联 layout.row（#1895 已内联），
 * 本文件是 .cjs 读不了 TS，只能常量快照：改版面改 configs/achievement.ts 注释后同步这里。
 *
 * 顺带幂等 patch `AchievementDialog.prefab`：在 achievement_list 下补三态空态节点
 * （空 / 加载 / 失败，文案烘在 prefab），并给本体 AchievementBody 组件补
 * rowPrefab + 三个空态节点引用（缺 prefab 由 TS fail-fast）。
 *
 * 用法：node client/tools/gen-achievement-row-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 成就行 prefab 固定 uuid（meta / 本体字段引用两处同源） */
const ROW_PREFAB_UUID = "b2e3f4a5-6c7d-4e8f-9a01-234567890abc";

/** 局部色：tokens.ts 的 jadeDeep / onEmber（TOKENS 生成器快照未抄，按 configs/tokens.ts 同值） */
const JADE_DEEP = color(53, 112, 79, 255);
const ON_EMBER = color(255, 246, 232, 255);

/** 行几何（= 旧 AchievementDialog.ts layout.row 快照） */
const ACH_ROW = {
  width: 554,
  height: 60,
  radius: T.radius.r2,
  name: { x: -121, y: 12, w: 280, h: 20, fontSize: T.fontSize.f13, align: 0 },
  desc: { x: -121, y: -12, w: 280, h: 18, fontSize: T.fontSize.f11, align: 0 },
  progress: { x: 131, y: 0, w: 80, h: 20, fontSize: T.fontSize.f13, align: 1 },
  action: { x: 207, y: 0, w: 72, h: 24, radius: T.radius.r1, fontSize: T.fontSize.f11 },
};

/** 空态三节点：文案 / 配色烘在 prefab，运行时只切 active */
const EMPTY_STATES = [
  { name: "achievement_empty", text: "这一类还没有成就", active: false },
  { name: "achievement_loading", text: "正在取成就…", active: false },
  { name: "achievement_failed", text: "没取到，稍后再试", active: false },
];

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

/** 往 parentId 下摆一枚状态按钮组（底板 + 文案全烘在 prefab），返回组节点 id */
function addAction(b, parentId, name, fill, text, textColor, active) {
  const a = ACH_ROW.action;
  const group = b.group(name, parentId, { x: a.x, y: a.y, w: a.w, h: a.h, active });
  // 无描边的圆角底（原 createAction 只 fill 不描边）
  b.roundRect(`${name}_plate`, group, { w: a.w, h: a.h, radius: a.radius, fill, lineWidth: 0 });
  b.text(`${name}_label`, group, {
    w: a.w,
    h: a.h,
    text,
    fontSize: a.fontSize,
    color: textColor,
    hAlign: 1,
    vAlign: 1,
  });
  return group;
}

function buildRowPrefab() {
  const b = new PrefabBuilder("AchievementRow");
  const R = ACH_ROW;
  const root = b.group("AchievementRow", null, { w: R.width, h: R.height });

  // 两种行底（createRoundedPanel 两态：普通素底 / 已达成暖底）
  const bgNormal = b.glassPanel("row_bg_normal", root, {
    w: R.width,
    h: R.height,
    fill: T.surface[1],
    border: T.surface[3],
    radius: R.radius,
  });
  const bgAchieved = b.glassPanel("row_bg_achieved", root, {
    w: R.width,
    h: R.height,
    fill: T.surface[3],
    border: T.gold[2],
    radius: R.radius,
    active: false,
  });

  // 三列动态文字（位置 / 尺寸 / 字号 / 颜色全烘在 prefab）
  const name = b.text("row_name", root, {
    x: R.name.x, y: R.name.y, w: R.name.w, h: R.name.h,
    fontSize: R.name.fontSize, color: T.text[1], hAlign: R.name.align, text: "",
  });
  const desc = b.text("row_desc", root, {
    x: R.desc.x, y: R.desc.y, w: R.desc.w, h: R.desc.h,
    fontSize: R.desc.fontSize, color: T.text[3], hAlign: R.desc.align, text: "",
  });
  const hiddenHint = b.text("row_hidden_hint", root, {
    x: R.desc.x, y: R.desc.y, w: R.desc.w, h: R.desc.h,
    fontSize: R.desc.fontSize, color: T.text[3], hAlign: R.desc.align,
    text: "达成后揭晓", active: false,
  });
  const progress = b.text("row_progress", root, {
    x: R.progress.x, y: R.progress.y, w: R.progress.w, h: R.progress.h,
    fontSize: R.progress.fontSize, color: T.text[2], hAlign: R.progress.align, text: "0/1",
  });

  // 四套状态按钮（互斥常驻，运行时只切 active）
  const claim = addAction(b, root, "row_action_claim", JADE_DEEP, "领取", ON_EMBER, true);
  const busy = addAction(b, root, "row_action_busy", JADE_DEEP, "领取", ON_EMBER, false);
  const claimed = addAction(b, root, "row_action_claimed", T.surface[4], "已领取", T.text[4], false);
  const locked = addAction(b, root, "row_action_locked", T.surface[2], "未达成", T.text[4], false);

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/AchievementRow.ts.meta"), root, {
    bgNormalNode: ref(bgNormal),
    bgAchievedNode: ref(bgAchieved),
    nameLabelNode: ref(name),
    descLabelNode: ref(desc),
    progressLabelNode: ref(progress),
    hiddenHintNode: ref(hiddenHint),
    claimNode: ref(claim),
    busyNode: ref(busy),
    claimedNode: ref(claimed),
    lockedNode: ref(locked),
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/AchievementRow.prefab.meta", {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: ROW_PREFAB_UUID,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "AchievementRow" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 幂等 patch 成就弹窗本体：三态空态节点 + rowPrefab / 空态节点引用 */
function patchDialogPrefab() {
  const rel = "ui/prefabs/dialogs/AchievementDialog.prefab";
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

  const list = patch.findNode(objs, "achievement_list");
  if (list < 0) throw new Error(`${rel}: achievement_list 不存在`);
  const ids = {};
  for (const s of EMPTY_STATES) {
    let id = childNamed(list, s.name);
    if (id < 0) {
      id = b.text(s.name, list, {
        x: 0, y: 0, w: 558, h: 352, text: s.text,
        fontSize: T.fontSize.f13, color: T.text[3], hAlign: 1, vAlign: 1, active: s.active,
      });
    }
    ids[s.name] = id;
  }

  const body = objs.find((o) => o && "tabBarNode" in o && "content" in o && "scroll" in o);
  if (!body) throw new Error(`${rel}: 找不到 AchievementBody 组件`);
  body.rowPrefab = { __uuid__: ROW_PREFAB_UUID, __expectedType__: "cc.Prefab" };
  body.emptyNode = { __id__: ids.achievement_empty };
  body.loadingNode = { __id__: ids.achievement_loading };
  body.failedNode = { __id__: ids.achievement_failed };

  const r = patch.commit(ctx);
  console.log(`patch ${rel} 新增 nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildRowPrefab();
patchDialogPrefab();
