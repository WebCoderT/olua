import { _decorator, Component, Graphics, Node } from "cc";
import { loadingLayout } from "../../../configs/scenes";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Loading 场景的进度条载体（#2142；#2303 起归入 common/）
 *
 * 只画**最基础的一条进度填充条**：底轨已烘在 `Loading.scene`（`loading_bar_track/baked_fill_rect`），
 * 本组件按 `@property` 在 `barFillNode` 上重画当前进度对应的矩形填充；
 * 宿主 `Loading.ts` 只调 `setProgress(ratio)` 这一个数据接口，不碰样式 API。
 * 几何与填充色数据读 `configs/scenes.loadingLayout.bar`。
 */
@ccclass("LoadingProgressView")
@executeInEditMode
export default class LoadingProgressView extends Component {
  /** 底部条填充（Graphics，节点 anchor 左中，原点在条左端） */
  @property({ type: Node })
  public barFillNode: Node | null = null;

  private fillGraphics: Graphics | null = null;

  protected onLoad() {
    this.fillGraphics = this.barFillNode?.getComponent(Graphics) ?? null;
    this.setProgress(0);
  }

  /** 数据接口：进度 0~100，重画最基础的填充条 */
  public setProgress(ratio: number) {
    const g = this.fillGraphics;
    if (!g) return;
    const bar = loadingLayout.bar;
    const r = Math.max(0, Math.min(100, ratio)) / 100;
    g.clear();
    if (r <= 0) return;
    g.fillColor = bar.fillTint;
    g.rect(0, -bar.height / 2, bar.width * r, bar.height);
    g.fill();
  }
}
