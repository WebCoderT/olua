import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Label, Node, isValid } from "cc";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import SoundManager from "../../core/SoundManager";
import { getRebirthStage, nextRebirthStage, rebirthStages, titleAttributeLabels } from "../../../configs/game-config";
import type { RebirthStageConfig } from "../../../types/rebirth";
import type { RebirthCost } from "../../utils/net/ApiModels";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import { fillCostSlots, missingCostLines } from "../../helpers/parts/cost-parts";
import Card from "../card/Card";
import RebirthBody from "./RebirthBody";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import openRebirthConfirm from "./rebirth-confirm";

/** 右栏三行顺序与 prefab 烘的 attr_row_0..2 一致（文案键归一到 texts） */
const ATTR_LABEL_KEYS = ["label_rebirth_attr_need", "label_rebirth_attr_total", "label_rebirth_attr_after"];

interface RebirthCardRef {
  node: Node;
  stage: RebirthStageConfig;
  card: Card;
}

/**
 * 打开时默认选中的转：**玩家的下一转**（还没转 / 还没配时回落到最后一转，再没有就 1）
 *
 * 玩家点开这个窗十有八九是来转生的，选中态要落在他真正能操作的那一档上；
 * 列表本身仍从第 1 转排起（要看历史往上翻）。
 */
function defaultSelectedTimes(reborn: number): number {
  const next = nextRebirthStage(reborn);
  if (next) return next.times;
  const last = rebirthStages[rebirthStages.length - 1];
  if (last) return last.times;
  return Math.max(1, reborn + 1);
}

/**
 * 转生弹窗（#1787；#2178 按称号升级弹窗口径静态化）
 *
 * 整窗复用（`BaseDialog + retainDialogOnClose`）：外壳 + prefab 本体首次 open 建一次，
 * 关闭隐藏、重开只填数据。左侧转数卡用 Card.prefab 实例化一次，切选中只改卡片数据态；
 * 中栏徽记 / 信息三行 / 右栏三行属性 / 消耗两行 / 转生按钮全部烘在 prefab 里，运行时只写文本。
 * 转生材料区只按管理端 `costs` 逐项实例化 `Slot.prefab`，再往每个槽里挂一枚 `GoodSlot.prefab`；
 * 绑定元宝费用不进材料槽，只体现在右栏消耗行与材料不足提示里。
 *
 * 数据来源分两层，**别混**：
 * - 列表与「这一转要几级 / 乘多少 / 要哪些材料」读**配置快照**（`rebirthStages`，运营在管理端改完下次进游戏生效）；
 * - 「能不能转」与按钮亮灰读**角色快照**（`role.nextRebirth` 服务端算好的下一转 + 角色账本 / 背包里的材料），
 *   点下去还要再弹确认框，最终由服务端判（乐观锁 + 等级 + 道具原子扣减）。
 *
 * 入口：管理端把 NPC 的点击功能配成 `rebirth`（`configs/npcClicks` 路由到本窗），
 * 或角色信息弹窗的「转 生」按钮。prefab 未注入 / 引用不全 fail fast，不留空壳。
 */
