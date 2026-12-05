/**
 * 贵族等级弹窗布局（#1951 设计稿 34）
 *
 * 纯展示三栏窗：左列档位滚动列表（卡片运行时按 nobleTiers 重建）、中栏徽记 + 档名 +
 * 描述 + 充值进度条、右栏四项特权 + 门槛/累计 kv + 规则说明，底部「前往商城」。
 *
 * 几何集中在这里（prefab 生成器镜像常量在 gen-noble-dialog-prefab.cjs）；节点契约在
 * `ui/components/dialogs/NobleBody.ts` 的 `nobleDialogPrefab`。**静态件全在 prefab**，
 * 代码只传数据（档位行 / 徽记 / 特权图标按数据重建，属于 DYNAMIC_CONTENT）。
 */
import { Size } from "cc";
import { T } from "./tokens";

/** 弹窗整体（三栏与成长窗同族，880×540 视觉；根尺寸 800×460 与其余成长窗一致） */
export const nobleDialogLayout = {
  name: "noble_dialog",
  title: "贵族等级",
  size: new Size(800, 460),
};

/**
 * 动态件几何（档位卡 / 徽记 / 特权图标）
 *
 * 说明：这些是运行时按快照数据重建的内容，几何仍收敛到 configs（不散在组件里），
 * 由组件读来建节点 —— 与 growth.ts 的 cardSize / badge 同一纪律。
 */
export const noblePrivilegeLayout = {
  /** 左列档位卡片 */
  card: {
    size: new Size(172, 44),
    radius: T.radius.r2,
    fill: T.surface[3],
    fillSelected: T.line[1],
    border: T.line[2],
    borderSelected: T.gold[3],
    /** 序号徽记（左侧圆点文字） */
    badgeSize: 24,
    badgeX: 20,
    badgeBadgeY: 0,
    badgeFontSize: T.fontSize.f11,
    badgeReachedColor: T.jade,
    badgeSelectedColor: T.gold[4],
    badgeLockedColor: T.text[4],
    /** 档名 */
    nameX: 12,
    nameY: 8,
    nameWidth: 110,
    nameHeight: 20,
    nameFontSize: T.fontSize.f13,
    nameColor: T.text[1],
    nameSelectedColor: T.gold[4],
    nameLockedColor: T.text[4],
    /** 门槛行 */
    thresholdX: 12,
    thresholdY: -12,
    thresholdWidth: 110,
    thresholdHeight: 14,
    thresholdFontSize: T.fontSize.f10,
    thresholdColor: T.text[3],
    /** 特权物品格（未激活时沿用字号 / 文案框） */
    fontSize: T.fontSize.f11,
    labelSize: new Size(120, 18),
    iconSize: new Size(34, 34),
    radius2: T.radius.r1,
    glyphColor: T.gold[3],
    glyphFontSize: T.fontSize.f18,
    glyphSize: new Size(30, 30),
  },
  /** 中栏徽记（圆牌 + 「贵」字） */
  badge: {
    size: new Size(150, 150),
    radius: T.radius.r3,
    fill: T.surface[2],
    border: T.gold[3],
    glyphColor: T.gold[4],
    glyphFontSize: T.fontSize.f40,
    glyphSize: new Size(120, 60),
    tierColor: T.gold[2],
    tierFontSize: T.fontSize.f11,
    tierSize: new Size(140, 18),
    tierY: -46,
  },
  /** 右栏特权卡图标色调（称号 = 史诗金紫 / 特效 = 传说金；仅展示，无判档语义） */
  titleTone: T.gold[3],
  effectTone: T.gold[5],
};
