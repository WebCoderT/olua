/**
 * 8 宫格画布渲染
 *
 * 每个格子 = 一个朝向：裸模站在宿主原点上，当前装备叠上去。
 * 绘制的几何全部来自 `model.ts`（与游戏同一套语义），这里只负责把矩形画出来。
 *
 * 与内观对齐工作台同一套克制画法：只画 **客户端外观显示区 40×70 基准框（虚线）**
 * + 真实轮廓 + 当前装备，不画网格、画布框、裁剪框、地面线、手位十字、碰撞盒等
 * 跟对齐无关的辅助线。
 *
 * 两个容易画错、但直接影响判断的细节：
 *   1. **遮挡顺序**：置顶开关打开时装备永远在最上面；关掉才按游戏内层序
 *      （背对观众的朝向下武器在身体后面，与客户端 `CLOTH_ON_TOP_DIRECTIONS` 同一张表）；
 *   2. **参考框画在图像之上**：画在下面会被不透明的身体 / 装备完全盖住，等于没有；
 *      所以统一在**所有图像之后**画，顺序与遮挡无关。
 */

import type { Atlas, SolidBox, SpriteFrameInfo } from "./atlas";
import { standFrameNameOf } from "./atlas";
import type { Geometry, ScreenRect, Vec2 } from "./model";
import { contentRect, DIRECTIONS, solidScreenRect } from "./model";

/** 这些朝向下身体在武器上方（武器在身后）——与客户端 `RoleAppearance.CLOTH_ON_TOP_DIRECTIONS` 一致 */
const BODY_ON_TOP = new Set(["left", "left_up", "up", "left_down"]);

/** 参考框开关（与内观对齐同一套克制口径：只留显示区、轮廓、遮挡顺序） */
export interface Guides {
  /** 客户端外观显示区（roleBody.size = 40×70，锚点在脚下；虚线基准框） */
  display: boolean;
  /** 真实轮廓（alpha>200，亮绿） */
  solid: boolean;
  /**
   * 装备画在裸模**之上**（默认开）
   *
   * 4 个背对朝向在游戏里是「身体压着装备」，衣服整件被挡住 —— 看不见就没法用眼睛判断
   * 「对上没有」，只能盯着数字盲调。工作台的用途是比对位置，不是复核遮挡层次，
   * 所以默认置顶；要核对「背对时武器在身后」这种层次时把这一项关掉（关 = 按游戏遮挡）。
   */
  itemTop: boolean;
}

/** 客户端角色外观显示尺寸（来自 catalog.body，与 roleBody.size 同一份 40×70） */
export interface BodySize {
  width: number;
  height: number;
}

/** 一格的绘制数据 */
export interface CellSpec {
  /** 在第几格（0~7，与 directions 下标一致） */
  index: number;
  rect: ScreenRect;
  /** 格子内宿主原点的屏幕坐标 */
  origin: Vec2;
  /** 1 游戏单位 = k 像素 */
  k: number;
  roleAtlas: Atlas;
  roleGeometry: Geometry;
  itemAtlas: Atlas | null;
  itemGeometry: Geometry | null;
  selected: boolean;
  hovered: boolean;
  /**
   * 基准裸模的不透明度。默认 1；调裸模自身时降到 0.35 —— 那时基准与对象是同一张图，
   * 半透明的「原点位置」正好当参照，能直接看出偏移了多少。
   */
  roleAlpha?: number;
  /** 客户端外观显示尺寸（画 40×70 基准框用；清单没给就不画，其余照旧） */
  body?: BodySize;
}

const COLORS = {
  cell: "#171a21",
  cellBorder: "#2b313b",
  cellSelected: "#4da6ff",
  cellHover: "#3d4856",
  text: "#9aa4b2",
  textActive: "#e6ecf5",
  displayRect: "rgba(150,170,200,0.35)",
  solid: "rgba(110,232,110,0.75)",
  feetOk: "rgba(150,164,180,0.9)",
  feetBad: "rgba(255,120,120,0.95)",
  /** 位置已飞出格子（这一格里看不到东西，只有数字能说明它在哪） */
  textWarn: "rgba(255,182,72,0.95)",
};

