import { Color, instantiate, isValid, Label, Node, Size, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import StorageManager from "../../core/StorageManager";
import BaseDialog, { createHDivider } from "./dialog-kit";
import AttrAllocateBody from "./AttrAllocateBody";
import { attrAllocateDialogLayout, T } from "../../../configs/hudLayout";
import { goodShowAttributesLabel } from "../../../configs/good";
import { getText } from "../../../configs/texts";
import { ATTR_POINT_KEYS, AttrPointKey } from "../../../types/role";

/** 总览行的键：BattleAttributes 八键 + 表外的魔法上限 / 战斗力（文案见 texts） */
type OverviewKey = typeof attrAllocateDialogLayout.overview.keys[number];

/**
 * 属性弹窗（#833 加点；#1108 按 22-attributes 稿扩为总览＋加点合一）
 *
 * 三段一屏：剩余属性点 → 战斗属性总览（两列 10 项，服务端 roleUpdate 汇总下发，
 * 客户端零计算）→ 四维加点，底部一条说明。洗点条已移除（#1113）：客户端不再提供
 * 洗点入口，服务端接口保留。
 *
 * 三条取舍（#833 原有两条沿用，一条被 #1108 推翻）：
 * - **一次加一点**：界面上就是四个「+」，点一下发一次（服务端接口本来支持多段增量，
 *   但「一次加几点」的输入框在手机上比四个按钮难用得多）；
 * - **加完就地重建**，不重开弹窗：重开会让玩家丢失「刚点了哪一项」的视觉连续性，
 *   而这个弹窗只有四行、重建成本可以忽略；
 * - **（#1108 推翻）点数为 0 时「＋」置灰不可点**：#833 原为「不禁用、点了收 20037 提示」；
 *   22 稿（06 稿精神行同款）用禁用画法表达「没点可加」，置灰是即时反馈，
 *   不用点一下才知道。服务端校验仍是权威，置灰只是省一次必拒的请求。
 *
 * #1607 批 3d 起内容层优先来自 `ui/prefabs/dialogs/AttrAllocateDialog.prefab`（`AttrAllocateBody`）：
 * 点数行 / 三条分隔线 / 两个段标题 / 底部说明是 prefab 里的实体节点，
 * 总览与四维两个空容器由 Body 承载引用；prefab 未注入或引用不全时退回「代码手拼」（`buildLegacy`）。
 */
export default class AttrAllocateDialog extends BaseDialog {
  /** 剩余点数数值标签（加完点改数字用） */
  private pointsLabel: Label | null = null;
  /** 总览两列行的容器（属性变化后重建用） */
  private overviewContent: Node | null = null;
  /** 四行的容器（加完点重建行用） */
  private listContent: Node | null = null;
  /** 正在等服务端回执：防止连点把同一笔请求发两次（第二个会被服务端按余额拒掉，但界面会闪） */
  private pending = false;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: AttrAllocateBody | null = null;

  /** 打开/关闭（开关：已开则关） */
  open() {
    const cfg = attrAllocateDialogLayout;
    // 该 layout 的 foot 是「底部说明条」不是 panel-foot 页脚，骨架只要 name/title/eyebrow/size
    this.openFrame({ name: cfg.name, title: cfg.title, eyebrow: cfg.eyebrow, size: cfg.size }, (dialog) => {
      if (!this.mountPrefab(dialog)) this.buildLegacy(dialog);
      this.rebuild();
    });
  }

  /**
   * prefab 路径：实例化本体并接管三个引用
   *
   * @returns 成功 true；prefab 未注入 / 引用不全时 false（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): boolean {
    const prefab = AttrAllocateBody.getPrefab();
    if (!prefab) {
      console.warn("AttrAllocateDialog: attrAllocateDialogPrefab 未注入（Game.attrAllocateDialogPrefab），退回代码手拼（#1607）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(AttrAllocateBody);
    if (!view || !view.isComplete()) {
      console.warn("AttrAllocateDialog: prefab @property 引用不全，退回代码手拼（#1607）");
      node.destroy();
      return false;
    }
    this.view = view;
    this.overviewContent = view.overview;
    this.listContent = view.rows;
    // 段标题与底部说明的文案唯一来源仍是 texts（prefab 里烘的是同一份，运行时再写一次防漂移）
    view.setSectionTitles(getText("label_attributes_combat"), getText("label_attributes_alloc"));
    view.setFootTexts(getText("label_attr_foot_left"), getText("label_attr_foot_right"));
    dialog.addChild(node);
    return true;
  }

  /** 代码手拼路径（prefab 未注入时的兜底）：与改造前逐节点一致 */
  private buildLegacy(dialog: Node) {
    const cfg = attrAllocateDialogLayout;
    const contentWidth = cfg.points.width;

    // 剩余点数行（左灰标签 + 右金色数值）+ 行下沿细分隔线
    const pointsRow = GameUiHelper.createAttrPointsRow();
    dialog.addChild(pointsRow);
    this.pointsLabel = pointsRow.getChildByName(cfg.points.value.name)?.getComponent(Label) ?? null;
    dialog.addChild(this.createDivider("attr_points_divider", cfg.points.dividerY, contentWidth));

    // 战斗属性总览（两列 10 项）
    dialog.addChild(this.createSectionTitle(cfg.overview.title.name, getText("label_attributes_combat"), cfg.overview.title.y, cfg.overview.title));
    dialog.addChild(this.createDivider("attr_overview_divider", cfg.overview.dividerY, contentWidth));
    const overview = UiHelper.createNode("attr_overview", new Vec2(), cfg.size);
    this.overviewContent = overview;
    dialog.addChild(overview);

    // 四维加点（四行）
    dialog.addChild(this.createSectionTitle(cfg.list.title.name, getText("label_attributes_alloc"), cfg.list.title.y, cfg.list.title));
    dialog.addChild(this.createDivider("attr_alloc_divider", cfg.list.dividerY, contentWidth));
    const list = GameUiHelper.createAttrListView();
    this.listContent = list;
    dialog.addChild(list);

    // 底部说明条（稿 .panel-foot 两行小字）
    dialog.addChild(this.createDivider("attr_foot_divider", cfg.foot.dividerY, contentWidth));
    dialog.addChild(
      this.createNoteLabel(cfg.foot.left.name, getText("label_attr_foot_left"), cfg.foot.left.x, cfg.foot.y, cfg.foot.left.width, cfg.foot.left.fontSize, cfg.foot.left.color),
    );
    dialog.addChild(
      this.createNoteLabel(cfg.foot.right.name, getText("label_attr_foot_right"), cfg.foot.right.x, cfg.foot.y, cfg.foot.right.width, cfg.foot.right.fontSize, cfg.foot.right.color),
    );
  }

  /**
   * 重建总览两列 + 四行 + 刷新剩余点数
   *
   * 角色数据每次都现读 `StorageManager`：加点回执已经把新值写进在线角色，
   * 所以重建出来就是最新状态（**不在本地加一** —— 那是第二个真相）。
   * 总览也要重建：四维直接乘进面板（物攻 / 生命 / 物防 / 法力），加一点总览就变。
   */
  private rebuild() {
    const role = StorageManager.findOnlineRole();
    const overview = this.overviewContent;
    const content = this.listContent;
    if (!role || !overview || !isValid(overview) || !content || !isValid(content)) return;
    const pointsText = getText("label_attr_points_value", { points: role.attrPoints });
    if (this.view) this.view.setPoints(pointsText);
    else if (this.pointsLabel && isValid(this.pointsLabel)) this.pointsLabel.string = pointsText;
    // 总览：行序与列位见 layout.overview（两列 × 5 行，行高固定不用滚动）
    overview.removeAllChildren();
    attrAllocateDialogLayout.overview.keys.forEach((key, index) => {
      const item = GameUiHelper.createAttrOverviewRow(
        `attr_overview_${key}`,
        this.overviewLabelText(key),
        this.overviewValueText(role, key),
        key === "combat",
      );
      const column = index % 2;
      const rowIndex = Math.floor(index / 2);
      item.setPosition(
        attrAllocateDialogLayout.overview.row.colX[column],
        attrAllocateDialogLayout.overview.row.firstY - rowIndex * attrAllocateDialogLayout.overview.row.pitch,
      );
      overview.addChild(item);
    });
    // 四行：行高固定，第一行中心在 list.firstY，往下按行高 + 间距排
    content.removeAllChildren();
    ATTR_POINT_KEYS.forEach((key, index) => {
      const row = GameUiHelper.createAttrPointRow(role, key, () => void this.addPoint(key));
      row.setPosition(0, attrAllocateDialogLayout.list.firstY - index * (attrAllocateDialogLayout.row.height + attrAllocateDialogLayout.list.gap));
      content.addChild(row);
    });
  }

  /** 总览行名称：BattleAttributes 八键走显示名表，maxMp / combat 走专属文案键 */
  private overviewLabelText(key: OverviewKey): string {
    if (key === "maxMp") return getText("label_attr_max_mp");
    if (key === "combat") return getText("label_attr_combat_power");
    return goodShowAttributesLabel.get(key) ?? "";
  }

  /** 总览行数值：区间走 `formatAttributeValue`（与角色信息主窗同一口径），单值直排 */
  private overviewValueText(role: { maxHp: number; hpRecover: number; maxMp: number; combat: number } & Record<OverviewKey, unknown>, key: OverviewKey): string {
    if (key === "maxMp") return GameUiHelper.formatAttributeValue(role.maxMp);
    if (key === "combat") return String(role.combat);
    return GameUiHelper.formatAttributeValue(role[key] as readonly number[] | number);
  }

  /** 段标题（「战斗属性 / 四维加点」）：金色小字贴内容左缘（稿 h4） */
  private createSectionTitle(name: string, text: string, y: number, style: { fontSize: number; color: Color }): Node {
    const { sectionTitle } = attrAllocateDialogLayout;
    return GameUiHelper.createText(name, text, style.fontSize, new Vec2(sectionTitle.x, y), sectionTitle.size, style.color, Label.HorizontalAlign.LEFT);
  }

  /** 小字说明行（底部说明条，左对齐） */
  private createNoteLabel(name: string, text: string, x: number, y: number, width: number, fontSize: number, color: Color): Node {
    return UiHelper.createLabel(name, text, color, fontSize, new Vec2(x, y), new Size(width, attrAllocateDialogLayout.foot.noteHeight), Label.HorizontalAlign.LEFT);
  }

  /** 细分隔线（1px Graphics，AnnouncementBoard 同款画法；颜色 T.line[1]） */
  private createDivider(name: string, y: number, width: number): Node {
    const node = createHDivider(name, width, T.line[1]);
    node.setPosition(0, y, 0);
    return node;
  }

  /** 加一点（扣点、属性重算、落库都在服务端；成功后就地重建） */
  private async addPoint(key: AttrPointKey): Promise<void> {
    if (this.pending) return;
    this.pending = true;
    try {
      const ok = await StorageManager.allocateAttrsOnServer(key);
      if (ok) this.rebuild();
    } finally {
      this.pending = false;
    }
  }

  /** 关闭弹窗（销毁与清弹窗引用在 BaseDialog.close） */
  protected onClose() {
    this.pointsLabel = null;
    this.overviewContent = null;
    this.listContent = null;
    this.view = null;
  }
}
