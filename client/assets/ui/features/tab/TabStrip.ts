import { _decorator, Component } from "cc";

const { ccclass } = _decorator;

/**
 * 页签条组件的载体（#1417 起；2026-12-15 起各窗走 TabsAnchor 静态节点）
 *
 * 编辑器已删除静态页签节点（ReportDialog.prefab 的 slots 全为 null），
 * 组件保留为空壳以兼容既有 prefab 序列化，不再持有 slots / keys 或做页签绘制与选中态。
 * 重开条件：恢复页签节点与绑定时重新接回 setup / bindStatic / paint 与 TabItem 接线。
 */
@ccclass("TabStrip")
export default class TabStrip extends Component {}
