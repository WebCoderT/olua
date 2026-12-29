import { _decorator, Color, Component, Graphics, Node, Prefab, UITransform } from "cc";
import { mountPrefabChildren, paintGuideMask, placeAt } from "../../helpers/parts/view-bindings";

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
    mountPrefabChildren(prefab, host);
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
    this.placeBubble(screenWidth, screenHeight, hole);
  }

  /** 四块矩形拼遮罩 + 高亮描边：样式取自 prefab @property，洞位与屏幕尺寸是动态数据 */
  private paintMask(screenWidth: number, screenHeight: number, hole: GuideHoleRect | null): void {
    paintGuideMask(
      this.maskG,
      this.frameG,
      screenWidth,
      screenHeight,
      hole,
      this.maskColor,
      this.frameColor,
      this.frameWidth,
    );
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
      placeAt(bubble, 0, -limitY, 0);
      return;
    }
    const above = hole.y + hole.height / 2 + this.bubbleGap + height / 2;
    const below = hole.y - hole.height / 2 - this.bubbleGap - height / 2;
    const preferred = hole.y > 0 ? below : above;
    const y = Math.max(-limitY, Math.min(limitY, preferred));
    const x = Math.max(-limitX, Math.min(limitX, hole.x));
    placeAt(bubble, x, y, 0);
  }
}
