/**
 * 成长线弹窗（战魂 / 称号 / 军衔 / 转生升级四窗 + 称号 / 元神总览两窗）的**运行时数据接口**
 *
 * #2293 零豁免：本文件不再持有静态 UI 样式（字号 / 几何 / 间距 / 配色）。
 * 三栏布局已烘进各弹窗 prefab（唯一真相），生成期只读镜像在
 * `client/tools/config-snapshots/growth.cjs`；改版面改那里 + 重跑生成器。
 *
 * 这里只保留运行时组件真正读取的**数据**：弹窗 name/title/size（外壳数据接口）、
 * 动画槽尺寸（等比缩放素材用）、升级按钮文案、滚动视口高度。其余样式字段已删除。
 */
import { Size } from "cc";

/** 弹窗外壳数据（名字 / 标题 / 尺寸 —— 传给 prefab 挂载的数据接口） */
interface DialogShellData {
  name: string;
  title: string;
  size: Size;
}

/** 中栏动画等比缩放所需的数据（原图尺寸 → 槽位尺寸） */
interface AnimSlotData {
  animation: { size: Size };
}

/** 升级按钮态文案（三态：升级 / 已满 / 锁定） */
interface UpgradeTextData {
  upgradeButton: { text: string; maxedText: string; lockedText: string };
}

/** 左列表数据（滚动定位 / 卡片节点命名用） */
interface ListViewportData {
  list: { size: Size; name: string };
}

/** 战魂弹窗运行时数据 */
export const warSoulDialogLayout: DialogShellData & AnimSlotData & UpgradeTextData = {
  name: "war_soul_dialog",
  title: "战魂",
  size: Size.ZERO.clone().set(800, 460),
  animation: { size: Size.ZERO.clone().set(300, 224) },
  upgradeButton: { text: "升 级", maxedText: "已满级", lockedText: "不可续升" },
};

/** 称号升级弹窗运行时数据（三态文案已烘进 TitleUpgradeDialog.prefab，运行时只切 active） */
export const titleUpgradeDialogLayout: DialogShellData & AnimSlotData = {
  name: "title_upgrade_dialog",
  title: "称号",
  size: Size.ZERO.clone().set(800, 460),
  animation: { size: Size.ZERO.clone().set(300, 110) },
};

/** 军衔进阶弹窗运行时数据（徽记几何烘在 RankUpgradeDialog.prefab） */
export const rankUpgradeDialogLayout: DialogShellData & ListViewportData = {
  name: "rank_upgrade_dialog",
  title: "军衔",
  size: Size.ZERO.clone().set(800, 460),
  list: { size: Size.ZERO.clone().set(154, 336), name: "rank_list" },
};

/** 转生弹窗运行时数据（徽记几何烘在 RebirthDialog.prefab） */
export const rebirthDialogLayout: DialogShellData = {
  name: "rebirth_dialog",
  title: "转生",
  size: Size.ZERO.clone().set(800, 460),
};

/** 总览弹窗运行时数据（列表节点名 / 空卡文案） */
interface WardrobeData {
  list: { name: string };
  noneCard: { label: string };
}

/** 称号总览弹窗运行时数据 */
export const titleWardrobeLayout: DialogShellData & AnimSlotData & WardrobeData = {
  name: "title_wardrobe_dialog",
  title: "称号总览",
  size: Size.ZERO.clone().set(800, 460),
  animation: { size: Size.ZERO.clone().set(300, 110) },
  list: { name: "title_wardrobe_list" },
  noneCard: { label: "不佩戴（隐藏名牌）" },
};

/** 元神总览弹窗运行时数据 */
export const soulWardrobeLayout: typeof titleWardrobeLayout = {
  name: "soul_wardrobe_dialog",
  title: "元神总览",
  size: Size.ZERO.clone().set(800, 460),
  animation: { size: Size.ZERO.clone().set(300, 224) },
  list: { name: "soul_wardrobe_list" },
  noneCard: { label: "不佩戴（隐藏灵体）" },
};
