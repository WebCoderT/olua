import { instantiate, Label, Node, Sprite, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { getRebirthStage, nextRebirthStage, rebirthStages } from "../../../configs/game-config";
import type { RebirthStageConfig } from "../../../types/rebirth";
import { rebirthDialogLayout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import RebirthBody from "./RebirthBody";
import openRebirthConfirm from "./rebirth-confirm";
import { adoptNestedShell } from "./dialog-kit";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/hudLayout.rebirthDialogLayout） */
const layout = rebirthDialogLayout;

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
 * 转生弹窗（#1787；左中右三栏，结构与称号 / 军衔 / 战魂三窗一致）
 *
 * 左：第 1..N 转的卡片竖向滚动列表（转过的亮起，顺序 = `times` 升序）
 * 中：转生徽记 + 名称 / 条件 / 当前状态（已转几次 · 累计等级 · 当前倍率）
 * 右：这一转的倍率与门槛（带下一转增量）+ 累计等级 + 转生后等级 + 转生按钮
 *
 * 数据来源分两层，**别混**：
 * - 列表与「这一转要几级 / 乘多少」读**配置快照**（`rebirthStages`，运营在管理端改完下次进游戏生效）；
 * - 「能不能转」与按钮的灰/亮读**角色快照**（`role.nextRebirth`，服务端算好的下一转），
 *   点下去还要再弹确认框，最终由服务端判（乐观锁 + 等级）。
 *
 * 入口：管理端把 NPC 的点击功能配成 `rebirth`（`configs/npcClicks` 路由到本窗），
 * 或角色信息弹窗的「转 生」按钮。点「转 生」→ 现有确认框（`rebirth-confirm`）→ 成功后原地刷新。
 *
 * 静态件（中栏容器 / 左列表滚动区 / 三个槽位 / 消耗与等级两行 / 提示行 / 转生按钮）在
 * `ui/prefabs/dialogs/RebirthDialog.prefab`（#1787 与军衔窗同源生成）；卡片、徽记、属性行
 * 仍是数据驱动的，运行时重建。**没有手拼兜底** —— prefab 是唯一形态（用户口径），
 * 缺注入时只告警不出窗，免得露出一个空壳。
 */
export default class RebirthDialog {
  /** 当前预览的转数（点击左侧卡片切换） */
  private selectedTimes = 1;
  /** 弹窗内的可刷新部件 */
  private listContent: Node | null = null;
  private badgeSlot: Node | null = null;
  private infoSlot: Node | null = null;
  private attributeSlot: Node | null = null;
  private upgradeButton: Node | null = null;
  private costValue: Label | null = null;
  private levelValue: Label | null = null;
  /** prefab 路径的本体组件 */
  private view: RebirthBody | null = null;

  /** 打开弹窗 */
  open() {
    const role = StorageManager.findOnlineRole();
    this.selectedTimes = defaultSelectedTimes(role?.reborn ?? 0);
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
    this.view = this.mountPrefab(dialog);
    if (!this.view) {
      // 没有手拼兜底（#1787）：宁可不出窗，也不给一个只有边框的空壳
      dialog.destroy();
      return;
    }
    // prefab 路径：静态件全部由 Body 引用承载（别再用 getChildByName，#1599）
    this.listContent = this.view.content;
    this.badgeSlot = this.view.stageSlot;
    this.infoSlot = this.view.infoSlot;
    this.attributeSlot = this.view.attributeSlot;
    this.upgradeButton = this.view.upgradeButton?.node ?? null;
    this.costValue = this.view.costValue;
    this.levelValue = this.view.balanceValue;
    // 按钮自带鼠标通道拦穿透（ToneButton.onTap）
    this.view.upgradeButton?.onTap(() => this.rebirth(), this);
    // #1717 prefab 带真壳时，把内层壳的整窗行为绑到外层 dialog（关闭/拖拽/置顶）
    adoptNestedShell(dialog);
    LayerManager.addDialogToUILayer(dialog);
    this.refresh();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方不出窗）
   */
  private mountPrefab(dialog: Node): RebirthBody | null {
    const prefab = RebirthBody.getPrefab();
    if (!prefab) {
      console.warn("RebirthDialog: rebirthDialogPrefab 未注入（Game.rebirthDialogPrefab），本次不出窗（#1787 无手拼兜底）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(RebirthBody);
    if (!view || !view.isComplete()) {
      console.warn("RebirthDialog: prefab @property 引用不全，本次不出窗（#1787 无手拼兜底）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 点转生：走现有确认框，成功后原地刷新
   *
   * 失败（没有下一转 / 等级不够）由确认框入口与 GrowthService 弹原因提示，这里不重复判。
   */
  private rebirth() {
    openRebirthConfirm(() => {
      // 转完等级 / 倍率 / 累计等级都变了：选中档回到「新的下一转」，列表与右栏整体重刷
      this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
      this.refresh();
    });
  }

  /** 改转生按钮文案（`ToneButton.setText`） */
  private setButtonText(text: string) {
    this.view?.upgradeButton?.setText(text);
  }

  /** 整体刷新（切换选中、转生成功后调用）：列表状态 / 徽记 / 信息 / 属性 / 按钮全部重建 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    if (!role || !this.listContent || !this.badgeSlot || !this.infoSlot || !this.attributeSlot) return;
    // 选中档被运营删掉时回落到「下一转」（同一份快照不会中途变，但刷新路径不止一条）
    if (!getRebirthStage(this.selectedTimes)) this.selectedTimes = defaultSelectedTimes(role.reborn);
    const config = getRebirthStage(this.selectedTimes);
    if (!config) {
      // 一转都没配（合法状态：运营还没开放转生）—— 列表占位 + 徽记空状态，按钮灰掉
      clearChildren(this.listContent);
      this.listContent.addChild(
        GameUiHelper.createChainEmptyLabel("rebirth_chain_empty", layout.list.cardSize.width, layout.list.lockedColor, layout.list.cardFontSize),
      );
      clearChildren(this.badgeSlot);
      this.badgeSlot.addChild(GameUiHelper.createRebirthBadge(null));
      clearChildren(this.infoSlot);
      this.infoSlot.addChild(
        UiHelper.createLabel("rebirth_name", getText("rebirth_stage_missing"), layout.info.name.color, layout.info.name.fontSize, layout.info.name.position, layout.info.name.size),
      );
      clearChildren(this.attributeSlot);
      this.applyButton(null, role.level);
      return;
    }
    // 左列表：全部转数（转过的按 `role.reborn` 亮起），点击切换预览
    clearChildren(this.listContent);
    for (const stage of rebirthStages) {
      this.listContent.addChild(
        GameUiHelper.createRebirthCard(stage, stage.times <= role.reborn, stage.times === this.selectedTimes, () => {
          if (this.selectedTimes === stage.times) return;
          this.selectedTimes = stage.times;
          this.refresh();
        }),
      );
    }
    // 中：徽记（转生没有素材动画，徽记就是它的外观）
    clearChildren(this.badgeSlot);
    this.badgeSlot.addChild(GameUiHelper.createRebirthBadge(config));
    // 中：名称 / 条件与倍率 / 当前状态（坐标是大盘绝对坐标，见 layout.info）
    clearChildren(this.infoSlot);
    const info = layout.info;
    this.infoSlot.addChild(UiHelper.createLabel("rebirth_name", config.label, info.name.color, info.name.fontSize, info.name.position, info.name.size));
    this.infoSlot.addChild(
      UiHelper.createWrappedLabel(
        "rebirth_desc",
        getText("rebirth_stage_desc", { need: config.levelNeed, rate: config.attrRate }),
        info.description.color,
        info.description.fontSize,
        info.description.lineHeight,
        info.description.position,
        info.description.width,
        undefined,
        info.description.height,
      ),
    );
    this.infoSlot.addChild(
      UiHelper.createLabel(
        "rebirth_current",
        role.reborn > 0
          ? getText("rebirth_stage_current", { reborn: role.reborn, total: role.totalLevel, rate: role.rebirthRate })
          : getText("rebirth_stage_none"),
        info.current.color,
        info.current.fontSize,
        info.current.position,
        info.current.size,
      ),
    );
    // 右：这一转的倍率 / 门槛 + 玩家状态（「转生后」只在选中玩家的下一转时给数）
    clearChildren(this.attributeSlot);
    this.attributeSlot.addChild(
      GameUiHelper.createRebirthAttributeList(config, getRebirthStage(config.times + 1), {
        level: role.level,
        totalLevel: role.totalLevel,
        reborn: role.reborn,
      }),
    );
    this.applyButton(config, role.level);
  }

  /**
   * 按钮与消耗区：亮灰看**角色快照**（`role.nextRebirth`），消耗行给这一转要扣的等级
   *
   * 预览别的转数不改按钮 —— 按钮永远指「玩家现在能转的那一转」（与称号 / 军衔同口径），
   * 否则玩家点着第 3 转的卡片却把第 1 转转了。
   */
  private applyButton(config: RebirthStageConfig | null, level: number) {
    const role = StorageManager.findOnlineRole();
    const step = role?.nextRebirth ?? null;
    this.setButtonText(step ? layout.upgradeButton.text : layout.upgradeButton.maxedText);
    if (this.upgradeButton) {
      const sprite = this.upgradeButton.getComponent(Sprite);
      if (sprite) sprite.grayscale = !step;
    }
    if (this.costValue) this.costValue.string = config ? `${config.levelNeed} 级` : getText("label_growth_cost_none");
    if (this.levelValue) this.levelValue.string = `${level}`;
    // 提示行：没有下一转时把「暂未开放」写在这儿，比留一句泛泛的提示清楚
    this.view?.setShowline(step ? layout.showline.text : getText("rebirth_closed_tip"));
  }
}
