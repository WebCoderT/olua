import { _decorator, Component, EventTouch, Node, isValid } from "cc";
import QuestStore from "../../core/QuestStore";
import SoundManager from "../../core/SoundManager";
import { HAS_MOUSE, trackUiPress } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";
import { QuestApi } from "../../utils/net/Api";
import type { QuestView } from "../../core/QuestStore";
import StorageManager from "../../core/StorageManager";
import type { MapId } from "../../../types/map";
import { QUEST_KIND_CHARS } from "../../../configs/game-config";
import QuestTrackerView from "./QuestTrackerView";

const { ccclass } = _decorator;

/** 追踪栏最大行数（与 prefab 的 3 行静态槽位 quest_tracker_static_row_1..3 一一对应） */
const MAX_ROWS = 3;

/** 文案模板（文案归代码填，样式归 prefab） */
const TEXTS = { progress: "{done}/{total}", ready: "可交付" };

/**
 * 任务追踪栏（#396：屏幕左侧常驻，显示进行中的任务与进度）
 *
 * ## 为什么要有它
 * 任务系统最怕「接了但不知道去哪看进度」——面板要主动点开，而进度是在打怪时变化的。
 * 追踪栏把「现在做的事」摆在常驻 HUD 上：最多三条（可交付排最前），点一下就开面板。
 *
 * ## 两个入口（#2190 起详情弹窗删除，「详」与整块点击都开任务面板）
 * - **整块点击** = 任务面板（接 / 交付都在那里）；
 * - **标题行「详」按钮** = 任务面板。按钮自己吃点击并挡穿透，不冒泡成整块点击。
 *
 * ## 位置与样式全归 prefab（#2194 / #2301）
 * 本类挂在 Game.scene 的 questTrackerNode 实例根上，不再新建外壳、不写坐标 / 尺寸 / 色值：
 * 命中区 UITransform、3 行槽位、底板配色、文字字号都在 prefab。这里只做**差量数据填充**
 * （改 string / 切 active），不创建也不销毁行节点。
 *
 * ## 数据
 * 全部来自 `QuestStore`（订阅 onChange 就地重填槽位）。本类不发请求、不存状态。
 */
@ccclass("QuestTracker")
export default class QuestTracker extends Component {
  /** 打开任务面板（由 BottomBar 持有；「详」按钮与整块点击都走这里） */
  private onOpen: () => void = () => undefined;
  /** QuestStore 订阅（销毁时退订） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 视图（标题行 + 3 行槽位，缺注入时是 null） */
  private view: QuestTrackerView | null = null;
  /** 传送防连点（一次只发一个落点请求，回来后统一走切图） */
  private teleporting = false;

  /** 场景实例就绪后绑定（组合根调用一次） */
  public bind(onOpen: () => void): void {
    this.onOpen = onOpen;
    // 命中区 UITransform 已烘在 prefab 根；注册指针事件前不需要补组件
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, () => this.onOpen(), this);
    SoundManager.bindClick(this.node);
    this.view = this.mount();
    this.unsubscribe = QuestStore.onChange(() => this.render());
    this.render();
  }

  /** 释放订阅（组合根在 Game.destroy 里调用，之后节点随场景销毁） */
  public dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /** 取 prefab 上的视图并接一次性事件（不重建行节点） */
  private mount(): QuestTrackerView | null {
    const node = this.node;
    const view = node.getComponent(QuestTrackerView);
    if (!view || !view.isComplete()) {
      console.warn("[quest-tracker] prefab 缺 QuestTrackerView 或零件未绑，追踪栏不显示");
      return null;
    }
    view.detail!.on(Node.EventType.TOUCH_END, () => this.onOpen(), this);
    view.teleports.forEach((teleportNode, index) => {
      blockClickThrough(teleportNode);
      teleportNode.on(Node.EventType.TOUCH_END, (event: EventTouch) => {
        event.propagationStopped = true; // 不吃掉会冒泡到追踪栏整块点击，顺手打开任务面板
        this.teleportRow(index);
      }, this);
      SoundManager.bindClick(teleportNode);
    });
    // hover 只在 prefab 静态行上接一次监听（触屏环境跳过，不随重画重复注册）
    if (HAS_MOUSE) {
      view.rows.forEach((_row, i) => {
        const slot = view.rowSlot(i);
        if (!slot) return;
        trackUiPress(slot.root);
        slot.root.on(Node.EventType.MOUSE_ENTER, () => view.setRowHover(i, true), this);
        slot.root.on(Node.EventType.MOUSE_LEAVE, () => view.setRowHover(i, false), this);
      });
    }
    return view;
  }

  /** 整块重填：标题计数 + 3 行槽位（可交付排前）+ 空行隐藏 —— 不创建任何节点 */
  private render() {
    if (!isValid(this.node)) return;
    const views = QuestStore.active();
    const rows = views.slice(0, MAX_ROWS);
    // 没有可显示的行就整块收起：命中区常驻，节点活动着会让「点左侧空白」也开面板
    this.node.active = rows.length > 0;
    if (!this.node.active) return;
    const view = this.view;
    if (!view) return;
    view.setCount(`${rows.length} / ${QuestStore.views().length}`);
    rows.forEach((row, i) => {
      const ready = row.status === "ready";
      const progress = ready
        ? TEXTS.ready
        : TEXTS.progress.split("{done}").join(`${row.progress}`).split("{total}").join(`${row.target}`);
      view.setRow(
        i,
        row.quest.label,
        progress,
        ready,
        QUEST_KIND_CHARS[row.quest.kind] ?? QUEST_KIND_CHARS.main,
        row.quest.objective.type === "kill",
      );
    });
    for (let i = rows.length; i < MAX_ROWS; i++) view.hideRow(i);
  }

  /** 行内传送按钮：按当前渲染顺序取那一行任务（行可能因可交付排序变化，不能缓存旧 id） */
  private teleportRow(index: number): void {
    if (this.teleporting) return;
    const row = QuestStore.active()[index];
    if (!row || row.quest.objective.type !== "kill") return;
    void this.teleportTo(row);
  }

  /** 任务目标传送（#2199）：服务端解析落点，客户端只走既有 changeOnMap */
  private async teleportTo(row: QuestView): Promise<void> {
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
