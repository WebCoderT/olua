/**
 * 弹窗骨架 prefab 契约（#1386 弹窗 prefab 化第一期）
 *
 * 静态骨架（底板/标题/关闭键/拖拽柄/短金线）与头部摆位几何固化在
 * `ui/prefabs/dialogs/DialogFrame.prefab`（DialogFrame 组件 @property 承载），
 * `GameUiHelper.createDialog` 实例化后只写文案与尺寸；这里登记 prefab 内的**固定节点名**
 * —— 组件引用走 prefab 序列化的 @property 绑定（不走名字查找），本契约是**单测断言
 * prefab 结构的单一真相**（test-dialog-frame-prefab 按它解析，不手抄节点名；
 * prefab 改层级/重命名节点要同步这里）。
 *
 * #1863：运行时几何/配色读点已全部内联进组件
 * （面板皮肤 → VectorPlate、头部几何 → DialogFrameBase、缺省尺寸 → dialog-builder.DIALOG_FRAME_SIZE），
 * 原 `dialogFrame` 布局导出删除 —— 本文件只剩节点名契约。
 */
export const dialogFramePrefab = {
  nodes: {
    headDrag: "HeadDrag",
    closeButton: "CloseButton",
    title: "Title",
    titleRule: "TitleRule",
  },
};

