/**
 * 按钮色调**运行时数据接口**
 *
 * #2293 零豁免：按钮尺寸 / 字号 / 圆角 / 线宽等静态样式已烘进各 prefab，
 * 生成期只读镜像在 `client/tools/config-snapshots/sizes.cjs`。改外观改 prefab + 重跑生成器。
 *
 * 这里只保留 ToneButton 运行时按「色调键 + 可用态」切换文字色所需的**数据**：
 * 一档 = 底 / 顶部亮带 / 描边 / 字色 + 亮带比例，值引用设计令牌 configs/tokens。
 */
import { Color } from "cc";
import { T } from "./tokens";

export interface ButtonTone {
  fill: Color;
  fillTop: Color;
  border: Color;
  text: Color;
  /** 亮带占按钮高度的比例（自顶向下） */
  fillTopRatio: number;
}

export const buttonTone = {
  primary: { fill: T.ember[2], fillTop: T.ember[3], border: T.ember.border, text: T.text.onEmber, fillTopRatio: 0.55 },
  normal: { fill: T.surface[3], fillTop: T.surface[4], border: T.line[3], text: T.text[1], fillTopRatio: 0.55 },
  gold: { fill: Color.WHITE.clone().set(36, 26, 16, 255), fillTop: Color.WHITE.clone().set(58, 44, 26, 255), border: T.gold[2], text: T.gold[5], fillTopRatio: 0.55 },
  danger: { fill: Color.WHITE.clone().set(36, 16, 10, 255), fillTop: Color.WHITE.clone().set(58, 23, 14, 255), border: Color.WHITE.clone().set(198, 58, 32, 153), text: T.ember[4], fillTopRatio: 0.55 },
  ghost: { fill: Color.WHITE.clone().set(0, 0, 0, 0), fillTop: Color.WHITE.clone().set(0, 0, 0, 0), border: T.line[2], text: T.text[2], fillTopRatio: 0 },
  disabled: { fill: T.surface[2], fillTop: T.surface[2], border: T.line[1], text: T.text[4], fillTopRatio: 0 },
  solidJade: { fill: T.jadeDeep, fillTop: Color.WHITE.clone().set(89, 158, 116, 255), border: T.jade, text: Color.WHITE.clone().set(234, 247, 239, 255), fillTopRatio: 0.35 },
  solidEmber: { fill: T.ember[1], fillTop: T.ember[2], border: T.ember[3], text: T.text.onEmber, fillTopRatio: 0.35 },
  solidGold: { fill: T.amberDeep, fillTop: T.amber, border: T.gold[4], text: T.text[1], fillTopRatio: 0.35 },
  solidStone: { fill: T.surface[3], fillTop: T.surface[4], border: T.line[3], text: T.text[2], fillTopRatio: 0.35 },
} as const;

/** 档位键（ToneButton 组件的 tone @property 用字符串存档位名，运行时按键查配色） */
export type ToneKey = keyof typeof buttonTone;
