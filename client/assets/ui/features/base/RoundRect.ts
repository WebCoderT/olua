import { _decorator, Component } from "cc";

const { ccclass } = _decorator;

/**
 * 圆角矩形底板的 View（#2283）
 *
 * 世界地图城卡 / 聚合卡 / 仓库格 / 拖拽高亮的填充与描边已合成一张 PNG 烘进 prefab，
 * 不再运行时 `roundRect + fill + stroke`（含 1px 描边实机不渲染的旧坑）。
 *
 * 外观全部由 prefab 里的静态节点提供，组件只是留在 prefab 上的载体标记，不再持有
 * bakedNodes 引用、也不做完整性 fail-fast —— 存量 prefab（拖拽高亮 / 仓库格）本来就没
 * 烘焙节点，一旦激活就会误报缺件。删掉节点就是不再需要，这里同步去掉对它的依赖。
 */
@ccclass("RoundRect")
export default class RoundRect extends Component {}
