import { _decorator, Color, Component, Graphics, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/hudLayout";

/** 渐隐细线基色（#1861 内联，原 questTrackerLayout.head.rule.color） */
const RULE_COLOR = T.line[2];

const { ccclass, property, executeInEditMode } = _decorator;

/** 渐隐细线的切条数（右半段按列递减 alpha，稿是 `linear-gradient(90deg,line-2,transparent)`） */
const RULE_STEPS = 12;

/**
 * 一行任务槽位（prefab 静态件，#2194 起复用不重建）
 *
 * 一行 = 行根（位置由 prefab 定）+ 底板 plate（Graphics，常驻深色底 / hover 改色）+
 * name / progress 两个 TextLabel 嵌套实例（取根节点的 Label 改 string + color）。
 */
export interface QuestRowSlot {
  root: Node;
  plate: Graphics | null;
  name: Label | null;
  progress: Label | null;
  /** 行首任务类型徽章（主 / 日 / 周，文案烘在 prefab，运行时按链类型只写动态字） */
  kind: Label | null;
  /** 传送按钮（prefab 静态件；收集任务隐藏） */
  teleport: Node | null;
}

/**
 * 任务追踪栏的固定外观（#1632 批 4，#2194 按 prefab 收敛）
 *
 * 结构只有一份在 `ui/prefabs/hud/QuestTracker.prefab`：
 * 根（本组件）+ 标题 `QuestHeadTitle` + 计数 `QuestHeadCount` + 渐隐细线 `QuestHeadRule` +
 * 「详」按钮 `QuestDetailButton`（#2190：点击改向任务面板，节点名沿用）
 * + 3 行任务槽位 `quest_tracker_static_row_1..3`（#2194：原是静态预览样例，现作为真实行复用）。
 *
 * **样式全在 prefab**：行的位置、底板配色、文字字号/颜色都由 prefab 定，本组件与宿主都
 * 不写坐标/尺寸/色值。运行时只做差量：填文字、按状态切颜色/底板、空行隐藏（#2194）。
 * 细线是矢量几何（没有组件载体）→ prefab 给同尺寸槽位，`onLoad` 补画（executeInEditMode）。
 */
@ccclass("QuestTrackerView")
@executeInEditMode
export default class QuestTrackerView extends Component {
  /** 标题（「任务」，金-4、字距拉开） */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }
  /** 计数（`进行中 / 全部`，如 `3 / 8`） */
  @property({ type: Node })
  public countLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }
  /** 渐隐细线槽位（矢量现画） */
  @property(Node)
  public rule: Node | null = null;
  /** 「详」按钮（ToneButton 载体，点击回调由门面接一次） */
  @property(Node)
  public detail: Node | null = null;

  /**
   * 3 行任务槽位的行根节点（prefab 里的 `quest_tracker_static_row_1..3`）
   * 每行内 plate / name / progress 由 `rowSlot` 按固定子节点名解析（避免给每行开 4 个 @property）。
   */
  @property({ type: [Node] })
  public rows: Node[] = [];

  /** 3 行里的传送按钮（prefab 静态件；点击回调由门面接一次） */
  @property({ type: [Node] })
  public teleports: Node[] = [];

  /** 每行底板的常态色（onLoad 从 prefab 缓存；hover 结束复位用，不在代码里写死色值） */
  private rowPlateBase: Color[] = [];

  protected onLoad() {
    this.paintRule();
    // 缓存 prefab 里每行的底板常态色作为 hover 复位基准
    this.rowPlateBase = this.rows.map((_, i) => {
      const plate = this.rowSlot(i)?.plate;
      return plate ? plate.fillColor.clone() : Color.WHITE.clone();
    });
  }

  /** 缺件判据：任一零件没绑就整块不显示（样式全归 prefab，不再有代码绘制兜底） */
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
    const plateNode = root.getChildByName(`quest_tracker_static_row_${suffix}_plate`);
    const kindNode = root.getChildByName(`quest_tracker_static_row_${suffix}_kind`);
    const teleportNode = this.teleports[index] ?? root.getChildByName(`quest_tracker_static_row_${suffix}_teleport`);
    return {
      root,
      plate: plateNode?.getComponent(Graphics) ?? null,
      name: nameNode?.getComponent(Label) ?? null,
      progress: progressNode?.getComponent(Label) ?? null,
      kind: kindNode?.getComponent(Label) ?? null,
      teleport: teleportNode ?? null,
    };
  }

  /**
   * 差量填一行：只改文字 / 颜色 / 显隐，不创建也不销毁节点（#2194）。
   * 底板保留 prefab 的常驻深色底，hover 由宿主调 `setRowHover` 改 plate 颜色。
   * @param nameColor 任务名颜色（可交付整行转绿由宿主决定传值，色值走 token）
   * @param progressColor 进度文字颜色
   */
  public setRow(
    index: number,
    name: string,
    progress: string,
    nameColor: Color,
    progressColor: Color,
    kindChar: string,
    teleportVisible: boolean,
  ): void {
    const slot = this.rowSlot(index);
    if (!slot) return;
    slot.root.active = true;
    if (slot.name) {
      slot.name.string = name;
      slot.name.color = nameColor;
    }
    if (slot.progress) {
      slot.progress.string = progress;
      slot.progress.color = progressColor;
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

  /**
   * hover 高亮：只改底板 fillColor（on/off 各一次填色，不重建 Graphics）。
   * 常态色取 onLoad 缓存的 prefab 原值；高亮在常态深底上按 T.amber token 提亮
   * （不透明叠加，避免把 prefab 深底换成半透明导致行「消失」）。
   */
  public setRowHover(index: number, on: boolean): void {
    const slot = this.rowSlot(index);
    if (!slot?.plate) return;
    const base = this.rowPlateBase[index];
    if (!on || !base) {
      if (base) slot.plate.fillColor = base;
      return;
    }
    const blend = base.clone();
    blend.r = Math.min(255, Math.round((base.r + T.amber.r) / 2));
    blend.g = Math.min(255, Math.round((base.g + T.amber.g) / 2));
    blend.b = Math.min(255, Math.round((base.b + T.amber.b) / 2));
    slot.plate.fillColor = blend;
  }

  /** 按槽位宽度画渐隐细线（右缘 alpha 递减到 0） */
  private paintRule(): void {
    if (!this.rule) return;
    const width = this.rule.getComponent(UITransform)?.contentSize.width ?? 0;
    if (width <= 0) return;
    const graphics = this.rule.getComponent(Graphics) ?? this.rule.addComponent(Graphics);
    graphics.clear();
    const stepWidth = width / RULE_STEPS;
    const base: Color = RULE_COLOR;
    for (let i = 0; i < RULE_STEPS; i++) {
      const tint = base.clone();
      tint.a = Math.round(base.a * (1 - (i + 0.5) / RULE_STEPS));
      if (tint.a <= 0) continue;
      graphics.fillColor = tint;
      graphics.rect(-width / 2 + i * stepWidth, -0.5, stepWidth + 0.5, 1);
      graphics.fill();
    }
  }
}
