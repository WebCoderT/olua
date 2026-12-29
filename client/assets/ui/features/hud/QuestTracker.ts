import { _decorator, Component, instantiate, isValid, Label, Node, Prefab } from "cc";
import QuestStore from "../../core/QuestStore";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { QuestApi } from "../../utils/net/Api";
import type { QuestView } from "../../core/QuestStore";
import StorageManager from "../../core/StorageManager";
import type { MapId } from "../../../types/map";
import { QUEST_KIND_CHARS } from "../../../configs/game-config";
import QuestTrackerView from "./QuestTrackerView";

const { ccclass } = _decorator;

/** `hud/QuestRow.prefab` 内的动态件节点名（静态几何 / 配色 / 字号全烘在 prefab） */
const ROW_PARTS = {
  name: "quest_tracker_static_row_1_name",
  progress: "quest_tracker_static_row_1_progress",
  kind: "quest_tracker_static_row_1_kind",
  teleport: "quest_tracker_static_row_1_teleport",
};

/** 文案模板（文案归代码填，样式归 prefab） */
const TEXTS = { progress: "{done}/{total}", ready: "可交付" };

/**
 * 任务追踪栏（#396：屏幕左侧常驻，显示进行中的任务与进度）
 *
 * ## 数据来源
 * 全部来自 `QuestStore`（订阅 onChange 就地重填行）。服务端权威：击杀进度走 realtime
 * `quest` 帧，背包进度由 `/quests/me` 对账。这里只做展示、自动提交与传送，不存任务状态。
 *
 * ## 自动流转（任务面板删除后）
 * - 任务完成（kill 到 ready / collect 材料齐）即自动 `QuestApi.submit`；
 * - 服务端交付响应带回最新快照并自动接链下一环，客户端 `applyStates` 后自动重绘；
 * - 失败静默（材料不足 / 背包满 / 过期由服务端判定），下一次状态变化再试。
 *
 * ## 位置与样式全归 prefab
 * 本类挂在 Game.scene 的 questTrackerNode 实例根上，不新建外壳、不写坐标 / 尺寸 / 色值：
 * 行模板 `hud/QuestRow.prefab` 由 `QuestTrackerView.rowPrefab` 注入，运行时 instantiate
 * 到 prefab 的 `list` 容器后只写动态文字与切传送按钮显隐。
 */
@ccclass("QuestTracker")
export default class QuestTracker extends Component {
  /** QuestStore 订阅（销毁时退订） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 视图（标题 + list 容器 + 行模板，缺注入时是 null） */
  private view: QuestTrackerView | null = null;
  /** 自动提交在途（防并发重复提交同一批任务） */
  private submitting = false;
  /** 传送防连点（一次只发一个落点请求，回来后统一走切图） */
  private teleporting = false;

  /** 场景实例就绪后绑定（组合根调用一次） */
  public bind(): void {
    // 命中区 UITransform 已烘在 prefab 根；只挡点击穿透，不再开任务面板
    blockClickThrough(this.node);
    this.view = this.mount();
    this.unsubscribe = QuestStore.onChange(() => {
      this.render();
      void this.autoSubmit();
    });
    this.render();
    void this.autoSubmit();
  }

  /** 释放订阅（组合根在 Game.destroy 里调用，之后节点随场景销毁） */
  public dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /** 取 prefab 上的视图（不重建任何静态节点） */
  private mount(): QuestTrackerView | null {
    const view = this.node.getComponent(QuestTrackerView);
    if (!view || !view.isComplete()) {
      console.warn("[quest-tracker] QuestTracker.prefab 缺 QuestTrackerView / list / rowPrefab，追踪栏不显示");
      return null;
    }
    return view;
  }

  /** 整块重绘：按当前任务列表 instantiate 行模板并填动态文字（可交付排前） */
  private render() {
    if (!isValid(this.node)) return;
    const rows = QuestStore.active();
    // 没有可显示的行就整块收起：命中区常驻，节点活动着会让「点左侧空白」落到 HUD 上
    this.node.active = rows.length > 0;
    if (!this.node.active) return;
    const view = this.view;
    if (!view || !view.listNode || !view.rowPrefab) return;
    const list = view.listNode;
    list.removeAllChildren();
    for (const row of rows) {
      const node = this.createRow(row, view.rowPrefab);
      list.addChild(node);
    }
  }

  /** 实例化一行 `hud/QuestRow.prefab` 并填数据（不碰静态几何 / 配色） */
  private createRow(row: QuestView, prefab: Prefab): Node {
    const node = instantiate(prefab);
    node.name = `quest_tracker_row_${row.quest.id}`;
    const ready = row.status === "ready";
    const progress = ready
      ? TEXTS.ready
      : TEXTS.progress.split("{done}").join(`${row.progress}`).split("{total}").join(`${row.target}`);

    const nameLabel = node.getChildByName(ROW_PARTS.name)?.getComponent(Label);
    if (nameLabel) nameLabel.string = row.quest.label;
    const progressLabel = node.getChildByName(ROW_PARTS.progress)?.getComponent(Label);
    if (progressLabel) progressLabel.string = progress;
    const kindLabel = node.getChildByName(ROW_PARTS.kind)?.getComponent(Label);
    if (kindLabel) kindLabel.string = QUEST_KIND_CHARS[row.quest.kind] ?? QUEST_KIND_CHARS.main;

    const teleport = node.getChildByName(ROW_PARTS.teleport);
    if (teleport) {
      teleport.active = row.quest.objective.type === "kill";
      if (teleport.active) {
        blockClickThrough(teleport);
        teleport.on(Node.EventType.TOUCH_END, () => this.teleportTo(row), this);
        SoundManager.bindClick(teleport);
      }
    }
    return node;
  }

  /**
   * 任务完成即自动提交：kill 到 ready、或 collect 材料已够（服务端按背包算进度）。
   * 服务端交付响应自动接链下一环，循环消化连续可交的任务；失败静默不阻塞其他行。
   */
  private async autoSubmit(): Promise<void> {
    if (this.submitting || !isValid(this.node)) return;
    this.submitting = true;
    const attempted = new Set<string>();
    try {
      while (isValid(this.node)) {
        const done = QuestStore.active().find(
          (view) =>
            !attempted.has(view.quest.id) &&
            (view.status === "ready" || (view.quest.objective.type === "collect" && view.target > 0 && view.progress >= view.target)),
        );
        if (!done) break;
        attempted.add(done.quest.id);
        const result = await QuestApi.submit({ questId: done.quest.id }, { silent: true });
        QuestStore.applyStates(result.quests);
      }
    } catch {
      /* 服务端判定（材料不足 / 背包放不下 / 已过期），下一次状态变化再试 */
    } finally {
      this.submitting = false;
    }
  }

  /** 任务目标传送（#2199）：服务端解析落点，客户端只走既有 changeOnMap */
  private async teleportTo(row: QuestView): Promise<void> {
    if (this.teleporting) return;
    this.teleporting = true;
    try {
      const target = await QuestApi.teleportTarget({ questId: row.quest.id });
      StorageManager.changeOnMap(target.mapId as MapId, { x: target.x, y: target.y });
    } catch {
      /* 错误文案由请求层统一弹出；这里不改写服务端判定 */
    } finally {
      this.teleporting = false;
    }
  }
}
