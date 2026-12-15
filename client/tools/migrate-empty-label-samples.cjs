#!/usr/bin/env node
/**
 * 给「样板行 / 固定展示位」里空着的文本 override 烘静态样例（#2180 批次）。
 *
 * 与 RoleCard 同类：这些节点是 prefab 里真实存在的固定信息位 / 样板行，
 * 文本由运行时写，但 prefab 打开时是空串 → 看不到「这一行长什么样」。
 * 运行时照旧覆盖，不切任何逻辑。
 *
 * 口径：样例值一律对照「同 prefab 同组已烘样例」或「运行出口 / 文案模板」，
 *      不许自造与运行时不一致的格式（贵族 noble_tier_value 的教训）。
 *
 * 精确性：Cocos 嵌套实例的 _string override 的 targetInfo.localID 全都相同
 *      （指向嵌套 TextLabel 内部），靠数组顺序推断会填错。这里按
 *      节点._prefab → PrefabInfo.instance → PrefabInstance.propertyOverrides
 *      链路，用相邻 _name override 拿到节点名，再按 prefab+节点名填值。
 *
 * 幂等：目标 override 已有非空值就跳过；重复执行不会覆盖已填内容。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "assets", "ui", "prefabs");

/**
 * 填充映射：prefab 相对路径 -> { 节点名: 示例文本 }
 * 节点名来自同一 PrefabInstance 内最近一个 _name override（实例根用节点自身 _name）。
 */
const SPECS = {
  // ── A 类：同族漏烘（同族其它 prefab 有样例，这几个漏了）──
  "dialogs/LeaderboardRow.prefab": {
    meta: "999999", // 对照 LeaderboardFrame 榜行 value；rank="1"/name="玩家名" 已有
  },
  "lib/WardrobeCard.prefab": {
    name: "初出茅庐", // step="1"/佩戴中/生效中 已有；名字补同族称号样例
  },
  "dialogs/RankUpgradeDialog.prefab": {
    badge_tier: "第 1 阶", // label_rank_progress 口径；info_* 已有样例
  },
  "dialogs/RebirthDialog.prefab": {
    badge_tier: "第 1 转", // label_rebirth_badge_tier = "第 {times} 转"
    card_sample: "已获得",
    info_name: "初出茅庐",
    info_desc: "初出茅庐，锋芒渐露。",
    info_current: "当前阶段：初出茅庐",
  },
  "dialogs/TitleWardrobeDialog.prefab": {
    card_sample: "初出茅庐",
    info_name: "初出茅庐",
    info_desc: "初出茅庐，锋芒渐露。",
    info_current: "当前称号：初出茅庐",
  },
  "dialogs/SoulWardrobeDialog.prefab": {
    card_sample: "战魂·壹阶",
    info_name: "战魂·壹阶",
    info_desc: "战魂初醒，附体增援。",
    info_current: "当前战魂：壹阶 · 战魂·壹阶",
  },
  "dialogs/NobleDialog.prefab": {
    noble_discount_value: "9 折", // 贵族3级 discount=0.9 → nobleDiscountLabel
    noble_threshold_value: "3000 元", // 贵族3级 threshold
    noble_recharge_value: "4135 元", // 对照 noble_progress 示例「已充4135元」
  },

  // ── B 类：样板行（真·变长列表，运行时重建，prefab 里要看得见）──
  "dialogs/AnnouncementNoticeDialog.prefab": {
    item_title: "版本更新公告",
    item_meta: "公告 · 12月15日 10:00",
    item_body: "亲爱的玩家，全新版本已上线。",
  },
  "hud/ChatMessageRow.prefab": {
    Time: "01:37",
    Name: "苍狼",
    Text: "大家好，我在这片沙城等你们！",
  },
  "hud/ChatPickRow.prefab": {
    "Name[inline]": "苍狼",
  },
  "lib/ListRow.prefab": {
    ListRow_name: "玄铁剑",
    ListRow_meta: "等级 20 · 战士",
    ListRow_reward: "×1",
  },

  // ── C 类：数据位样例（用户拍板全修）──
  "GuideOverlay.prefab": {
    guide_title: "移动与探索",
    guide_desc: "点击地面移动，熟悉沙城的操作吧。",
    guide_progress: "1/5",
  },
  "dialogs/WorldMapDialog.prefab": {
    here_label: "你在这里 · 比奇省",
    here_go: "前往",
  },
  "dialogs/LotteryDialog.prefab": {
    lottery_page_indicator: "1/3页 · 共24件",
    lottery_drawn_today: "今日已抽 3 次",
  },
  "dialogs/LeaderboardFrame.prefab": {
    summary: "战力榜 · 你的排名 128",
    label: "名次",
  },
  "dialogs/SkillDetailDialog.prefab": {
    skill_detail_title: "烈火剑法",
    skill_detail_level: "当前等级：1 / 3",
  },
  "hud/AnnouncementMarquee.prefab": {
    MarqueeText: "欢迎来到沙城，祝你好运！",
  },
};

/** 找每个空 _string override 归属的节点名（走 PrefabInstance 链路，同实例内按 _name 分组） */
function locateEmptyStrings(j) {
  const result = []; // {idx, node}
  for (const n of j) {
    if (!(n && n.__type__ === "cc.Node")) continue;
    const pi = n._prefab && typeof n._prefab.__id__ === "number" ? j[n._prefab.__id__] : null;
    const inst = pi && pi.instance ? j[pi.instance.__id__] : null;
    if (!inst) continue;
    let cur = n._name || "(root)";
    for (const r of inst.propertyOverrides || []) {
      const o = j[r.__id__];
      if (!o) continue;
      const p = (o.propertyPath || []).join(".");
      if (p === "_name") cur = o.value;
      if (p === "_string" && o.value === "") result.push({ idx: r.__id__, node: cur });
    }
  }
  // 内联 cc.Label
  for (let idx = 0; idx < j.length; idx++) {
    const o = j[idx];
    if (!(o && o.__type__ === "cc.Label" && o._string === "")) continue;
    for (const n of j) {
      if (n && n.__type__ === "cc.Node" && (n._components || []).some((c) => c.__id__ === idx)) {
        result.push({ idx, node: n._name + "[inline]" });
        break;
      }
    }
  }
  return result;
}

module.exports = { SPECS, locateEmptyStrings };
if (require.main !== module) return; // 作为模块被守点引入时不执行写入

const only = process.argv[2]; // 可选：只处理某个 prefab（相对路径片段），用于试跑
let totalChanged = 0, filesChanged = 0;
for (const [prefab, samples] of Object.entries(SPECS)) {
  if (only && !prefab.includes(only)) continue;
  const file = "client/assets/ui/prefabs/" + prefab;
  const raw = fs.readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const j = JSON.parse(raw);
  const byNode = new Map(locateEmptyStrings(j).map((e) => [e.node, e.idx]));
  let changed = 0;
  for (const [node, value] of Object.entries(samples)) {
    const idx = byNode.get(node);
    if (idx === undefined) {
      console.log(`  [跳过] ${prefab} :: ${node} 未找到空位（可能已填/节点名不符）`);
      continue;
    }
    const o = j[idx];
    if (o.__type__ === "cc.Label") o._string = value;
    else o.value = value;
    changed++;
  }
  if (!changed) continue;
  fs.writeFileSync(file, JSON.stringify(j, null, 2) + eol, "utf8");
  totalChanged += changed;
  filesChanged++;
  console.log(`[改] ${prefab}: ${changed} 处`);
}
console.log(`\n共 ${filesChanged} 个 prefab、${totalChanged} 处空文本已填样例`);
