/**
 * 物品图标资源判据
 *
 * `equipment/dynamic_jewelry/` 下的 icon 指向同名 .plist + .png 的帧动画，
 * 不能当单张 spriteFrame 加载。GoodSlotView 据此走帧动画唯一入口 AnimationHelper。
 *
 * 旧的 GoodIconView 组件（iconNode / borderNode / badgeNode / cooldownNode 四个
 * @property Node 参数及整套填充逻辑）已随统一物品格 GoodSlot.prefab 退役；
 * 角色装备槽 / 仓库格等调用方逐个迁移中，本文件只保留仍被 GoodSlotView 引用的判据常量。
 */
export const ANIMATED_ICON_ROOT = "equipment/dynamic_jewelry/";
