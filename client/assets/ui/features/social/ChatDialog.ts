import { _decorator, Component, EditBox, isValid, Label, Node, Prefab, ScrollView } from "cc";
import LayerManager from "../../core/LayerManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import ChatStore from "../../core/ChatStore";
import ChatBubbles from "../../core/ChatBubbles";
import RealtimeClient, { RealtimeStatus } from "../../utils/net/RealtimeClient";
import CombatChannel from "../../utils/net/CombatChannel";
import type { ChatChannel, ChatEntry } from "../../utils/net/CombatChannel";
import { chatMessageRowPrefab } from "../../../configs/hudLayout";
import { T } from "../../../configs/tokens";
import { getRelationColor, chatTexts as texts } from "../../../configs/social";
import { clearChildren } from "../../utils/node/NodeTree";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";
import { mountPrefab, tintLabel } from "../../helpers/parts/dialog-primitives";
import { blockClickThrough } from "../../utils/input/UiHit";
import { trackTextInput } from "../../utils/input/TextInputState";
import SoundManager from "../../core/SoundManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import { InputField } from "../base/InputField";

const { ccclass, property } = _decorator;

/**
 * 聊天窗当前接通的频道：只做「世界」（`world`，全服在场者可见）
 *
 * 服务端 `CHAT_CHANNELS` 的其余三个频道（`map` 同图 / `guild` 帮会在线 / `private` 私聊）
 * 本轮先放置：prefab 里没有页签 / 频道菜单 / 私聊选人页，本类也不去碰它们。
 * 接回时在 ChatBox.prefab 补回对应静态件与 @property 引用，再按频道扩展这里。
 */
const ENABLED_CHANNEL: ChatChannel = "world";

