/**
 * 小地图弹窗上 NPC 名称的排版（纯函数，无引擎依赖 —— 单测见 client/tools/test-npc-label-layout.cjs）
 *
 * ## 为什么不能只「往上顶一行」（#1494）
 * 出生城这类图上十几个 NPC 站在同一块广场：世界坐标只差 ~170×73 px，映射到预览区
 * 不过 ~32×13 px —— 名字框（16px 字号、80~130 px 宽）默认「贴白点正上方」时两两相交。
 * 旧做法是「相交就整行往上错开，直到找到空位」，没有上限：十几个名字叠成一列，
 * 从广场一路顶到弹窗标题上方、甚至跑到图外（用户截图实测）。
 *
 * ## 现在的做法：分簇 + 两列引线
 * 1. 先按「贴白点正上方」算出默认框，**默认框相交的连成一簇**（并查集）；
 * 2. 单名字的簇：名字照旧贴白点正上方，不画引线（独立 NPC 不该多一根线）；
 * 3. 多名字的簇：名字框按 y 排序后**左右轮流**排成两列，列的内边贴住簇的水平外沿
 *    （左右各留 `columnGap`），整列纵向居中于簇、夹进预览图范围；
 *    每个名字用它自己的白点连一根引线 —— 谁是谁一眼能顺线找回去；
 * 4. 一列装不下（图太矮 / 名字太多）时压缩行距保住「全在图内」；两侧都放不下时并成一列。
 *
 * 结果稳定可复现：同一份数据每次开窗排版完全一致（顺序取快照顺序）。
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
  /** 引线列的内边与 NPC 簇外沿之间的空 */
  columnGap: number;
  /** 引线列内相邻两行的空隙 */
  rowGap: number;
}

/** 可用区（预览图实际尺寸，局部坐标原点在图心）：名字框不许超出这块 */
export interface NpcLabelBounds {
  width: number;
  height: number;
  /** 离图边的最小留白 */
  margin: number;
}

/** 排版结果：文字框中心坐标 + 宽高 + 最终文案 + 引线端点 */
export interface NpcLabelPlacement {
  /** 文字框中心 x */
  x: number;
  /** 文字框中心 y */
  y: number;
  /** 文字框宽（按字数收窄，列内靠同一侧对齐） */
  width: number;
  /** 文字框高 */
  height: number;
  /** 最终文案（模板已替换） */
  text: string;
  /** 对应白点的局部坐标（引线起点） */
  dotX: number;
  /** 对应白点的局部坐标（引线起点） */
  dotY: number;
  /** 是否要画引线（只有排进引线列的才画） */
  leader: boolean;
}

/** 估算文字宽度：中文按「字数 × 字号」，描边左右各占一段；不超过框宽上限 */
function textWidthOf(label: string, style: NpcLabelStyle): number {
  return Math.min(style.boxWidth, label.length * style.fontSize + style.outlineWidth * 2 + 4);
}

/** 两个矩形（中心 + 宽高）是否相交，pad 为额外的安全间隙 */
function intersects(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number, pad: number): boolean {
  return Math.abs(ax - bx) < (aw + bw) / 2 + pad && Math.abs(ay - by) < (ah + bh) / 2 + pad;
}

/**
 * 一列的纵向排版：以 centerY 为中心排 count 行，夹进 bounds
 *
 * 可用高度装不下时**压缩行距**（最小 0）而不是溢出图外 —— 名字宁可贴紧也不能跑出图。
 */
function columnLayout(count: number, height: number, rowGap: number, centerY: number, bounds: NpcLabelBounds | undefined): { top: number; gap: number } {
  let gap = rowGap;
  if (bounds && count > 1) {
    const room = bounds.height - bounds.margin * 2;
    const need = count * height + (count - 1) * gap;
    if (need > room) gap = Math.max(0, (room - count * height) / (count - 1));
  }
  const span = count * height + (count - 1) * gap;
  let top = centerY + span / 2 - height / 2;
  if (bounds) {
    const hi = bounds.height / 2 - bounds.margin - height / 2;
    const lo = -bounds.height / 2 + bounds.margin + span - height / 2;
    top = lo <= hi ? Math.min(hi, Math.max(lo, top)) : hi;
  }
  return { top, gap };
}

/**
 * 给一批 NPC 标记排名字（见文件头注释）
 *
 * @param items 快照顺序的 NPC 标记（顺序决定同簇内的上下次序，结果可复现）
 * @param format 文案模板，`{name}` 换成真名（split/join 替换，label 里的 `$` 不会被当成替换模式）
 * @param style 见 NpcLabelStyle
 * @param bounds 预览图实际尺寸（缺省 = 不夹边；调用方应传，否则名字可能排到图外）
 * @returns 与 items **同序**的排版结果
 */
