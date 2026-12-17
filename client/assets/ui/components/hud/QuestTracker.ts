import { EventTouch, Node, UITransform, isValid } from "cc";
import QuestStore from "../../core/QuestStore";
import SoundManager from "../../core/SoundManager";
import { HAS_MOUSE, trackUiPress } from "../../utils/input/Pointer";
import { T } from "../../../configs/hudLayout";
import { blockClickThrough } from "../../utils/input/UiHit";
import { QuestApi } from "../../utils/net/Api";
import type { QuestView } from "../../core/QuestStore";
import StorageManager from "../../core/StorageManager";
import type { MapId } from "../../../types/map";
import { QUEST_KIND_CHARS } from "../../../configs/game-config";
import QuestTrackerView from "./QuestTrackerView";

/** 追踪栏最大行数（与 prefab 的 3 行静态槽位 quest_tracker_static_row_1..3 一一对应） */
const MAX_ROWS = 3;

/** 文案模板（文案归代码填，样式归 prefab） */
const TEXTS = { progress: "{done}/{total}", ready: "可交付" };
/** 行文字颜色（走设计 token，不写裸色值；可交付整行转绿） */
const COLORS = {
  name: T.gold[4],
  progress: T.text[3],
  ready: T.jade,
};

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
 * ## 位置与样式全归 prefab（#2194）
 * 本类不写坐标 / 尺寸 / 色值：位置从 Game.scene 的 questTrackerNode 实例读
 * （同 MapEntryRail 口径，场景摆哪显示哪——消除旧实现 TS 写死 (-775,230) 与场景实例
 * (-758,148) 双重叠加导致的 HUD 偏离）。3 行槽位、底板配色、文字字号都在 prefab；
 * 这里只做**差量数据填充**（改 string / color / active），不创建也不销毁行节点。
 *
 * ## 数据
 * 全部来自 `QuestStore`（订阅 onChange 就地重填槽位）。本类不发请求、不存状态。
 */
export default class QuestTracker extends Node {
  /** 打开任务面板（由 BottomBar 持有；「详」按钮与整块点击都走这里） */
  private readonly onOpen: () => void;
  /** QuestStore 订阅（销毁时退订） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 视图（标题行 + 3 行槽位，缺注入时是 null） */
  private view: QuestTrackerView | null = null;
  /** 传送防连点（一次只发一个落点请求，回来后统一走切图） */
  private teleporting = false;

  constructor(onOpen: () => void, trackerNode: Node) {
    super("quest_tracker");
    this.onOpen = onOpen;
    // 命中区必须先有 UITransform，再注册任何指针事件，否则引擎指针派发读
    // `trans!.cameraPriority` 抛错（client/FAQ.md）。尺寸从场景实例读，不再写死宽/行数。
    const shellTransform = trackerNode?.getComponent(UITransform);
    const hitArea = this.addComponent(UITransform);
    if (shellTransform) hitArea.setContentSize(shellTransform.contentSize);
    // 点追踪栏 = 开任务面板（不穿透到世界，否则会顺带走一步）
    blockClickThrough(this);
    this.on(Node.EventType.TOUCH_END, () => this.onOpen(), this);
    // 点击音（#685）：整块追踪栏是「开任务面板」的按钮
    SoundManager.bindClick(this);
    // 场景里的 prefab 实例：位置由它决定，本壳收养它并对齐
    this.view = QuestTracker.mount(this, this.onOpen, (index) => this.teleportRow(index), trackerNode);
    this.unsubscribe = QuestStore.onChange(() => this.render());
    this.render();
  }

  /** 释放订阅（组合根在 Game.destroy 里调用，之后节点随场景销毁） */
  dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /**
   * 收养场景里的 prefab 实例（#2194：位置与样式由 prefab 决定）
   *
   * 旧实现先 `addChild(trackerNode)` 再 `setPosition(-775,230)`，与场景实例自身
   * `_lpos (-758,148)` 叠加 → HUD 偏离 prefab。现在壳读取实例位置并对齐，
   * 实例归零后作为子节点，其内部相对坐标原样生效，位置只算一次。
   */
  private static mount(
    host: Node,
    onOpen: () => void,
    onTeleport: (index: number) => void,
    trackerNode: Node,
  ): QuestTrackerView | null {
    if (!trackerNode) {
      console.warn("[quest-tracker] 场景节点未注入：请确认 Game 场景的 questTrackerNode 字段已绑定");
      return null;
    }
    const view = trackerNode.getComponent(QuestTrackerView);
    if (!view || !view.isComplete()) {
      console.warn("[quest-tracker] prefab 缺 QuestTrackerView 或零件未绑，追踪栏不显示");
      trackerNode.destroy();
      return null;
    }
    // 壳位置对齐场景实例（只取一次；实例归零后不再叠加）
    host.setPosition(trackerNode.position);
    trackerNode.setPosition(0, 0);
    host.addChild(trackerNode);
    // 「详」按钮自己吃点击（ToneButton 自带拦穿透与点击音），落点仍是任务面板
    view.detail!.on(Node.EventType.TOUCH_END, () => onOpen(), host);
    // 传送按钮是 prefab 静态件：事件在挂载时绑一次，render 只切显隐（不重建、不重复注册）
    view.teleports.forEach((node, index) => {
      blockClickThrough(node);
      node.on(Node.EventType.TOUCH_END, (event: EventTouch) => {
        event.propagationStopped = true; // 不吃掉会冒泡到追踪栏整块点击，顺手打开任务面板
        onTeleport(index);
      }, host);
      SoundManager.bindClick(node);
    });
    // hover 只在 prefab 静态行上接一次监听（触屏环境跳过，不随重画重复注册）
    if (HAS_MOUSE) {
      view.rows.forEach((_row, i) => {
        const slot = view.rowSlot(i);
        if (!slot) return;
        trackUiPress(slot.root);
        slot.root.on(Node.EventType.MOUSE_ENTER, () => view.setRowHover(i, true), host);
        slot.root.on(Node.EventType.MOUSE_LEAVE, () => view.setRowHover(i, false), host);
      });
    }
    return view;
  }

  /** 整块重填：标题计数 + 3 行槽位（可交付排前）+ 空行隐藏 —— 不创建任何节点 */
  private render() {
    if (!isValid(this)) return;
    const views = QuestStore.active();
    const rows = views.slice(0, MAX_ROWS);
    // 没有可显示的行就整块收起：命中区常驻，节点活动着会让「点左侧空白」也开面板
    this.active = rows.length > 0;
    if (!this.active) return;
    const view = this.view;
    if (!view) return;
    view.setCount(`${rows.length} / ${QuestStore.views().length}`);
    rows.forEach((row, i) => {
      const ready = row.status === "ready";
      const progress = ready
        ? TEXTS.ready
        : TEXTS.progress.split("{done}").join(`${row.progress}`).split("{total}").join(`${row.target}`);
      const nameColor = ready ? COLORS.ready : COLORS.name;
      const progressColor = ready ? COLORS.ready : COLORS.progress;
      view.setRow(
        i,
        row.quest.label,
        progress,
        nameColor,
        progressColor,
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

  /**
   * 任务目标传送（#2199）
   *
   * 服务端按当前任务的 kill 目标解析刷怪区中心；客户端只拿结果走既有 `changeOnMap`，
   * 目标图的进入门槛仍由实时通道复核（不在本地跳过）。
   */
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