export default class RebirthDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  /** 当前预览的转数（点击左侧卡片切换） */
  private selectedTimes = 1;
  /** 卡片池（下标 = rebirthStages 序；只建一次） */
  private cards: RebirthCardRef[] = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: RebirthBody | null = null;
  /** 材料槽已按哪份 costs 建好（清单不变就不重建，避免每次刷新停帧动画闪图） */
  private costSignature = "";
  /** 角色数据变更订阅（打开中实时刷新：转生回执 / roleUpdate 帧 / 后台改档都经 updateRoleData 汇合） */
  private unobserveRole: (() => void) | null = null;
  /** 上次刷卡片点亮态时的转生次数（次数没变就不重涂全部卡片） */
  private knownReborn = -1;
  /** 上次刷卡片选中态时的转数（切选中 / 重开时重涂） */
  private knownSelected = -1;

  /** 打开弹窗（重复点即关；关闭只隐藏，重开走 reopen 只填数据） */
  open() {
    this.openStaticRoot(() => this.build(), () => this.reopen());
  }

  protected onOpen(): void {
    // 打开期间实时跟角色数据：转生回执 / roleUpdate 帧 / 后台改档都会走到
    // RoleUIManager.updateRoleData —— 条件与缺口提示不用等关掉重开才变
    this.unsubscribeRole();
    this.unobserveRole = RoleUIManager.onRoleDataChange(() => {
      if (!this.dialog || !isValid(this.dialog)) {
        this.unsubscribeRole();
        return;
      }
      const role = StorageManager.findOnlineRole();
      if (!role || !this.view || !isValid(this.view.node)) return;
      this.refresh();
    });
  }

  protected onClose(): void {
    this.unsubscribeRole();
  }

  private unsubscribeRole(): void {
    this.unobserveRole?.();
    this.unobserveRole = null;
  }

  protected reset() {
    this.unsubscribeRole();
    this.selectedTimes = 1;
    this.cards = [];
    this.view = null;
    this.costSignature = "";
    this.knownReborn = -1;
    this.knownSelected = -1;
  }

  /** 首次建窗：挂 prefab + 建一次卡片池 + 接按钮；返回本体根作为弹窗根 */
  private build(): Node {
    const node = this.mountPrefab();
    this.view!.upgradeButton?.onTap(() => this.rebirth(), this);
    this.buildCardPool();
    this.reopen();
    return node;
  }

  /** 缓存命中重开：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
    this.refresh();
  }

  /** 挂 prefab：根即整窗并绑关闭键，未注入与引用不全分开报错（fail fast） */
  private mountPrefab(): Node {
    const prefab = RebirthBody.getPrefab();
    if (!prefab) {
      throw new Error("[rebirth] RebirthDialog.prefab 未注入：Game.scene rebirthDialogPrefab 未绑定（fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(RebirthBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：RebirthBody @property 静态槽位未绑齐（fail fast）");
    }
    const closeButton = view.closeButton;
    if (!closeButton) {
      node.destroy();
      throw new Error("[rebirth] RebirthDialog.prefab 缺 closeButtonNode（fail fast）");
    }
    bindRootCloseButton(closeButton, node);
    this.view = view;
    return node;
  }

  /** 卡片池：卡片实例来自 Card.prefab；切选中只改数据态 */
  private buildCardPool() {
    const view = this.view;
    const content = view?.content;
    if (!content) {
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：list_content 未绑定");
    }
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error("[rebirth] Card.prefab 未注入：Game.scene cardPrefab 未绑定（fail fast）");
    }
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    this.cards = rebirthStages.map((stage) => {
      const node = mountPrefab(prefab);
      const card = node.getComponent(Card);
      if (!card) throw new Error("[rebirth] Card.prefab 缺 Card 组件（fail fast）");
      node.name = `rebirth_card_${stage.times}`;
      node.on(Node.EventType.TOUCH_END, () => this.select(stage.times), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
      content.addChild(node);
      return { node, stage, card };
    });
  }

  /** 点转生：走现有确认框，成功后原地刷新（选中档回到新的下一转） */
  private rebirth() {
    openRebirthConfirm(() => {
      this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
      this.refresh();
    });
  }

  /** 切换预览转数：只改两张卡片的数据态 + 中右两栏文本 */
  private select(times: number) {
    if (this.selectedTimes === times) return;
    this.selectedTimes = times;
    this.refresh();
  }

  /**
   * 按管理端配置的「所需道具」重建横向槽位（填充口径见 helpers/parts/cost-parts.fillCostSlots）
   *
   * 只摆后台物品配置里挑的道具（绑定元宝费用不进材料槽）；清单不变就不重建，
   * 避免每次刷新重建槽位时停帧动画闪图。
   */
  private refreshConditionSlots(costs: ReadonlyArray<RebirthCost>) {
    const view = this.view;
    const container = view?.conditionItemsNode;
    if (!view || !container) {
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：condition_items 未绑定");
    }
    const signature = JSON.stringify(costs);
    if (signature === this.costSignature) return;
    this.costSignature = signature;
    fillCostSlots(container, costs, "rebirth_cost_slot");
  }

  /** 整体刷新：卡片状态 / 徽记 / 信息 / 属性 / 消耗与按钮只填数据，不建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    if (!getRebirthStage(this.selectedTimes)) this.selectedTimes = defaultSelectedTimes(role.reborn);
    const config = getRebirthStage(this.selectedTimes);
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label && label.string !== value) label.string = value;
    };

    // 左卡片：转过的亮起，选中态只切数据（样式全来自 prefab）；次数与选中都没变就不重涂全部卡片
    if (role.reborn !== this.knownReborn || this.selectedTimes !== this.knownSelected) {
      this.knownReborn = role.reborn;
      this.knownSelected = this.selectedTimes;
      for (const item of this.cards) {
        if (!isValid(item.node)) continue;
        const reached = item.stage.times <= role.reborn;
        item.card.applyData(
          item.stage.times,
          item.stage.label,
          reached ? getText("label_rebirth_active") : getText("label_rebirth_locked"),
          reached,
          item.stage.times === this.selectedTimes,
        );
      }
    }

    // 中：信息三行
    setText(view.infoNameNode, config ? config.label : getText("rebirth_stage_missing"));
    setText(view.infoDescNode, config ? getText("rebirth_stage_desc", { need: config.levelNeed }) : "");
    setText(
      view.infoCurrentNode,
      role.reborn > 0 ? getText("rebirth_stage_current", { reborn: role.reborn, total: role.totalLevel }) : getText("rebirth_stage_none"),
    );

    // 右：前 3 行是转生门槛 / 累计等级 / 转生后等级，后 5 行沿用称号进阶的八行属性栏
    setText(view.attributeTitleNode, getText("label_rebirth_bonus"));
    const labels = [
      ...ATTR_LABEL_KEYS.map((key) => getText(key)),
      ...titleAttributeLabels.map((spec) => spec.label),
    ];
    const values = [
      config ? `${config.levelNeed}` : "-",
      `${role.totalLevel}`,
      config && config.times === role.reborn + 1 ? "1" : getText("label_rebirth_attr_after_none"),
      "-", "-", "-", "-", "-",
    ];
    view.attributeRows.forEach((row, index) => {
      if (!isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name) name.string = labels[index] ?? "";
      if (value) value.string = values[index] ?? "-";
    });

    // 按钮与消耗区（单按钮：只改文字与置灰，不切三态节点）
    const bindGoldCost = config?.bindGoldCost ?? 0;
    const costs = config?.costs ?? [];
    this.refreshConditionSlots(costs);
    const step = role.nextRebirth ?? null;
    // 按钮只对「玩家的下一转」生效（openRebirthConfirm 走 nextRebirth）：翻看历史 / 未来的转数只做预览，
    // 缺口提示与按钮状态都按是否站在可操作的那一档判 —— 否则满转后会对着已完成的转显示「材料不足」
    const actionable = !!step && !!config && config.times === step.times;
    const shortage = actionable ? missingCostLines(bindGoldCost, costs, role) : [];
    const errorText = shortage.join("；");
    if (view.errors && view.errors.string !== errorText) view.errors.string = errorText;
    const enabled = actionable && shortage.length === 0;
    const state = !config ? "locked" : actionable ? "next" : step ? "locked" : "maxed";
    const buttonText = state === "next"
      ? getText("label_growth_upgrade_action")
      : state === "maxed"
        ? getText("label_growth_maxed_action")
        : getText("label_growth_locked_action");
    const button = view.upgradeButton;
    if (button) {
      if (button.text !== buttonText) button.setText(buttonText);
      if (button.isInteractable() !== enabled) button.setInteractable(enabled);
    }
    const costText = config ? getText("label_level_value", { level: config.levelNeed }) : getText("label_growth_cost_none");
    if (view.costValue && view.costValue.string !== costText) view.costValue.string = costText;
    const balanceText = config ? `${Math.max(0, Math.floor(config.bindGoldCost) || 0)}` : getText("label_growth_cost_none");
    if (view.balanceValue && view.balanceValue.string !== balanceText) view.balanceValue.string = balanceText;
  }
}
