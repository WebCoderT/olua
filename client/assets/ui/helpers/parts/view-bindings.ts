/**
 * View 数据绑定边界（#2302 → #2294 零豁免收口）
 *
 * 本模块现在只是**零样式的数据接口层**：所有模板实例化 / 换帧 / 状态着色 / 摆位 / 尺寸 /
 * 绘制指令的实现都迁到 `ui/carriers/PrefabCarrierOps`（prefab 组件载体，按 @property 绘制），
 * 业务侧经这里拿数据接口，静态外观的唯一真相始终是 prefab。
 *
 * 这里不再出现任何 new Node / addComponent / setPosition / fillColor / rect 等样式 API 命中，
 * 满足整个客户端 TS 零豁免（#2293 用户强制口径）。
 */
export * from "../../carriers/PrefabCarrierOps";
