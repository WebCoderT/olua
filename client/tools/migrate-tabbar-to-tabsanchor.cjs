#!/usr/bin/env node
/**
 * 把弹窗里的 `lib/TabBar.prefab` 嵌套实例换成 ChatBox 同款 `TabsAnchor` 静态页签
 *
 * 背景（用户 2026-12-15 定）：TabBar 固定烘 6 颗槽位，运行时才藏多余的，编辑器里打开
 * prefab 就看到 6 个「页签」；更糟的是在宿主 prefab 里删不掉这些「prefab child of
 * prefabInstance」，会弹 Cocos 警告。改为与 `ChatBox.prefab` 的 `TabsAnchor` 一致：
 * 锚点是普通节点，下面直接摆 N 颗静态页签，数量 = 该窗真实页签数，编辑器里可直接删改。
 *
 * 保留 `TabStrip` 组件在锚点上，slots 指这些静态页签 —— 各弹窗 TS 一行不用改，
 * `tabBar.setup({...})` / `itemAt()` / `setDot()` 全部照旧。Lottery / Leaderboard
 * 的运行时动态建条也由 `migrate-dynamic-tabs-to-static.cjs` 迁完，TabBar.prefab 已删除。
 *
 * 幂等：找不到 TabBar 实例就跳过；重复跑不会重复追加页签。
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, vec3, size } = require("./lib/prefab-builder.cjs");
const { compactObjs } = require("./lib/text-instance-convert.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const DIALOGS = path.join(ASSETS, "ui/prefabs/dialogs");
const TAB_BAR_META = path.join(ASSETS, "ui/prefabs/lib/TabBar.prefab.meta");
const TAB_BAR_UUID = fs.existsSync(TAB_BAR_META)
  ? JSON.parse(fs.readFileSync(TAB_BAR_META, "utf8")).uuid
  : null;
const TAB_STRIP = scriptType("ui/components/dialogs/TabStrip.ts.meta");


/** 每窗真实页签文案（与 configs 同源；这里是 CJS 生成器抄本，改 configs 记得同步） */
const SPECS = {
  "AchievementDialog.prefab": { texts: ["战斗", "成长", "探索"] },
  "MailDialog.prefab": { texts: ["全部", "系统", "奖励", "社交", "战斗"], dot: true },
  "PartyDialog.prefab": { texts: ["队 员", "邀 请"] },
  "QuestDialog.prefab": { texts: ["进行中", "可 接"] },
  "ReportDialog.prefab": { texts: ["骚扰辱骂", "外挂刷资源", "名字违规", "其他"] },
  "SocialDialog.prefab": { texts: ["帮 会", "好 友", "敌 人", "附 近", "黑名单"] },
  "SoulWardrobeDialog.prefab": { texts: ["全部", "已获得"], anchor: "soul_wardrobe_list_tabs" },
  "TitleWardrobeDialog.prefab": { texts: ["全部", "已获得"] },
  "WardrobeOverviewDialog.prefab": { texts: ["全部", "已获得"] },
};

const rootOf = (objs) => objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
const unref = (arr, idx) => arr && (arr = arr.filter((r) => r && r.__id__ !== idx));

