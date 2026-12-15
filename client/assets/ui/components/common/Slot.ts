import { _decorator, Component, Graphics, Sprite, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 通用物品格（#1436 组件库批次二，设计稿 `.slot` 的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/Slot.prefab`：root（本组件 + UITransform + 图片底 Sprite）。
 * 图片底是正式外观（编辑器里换图即可），本组件**不改图片底**；只有没有 Sprite 的
 * 纯代码兜底节点才用 Graphics 画矢量底（设计稿 `.slot` 的 line-2 实线 / `.slot--empty` 虚线）。
 * **不含图标、品质动画边框、数量角标**——那三样仍由 createGood / applyEquipmentBorder /
 * createGoodStackBadge 运行时挂在格子里（品质边框是帧动画精灵，不是静态描边，见 item-parts）。
 *
 * 两种底板态由 `empty` 切：
 * - false（缺省）：1px 古铜金实线框（无 Sprite 的兜底节点才画，UiHelper.paintRectBorder 同款四条填充）；
 * - true：空态虚线框 + 深底（设计稿 `.slot--empty`），用 1px 短线段拼（引擎 1px stroke 实机不渲染的坑）。
 *
 * 颜色 / 线宽 / 尺寸全是 @property 缺省 + `executeInEditMode`，编辑器里改 prefab 所见即所得。
 * 背包格子已全量烘进 `BagDialog.prefab`，运行时按固定名字复用，不再由本组件实例化 prefab。
 */
@ccclass("Slot")
@executeInEditMode
export default class Slot extends Component {
  /** 空态虚线框（设计稿 `.slot--empty`）；false = 普通实线框 */
  @property
  public empty: boolean = false;
  /** 边框线宽（1px，四条填充画） */
  @property
  public borderWidth: number = 1;
  /** 空态虚线的单段长度 */
  @property
  public dashLength: number = 6;

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

  protected onLoad() {
    // 图片底是正式外观：有 Sprite 时绝不补 Graphics，否则 Cocos 报
    // “Can't add component 'cc.Graphics' ... conflicts with the existing 'cc.Sprite' derived component”。
    if (!this.node.getComponent(Sprite) && !this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.repaint();
  }

  /** 切空态（重画） */
  public setEmpty(empty: boolean) {
    this.empty = empty;
    this.repaint();
  }

  /** 重画格子底板；图片底节点直接跳过，保留编辑器里替换的 Sprite 样式 */
  public repaint() {
    if (this.node.getComponent(Sprite)) return;
    const graphics = this.node.getComponent(Graphics);
    const transform = this.getComponent(UITransform);
    if (!graphics || !transform) return;
    graphics.clear();
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    const halfW = width / 2;
    const halfH = height / 2;
    const w = this.borderWidth;
    graphics.fillColor = this.empty ? T.line[1] : T.line[2];
    if (this.empty) {
      // 空态：深底（设计稿 rgba(0,0,0,.28)）+ 四边短线段拼虚线（1px stroke 不渲染）
      graphics.fillColor = T.surface.input;
      graphics.rect(-halfW, -halfH, width, height);
      graphics.fill();
      graphics.fillColor = T.line[1];
      const seg = this.dashLength;
      for (let x = -halfW; x < halfW; x += seg * 2) {
        graphics.rect(x, halfH - w, Math.min(seg, halfW - x), w);
        graphics.rect(x, -halfH, Math.min(seg, halfW - x), w);
      }
      for (let y = -halfH + seg; y < halfH; y += seg * 2) {
        graphics.rect(-halfW, y, w, Math.min(seg, halfH - y));
        graphics.rect(halfW - w, y, w, Math.min(seg, halfH - y));
      }
      graphics.fill();
      return;
    }
    // 普通态：底色渐变（稿 `.slot` 的 `linear-gradient(160deg,rgba(44,33,22,.9),rgba(18,12,7,.9))`）
    // + 圆角 r1 + 四条 1px 填充框。Graphics 没有渐变，用 paintTonePlate 同款
    // 「主色整块 + 上半亮带」叠出上亮下暗；底色的 .9 透明度 = 229
    const base = T.surface[1].clone();
    base.a = 229;
    const top = T.surface[4].clone();
    top.a = 229;
    graphics.fillColor = base;
    graphics.roundRect(-halfW, -halfH, width, height, T.radius.r1);
    graphics.fill();
    graphics.fillColor = top;
    graphics.roundRect(-halfW, 0, width, halfH, T.radius.r1);
    graphics.fill();
    // 与 UiHelper.paintRectBorder 完全一致的四条填充
    graphics.fillColor = T.line[2];
    graphics.rect(-halfW, halfH - w, width, w);
    graphics.rect(-halfW, -halfH, width, w);
    graphics.rect(-halfW, -halfH + w, w, height - w * 2);
    graphics.rect(halfW - w, -halfH + w, w, height - w * 2);
    graphics.fill();
  }
}
