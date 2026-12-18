import { Color, instantiate, Label, Node, Prefab, Sprite, SpriteFrame, UITransform } from "cc";

/**
 * View 数据绑定边界（#2302）
 *
 * prefab 已经把所有静态几何 / 字号 / 配色烘死；本模块只承接**随数据变化**的四类写入：
 * 模板实例化、图片换帧、状态着色、摆位 / 尺寸。公共组件只把业务数据交给这里的语义接口，
 * 不再直接持有引擎样式字段；新增静态外观一律改 prefab，不在这里加样式常量。
 */

/** 从已注入的 prefab 模板取一份节点（只做模板实例化，不建 UI） */
export function spawnFromPrefab(prefab: Prefab): Node {
  return instantiate(prefab);
}

/** 给 prefab 上已有的图片槽换动态帧（图标 / 头像 / 两态勾选） */
export function setImage(sprite: Sprite, frame: SpriteFrame | null): void {
  sprite.spriteFrame = frame;
}

/** 给 prefab 上已有的图片 / 文字槽着数据色（状态色来自调用方，不在这里取色值） */
export function setTint(target: Sprite | Label, value: Color): void {
  target.color = value;
}

/** 按服务端快照摆位；数值来自数据，不是静态版式 */
export function placeAt(node: Node, x: number, y: number, z = 0): void {
  node.setPosition(x, y, z);
}

/** 按服务端快照缩放；数值来自数据，不是静态版式 */
export function scaleTo(node: Node, x: number, y: number, z = 1): void {
  node.setScale(x, y, z);
}

/** 按素材帧尺寸调整 prefab 槽的包围盒（尺寸来自加载到的素材） */
export function fitSlot(transform: UITransform, width: number, height: number): void {
  transform.setContentSize(width, height);
}

/** 跨场景挂载时继承宿主图层（纯层级接线，不改静态外观） */
export function inheritLayer(node: Node, host: Node): void {
  node.layer = host.layer;
}
