#!/usr/bin/env node
/**
 * 把「打开 prefab 看不到的内容」烘成静态预览件（#2179 清单批处理）。
 *
 * 口径：只往既有的空容器里追加样例节点，不改运行时逻辑 —— 这些容器本来就是
 * `clearChildren` 后按数据重建的变长列表（DYNAMIC_CONTENT），prefab 里的样例是
 * 「首屏所见」，运行时开窗会被真实数据替换。固定档位/页签等真正固定内容仍走
 * 生成器整份烘进 prefab 的老路（见 gen-noble-dialog-prefab.cjs）。
 *
 * 幂等：同名样例已在位就跳过；重复执行不会再增加节点。
 */
const fs = require("fs");
const patch = require("./lib/prefab-patch.cjs");

const C = {
  fill: { r: 34, g: 26, b: 17, a: 255 },
  fill2: { r: 44, g: 33, b: 22, a: 255 },
  border: { r: 110, g: 82, b: 40, a: 255 },
  gold: { r: 232, g: 200, b: 135, a: 255 },
  text: { r: 237, g: 226, b: 204, a: 255 },
  dim: { r: 237, g: 226, b: 204, a: 148 },
  jade: { r: 111, g: 191, b: 142, a: 255 },
};

/** 一枚带底板的卡片（底板 + 若干 TextLabel 实例），全在 prefab 里可见 */
function card(b, parent, opt) {
  const { name, x = 0, y = 0, w, h, fill = C.fill, border = C.border, radius = 6 } = opt;
  const node = b.group(name, parent, { x, y, w, h });
  b.glassPanel(`${name}_plate`, node, { w, h, fill, border, radius });
  for (const t of opt.texts ?? []) {
    b.text(`${name}_${t.key}`, node, {
      x: t.x ?? 0, y: t.y ?? 0, w: t.w ?? Math.max(20, w - 16), h: t.h ?? 20,
      text: t.text ?? "", fontSize: t.size ?? 13, color: t.color ?? C.text,
      hAlign: t.align ?? 1, overflow: 0,
      ...(t.wrap ? { overflow: 3, wrap: true } : {}),
    });
  }
  return node;
}

/** 纵向列表样例：容器里放一枚 grid 组 + N 行，避免 Layout 把样例行重新排掉 */
function rows(b, parent, opt) {
  const { name, w, h, rowH, samples, x = 0, y = 0, columns = 1 } = opt;
  const grid = b.group(name, parent, { x, y, w, h });
  samples.forEach((s, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    card(b, grid, {
      name: `${name}_row_${i + 1}`,
      x: (col - (columns - 1) / 2) * (w / columns),
      y: -(row + 0.5) * rowH + h / 2,
      w: w / columns - 8, h: rowH - 6,
      texts: s,
    });
  });
  return grid;
}

