import { instantiate, Node, Prefab } from "cc";
import { chatTexts as texts } from "../../configs/social";
import ChatBubble from "../features/hud/ChatBubble";
import type { ChatEntry } from "../utils/net/CombatChannel";
import { hideStaticPreview } from "../utils/node/NodeTree";
import LayerManager from "./LayerManager";

/** 每条气泡的停留毫秒（到了自己消失；新消息来了重置计时） */
const LIFETIME_MS = 6000;

/**
 * 聊天气泡（#395：弹窗关着时，新消息在屏幕左上角冒一下）
 *
 * ## 存在的理由
 * 聊天面板不可能一直开着（盖住半屏），但「世界有人说话」得让玩家知道——
 * 气泡就是那个「知道」：最近一条消息的文字在左上角停几秒，自己消失。
 * 玩家想细看再点聊天按钮开面板。
 *
 * ## prefab 化（#2229 / #2213）
 * 气泡的底板两态、边框、正文 Label、截断口径全烘在 `ChatBubble.prefab`；
 * `ChatBubbleStack.prefab` 是 Game 层的 Vertical Layout 容器，位置 / 间距 / 最大数量烘死。
 * 本类只做编排：组合根注入两份 prefab 后，`show()` 实例化一枚气泡、写动态文案、
 * 交给 Layout 排布；没有 `createNode` / `Graphics` / 几何写入。
 * 气泡数量上限读 stack prefab 里的静态样例槽位数（不再在 TS 里另写一份数字）。
 *
 * 每条一个 `setTimeout` 自毁——**不依赖弹窗存在**，订阅仍走 `ChatStore` 的消息出口，
 * 由 Game 组合根接线；弹窗打开时挂起（suppress）。
 * 与其他管理器（OtherPlayerManager 等）同款纪律：`reset()` 由组合根在切场景时调用。
 */
export default class ChatBubbles {
  /** Game 层里的 Layout 容器实例（由 stackPrefab 实例化，reset 时销毁） */
  private static stack: Node | null = null;
  /** 一枚气泡的 prefab（由 Game 组合根注入） */
  private static bubblePrefab: Prefab | null = null;
  /** 编辑器里烘死的槽位数（= stack prefab 的静态样例数） */
  private static maxCount = 0;
  /** 当前的气泡节点（新的在数组头，旧的往后挪；超量的直接销毁） */
  private static nodes: Node[] = [];
  /** 节点 → 自毁计时器（成对销毁，不留孤儿计时器） */
  private static timers = new Map<Node, ReturnType<typeof setTimeout>>();
  /** 弹窗打开期间挂起（打开时置 true；消息只上屏、不冒泡） */
  private static suppressed = false;

  /** Game.start 注入两份 prefab；缺注入 fail-fast，不退回手拼 */
  static setPrefab(stackPrefab: Prefab | null, bubblePrefab: Prefab | null): void {
    this.reset();
    if (!stackPrefab || !bubblePrefab) {
      throw new Error("[chat-bubbles] ChatBubbleStack / ChatBubble prefab 未注入");
    }
    const stack = instantiate(stackPrefab);
    hideStaticPreview(stack);
    const maxCount = stack.children.filter((child) => child.name.includes("_static_")).length;
    if (maxCount <= 0) {
      stack.destroy();
      throw new Error("[chat-bubbles] ChatBubbleStack.prefab 缺静态样例槽位");
    }
    LayerManager.addToGameLayer(stack);
    this.stack = stack;
    this.bubblePrefab = bubblePrefab;
    this.maxCount = maxCount;
  }

  /** 弹窗开合时由 ChatDialog 调用（打开 = 挂起，关闭 = 恢复） */
  static setSuppressed(value: boolean): void {
    this.suppressed = value;
  }

  /** 接收一条消息（Game 组合根把 ChatStore 的消息出口接进来） */
  static show(entry: ChatEntry): void {
    // 系统播报走跑马灯 + 聊天框消息行，不冒「系统」玩家气泡
    if (entry.from.system === true) return;
    if (this.suppressed || !this.stack || !this.bubblePrefab) return;
    this.clearOldest(this.maxCount - 1);
    const node = instantiate(this.bubblePrefab);
    const bubble = node.getComponent(ChatBubble);
    if (!bubble || !bubble.isComplete()) {
      node.destroy();
      throw new Error("[chat-bubbles] ChatBubble @property 引用不全");
    }
    bubble.setPrivate(entry.channel === "private");
    bubble.apply(this.caption(entry));
    this.stack.addChild(node);
    this.nodes.unshift(node);
    this.timers.set(node, setTimeout(() => this.remove(node), LIFETIME_MS));
  }

  /** 切场景清场（Game.destroy 调用） */
  static reset(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const node of this.nodes) if (node.isValid) node.destroy();
    this.nodes = [];
    if (this.stack && this.stack.isValid) this.stack.destroy();
    this.stack = null;
    this.bubblePrefab = null;
    this.maxCount = 0;
    this.suppressed = false;
  }

  //#region 内部

  /** 气泡文案：与面板行同口径（帮会前缀 / 私聊箭头）；截断交给 prefab 的 Label */
  private static caption(entry: ChatEntry): string {
    let name = entry.from.username;
    if (entry.from.guildName) name = texts.guildPrefix.split("{guild}").join(entry.from.guildName) + name;
    if (entry.channel === "private" && entry.to) name += texts.privateTo.split("{name}").join(entry.to.username);
    return `${name}：${entry.text}`;
  }

  /** 挤掉最旧的 n 条（含它们的计时器） */
  private static clearOldest(keep: number): void {
    while (this.nodes.length > keep) {
      const node = this.nodes.pop();
      if (node) this.remove(node);
    }
  }

  private static remove(node: Node): void {
    this.nodes = this.nodes.filter((item) => item !== node);
    const timer = this.timers.get(node);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(node);
    }
    if (node.isValid) node.destroy();
  }

  //#endregion
}
