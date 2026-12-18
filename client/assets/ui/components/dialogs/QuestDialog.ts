import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Node, Prefab, Size, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import QuestStore from "../../core/QuestStore";
import type { QuestView } from "../../core/QuestStore";
import { QuestApi } from "../../utils/net/Api";
import { QUEST_OBJECTIVE_LABELS } from "../../../configs/game-config";
import { monsterLabelOf } from "../../../configs/game-config";
import { items } from "../../../configs/items";
import { clearChildren } from "../../utils/node/NodeTree";
import BaseDialog from "./dialog-kit";
import QuestBody from "./QuestBody";
import QuestRow from "./QuestRow";
import type { QuestRowData, QuestRowKind, QuestRowState } from "./QuestRow";
import TabItem from "./TabItem";

/** 两个页签（进行中 / 可接） */
type QuestTab = "active" | "available";

/** 页签顺序（与 prefab 内 TabStrip.keys / layout.texts.tabs 一一对应） */
const TABS: QuestTab[] = ["active", "available"];

/**
 * 任务弹窗（#396：进行中 / 可接，接取与交付都在这里）
 *
 * ## 数据从哪来
 * 配置与我的状态都在 `QuestStore`（快照 + `/quests/me` + realtime `quest` 帧的合成）。
 * 弹窗只做两件事：**打开时拉一次全量**（`refresh`，服务端是权威）、**动作后吃响应**
 * （接取 / 交付的响应都带最新快照，`applyStates` 直接覆盖 —— 不必再请求一次，
 * 也就不会出现「提示成功了列表还是旧的」）。
 *
 * ## 为什么接取 / 交付不需要站在 NPC 旁边
 * v1 的取舍：服务端只校验等级、前置链与背包（`accept` / `submit` 都不看坐标），
 * 客户端也不做距离判定。理由是本项目的移动是**客户端权威**的（位置由客户端上报），
 * 拿它当准入判据等于让客户端自己说了算 —— 要真做距离校验得先把位置收归服务端。
 * NPC 头顶点 `!` / `?` 是引导，不是门禁。
 *
 * ## 交付后的奖励
 * 服务端把这次的奖励结算随响应带回（绑定元宝 / 经验 / 物品 / 是否升级），这里直接飘字，
 * 不再自己算一遍 —— 数值口径只有一处。
 */
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "quest_dialog",
  title: "任 务",
  size: Size.ZERO.clone().set(600, 480),
  /** 任务列表几何（标题栏尺寸；行与视口全烘在 QuestDialog.prefab / QuestRow.prefab） */
  list: { name: "quest_list", position: Vec2.ZERO.clone().set(0, -43), size: Size.ZERO.clone().set(558, 366) },
  /**
   * 文案模板（只放随数据变化的动态模板与一次性飘字；静态文案 / 行外观全烘在
   * `QuestRow.prefab` / `QuestDialog.prefab`，运行时不写死界面文字，#2209）
   */
  texts: {
    tabs: ["进行中", "可 接"],
    activeEmpty: "（没有进行中的任务：去「可接」看一眼）",
    availableEmpty: "（暂时没有能接的任务：升级或先完成前置）",
    accept: "接 取",
    submit: "交 付",
    ready: "可交付",
    /** 进度行：{done} / {total} */
    progress: "进度 {done}/{total}",
    /** 目标行：{type} · {target} ×{count} */
    objective: "{type} · {target} ×{count}",
    /** 交接奖励行（交付成功的飘字） */
    rewards: "奖励：绑定元宝 {bindGold} · 经验 {exp}",
    /** 行内奖励列（稿 `.qrow2 .reward`，右对齐两行）：{value} = 数量 */
    rewardExp: "{value} 经验",
    rewardBindGold: "{value} 绑元",
    /** 接取 / 交付失败的兜底提示（服务端的错误文案更具体，走请求层统一提示） */
    acceptFailed: "接取失败",
    submitFailed: "交付失败",
    /** 接取成功的飘字（{name} = 任务名） */
    acceptedTip: "已接取「{name}」",
  },
};


export default class QuestDialog extends BaseDialog {
  /** 当前页签 */
  private tab: QuestTab = "active";
  /** prefab 的实体页签（选中态 / 角标都走它，#2216 起为唯一路径） */
  private tabItems = new Map<QuestTab, TabItem>();
  /** 本体（prefab 注入失败即 fail-fast，#1857；不再有 nil 降级路径） */
  private view: QuestBody | null = null;
  /** QuestStore 订阅（打开期间有效；关闭时退订） */
  private unsubscribe: (() => void) | null = null;
  /** 正在动作中的任务 id（防连点；响应回来后清） */
  private busyQuestId = "";

