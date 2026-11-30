import { instantiate, Label, isValid, Node, ScrollView, Sprite, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import UiHelper from "../../helpers/UiHelper";
import { getTitleLevel, nextTitleUpgrade, titleUpgradeChain } from "../../../configs/game-config";
import type { TitleLevelConfig } from "../../../types/title";
import { titleUpgradeDialogLayout } from "../../../configs/hudLayout";
import { buttonTone } from "../../../configs/layout/sizes";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import TitleUpgradeBody from "./TitleUpgradeBody";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/hudLayout.titleUpgradeDialogLayout） */
const layout = titleUpgradeDialogLayout;

/**
 * 打开时默认选中的档：当前已获得且在链上 → 它自己；否则链首（链为空时回落到当前档，列表会是空的）
 */
function defaultSelectedLevel(current: number): number {
  if (titleUpgradeChain.some((config) => config.level === current)) return current;
  return titleUpgradeChain[0]?.level ?? Math.max(1, current);
}

/**
 * 称号升级弹窗（左中右三栏，结构与战魂弹窗一致）
 * 左：**升级链上的**称号卡片竖向滚动列表（34 个称号，顺序由管理端拖动决定）
 * 中：所选等级的称号名牌动画 + 名称/描述/当前称号信息
 * 右：所选等级的称号属性（带链上下一阶的增量）+ 绑定元宝余额 + 升级按钮
 * 升级消耗绑定元宝与「下一档是哪一档」都来自服务端配置（`upgradeOrder` 链，见 configs/game-config），
 * 成功后整体刷新弹窗并刷新头顶名牌；入口在角色信息弹窗的「称号」按钮（不走 NPC，见 RoleInfoDialog）
 *
 * 静态件（中栏容器 / 左列表滚动区 / 三个槽位 / 消耗与余额 / 提示行 / 升级按钮 / 页脚）在
 * `ui/prefabs/dialogs/TitleUpgradeDialog.prefab`（#1603 批 3c）；降级路径见 `mountPrefab`。
 * 卡片、动画、信息行、属性行仍是数据驱动的，运行时重建。
 */
export default class TitleUpgradeDialog {
  /** 当前预览的称号等级（点击左侧卡片切换） */
  private selectedLevel = 1;
  /** 弹窗内的可刷新部件 */
  private listContent: Node | null = null;
  private animationSlot: Node | null = null;
  private animationNode: Node | null = null;
  private infoSlot: Node | null = null;
  private attributeSlot: Node | null = null;
  private upgradeButton: Node | null = null;
  private costValue: Label | null = null;
  private bindGoldLabel: Label | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: TitleUpgradeBody | null = null;

  /** 打开弹窗 */
  open() {
    const role = StorageManager.findOnlineRole();
    // 默认预览当前称号（不在链上时停在链首 —— 列表里本来就没有它）
    this.selectedLevel = defaultSelectedLevel(role?.title ?? 0);
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
    this.view = this.mountPrefab(dialog);
    if (this.view) {
      // prefab 路径：静态件全部由 Body 引用承载（别再用 getChildByName —— prefab 根是弹窗的子节点，
      // 按名字取只在手拼路径有效，#1599）
      this.listContent = this.view.content;
      this.animationSlot = this.view.stageSlot;
      this.infoSlot = this.view.infoSlot;
      this.attributeSlot = this.view.attributeSlot;
      this.upgradeButton = this.view.upgradeButton?.node ?? null;
      this.costValue = this.view.costValue;
      this.bindGoldLabel = this.view.balanceValue;
      // 提示行与页脚文案在 layout 里（prefab 里烘的是同一份，运行时再写一次，防配置改动后漂移）
      this.view.setShowline(layout.showline.text);
      this.view.setFootTexts(layout.footTexts.left, layout.footTexts.right);
      // 按钮自带鼠标通道拦穿透（ToneButton.onTap）
      this.view.upgradeButton?.onTap(() => this.upgrade(), this);
    } else {
      this.buildLegacy(dialog);
    }
    LayerManager.addDialogToUILayer(dialog);
    this.refresh();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): TitleUpgradeBody | null {
    const prefab = TitleUpgradeBody.getPrefab();
    if (!prefab) {
      console.warn("TitleUpgradeDialog: titleUpgradeDialogPrefab 未注入（Game.titleUpgradeDialogPrefab），退回代码手拼（#1603）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(TitleUpgradeBody);
    if (!view || !view.isComplete()) {
      console.warn("TitleUpgradeDialog: prefab @property 引用不全，退回代码手拼（#1603）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：页脚 / 中栏容器 / 左列表 / 三个槽位 / 右栏消耗区 / 提示行 / 按钮
   *
   * 建完把各部件记进字段（refresh 两条路径共用同一批字段）。
   */
  private buildLegacy(dialog: Node) {
    // 页脚（稿 17-growth 的 .panel-foot）
    dialog.addChild(
      GameUiHelper.createDialogFoot("title_upgrade_foot", layout.size.width, layout.foot, layout.footTexts.left, layout.footTexts.right),
    );
    // 中栏容器（稿 .gcenter：边框 + 深底，垫在名牌动画与文字之下）
    dialog.addChild(GameUiHelper.createGrowthCenter("title_center", layout.center));
    // 左：称号等级列表（可上下滑动）
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size, layout.list.gap, 3);
    this.listContent = list.getComponent(ScrollView).content;
    dialog.addChild(list);
    // 中：称号动画与信息（槽位节点内容随选中等级重建）
    this.animationSlot = UiHelper.createGroupNode("title_animation_slot", layout.animation.position);
    dialog.addChild(this.animationSlot);
    this.infoSlot = UiHelper.createGroupNode("title_info_slot", new Vec2());
    dialog.addChild(this.infoSlot);
    // 右：属性面板 / 消耗与余额 / 提示行 / 升级按钮（稿 .gside 与 .gcost）
    this.attributeSlot = UiHelper.createGroupNode("title_attribute_slot", layout.attribute.position);
    dialog.addChild(this.attributeSlot);
    dialog.addChild(GameUiHelper.createGrowthCostDivider("title_cost_divider", layout.cost));
    dialog.addChild(GameUiHelper.createGrowthCostRow("title_cost", getText("label_growth_cost"), getText("label_growth_cost_none"), layout.cost.costY, layout.cost));
    dialog.addChild(GameUiHelper.createGrowthCostRow("title_balance", getText("label_growth_balance"), "", layout.cost.balanceY, layout.cost));
    this.costValue = dialog.getChildByName("title_cost")?.getChildByName("title_cost_value")?.getComponent(Label) ?? null;
    this.bindGoldLabel = dialog.getChildByName("title_balance")?.getChildByName("title_balance_value")?.getComponent(Label) ?? null;
    dialog.addChild(GameUiHelper.createGrowthShowline("title_showline", layout.showline.text, layout.showline));
    this.upgradeButton = GameUiHelper.createToneButton(
      "title_upgrade_button",
      layout.upgradeButton.text,
      layout.upgradeButton.position,
      layout.upgradeButton.size,
      layout.upgradeButton.fontSize,
      buttonTone.primary,
    );
    this.upgradeButton.on(Node.EventType.TOUCH_END, () => this.upgrade(), this);
    dialog.addChild(this.upgradeButton);
  }

  /**
   * 点升级：成功后整体刷新
   *
   * 失败时 StorageManager 已弹出原因提示；称号常显头顶，成功后同步换掉主角头顶的名牌动画。
   */
  private async upgrade() {
    if (await StorageManager.upgradeTitle()) {
      RoleUIManager.updateTitleShow();
      this.refresh();
    }
  }

  /** 改升级按钮文案（prefab 路径走 ToneButton.setText；手拼路径改 `<按钮名>_label` 子节点） */
  private setUpgradeText(text: string) {
    if (this.view) {
      this.view.upgradeButton?.setText(text);
      return;
    }
    const label = this.upgradeButton?.getChildByName("title_upgrade_button_label")?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 整体刷新（选中等级切换、升级成功后调用）：列表状态 / 动画 / 信息 / 属性 / 按钮全部重建 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    if (!role || !this.listContent || !this.animationSlot || !this.infoSlot || !this.attributeSlot) return;
    // 选中档被运营从链上摘掉时回落到链首（同一份快照不会中途变，但刷新路径不止一条）
    if (!titleUpgradeChain.some((item) => item.level === this.selectedLevel)) {
      this.selectedLevel = defaultSelectedLevel(role.title);
    }
    const config = getTitleLevel(this.selectedLevel);
    if (!config) return;
    // 左列表：只列升级链上的档（运营没放出的等级不出现），点击切换预览
    clearChildren(this.listContent);
    if (titleUpgradeChain.length === 0) {
      this.listContent.addChild(
        GameUiHelper.createChainEmptyLabel("title_chain_empty", layout.list.cardSize.width, layout.list.lockedColor, layout.list.cardFontSize),
      );
    }
    /** 当前称号在链上的位置（-1 = 不在链上，例如运营把已获得的称号切去了「系统赠送」渠道） */
    const currentIndex = titleUpgradeChain.findIndex((item) => item.level === role.title);
    /**
     * 是否已到达：当前档在链上时按**链序**比（运营拖过顺序也准），
     * 不在链上时按等级号兜底 —— 玩家手上确实有这个称号，列表里比它低的不该显示成未解锁
     */
    const reached = (item: TitleLevelConfig) =>
      currentIndex >= 0 ? titleUpgradeChain.indexOf(item) <= currentIndex : item.level <= role.title;
    titleUpgradeChain.forEach((item) =>
      this.listContent!.addChild(
        GameUiHelper.createTitleCard(item, reached(item), item.level === this.selectedLevel, () => {
          if (this.selectedLevel === item.level) return;
          this.selectedLevel = item.level;
          this.refresh();
        }),
      ),
    );
    // 中间动画：先销毁旧的再重建（不同等级帧目录不同）
    if (this.animationNode && isValid(this.animationNode)) this.animationNode.destroy();
    this.animationNode = GameUiHelper.createTitleAnimation(config);
    this.animationSlot.addChild(this.animationNode);
    // 中间信息：名称 / 描述 / 当前称号（位置、尺寸、字号与配色见 layout.info；坐标是大盘绝对坐标）
    clearChildren(this.infoSlot);
    const info = layout.info;
    this.infoSlot.addChild(UiHelper.createLabel("title_name", config.label, info.name.color, info.name.fontSize, info.name.position, info.name.size));
    // 描述是长文本：换行 + 高度自适应（position.y 是文字块上边缘）
    this.infoSlot.addChild(
      UiHelper.createWrappedLabel("title_desc", config.description, info.description.color, info.description.fontSize, info.description.lineHeight, info.description.position, info.description.width, undefined, info.description.height),
    );
    const current = getTitleLevel(role.title);
    this.infoSlot.addChild(
      UiHelper.createLabel("title_current", current ? getText("label_title_current", { level: role.title, label: current.label }) : getText("label_title_none"), info.current.color, info.current.fontSize, info.current.position, info.current.size),
    );
    // 右侧属性：所选等级属性 + 链上下一个的增量（不是「等级 + 1」—— 链上可能跳号）
    clearChildren(this.attributeSlot);
    const nextStep = nextTitleUpgrade(this.selectedLevel);
    this.attributeSlot.addChild(GameUiHelper.createTitleAttributeList(config, nextStep.kind === "next" ? nextStep.config : null));
    // 升级按钮与消耗/余额（按钮始终针对当前称号在链上的下一档；到链尾 / 断链都置灰，文案分开）
    const step = nextTitleUpgrade(role.title);
    this.setUpgradeText(
      step.kind === "next"
        ? layout.upgradeButton.text
        : step.kind === "maxed"
          ? layout.upgradeButton.maxedText
          : layout.upgradeButton.lockedText,
    );
    if (this.upgradeButton) {
      const sprite = this.upgradeButton.getComponent(Sprite);
      if (sprite) sprite.grayscale = step.kind !== "next";
    }
    // 消耗行：下一档的价格（满级 / 断链时没有下一档，显示占位符）
    if (this.costValue) {
      this.costValue.string = step.kind === "next" ? getText("label_growth_cost_value", { value: step.config.bindGold }) : getText("label_growth_cost_none");
    }
    if (this.bindGoldLabel) this.bindGoldLabel.string = `${role.bindGold}`;
  }
}
