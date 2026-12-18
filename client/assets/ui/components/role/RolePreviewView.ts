import { _decorator, Component, isValid, Node, Sprite } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import { isRolePreviewValid, replayRoleLoop } from "../../helpers/parts/role-parts";
import { createRolePreviewImage, createRoleShowImage, roleSelectEffectImage } from "../../../configs/images";
import { roleSelectorLayout } from "../../../configs/scenes";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

const STAND_SUFFIX = "_stand_animation";
const SHOW_SUFFIX = "_show_animation";
const EFFECT_SUFFIX = "_select_effect";

/**
 * 选角立绘 prefab 的数据接口（#2276）
 *
 * 站立 / 展示 / 脚下特效三态的 Sprite、尺寸、层级、位置全烘在 `RolePreview.prefab`：
 * 本组件只负责把职业性别映射成图集路径、循环播动画、切 active 与绑点击音。
 * 三个子件缺一即 fail-fast（调用方 RoleSelector 在 instantiate 后立刻检查）。
 */
@ccclass("RolePreviewView")
export default class RolePreviewView extends Component {
  @property({ type: Node })
  public standNode: Node | null = null;
  @property({ type: Node })
  public showNode: Node | null = null;
  @property({ type: Node })
  public effectNode: Node | null = null;

  private occupation = "1";
  private sex = "1";
  private interactive = false;

  public isComplete(): boolean {
    return Boolean(this.standNode && this.showNode && this.effectNode);
  }

  /** 实例化后首装：按选中前状态播站立帧；卡片缩略才绑点击音与鼠标通道拦截 */
  public apply(occupation: string, sex: string, interactive: boolean): void {
    if (!this.isComplete()) throw new Error("[role-preview] RolePreviewView @property 引用不全（站立 / 展示 / 特效）");
    this.occupation = occupation || "1";
    this.sex = sex || "1";
    this.interactive = interactive;
    this.standNode!.active = true;
    this.showNode!.active = false;
    this.effectNode!.active = false;
    replayRoleLoop(this.standNode!, this.standAlias(), createRolePreviewImage(this.occupation, this.sex), roleSelectorLayout.previewFrameRate);
    if (this.interactive) {
      SoundManager.bindClick(this.node);
      blockClickThrough(this.node);
    }
  }

  /**
   * 切换选中态：展示帧先亮着，帧装载完成后再收掉站立帧，避免首次选中出现空白；
   * 装载期间换了选中角色 / 节点被销毁则由 `isRolePreviewValid` 作废这次回调。
   */
  public setSelected(selected: boolean, occupation: string = "1", sex: string = "1"): void {
    if (!this.isComplete()) throw new Error("[role-preview] RolePreviewView @property 引用不全（站立 / 展示 / 特效）");
    this.occupation = occupation || "1";
    this.sex = sex || "1";
    const stand = this.standNode!;
    const show = this.showNode!;
    const effect = this.effectNode!;
    if (!selected) {
      show.active = false;
      effect.active = false;
      if (!stand.active) {
        stand.active = true;
        replayRoleLoop(stand, this.standAlias(), createRolePreviewImage(this.occupation, this.sex), roleSelectorLayout.previewFrameRate);
      }
      return;
    }
    const alias = this.showAlias();
    const atlas = createRoleShowImage(this.occupation, this.sex);
    show.active = true;
    effect.active = true;
    const showNode = show;
    AnimationHelper.loadFramesFromAtlas(atlas).then((frames) => {
      if (!frames.length || !isRolePreviewValid(this.node) || !isValid(showNode, true) || !showNode.active) return;
      stand.active = false;
      replayRoleLoop(showNode, alias, atlas, roleSelectorLayout.selection.showFrameRate);
    });
    replayRoleLoop(effect, this.effectAlias(), roleSelectEffectImage, roleSelectorLayout.selection.effect.frameRate);
  }

  /** 编辑器里预置的 Sprite 节点也必须真的带 Sprite（RAW / CUSTOM 由 prefab 烘死） */
  public hasSprites(): boolean {
    return Boolean(this.standNode?.getComponent(Sprite) && this.showNode?.getComponent(Sprite) && this.effectNode?.getComponent(Sprite));
  }

  private standAlias(): string {
    return `${this.node.name}${STAND_SUFFIX}`;
  }

  private showAlias(): string {
    return `${this.node.name}${SHOW_SUFFIX}`;
  }

  private effectAlias(): string {
    return `${this.node.name}${EFFECT_SUFFIX}`;
  }
}
