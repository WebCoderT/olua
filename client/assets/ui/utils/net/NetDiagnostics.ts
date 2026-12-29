import { instantiate, Node, Prefab } from "cc";
import { networkConfig } from "../../../configs/network";
import NetDiagnosticsView from "../../features/map-world/NetDiagnosticsView";

/**
 * 网络诊断层（#767：同步延迟测量基线 —— 先有数字，再决定砍哪一段）
 *
 * 量四个客户端侧数字，服务端每轮广播的收件数 / 字节数 / stringify 耗时在
 * realtime.service 的「广播统计」日志里（`REALTIME_STATS_INTERVAL_MS`）：
 *
 * - **RTT**：应用层 `ping` → `pong` 的本地往返（RealtimeClient 接线，见 pingSentAt）；
 * - **players 帧龄**：距最近一次收到互见帧过了多久（长时间不动 = 广播停了）；
 * - **monsterAi 帧龄**：距最近一次收到怪物帧过了多久；
 * - **插值落后**：#769 之后插值不再是「追上目标点」，而是「按服务端时间回放快照」——
 *   所以这里量的是渲染位置离**最新已知位置**还有多远（正常 ≈ 一个渲染延迟的位移）。
 *   一直偏大 = 渲染延迟 / 缓冲深度与广播间隔不匹配；一直是 0 = 快照根本不更新（帧没到）。
 *
 * ## 边界（issue 的硬边界）
 *
 * - **默认关**（`networkConfig.diagnostics.enabled`，configs 常量，不走服务端快照）：
 *   关 = 不建节点、不起定时器、所有 `note*` 是空操作 —— 零开销；
 * - 开着也**不改任何同步行为**：只读「帧到没到、追没追上」，不碰上报节拍与插值系数；
 * - 诊断文本是排查工具，**不进正式 HUD** —— 发布前必须确认开关是 false
 *   （client 单测有断言守着默认值）。
 *
 * ## 样式唯一真相（#2284）
 *
 * 文本节点的坐标 / 字号 / 行高 / 字色 / 文本框烘在 `ui/features/map-world/NetDiagnostics.prefab`，
 * 由 Game 场景在 start 注入；本类只实例化 + 缺件 fail-fast，运行时只写**动态**诊断字符串
 * （`summary()` 随帧变），不再 `new Node` / `addComponent` / 写静态几何与颜色（#2213 硬规则）。
 */
export default class NetDiagnostics {
  /** 总开关（configs/network.diagnostics.enabled；只读一次，运行期不改） */
  static readonly enabled: boolean = networkConfig.diagnostics.enabled === true;

  /** RTT 采样窗口：取最近 10 次的平均（单次抖动没有意义） */
  private static readonly RTT_SAMPLES = 10;
  private static readonly rttSamples: number[] = [];
  /** 最近一帧到达的本地时刻（0 = 还没收到过；帧龄按 Date.now() - 它算） */
  private static playersFrameAt = 0;
  private static monsterAiFrameAt = 0;
  /** 互见插值的最大落后距离（px；OtherPlayerManager.tick 每帧报一次全场最大值） */
  private static interpolationPx = 0;

  /** 诊断文本 prefab（Game 场景注入；缺注入 mount 时 fail-fast） */
  private static prefab: Prefab | null = null;
  /** 诊断文本节点实例（mount 建一次；enabled=false 时恒 null，不占任何内存） */
  private static hudNode: Node | null = null;
  /** 诊断文本视图（从实例现取，缺件 fail-fast） */
  private static hudView: NetDiagnosticsView | null = null;
  /** 文本刷新节流（每 0.5s 重写一次，不必每帧） */
  private static hudTimer = 0;

  /** 由 Game 场景在 start 注入（缺注入 / 缺件 fail-fast，不留手拼兜底） */
  static setPrefab(prefab: Prefab | null): void {
    this.prefab = prefab;
    // 换注入源时旧实例作废：下一次 mount 用新来源重建（节点随场景走，不必在这里 destroy）
    this.hudNode = null;
    this.hudView = null;
  }

  /** 记一次 RTT 采样（RealtimeClient 在收到 pong 时调；关着时是空操作） */
  static noteRtt(ms: number): void {
    if (!this.enabled) return;
    this.rttSamples.push(ms);
    if (this.rttSamples.length > this.RTT_SAMPLES) this.rttSamples.shift();
  }

  /** 记一次帧到达（kind = 帧类型；CombatChannel 的分发口调） */
  static noteFrame(kind: "players" | "monster-ai"): void {
    if (!this.enabled) return;
    if (kind === "players") this.playersFrameAt = Date.now();
    else this.monsterAiFrameAt = Date.now();
  }

  /** 记一次插值落后距离（px；OtherPlayerManager.tick 每帧报全场最大值） */
  static noteInterpolation(px: number): void {
    if (!this.enabled) return;
    this.interpolationPx = px;
  }

  /** 一行诊断文本（诊断关着时返回空串） */
  static summary(): string {
    if (!this.enabled) return "";
    const now = Date.now();
    const rtt = this.rttSamples.length
      ? `${Math.round(this.rttSamples.reduce((sum, item) => sum + item, 0) / this.rttSamples.length)}ms`
      : "—";
    const age = (at: number) => (at === 0 ? "—" : `${now - at}ms`);
    return `RTT ${rtt} | players 帧龄 ${age(this.playersFrameAt)} | monsterAi 帧龄 ${age(this.monsterAiFrameAt)} | 插值落后 ${Math.round(this.interpolationPx)}px`;
  }

  /**
   * 挂诊断文本（Game.start 调一次；关着时**什么都不建** —— 这就是「默认零开销」的守门）
   *
   * 坐标 / 字号 / 行高 / 字色全在 prefab，这里只 instantiate + 缺件 fail-fast，
   * 再写一次动态文本；不拦点击（诊断不该改变交互）。
   */
  static mount(parent: Node): void {
    if (!this.enabled || this.hudNode) return;
    const prefab = this.prefab;
    if (!prefab) throw new Error("[net-diagnostics] NetDiagnostics.prefab 未注入（Game.scene 未绑定），缺件 fail-fast");
    const node = instantiate(prefab) as Node;
    const view = node.getComponent(NetDiagnosticsView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[net-diagnostics] NetDiagnosticsView 或 labelNode 引用不全，缺件 fail-fast");
    }
    parent.addChild(node);
    view.setText(this.summary());
    this.hudNode = node;
    this.hudView = view;
  }

  /** 每帧驱动（Game.update 调；内部按 0.5s 节流重写文本；关着时第一行就返回） */
  static tick(deltaTime: number): void {
    if (!this.enabled || !this.hudView) return;
    this.hudTimer += deltaTime;
    if (this.hudTimer < 0.5) return;
    this.hudTimer = 0;
    this.hudView.setText(this.summary());
  }

  /** 场景销毁时摘掉节点引用（Game.onDestroy 调；节点本身随场景走） */
  static unmount(): void {
    this.hudNode = null;
    this.hudView = null;
    this.hudTimer = 0;
  }
}
