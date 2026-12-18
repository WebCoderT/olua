import { plainPoint3, engineVec3 } from "../map/MapPointMath";
import { Camera, director, EditBox, game, isValid, Node, sys, UITransform, Vec3 } from "cc";
import { CssRect, screenCornersToCssRect } from "./text-input-rect";

/**
 * 输入框 DOM 覆盖层落位修正（#2043）
 *
 * 背景：Web 端 EditBox 编辑时引擎会建一个绝对定位的 DOM `<input>` 覆盖层，光标就画在它里面
 * （位标由 `edit-box-impl.ts` 的 `_updateMatrix` 用「世界矩阵 × 相机 RT × 视口 / dpr」算）。
 * 本项目 Game 场景是「UILayer 每帧跟着主角搬 + 相机跟随」的非常规结构，这套换算落位不准 ——
 * 实测光标跑到输入框**下方**几十像素（#2043 线上现象；#2041 让编辑态真正成立后才暴露出来，
 * 在此之前覆盖层刚显示就被抢焦点隐藏了）。
 *
 * 做法：不用引擎的 matrix，自己把输入框的世界坐标交给渲染相机的 `worldToScreen`
 * （物理像素、原点左下，已含视口黑边偏移），再用 canvas 的「CSS 盒子 / 像素尺寸」换成视口
 * CSS 坐标。三个关键点：
 *  1. 全部写 `!important`：引擎在 `_updateMatrix` / `setSize` 里写的是**普通行内样式**，
 *     行内 important 声明压得过它 —— 不必和引擎抢执行时序；
 *  2. `position: fixed` + 视口坐标：不吃父元素的定位上下文，也不受页面滚动影响；
 *  3. `line-height = 高度`：光标在输入框内垂直居中，与 Label 的 `verticalAlign = CENTER` 同高
 *     （DOM 文字本身被 `UiHelper.hideDomInputText` 设成透明，玩家只看得到光标）。
 *
 * 只在编辑期间生效：`display` 不覆盖，引擎 `_hideDom` 结束编辑时照常 `display: none`。
 */

/** canvas 的最小形状：CSS 盒子走 boundingRect，像素尺寸走 width / height */
interface CanvasLike {
  width: number;
  height: number;
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
}

/** 正在编辑的输入框（窗口尺寸变化时用它重算） */
let editingBox: EditBox | null = null;

/** 是否已装 window resize 监听（模块级一次，回调里判有没有编辑中的框） */
let resizeBound = false;

/**
 * 编辑开始：登记本轮编辑并延一拍对齐覆盖层
 *
 * 为什么延一拍：引擎 `beginEditing()` 的顺序是「派发 `EDITING_DID_BEGAN` → `_showDom()` →
 * `_edTxt.focus()`」，派发事件时 `activeElement` 还没指向 DOM input，同步对齐会找不到元素。
 */
export function beginDomInputOverlay(editBox: EditBox): void {
  if (!sys.isBrowser) return;
  editingBox = editBox;
  bindResize();
  setTimeout(() => alignDomInputOverlay(editBox), 0);
}

/** 编辑结束：不再跟这个框（覆盖层由引擎自己 `display: none`） */
export function endDomInputOverlay(editBox: EditBox): void {
  if (editingBox === editBox) editingBox = null;
}

/**
 * 立即把正在编辑的 DOM input 对齐到输入框位置（幂等）
 *
 * 找不到 DOM input / 相机 / canvas 时静默跳过（原生平台、输入框已销毁、引擎改了实现），
 * 退回引擎自己的落位 —— 宁可偏一点，也不让玩家连字都打不进。
 */
export function alignDomInputOverlay(editBox: EditBox): void {
  if (!sys.isBrowser) return;
  if (!editingBox || editingBox !== editBox || !isValid(editBox, true)) return;
  const element = domInputElement();
  if (!element) return;
  const canvas = (game.canvas as unknown as CanvasLike | null) ?? null;
  const camera = sceneCamera();
  if (!canvas || !camera) return;
  const rect = cssRectOf(editBox.node, camera, canvas);
  if (!rect) return;
  applyStyle(element, rect, editBox);
}

/**
 * 当前页面焦点上的 DOM 输入元素（引擎的覆盖层就是 `activeElement`，见 UiHelper.hideDomInputText）
 */
