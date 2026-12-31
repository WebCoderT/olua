import { _decorator, Button, Component, Label, Node, Prefab } from "cc";

const { ccclass, property } = _decorator;

/**
 * 战力榜弹窗的静态整窗骨架（#1474 起骨架 prefab 化；精简后只留自己排名文字 + 前三名内观）
 *
 * 根即整窗：底板 / 标题 / 右上角 `DialogCloseButton` 实例与拖动手势全烘在 prefab 里，
 * 运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套 DialogFrame / DialogHost 壳。
 *
 * 收纳的静态件（摆位 / 字号 / 颜色全在 prefab，TS 只写 string 与切 active）：
 * - 右上角关闭键 `closeButtonNode`（`DialogCloseButton.prefab` 实例）；
 * - 自己排名文字 `selfLabelNode`（`TextLabel.prefab` 实例，样板「战力榜 · 你的排名 128」）；
 * - 前三名内观槽位 `top1~3InShowSlot`（`in_show_slot.prefab` 实例，按角色弹窗同口径显示裸模 / 衣服 / 武器）。
 *
 * 由 Game 场景的 `Game.leaderboardFramePrefab` 静态注入（DialogFrame 同款，不走 resources.load）。
 */
@ccclass("LeaderboardFrame")
export default class LeaderboardFrame extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    LeaderboardFrame.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return LeaderboardFrame.prefab;
  }

  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键 cc.Button（整窗关闭走统一 DIALOG_CLOSE_EVENT 广播） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 自己排名文字（`TextLabel.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public selfLabelNode: Node | null = null;
  /** 自己排名的 Label（样式与摆位全烘在 prefab，运行时只写 string） */
  public get selfLabel(): Label | null {
    return this.selfLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 前三名内观槽位（第 1 / 2 / 3 名，按角色弹窗同口径显示裸模 / 衣服 / 武器内观）
   *
   * 三个 `in_show_slot` 实例由编辑器逐项拖入；其内部 `no_cloth_in_show` / `cloth_in_show` /
   * `weapon_in_show` 是 `in_show_slot.prefab` 的固定静态子结构，运行时按名字取件复用，
   * 不新建节点、不改样式。
   */
  @property({ type: Node })
  public top1InShowSlot: Node | null = null;
  @property({ type: Node })
  public top2InShowSlot: Node | null = null;
  @property({ type: Node })
  public top3InShowSlot: Node | null = null;

  /** 前三名槽位按名次顺序（1 → 2 → 3） */
  public get topInShowSlots(): Node[] {
    return [this.top1InShowSlot, this.top2InShowSlot, this.top3InShowSlot].filter((n): n is Node => !!n);
  }

  /** 写自己排名文案（只写 string，不碰样式） */
  public setSelfText(text: string) {
    if (this.selfLabel) this.selfLabel.string = text;
  }

  /** @property 引用是否齐全（缺一件 LeaderboardDialog 就拒开并抛错暴露 prefab 配置错误） */
  public isComplete(): boolean {
    return !!(
      this.closeButtonNode &&
      this.closeButton &&
      this.selfLabelNode &&
      this.selfLabel &&
      this.top1InShowSlot &&
      this.top2InShowSlot &&
      this.top3InShowSlot
    );
  }
}
