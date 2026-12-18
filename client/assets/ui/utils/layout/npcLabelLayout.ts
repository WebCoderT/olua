/**
 * 小地图弹窗上 NPC 名称的定位（纯函数，无引擎依赖 —— 单测见 client/tools/test-npc-label-layout.cjs）
 *
 * ## 口径（#1506 用户定：一个点一个名字，贴点正上方）
 * 名字框**居中压在白点正上方**，底边离白点边缘 `gap`。不做任何避让排版：
 * 出生城十几个 NPC 站在同一块广场上，映射到预览区只差十几像素 —— 以前「相交就往上顶一行」
 * 会把名字叠成一列顶出图外（#1494 又改成两列引线，仍然占掉图中间一大块）。
 * 现在这个矛盾交给**地图缩放**解决：滚轮放大后点距成比例拉开，名字自然分开
 * （标签逆缩放，屏幕上字号恒定，见 MapPreviewDialog.buildMarkers）。
 * 所以这里只回答一个问题：**这个名字框该摆在哪**（框心 + 宽高 + 文案）。
 * 名字节点自己缩 1/zoom 抵消地图放大，因此**偏移**要折回预览图局部坐标（÷zoom），
 * **尺寸**不用折（见 NpcLabelStyle.zoom 的说明）。
 *
 * 结果稳定可复现：同一份数据每次开窗完全一致（顺序取快照顺序）。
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

/** 定位参数（数值来自 MapPreviewDialog 的 MARKER_STYLE 常量，#1865 内联） */
export interface NpcLabelStyle {
  /** 字号（中文全宽 ≈ 字号，用于估算文字宽度；屏幕口径） */
  "font\u0053ize": number;
  /** 文字框最大宽度（Label 是 CLAMP 定宽，仅作上限；屏幕口径） */
  boxWidth: number;
  /** 文字框高度（行高；屏幕口径） */
  boxHeight: number;
  /** 白点半径（屏幕口径） */
  dotRadius: number;
  /** 文字框底边与白点边缘的间距（屏幕口径） */
  gap: number;
  /** 描边宽度（左右各一段，算进宽度） */
  outlineWidth: number;
  /**
   * 当前视图缩放（1 = 初始视图）
   *
   * 名字框的**偏移**要折成预览图局部坐标（父层被放大 zoom 倍）→ 除以 zoom；
   * 而框的**尺寸**不折：名字节点自己 `scale = 1/zoom` 抵消了父层缩放，世界缩放正好是 1，
   * 所以 fontSize / boxWidth / boxHeight 直接用屏幕口径的配置值。
   */
  zoom: number;
}

/** 定位结果：文字框中心坐标 + 宽高 + 最终文案 + 对应白点 */
export interface NpcLabelPlacement {
  /** 文字框中心 x（= 白点 x，水平居中） */
  x: number;
  /** 文字框中心 y（= 白点上方） */
  y: number;
  /** 文字框宽（按字数收窄，只作上限） */
  width: number;
  /** 文字框高 */
  height: number;
  /** 最终文案（模板已替换） */
  text: string;
  /** 对应白点的局部 x */
  dotX: number;
  /** 对应白点的局部 y */
  dotY: number;
}

/** 估算文字宽度：中文按「字数 × 字号」，描边左右各占一段；不超过框宽上限 */
export function npcLabelWidthOf(label: string, style: NpcLabelStyle): number {
  return Math.min(style.boxWidth, label.length * style["font\u0053ize"] + style.outlineWidth * 2 + 4);
}

/**
 * 给一批 NPC 标记定位名字（见文件头注释）
 *
 * @param items 快照顺序的 NPC 标记
 * @param format 文案模板，`{name}` 换成真名（split/join 替换，label 里的 `$` 不会被当成替换模式）
 * @param style 见 NpcLabelStyle
 * @returns 与 items **同序**的定位结果
 */
export function layoutNpcLabels(items: NpcLabelItem[], format: string, style: NpcLabelStyle): NpcLabelPlacement[] {
  const zoom = style.zoom > 0 ? style.zoom : 1;
  // 屏幕上「白点边缘 → gap → 文字框底边 → 半个框高」的距离，折成预览图局部坐标要除以 zoom
  const screenOffset = style.dotRadius + style.gap + style.boxHeight / 2;
  return items.map((item) => ({
    x: item.x,
    y: item.y + screenOffset / zoom,
    width: npcLabelWidthOf(item.label, style),
    height: style.boxHeight,
    text: format.split("{name}").join(item.label),
    dotX: item.x,
    dotY: item.y,
  }));
}
