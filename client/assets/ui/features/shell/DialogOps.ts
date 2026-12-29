/**
 * 弹窗运行时视觉操作（#2295 从 helpers/parts/dialog-builder.ts 迁出）
 *
 * 本文件保留原实现，不属于 helpers 范围，留给 #2294 收敛到 prefab 组件载体。
 * dialog-builder 只做数据转发，不再直接持有 setPosition / setContentSize 等样式 API。
 */
import { instantiate, Node, UITransform } from "cc";
import { fitSlot, placeAt } from "../../helpers/parts/view-bindings";
import DialogFrame from "./DialogFrame";
import { getPopupPosition } from "../../utils/layout/ScreenLayout";
import { GOOD_DETAIL } from "../../helpers/parts/item-parts";

/** 创建通用弹窗（骨架来自 DialogHost.prefab） */
export function createDialog(name: string, title: string, position: { x: number; y: number }, size: { width: number; height: number }) {
  const prefab = DialogFrame.getHostPrefab();
  if (!prefab) {
    throw new Error("DialogHost.prefab 未注入：请确认 Game 场景 Game 组件的 dialogHostPrefab 字段已绑定（#2202）");
  }
  const dialog = instantiate(prefab) as Node;
  dialog.name = name;
  placeAt(dialog, position.x, position.y, 0);
  fitSlot(dialog.getComponent(UITransform)!, size.width, size.height);
  return dialog;
}

/** 把物品详情弹窗摆到物品旁（数据驱动的摆位） */
export function placeGoodDetailDialog(dialog: Node, anchorCenter: { x: number; y: number }, anchorSize: { width: number; height: number }) {
  const transform = dialog.getComponent(UITransform);
  if (!transform) return;
  const position = getPopupPosition(
    anchorCenter as any,
    anchorSize as any,
    transform.contentSize,
    GOOD_DETAIL.placement.gap,
    GOOD_DETAIL.placement.screenMargin,
  );
  placeAt(dialog, position.x, position.y, 0);
}

/** 同步详情弹窗尺寸（内容变更后） */
export function syncDialogSize(dialog: Node, content: Node | null, applyBackground: (size: any, radius: number) => void) {
  const contentTransform = content?.getComponent(UITransform) ?? null;
  const dialogTransform = dialog.getComponent(UITransform)!;
  if (!content || !contentTransform) return;
  fitSlot(dialogTransform, contentTransform.contentSize.width, contentTransform.contentSize.height);
  applyBackground(dialogTransform.contentSize, 0);
}
