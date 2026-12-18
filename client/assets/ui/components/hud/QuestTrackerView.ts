import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 一行任务槽位（prefab 静态件，#2194 起复用不重建）
 *
 * 一行 = 行根（位置由 prefab 定）+ 常态底板 + 常态 / 可交付两套文字 + hover 高亮底板，
 * 全部烘在 prefab；组件只写文字并按状态切 active。
 */
export interface QuestRowSlot {
  root: Node;
  name: Label | null;
  progress: Label | null;
  readyName: Label | null;
  readyProgress: Label | null;
  hover: Node | null;
  /** 行首任务类型徽章（主 / 日 / 周，文案烘在 prefab） */
  kind: Label | null;
  /** 传送按钮（prefab 静态件；收集任务隐藏） */
  teleport: Node | null;
}

/**
 * 任务追踪栏的固定外观（#1632 批 4，#2194 按 prefab 收敛，#2301 静态态全烘）
 *
 * 结构只有一份在 `ui/prefabs/hud/QuestTracker.prefab`：
 * 根（本组件）+ 标题 `QuestHeadTitle` + 计数 `QuestHeadCount` + 渐隐细线 `QuestHeadRule` +
 * 「详」按钮 `QuestDetailButton` + 3 行任务槽位 `quest_tracker_static_row_1..3`。
 *
 * 样式全在 prefab：行的位置、底板配色、文字字号与两套字色、渐隐细线的分段都烘死。
 * 运行时只做差量：填文字、按状态切 active、空行隐藏；不创建也不销毁节点。
 */
@ccclass("QuestTrackerView")
export default class QuestTrackerView extends Component {
  /** 标题（「任务」） */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }
  /** 计数（`进行中 / 全部`，如 `3 / 8`） */
  @property({ type: Node })
  public countLabelNode: Node | null = null;
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }
  /** 渐隐细线槽位（静态分段已烘在 prefab） */
  @property(Node)
  public rule: Node | null = null;
  /** 「详」按钮（ToneButton 载体，点击回调由门面接一次） */
  @property(Node)
  public detail: Node | null = null;

  /**
   * 3 行任务槽位的行根节点（prefab 里的 `quest_tracker_static_row_1..3`）
   */
  @property({ type: [Node] })
  public rows: Node[] = [];

  /** 3 行里的传送按钮（prefab 静态件；点击回调由门面接一次） */
  @property({ type: [Node] })
  public teleports: Node[] = [];

  /** 缺件判据：任一零件没绑就整块不显示（样式全归 prefab，不再有代码兜底） */
  public isComplete(): boolean {
    return Boolean(
      this.titleLabel &&
        this.countLabel &&
        this.rule &&
        this.detail &&
        this.rows.length >= 3 &&
        this.teleports.length >= 3 &&
        this.rows.every((_, i) => this.rowSlot(i)?.kind && this.rowSlot(i)?.teleport),
    );
  }

  /** 计数文案（`可接/进行中 / 全部`） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }

  /** 取第 index 行的槽位（按 prefab 固定子节点名解析） */
  public rowSlot(index: number): QuestRowSlot | null {
    const root = this.rows[index];
    if (!root) return null;
    const suffix = index + 1;
    const nameNode = root.getChildByName(`quest_tracker_static_row_${suffix}_name`);
    const progressNode = root.getChildByName(`quest_tracker_static_row_${suffix}_progress`);
    const readyNameNode = root.getChildByName(`quest_tracker_static_row_${suffix}_name_ready`);
    const readyProgressNode = root.getChildByName(`quest_tracker_static_row_${suffix}_progress_ready`);
    const hoverNode = root.getChildByName(`quest_tracker_static_row_${suffix}_plate_hover`);
    const kindNode = root.getChildByName(`quest_tracker_static_row_${suffix}_kind`);
    const teleportNode = this.teleports[index] ?? root.getChildByName(`quest_tracker_static_row_${suffix}_teleport`);
    return {
      root,
      name: nameNode?.getComponent(Label) ?? null,
      progress: progressNode?.getComponent(Label) ?? null,
      readyName: readyNameNode?.getComponent(Label) ?? null,
      readyProgress: readyProgressNode?.getComponent(Label) ?? null,
      hover: hoverNode ?? null,
      kind: kindNode?.getComponent(Label) ?? null,
      teleport: teleportNode ?? null,
    };
  }

  /**
   * 差量填一行：只改文字 / 切 active，不创建也不销毁节点（#2194）。
   * 常态与可交付两套文字都写同一份数据，由 ready 决定哪套可见；hover 底板独立切换。
   */
  public setRow(
    index: number,
    name: string,
    progress: string,
    ready: boolean,
    kindChar: string,
    teleportVisible: boolean,
  ): void {
    const slot = this.rowSlot(index);
    if (!slot) return;
    slot.root.active = true;
    if (slot.name) {
      slot.name.string = name;
      slot.name.node.active = !ready;
    }
    if (slot.progress) {
      slot.progress.string = progress;
      slot.progress.node.active = !ready;
    }
    if (slot.readyName) {
      slot.readyName.string = name;
      slot.readyName.node.active = ready;
    }
    if (slot.readyProgress) {
      slot.readyProgress.string = progress;
      slot.readyProgress.node.active = ready;
    }
    // 徽章是 prefab 静态件，这里只写类型首字这一个动态值
    if (slot.kind) slot.kind.string = kindChar;
    if (slot.teleport) slot.teleport.active = teleportVisible;
  }

  /** 空行：隐藏（不销毁，下一次有任务时再显示） */
  public hideRow(index: number): void {
    const root = this.rows[index];
    if (root) root.active = false;
  }

  /** hover 高亮：prefab 里的静态高亮底板，运行时只切 active */
  public setRowHover(index: number, on: boolean): void {
    const slot = this.rowSlot(index);
    if (slot?.hover) slot.hover.active = on;
  }
}
