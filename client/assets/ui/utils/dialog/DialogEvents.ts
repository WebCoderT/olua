/**
 * 弹窗统一关闭事件（#1408 ESC 关闭最上层弹窗）
 *
 * × 关闭键（DialogFrame）与 ESC 关顶窗（LayerManager.closeTopDialog）都不再直接 destroy，
 * 而是先在弹窗根上广播本事件、监听方自己收尾（BaseDialog 借此先跑 onClose 钩子再自毁），
 * 没有监听方时由广播方兜底销毁 —— 行为与原来的直 destroy 一致。
 *
 * 独立成无依赖的小模块：LayerManager、DialogFrame、dialog-kit 三方都要引用这个字符串，
 * 放任何一方都会造成「被引用方反向引用引用方」的环（LayerManager ↔ DialogFrame / DialogBehavior）。
 */
export const DIALOG_CLOSE_EVENT = "dialog-close";
