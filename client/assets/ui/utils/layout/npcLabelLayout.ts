/**
 * 小地图弹窗上 NPC 名称的排版（纯函数，无引擎依赖 —— 单测见 client/tools/test-npc-label-layout.cjs）
 *
 * 背景（#1489）：小地图弹窗上每个 NPC 显示自己的真名（`npcs` 表的 `label`），
 * 真名比旧文案「传送官」宽得多，而出生城这类图上好几个 NPC 挤在同一片区域 ——
 * 图 0 实测：大陆传送官(1152,-928) 与 仓库管理员(1216,-928) 在预览区只差 19px，
 * 与 守灯长老·苍梧(820.92,-925.67) 差 98px，而「大陆传送官」约 80px 宽、
 * 「守灯长老·苍梧」约 128px 宽（16px 字号）—— 不做处理会叠成一团糊。
 *
 * 做法：文字框默认贴在白点正上方；与**已放置**的名字框相交就整行往上错开，直到找到空位。
 * 先放的（快照顺序在前的）占原位，后放的往上让 —— 结果稳定、可复现，同一份数据每次开窗都一样。
 */

/** 一个 NPC 标记：预览图局部坐标 + 真名 */
export interface NpcLabelItem {
  /** 白点在预览图上的局部 x（锚点中心） */
  x: number;
  /** 白点在预览图上的局部 y */
  y: number;
  /** NPC 真名（`npcs` 表的 label） */
  label: string;
}

/** 排版参数（数值来自 configs/layout/dialogs/world.ts 的 marker 段） */
export interface NpcLabelStyle {
  /** 字号（中文全宽 ≈ 字号，用于估算文字宽度） */
  fontSize: number;
  /** 文字框最大宽度（Label 是 CLAMP 定宽，仅作上限） */
  boxWidth: number;
  /** 文字框高度（行高） */
  boxHeight: number;
  /** 白点半径 */
  dotRadius: number;
  /** 文字框底边与白点边缘的间距 */
  gap: number;
  /** 描边宽度（左右各一段，算进宽度） */
  outlineWidth: number;
}

/** 排版结果：文字框中心坐标 + 宽度 + 最终文案 */
export interface NpcLabelPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

/**
 * 给一批 NPC 标记排名字（见文件头注释）
 *
 * @param items 快照顺序的 NPC 标记（顺序决定谁占原位）
 * @param format 文案模板，`{name}` 换成真名（split/join 替换，label 里的 `$` 不会被当成替换模式）
 * @param style 见 NpcLabelStyle
 */
export function layoutNpcLabels(items: NpcLabelItem[], format: string, style: NpcLabelStyle): NpcLabelPlacement[] {
  const placed: NpcLabelPlacement[] = [];
  for (const item of items) {
    const text = format.split("{name}").join(item.label);
    // 宽度按字数估算：Label 是 CLAMP 定宽，拿固定框宽做重叠判定会过度避让（名字短也被推走）
    const width = Math.min(style.boxWidth, item.label.length * style.fontSize + style.outlineWidth * 2);
    let y = item.y + style.dotRadius + style.gap + style.boxHeight / 2;
    // 整行往上错开：文字框与已放置的任一框相交（|dx| < 半宽和 且 |dy| < 半高和）就再上一行
    while (placed.some((box) => Math.abs(box.x - item.x) < (box.width + width) / 2
      && Math.abs(box.y - y) < (box.height + style.boxHeight) / 2)) {
      y += style.boxHeight + style.gap;
    }
    placed.push({ x: item.x, y, width, height: style.boxHeight, text });
  }
  return placed;
}
