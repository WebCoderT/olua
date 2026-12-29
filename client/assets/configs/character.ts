/**
 * 角色线共享布局（已全量静态化）
 *
 * 角色信息 / 技能列表弹窗的底板、标题、尺寸与关闭键均烘进各自「根即整窗」prefab，
 * 运行时零 layout 常量；prefab 节点契约在各自 Body 组件（RoleInfoBody / SkillListBody）。
 * 原 `configs/layout/dialogs/character.ts` 于 #1891 迁入，静态化后已清空。
 */
export {};
