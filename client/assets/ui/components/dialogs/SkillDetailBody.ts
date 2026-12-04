import { _decorator, Component, Label, Node, Prefab, Sprite } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 技能详情弹窗**本体**组件（#1711）
 *
 * 本体是 `ui/prefabs/dialogs/SkillDetailDialog.prefab`，由 `Game.scene` 的
 * `Game.skillDetailDialogPrefab` 静态注入（`SkillListBody` / `DialogFrame` 同款，不走 resources.load）。
 * 外壳仍由 `BaseDialog.openFrame` → `DialogFrame.prefab` 提供 —— 这里只承载外壳里面的静态件：
 * - 头部：图标槽 + 技能名 + 熟练等级；
 * - 详情滚动视口 + 内容容器（四段行在运行时按快照铺，不烘进 prefab）；
 * - 底部：剩余技能点 + 升级按钮。
 *
 * 详情行是数据驱动的，数量取决于后台配了几档冷却 / 几段系数 / 几个特效槽位 ——
 * 因此 prefab 里只留容器，`SkillDetailDialog.render()` 往 content 里填。
 */
/** 技能详情弹窗**本体** prefab 的运行时契约（#1711） */
export const skillDetailDialogPrefab = {
  name: "SkillDetailDialog",
  nodes: {
    icon: "skill_detail_icon",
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

  /** 技能图标空槽（prefab 里 _spriteFrame: null，运行时 UiHelper.loadSprite 填帧） */
  @property({ type: Node })
  public iconNode: Node | null = null;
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
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** 图标槽里取 Sprite（异步加载失败时留空，不写第二份图标路径） */
  public get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }

  /** @property 引用是否齐全（缺一个就退回代码手拼，不打开半残弹窗） */
  public isComplete(): boolean {
    return !!(
      this.icon &&
      this.title &&
      this.level &&
      this.scroll &&
      this.content &&
      this.points &&
      this.upgradeButton
    );
  }
}
