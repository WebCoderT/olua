import { _decorator, Button, Component, Label, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 技能详情弹窗**本体**组件（#1711）
 *
 * 本体是 `ui/features/skill/SkillDetailDialog.prefab`，由 `Game.scene` 的
 * `Game.skillDetailDialogPrefab` 静态注入（`SkillListBody` / `DialogFrame` 同款，不走 resources.load）。
 * 本体 prefab 根即整窗：底板 / 右上角 `DialogCloseButton` / 根上 `Draggable` 全烘死，
 * 不再套 DialogFrame 外壳；这里只承载静态件：
 * - 头部：技能名 + 熟练等级；
 * - 详情滚动视口 + 内容容器（字段行烘在 prefab，运行时只填值）；
 * - 底部：剩余技能点 + 升级按钮；
 * - 关闭按钮（`DialogCloseButton` 实例，由编辑器拖进 `closeButtonNode`）。
 *
 * 字段行的数量与样式由 prefab 决定，`SkillDetailDialog.render()` 只按当前快照填值。
 */
/** 技能详情弹窗**本体** prefab 的运行时契约（#1711） */
export const skillDetailDialogPrefab = {
  name: "SkillDetailDialog",
  nodes: {
    title: "skill_detail_title",
    level: "skill_detail_level",
    scroll: "skill_detail_scroll",
    content: "skill_detail_content",
    points: "skill_detail_points",
    upgradeButton: "skill_detail_upgrade_button",
  },
};

@ccclass("SkillDetailBody")
export default class SkillDetailBody extends Component {
  /** Game.start 注入（与 SkillListBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SkillDetailBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SkillDetailBody.prefab;
  }

  /** 技能名（TextLabel.prefab 实例，Label 现取） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 熟练等级（当前等级 / 未学习） */
  @property({ type: Node })
  public levelNode: Node | null = null;
  public get level(): Label | null {
    return this.levelNode?.getComponent(Label) ?? null;
  }
  /** 详情滚动视口（Mask + ScrollView；运行时拦点击穿透） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 详情内容容器（顶对齐 + 纵向 Layout，运行时往里铺分段与字段行） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 剩余技能点（升级成功后就地改数字） */
  @property({ type: Node })
  public pointsNode: Node | null = null;
  public get points(): Label | null {
    return this.pointsNode?.getComponent(Label) ?? null;
  }
  /** 升级按钮（`ToneButton.prefab` 实例，组件只能现取） */
  @property({ type: Node })
  public upgradeButtonNode: Node | null = null;
  public get upgradeButton(): ToneButton | null {
    return this.upgradeButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    if (this.scroll) blockClickThrough(this.scroll);
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（与 SkillListBody 同口径）
  }

  /** 右上角关闭按钮（`DialogCloseButton.prefab` 实例，带 cc.Button） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** @property 引用是否齐全（缺一个就 fail-fast，不打开半残弹窗） */
  public isComplete(): boolean {
    return !!(
      this.title &&
      this.level &&
      this.scroll &&
      this.content &&
      this.points &&
      this.upgradeButton &&
      this.closeButton
    );
  }
}
