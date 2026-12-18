/**
 * 无样式节点工具：尺寸适配 / 贴点 / 对齐 / 透明度 / 换图标
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 *
 * #2277：静态 UI 工厂（createImage / createText / createRow / createColumn /
 * createGrid / createScrollView / applyRowStyle / applyColumnStyle /
 * createTexturedButton / createToggleGroup 等）已全部清理；静态几何/字号/颜色
 * 一律烘在 prefab 里，这里只留依赖运行时数据的节点工具。
 */

import { isValid, Label, Node, Size, Sprite, SpriteFrame, UIOpacity, UITransform, Vec3 } from "cc";
import UiHelper from ".././UiHelper";
import GameHelper from "../../core/GameHelper";

  /**
   * 把节点的内容尺寸按 contain 缩进外框（保持素材宽高比，最长的边贴到外框）
   * 用于原始尺寸各异的图集动画（边框 6 个尺寸家族共用一个显示口径，内联在 item-parts.ts，#1899）
   */
export function fitNodeToBox(node: Node, frame: SpriteFrame, box: Size) {
    const source = frame.originalSize;
    const transform = node.getComponent(UITransform);
    if (!source.width || !source.height || !transform) return;
    const scale = Math.min(box.width / source.width, box.height / source.height);
    transform.setContentSize(source.width * scale, source.height * scale);
  }

  /**
   * 让节点跟随屏幕坐标（把屏幕点换算成 node 父节点坐标系下的位置再赋给 node）
   * 用于拖动中的幽灵图标：它挂在弹窗（或其子容器）下，而弹窗自己也可能被拖过，所以一律走世界坐标换算
   * @param node 要跟随的节点（必须已在场景里，即已有父节点）
   * @param screenPoint 屏幕坐标（与 UITransform.hitTest 同一口径，见 utils/input/Pointer）
   */
export function followScreenPoint(node: Node, screenPoint: Vec3) {
    const parent = node.parent;
    if (!parent || !isValid(parent)) return;
    const transform = parent.getComponent(UITransform);
    if (!transform) return;
    const local = transform.convertToNodeSpaceAR(GameHelper.screenPositionToWorldPosition(screenPoint), new Vec3());
    node.setPosition(local.x, local.y);
  }

  /** 把节点摆到目标节点的位置上（同一父节点坐标系；拖动落点高亮用） */
export function alignNodeToNode(node: Node, target: Node) {
    const parent = node.parent;
    if (!parent || !isValid(target)) return;
    const transform = parent.getComponent(UITransform);
    if (!transform) return;
    const local = transform.convertToNodeSpaceAR(target.getWorldPosition(), new Vec3());
    node.setPosition(local.x, local.y);
  }

  /** 设置节点不透明度（没有 UIOpacity 就补一个；拖动压暗源格物品与恢复都用它） */
export function setNodeOpacity(node: Node | null, opacity: number) {
    if (!node || !isValid(node)) return;
    const uiOpacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    uiOpacity.opacity = opacity;
  }

  /** 换图序号：异步回调只认最后一次，防止旧帧盖回已清空的槽（换位 / 移除后的源槽） */
const iconLoadSeq = new WeakMap<Node, number>();

/** 读 prefab 烘好的 Label 字号给纯计算用（调用方不写样式，只读数据） */
export function labelFontSize(label: Label | null): number {
    return label?.fontSize ?? 0;
}

  /** 更新节点图标（异步加载 SpriteFrame；src 为空则清帧） */
export function updateNodeIcon(node: Node, src?: string) {
    const sprite = node.getComponent(Sprite);
    if (!sprite) return;
    const seq = (iconLoadSeq.get(node) ?? 0) + 1;
    iconLoadSeq.set(node, seq);
    if (!src) {
      // 空槽 / 技能没配图标：清掉旧帧，别让遗留图标盖住占位字（切图重建为空帧才会好，根因就在这）
      sprite.spriteFrame = null;
      return;
    }
    UiHelper.loadSprite(src, (spriteFrame) => {
      if (iconLoadSeq.get(node) === seq && node.isValid && sprite.isValid) sprite.spriteFrame = spriteFrame;
    });
  }
