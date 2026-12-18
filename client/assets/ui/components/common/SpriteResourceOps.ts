/**
 * 图片帧资源加载（#2295 从 helpers/UiHelper.ts 迁出）
 *
 * 换图是数据：静态槽位由 prefab 持有，这里只负责把 resources 下的图片子资源加载成帧。
 * 本文件不属于 helpers 范围，留给 #2294 统一收敛到 prefab 烘死静态帧 / 数据接口。
 */
import { SpriteFrame, resources } from "cc";

/** Cocos 导入器对图片资源生成的子资源名 */
const FRAME_SUBRESOURCE = "spriteFrame";

/** 加载一张图片帧并回调（错误只打一次日志，不创建节点、不写静态样式） */
export function loadSpriteFrame(src: string, onLoad: (frame: SpriteFrame) => void): void {
  resources.load(`${src}/${FRAME_SUBRESOURCE}`, SpriteFrame, (err, loaded) => {
    if (err) {
      console.error(err.message);
      return;
    }
    if (!loaded) return;
    onLoad(loaded);
  });
}