function migrate(name, spec) {
  const file = path.join(DIALOGS, name);
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const info = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === TAB_BAR_UUID);
  if (!info) {
    console.log(`skip ${name}: 没有 TabBar 实例（已迁移或本来就没有）`);
    return;
  }
  const stubIdx = info.root.__id__;
  const instIdx = info.instance.__id__;
  const stub = objs[stubIdx];
  const inst = objs[instIdx];
  if (!stub || !inst) throw new Error(`${name}: TabBar 实例结构不完整`);

  const values = {};
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (!ov) continue;
    values[ov.propertyPath.join(".")] = ov.value;
  }
  const itemWidth = values.itemWidth ?? 84;
  const itemHeight = values.itemHeight ?? 26;
  const gap = values.gap ?? 6;
  const fontSize = values.fontSize ?? 12;
  const pos = values._lpos ?? stub._lpos ?? { x: 0, y: 0, z: 0 };
  const texts = spec.texts;
  const n = texts.length;
  const total = n * itemWidth + (n - 1) * gap;
  const anchorName = spec.anchor || stub._name || `${path.basename(name, ".prefab")}_tabs`;
  const rootIdx = rootOf(objs);
  if (rootIdx < 1) throw new Error(`${name}: 找不到根节点`);

  const b = new PrefabBuilder(path.basename(name, ".prefab"));
  b.objs = objs;
  b.nodePaths = new Map([[rootIdx, b.name]]);
  b.nodeSlots = [];
  b.compSlots = [];
  b.nestedRoots = [];
  b.instanceCounts = new Map();
  b.mounting = null;

  const anchor = b.group(anchorName, rootIdx, { x: pos.x, y: pos.y, w: total, h: itemHeight });
  const slots = [];
  texts.forEach((text, i) => {
    const x = -total / 2 + itemWidth / 2 + i * (itemWidth + gap);
    const { node, item } = b.tabItem(`Tab${i}`, anchor, {
      x, y: 0, w: itemWidth, h: itemHeight, fontSize, text,
    });
    if (spec.dot) {
      const dot = b.instance(node, {
        rel: "ui/prefabs/lib/Dot.prefab",
        name: "TabDot",
        overrides: [
          { node: "Dot", path: ["_name"], value: "TabDot" },
          { node: "Dot", path: ["_lpos"], value: vec3(14, 10, 0) },
          { node: "Dot", path: ["_contentSize"], value: size(16, 16) },
          { node: "Dot", path: ["_active"], value: false },
        ],
      });
      b.objs[item].dotNode = { __id__: dot };
    }
    slots.push(node);
  });
  b.custom(TAB_STRIP, anchor, {
    gap, itemWidth, itemHeight, fontSize,
    slots: slots.map((id) => ({ __id__: id })),
  });

  // 只补新节点的 PrefabInfo / CompPrefabInfo，不全量 finish（会覆盖已有根信息）
  for (const slot of b.nodeSlots) {
    const pid = b.add({
      __type__: "cc.PrefabInfo",
      root: { __id__: rootIdx },
      asset: { __id__: 0 },
      fileId: require("./lib/prefab-builder.cjs").stableFileId(slot.key),
      instance: null,
      targetOverrides: null,
    });
    b.objs[slot.id]._prefab = { __id__: pid };
  }
  for (const slot of b.compSlots) {
    const pid = b.add({ __type__: "cc.CompPrefabInfo", fileId: require("./lib/prefab-builder.cjs").stableFileId(slot.key) });
    b.objs[slot.id].__prefab = { __id__: pid };
  }

  const rootInfo = objs[objs[rootIdx]._prefab.__id__];
  const nested = new Set((rootInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));
  nested.delete(stubIdx);
  for (const id of b.nestedRoots) nested.add(id);
  rootInfo.nestedPrefabInstanceRoots = nested.size ? [...nested].map((id) => ({ __id__: id })) : null;

  // 旧 TabBar stub 曾经作为 mountedChildren 挂进 DialogFrame 实例；新锚点是普通节点，
  // 不能登记在 mountedChildren 里（audit-prefab-nesting 会红），直接从挂载表移除。
  for (const o of objs) {
    if (o && o.__type__ === "cc.MountedChildrenInfo" && Array.isArray(o.nodes)) {
      o.nodes = o.nodes.filter((r) => r && r.__id__ !== stubIdx);
    }
  }

  // mountedChildren 只登记嵌套实例；旧 TabBar stub 若被挂进外壳，改成静态锚点后必须摘掉
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.PrefabInstance") continue;
    for (const ref of o.mountedChildren ?? []) {
      const info = objs[ref.__id__];
      if (info && Array.isArray(info.nodes)) info.nodes = info.nodes.filter((r) => r && r.__id__ !== stubIdx);
    }
  }

  // Body 的 tabBarNode 等字段指向旧 stub → 改指新锚点
  for (const o of objs) {
    if (!o) continue;
    for (const key of Object.keys(o)) {
      const v = o[key];
      if (v && typeof v === "object" && v.__id__ === stubIdx) o[key] = { __id__: anchor };
      else if (Array.isArray(v)) v.forEach((el, i) => { if (el && el.__id__ === stubIdx) v[i] = { __id__: anchor }; });
    }
  }

  // 关键修复：上面把 stubIdx 的引用整体替换成 anchor 后，根 _children 里会出现两次 anchor
  // （一次来自 b.group 新增、一次来自 stub 改 id）。同一节点挂两次会让 Cocos 实例化时
  // 节点树遍历死循环（打开弹窗 / prefab 单独打开都卡死）。所有节点的 _children 去重。
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.Node" || !Array.isArray(o._children)) continue;
    const seen = new Set();
    o._children = o._children.filter((r) => {
      const id = r && r.__id__;
      if (id === undefined || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  const drop = new Set([stubIdx, instIdx, objs.indexOf(info)]);
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (!ov) continue;
    drop.add(ref.__id__);
    if (ov.targetInfo) drop.add(ov.targetInfo.__id__);
  }
  compactObjs(objs, drop);
  fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
  console.log(`ok ${name}: ${n} 颗静态页签（${texts.join(" / ")}），锚点 ${anchorName}`);
}

for (const [name, spec] of Object.entries(SPECS)) migrate(name, spec);
