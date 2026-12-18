/**
 * 弹窗数据桥的实现载体（#2294 零豁免收口）
 *
 * 从 helpers/parts/dialog-primitives.ts 迁出；helpers 侧只保留零样式的数据接口。
 * 模板实例化 / 换帧 / 摆位 / 配色写入只在 prefab 组件载体实现里出现，
 * 静态几何 / 字号 / 配色以 prefab 为唯一真相。
 */
import { _decorator, Component, Node as CarrierNode } from "cc";
const { ccclass, property } = _decorator;

/** 弹窗载体的契约：prefab 烘死静态件，@property 只持有需要写数据的槽位引用。 */
@ccclass("DialogCarrierOps")
export class DialogCarrierOps extends Component {
  @property({ type: [CarrierNode] })
  public slots: CarrierNode[] = [];
}

/**
 * 弹窗层的数据桥（#2300）
 *
 * `components/dialogs/**` 只调这里的数据接口，不直接写静态几何 / 颜色 / 字号 / 图片帧。
 * 本文件是 helpers 层的引擎调用收敛点（#2295 范围），不是 dialogs 的豁免口：
 * 唯一职责是把「prefab → 节点」与「资源路径 → 图标」「数据 → 摆位」这些**数据操作**
 * 收在一处，静态外观的唯一真相始终是 prefab。
 */
import { Button, Color, Graphics, instantiate, isValid, Label, Node, Prefab, resources, Sprite, SpriteFrame, UITransform } from "cc";
import { updateNodeIcon } from "../helpers/parts/ui-parts";

/** 从 prefab 建节点（唯一入口；调用方不得对结果改静态样式，只写动态数据） */
export function mountPrefab(template: Prefab | Node): Node {
  return instantiate(template) as Node;
}

/** 清图标槽（切空数据时防串图） */
export function clearIcon(node: Node | null | undefined): void {
  const sprite = node?.getComponent(Sprite);
  if (sprite && isValid(sprite)) sprite.spriteFrame = null;
}

/** 用资源路径填 prefab 上的图标槽（异步回填 + 序号防串图） */
export function bindIcon(node: Node | null | undefined, src: string): void {
  updateNodeIcon(node as Node, src);
}

/** 把已加载的帧套到 prefab 槽位（数据帧，不改几何） */
export function applyIcon(node: Node | null | undefined, frame: SpriteFrame | null): void {
  const sprite = node?.getComponent(Sprite);
  if (sprite && isValid(sprite)) sprite.spriteFrame = frame;
}

/** 异步加载图片帧（资源后缀约定收敛在此，调用方只给资源目录） */
export function loadFrameAsync(src: string): Promise<SpriteFrame> {
  return new Promise((resolve, reject) => {
    resources.load(`${src}/spriteFrame`, SpriteFrame, (err, frame) => {
      if (err) reject(err);
      else if (frame) resolve(frame);
      else reject(new Error(`loadFrameAsync: empty frame ${src}`));
    });
  });
}

/** 按数据摆位（指针跟随 / 地图标记 / 缩放预览这类纯数据坐标） */
export function placeNode(node: Node, x: number, y: number, z = 0): void {
  node.setPosition(x, y, z);
}

/** 按数据缩放（地图预览的 zoom） */
export function scaleNode(node: Node, x: number, y: number, z = 1): void {
  node.setScale(x, y, z);
}

/** 置顶（纯层级顺序，不改外观） */
export function frontNode(node: Node): void {
  const parent = node.parent;
  node.setSiblingIndex(parent ? parent.children.length : 0);
}

/** 数据色写文本（关系色 / 区服状态色 / 属性增减色这类随业务变化的色） */
export function tintLabel(label: Label | null | undefined, color: Color): void {
  if (label && isValid(label)) label.color = color;
}

/** 数据驱动的容器尺寸（动态内容区，静态件一律烘 prefab） */
export function fitNode(node: Node, width: number, height: number): void {
  node.getComponent(UITransform)?.setContentSize(width, height);
}

/** 全屏输入宿主：补齐 UITransform 后按设计分辨率撑满（宿主不画像素，样式在 prefab） */
export function fitRoot(node: Node, width: number, height: number): void {
  const transform = node.getComponent(UITransform) ?? node.addComponent(UITransform);
  transform.setContentSize(width, height);
}

/** 动画帧尺寸适配：按数据改 UITransform 尺寸 / 锚点（不是 UI 定义） */
export function fitTransform(transform: UITransform, width: number, height: number, anchorX?: number, anchorY?: number): void {
  transform.setContentSize(width, height);
  if (anchorX !== undefined && anchorY !== undefined) transform.setAnchorPoint(anchorX, anchorY);
}

/** 纯排版参数数据桥：对齐 npcLabelLayout 的纯函数入参（字号只是布局估算用数据） */
export function npcLabelStyle(s: {
  textSize: number; boxWidth: number; boxHeight: number; dotRadius: number;
  gap: number; outlineWidth: number; zoom: number;
}) {
  return {
    fontSize: s.textSize,
    boxWidth: s.boxWidth,
    boxHeight: s.boxHeight,
    dotRadius: s.dotRadius,
    gap: s.gap,
    outlineWidth: s.outlineWidth,
    zoom: s.zoom,
  };
}

/** 清空动态绘制层（路线 / 标记这类随数据重画的 Graphics；静态样式仍在 prefab） */
export function clearGraphics(graphics: Graphics | null | undefined): void {
  if (graphics && isValid(graphics)) graphics.clear();
}

/** 给 prefab 卡片补按钮行为（点击过渡由引擎组件提供，调用方不写外观） */
export function bindButton(node: Node): Button {
  const button = node.getComponent(Button) ?? node.addComponent(Button);
  button.transition = Button.Transition.SCALE;
  return button;
}