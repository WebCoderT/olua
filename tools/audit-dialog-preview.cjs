#!/usr/bin/env node
/**
 * 弹窗预览区「内容块」的引用守点（#1667）
 *
 * 为什么需要它：`editor_preview` 里的行 / 卡 / 格子本来是一份份手画的复制 —— 改
 * `lib/ListRow.prefab` 的圆角或列宽，二十多份弹窗的预览不会跟着变；一份行的五件在生成器与
 * `createRow()` 里各写一遍。`SkillListDialog` 从 #1659 起做对了（3 行是 `SkillRow.prefab`
 * 实例），但它是一份弹窗一套断言（`tools/audit-skill-row-prefab.cjs`），推不到别处。
 *
 * 本守点按 `client/tools/lib/prefab-content.cjs` 的 `CONTENT_INSTANCES` 清单全量扫：
 * 1. 清单里的弹窗：实例枚数 / 占位节点形状 / `nestedPrefabInstanceRoots` 登记 /
 *    `_name` 与 `_lpos` override / 必填属性 override（且不等于目标 prefab 的缺省值）/
 *    手画副本节点已删干净
 * 2. **登记纪律**：每份带 `editor_preview` 的弹窗，要么在 `CONTENT_INSTANCES` 里（已改成
 *    引用），要么在 `REMAINING` 里登记「为什么这轮没迁」——新加一份弹窗时两边都不在就红，
 *    逼着当场决定，而不是又悄悄画一份复制（#1667 的分批就是这么排的）
 *
 * 红了怎么修：
 *   内容块断了引用 → 重跑对应生成器（清单里有文件名）
 *   新弹窗没登记   → 往 `CONTENT_INSTANCES` 加一行，或在 `REMAINING` 里写清暂时放置的理由
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "client/assets");
const DIALOGS = path.join(ASSETS, "ui/prefabs/dialogs");

const {
  CONTENT_INSTANCES,
  contentInstanceErrors,
  readPrefab,
} = require(path.join(ROOT, "client/tools/lib/prefab-content.cjs"));

/**
 * 暂时还是手画的弹窗 + 理由（「暂时放置」必须写**重开条件**，不许写「不做」）
 *
 * 分批见 issue #1667：批二 = Card、批三 = TabItem、批四 = 需要新建行 prefab、
 * 批五 = 格子（背包 / 仓库 / 传送）。任何一份挪进 `CONTENT_INSTANCES` 后就要从这里删掉。
 */
const REMAINING = {
  "AchievementDialog.prefab": "批四：行是 bg + name + desc + progress + action 五件，ListRow 装不下，要新建 AchievementRow",
  "AnnouncementBoardDialog.prefab": "批四：条目带选中态 + 未读点，要新建 AnnouncementItem",
  "AttrAllocateDialog.prefab": "批五：格子是「圆点 + 标签 + 数值」三件一行，等格子 prefab",
  "AutoRecycleDialog.prefab": "批五：等级区间带（band）是纯示意美术，不实例化；勾选格子随批五",
  "AutoUseDialog.prefab": "批五：勾选行是 checkbox + 文案，等通用 checkbox prefab",
  "BagDialog.prefab": "批五：77 个格子的 icon / 数量角标结构要新建 BagSlot",
  "FashionDialog.prefab": "批四：卡是 plate + icon + name + state，要新建 FashionCard",
  "MailDialog.prefab": "批四：一行七件（未读点 / 标题 / 正文 / 来源 / 时间 / 领取 / 删除），要新建 MailRow",
  "MallDialog.prefab": "批四：商品卡要新建 MallCard；三个页签随批三改 TabItem",
  "MapTeleportDialog.prefab": "批五：分组标题 + 传送格子，等格子 prefab",
  "QuestDetailDialog.prefab": "批四：任务卡（标题 / 目标 / 奖励 / 交付键）要新建 QuestCard",
  "RankUpgradeDialog.prefab": "批二：左列表卡 = lib/Card.prefab；preview_stage 是动画帧示意，不实例化",
  "RoleInfoDialog.prefab": "批二：两枚开关块随 Card / 勾选 prefab",
  "SettingsDialog.prefab": "批二：行是「名称 + 说明 + 键」三件，等 ListRow 的第三列复用",
  "SkillListDialog.prefab": "已由 tools/audit-skill-row-prefab.cjs 守着（3 行 SkillRow 实例 + 外壳）",
  "SkillShortcutSettingDialog.prefab": "批五：键位格（数字 + 技能名）要新建 ShortcutSlot",
  "SocialDialog.prefab": "批四：帮会行（名称 / 会长 / 人数 / 申请键）要新建 GuildRow",
  "SoulWardrobeDialog.prefab": "批二：左列表卡 = lib/Card.prefab；来源勾选行随批五",
  "TitleUpgradeDialog.prefab": "批二：左列表卡 = lib/Card.prefab",
  "TitleWardrobeDialog.prefab": "批二：左列表卡 = lib/Card.prefab；来源勾选行随批五",
  "WarSoulDialog.prefab": "批二：左列表卡 = lib/Card.prefab",
  "WarehouseDialog.prefab": "批五：同 BagDialog，77 个格子等 BagSlot",
  "WorldMapDialog.prefab": "地图大图 + 路线线是纯示意美术，不实例化；侧栏卡随批二",
};

const errors = [];
const converted = [];

for (const spec of CONTENT_INSTANCES) {
  const objs = readPrefab(`ui/prefabs/dialogs/${spec.prefab}`);
  errors.push(...contentInstanceErrors(objs, spec));
  converted.push(spec.prefab);
}

/** 带 `editor_preview` 的弹窗（整块由 Body.onLoad 隐藏，所以它就是「预览区」的边界） */
function hasPreview(file) {
  const objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  return objs.some((o) => o && o.__type__ === "cc.Node" && o._name === "editor_preview");
}

const previewPrefabs = fs
  .readdirSync(DIALOGS)
  .filter((file) => file.endsWith(".prefab"))
  .filter(hasPreview);

for (const file of previewPrefabs) {
  if (converted.includes(file) || REMAINING[file]) continue;
  errors.push(
    `${file}: 带 editor_preview 但两边都没登记 —— ` +
      `要么往 client/tools/lib/prefab-content.cjs 的 CONTENT_INSTANCES 加一行（内容块改引用），` +
      `要么往本文件的 REMAINING 写清暂时放置的理由与重开条件`,
  );
}
// 登记了但已经不在（改名 / 删了）→ 清单要跟着删，否则「还剩几份」永远是错的
for (const [file, why] of Object.entries(REMAINING)) {
  if (!previewPrefabs.includes(file)) {
    errors.push(`REMAINING 里的 ${file} 已经不存在（或没有 editor_preview 了）—— 删掉这条登记（原理由：${why}）`);
  }
  if (converted.includes(file)) {
    errors.push(`${file} 已经迁完并进了 CONTENT_INSTANCES，但 REMAINING 里还留着一条（理由：${why}）`);
  }
}

if (errors.length) {
  console.error("✗ 弹窗预览的内容块不是引用：\n");
  for (const message of errors) console.error(`  ${message}\n`);
  process.exit(1);
}

console.log(
  `✓ ${converted.length} 份弹窗的预览内容块是组件 prefab 实例（${CONTENT_INSTANCES.map((s) => `${s.prefab.replace(".prefab", "")}×${s.count}`).join(" / ")}）；` +
    `${Object.keys(REMAINING).length} 份登记为待迁（理由与分批见 issue #1667）`,
);