/**
 * 取一个朝向的站立首帧
 *
 * 新套装图集（`equipment/clothes/<套装>/out.plist`）的帧名是整表序号 `00000.png` /
 * `00008.png`…，没有老布局的 `d0_00.png`。过去这里写死 `frameNameOf`，结果裸模能画、
 * 新衣服取不到帧直接不显示；统一走 `standFrameNameOf` 按图集实际键选，两种布局都兼容。
 */
function frameOf(atlas: Atlas, direction: number): SpriteFrameInfo | null {
  return atlas.frames.get(standFrameNameOf(atlas, direction, 0)) ?? null;
}

/** 画一张精灵（按裁剪区还原到内容矩形） */
function drawSprite(ctx: CanvasRenderingContext2D, atlas: Atlas, frame: SpriteFrameInfo, rect: ScreenRect) {
  ctx.drawImage(atlas.image, frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h, rect.x, rect.y, rect.w, rect.h);
}

function strokeRect(ctx: CanvasRenderingContext2D, rect: ScreenRect, color: string, dash: number[] = [], width = 1) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w, rect.h);
  ctx.restore();
}

/** 轮廓（屏幕矩形）；素材缺帧时返回 null */
export function solidOf(solid: SolidBox | null, frame: SpriteFrameInfo, origin: Vec2, position: Vec2, scale: number, k: number): ScreenRect | null {
  if (!solid) return null;
  const content = contentRect(frame, origin, position, scale, k);
  return solidScreenRect(solid, content, scale * k);
}

