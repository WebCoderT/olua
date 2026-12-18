import { Color, Size } from "cc";
import { T } from "./tokens";

/**
 * 跨界面复用的尺寸与字号
 * 只放「多个界面/零件都会用到」的公共尺寸；某个界面专属的尺寸写在各自的布局块里
 * （#1909 起本文件与 tokens 自 configs/layout/ 迁入 configs/ 顶层；历史布局域已全部退役/迁出）
 */
export const uiSize = {
  /** 按钮尺寸（大/中/小）：48 主行动 / 36 常规 / 24 行内（ui.css .btn 三档） */
  bigButtonSize: Size.ZERO.clone().set(183, 48),
  middleButtonSize: Size.ZERO.clone().set(123, 36),
  smallButtonSize: Size.ZERO.clone().set(56.5, 24),
  /** 按钮文字尺寸（大/中/小） */
  smallButtonFontSize: T["font\u0053ize"].f10,
  middleButtonFontSize: T["font\u0053ize"].f14,
  bigButtonFontSize: T["font\u0053ize"].f18,
  /** 通用关闭按钮尺寸（弹窗框用，见 dialogs.dialogFrame.closeButton） */
  closeButtonSize: Size.ZERO.clone().set(30, 30),
};

/**
 * 按钮色调（ui.css 的 .btn / .btn--primary / .btn--gold / .btn--danger）
 *
 * 一档 = 底 / 顶部亮带 / 描边 / 字色 四个值。Graphics 画不出渐变，用「主色整块 + 上半一条亮带」
 * 叠出上亮下暗的金属感；圆角与线宽全走令牌。
 */
export interface ButtonTone {
  fill: Color;
  fillTop: Color;
  border: Color;
  text: Color;
  /** 亮带占按钮高度的比例（自顶向下） */
  fillTopRatio: number;
}

export const buttonTone = {
  /** 主行动（进入游戏 / 重试）：朱红渐变 + 亮朱描边 + 朱底字 */
  primary: {
    fill: T.ember[2],
    fillTop: T.ember[3],
    border: T.ember.border,
    text: T.text.onEmber,
    fillTopRatio: 0.55,
  },
  /** 常规（暗褐金属 + 金线） */
  normal: {
    fill: T.surface[3],
    fillTop: T.surface[4],
    border: T.line[3],
    text: T.text[1],
    fillTopRatio: 0.55,
  },
  /** 金键（整理 / 回收这类次要主动作） */
  gold: {
    fill: Color.WHITE.clone().set(36, 26, 16, 255), // #241A10
    fillTop: Color.WHITE.clone().set(58, 44, 26, 255), // #3A2C1A
    border: T.gold[2],
    text: T.gold[5],
    fillTopRatio: 0.55,
  },
  /** 危险（删除 / 丢弃）：暗朱底 + 朱红字，不做高饱和填充 */
  danger: {
    fill: Color.WHITE.clone().set(36, 16, 10, 255), // #24100A
    fillTop: Color.WHITE.clone().set(58, 23, 14, 255), // #3A170E
    border: Color.WHITE.clone().set(198, 58, 32, 153),
    text: T.ember[4],
    fillTopRatio: 0.55,
  },
  /** 次要（只有一圈弱线，点上去才亮） */
  ghost: {
    fill: Color.WHITE.clone().set(0, 0, 0, 0),
    fillTop: Color.WHITE.clone().set(0, 0, 0, 0),
    border: T.line[2],
    text: T.text[2],
    fillTopRatio: 0,
  },
  /** 禁用（#1430：总览预览未解锁档时的双按钮）：暗面板底 + 极弱边 + 禁用字，无亮带 */
  disabled: {
    fill: T.surface[2],
    fillTop: T.surface[2],
    border: T.line[1],
    text: T.text[4],
    fillTopRatio: 0,
  },
  // ── 四色实底按钮组（#1681） ─────────────────────────────────────────
  // 与上面六档的区别：**底色本身就是语义色**（绿 / 红 / 黄 / 灰各占一大块面积），
  // 一眼能认出「确认 / 删除 / 警示 / 次要」。上面那六档是暗色底 + 彩色字，
  // 同一排按钮并排时靠字色区分，远看全是一个颜色 —— 邮件窗的「一键领取」当时
  // 只能借 `TabItem` 的 active 态拼出实底金，正是缺这一组（#1681 实测）。
  // 亮带压到 0.35：实底不需要强渐变，只留一点上缘受光，否则按钮看着像塑料。
  /**
   * 绿（确认 / 领取 / 正向）：深玉底 + 玉绿亮带 + 浅玉字
   *
   * 别用 `T.jade` 当底色：那档是为「描边 / 文字」调的亮玉，铺满一整块按钮会发荧光。
   */
  solidJade: {
    fill: T.jadeDeep,
    fillTop: Color.WHITE.clone().set(89, 158, 116, 255), // #599E74 jadeDeep → jade 之间的中间档
    border: T.jade,
    text: Color.WHITE.clone().set(234, 247, 239, 255), // #EAF7EF 浅玉字
    fillTopRatio: 0.35,
  },
  /** 红（删除 / 危险 / 扣除）：深朱底 + 朱红亮带 + 暖白字 */
  solidEmber: {
    fill: T.ember[1],
    fillTop: T.ember[2],
    border: T.ember[3],
    text: T.text.onEmber,
    fillTopRatio: 0.35,
  },
  /** 黄（警示 / 待确认 / 花费用）：深琥珀底 + 琥珀亮带 + 骨白字 */
  solidGold: {
    fill: T.amberDeep,
    fillTop: T.amber,
    border: T.gold[4],
    text: T.text[1],
    fillTopRatio: 0.35,
  },
  /** 灰（次要 / 取消 / 关闭）：暗面板底 + 弱金线 + 次级字，与 `normal` 同源但更平 */
  solidStone: {
    fill: T.surface[3],
    fillTop: T.surface[4],
    border: T.line[3],
    text: T.text[2],
    fillTopRatio: 0.35,
  },
} as const;

/** 档位键（ToneButton 组件的 tone @property 用字符串存档位名，运行时按键查配色） */
export type ToneKey = keyof typeof buttonTone;

/** 按钮公共几何（三档高度 + 圆角 + 线宽；宽度由调用方按文案长度给） */
export const buttonStyle = {
  radius: T.radius.r2,
  borderWidth: T.border.width,
  /** 最小宽度（避免「删除」这种两字键被压成一条） */
  minWidth: { big: 120, middle: 96, small: 56 },
} as const;