/** 消息时间戳（稿 `.msg .t`：HH:MM；服务端 ts 是毫秒时间戳，只做本地展示） */
function formatClock(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => ("0" + n).slice(-2);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 聊天窗（#395 / #469 常驻左下角小窗）
 *
 * ## 本轮口径：世界频道单频道（其他频道先放置）
 *
 * **本组件挂在 `ui/features/hud/ChatBox.prefab` 根节点上**（场景实例 `game_ui/chat_box`，
 * 由 Game 场景的 chatBoxNode 注入、BottomBar 持有并调 open）。节点引用全部由 prefab
 * 序列化在下面四个 @property 里，运行时不按节点名查找、不创建任何静态节点：
 * - `messageList`：`MessageAnchor/Body/MessageList`（UITransform + Mask + ScrollView，
 *   content = `MessageListContent`）；`privatePick` 等其他频道结构在 prefab 里隐藏放置；
 * - `inputFieldNode`：`Inputs/InputField`（lib/InputField 嵌套实例，EditBox 在其 `edit` 子节点）；
 * - `sendButton`：`Inputs/SendButton`；
 * - `messageRowPrefab`：`ChatMessageRow.prefab`（时间戳 + 发送者 + 正文三列）。
 *
 * 本类只做四件**逻辑**事：
 * 1. 接线（发送键点击）；
 * 2. 读写输入框（占位文案 = `chatTexts.inputWorld`）；
 * 3. 发送（固定发 `world` 频道；成功后清输入）；
 * 4. 添加消息（实例化 ChatMessageRow.prefab + 填数据）。
 *
 * 聊天指令（如 `#test_dungeon:<id>`）也走这里发出去的 `chat` 帧：文本照常发出，
 * 服务端 `ChatService.say()` 匹配到 `#` 指令就执行不广播。
 *
 * 没有 `Graphics` / `addComponent` / `setContentSize` / `setPosition` / 字体或颜色写入。
 *
 * ## 常驻窗不进弹窗清单
 * 挂到 UI 层但不登记弹窗：ESC 与点击置顶都是弹窗语义，聊天是常驻 HUD，两者都不适用。
 *
 * ## 数据从哪来
 * 全部来自 `ChatStore`（服务端帧的唯一落点）：打开时把存量画出来、订阅 `onChange` 增量重画。
 * **回显即成功**——自己发的消息也走服务端帧回来，发送侧清输入框的条件是「帧发出去了」。
 *
 * ## 气泡联动
 * 窗打开时挂起屏幕气泡（ChatBubbles.setSuppressed），关闭时恢复。
 */
@ccclass("ChatDialog")
export default class ChatDialog extends Component {
  /** 消息滚动区（MessageList：UITransform + Mask + ScrollView） */
  @property({ type: Node })
  public messageList: Node | null = null;

  /** 输入框实例根（Inputs/InputField，InputField 组件挂在它上面） */
  @property({ type: Node })
  public inputFieldNode: Node | null = null;

  /** 发送键（Inputs/SendButton） */
  @property({ type: Node })
  public sendButton: Node | null = null;

  /** 消息行 prefab（时间戳 + 发送者 + 正文三列；prefab 里已直接绑 ChatMessageRow.prefab） */
  @property({ type: Prefab })
  public messageRowPrefab: Prefab | null = null;

  /** 是否已完成一次接线（打开首次做；场景切换销毁后组件随节点一起重建） */
  private adopted = false;
  /** ChatStore 订阅（打开期间有效；关闭时退订） */
  private unsubscribe: (() => void) | null = null;

  /** 消息滚动组件（挂在 messageList 上） */
  private get scrollView(): ScrollView | null {
    return this.messageList?.getComponent(ScrollView) ?? null;
  }

  /** 消息行容器（ScrollView.content = MessageListContent） */
  private get messageContent(): Node | null {
    return this.scrollView?.content ?? null;
  }

  /** 输入框的 EditBox（唯一读写入口：text / placeholder） */
  private get editBox(): EditBox | null {
    const field = this.inputFieldNode?.getComponent(InputField);
    return field?.editBox ?? null;
  }

  /** 输入框文本 */
  private get inputText(): string {
    return this.editBox?.string ?? "";
  }

  /** 写输入框文本（发送成功 / 关窗清空） */
  private set inputText(value: string) {
    const editBox = this.editBox;
    if (editBox) editBox.string = value;
  }

  /** 写占位文案（世界频道固定文案，见 configs/social.chatTexts.inputWorld） */
  private setPlaceholder(value: string) {
    const editBox = this.editBox;
    if (editBox) editBox.placeholder = value;
  }

  /** 缺件判据：prefab 里四个引用都绑齐才允许开门（不半残打开） */
  public isComplete(): boolean {
    return Boolean(this.messageList && this.scrollView && this.messageContent && this.editBox && this.sendButton);
  }

  /**
   * 底部栏构造时调用：注入消息行 prefab（Game.scene 的 chatMessageRowPrefab 链路），
   * 并把场景实例先关掉（编辑器里激活是为了可见可摆位；运行时等组合根 / Enter 才开）。
   */
  bind(messageRowPrefab: Prefab | null = null) {
    if (messageRowPrefab) this.messageRowPrefab = messageRowPrefab;
    if (isValid(this.node)) this.node.active = false;
  }

  /**
   * 打开/关闭聊天窗（#469 起为常驻左下角小窗）
   *
   * @param auto 自动开（进游戏 / 引导走完）：只开不关，且不推进引导
   */
  open(auto = false) {
    if (!isValid(this.node)) return;
    // 首次打开：接线一次做完
    if (!this.adopted && !this.adopt()) return;
    if (this.node.active) {
      if (auto) return;
      this.close();
      return;
    }
    if (!auto) GuideStore.notify(GUIDE_EVENT.OPEN_CHAT);
    this.node.active = true;
    ChatBubbles.setSuppressed(true);
    ChatStore.markRead(ENABLED_CHANNEL);
    this.unsubscribe = ChatStore.onChange(() => this.renderMessages());
    this.renderMessages();
  }

  /** 接线：按 @property 取静态件，只绑事件 / 写占位，不创建 UI */
  private adopt(): boolean {
    if (!this.isComplete()) {
      console.warn("[chat] ChatBox.prefab 缺入门零件（messageList / inputFieldNode / sendButton），请检查根节点的 ChatDialog 组件引用");
      return false;
    }
    blockClickThrough(this.node);
    // 常驻窗走 addToUILayer（不进弹窗清单）：ESC 关顶窗与点击置顶都是弹窗语义
    LayerManager.addToUILayer(this.node);

    // 世界频道输入口：占位文案 + 编辑态辅助（InputField 已登记 trackTextInput，这里补 Web 端 Label 常显）
    this.setPlaceholder(texts.inputWorld);
    const editBox = this.editBox!;
    trackTextInput(editBox);
    UiHelper.keepLabelVisibleWhileEditing(editBox.node, editBox);

    const send = this.sendButton!;
    send.on(Node.EventType.TOUCH_END, () => this.send(), this);
    SoundManager.bindClick(send);
    blockClickThrough(send);
    this.adopted = true;
    return true;
  }

  /** 关闭窗（只切 active；订阅退掉、气泡恢复、输入清空） */
  close() {
    this.onClose();
    if (isValid(this.node)) this.node.active = false;
  }

  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.inputText = "";
    ChatBubbles.setSuppressed(false);
  }

  protected onDestroy() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  //#region 渲染（只切 active + 填数据）

  /** 消息列表：清空动态行 → 逐条添加世界频道消息（#2164 的「添加消息」） */
  private renderMessages() {
    const content = this.messageContent;
    if (!content || !isValid(content)) return;
    clearChildren(content);
    const all = ChatStore.list(ENABLED_CHANNEL);
    for (const entry of all) {
      content.addChild(this.createMessageRow(entry));
    }
  }

  /** 单条消息：实例化 ChatMessageRow.prefab + 填时间 / 发送者 / 正文（关系色是数据） */
  private createMessageRow(entry: ChatEntry): Node {
    if (!this.messageRowPrefab) {
      console.warn("[chat] messageRowPrefab 未绑定：请在 ChatBox.prefab 根节点的 ChatDialog 上绑 ChatMessageRow.prefab");
      throw new Error("[chat] ChatMessageRow.prefab 未注入，消息行无法创建（#2300 fail fast）");
    }
    const node = mountPrefab(this.messageRowPrefab) as Node;
    node.name = `chat_msg_${entry.ts}_${entry.from.roleId}`;
    const system = entry.from.system === true;
    let name = entry.from.username;
    // 系统播报（物品获取播报等）：发送人就是「系统」，不拼帮会前缀、不按玩家关系上色
    if (!system && entry.from.guildName) name = texts.guildPrefix.split("{guild}").join(entry.from.guildName) + name;
    if (!system && entry.channel === "private" && entry.to) name += texts.privateTo.split("{name}").join(entry.to.username);
    const relation = system ? null : OtherPlayerManager.relationOfAccount(entry.from.accountId);
    const timeLabel = node.getChildByName(chatMessageRowPrefab.nodes.time)?.getComponent(Label);
    const nameLabel = node.getChildByName(chatMessageRowPrefab.nodes.name)?.getComponent(Label);
    const textLabel = node.getChildByName(chatMessageRowPrefab.nodes.text)?.getComponent(Label);
    if (timeLabel) timeLabel.string = formatClock(entry.ts);
    if (nameLabel) {
      nameLabel.string = name;
      tintLabel(nameLabel, system ? T.gold[4] : (relation ? getRelationColor(relation) : T.text[3]));
    }
    if (textLabel) textLabel.string = entry.text;
    return node;
  }

  //#endregion

  /**
   * 发送：通道在线就发帧；**成功与否以服务端回显为准**——发出去了才清输入框。
   * 本轮固定发 `world` 频道（全服可见）。
   */
  private send() {
    const text = this.inputText.trim();
    if (!text) return;
    if (RealtimeClient.status !== RealtimeStatus.Connected) {
      GameUiHelper.createErrorTipText(texts.disconnectedTip);
      return;
    }
    if (CombatChannel.sendChat(ENABLED_CHANNEL, text)) {
      this.inputText = "";
    }
  }
}
