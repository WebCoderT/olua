/**
 * 角色线共享布局（角色信息 / 技能列表）
 *
 * 只收**跨组件共享**的几何：单组件独享的（时装 / 技能详情）内联在各自组件里，
 * 快捷键设置窗已退役（#1891 死键就地删除）。#1891 自 configs/layout/dialogs/character.ts
 * 迁入业务配置域；prefab 节点契约在各自 Body 组件（RoleInfoBody / SkillListBody）。
 */
import { Size, Vec2 } from "cc";
import { T } from "./tokens";

/**
 * 角色信息弹窗（含内联属性加点段，#1851 起独立属性弹窗退役、NPC「属性」改开本窗）
 *
 * 两处读者：RoleInfoDialog（openFrame 的 name/title/size）与 role-parts（加点行几何
 * alloc.row）。#1891 自 configs/layout/dialogs/character.ts 迁入业务配置域。
 */
export const roleInfoDialogLayout = {
  name: "role_info_dialog",
  title: "角色信息",
  /** 弹窗尺寸 760×570（稿 06-role-info：内观 320×442 @(-197,8) / 装备两列 @7,67 / 属性栏 @264） */
  size: new Size(760, 570),
  // 立绘区（稿 .preview）已整体移除（#1231）：不裁剪、不盖框、不要背景板，
  // 内观（role_in_show：衣服 + 武器）作为原点包装节点直接挂在弹窗上原样全显；
  // #1089 的层级修复保留（内观最先挂，装备槽等兄弟画在它之上）。
};

/**
 * 技能列表弹窗（稿 07-skill 的 `.sk`）
 *
 * 两处读者：SkillListDialog（窗体与列表，prefab 唯一来源）、SkillRow（行几何）。
 * #1891 自 configs/layout/dialogs/character.ts 迁入业务配置域；skill-parts 手拼兜底
 * 于 #1939 删除（SkillListBody fail-fast，prefab 未注入直接抛错）。
 */
export const skillListDialogLayout = {
  name: "skill_list_dialog",
  title: "技能",
  /** 弹窗尺寸 520×380（稿 07-skill：`.sk`） */
  size: new Size(520, 380),
  /**
   * 剩余技能点（#828，稿 07-skill 的 `.pt-line`）：一行两端 = 左标签「技能点」+ 右数值，
   * 行底一条通栏 1px 分隔线，下面紧接技能列表。
   *
   * 几何按稿 07 折算：技能点行中心 123、分隔线 106、列表 478×264 中心 (0,-39)。
   * 升级成功后就地改这一行的数字，不重开弹窗（重开会把滚动位置弹回顶部）。
   */
  points: {
    name: "skill_points",
    y: 123,
    height: 22,
    /** 左标签（左对齐）与右数值（右对齐）：各自 120 宽，内缘贴内容区边 11 */
    label: { x: -179, width: 120, fontSize: T.fontSize.f12, color: T.text[3] },
    value: { x: 179, width: 120, fontSize: T.fontSize.f16, color: T.gold[4] },
    /** 行底分隔线（通栏 = 内容宽 478） */
    rule: { y: 106, color: T.line[1] },
  },
  /** 技能滚动列表（子件坐标以弹窗中心为原点） */
  list: { name: "skill_list", position: new Vec2(0, -39), size: new Size(478, 264) },
  /**
   * 技能行：图标 + （名称 / 说明）两行文字 + 升级按钮（#828）。
   *
   * 说明必须**换行**：说明列 223.5 宽 × 10 号字一行只放得下 ~20 字，而 `configs/skill-data.ts`
   * 里的说明普遍 40~73 字 —— 单行 CLAMP 会把后半句直接切掉（#481，真机上看就是「说到一半」）。
   * 行高按估算行数自适应（`TextLayout.wrappedHeight`），最多 `maxLines` 行（实测最长 73 字 → 4 行）。
   */
  row: {
    /** 行宽 478 = 图标 38 + 间距 + 说明列 340 + 升级按钮（右内距 11，稿 `.row`） */
    width: 478,
    iconSize: 38,
    gap: 10,
    /** 图标行内左内距（稿：图标左缘距行左缘 11） */
    iconInsetLeft: 11,
    /** 行右内距（稿：升级按钮右缘距行右缘 11） */
    insetRight: 11,
    desc: {
      /** 说明列宽（名称行要扣掉右侧快捷键列 90，见 SkillRow.apply；右侧让位给升级+详情两枚按钮） */
      width: 310,
      /** 名称行与说明之间的间距 */
      gap: 3,
      nameHeight: 20,
      nameFontSize: 12,
      fontSize: T.fontSize.f10,
      lineHeight: 14,
      maxLines: 4,
      /** 行上下内边距（行高 = 名称 + 间距 + 说明高度 + 2×padding，且不小于图标边长） */
      paddingY: 3,
    },
    /**
     * 升级按钮（#828）：贴行右缘、与图标同一水平线
     *
     * 尺寸用公共小按钮（56.5 × 24，九宫格不会被压变形）；标注「升级」，
     * **不显示花费** —— `当前等级` 这条公式只在服务端，写到这里就是第二个真相。
     */
    upgrade: { width: 56, height: 24, gap: 10, label: "升 级" },
    /**
     * 详情按钮（2026-12-16）：紧跟升级按钮左侧，点开技能详情弹窗（#1711 入口从「悬停图标」
     * 改为这枚显式按钮）。所有技能行都显示（含未学 / 基础攻击——看配置与能不能升级无关）。
     */
    info: { width: 32, height: 24, gap: 6, label: "详 情" },
    /** 名称行右端的快捷键标注（07 稿 `.key`：右对齐、f10、暗字；没绑键位时不画） */
    shortcut: { width: 90, fontSize: T.fontSize.f10 },
  },
};
