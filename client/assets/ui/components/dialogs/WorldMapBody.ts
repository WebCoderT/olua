import { _decorator, Color, Component, Label, Node, Prefab } from "cc";

const { ccclass, property } = _decorator;

/**
 * 世界地图弹窗**本体**组件（#1572：与 RoleInfoBody / MapPreviewBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/WorldMapDialog.prefab`，由 Game 场景的
 * `Game.worldMapDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 外壳由 `GameUiHelper.createDialog` 实例化 `DialogFrame.prefab` —— 这里只承载
 * 「世界地图弹窗独有」的内容层，不复制第二份壳。
 *
 * 稿 27 新版（删右侧列表）：prefab 里只有三块静态内容 —— 铺满的地图区容器、
 * 左上标题 + 右下角图例（纯展示）、底部贯穿的详情横条（两段文案由本组件换字）。
 * 卡片模板 / 右栏容器已整体退役；连线 / 图节点 / 选中圈仍按快照运行时绘制
 * （数量与坐标都是数据，见 WorldMapDialog.paintRoute / paintNodes）。
 */
@ccclass("WorldMapBody")
export default class WorldMapBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WorldMapBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WorldMapBody.prefab;
  }

  /** 地图区容器（铺满；连线 / 图节点 / 选中圈都画在它下面） */
  @property({ type: Node })
  public mapArea: Node | null = null;
  /** 底部详情横条（贯穿地图宽度） */
  @property({ type: Node })
  public hereBar: Node | null = null;
  /** 详情正文 */
  @property({ type: Node })
  public hereLabelNode: Node | null = null;
  /** `hereLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hereLabel(): Label | null {
    return this.hereLabelNode?.getComponent(Label) ?? null;
  }
  /** 详情右侧动作文字（步行前往 / 本图预览） */
  @property({ type: Node })
  public hereGoNode: Node | null = null;
  /** `hereGo` 的 Label */
  public get hereGo(): Label | null {
    return this.hereGoNode?.getComponent(Label) ?? null;
  }

  /** @property 引用是否齐全（缺一件就抛错暴露，不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.mapArea && this.hereBar && this.hereLabel && this.hereGo);
  }

  /** 详情条的两种状态：当前位置 / 点节点后的详情（文案与配色由弹窗决定） */
  public setHere(text: string, color: Color, goText: string): void {
    if (this.hereLabel) {
      this.hereLabel.string = text;
      this.hereLabel.color = color;
    }
    if (this.hereGo) this.hereGo.string = goText;
  }
}
