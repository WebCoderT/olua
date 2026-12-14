#!/usr/bin/env node
/**
 * 把 LotteryDialog / LeaderboardFrame 里「运行时 instantiate TabBar.prefab」的页签
 * 改成 ChatBox TabsAnchor 同款静态页签（普通锚点节点 + N 颗静态页签）。
 *
 * 背景（用户 2026-12-15 定）：所有 TabBar.prefab 引用都要清掉，最后删除该资源。
 * 这两处原来是运行时建条：抽奖池数量来自后台，排行榜固定 3 条。现在页签数在
 * prefab 里烘成当前配置数（抽奖 5 条 = server/data/olua.db 现有启用池），
 * TS 只写后台下发的池名 / 选中态（属于逻辑，不建 UI）。
 *
 * 幂等：锚点下已有 Tab0 就跳过。
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, size } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const DIALOGS = path.join(ASSETS, "ui/prefabs/dialogs");
const TAB_STRIP = scriptType("ui/components/dialogs/TabStrip.ts.meta");

/** 与 LotteryDialog.ts 的 LOTTERY_TABS 同源；页签数 = 当前库里启用奖池数 */
const LOTTERY = {
  file: "LotteryDialog.prefab",
  anchor: "lottery_tabs_anchor",
  texts: ["红包抽奖", "武器抽奖", "衣服抽奖", "等级抽奖", "时装抽奖"],
  w: 120, h: 28, fontSize: 12, gap: 8,
};
const LEADERBOARD = {
  file: "LeaderboardFrame.prefab",
  anchor: "leaderboard_tabs_anchor",
  texts: ["等 级", "战 力", "击 杀"],
  columns: [-102, 0, 102],
  w: 105, h: 24, fontSize: 12, gap: 6,
  x: 0, y: 158,
};

const rootOf = (objs) => objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);

function setupBuilder(file, name) {
  const b = new PrefabBuilder(name);
  b.objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  const root = rootOf(b.objs);
  if (root < 1) throw new Error(`${file}: 找不到根节点`);
  b.nodePaths = new Map([[root, name]]);
  b.nodeSlots = [];
  b.compSlots = [];
  b.nestedRoots = [];
  b.instanceCounts = new Map();
  b.mounting = null;
  return { b, root };
}

function registerExisting(b, id, nodePath, name) {
  b.nodePaths.set(id, nodePath);
  // 已存在节点的 PrefabInfo 由编辑器写好了，不重复登记 slot；只为新增节点补信息
}

function finishNewObjects(b, root) {
  for (const slot of b.nodeSlots) {
    const pid = b.add({
      __type__: "cc.PrefabInfo",
      root: { __id__: root },
      asset: { __id__: 0 },
      fileId: require("./lib/prefab-builder.cjs").stableFileId(slot.key),
      instance: null,
      targetOverrides: null,
    });
    b.objs[slot.id]._prefab = { __id__: pid };
  }
  for (const slot of b.compSlots) {
    const pid = b.add({
      __type__: "cc.CompPrefabInfo",
      fileId: require("./lib/prefab-builder.cjs").stableFileId(slot.key),
    });
    b.objs[slot.id].__prefab = { __id__: pid };
  }
  if (b.nestedRoots.length) {
    const info = b.objs[b.objs[root]._prefab.__id__];
    const set = new Set((info.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));
    for (const id of b.nestedRoots) set.add(id);
    info.nestedPrefabInstanceRoots = [...set].map((id) => ({ __id__: id }));
  }
}

function addStrip(b, anchor, spec, slots) {
  const total = spec.texts.length * spec.w + (spec.texts.length - 1) * spec.gap;
  const self = b.objs[anchor]._components.map((r) => b.objs[r.__id__]).find((o) => o && o.__type__ === "cc.UITransform");
  if (self) self._contentSize = size(total, spec.h);
  b.custom(TAB_STRIP, anchor, {
    gap: spec.gap,
    itemWidth: spec.w,
    itemHeight: spec.h,
    fontSize: spec.fontSize,
    slots: slots.map((id) => ({ __id__: id })),
  });
}

function migrateLottery() {
  const spec = LOTTERY;
  const { b, root } = setupBuilder(spec.file, path.basename(spec.file, ".prefab"));
  const anchor = b.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === spec.anchor);
  if (anchor < 0) throw new Error(`${spec.file}: 找不到锚点 ${spec.anchor}`);
  if (b.objs[anchor]._children.length) {
    const names = b.objs[anchor]._children.map((r) => b.objs[r.__id__]?._name);
    if (names.some((n) => /^Tab\d$/.test(n || ""))) {
      console.log(`skip ${spec.file}: 锚点下已有静态页签（${names.join(",")}）`);
      return;
    }
  }
  registerExisting(b, anchor, `${b.name}/${spec.anchor}`, spec.anchor);
  const total = spec.texts.length * spec.w + (spec.texts.length - 1) * spec.gap;
  const slots = spec.texts.map((text, i) => {
    const x = -total / 2 + spec.w / 2 + i * (spec.w + spec.gap);
    return b.tabItem(`Tab${i}`, anchor, { x, y: 0, w: spec.w, h: spec.h, fontSize: spec.fontSize, text }).node;
  });
  addStrip(b, anchor, spec, slots);
  finishNewObjects(b, root);
  fs.writeFileSync(path.join(DIALOGS, spec.file), JSON.stringify(b.objs, null, 2) + "\n");
  console.log(`ok ${spec.file}: ${slots.length} 颗静态页签（${spec.texts.join(" / ")}）`);
}

function migrateLeaderboard() {
  const spec = LEADERBOARD;
  const { b, root } = setupBuilder(spec.file, path.basename(spec.file, ".prefab"));
  if (b.objs.some((o) => o && o.__type__ === "cc.Node" && o._name === spec.anchor)) {
    console.log(`skip ${spec.file}: 已有静态页签锚点`);
    return;
  }
  const anchor = b.group(spec.anchor, root, {
    x: spec.x, y: spec.y,
    w: spec.columns.length * spec.w + (spec.columns.length - 1) * spec.gap,
    h: spec.h,
  });
  const slots = spec.texts.map((text, i) => b.tabItem(`Tab${i}`, anchor, {
    x: spec.columns[i], y: 0, w: spec.w, h: spec.h, fontSize: spec.fontSize, text,
  }).node);
  addStrip(b, anchor, spec, slots);
  finishNewObjects(b, root);
  // LeaderboardFrame 组件加 tabsAnchor 引用
  const frameType = scriptType("ui/components/dialogs/LeaderboardFrame.ts.meta");
  let bound = 0;
  for (const o of b.objs) {
    if (o && o.__type__ === frameType) { o.tabsAnchor = { __id__: anchor }; bound += 1; }
  }
  if (!bound) throw new Error(`${spec.file}: 找不到 LeaderboardFrame 组件，tabsAnchor 未绑定`);
  fs.writeFileSync(path.join(DIALOGS, spec.file), JSON.stringify(b.objs, null, 2) + "\n");
  console.log(`ok ${spec.file}: ${slots.length} 颗静态页签（${spec.texts.join(" / ")}），tabsAnchor 已绑定`);
}

migrateLottery();
migrateLeaderboard();