const SPECS = [
  {
    prefab: "ui/prefabs/dialogs/FashionDialog.prefab",
    container: "fashion_list_content",
    sample: "fashion_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "fashion_static_grid", w: 554, h: 362, rowH: 158, columns: 4,
      samples: [
        [{ key: "label", text: "粗布衣", y: -24, size: 13 }, { key: "state", text: "已穿戴", y: -56, size: 10, color: C.jade }],
        [{ key: "label", text: "青云袍", y: -24, size: 13 }, { key: "state", text: "可穿戴", y: -56, size: 10, color: C.dim }],
        [{ key: "label", text: "玄铁甲", y: -24, size: 13 }, { key: "state", text: "未拥有", y: -56, size: 10, color: C.dim }],
        [{ key: "label", text: "霓裳羽衣", y: -24, size: 13 }, { key: "state", text: "未拥有", y: -56, size: 10, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/MailDialog.prefab",
    container: "mail_list_content",
    sample: "mail_static_grid",
    build: (b, parent) => {
      rows(b, parent, {
        name: "mail_static_tabs", w: 550, h: 44, rowH: 44, columns: 5, y: 170,
        samples: [
          [{ key: "label", text: "系统", size: 13, color: C.gold }],
          [{ key: "label", text: "好友", size: 13 }],
          [{ key: "label", text: "帮会", size: 13 }],
          [{ key: "label", text: "交易", size: 13 }],
          [{ key: "label", text: "公告", size: 13 }],
        ],
      });
      rows(b, parent, {
        name: "mail_static_grid", w: 550, h: 300, rowH: 74, y: -40,
        samples: [
          [{ key: "title", text: "欢迎来到传奇", y: 18, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "系统 · 今天 10:00", y: -12, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "未读", y: 4, size: 12, align: 2, x: 230, w: 60, color: C.jade }],
          [{ key: "title", text: "帮会战邀请", y: 18, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "帮会 · 昨天 20:30", y: -12, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "已读", y: 4, size: 12, align: 2, x: 230, w: 60, color: C.dim }],
          [{ key: "title", text: "元宝到账通知", y: 18, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "交易 · 昨天 09:12", y: -12, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "未读", y: 4, size: 12, align: 2, x: 230, w: 60, color: C.jade }],
        ],
      });
    },
  },
  {
    prefab: "ui/prefabs/dialogs/QuestDialog.prefab",
    container: "quest_list_content",
    sample: "quest_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "quest_static_grid", w: 550, h: 352, rowH: 76,
      samples: [
        [{ key: "name", text: "初入江湖", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "主线 · 等级 5", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "reward", text: "经验 500", y: 4, size: 12, align: 2, x: 220, w: 100, color: C.gold }],
        [{ key: "name", text: "剿灭山贼", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "支线 · 0/10", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "reward", text: "银两 200", y: 4, size: 12, align: 2, x: 220, w: 100, color: C.gold }],
        [{ key: "name", text: "拜师学艺", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "日常 · 可交付", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "reward", text: "声望 30", y: 4, size: 12, align: 2, x: 220, w: 100, color: C.jade }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/ZoneSelectDialog.prefab",
    container: "zone_select_list_content",
    sample: "zone_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "zone_static_grid", w: 496, h: 356, rowH: 64,
      samples: [
        [{ key: "name", text: "一区 · 烽火连城", y: 12, size: 14, align: 0, x: -160, w: 260 }, { key: "meta", text: "推荐 · 流畅", y: -14, size: 11, align: 0, x: -160, w: 260, color: C.jade }],
        [{ key: "name", text: "二区 · 龙腾四海", y: 12, size: 14, align: 0, x: -160, w: 260 }, { key: "meta", text: "繁忙", y: -14, size: 11, align: 0, x: -160, w: 260, color: C.dim }],
        [{ key: "name", text: "三区 · 剑指天下", y: 12, size: 14, align: 0, x: -160, w: 260 }, { key: "meta", text: "新服", y: -14, size: 11, align: 0, x: -160, w: 260, color: C.gold }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/WarehouseDialog.prefab",
    container: "warehouse_dialog_scroll_content",
    sample: "warehouse_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "warehouse_static_grid", w: 582, h: 330, rowH: 74, columns: 4,
      samples: Array.from({ length: 8 }, (_, i) => [
        { key: "name", text: i === 0 ? "玄铁剑" : "存放物品", y: 6, size: 11 },
        { key: "count", text: i === 0 ? "×1" : "×0", y: -16, size: 10, color: C.dim },
      ]),
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AchievementDialog.prefab",
    container: "achievement_list_content",
    sample: "achievement_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "achievement_static_grid", w: 554, h: 352, rowH: 76,
      samples: [
        [{ key: "name", text: "初露锋芒", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "等级达到 10", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "已达成", y: 4, size: 12, align: 2, x: 220, w: 90, color: C.jade }],
        [{ key: "name", text: "身经百战", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "击败 100 名怪物", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "0/100", y: 4, size: 12, align: 2, x: 220, w: 90, color: C.dim }],
        [{ key: "name", text: "富甲一方", y: 16, size: 14, align: 0, x: -170, w: 220 }, { key: "meta", text: "累计充值 1000 元", y: -14, size: 11, align: 0, x: -170, w: 220 }, { key: "state", text: "未达成", y: 4, size: 12, align: 2, x: 220, w: 90, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AnnouncementNoticeDialog.prefab",
    container: "announcement_notice_list",
    sample: "notice_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "notice_static_grid", w: 548, h: 255, rowH: 68,
      samples: [
        [{ key: "title", text: "版本更新公告", y: 16, size: 14, align: 0, x: -170, w: 260 }, { key: "meta", text: "2026-12-15", y: -14, size: 11, align: 0, x: -170, w: 260, color: C.dim }],
        [{ key: "title", text: "双倍经验活动", y: 16, size: 14, align: 0, x: -170, w: 260 }, { key: "meta", text: "2026-12-14", y: -14, size: 11, align: 0, x: -170, w: 260, color: C.dim }],
        [{ key: "title", text: "服务器维护通知", y: 16, size: 14, align: 0, x: -170, w: 260 }, { key: "meta", text: "2026-12-12", y: -14, size: 11, align: 0, x: -170, w: 260, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AutoRecycleDialog.prefab",
    container: "auto_recycle_list_content",
    sample: "recycle_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "recycle_static_grid", w: 474, h: 260, rowH: 64,
      samples: [
        [{ key: "name", text: "白色装备", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "已开启", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.jade }],
        [{ key: "name", text: "低级药水", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "已开启", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.jade }],
        [{ key: "name", text: "蓝色装备", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "关闭", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AutoUseDialog.prefab",
    container: "auto_use_list_content",
    sample: "autouse_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "autouse_static_grid", w: 474, h: 260, rowH: 64,
      samples: [
        [{ key: "name", text: "金创药", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "生命低于 60%", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.jade }],
        [{ key: "name", text: "魔法药", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "魔法低于 50%", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.jade }],
        [{ key: "name", text: "疗伤药", y: 12, size: 13, align: 0, x: -160, w: 240 }, { key: "state", text: "关闭", y: -14, size: 11, align: 0, x: -160, w: 240, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/LotteryResultDialog.prefab",
    container: "lottery_result_grid",
    sample: "lottery_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "lottery_static_grid", w: 596, h: 94, rowH: 94, columns: 6,
      samples: Array.from({ length: 6 }, (_, i) => [
        { key: "name", text: i === 0 ? "赤月戒指" : "中奖物品", y: 8, size: 10 },
        { key: "count", text: i === 0 ? "×1" : "×0", y: -18, size: 10, color: C.dim },
      ]),
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AnnouncementBoardDialog.prefab",
    container: "announcement_list_content",
    sample: "board_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "board_static_grid", w: 196, h: 300, rowH: 56,
      samples: [
        [{ key: "title", text: "版本更新", y: 0, size: 12 }],
        [{ key: "title", text: "双倍经验", y: 0, size: 12 }],
        [{ key: "title", text: "维护通知", y: 0, size: 12 }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/SkillDetailDialog.prefab",
    container: "skill_detail_content",
    sample: "skill_detail_static",
    build: (b, parent) => {
      card(b, parent, {
        name: "skill_detail_static", y: 130, w: 554, h: 90,
        texts: [
          { key: "title", text: "烈火剑法", y: 22, size: 16, align: 0, x: -180, w: 180, color: C.gold },
          { key: "meta", text: "战士 · 主动 · 35 级", y: -12, size: 12, align: 0, x: -180, w: 240 },
        ],
      });
      card(b, parent, {
        name: "skill_detail_body", y: -20, w: 554, h: 160,
        texts: [
          { key: "desc", text: "调用烈火之力斩击目标，造成高额物理伤害。", y: 50, size: 13, align: 0, x: -250, w: 500, wrap: true },
          { key: "level", text: "当前等级：1 / 3", y: 0, size: 12, align: 0, x: -250, w: 300 },
          { key: "cost", text: "消耗：魔法 20", y: -34, size: 12, align: 0, x: -250, w: 300, color: C.dim },
        ],
      });
    },
  },
  {
    prefab: "ui/prefabs/dialogs/QuestDetailDialog.prefab",
    container: "quest_detail_list_content",
    sample: "quest_detail_static",
    build: (b, parent) => {
      card(b, parent, {
        name: "quest_detail_static", w: 440, h: 120, y: 130,
        texts: [
          { key: "title", text: "初入江湖", y: 26, size: 16, align: 0, x: -180, w: 220, color: C.gold },
          { key: "meta", text: "主线 · 等级 5", y: -8, size: 12, align: 0, x: -180, w: 220 },
          { key: "state", text: "进行中", y: -38, size: 12, align: 0, x: -180, w: 220, color: C.jade },
        ],
      });
      card(b, parent, {
        name: "quest_detail_goal", w: 440, h: 90, y: -20,
        texts: [
          { key: "goal", text: "击败怪物 0/10", y: 16, size: 13, align: 0, x: -180, w: 260 },
          { key: "reward", text: "奖励：经验 500 · 银两 200", y: -18, size: 12, align: 0, x: -180, w: 300, color: C.gold },
        ],
      });
    },
  },
  {
    prefab: "ui/prefabs/dialogs/WorldMapDialog.prefab",
    container: "world_map_area",
    sample: "world_map_static",
    build: (b, parent) => rows(b, parent, {
      name: "world_map_static", w: 300, h: 480, rowH: 96, columns: 3, x: -300,
      samples: [
        [{ key: "name", text: "比奇省", y: 10, size: 14 }],
        [{ key: "name", text: "沃玛森林", y: 10, size: 14 }],
        [{ key: "name", text: "毒蛇山谷", y: 10, size: 14 }],
        [{ key: "name", text: "盟重省", y: 10, size: 14 }],
        [{ key: "name", text: "石墓阵", y: 10, size: 14 }],
        [{ key: "name", text: "沙巴克", y: 10, size: 14 }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/LeaderboardFrame.prefab",
    container: "list_slot",
    sample: "leaderboard_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "leaderboard_static_grid", w: 554, h: 246, rowH: 58,
      samples: [
        [{ key: "rank", text: "1", y: 0, size: 14, align: 0, x: -240, w: 30, color: C.gold }, { key: "name", text: "榜首玩家", y: 0, size: 13, align: 0, x: -150, w: 180 }, { key: "value", text: "999999", y: 0, size: 13, align: 2, x: 230, w: 100, color: C.gold }],
        [{ key: "rank", text: "2", y: 0, size: 14, align: 0, x: -240, w: 30 }, { key: "name", text: "第二名玩家", y: 0, size: 13, align: 0, x: -150, w: 180 }, { key: "value", text: "888888", y: 0, size: 13, align: 2, x: 230, w: 100 }],
        [{ key: "rank", text: "3", y: 0, size: 14, align: 0, x: -240, w: 30 }, { key: "name", text: "第三名玩家", y: 0, size: 13, align: 0, x: -150, w: 180 }, { key: "value", text: "777777", y: 0, size: 13, align: 2, x: 230, w: 100 }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/WardrobeOverviewDialog.prefab",
    container: "wardrobe_list_content",
    sample: "wardrobe_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "wardrobe_static_grid", w: 150, h: 332, rowH: 64,
      samples: [
        [{ key: "name", text: "时装", y: 10, size: 12 }],
        [{ key: "name", text: "头饰", y: 10, size: 12 }],
        [{ key: "name", text: "武器外观", y: 10, size: 12 }],
        [{ key: "name", text: "翅膀", y: 10, size: 12 }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/RoleInfoDialog.prefab",
    container: "role_alloc_rows",
    sample: "role_alloc_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "role_alloc_static_grid", w: 182, h: 240, rowH: 56,
      samples: [
        [{ key: "name", text: "力量", y: 10, size: 12, align: 0, x: -50, w: 60 }, { key: "value", text: "10", y: 10, size: 12, align: 2, x: 65, w: 40, color: C.gold }],
        [{ key: "name", text: "敏捷", y: 10, size: 12, align: 0, x: -50, w: 60 }, { key: "value", text: "10", y: 10, size: 12, align: 2, x: 65, w: 40, color: C.gold }],
        [{ key: "name", text: "体力", y: 10, size: 12, align: 0, x: -50, w: 60 }, { key: "value", text: "10", y: 10, size: 12, align: 2, x: 65, w: 40, color: C.gold }],
        [{ key: "name", text: "智力", y: 10, size: 12, align: 0, x: -50, w: 60 }, { key: "value", text: "10", y: 10, size: 12, align: 2, x: 65, w: 40, color: C.gold }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/NobleDialog.prefab",
    container: "noble_status_slot",
    sample: "noble_static_privilege",
    build: (b, parent) => card(b, parent, {
      name: "noble_static_privilege", w: 84, h: 26,
      texts: [{ key: "label", text: "特权", size: 11, color: C.gold }],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/MallDialog.prefab",
    container: "mall_tabs",
    sample: "mall_static_tabs",
    build: (b, parent) => rows(b, parent, {
      name: "mall_static_tabs", w: 540, h: 40, rowH: 40, columns: 5,
      samples: [
        [{ key: "label", text: "热卖", size: 13, color: C.gold }],
        [{ key: "label", text: "装备", size: 13 }],
        [{ key: "label", text: "消耗", size: 13 }],
        [{ key: "label", text: "礼包", size: 13 }],
        [{ key: "label", text: "兑换", size: 13 }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/PartyDialog.prefab",
    container: "party_summary",
    sample: "party_static_summary",
    mount: true,
    build: (b, parent) => card(b, parent, {
      name: "party_static_summary", w: 554, h: 44,
      texts: [
        { key: "label", text: "我的队伍", x: -220, y: 0, size: 13, align: 0, w: 160 },
        { key: "value", text: "队长 · 3/5 人", x: 190, y: 0, size: 12, align: 2, w: 160, color: C.jade },
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AnnouncementBoardDialog.prefab",
    container: "announcement_body_scroll_content",
    sample: "board_static_body",
    build: (b, parent) => card(b, parent, {
      name: "board_static_body", w: 338, h: 280,
      texts: [
        { key: "title", text: "版本更新公告", y: 112, size: 15, align: 0, x: -154, w: 300, color: C.gold },
        { key: "p1", text: "本次更新新增时装衣柜、称号衣柜与跨服区服选择。", y: 48, size: 13, align: 0, x: -154, w: 300, wrap: true, h: 60 },
        { key: "p2", text: "优化了贵族弹窗的展示与背包物品详情层级。", y: -40, size: 13, align: 0, x: -154, w: 300, wrap: true, h: 60 },
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/SocialDialog.prefab",
    container: "social_page_guild",
    sample: "social_static_guild",
    build: (b, parent) => rows(b, parent, {
      name: "social_static_guild", w: 560, h: 380, rowH: 70,
      samples: [
        [{ key: "name", text: "帮会名称", y: 14, size: 14, align: 0, x: -200, w: 240 }, { key: "meta", text: "会长 · 28 人", y: -14, size: 11, align: 0, x: -200, w: 240, color: C.dim }],
        [{ key: "name", text: "申请列表", y: 14, size: 14, align: 0, x: -200, w: 240 }, { key: "meta", text: "2 条待处理", y: -14, size: 11, align: 0, x: -200, w: 240, color: C.jade }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/SocialSection.prefab",
    container: "sec_list",
    sample: "sec_static_rows",
    build: (b, parent) => rows(b, parent, {
      name: "sec_static_rows", w: 550, h: 220, rowH: 64,
      samples: [
        [{ key: "name", text: "玩家昵称", y: 12, size: 13, align: 0, x: -190, w: 240 }, { key: "meta", text: "等级 35 · 在线", y: -14, size: 11, align: 0, x: -190, w: 240, color: C.dim }],
        [{ key: "name", text: "好友玩家", y: 12, size: 13, align: 0, x: -190, w: 240 }, { key: "meta", text: "等级 28 · 离线", y: -14, size: 11, align: 0, x: -190, w: 240, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/GuildPanel.prefab",
    container: "guild_list_section",
    sample: "guild_static_list",
    mount: true,
    build: (b, parent) => rows(b, parent, {
      name: "guild_static_list", w: 560, h: 300, rowH: 70,
      samples: [
        [{ key: "name", text: "帮会名称", y: 12, size: 14, align: 0, x: -200, w: 260 }, { key: "meta", text: "28 人 · 会长", y: -14, size: 11, align: 0, x: -200, w: 260, color: C.dim }],
        [{ key: "name", text: "另一个帮会", y: 12, size: 14, align: 0, x: -200, w: 260 }, { key: "meta", text: "15 人", y: -14, size: 11, align: 0, x: -200, w: 260, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/GuildPanel.prefab",
    container: "guild_member_section",
    sample: "guild_static_member",
    mount: true,
    build: (b, parent) => rows(b, parent, {
      name: "guild_static_member", w: 560, h: 220, rowH: 62,
      samples: [
        [{ key: "name", text: "帮会成员", y: 10, size: 13, align: 0, x: -200, w: 260 }, { key: "meta", text: "会长 · 等级 40", y: -14, size: 11, align: 0, x: -200, w: 260, color: C.gold }],
        [{ key: "name", text: "成员玩家", y: 10, size: 13, align: 0, x: -200, w: 260 }, { key: "meta", text: "会员 · 等级 30", y: -14, size: 11, align: 0, x: -200, w: 260, color: C.dim }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/GuildPanel.prefab",
    container: "guild_applicant_section",
    sample: "guild_static_applicant",
    mount: true,
    build: (b, parent) => rows(b, parent, {
      name: "guild_static_applicant", w: 560, h: 150, rowH: 62,
      samples: [
        [{ key: "name", text: "申请玩家", y: 10, size: 13, align: 0, x: -200, w: 260 }, { key: "meta", text: "等级 25 · 待审核", y: -14, size: 11, align: 0, x: -200, w: 260, color: C.jade }],
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/WardrobeOverviewDialog.prefab",
    container: "wardrobe_info_slot",
    sample: "wardrobe_static_info",
    build: (b, parent) => card(b, parent, {
      name: "wardrobe_static_info", w: 360, h: 150, x: 180, y: 120,
      texts: [
        { key: "name", text: "当前外观：青云袍", y: 36, size: 14, align: 0, x: -160, w: 300, color: C.gold },
        { key: "meta", text: "来源：商城", y: 0, size: 12, align: 0, x: -160, w: 300 },
        { key: "state", text: "已穿戴", y: -36, size: 12, align: 0, x: -160, w: 300, color: C.jade },
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/WardrobeOverviewDialog.prefab",
    container: "wardrobe_attribute_slot",
    sample: "wardrobe_static_attribute",
    build: (b, parent) => card(b, parent, {
      name: "wardrobe_static_attribute", w: 360, h: 160, x: 180, y: -60,
      texts: [
        { key: "a", text: "攻击 +12", y: 40, size: 13, align: 0, x: -160, w: 300 },
        { key: "b", text: "防御 +8", y: 0, size: 13, align: 0, x: -160, w: 300 },
        { key: "c", text: "生命 +100", y: -40, size: 13, align: 0, x: -160, w: 300 },
      ],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/WardrobeOverviewDialog.prefab",
    container: "wardrobe_animation_slot",
    sample: "wardrobe_static_anim",
    build: (b, parent) => card(b, parent, {
      name: "wardrobe_static_anim", w: 300, h: 220,
      texts: [{ key: "label", text: "外观展示", y: -70, size: 12, color: C.dim }],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/RoleInfoDialog.prefab",
    container: "in_show_slot",
    sample: "role_static_show",
    build: (b, parent) => card(b, parent, {
      name: "role_static_show", w: 316, h: 438,
      texts: [
        { key: "name", text: "角色展示", y: 170, size: 14, color: C.gold },
        { key: "hint", text: "当前外观预览", y: -180, size: 12, color: C.dim },
      ],
    }),
  },
  {
    prefab: "ui/prefabs/hud/QuestTracker.prefab",
    container: "QuestTracker",
    sample: "quest_tracker_static_row_1",
    build: (b, parent) => {
      const samples = [
        ["初入江湖", "0/10"],
        ["剿灭山贼", "3/10"],
        ["拜师学艺", "可交付"],
      ];
      samples.forEach(([name, progress], i) => {
        card(b, parent, {
          name: `quest_tracker_static_row_${i + 1}`,
          x: 0, y: -56 - i * 28, w: 326, h: 24, radius: 2,
          texts: [
            { key: "name", text: name, x: -80, w: 160, size: 12, align: 0 },
            { key: "progress", text: progress, x: 110, w: 100, size: 11, align: 2, color: i === 2 ? C.jade : C.dim },
          ],
        });
      });
    },
  },
  {
    prefab: "ui/prefabs/dialogs/MallDialog.prefab",
    container: "mall_list",
    sample: "mall_static_grid",
    build: (b, parent) => rows(b, parent, {
      name: "mall_static_grid", w: 548, h: 270, rowH: 126, columns: 4, y: -20,
      samples: Array.from({ length: 8 }, (_, i) => [
        { key: "name", text: i === 0 ? "玄铁剑" : "商城物品", y: 18, size: 12 },
        { key: "price", text: i === 0 ? "100 元宝" : "—", y: -18, size: 11, color: C.gold },
      ]),
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/NobleDialog.prefab",
    container: "noble_title_slot",
    sample: "noble_static_title",
    build: (b, parent) => card(b, parent, {
      name: "noble_static_title", w: 84, h: 26,
      texts: [{ key: "label", text: "专属称号", size: 11, color: C.gold }],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/NobleDialog.prefab",
    container: "noble_effect_slot",
    sample: "noble_static_effect",
    build: (b, parent) => card(b, parent, {
      name: "noble_static_effect", w: 84, h: 26,
      texts: [{ key: "label", text: "专属特效", size: 11, color: C.gold }],
    }),
  },
  {
    prefab: "ui/prefabs/dialogs/AchievementDialog.prefab",
    container: "achievement_summary",
    sample: "achievement_static_summary",
    mount: true,
    build: (b, parent) => card(b, parent, {
      name: "achievement_static_summary", w: 554, h: 44,
      texts: [
        { key: "label", text: "已达成 12 / 30", x: -200, y: 0, size: 13, align: 0, w: 240 },
        { key: "point", text: "成就点 360", x: 200, y: 0, size: 12, align: 2, w: 200, color: C.gold },
      ],
    }),
  },
];

function main() {
  let changed = 0;
  for (const spec of SPECS) {
    const ctx = patch.load(spec.prefab);
    const parent = patch.findNode(ctx.b.objs, spec.container);
    if (parent < 0) throw new Error(`${spec.prefab}: 找不到容器 ${spec.container}`);
    if (patch.hasChild(ctx.b.objs, parent, spec.sample)) {
      console.log(`skip ${spec.prefab} (${spec.sample} 已在位)`);
      continue;
    }
    if (spec.mount) ctx.b.mountChildren(parent, () => spec.build(ctx.b, parent));
    else spec.build(ctx.b, parent);
    const stat = patch.commit(ctx);
    changed++;
    console.log(`ok ${spec.prefab}: +${stat.nodes} nodes / +${stat.comps} comps`);
  }
  console.log(`done: ${changed} prefabs changed`);
}

if (require.main === module) main();
module.exports = { SPECS, main };
