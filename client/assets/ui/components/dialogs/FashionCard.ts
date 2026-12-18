import { _decorator, Component, isValid, Label, Node, Sprite } from "cc";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 状态字档位：颜色差异烘在 prefab 的三份 TextLabel 上，运行时只切 active */
export type FashionCardState = "normal" | "equipped" | "buyable";

/** 一张时装卡的动态数据（静态外观 / 几何 / 字号 / 配色全烘在 FashionCard.prefab） */
export interface FashionCardData {
  /** 时装 id（事件回调按槽位现取，不闭包捕获旧数据） */
  id: string;
  /** 图标资源路径（随快照下发，空串表示不显示） */
  icon: string;
  /** 名称（调用方按快照拼好） */
  name: string;
  /** 状态字（已穿戴 / 穿戴 / 价格 / 未开放 / 无外观，调用方按渠道分流拼好） */
  state: string;
  /** 状态字档位（决定 prefab 里哪一份字色显形） */
  stateKind: FashionCardState;
  /** 已穿戴（金色描边底板显形） */
  equipped: boolean;
  /** 未拥有（置灰底板 + 置灰图标 / 名称显形） */
  locked: boolean;
}

/** 卡片回调（业务在 FashionDialog，卡片不认识衣柜 / 服务端） */
export interface FashionCardHandlers {
  onTap: () => void;
}

/**
 * 时装卡（`ui/prefabs/dialogs/FashionCard.prefab` 的组件）
 *
 * 改前 `FashionDialog.createCard` 运行时建卡片：Graphics 画底、`UiHelper.createLabel` 排名称与状态、
 * `GameUiHelper.createImage` 建图标，还按行列现算坐标 —— prefab 里只有空容器，编辑器看到的和
 * 运行时是两套外观（#2222）。
 *
 * 现在三态底板 / 图标槽 / 名称 / 状态字全烘进 prefab：
 * `apply()` 只写动态文本、切 `active`、绑一次点击，不碰几何 / 字号 / 静态配色。
 */
@ccclass("FashionCard")
export default class FashionCard extends Component {
  @property({ type: Node })
  public bgNode: Node | null = null;
  @property({ type: Node })
  public bgEquippedNode: Node | null = null;
  @property({ type: Node })
  public bgLockedNode: Node | null = null;
  @property({ type: Node })
  public iconNode: Node | null = null;
  @property({ type: Node })
  public iconLockedNode: Node | null = null;
  @property({ type: Node })
  public nameNode: Node | null = null;
  @property({ type: Node })
  public nameLockedNode: Node | null = null;
  @property({ type: Node })
  public stateNode: Node | null = null;
  @property({ type: Node })
  public stateEquippedNode: Node | null = null;
  @property({ type: Node })
  public stateBuyableNode: Node | null = null;

  public get iconSprite(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }
  public get iconLockedSprite(): Sprite | null {
    return this.iconLockedNode?.getComponent(Sprite) ?? null;
  }
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  public get nameLockedLabel(): Label | null {
    return this.nameLockedNode?.getComponent(Label) ?? null;
  }
  public get stateLabel(): Label | null {
    return this.stateNode?.getComponent(Label) ?? null;
  }
  public get stateEquippedLabel(): Label | null {
    return this.stateEquippedNode?.getComponent(Label) ?? null;
  }
  public get stateBuyableLabel(): Label | null {
    return this.stateBuyableNode?.getComponent(Label) ?? null;
  }

  private iconPath = "";
  private tapHandler: (() => void) | null = null;
  private bound = false;

  /** `@property` 是否齐全（缺一件就由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgNode &&
      this.bgEquippedNode &&
      this.bgLockedNode &&
      this.iconSprite &&
      this.iconLockedSprite &&
      this.nameLabel &&
      this.nameLockedLabel &&
      this.stateLabel &&
      this.stateEquippedLabel &&
      this.stateBuyableLabel
    );
  }

  /** 只写动态数据 / 切 active / 绑一次事件 */
  public apply(data: FashionCardData, handlers: FashionCardHandlers): void {
    this.ensureBound();
    this.tapHandler = handlers.onTap;

    // 三态底板：prefab 各烘一份，运行时只切 active
    this.bgNode.active = !data.equipped && !data.locked;
    this.bgEquippedNode.active = data.equipped;
    this.bgLockedNode.active = data.locked;

    // 图标：路径只在真的变了时才重新加载（同一次刷新切状态不再走资源加载）
    const sprite = this.iconSprite;
    if (sprite && this.iconPath !== data.icon) {
      this.iconPath = data.icon;
      if (!data.icon) {
        sprite.spriteFrame = null;
        const lockedSprite = this.iconLockedSprite;
        if (lockedSprite) lockedSprite.spriteFrame = null;
      } else {
        const path = data.icon;
        UiHelper.loadSprite(path, (frame) => {
          if (!isValid(this.node) || !isValid(sprite)) return;
          if (this.iconPath !== path) return;
          sprite.spriteFrame = frame;
          const lockedSprite = this.iconLockedSprite;
          if (lockedSprite && isValid(lockedSprite)) lockedSprite.spriteFrame = frame;
        });
      }
    }
    this.iconNode.active = !data.locked;
    this.iconLockedNode.active = data.locked;

    // 名称：常态 / 锁定态各烘一份 TextLabel，字色不运行时写
    if (this.nameLabel) this.nameLabel.string = data.name;
    if (this.nameLockedLabel) this.nameLockedLabel.string = data.name;
    this.nameNode.active = !data.locked;
    this.nameLockedNode.active = data.locked;

    // 状态字：三档字色都是 prefab 烘好的，三份都写同一句，只让当前档显形
    if (this.stateLabel) this.stateLabel.string = data.state;
    if (this.stateEquippedLabel) this.stateEquippedLabel.string = data.state;
    if (this.stateBuyableLabel) this.stateBuyableLabel.string = data.state;
    this.stateNode.active = data.stateKind === "normal";
    this.stateEquippedNode.active = data.stateKind === "equipped";
    this.stateBuyableNode.active = data.stateKind === "buyable";
  }

  /** 点击只绑一次：回调存字段，整批刷新换数据时只换字段不重绑 */
  private ensureBound(): void {
    if (this.bound) return;
    this.bound = true;
    blockClickThrough(this.node);
    // 点击音（#685）：时装卡是手写按钮（穿 / 脱 / 买都走这一张卡）
    SoundManager.bindClick(this.node);
    this.node.on(Node.EventType.TOUCH_END, () => this.tapHandler?.());
  }
}