  /** 打开 / 关闭弹窗（重复点即关闭） */
  open() {
    this.openFrame(layout, () => {
      this.mountPrefab();
      this.unsubscribe = QuestStore.onChange(() => {
        this.refreshTabCaptions();
        this.render();
      });
      this.select("active");
      // 打开即对账：帧只推变化，断线/多端切换后本地可能落后
      void this.refresh();
    });
  }

  /** 关闭弹窗时退订（销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  //#region 页签

  /**
   * 挂本体 prefab（#1613 批 4a；#2216 起 fail-fast）
   *
   * prefab 里页签 / 列表视口都是**实体节点**，这里只接线不做几何。缺件（场景没绑 /
   * @property 没连）按 #1857 直接抛错 —— 修绑定，不再退回 tab-kit 手拼。
   */
  private mountPrefab(): void {
    const prefab = QuestBody.getPrefab();
    if (!prefab) {
      throw new Error("[quest] QuestDialog.prefab not injected: Game.scene questDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(QuestBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[quest] QuestDialog.prefab incomplete @property refs (tabBar / scroll / content), fail fast (#1857)");
    }
    this.view = view;
    // 页签（#1681）：一条 TabsAnchor 实例装两颗页签，文案 / 选中 / 回调一次交全
    const tabBar = view.tabBar;
    this.tabItems = new Map();
    if (tabBar) {
      // 页签名与顺序烘在 QuestDialog.prefab 的 TabStrip.keys；角标只拼数字，静态中文读 prefab 原文
      tabBar.bindStatic({
        active: this.tab,
        namePrefix: layout.name,
        onSelect: (tab: QuestTab) => this.select(tab),
      });
      TABS.forEach((tab) => {
        const item = view.tabOf(tab);
        if (item) this.tabItems.set(tab, item);
      });
    }
    this.dialog!.addChild(node);
  }

  /** 切换页签（清空内容区重画） */
  private select(tab: QuestTab) {
    this.tab = tab;
    this.paintTabs();
    this.refreshTabCaptions();
    this.render();
  }

  private paintTabs() {
    // 两态的底与字色由 TabItem 自己画（#1613），这里只切 active
    TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
  }

  /** 页签角标：可交付数 / 可接数（数字才值得提醒，进行中不算） */
  private refreshTabCaptions() {
    const readyCount = QuestStore.active().filter((view) => view.status === "ready").length;
    const availableCount = QuestStore.available().length;
    const counts: Record<QuestTab, number> = { active: readyCount, available: availableCount };
    TABS.forEach((tab, index) => {
      const base = this.view?.tabBar?.bakedText(tab) ?? layout.texts.tabs[index];
      const count = counts[tab];
      const text = count > 0 ? `${base}·${count}` : base;
      this.tabItems.get(tab)?.setText(text);
    });
  }

  //#endregion

  //#region 渲染

  private render() {
    const view = this.view;
    if (!view || !view.rowPrefab || !view.content) {
      console.warn("QuestDialog: rowPrefab / content 未绑，任务行无法显示 —— 在 QuestDialog.prefab 的 QuestBody 上绑 QuestRow.prefab（#2209）");
      return;
    }
    const content = view.content;
    const views = this.tab === "active" ? QuestStore.active() : QuestStore.available();

    // 空态与行列表互斥：静态空态文案烘在 prefab（与 content 平级），运行时只切 active（#2209）
    if (view.activeEmptyNode) view.activeEmptyNode.active = views.length === 0 && this.tab === "active";
    if (view.availableEmptyNode) view.availableEmptyNode.active = views.length === 0 && this.tab === "available";

    clearChildren(content);
    for (const row of views) content.addChild(this.createRow(row, view.rowPrefab));
  }

