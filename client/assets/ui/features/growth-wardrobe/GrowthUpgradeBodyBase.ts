import { _decorator, Button, Label, Node } from "cc";
import ToneButton from "../base/ToneButton";
import { GrowthBodyBase } from "./GrowthBodyBase";

const { ccclass, property } = _decorator;

/**
 * 四个「升级类」成长窗（战魂 / 称号 / 军衔 / 转生）共有的消耗 / 余额 / 升级按钮段（#1857 批 1）。
 *
 * 总览窗（`GrowthWardrobeBody`）没有这三行，直接继承 `GrowthBodyBase`。
 * 转生窗的两行 kv 语义不同（消耗等级 / 当前等级），但字段名沿用同一套 @property。
 *
 * 单独成文件是 Cocos 3.8.7 的硬约束：**一份脚本只能注册一个 Component**。
 * 与 `GrowthBodyBase` 放在同一文件时，编辑器启动报
 * `Each script can have at most one Component` / `Cannot set properties of null (setting '_sealed')`，
 * 连锁让四个升级 Body 与 Game 脚本全部变成 Missing class。
 */
@ccclass("GrowthUpgradeBodyBase")
export class GrowthUpgradeBodyBase extends GrowthBodyBase {
  /** 消耗行的数值（下一阶价格 / 转生门槛等级） */
  @property({ type: Node })
  public costValueNode: Node | null = null;
  /** `costValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get costValue(): Label | null {
    return this.costValueNode?.getComponent(Label) ?? null;
  }
  /** 余额行的数值（绑定元宝 / 转生窗为当前等级） */
  @property({ type: Node })
  public balanceValueNode: Node | null = null;
  /** `balanceValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get balanceValue(): Label | null {
    return this.balanceValueNode?.getComponent(Label) ?? null;
  }
  /**
   * 属性八行（每行 name/value/diff 三个 TextLabel 实例；行序与 configs 的 *AttributeLabels 一致）。
   * 总览窗改用 `attributeValueNodes` 只写 value，已不需要整行；四升级窗仍按这里逐行填值。
   */
  @property({ type: [Node] })
  public attributeRows: Node[] = [];
  /** 升级 / 转生按钮 */
  @property({ type: Node })
  public upgradeButtonNode: Node | null = null;
  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，整窗形态由编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键的 cc.Button（DialogCloseButton 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
  /** `upgradeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get upgradeButton(): ToneButton | null {
    return this.upgradeButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** @property 引用是否齐全（静态件缺一块不至于崩，但会少画一块） */
  public isComplete(): boolean {
    return this.baseComplete() && !!(this.costValue && this.balanceValue && this.upgradeButton);
  }
}
