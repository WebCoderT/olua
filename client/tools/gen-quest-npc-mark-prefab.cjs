#!/usr/bin/env node
/**
 * 生成 NPC 头顶任务标记 prefab：QuestNpcMark.prefab（#2230 / #2213 子项）
 *
 * 改前 `QuestNpcMarks.attach()` 运行时 `UiHelper.createLabel` 拼标记，并写 `fontSize` /
 * `label.color`；编辑器打开看不到标记长什么样。现在两态文字（可接金 `!` / 可交付玉 `?`）、
 * 字号 20、40×26 文本框全烘进这一份 prefab。运行时只 `instantiate` + 摆世界坐标 +
 * `QuestNpcMark.apply()` 切 active。
 *
 * 用法：node client/tools/gen-quest-npc-mark-prefab.cjs（幂等，fileId 由路径派生）
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;
const REL = "ui/prefabs/hud/QuestNpcMark.prefab";
const PREFAB_UUID = "7da748d8-a6ca-4d2c-9b99-95998c3b2dec";

/** 几何 / 字号快照 = 改造前 QuestNpcMarks.ts 的 MARK（.cjs 读不了 TS，改版面同步这里） */
const MARK = {
  name: "QuestNpcMark",
  w: 40,
  h: 26,
  fontSize: T.fontSize.f20,
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

const b = new PrefabBuilder(MARK.name);
const root = b.group(MARK.name, null, { w: MARK.w, h: MARK.h });

// 两态各烘一枚 TextLabel 实例：固定字符 / 字号 / 框尺寸 / 两档颜色都在 prefab 里
const common = {
  x: 0,
  y: 0,
  w: MARK.w,
  h: MARK.h,
  fontSize: MARK.fontSize,
  lineHeight: MARK.h,
};
const available = b.text("quest_npc_mark_available", root, {
  ...common,
  text: "!",
  color: T.gold[4],
});
const ready = b.text("quest_npc_mark_ready", root, {
  ...common,
  text: "?",
  color: T.badge.jade.text,
  active: false,
});

const ref = (id) => ({ __id__: id });
b.custom(scriptType("ui/core/QuestNpcMark.ts.meta"), root, {
  availableNode: ref(available),
  readyNode: ref(ready),
});

const out = b.finish("ui/prefabs/hud");
ensureMeta(`${REL}.meta`, {
  ver: "1.1.50",
  importer: "prefab",
  imported: true,
  uuid: PREFAB_UUID,
  files: [".json"],
  subMetas: {},
  userData: { syncNodeName: MARK.name },
});
console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components} dangling=0`);
