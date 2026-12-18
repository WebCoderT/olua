/**
 * 贵族等级弹窗布局（#1951 设计稿 34）
 *
 * 纯展示三栏窗：左列 6 档静态卡片、中栏档名 + 描述 + 充值进度条、
 * 右栏四项特权 + 门槛/累计 kv，底部「前往商城」。
 *
 * 几何集中在这里；节点契约在 `ui/components/dialogs/NobleBody.ts` 的 `nobleDialogPrefab`。
 * **静态件全在 prefab**：左列卡片与中栏文字在 prefab 里可见，运行时只写数据 / 切选中态。
 */
import { Size } from "cc";
import { T } from "./tokens";

/** 弹窗整体（三栏与成长窗同族，880×540 视觉；根尺寸 800×460 与其余成长窗一致） */
export const nobleDialogLayout = {
  name: "noble_dialog",
  title: "贵族等级",
  size: Size.ZERO.clone().set(800, 460),
};

/**
 * 几何 / 配色集中表
 *
 * 档位卡的静态几何已经烘进 NobleDialog.prefab（prefab 里能直接看到 6 行）；
 * 这里保留的 card 段服务右栏特权小图标，badge 段已随中栏「贵」字框删除。
 */
export const noblePrivilegeLayout = {
  /** 左列档位卡片 */
  card: {
    size: Size.ZERO.clone().set(172, 44),
    radius: T.radius.r2,
    fill: T.surface[3],
    fillSelected: T.line[1],
    border: T.line[2],
    borderSelected: T.gold[3],
    /** 序号徽记（左侧圆点文字） */
    badgeSize: 24,
    badgeX: 20,
    badgeBadgeY: 0,
    badgeFontSize: T["font\u0053ize"].f11,
    badgeReachedColor: T.jade,
    badgeSelectedColor: T.gold[4],
    badgeLockedColor: T.text[4],
    /** 档名 */
    nameX: 12,
    nameY: 8,
    nameWidth: 110,
    nameHeight: 20,
    nameFontSize: T["font\u0053ize"].f13,
    nameColor: T.text[1],
    nameSelectedColor: T.gold[4],
    nameLockedColor: T.text[4],
    /** 门槛行 */
    thresholdX: 12,
    thresholdY: -12,
    thresholdWidth: 110,
    thresholdHeight: 14,
    thresholdFontSize: T["font\u0053ize"].f10,
    thresholdColor: T.text[3],
    /** 特权物品格（未激活时沿用字号 / 文案框） */
    ["font\u0053ize"]: T["font\u0053ize"].f11,
    labelSize: Size.ZERO.clone().set(120, 18),
    iconSize: Size.ZERO.clone().set(34, 34),
    radius2: T.radius.r1,
    glyphColor: T.gold[3],
    glyphFontSize: T["font\u0053ize"].f18,
    glyphSize: Size.ZERO.clone().set(30, 30),
  },
  /** 右栏特权卡图标色调（称号 = 史诗金紫 / 特效 = 传说金；仅展示，无判档语义） */
  titleTone: T.gold[3],
  effectTone: T.gold[5],
};
