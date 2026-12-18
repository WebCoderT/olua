#!/usr/bin/env node
/**
 * 技能行（`SkillRow`）的节点树构造（#1651）
 *
 * `gen-skill-row-prefab.cjs` 与 `gen-simple-list-dialog-prefabs.cjs` 共用这一份：
 * 前者生成独立的 `ui/prefabs/dialogs/SkillRow.prefab`，后者在 `SkillListDialog.prefab`
 * 的 `editor_preview` 里摆三行**真实**的技能行。
 *
 * 为什么必须共用：两处各写一遍的话，改个间距就会漂 —— 那就又回到 #1651 要修的那个问题上
 * （改前弹窗里画的三行示意带底板，而真实行没有底板，预览与真实本来就不一致）。
 *
 * 这份几何是 `SkillRow.prefab` 的**生成期只读镜像**（#2293 零豁免）：真相是本 prefab
 * 与这份常量，运行时 TS 不读也不覆写。configs/character.ts 的 skillListDialogLayout.row
 * 已随 #2293 删除，改版面直接改这里再重跑生成器。
 *
 * 行高 85 是**固定契约**（#2260）：按最多 4 行说明烘死 —— 20(name) + 3(gap) +
 * 4×14(desc) + 2×3(paddingY) = 85。运行时不再按字数重算行高、不再重摆子件：
 * `SkillRow.apply()` 只写动态文本 / 显隐 / 事件。
 */
const { scriptType, TOKENS } = require("./prefab-builder.cjs");
const { addSpriteSlot } = require("./lib-parts.cjs");

const T = TOKENS;

/** 技能行几何（SkillRow.prefab 的生成期只读镜像；#2293 起不再对应任何 TS 配置） */
const SKILL_ROW = {
  width: 478,
  /** 固定行高：20 + 3 + 4×14 + 2×3 = 85（说明列按最多 4 行烘死） */
  height: 85,
  iconSize: 38,
  iconInsetLeft: 11,
  gap: 10,
  insetRight: 11,
  desc: { width: 310, nameHeight: 20, gap: 3, fontSize: 10, lineHeight: 14, paddingY: 3 },
  upgrade: { width: 56, height: 24, label: "升 级", fontSize: 10 },
  info: { width: 32, height: 24, gap: 6, label: "详 情", fontSize: 10 },
  shortcut: { width: 90, fontSize: 10 },
  nameFontSize: 12,
};

/**
 * 往 `parentId` 下摆一行技能（含 `SkillRow` 组件与全部子件引用）
 *
 * @param opt.name 根节点名（独立 prefab 用 `SkillRow`；弹窗预览用 `preview_skill_row_N`）
 * @param opt.x / opt.y 行中心（相对父节点）
 * @returns `{ root, icon, name, desc, shortcut, upgrade, component }`（都是对象下标）
 */
function addSkillRow(b, parentId, opt = {}) {
  const R = SKILL_ROW;
  const W = R.width;
  const H = R.height;

  const root = b.group(opt.name ?? "skill_row", parentId, { x: opt.x, y: opt.y, w: W, h: H });

  const left = -W / 2;
  const top = H / 2;
  const iconCenterY = top - R.desc.paddingY - R.iconSize / 2;
  const descLeft = left + R.iconInsetLeft + R.iconSize + R.gap;
  const nameCenterY = top - R.desc.paddingY - R.desc.nameHeight / 2;
  // 说明按最多 4 行烘死，位置一次摆好（运行时不再重摆）
  const descHeight = R.desc.lineHeight * 4;
  const descCenterY = top - R.desc.paddingY - R.desc.nameHeight - R.desc.gap - descHeight / 2;

  // 图标：lib/SpriteSlot.prefab 实例（运行时按技能加载 spriteFrame；未学习置灰）
  const icon = addSpriteSlot(b, root, {
    name: "skill_icon",
    x: left + R.iconInsetLeft + R.iconSize / 2,
    y: iconCenterY,
    w: R.iconSize,
    h: R.iconSize,
  });

  // 名称（左对齐，宽度让出快捷键那一列）+ 说明（换行）+ 快捷键（右对齐）
  const name = b.text("skill_name", root, {
    // 宽度要让出快捷键列，中心点也按**可用宽度**算（#1771）：
    // 只缩宽度不改 x 会让左缘从说明列左缘右移半个快捷键宽；烘焙期一次摆好，运行时不再算
    x: descLeft + (R.desc.width - R.shortcut.width) / 2,
    y: nameCenterY,
    w: R.desc.width - R.shortcut.width,
    h: R.desc.nameHeight,
    text: opt.previewName ?? "烈火剑法 (lv.3)",
    fontSize: R.nameFontSize,
    color: T.text[1],
    hAlign: 0,
  });
  const desc = b.text("skill_desc", root, {
    x: descLeft + R.desc.width / 2,
    y: descCenterY,
    w: R.desc.width,
    h: descHeight,
    text: opt.previewDesc ?? "向前方挥出一道火焰剑气，对命中的目标造成伤害（示例；说明最多显示四行）",
    fontSize: R.desc.fontSize,
    lineHeight: R.desc.lineHeight,
    color: T.text[3],
    hAlign: 0,
    wrap: true,
  });
  const shortcut = b.text("skill_shortcut", root, {
    x: descLeft + R.desc.width - R.shortcut.width / 2,
    y: nameCenterY,
    w: R.shortcut.width,
    h: R.desc.nameHeight,
    text: opt.previewShortcut ?? "F1",
    fontSize: R.shortcut.fontSize,
    color: T.text[3],
    hAlign: 2,
  });

  // 升级按钮：`lib/ToneButton.prefab` 的实例（#1689：只传 props，外形归 lib）
  const upgradeX = W / 2 - R.insetRight - R.upgrade.width / 2;
  const upgrade = b.toneButton("skill_upgrade", root, {
    x: upgradeX,
    y: iconCenterY,
    w: R.upgrade.width,
    h: R.upgrade.height,
    text: R.upgrade.label,
    fontSize: R.upgrade.fontSize,
    tone: "gold",
  });

  // 详情按钮（2026-12-16）：紧跟升级按钮左侧，点开技能详情。所有行都显示。
  const info = b.toneButton("skill_info", root, {
    x: upgradeX - R.upgrade.width / 2 - R.info.gap - R.info.width / 2,
    y: iconCenterY,
    w: R.info.width,
    h: R.info.height,
    text: R.info.label,
    fontSize: R.info.fontSize,
    tone: "quiet",
  });

  const component = b.custom(scriptType("ui/components/dialogs/SkillRow.ts.meta"), root, {
    iconNode: { __id__: icon },
    // #1676：文字是 TextLabel 实例，@property 按**节点**引用（Label 组件在目标 prefab 里）
    nameLabelNode: { __id__: name },
    descLabelNode: { __id__: desc },
    shortcutLabelNode: { __id__: shortcut },
    upgradeButtonNode: { __id__: upgrade.node },
    infoButtonNode: { __id__: info.node },
  });

  return { root, icon, name, desc, shortcut, upgrade, info, component };
}

module.exports = { addSkillRow, SKILL_ROW };