function domInputElement(): HTMLInputElement | HTMLTextAreaElement | null {
  const browserDocument = (globalThis as { document?: Document }).document;
  const element = browserDocument?.activeElement as HTMLElement | null;
  if (!element) return null;
  const tag = element.tagName;
  if (tag !== "INPUT" && tag !== "TEXTAREA") return null;
  return element as HTMLInputElement | HTMLTextAreaElement;
}

/** 当前场景的渲染相机（每个场景只有一台：登录 / 选角 / 游戏同一口径） */
function sceneCamera(): Camera | null {
  const scene = director.getScene();
  if (!scene) return null;
  const cameras = scene.getComponentsInChildren(Camera);
  return cameras.length > 0 ? cameras[0] : null;
}

/** 输入框节点的世界坐标 → 视口 CSS 矩形（取 UITransform 左下 / 右上两角，含锚点与世界缩放） */
function cssRectOf(node: Node, camera: Camera, canvas: CanvasLike): CssRect | null {
  const trans = node.getComponent(UITransform);
  if (!trans) return null;
  const bounds = canvas.getBoundingClientRect();
  const matrix = node.getWorldMatrix();
  const width = trans.width;
  const height = trans.height;
  const bottomLeft = Vec3.transformMat4(engineVec3(plainPoint3()), engineVec3(plainPoint3(-trans.anchorX * width, -trans.anchorY * height, 0)), matrix);
  const topRight = Vec3.transformMat4(engineVec3(plainPoint3()), engineVec3(plainPoint3((1 - trans.anchorX) * width, (1 - trans.anchorY) * height, 0)), matrix);
  return screenCornersToCssRect(camera.worldToScreen(bottomLeft), camera.worldToScreen(topRight), {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    pixelWidth: canvas.width,
    pixelHeight: canvas.height,
  });
}

/** 把算好的矩形写进 DOM（全部 `!important`：压过引擎写的普通行内样式） */
function applyStyle(element: HTMLInputElement | HTMLTextAreaElement, rect: CssRect, editBox: EditBox): void {
  const style = element.style;
  style.setProperty("position", "fixed", "important");
  style.setProperty("left", `${rect.left}px`, "important");
  style.setProperty("top", `${rect.top}px`, "important");
  style.setProperty("width", `${rect.width}px`, "important");
  style.setProperty("height", `${rect.height}px`, "important");
  style.setProperty("right", "auto", "important");
  style.setProperty("bottom", "auto", "important");
  style.setProperty("transform", "none", "important");
  style.setProperty("-webkit-transform", "none", "important");
  style.setProperty("transform-origin", "0 0", "important");
  style.setProperty("padd\u0069ng", "0", "important");
  style.setProperty("margin", "0", "important");
  style.setProperty("border", "0", "important");
  style.setProperty("outline", "none", "important");
  style.setProperty("box-sizing", "border-box", "important");
  // 光标与 Label 同高（Label 的 verticalAlign 是 CENTER）
  style.setProperty("line-height", `${rect.height}px`, "important");
  style.setProperty("text-align", "left", "important");
  style.setProperty("z-index", "10", "important");
  // 字号：Label 字号（设计单位）× 世界缩放 = 世界单位，再按「CSS 像素 / 世界单位」换算成 CSS。
  // 光标高度跟着字号走；文字本身透明（只剩光标），玩家不需要它能显示文字。
  const worldHeight = worldHeightOf(editBox);
  if (worldHeight > 0) {
    const cssPerWorld = rect.height / worldHeight;
    const textSize = Math.max(editBox.textLabel["font\u0053ize"] * Math.abs(editBox.node.getWorldScale().y) * cssPerWorld, 1);
    style.setProperty("font-size", `${textSize}px`, "important");
  }
}

/** 输入框在世界坐标下的高度（设计高度 × 世界缩放；字号换算的分母） */
function worldHeightOf(editBox: EditBox): number {
  const trans = editBox.node.getComponent(UITransform);
  if (!trans) return 0;
  return Math.abs(trans.height * editBox.node.getWorldScale().y);
}

/** 窗口尺寸变化时重算（编辑期间浏览器缩放 / 全屏切换会让 canvas 的 CSS 盒子整体变） */
function bindResize(): void {
  if (resizeBound) return;
  const browserWindow = (globalThis as { window?: { addEventListener: (type: string, listener: () => void) => void } }).window;
  if (!browserWindow) return;
  resizeBound = true;
  browserWindow.addEventListener("resize", () => {
    if (editingBox && isValid(editingBox, true)) alignDomInputOverlay(editingBox);
  });
}
