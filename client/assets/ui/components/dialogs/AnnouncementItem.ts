import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 一条公告卡片的动态数据（底板 / 字色 / 字号 / 几何全烘在 AnnouncementItem.prefab） */
export interface AnnouncementItemData {
  /** 标题（动态文本，两档字色各烘一份） */
  title: string;
  /** 级别 · 时间窗（调用方按数据拼好） */
  meta: string;
  /** 未读态：切 prefab 里的未读标题 + 圆点，不运行时改颜色 */
  unread: boolean;
  /** 选中态：切 prefab 里的两档底板，不运行时改颜色 */
  selected: boolean;
}

/**
 * 公告板左栏的一行（`ui/prefabs/dialogs/AnnouncementItem.prefab` 的组件）
 *
 * 改前 `AnnouncementBoardDialog.createItem()` 运行时 `UiHelper.createNode/createLabel` +
 * `Graphics` 现画底板 / 选中高亮 / 未读圆点，还写 `fontSize` / `lineHeight` / 静态颜色；
 * 编辑器打开本体 prefab 只看到空列表。现在两态底板、已读 / 未读两档标题、未读圆点、
 * 级别 · 时间窗全部烘进 prefab；`apply()` 只写动态文本、切 `active`、绑一次点击
 * （#1810 用户硬规则），没有一处几何 / 字号 / 静态配色写入。
 *
 * 条目按数量池化：换公告时只调 `apply()` 换数据与回调，不销毁重建；点击回调存字段，
 * TOUCH_END 只绑一次，避免复用后闭包还指向旧公告。
 */
@ccclass("AnnouncementItem")
export default class AnnouncementItem extends Component {
  @property({ type: Node })
  public bgNode: Node | null = null;
  /** 选中高亮（prefab 里烘好的另一套底板；与 bgNode 互斥 active） */
  @property({ type: Node })
  public bgSelectedNode: Node | null = null;
  @property({ type: Node })
  public titleReadNode: Node | null = null;
  @property({ type: Node })
  public titleUnreadNode: Node | null = null;
  @property({ type: Node })
  public metaNode: Node | null = null;
  @property({ type: Node })
  public dotNode: Node | null = null;

  public get titleRead(): Label | null {
    return this.titleReadNode?.getComponent(Label) ?? null;
  }
  public get titleUnread(): Label | null {
    return this.titleUnreadNode?.getComponent(Label) ?? null;
  }
  public get meta(): Label | null {
    return this.metaNode?.getComponent(Label) ?? null;
  }

  private tapHandler: (() => void) | null = null;
  private bound = false;

  /** `@property` 引用是否齐全（缺一件由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgNode &&
      this.bgSelectedNode &&
      this.titleRead &&
      this.titleUnread &&
      this.meta &&
      this.dotNode
    );
  }

  /** 只写动态文本 / 切 prefab 两态 active / 绑一次点击 */
  public apply(data: AnnouncementItemData, onSelect: () => void): void {
    this.tapHandler = onSelect;
    this.ensureBound();

    // 两档标题的文字都写上：切未读态时只换 active，文字本身仍是最新数据
    if (this.titleRead) this.titleRead.string = data.title;
    if (this.titleUnread) this.titleUnread.string = data.title;
    if (this.meta) this.meta.string = data.meta;
    if (this.titleReadNode) this.titleReadNode.active = !data.unread;
    if (this.titleUnreadNode) this.titleUnreadNode.active = data.unread;
    if (this.dotNode) this.dotNode.active = data.unread;
    this.setSelected(data.selected);
  }

  /** 选中切换只切 prefab 两态底板，不写颜色 / 几何 */
  public setSelected(selected: boolean): void {
    if (this.bgNode) this.bgNode.active = !selected;
    if (this.bgSelectedNode) this.bgSelectedNode.active = selected;
  }

  /** 点击只绑一次；回调按当前槽位取，复用后不会指向旧公告 */
  private ensureBound(): void {
    if (this.bound) return;
    this.bound = true;
    this.node.on(Node.EventType.TOUCH_END, () => this.tapHandler?.(), this);
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
  }
}
