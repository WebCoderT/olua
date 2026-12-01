#!/usr/bin/env node
/**
 * 技能详情弹窗本体 prefab 生成器（#1711）
 *
 * 生成 `ui/prefabs/dialogs/SkillDetailDialog.prefab`：壳内本体（外壳由 DialogFrame 运行时建），
 * 根节点尺寸 = 弹窗尺寸，坐标以弹窗中心为原点。四段详情行是数据驱动的 ——
 * prefab 里只有头部三件、滚动视口 + 空内容容器、底部技能点与升级按钮。
 *
 * 几何抄 `configs/layout/dialogs/character.ts` 的 `skillDetailDialogLayout`（生成器读不了 TS）。
 * 按钮是 `lib/ToneButton.prefab` 实例，文字是 `lib/TextLabel.prefab` 实例，
 * 图标是空 Sprite 槽（运行时 `UiHelper.loadSprite` 填帧）—— 与 #1689 / #1676 全仓口径一致。
 *
 * 用法：node client/tools/gen-skill-detail-dialog-prefab.cjs
 */
const { PrefabBuilder, scriptType, color, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");

const T = TOKENS;

/** 空 Sprite 槽（口径同 UiHelper.createSprite：CUSTOM + trim=false，帧运行时填） */
function emptySprite(b, nodeId) {
  b.component("cc.Sprite", nodeId, {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 0,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
    _fillStart: 0,
    _fillRange: 0,
    _isTrimmedMode: false,
  });
}

function buildSkillDetail() {
  const b = new PrefabBuilder("SkillDetailDialog");
  // 几何 = skillDetailDialogLayout（620×560）
  const W = 620;
  const H = 560;
  const ICON = { x: -258, y: 195, w: 64, h: 64 };
  const TITLE = { x: -82, y: 205, w: 380, h: 26, fontSize: 16 };
  const LEVEL = { x: -82, y: 178, w: 380, h: 20, fontSize: 12 };
  const LIST = { x: 0, y: -10, w: 576, h: 370 };
  const POINTS = { x: -150, y: -232, w: 240, h: 24, fontSize: 12 };
  const UPGRADE = { x: 160, y: -232, w: 120, h: 36 };

  const root = b.node("SkillDetailDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "技能详情", eyebrow: "DETAIL · I" });

  // ① 头部：图标槽 + 技能名 + 熟练等级
  const icon = b.group("skill_detail_icon", root, { x: ICON.x, y: ICON.y, w: ICON.w, h: ICON.h });
  emptySprite(b, icon);
  const title = b.text("skill_detail_title", root, {
    x: TITLE.x, y: TITLE.y, w: TITLE.w, h: TITLE.h,
    text: "", fontSize: TITLE.fontSize, color: T.text[1], hAlign: 0,
  });
  const level = b.text("skill_detail_level", root, {
    x: LEVEL.x, y: LEVEL.y, w: LEVEL.w, h: LEVEL.h,
    text: "", fontSize: LEVEL.fontSize, color: T.gold[4], hAlign: 0,
  });

  // ② 详情滚动区（视口 + 顶对齐内容容器；行数随后台配置变，prefab 里留空）
  const scroll = b.group("skill_detail_scroll", root, { x: LIST.x, y: LIST.y, w: LIST.w, h: LIST.h });
  const content = b.group("skill_detail_content", scroll, {
    x: 0, y: LIST.h / 2, w: LIST.w, h: LIST.h, anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 4 });
  b.scrollView(scroll, content);

  // ③ 底部：剩余技能点 + 升级按钮（走与技能列表同一条服务端升级链路）
  const points = b.text("skill_detail_points", root, {
    x: POINTS.x, y: POINTS.y, w: POINTS.w, h: POINTS.h,
    text: "剩余技能点：0", fontSize: POINTS.fontSize, color: T.text[3], hAlign: 0,
  });
  const upgrade = b.toneButton("skill_detail_upgrade_button", root, {
    x: UPGRADE.x, y: UPGRADE.y, w: UPGRADE.w, h: UPGRADE.h,
    text: "升级", fontSize: 13, tone: "primary",
  });

  // ④ 本体组件：所有引用都按节点挂（#1676 文字 / #1689 按钮都只能存节点）
  b.custom(scriptType("ui/components/dialogs/SkillDetailBody.ts.meta"), root, {
    iconNode: { __id__: icon },
    titleNode: { __id__: title },
    levelNode: { __id__: level },
    scroll: { __id__: scroll },
    content: { __id__: content },
    pointsNode: { __id__: points },
    upgradeButtonNode: { __id__: upgrade.node },
  });
  return b;
}

console.log("written", buildSkillDetail().finish().path);
module.exports = { buildSkillDetail };
