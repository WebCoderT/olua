/**
 * 运行时节点视觉操作（#2295 从 helpers/parts/ui-parts.ts 迁出）
 *
 * 这些操作仍然是「TS 改 UI 样式」：本文件不属于 helpers 范围，留给 #2294 统一清零。
 * helpers 只做数据转发，不再直接持有 setPosition / setContentSize / spriteFrame 等样式 API。
 */
import { isValid, Node, Size, Sprite, SpriteFrame, UIOpacity, UITransform, Vec3 } from "cc";
import GameHelper from "../../core/GameHelper";
import UiHelper from "../../helpers/UiHelper";
import { EQUIP_BLANK_FRAME_MAX_AREA, isBlankFrame } from "../../../configs/animation";

/**
 * 读精灵当前帧的内容 bbox（节点本地坐标，y 向上；#2295 从 item-parts 迁出）
 *
 * 帧是裁剪过的，内容中心不等于节点中心，按裁剪偏移还原；空帧视为素材未就绪。
 */
export function readSpriteContentBox(node: Node | null): { cx: number; cy: number; w: number; h: number } | null {
  if (!node || !isValid(node)) return null;
  const frame = node.getComponent(Sprite)?.spriteFrame;
  if (!frame) return null;
  const rect = frame.getRect();
  const offset = frame.offset;
  if (isBlankFrame(rect.width, rect.height, EQUIP_BLANK_FRAME_MAX_AREA)) return null;
  return { cx: offset.x, cy: offset.y, w: rect.width, h: rect.height };
}

/** 按 contain 把节点内容尺寸缩进外框（保持素材宽高比） */
export function fitNodeToBox(node: Node, frame: SpriteFrame, box: Size) {
  const source = frame.originalSize;
  const transform = node.getComponent(UITransform);
  if (!source.width || !source.height || !transform) return;
  const scale = Math.min(box.width / source.width, box.height / source.height);
  transform.setContentSize(source.width * scale, source.height * scale);
}

/** 让节点跟随屏幕坐标（拖动幽灵图标用） */
export function followScreenPoint(node: Node, screenPoint: Vec3) {
  const parent = node.parent;
  if (!parent || !isValid(parent)) return;
  const transform = parent.getComponent(UITransform);
  if (!transform) return;
  const local = transform.convertToNodeSpaceAR(GameHelper.screenPositionToWorldPosition(screenPoint), new Vec3());
  node.setPosition(local.x, local.y);
}

/** 把节点摆到目标节点的位置（拖动落点高亮用） */
export function alignNodeToNode(node: Node, target: Node) {
  const parent = node.parent;
  if (!parent || !isValid(target)) return;
  const transform = parent.getComponent(UITransform);
  if (!transform) return;
  const local = transform.convertToNodeSpaceAR(target.getWorldPosition(), new Vec3());
  node.setPosition(local.x, local.y);
}

/** 设置节点不透明度（拖动压暗源格物品与恢复） */
export function setNodeOpacity(node: Node | null, opacity: number) {
  if (!node || !isValid(node)) return;
  const uiOpacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
  uiOpacity.opacity = opacity;
}

/** 更新节点图标（异步加载 SpriteFrame；src 为空则清帧） */
export function updateNodeIcon(node: Node, src?: string) {
  const sprite = node.getComponent(Sprite);
  if (!sprite) return;
  const seq = (iconLoadSeq.get(node) ?? 0) + 1;
  iconLoadSeq.set(node, seq);
  if (!src) {
    sprite.spriteFrame = null;
    return;
  }
  UiHelper.loadSprite(src, (frame) => {
    if (iconLoadSeq.get(node) === seq && node.isValid && sprite.isValid) sprite.spriteFrame = frame;
  });
}

const iconLoadSeq = new WeakMap<Node, number>();
