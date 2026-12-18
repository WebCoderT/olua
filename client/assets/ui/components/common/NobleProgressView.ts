import { _decorator, Component, Node } from "cc";
import VectorBarFill from "../hud/VectorBarFill";

const { ccclass, property, executeInEditMode } = _decorator;

/** 贵族弹窗充值进度条的载体（#1951 / #2276）：底槽与填充色烘在 prefab，代码只喂比例 */
@ccclass("NobleProgressView")
@executeInEditMode
export default class NobleProgressView extends Component {
  /** 进度条槽位（保留兼容旧 prefab 引用） */
  @property(Node)
  public bar: Node | null = null;
  /** 填充节点（VectorBarFill 组件载体） */
  @property(Node)
  public barFillNode: Node | null = null;

  private get barFill(): VectorBarFill | null {
    return this.barFillNode?.getComponent(VectorBarFill) ?? null;
  }

  /** 构造 / onLoad 前的进度先记着，onLoad 后补上 */
  private pendingRate = 0;

  protected onLoad() {
    this.barFill?.setFill(this.pendingRate);
  }

  public isComplete(): boolean {
    return Boolean(this.bar && this.barFill);
  }

  /** 传进度数据（0..1） */
  public setProgress(ratio: number): void {
    this.pendingRate = Math.min(1, Math.max(0, Number(ratio) || 0));
    this.barFill?.setFill(this.pendingRate);
  }
}
