import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 勾选行（#1278 / #2213）：`CheckRow.prefab` 的静态骨架 + 运行时数据出口
 *
 * 底板、两态勾选图、行文字、整行点击区都在 prefab 里烘死（图片 spriteFrame 也直接烘在
 * `SpriteSlot` 实例上）；这里只做四件逻辑事：写动态文本、切两态 `active`、绑一次点击、
 * 把回调交给调用方。行几何 / 配色 / 字号一律不在这里写。
 *
 * 三个自动弹窗（自动回收 / 自动使用）共用同一行样式，勾选框复用登录页两态 PNG。
 * 点击整行切换（不是只点小框）：清单行 24~26px 高，逐像素瞄准 16px 的框太苛刻。
 */
@ccclass("CheckRow")
export default class CheckRow extends Component {
  /** 行文字（`TextLabel.prefab` 实例，Label 现取） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 未勾选态图标（`SpriteSlot` 实例，spriteFrame 烘在 prefab） */
  @property({ type: Node })
  public uncheckedNode: Node | null = null;
  /** 已勾选态图标（另一枚 `SpriteSlot` 实例，prefab 里默认 inactive） */
  @property({ type: Node })
  public checkedNode: Node | null = null;

  private checked = false;
  private tapHandler: ((checked: boolean) => void) | null = null;
  private bound = false;

  private get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    this.bindTap();
    this.paint();
  }

  protected onDestroy() {
    if (this.bound) this.node.off(Node.EventType.TOUCH_END, this.onTap, this);
    this.bound = false;
    this.tapHandler = null;
  }

  /** @property 引用是否齐全（缺件由调用方 fail-fast，不退化成运行时补画） */
  public isComplete(): boolean {
    return !!(this.label && this.uncheckedNode && this.checkedNode);
  }

  /**
   * 填一行数据：只写文本、切两态、登记回调（事件在首次使用时绑一次）
   *
   * 回调持当前行的数据键，由调用方转成 `onToggle(key, checked)`；反复 `apply`
   * 只覆盖回调，不重复注册 `TOUCH_END`。
   */
  public apply(text: string, checked: boolean, onToggle: (checked: boolean) => void): void {
    if (!this.isComplete()) throw new Error("[check-row] CheckRow.prefab 引用不全");
    this.label!.string = text;
    this.tapHandler = onToggle;
    this.checked = !!checked;
    this.bindTap();
    this.paint();
  }

  /** 当前勾选态 */
  public isChecked(): boolean {
    return this.checked;
  }

  /** 回填勾选态（只切两态 active，不触发回调） */
  public setChecked(checked: boolean): void {
    this.checked = !!checked;
    this.paint();
  }

  /**
   * 只登记勾选回调，不写文案 / 不改勾选态。
   *
   * 给把文案烘在 prefab 里的静态开关行用（自动回收弹窗底部两枚开关已从 CheckToggle
   * 换成 CheckRow 实例）：这类行只需要 setChecked + 回调，不该被 apply 覆盖文字。
   */
  public onToggleChange(handler: (checked: boolean) => void, _target?: unknown): void {
    this.tapHandler = handler;
  }

  /** 两态是 prefab 里的两枚实体节点，运行时只切 active */
  private paint(): void {
    if (!this.uncheckedNode || !this.checkedNode) return;
    this.uncheckedNode.active = !this.checked;
    this.checkedNode.active = this.checked;
  }

  /** 点击音 + 鼠标通道拦截 + 整行点击，一个实例只接一次 */
  private bindTap(): void {
    if (this.bound) return;
    this.bound = true;
    blockClickThrough(this.node);
    SoundManager.bindClick(this.node);
    this.node.on(Node.EventType.TOUCH_END, this.onTap, this);
  }

  private onTap(): void {
    this.setChecked(!this.checked);
    this.tapHandler?.(this.checked);
  }
}

/** 一次网格排布的参数（几何 / 配色已在 prefab 与各弹窗本体里烘死） */
export interface CheckGridOptions {
  /** 勾选行节点名前缀（前缀 + key 唯一；自动回收用它读当前勾选项） */
  namePrefix: string;
  /** 勾选行 prefab（由 Body 的 `checkRowPrefab` 注入） */
  prefab: Prefab;
  items: Array<{ key: string; text: string; checked: boolean }>;
  /** 勾选态变化回调（key = 数据键；服务端数据口径不变） */
  onToggle: (key: string, checked: boolean) => void;
}

/**
 * 把勾选项铺进滚动内容容器（#1304 一行三列）
 *
 * 内容容器在弹窗本体 prefab 里就是 GRID Layout（三列 + 固定格宽），这里只负责
 * `instantiate` + 填数据，不再建行容器 / `setPosition`（那会让 Layout 重新算一遍还盖掉）。
 *
 * @returns 建出来的行节点（测试与核对用；正常渲染不需要）
 */
export function appendCheckGrid(content: Node, options: CheckGridOptions): Node[] {
  const { namePrefix, prefab, items, onToggle } = options;
  if (!prefab) throw new Error("[check-row] CheckRow.prefab 未注入（Body.checkRowPrefab）");
  const rows: Node[] = [];
  items.forEach((item) => {
    const node = instantiate(prefab);
    node.name = `${namePrefix}${item.key}`;
    const row = node.getComponent(CheckRow);
    if (!row || !row.isComplete()) {
      node.destroy();
      throw new Error("[check-row] CheckRow.prefab 引用不全");
    }
    row.apply(item.text, item.checked, (checked) => onToggle(item.key, checked));
    content.addChild(node);
    rows.push(node);
  });
  return rows;
}
