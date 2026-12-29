import { _decorator, Button, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 邮件行（`ui/features/social/MailRow.prefab` 根的运行时契约）
 *
 * 行内四段文字（标题 / 摘要 / 类型 / 时间）与两枚按钮（领取 / 删除）全由编辑器拖入
 * `@property`；运行时只写 `Label.string` / `Button.interactable` 与接线，
 * **不按名字翻节点**、不建不销毁节点、不写几何与配色。
 *
 * 按钮可用性由 `Button.interactable` 置灰；领取后按钮文字切「已领取」（文案由
 * `MailDialog` 按数据写入），删除按钮在未领取前禁用。
 */
@ccclass("MailRow")
export default class MailRow extends Component {
  /** 标题文字节点（`mail_title_read` 实例的 TextLabel 节点） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  public get titleLabel(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }

  /** 摘要文字节点（`mail_desc`） */
  @property({ type: Node })
  public descNode: Node | null = null;
  public get descLabel(): Label | null {
    return this.descNode?.getComponent(Label) ?? null;
  }

  /** 分类文字节点（`mail_meta_kind`） */
  @property({ type: Node })
  public metaKindNode: Node | null = null;
  public get metaKindLabel(): Label | null {
    return this.metaKindNode?.getComponent(Label) ?? null;
  }

  /** 时间文字节点（`mail_meta_time`） */
  @property({ type: Node })
  public metaTimeNode: Node | null = null;
  public get metaTimeLabel(): Label | null {
    return this.metaTimeNode?.getComponent(Label) ?? null;
  }

  /** 领取键（`mail_action` 节点上的 cc.Button） */
  @property({ type: Button })
  public actionButton: Button | null = null;

  /** 领取键文字节点（`mail_action_label_claim`，领取后切「已领取」） */
  @property({ type: Node })
  public actionLabelNode: Node | null = null;
  public get actionLabel(): Label | null {
    return this.actionLabelNode?.getComponent(Label) ?? null;
  }

  /** 删除键（`mail_remove` 节点上的 cc.Button） */
  @property({ type: Button })
  public removeButton: Button | null = null;

  /** 契约字段名单（fail-fast 文案用，按 @property 声明顺序） */
  public static readonly contractFields = [
    "titleNode",
    "descNode",
    "metaKindNode",
    "metaTimeNode",
    "actionButton",
    "actionLabelNode",
    "removeButton",
  ] as const;

  /** 缺失的 @property 名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    return MailRow.contractFields.filter((key) => !this[key]);
  }

  /** 文字节点上确有 Label 组件、两枚按钮都在，才算行 prefab 齐全 */
  public isComplete(): boolean {
    return this.missingRefs().length === 0
      && !!this.titleLabel
      && !!this.descLabel
      && !!this.metaKindLabel
      && !!this.metaTimeLabel
      && !!this.actionLabel;
  }
}