  /**
   * 建一行任务：instantiate `QuestRow.prefab` + 填数据（#2209）
   *
   * 行的底板 / 三列文字 / 徽章 / 按钮 / 角标全烘在 `QuestRow.prefab`，这里只把动态文本与
   * 三态数据交给 `QuestRow.apply()` —— 不 new 节点、不画 Graphics、不写坐标 / 尺寸 / 颜色。
   */
  private createRow(view: QuestView, prefab: Prefab): Node {
    const node = mountPrefab(prefab);
    node.name = `quest_row_${view.quest.id}`;
    const row = node.getComponent(QuestRow);
    if (!row || !row.isComplete()) {
      node.destroy();
      throw new Error("QuestRow.prefab @property 引用不全：两态行底 / 三列文字 / 三档徽章 / 接取交付按钮 / 角标都要绑（#2209）");
    }

    // 第二行动态说明：进行中看进度，可交付看「可交付」，可接看目标
    let meta: string;
    if (view.status === "ready") {
      meta = layout.texts.ready;
    } else if (view.status === "accepted") {
      meta = layout.texts.progress.split("{done}").join(`${view.progress}`).split("{total}").join(`${view.target}`);
    } else {
      meta = layout.texts.objective
        .split("{type}")
        .join(QUEST_OBJECTIVE_LABELS[view.quest.objective.type] ?? view.quest.objective.type)
        .split("{target}")
        .join(this.targetName(view))
        .split("{count}")
        .join(`${view.quest.objective.count}`);
    }
    // 奖励两行（经验 + 绑元，零值不显示整块）
    const rewardLines: string[] = [];
    if (view.quest.rewards.exp > 0) rewardLines.push(layout.texts.rewardExp.split("{value}").join(`${view.quest.rewards.exp}`));
    if (view.quest.rewards.bindGold > 0) rewardLines.push(layout.texts.rewardBindGold.split("{value}").join(`${view.quest.rewards.bindGold}`));

    const kind: QuestRowKind =
      view.quest.kind === "daily" || view.quest.kind === "weekly" ? view.quest.kind : "main";
    const state: QuestRowState = view.status === "ready" ? "ready" : view.status === "accepted" ? "accepted" : "available";
    const data: QuestRowData = {
      name: view.quest.label,
      meta,
      reward: rewardLines.join("\n"),
      kind,
      state,
    };
    row.apply(data, () => this.accept(view), () => this.submit(view));
    return node;
  }

  //#endregion

  //#region 动作

  /** 全量对账（失败静默：任务面板拉不到不该打断游戏，玩家再点一次即可） */
  private async refresh(): Promise<void> {
    try {
      QuestStore.applyStates((await QuestApi.mine()).quests);
    } catch {
      /* 请求层已统一提示 */
    }
  }

  /** 接取：服务端复核等级 / 前置链，响应即最新快照 */
  private async accept(view: QuestView): Promise<void> {
    if (this.busyQuestId) return;
    this.busyQuestId = view.quest.id;
    try {
      QuestStore.applyStates((await QuestApi.accept({ questId: view.quest.id })).quests);
      GameUiHelper.createTipText(layout.texts.acceptedTip.split("{name}").join(view.quest.label));
    } catch {
      /* 错误文案由请求层统一弹出（20015 / 20016 说得比这里具体） */
    } finally {
      this.busyQuestId = "";
    }
  }

  /** 交付：奖励结算随响应回来，直接飘字（数值口径只有服务端一处） */
  private async submit(view: QuestView): Promise<void> {
    if (this.busyQuestId) return;
    this.busyQuestId = view.quest.id;
    try {
      const result = await QuestApi.submit({ questId: view.quest.id });
      QuestStore.applyStates(result.quests);
      const reward = layout.texts.rewards
        .split("{bindGold}")
        .join(`${result.reward.bindGold}`)
        .split("{exp}")
        .join(`${result.reward.exp}`);
      GameUiHelper.createTipText(reward);
      // 客户端里的绑定元宝/经验与等级由存档同步链自己刷新（服务端已落库，下一次同步带回）
    } catch {
      /* 同上：材料不足 / 背包放不下都由服务端给具体原因 */
    } finally {
      this.busyQuestId = "";
    }
  }

  //#endregion

  //#region 零件

  /** 目标键 → 可读名字（kill 查怪物 / collect 查物品；查不到原样显示键；talk #2183 起删除） */
  private targetName(view: QuestView): string {
    const key = view.quest.objective.target;
    if (view.quest.objective.type === "kill") return monsterLabelOf(key);
    return items.get(key)?.label ?? key;
  }

  //#endregion

  /** 释放引用（关闭后） */
  protected reset() {
    this.tab = "active";
    this.busyQuestId = "";
    this.tabItems.clear();
    this.view = null;
  }
}
