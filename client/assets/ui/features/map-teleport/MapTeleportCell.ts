import { _decorator, Component, Label, Node } from "cc";
import ToneButton from "../base/ToneButton";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 地图格的数据（`MapTeleportBody` 交给它的那几项）
 *
 * 只有「这一格显示什么」，不含是否可点 / 点了做什么 —— 那些归弹窗。
 */
export interface MapCellView {
  /** 地图名（按钮文案） */
  mapName: string;
  /** 等级行文案（「Lv.N」或「不限」） */
  levelText: string;
  /** 没达到等级：切到锁定态（暗底按钮 + 警告色等级行） */
  locked: boolean;
  /** 当前所在地图（稿 35：金键 + 键内「当前」角标，点了只提示不传送） */
  current: boolean;
}

/**
 * 一个地图格（`ui/features/map-teleport/MapTeleportCell.prefab` 的根组件；#1791）
 *
 * ## 为什么需要这个组件
 *
 * 格子变成**嵌套实例**后，「宿主 → 格子实例 → `TextLabel` 实例」是两层 override ——
 * `cc.TargetInfo.localID` 能否穿透第二层在 3.8.7 里没验证过（`tools/audit-text-label.cjs`
 * 的 ALLOW 注释记着）。所以文案不能在弹窗里逐格写进去，改成**实例根上的 props**：
 * 弹窗只 override 本组件的 `mapName` / `levelText`，落笔在这里 —— 与 `ToneButton.text`、
 * `ListRow.nameText` 完全同一套做法（#1655 / #1689）。
 *
 * `executeInEditMode` 让编辑器里也按 props 显示：打开 `MapTeleportDialog.prefab` 看到的就是
 * 每张图的名字与等级（改 props 立刻重排），不是一堆同样的占位字。
 *
 * ## 两态
 *
 * 常态（`map_button` + `map_level`）与锁定态（`map_button_locked` + `map_level_locked`）
 * 各一套件，这里只切 `active` —— 锁定态的外观（disabled 档按钮 / 警告色等级行）是 prefab 里
 * 烘好的，代码不压暗、不改色（#1788 的口径）。
 *
 * 子件按**节点**引用（`ToneButton` / `TextLabel` 是再下一层嵌套，宿主的 `@property` 只能指节点）。
 */
@ccclass("MapTeleportCell")
@executeInEditMode
export default class MapTeleportCell extends Component {
  @property({ type: Node })
  public button: Node | null = null;
  @property({ type: Node })
  public buttonLocked: Node | null = null;
  @property({ type: Node })
  public level: Node | null = null;
  @property({ type: Node })
  public levelLocked: Node | null = null;
  /** 当前所在地图的按钮（金档 + 内嵌「当前」角标） */
  @property({ type: Node })
  public buttonCurrent: Node | null = null;
  /** 「当前」角标（按钮内右侧小字） */
  @property({ type: Node })
  public badgeCurrent: Node | null = null;

  /** 地图名（弹窗按快照 override 这个字段） */
  @property
  public mapName = "";
  /** 等级行文案（弹窗按快照 override 这个字段） */
  @property
  public levelText = "";
  /** 是否锁定（运行时按角色等级设；prefab 里默认不锁） */
  @property
  public locked = false;
  /** 是否当前所在地图（运行时按 `role.onMap` 设；prefab 里默认不是） */
  @property
  public current = false;

  /** 上次落笔的取值（编辑器里 `update` 每帧跑，值没变就不重写） */
  private applied = "";

  protected onLoad() {
    this.apply();
  }

  protected update() {
    this.apply();
  }

  /** 写一格的数据（`MapTeleportBody` 每帧刷内容时调它） */
  public setData(data: MapCellView): void {
    this.mapName = data.mapName;
    this.levelText = data.levelText;
    this.locked = data.locked;
    this.current = data.current;
    this.apply();
  }

  /** 三态按钮（点下去由弹窗绑；锁定与当前图都要能点 —— 要解释为什么不动） */
  public get buttons(): Node[] {
    return [this.button, this.buttonLocked, this.buttonCurrent].filter((node): node is Node => !!node);
  }

  /**
   * 把 props 落到子件上（文案 + 三态显隐）
   *
   * 三态互斥：当前图（金键 + 角标）> 锁定（暗键 + 警告色等级行）> 常态。
   * 优先当前图：自己的位置永远看得见，哪怕等级判定把它算成锁定。
   */
  private apply(): void {
    const key = `${this.mapName}|${this.levelText}|${this.locked}|${this.current}`;
    if (key === this.applied) return;
    this.applied = key;
    for (const node of this.buttons) {
      const button = node.getComponent(ToneButton);
      button?.setText(this.mapName);
      node.active =
        node === this.buttonCurrent ? this.current : node === this.button ? !this.locked && !this.current : this.locked && !this.current;
    }
    if (this.badgeCurrent) this.badgeCurrent.active = this.current;
    for (const node of [this.level, this.levelLocked]) {
      const label = node?.getComponent(Label);
      if (label) label.string = this.levelText;
      if (node) node.active = node === this.level ? !this.locked || this.current : this.locked && !this.current;
    }
  }
}
