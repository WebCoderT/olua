/**
 * 角色线共享布局（角色信息 / 技能列表）
 *
 * 只收**跨组件共享**的几何：单组件独享的（时装 / 技能详情）内联在各自组件里，
 * 快捷键设置窗已退役（#1891 死键就地删除）。#1891 自 configs/layout/dialogs/character.ts
 * 迁入业务配置域；prefab 节点契约在各自 Body 组件（RoleInfoBody / SkillListBody）。
 */
import { Size } from "cc";

/**
 * 角色信息弹窗（NPC「属性」开本窗；加点段是 prefab 里的历史遗留，代码已不引用）
 *
 * 读者：RoleInfoDialog（openFrame 的 name/title/size）。
 * #1891 自 configs/layout/dialogs/character.ts 迁入业务配置域。
 */
export const roleInfoDialogLayout = {
  name: "role_info_dialog",
  title: "角色信息",
  /** 弹窗尺寸 760×570（稿 06-role-info：内观 320×442 @(-197,8) / 装备两列 @7,67 / 属性栏 @264） */
  size: Size.ZERO.clone().set(760, 570),
  // 立绘区（稿 .preview）已整体移除（#1231）：不裁剪、不盖框、不要背景板，
  // 内观（role_in_show：衣服 + 武器）作为原点包装节点直接挂在弹窗上原样全显；
  // #1089 的层级修复保留（内观最先挂，装备槽等兄弟画在它之上）。
};

/**
 * 技能列表弹窗（稿 07-skill 的 `.sk`）
 *
 * #2293 零豁免：标题「技能」与 520×380 尺寸早已烘进
 * `ui/prefabs/dialogs/SkillListDialog.prefab` 内嵌的 DialogFrame override（编辑器打开即所见），
 * 运行时由 createStaticDialogHost + mountShellBody 接壳，TS 不再传 name/title/size。
 * 原 `points` / `list` / `row` 三段静态 UI 几何运行时无读者：技能点行与滚动区烘在
 * `SkillListBody` 所在 prefab，技能行几何唯一真相是 `SkillRow.prefab` +
 * `gen-skill-row-prefab.cjs` / `lib/skill-row-parts.cjs` 的 `SKILL_ROW` 快照（本文件只读镜像已删）。
 * 故整段删除；生成器快照注释同步为「生成期只读镜像」，不再声称与本配置一致。
 */
