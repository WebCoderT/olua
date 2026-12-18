/**
 * 弹窗层的数据桥（#2300 → #2294 零豁免收口）
 *
 * `components/dialogs/**` 只调这里的数据接口；实现全部迁到
 * `ui/carriers/DialogCarrierOps`（prefab 组件载体，按 @property 持有槽位与配色），
 * 本文件只做零样式的数据转发，静态外观的唯一真相始终是 prefab。
 */
export * from "../../carriers/DialogCarrierOps";
