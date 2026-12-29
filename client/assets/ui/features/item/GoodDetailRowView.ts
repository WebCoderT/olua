import { _decorator, Component } from "cc";

const { ccclass } = _decorator;

/**
 * 详情弹窗「属性行」的载体组件（挂在每个动态属性行 prefab 的根节点上）
 *
 * `AttrRow.prefab` 的 key / value 两个 Label 节点已删除，属性行不再由运行时填值；
 * 组件保留为空壳以兼容既有 prefab 序列化，不再持有 Label 引用、也不做 instantiate/apply。
 * 重开条件：恢复属性行显示时重新烘静态行 prefab 并接回 `GoodDetailBody.fill()`。
 */
@ccclass("GoodDetailRowView")
export default class GoodDetailRowView extends Component {}