export function layoutNpcLabels(
  items: NpcLabelItem[],
  format: string,
  style: NpcLabelStyle,
  bounds?: NpcLabelBounds,
): NpcLabelPlacement[] {
  const halfHeight = style.boxHeight / 2;
  /** 每条标记的默认框（贴白点正上方）与文字宽度 */
  const entries = items.map((item) => {
    const text = format.split("{name}").join(item.label);
    const width = textWidthOf(item.label, style);
    const y = item.y + style.dotRadius + style.gap + halfHeight;
    return { item, text, width, y };
  });
  const result: NpcLabelPlacement[] = entries.map((entry) => ({
    x: entry.item.x,
    y: entry.y,
    width: entry.width,
    height: style.boxHeight,
    text: entry.text,
    dotX: entry.item.x,
    dotY: entry.item.y,
    leader: false,
  }));
  if (entries.length === 0) return result;

  // 默认框相交的连成一簇（并查集）：单名字的簇保持原位，多名字的簇改排两列
  const parent = entries.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      if (intersects(a.item.x, a.y, a.width, style.boxHeight, b.item.x, b.y, b.width, style.boxHeight, style.rowGap)) {
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map<number, number[]>();
  entries.forEach((_, index) => {
    const root = find(index);
    const bucket = groups.get(root);
    if (bucket) bucket.push(index);
    else groups.set(root, [index]);
  });

  groups.forEach((group) => {
    if (group.length < 2) return;
    // 簇的几何：白点水平外沿 + 默认框的纵向范围（名字列以它为参照居中）
    let minX = Infinity;
    let maxX = -Infinity;
    let top = -Infinity;
    let bottom = Infinity;
    group.forEach((index) => {
      const entry = entries[index];
      minX = Math.min(minX, entry.item.x);
      maxX = Math.max(maxX, entry.item.x);
      top = Math.max(top, entry.y + halfHeight);
      bottom = Math.min(bottom, entry.y - halfHeight);
    });
    const centerY = (top + bottom) / 2;
    // 按白点高低排序后左右轮流分列（两列各自按 y 递减，引线不交叉）
    const ordered = group.slice().sort((a, b) => entries[b].item.y - entries[a].item.y || entries[a].item.x - entries[b].item.x);
    const columns: { side: -1 | 1; indexes: number[] }[] = [
      { side: -1, indexes: [] },
      { side: 1, indexes: [] },
    ];
    ordered.forEach((index, order) => columns[order % 2].indexes.push(index));

    const columnWidth = (indexes: number[]): number => Math.max(...indexes.map((index) => entries[index].width));
    /** 这一列放得下吗（列外沿不许超出图边） */
    const fits = (side: -1 | 1, indexes: number[]): boolean => {
      if (!bounds || indexes.length === 0) return true;
      const width = columnWidth(indexes);
      const edge = side < 0 ? minX - style.columnGap : maxX + style.columnGap;
      const outer = side < 0 ? edge - width : edge + width;
      const limit = bounds.width / 2 - bounds.margin;
      return side < 0 ? outer >= -limit : outer <= limit;
    };
    const leftFits = fits(-1, columns[0].indexes);
    const rightFits = fits(1, columns[1].indexes);
    // 单侧放不下（图比名字还窄、或簇贴着图边）→ 整簇并成一列排到另一侧
    if (!leftFits) {
      columns[1].indexes = ordered;
      columns[0].indexes = [];
    } else if (!rightFits) {
      columns[0].indexes = ordered;
      columns[1].indexes = [];
    }

    columns.forEach((column) => {
      const { indexes, side } = column;
      if (indexes.length === 0) return;
      const layout = columnLayout(indexes.length, style.boxHeight, style.rowGap, centerY, bounds);
      // 列的内边（靠簇那一侧）先夹进图内（按本列最宽的名字算），再按每行自己的框宽排 ——
      // 这样「内边对齐」和「不出图」同时成立：窄名字只是往外收，内边仍落在同一条线上
      const widest = columnWidth(indexes);
      let edge = side < 0 ? minX - style.columnGap : maxX + style.columnGap;
      if (bounds) {
        const limit = bounds.width / 2 - bounds.margin;
        edge = side < 0 ? Math.max(edge, -limit + widest) : Math.min(edge, limit - widest);
      }
      indexes.forEach((index, row) => {
        const rowWidth = entries[index].width;
        result[index] = {
          ...result[index],
          x: side < 0 ? edge - rowWidth / 2 : edge + rowWidth / 2,
          y: layout.top - row * (style.boxHeight + layout.gap),
          width: rowWidth,
          leader: true,
        };
      });
    });
  });

  return result;
}
