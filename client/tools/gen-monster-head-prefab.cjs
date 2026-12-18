#!/usr/bin/env node
/**
 * 怪物头顶 UI prefab 生成器（#2271）
 *
 * 产出 `ui/prefabs/hud/MonsterHead.prefab`：旧 `createMonsterHead` / `createMonsterName`
 * 在运行时 `createFlexCol` + `createHpBar` + `createLabel` 拼出来的东西，全部烘进这一份：
 * - `monster_head` 锚点：外槽（lib/GlassPanel 实例 80×4）+ 填充（24 节静态小段 + 组件载体）
 *   + 血量文字（TextLabel 实例 100×8 / 8 号 / 白）；相对 y = +13 / +4
 * - `monster_name_anchor` 锚点：主动红 / 被动黄两态名字（TextLabel 实例 120×14 / 12 号）
 *
 * 位置里的怪物高度是服务端快照数据，由 MonsterHeadView.place() 摆两块锚点：
 * 头顶 = contentSize.height + 14，名字 = monsterBodyLift(monster)。prefab 内的相对几何 /
 * 颜色 / 字号 / 锚点一律不碰。文字与填充色都用改造前的常量快照（.cjs 读不了 TS，改版面同步这里）。
 *
 * prefab / 两个组件的 .meta  uuid 固定，Game.scene 按 prefab uuid 静态注入；
 * 重跑只覆盖 prefab 内容，meta 存在则不动 —— 二次运行幂等，fileId 由身份键派生。
 * 用法：node client/tools/gen-monster-head-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, color, size, vec3, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const PREFAB_REL = "ui/prefabs/hud/MonsterHead.prefab";
const VIEW_REL = "ui/components/hud/MonsterHeadView.ts";
const BAR_REL = "ui/components/hud/MonsterHpBar.ts";
const UUIDS = {
  [PREFAB_REL]: "3f7c1d94-67b0-4a35-9c2e-8d4a6f1b0e27",
  [`${VIEW_REL}.meta`]: "bd31e8a4-5d72-4cb6-a90f-1e3c7f8b6a42",
  [`${BAR_REL}.meta`]: "e8a4c1f6-2b93-4d57-8e0a-6f1b3d9c7a25",
};

/** 旧 createHpBar：80×4，radius 2，外框 T.line[1]，槽底 T.surface.scrim，填充 T.ember[3] */
const BAR = {
  w: 80,
  h: 4,
  y: 13,
  radius: 2,
  fillColor: color(224, 86, 47, 255),
  sampleRatio: 0.6,
};
/** 旧 createMonsterHead 的血量文字 / createMonsterName 的两态 */
const TEXT = {
  hpY: 4,
  hpFontSize: 8,
  hpSample: "10 / 20",
  nameFontSize: 12,
  nameSample: "示例怪物",
  aggressive: color(255, 0, 0, 255),
  passive: color(255, 255, 0, 255),
};

// 组件 meta 先落盘，scriptType 才能从 uuid 派生压缩类型名（meta 已存在则保留编辑器回写值）
ensureMeta(`${VIEW_REL}.meta`, { ver: "4.0.24", importer: "typescript", imported: true, uuid: UUIDS[`${VIEW_REL}.meta`], files: [], subMetas: {}, userData: {} });
ensureMeta(`${BAR_REL}.meta`, { ver: "4.0.24", importer: "typescript", imported: true, uuid: UUIDS[`${BAR_REL}.meta`], files: [], subMetas: {}, userData: {} });

const GLASS_REL = "ui/prefabs/lib/GlassPanel.prefab";
const GLASS_ROOT = "GlassPanel";
const GLASS_COMP = `${GLASS_ROOT}|${scriptType("ui/components/common/GlassPanel.ts.meta")}`;
const VIEW_TYPE = scriptType(`${VIEW_REL}.meta`);
const BAR_TYPE = scriptType(`${BAR_REL}.meta`);

/** meta 只在首次生成时写（编辑器回写过 uuid / userData 后重跑生成器不覆盖） */
function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function main() {
  const b = new PrefabBuilder("MonsterHead");
  // 根挂在怪物节点原点（脚底），尺寸 / 锚点烘死；运行时只 instantiate，不摆根
  const root = b.group("MonsterHead", null, { w: 100, h: 0, anchor: [0.5, 0] });

  // 头顶条锚点：怪物上缘 +14 由 place() 给；内部相对位置与旧 flexCol 一致
  const head = b.group("monster_head", root, { w: 100, h: 15, anchor: [0.5, 0] });
  b.instance(head, {
    rel: GLASS_REL,
    name: "monster_hp_bar",
    overrides: [
      { node: GLASS_ROOT, path: ["_lpos"], value: vec3(0, BAR.y, 0) },
      { node: GLASS_ROOT, path: ["_contentSize"], value: size(BAR.w, BAR.h) },
      { comp: GLASS_COMP, path: ["fill"], value: TOKENS.surface.scrim },
      { comp: GLASS_COMP, path: ["border"], value: TOKENS.line[1] },
      { comp: GLASS_COMP, path: ["radius"], value: BAR.radius },
    ],
  });
  // 填充烘成 24 节静态小段（旧内缩 2/1 → 76×2），组件只按业务比例切段 active
  const fill = b.group("monster_hp_bar_fill", head, { x: 0, y: BAR.y, w: BAR.w, h: BAR.h });
  const segCount = 24;
  const segW = (BAR.w - 4) / segCount;
  const segments = [];
  for (let i = 0; i < segCount; i += 1) {
    segments.push(b.fillRect(`bar_segment_${String(i + 1).padStart(2, "0")}`, fill, {
      x: -(BAR.w - 4) / 2 + segW * (i + 0.5),
      y: 0,
      w: segW,
      h: BAR.h - 2,
      fill: BAR.fillColor,
      active: (i + 1) / segCount <= BAR.sampleRatio + 1e-6,
    }));
  }
  b.custom(BAR_TYPE, fill, {
    segments: segments.map((id) => ({ __id__: id })),
    ratio: BAR.sampleRatio,
  });
  const hpText = b.text("monster_hp_text", head, {
    x: 0,
    y: TEXT.hpY,
    w: 100,
    h: 8,
    fontSize: TEXT.hpFontSize,
    text: TEXT.hpSample,
    color: color(255, 255, 255, 255),
  });

  // 名字两态都烘在同一 prefab；运行时只写文案 + 切 active（两态颜色不同）
  const nameAnchor = b.group("monster_name_anchor", root, { w: 120, h: 14 });
  const nameCommon = { x: 0, y: 0, w: 120, h: 14, fontSize: TEXT.nameFontSize, text: TEXT.nameSample };
  const aggressiveName = b.text("monster_name_aggressive", nameAnchor, { ...nameCommon, color: TEXT.aggressive, active: false });
  const passiveName = b.text("monster_name_passive", nameAnchor, { ...nameCommon, color: TEXT.passive });

  const ref = (id) => ({ __id__: id });
  b.custom(VIEW_TYPE, root, {
    headAnchorNode: ref(head),
    nameAnchorNode: ref(nameAnchor),
    hpTextNode: ref(hpText),
    hpFillNode: ref(fill),
    aggressiveNameNode: ref(aggressiveName),
    passiveNameNode: ref(passiveName),
  });

  const out = b.finish("ui/prefabs/hud");
  ensureMeta(`${PREFAB_REL}.meta`, {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: UUIDS[PREFAB_REL],
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "MonsterHead" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components} dangling=0`);
}

main();
