import { _decorator, Color, Component, Graphics, instantiate, Node, Prefab, UITransform } from "cc";

const { ccclass, property } = _decorator;

/** 高亮洞（本层局部坐标，原点屏幕中心）；只传数据，不含任何绘制指令 */
export interface GuideHoleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 引导遮罩层的绘制/定位载体（#2303）
 *
 * 静态骨架与配色全部烘在 `GuideOverlay.prefab`：四块遮罩的 fillColor、描边的 strokeColor /
 * lineWidth、气泡边距都作为 @property 序列化在 prefab 上，编辑器打开即可见。
 * 本组件只提供两个**数据接口**：`mount()` 把 prefab 静态骨架挂到宿主，`applyHole()` 按洞位
 * （随步骤变化，唯一动态数据）画遮罩/描边并摆气泡。宿主 `GuideOverlay.ts` 只写动态文本、
 * 切 active、绑事件、算洞位坐标，不碰任何样式 API。
 */
@ccclass("GuideOverlayView")
export default class GuideOverlayView extends Component {
  /** 四块黑边遮罩的 Graphics 载体 */
  @property({ type: Node })
  public maskNode: Node | null = null;
  /** 金色高亮框的 Graphics 载体 */
  @property({ type: Node })
  public frameNode: Node | null = null;
  /** 气泡根节点（定位用） */
  @property({ type: Node })
  public bubbleNode: Node | null = null;

  /** 遮罩色（prefab override） */
  @property
  public maskColor: Color = Color.WHITE.clone().set(0, 0, 0, 150);
  /** 高亮框色（prefab override） */
  @property
  public frameColor: Color = Color.WHITE.clone().set(255, 214, 102, 255);
  /** 高亮框线宽（prefab override） */
  @property
  public frameWidth: number = 3;
  /** 离屏幕边缘的安全边距（prefab override） */
  @property
  public screenMargin: number = 24;
  /** 气泡与高亮框的间距（prefab override） */
  @property
  public bubbleGap: number = 18;

  /**
   * 把 prefab 的静态骨架挂到宿主节点（唯一 prefab 实例化边界）。
   * 宿主是 `GuideOverlay` 自己（Node 子类，addToUILayer 契约不变），prefab 根只做搬运。
   */
  static mount(prefab: Prefab, host: Node): void {
    const body = instantiate(prefab);
    for (const child of body.children.slice()) child.setParent(host);
    body.destroy();
  }

  private get maskG(): Graphics | null {
    return this.maskNode?.getComponent(Graphics) ?? null;
  }

  private get frameG(): Graphics | null {
    return this.frameNode?.getComponent(Graphics) ?? null;
  }

  /** 数据接口：洞位（null = 目标还没创建出来）+ 屏幕尺寸 → 画遮罩/描边、摆气泡 */
  public applyHole(hole: GuideHoleRect | null, screenWidth: number, screenHeight: number): void {
    this.paintMask(screenWidth, screenHeight, hole);
    this.paintFrame(hole);
    this.placeBubble(screenWidth, screenHeight, hole);
  }

  /** 四块矩形拼遮罩；没有洞时整屏一块 */
  private paintMask(screenWidth: number, screenHeight: number, hole: GuideHoleRect | null): void {
    const g = this.maskG;
    if (!g) return;
    g.clear();
    const left = -screenWidth / 2;
    const bottom = -screenHeight / 2;
    const right = left + screenWidth;
    const top = bottom + screenHeight;
    g.fillColor = this.maskColor;
    if (!hole) {
      g.rect(left, bottom, screenWidth, screenHeight);
      g.fill();
      return;
    }
    const holeLeft = hole.x - hole.width / 2;
    const holeRight = hole.x + hole.width / 2;
    const holeBottom = hole.y - hole.height / 2;
    const holeTop = hole.y + hole.height / 2;
    g.rect(left, holeTop, screenWidth, top - holeTop);
    g.rect(left, bottom, screenWidth, holeBottom - bottom);
    g.rect(left, holeBottom, holeLeft - left, hole.height);
    g.rect(holeRight, holeBottom, right - holeRight, hole.height);
    g.fill();
  }

  /** 高亮框描边（没有洞就不画） */
  private paintFrame(hole: GuideHoleRect | null): void {
    const g = this.frameG;
    if (!g) return;
    g.clear();
    if (!hole) return;
    g.lineWidth = this.frameWidth;
    g.strokeColor = this.frameColor;
    g.rect(hole.x - hole.width / 2, hole.y - hole.height / 2, hole.width, hole.height);
    g.stroke();
  }

  /** 气泡贴边夹取：洞在上半屏放下面，反之放上面；四向夹保证不出屏 */
  private placeBubble(screenWidth: number, screenHeight: number, hole: GuideHoleRect | null): void {
    const bubble = this.bubbleNode;
    if (!bubble) return;
    const transform = bubble.getComponent(UITransform);
    const height = transform ? transform.height : 0;
    const width = transform ? transform.width : 0;
    const limitY = screenHeight / 2 - this.screenMargin - height / 2;
    const limitX = screenWidth / 2 - this.screenMargin - width / 2;
    if (!hole) {
      bubble.setPosition(0, -limitY, 0);
      return;
    }
    const above = hole.y + hole.height / 2 + this.bubbleGap + height / 2;
    const below = hole.y - hole.height / 2 - this.bubbleGap - height / 2;
    const preferred = hole.y > 0 ? below : above;
    const y = Math.max(-limitY, Math.min(limitY, preferred));
    const x = Math.max(-limitX, Math.min(limitX, hole.x));
    bubble.setPosition(x, y, 0);
  }
}
