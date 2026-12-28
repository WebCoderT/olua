import { _decorator, Component } from "cc";

const { ccclass, executeInEditMode } = _decorator;

/**
 * Loading 场景的进度条载体（#2142；#2303 起归入 common/）
 *
 * 进度底轨 / 填充都已烘进 `Loading.scene`，编辑器删掉了运行时重画的填充节点，
 * 本组件不再持有 `barFillNode`、也不做 `Graphics` 绘制；`setProgress(ratio)` 保留为
 * 宿主 `Loading.ts` 的数据接口空实现（TS 只写逻辑，不碰静态样式）。
 * 重开条件：恢复运行时动态填充条时，在场景重新绑定填充节点并接回绘制。
 */
@ccclass("LoadingProgressView")
@executeInEditMode
export default class LoadingProgressView extends Component {
  /** 数据接口：进度 0~100；填充已由 prefab 静态件承担，这里不再重画 */
  public setProgress(_ratio: number): void {
    // 暂时放置：动态填充节点已移除
  }
}
