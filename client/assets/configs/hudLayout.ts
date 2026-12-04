/**
 * UI 布局、尺寸与图片来源的**统一入口**（barrel）
 *
 * 所有界面的位置、尺寸、图片/字体地址都集中在这里（#1909 起 configs/layout/ 目录已清零删除，
 * 具体内容迁 configs/ 顶层或随域落位；本 barrel 只剩统一转出职责）：
 * - configs/tokens.ts  设计令牌（design/olua-ui/tokens.css 的 TS 镜像：配色 / 字号 / 圆角 / 间距 / 时长 / 层级 / 舞台；#1909 自 layout/ 迁入）
 * - configs/sizes.ts   跨界面复用的尺寸与字号（uiSize）+ 按钮三档色调（buttonTone；#1909 自 layout/ 迁入）
 *
 * 约定：组件与零件只引用这里的值，**不在组件里写坐标、尺寸或图片路径**；
 * 要调界面先改这里（改数据不生效的另说，见各块的注释）。
 *
 * 兼容说明：本文件原为「常驻 HUD 布局 + 图片来源」的实际内容，现改为统一导出入口，
 * 因此原有的 `import { xxx } from "configs/hudLayout"` 全部照旧可用。
 * （原 `hudImages` / `hudSize` 已更名为 `uiImages` / `uiSize`：前者不再只管 HUD 的图，
 *   后者是跨界面公共尺寸；旧名字不再保留别名，避免两套名字并存。）
 */

// hud.ts（#1905）与 dialogSpec.ts（#1905）已迁 configs/ 顶层：
// - HUD 契约：configs/hud.ts（本 barrel 转出保旧引用兼容）
export * from "./hud";
// icons.ts / images.ts 已迁 configs/ 顶层（#1907）：
// - 矢量图标数据：configs/icons.ts（无 barrel，直引）
// - 取图函数与具名图片表：configs/images.ts
export * from "./images";
export * from "./tokens";
export * from "./sizes";
