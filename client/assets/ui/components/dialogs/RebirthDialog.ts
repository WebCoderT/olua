import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Label, Node, isValid } from "cc";
import StorageManager from "../../core/StorageManager";
import SoundManager from "../../core/SoundManager";
import { getRebirthStage, nextRebirthStage, rebirthStages, titleAttributeLabels } from "../../../configs/game-config";
import type { RebirthStageConfig } from "../../../types/rebirth";
import { rebirthDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import Card from "../common/Card";
import RebirthBody from "./RebirthBody";
import BaseDialog from "./dialog-kit";
import openRebirthConfirm from "./rebirth-confirm";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.rebirthDialogLayout） */
const layout = rebirthDialogLayout;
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
 *
 * 数据来源分两层，**别混**：
 * - 列表与「这一转要几级 / 乘多少」读**配置快照**（`rebirthStages`，运营在管理端改完下次进游戏生效）；
 * - 「能不能转」与按钮亮灰读**角色快照**（`role.nextRebirth`，服务端算好的下一转），
 *   点下去还要再弹确认框，最终由服务端判（乐观锁 + 等级）。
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

  /** 打开弹窗（重复点即关；关闭只隐藏，重开走 reopen 只填数据） */
  open() {
    this.openFrame(
      { name: layout.name, title: layout.title, size: layout.size },
      () => this.build(),
      () => this.reopen(),
    );
  }

  protected reset() {
    this.selectedTimes = 1;
    this.cards = [];
    this.view = null;
  }

  /** 首次建窗：挂 prefab + 建一次卡片池 + 接按钮 */
  private build() {
    this.view = this.mountPrefab();
    this.view.upgradeButton?.onTap(() => this.rebirth(), this);
    this.buildCardPool();
    this.reopen();
  }

  /** 缓存命中重开：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
    this.refresh();
  }

  /** 挂 prefab：未注入与引用不全分开报错（fail fast） */
  private mountPrefab(): RebirthBody {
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
    this.body!.addChild(node);
    return view;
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

  /** 整体刷新：卡片状态 / 徽记 / 信息 / 属性 / 消耗与按钮只填数据，不建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    if (!getRebirthStage(this.selectedTimes)) this.selectedTimes = defaultSelectedTimes(role.reborn);
    const config = getRebirthStage(this.selectedTimes);
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
    };

    // 左卡片：转过的亮起，选中态只切数据（样式全来自 prefab）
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
    const step = role.nextRebirth ?? null;
    const enabled = !!step && !!config;
    const state = !config ? "locked" : step ? "next" : "maxed";
    const buttonText = state === "next"
      ? getText("label_growth_upgrade_action")
      : state === "maxed"
        ? getText("label_growth_maxed_action")
        : getText("label_growth_locked_action");
    view.upgradeButton?.setText(buttonText);
    view.upgradeButton?.setInteractable(enabled);
    if (view.costValue) view.costValue.string = config ? getText("label_level_value", { level: config.levelNeed }) : getText("label_growth_cost_none");
    if (view.balanceValue) view.balanceValue.string = `${role.level}`;
  }
}
