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
  /**
   * 属性加点内联段（#1851，稿 .ri-add：贴右栏底部；几何与生成器 gen-role-info-prefab.cjs
   * 的 ALLOC 快照同源）。分隔线 + 段头（属性加点 / 可用点数 / 洗点）在 prefab；
   * 四行是数据驱动的（力量 / 敏捷 / 体质 / 精神），运行时挂进 rows 容器。
   *
   * 「属 性」入口按钮已随稿删除（#1851）：加点就在本弹窗右栏，独立的属性弹窗
   * （AttrAllocateDialog）整体退役，NPC「属性」功能改开本弹窗（configs/npcClicks）。
   */
  alloc: {
    /**
     * 分隔线（稿 .ri-add > .divider；186 = 右栏列宽，T.line[1]）。
     * #1925 重排（贴右栏底部）：divider -104 / 段头 -128 / rows 顶 -111，
     * 行区 -111..-271（160 = 4×34 + 3×8），弹窗底 -285 留 14 —— 旧几何 rows 顶(-141)
     * 压在段头(-144..-162)上、行底(-301)超出弹窗底，首行与段头重叠、末行被截断。
     */
    divider: { name: "role_alloc_divider", x: 264, y: -25.685, width: 186 },
    /** 段头：属性加点（金，左对齐）/ 可用点数（jade，运行时写数字）/ 洗点按钮（danger，右贴列缘） */
    title: { name: "role_alloc_title", x: 171, y: -49.685, width: 64, height: 18, fontSize: T.fontSize.f13 },
    points: { name: "role_alloc_points", x: 237, y: -49.685, width: 62, height: 16, fontSize: T.fontSize.f12 },
    reset: { name: "role_alloc_reset", x: 328, y: -49.685, size: new Size(58, 24), fontSize: T.fontSize.f12 },
    /** 四行容器（顶锚 + 纵向 Layout，spacing 8；行 186×34 运行时挂，稿 .arow 34 高） */
    rows: { name: "role_alloc_rows", x: 264, y: -66.685, width: 186, height: 160, gap: 8 },
    /** 单行（稿 .arow：34 高圆角行卡片，名称 / 作用说明 / 已分配点数 / 「＋」） */
    row: {
      width: 186,
      height: 34,
      /** 名称列（左对齐）：力量 / 敏捷 / 体质 / 精神（稿 .arow b = fs-12） */
      nameWidth: 34,
      nameFontSize: T.fontSize.f12,
      /** 作用说明（左对齐、小字）：物理攻击 / 暴击率 / 生命上限 / 物防 / 法攻 / 法力 */
      descWidth: 76,
      descFontSize: T.fontSize.f10,
      /** 已分配点数（右对齐，固定一格；稿 .arow .val = fs-12） */
      valueWidth: 28,
      valueFontSize: T.fontSize.f12,
      /** 「＋」按钮：贴行右缘（稿 .btn-plus 26×22） */
      add: { size: new Size(26, 22), fontSize: T.fontSize.f12 },
    },
  },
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
      /** 说明列宽（名称行要扣掉右侧快捷键列 90，见 SkillRow.apply） */
      width: 340,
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
    /** 名称行右端的快捷键标注（07 稿 `.key`：右对齐、f10、暗字；没绑键位时不画） */
    shortcut: { width: 90, fontSize: T.fontSize.f10 },
  },
};