/** 画一格 */
export function drawCell(ctx: CanvasRenderingContext2D, spec: CellSpec, guides: Guides, solidOfRole: SolidBox | null) {
  const { rect, origin, k } = spec;
  const dirName = DIRECTIONS[spec.index] ?? "down";

  // 格子底（不画网格线：对齐只看显示区基准框与真实轮廓）
  ctx.fillStyle = COLORS.cell;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  const roleFrame = frameOf(spec.roleAtlas, spec.index);
  const itemFrame = spec.itemAtlas ? frameOf(spec.itemAtlas, spec.index) : null;
  const rolePos = spec.roleGeometry.outPositions[spec.index] ?? [0, 0];
  const itemPos = spec.itemGeometry?.outPositions[spec.index] ?? [0, 0];

  const roleContent = roleFrame ? contentRect(roleFrame, origin, rolePos, spec.roleGeometry.outScale, k) : null;
  const roleSolidRect = roleFrame ? solidOf(solidOfRole, roleFrame, origin, rolePos, spec.roleGeometry.outScale, k) : null;
  const itemContent = itemFrame && spec.itemGeometry ? contentRect(itemFrame, origin, itemPos, spec.itemGeometry.outScale, k) : null;

  // 身体 / 装备的绘制顺序
  //
  // 置顶（默认）：装备永远最后画。背对朝向里身体原本压在装备上，衣服被挡得只剩一条边，
  //   而这一屏的全部意义就是「用眼睛看衣服落在哪」——看不见等于没画。
  // 关闭置顶：按游戏内层序（背对时武器在身后），用来复核层次。
  const bodyOnTop = !guides.itemTop && BODY_ON_TOP.has(dirName);
  const drawBody = () => {
    if (!roleFrame || !roleContent) return;
    const alpha = spec.roleAlpha ?? 1;
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    drawSprite(ctx, spec.roleAtlas, roleFrame, roleContent);
    ctx.restore();
  };
  const drawItem = () => {
    if (!itemFrame || !spec.itemAtlas || !itemContent) return;
    drawSprite(ctx, spec.itemAtlas, itemFrame, itemContent);
  };

  if (bodyOnTop) {
    drawItem();
    drawBody();
  } else {
    drawBody();
    drawItem();
  }

  // 参考框：统一压在所有图像之上（被不透明的身体/装备盖住就等于没画）
  // 只保留客户端外观显示区 40×70 基准框与真实轮廓，和内观对齐同一套口径。
  if (guides.display && spec.body && spec.body.width > 0 && spec.body.height > 0) {
    const { width, height } = spec.body;
    strokeRect(
      ctx,
      {
        x: origin[0] - (width * k) / 2,
        y: origin[1] - height * k,
        w: width * k,
        h: height * k,
      },
      COLORS.displayRect,
      [6, 3],
      2,
    );
  }
  if (guides.solid && roleSolidRect) strokeRect(ctx, roleSolidRect, COLORS.solid, [], 1.5);

  ctx.restore();

  // 边框（选中态在格子外沿，避免被 clip 掉一半）
  strokeRect(ctx, rect, spec.selected ? COLORS.cellSelected : spec.hovered ? COLORS.cellHover : COLORS.cellBorder, [], spec.selected ? 2 : 1);

  // 方向名 + 当前位置
  ctx.save();
  ctx.font = "12px -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.textBaseline = "top";
  ctx.fillStyle = spec.selected ? COLORS.textActive : COLORS.text;
  ctx.fillText(`${spec.index + 1} · ${dirName}`, rect.x + 8, rect.y + 6);
  if (spec.itemGeometry) {
    const pos = spec.itemGeometry.outPositions[spec.index] ?? [0, 0];
    /**
     * 位置超出「一格的可见范围」时标琥珀：那意味着这一格里的东西已经跑到格子外面
     * （`up` 方向曾存着 `y = 199.7`，格子里是空的，看起来像「这一格没有裸模」）。
     * 数字是唯一能把这件事说清楚的地方 —— 画面上它就是不在，没有别的线索。
     */
    const span = rect.w / k;
    const offGrid = Math.abs(pos[0]) > span || Math.abs(pos[1]) > span;
    ctx.fillStyle = offGrid ? COLORS.textWarn : "rgba(150,164,180,0.75)";
    ctx.textAlign = "right";
    ctx.fillText(offGrid ? `${pos[0].toFixed(1)}, ${pos[1].toFixed(1)} 出格` : `${pos[0].toFixed(1)}, ${pos[1].toFixed(1)}`, rect.x + rect.w - 8, rect.y + 6);
    ctx.textAlign = "left";
  }
  // 裸模脚底离地面多少（正 = 悬空，负 = 陷进地里）
  //
  // 这是「锚点在脚下没有」的数字化判据：0 附近才对，差 30 就是这一格整件沉了半个身子。
  if (roleSolidRect) {
    const delta = (origin[1] - (roleSolidRect.y + roleSolidRect.h)) / k;
    ctx.textBaseline = "bottom";
    ctx.fillStyle = Math.abs(delta) > 2 ? COLORS.feetBad : COLORS.feetOk;
    ctx.fillText(`脚底 ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}`, rect.x + 8, rect.y + rect.h - 6);
  }
  ctx.restore();
}

/**
 * 计算 8 宫格布局
 *
 * 4 列 × 2 行，格子正方形、随容器宽度自适应；返回每格的矩形与宿主原点。
 * 宿主原点放在格子中线偏下（角色的脚在下方，偏上会顶到格子边）。
 */
export function layoutCells(width: number, gap = 8, padding = 10): { cells: ScreenRect[]; cellSize: number; height: number } {
  const usable = width - padding * 2 - gap * 3;
  const cellSize = Math.max(120, Math.floor(usable / 4));
  const cellH = cellSize;
  const height = padding * 2 + cellH * 2 + gap;
  const cells: ScreenRect[] = [];
  for (let index = 0; index < 8; index++) {
    const col = index % 4;
    const row = Math.floor(index / 4);
    cells.push({
      x: padding + col * (cellSize + gap),
      y: padding + row * (cellH + gap),
      w: cellSize,
      h: cellH,
    });
  }
  return { cells, cellSize, height };
}

/**
 * 格子内的宿主原点（中线偏下）
 *
 * 0.56 是按「身体以画布中心压着原点」定的老位置；现在裸模真的**站在**原点上，
 * 客户端外观显示区高 70 个单位、举起来的武器还能再高 20，原点再往下挪一点才不至于顶到格子边。
 * 这一处只影响构图，拖动与命中都读同一个函数，不会错位。
 */
export function originOfCell(cell: ScreenRect): Vec2 {
  return [cell.x + cell.w / 2, cell.y + cell.h * 0.62];
}
