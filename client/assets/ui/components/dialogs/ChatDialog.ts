import { mountPrefab, tintLabel } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Prefab, ScrollView } from "cc";
import LayerManager from "../../core/LayerManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import type { ChatPeer } from "../../core/ChatStore";
import ChatStore from "../../core/ChatStore";
import ChatBubbles from "../../core/ChatBubbles";
import RealtimeClient, { RealtimeStatus } from "../../utils/net/RealtimeClient";
import CombatChannel from "../../utils/net/CombatChannel";
import type { ChatChannel, ChatEntry } from "../../utils/net/CombatChannel";
import { chatBoxPrefab, chatMessageRowPrefab } from "../../../configs/hudLayout";
import { T } from "../../../configs/tokens";
import { getRelationColor, chatTexts as texts } from "../../../configs/social";
import { clearChildren } from "../../utils/node/NodeTree";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";
import BaseDialog from "./dialog-kit";
import TabItem from "./TabItem";
import ChatInputView from "./ChatInputView";
import ChatPickRow from "./ChatPickRow";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import GameUiHelper from "../../helpers/GameUiHelper";

/** 聊天弹窗的四个页签（与协议频道同名，切换零映射） */
type ChatTab = ChatChannel;

/** 页签顺序（prefab 里的 TabWorld/TabMap/TabGuild/TabPrivate 烘死，这里只保留业务 key） */
const TABS: ChatTab[] = ["world", "map", "guild", "private"];

/** 各频道的输入框占位（private 走会话模板；其余按这里查） */
const INPUT_PLACEHOLDER: Record<Exclude<ChatTab, "private">, string> = {
  world: "inputWorld",
  map: "inputMap",
  guild: "inputGuild",
};

/** 消息时间戳（稿 `.msg .t`：HH:MM；服务端 ts 是毫秒时间戳，只做本地展示） */
function formatClock(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => ("0" + n).slice(-2);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 聊天窗（#395 / #469 常驻左下角小窗）
 *
 * ## #2164 起：本类**不碰 UI**
 *
 * 整扇窗的静态骨架（底板 / 页签 / 频道菜单 / 输入行 / 两个 ScrollView / 空态 /
 * 私聊选人行）全烘在 `ChatBox.prefab` 与 `ChatPickRow.prefab`，外观由 prefab 与
 * 组件库零件（TabItem / RoundRect / ChatInputView / ChatPickRow）负责。
 * 本类只做四件**逻辑**事：
 * 1. 接线（点击 / 输入）；
 * 2. 切换选项（上方 tab 管「看哪一路」，左下频道菜单管「发到哪一路」，两者互不联动；
 *   消息页 ↔ 私聊选人页的互斥选中由 TabItem 完成）；
 * 3. 发送（发帧 + 成功后清输入）；
 * 4. 添加消息 / 候选行（实例化行 prefab + 填数据，不清空静态骨架）。
 *
 * 没有 `Graphics` / `addComponent` / `setContentSize` / `setPosition` / 字体或颜色写入。
 *
 * ## 常驻窗不进弹窗清单
 * 挂到 UI 层但不登记弹窗：ESC 与点击置顶都是弹窗语义，聊天是常驻 HUD，两者都不适用。
 *
 * ## 数据从哪来
 * 全部来自 `ChatStore`（服务端帧的唯一落点）：打开时把存量画出来、订阅 `onChange` 增量重画当前页。
 * **回显即成功**——自己发的消息也走服务端帧回来，发送侧清输入框的条件是「帧发出去了」。
 *
 * ## 气泡联动
 * 窗打开时挂起屏幕气泡（ChatBubbles.setSuppressed），关闭时恢复，并把当前页标为已读。
 */
export default class ChatDialog extends BaseDialog {
  /** 当前查看频道（上方四颗 tab；只决定消息列表显示哪一路） */
  private tab: ChatTab = "world";
  /** 当前发送频道（左下角 chip/菜单；与查看频道彼此独立） */
  private sendTab: ChatTab = "world";
  /** 当前查看的私聊会话对象（null = 选人页） */
  private privatePeer: ChatPeer | null = null;
  /** 发送私聊时的目标；与查看会话分开，切走上方 tab 不会丢 */
  private sendPeer: ChatPeer | null = null;
  /** 页签（TabsAnchor 下四颗 TabItem，单选器） */
  private tabItems = new Map<ChatTab, TabItem>();
  /** 页签 prefab 原文案（角标 / chip 只拼数字，不再读 configs/chatTexts.tabs 这份静态中文） */
  private tabBaseTexts = new Map<ChatTab, string>();
  /** 频道菜单的四项（同样各挂 TabItem） */
  private menuItems = new Map<ChatTab, TabItem>();
  /** 输入框视图零件（只读写数据） */
  private chatInput: ChatInputView | null = null;
  /** 频道 chip 文字与返回键（切换选项时改文案 / 显隐） */
  private chipLabel: Label | null = null;
  private chipNode: Node | null = null;
  private backButton: Node | null = null;
  /** 频道菜单浮层（prefab 静态件，默认隐藏） */
  private channelMenu: Node | null = null;
  /** 内容区静态件（prefab 里全齐，TS 只切 active / 填数据） */
  private messageList: Node | null = null;
  private msgContent: Node | null = null;
  private messageEmpty: Node | null = null;
  private privatePick: Node | null = null;
  private pickContent: Node | null = null;
  private pickEmpty: Node | null = null;
  /** ChatStore 订阅（打开期间有效；关闭时退订） */
  private unsubscribe: (() => void) | null = null;
  /** 聊天窗场景实例（Game.scene 的 `game_ui/chat_box`），本类收养它 */
  private chatNode: Node | null;
  /** 消息行 prefab（时间戳 + 发送者 + 正文三列） */
  private messageRowPrefab: Prefab | null;
  /** 私聊选人行 prefab（名字 + 「私聊」键） */
  private pickRowPrefab: Prefab | null;

  constructor(chatNode: Node | null, messageRowPrefab: Prefab | null = null, pickRowPrefab: Prefab | null = null) {
    super();
    this.chatNode = chatNode;
    this.messageRowPrefab = messageRowPrefab;
    this.pickRowPrefab = pickRowPrefab;
    // 场景实例在编辑器里是激活的（能看见能摆位）；跑起来默认关着，等组合根 / Enter 才开
    if (chatNode && isValid(chatNode)) chatNode.active = false;
  }

  /**
   * 打开/关闭聊天窗（#469 起为常驻左下角小窗）
   *
   * @param auto 自动开（进游戏 / 引导走完）：只开不关，且不推进引导
   */
  open(auto = false) {
    // 首次打开（或上次场景切换后实例已销毁）：收养场景里的那份，接线一次做完
    if (!this.dialog || !isValid(this.dialog)) {
      this.dialog = null;
      if (!this.adopt()) return;
    }
    if (this.dialog!.active) {
      if (auto) return;
      this.close();
      return;
    }
    if (!auto) GuideStore.notify(GUIDE_EVENT.OPEN_CHAT);
    this.dialog!.active = true;
    ChatBubbles.setSuppressed(true);
    this.unsubscribe = ChatStore.onChange(() => {
      this.refreshTabCaptions();
      this.renderMessages();
    });
    this.select(this.tab);
  }

  /** 收养场景实例：只按 prefab 路径取节点并接线，不创建任何 UI */
  private adopt(): boolean {
    const node = this.chatNode;
    if (!node || !isValid(node)) {
      console.warn("[chat] 场景节点未注入：请确认 Game 场景的 chatBoxNode 字段已绑定");
      return false;
    }
    this.dialog = node;
    node.active = false;
    blockClickThrough(node);
    // 常驻窗走 addToUILayer（不进弹窗清单）：ESC 关顶窗与点击置顶都是弹窗语义
    LayerManager.addToUILayer(node);

    const N = chatBoxPrefab.nodes;
    const anchor = node.getChildByName(N.messageAnchor);
    const body = anchor?.getChildByName(N.body);
    if (!body) {
      console.warn(`[chat] prefab 缺静态骨架: ${N.messageAnchor}/${N.body}（#2164 起内容区不再运行时创建）`);
      return false;
    }
    this.body = body;
    this.messageList = body.getChildByName(N.messageList);
    this.msgContent = this.messageList?.getComponent(ScrollView)?.content ?? null;
    this.messageEmpty = this.messageList?.getChildByName(N.messageEmpty);
    this.privatePick = body.getChildByName(N.privatePick);
    const pickList = this.privatePick?.getChildByName(N.pickList);
    this.pickContent = pickList?.getComponent(ScrollView)?.content ?? null;
    this.pickEmpty = pickList?.getChildByName(N.pickEmpty);
    this.chatInput = node.getChildByName(N.inputFrame)?.getChildByName(N.chatInput)?.getComponent(ChatInputView) ?? null;

    this.bindTabs();
    this.bindChannelMenu();
    this.bindInputRow();
    return true;
  }

  /** 关闭窗（只切 active；订阅退掉、气泡恢复、输入清空） */
  close() {
    this.onClose();
    if (this.dialog && isValid(this.dialog)) this.dialog.active = false;
    this.reset();
  }

  protected onClose() {
    this.closeChannelMenu();
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.chatInput) this.chatInput.text = "";
    ChatBubbles.setSuppressed(false);
  }

  /** 停靠位在 prefab 根节点上，不需要重贴（兼容开小窗流程的调用点） */
  refreshDock() {
    /* no-op */
  }

  //#region 切换选项（页签 / 频道菜单）

  /** 页签接线：TabsAnchor 下的四颗 TabItem（单选器） */
  private bindTabs() {
    const anchor = this.dialog?.getChildByName(chatBoxPrefab.nodes.tabsAnchor);
    if (!anchor) {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.tabsAnchor}`);
      return;
    }
    TABS.forEach((tab, index) => {
      const path = chatBoxPrefab.nodes.tabs[index];
      const item = anchor.getChildByName(path)?.getComponent(TabItem) ?? null;
      if (!item) {
        console.warn(`[chat] prefab 缺页签或缺 TabItem: ${path}`);
        return;
      }
      this.tabBaseTexts.set(tab, item.label?.string ?? "");
      item.onTap(() => this.select(tab));
      SoundManager.bindClick(item.node);
      this.tabItems.set(tab, item);
    });
    this.paintTabs();
  }

  /** 频道菜单接线（四颗同样各挂 TabItem） */
  private bindChannelMenu() {
    const menu = this.dialog?.getChildByName(chatBoxPrefab.nodes.channelMenu);
    if (!menu) return;
    TABS.forEach((tab, index) => {
      const path = chatBoxPrefab.nodes.channelOptions[index];
      const item = menu.getChildByName(path)?.getComponent(TabItem) ?? null;
      if (!item) {
        console.warn(`[chat] prefab 缺频道菜单项或缺 TabItem: ${path}`);
        return;
      }
      item.onTap(() => {
        // 左下菜单只改发送频道，不改上方查看频道：可以在世界发、同时看帮会
        this.selectSendChannel(tab);
        this.closeChannelMenu();
      });
      SoundManager.bindClick(item.node);
      this.menuItems.set(tab, item);
    });
  }

  /** 切换查看频道：只影响上方 tab 与消息列表，不碰左下发送频道 */
  private select(tab: ChatTab) {
    this.tab = tab;
    ChatStore.markRead(tab);
    this.privatePeer = null;
    this.paintTabs();
    this.refreshTabCaptions();
    this.paintChip();
    this.render();
  }

  /** 切换发送频道：只影响左下 chip/菜单与输入占位，当前看哪一路不变 */
  private selectSendChannel(tab: ChatTab) {
    this.sendTab = tab;
    this.paintMenu();
    this.paintChip();
    this.refreshInputPlaceholder();
  }

  /** 页签互斥选中（TabItem 只按这个布尔切两态，样式全在 prefab） */
  private paintTabs() {
    TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
  }

  /** 频道菜单互斥选中（跟发送频道走，不跟上方查看频道走） */
  private paintMenu() {
    TABS.forEach((tab) => this.menuItems.get(tab)?.setActive(tab === this.sendTab));
  }

  /** 私聊未读角标（数据；其余三颗的文字是 prefab 静态件） */
  private refreshTabCaptions() {
    const item = this.tabItems.get("private");
    if (!item) return;
    const unread = ChatStore.unreadOf("private");
    const base = this.tabBaseTexts.get("private") ?? "";
    item.setText(unread > 0 ? `${base}·${unread}` : base);
  }

  private openChannelMenu() {
    if (!this.dialog || this.channelMenu) return;
    const menu = this.dialog.getChildByName(chatBoxPrefab.nodes.channelMenu);
    if (!menu) {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.channelMenu}`);
      return;
    }
    this.paintMenu();
    menu.active = true;
    this.channelMenu = menu;
  }

  private closeChannelMenu() {
    if (this.channelMenu && isValid(this.channelMenu)) this.channelMenu.active = false;
    this.channelMenu = null;
  }

  //#endregion

  //#region 接线（静态件，只绑事件）

  /** chip / 发送 / 返回 的点击接线（底板、文字、Button 组件全在 prefab） */
  private bindInputRow() {
    const dialog = this.dialog;
    if (!dialog) return;

    const chip = dialog.getChildByName(chatBoxPrefab.nodes.chip);
    if (chip) {
      this.chipNode = chip;
      this.chipLabel = chip.getChildByName(chatBoxPrefab.labelNode)?.getComponent(Label) ?? null;
      chip.on(Node.EventType.TOUCH_END, () => {
        if (this.channelMenu && isValid(this.channelMenu)) this.closeChannelMenu();
        else this.openChannelMenu();
      }, this);
      SoundManager.bindClick(chip);
      blockClickThrough(chip);
    }

    const send = dialog.getChildByName(chatBoxPrefab.nodes.sendButton);
    if (send) {
      send.on(Node.EventType.TOUCH_END, () => this.send(), this);
      SoundManager.bindClick(send);
      blockClickThrough(send);
    }

    const back = dialog.getChildByName(chatBoxPrefab.nodes.backButton);
    if (back) {
      back.on(Node.EventType.TOUCH_END, () => {
        this.privatePeer = null;
        this.render();
      }, this);
      SoundManager.bindClick(back);
      blockClickThrough(back);
      this.backButton = back;
    }
  }

  /** 左下 chip 文案：显示发送频道，和上方查看频道各管各的 */
  private paintChip() {
    if (!this.chipLabel) return;
    this.chipLabel.string = `${this.tabBaseTexts.get(this.sendTab) ?? ""} ▾`;
  }

  //#endregion

  //#region 渲染（只切 active + 填数据）

  /** 消息页 ↔ 私聊选人页：只切静态容器的 active */
  private render() {
    if (!this.body || !isValid(this.body)) return;
    const pick = this.tab === "private" && !this.privatePeer;
    if (this.privatePick) this.privatePick.active = pick;
    if (this.messageList) this.messageList.active = !pick;
    if (pick) this.renderPrivatePick();
    else this.renderMessages();
  }

  /** 消息列表：清空动态行 → 填占位 / 逐条添加消息（#2164 的「添加消息」） */
  private renderMessages() {
    if (!this.msgContent || !isValid(this.msgContent)) return;
    clearChildren(this.msgContent);
    if (this.backButton) this.backButton.active = this.tab === "private" && !!this.privatePeer;
    if (this.chipNode) this.chipNode.active = !(this.tab === "private" && this.privatePeer);
    // 占位提示跟发送频道走：看帮会、发世界时提示的仍是「对全世界说…」
    this.refreshInputPlaceholder();
    const all = this.tab === "private" && this.privatePeer
      ? ChatStore.conversationWith(this.privatePeer.roleId)
      : ChatStore.list(this.tab);
    if (all.length === 0) {
      const emptyText = this.tab === "private" && this.privatePeer ? texts.privateChatEmpty : texts[`${this.tab}Empty` as const];
      this.showEmpty(this.messageEmpty, emptyText);
      return;
    }
    this.hideEmpty(this.messageEmpty);
    all.forEach((entry) => this.msgContent!.addChild(this.createMessageRow(entry)));
  }

  /** 输入占位只跟发送频道走：看帮会、发世界时提示也应是世界 */
  private refreshInputPlaceholder() {
    if (!this.chatInput) return;
    if (this.sendTab === "private") {
      const name = this.sendPeer?.username;
      this.chatInput.setPlaceholder(name ? texts.inputPrivate.split("{name}").join(name) : texts.inputPrivateNoPeer);
      return;
    }
    this.chatInput.setPlaceholder(texts[INPUT_PLACEHOLDER[this.sendTab as Exclude<ChatTab, "private">]]);
  }

  /** 单条消息：实例化 ChatMessageRow.prefab + 填时间 / 发送者 / 正文（关系色是数据） */
  private createMessageRow(entry: ChatEntry): Node {
    if (!this.messageRowPrefab) {
      console.warn("[chat] messageRowPrefab 未注入：请在 Game 场景绑定 ChatMessageRow.prefab");
      throw new Error("[chat] ChatMessageRow.prefab 未注入，消息行无法创建（#2300 fail fast）");
    }
    const node = mountPrefab(this.messageRowPrefab) as Node;
    node.name = `chat_msg_${entry.ts}_${entry.from.roleId}`;
    let name = entry.from.username;
    if (entry.from.guildName) name = texts.guildPrefix.split("{guild}").join(entry.from.guildName) + name;
    if (entry.channel === "private" && entry.to) name += texts.privateTo.split("{name}").join(entry.to.username);
    const relation = OtherPlayerManager.relationOfAccount(entry.from.accountId);
    const timeLabel = node.getChildByName(chatMessageRowPrefab.nodes.time)?.getComponent(Label);
    const nameLabel = node.getChildByName(chatMessageRowPrefab.nodes.name)?.getComponent(Label);
    const textLabel = node.getChildByName(chatMessageRowPrefab.nodes.text)?.getComponent(Label);
    if (timeLabel) timeLabel.string = formatClock(entry.ts);
    if (nameLabel) {
      nameLabel.string = name;
      tintLabel(nameLabel, relation ? getRelationColor(relation) : T.text[3]);
    }
    if (textLabel) textLabel.string = entry.text;
    return node;
  }

  /** 私聊选人页：候选来自聊过的 + 附近的人，逐行实例化 ChatPickRow.prefab */
  private renderPrivatePick() {
    if (!this.pickContent || !isValid(this.pickContent)) return;
    clearChildren(this.pickContent);
    const candidates = new Map<string, ChatPeer>();
    for (const peer of ChatStore.privatePeers()) candidates.set(peer.roleId, peer);
    for (const player of OtherPlayerManager.nearby()) {
      if (!player.roleId || candidates.has(player.roleId)) continue;
      candidates.set(player.roleId, { accountId: player.accountId, roleId: player.roleId, username: player.name });
    }
    if (candidates.size === 0) {
      this.showEmpty(this.pickEmpty, texts.pickEmpty);
      return;
    }
    this.hideEmpty(this.pickEmpty);
    if (!this.pickRowPrefab) {
      console.warn("[chat] chatPickRowPrefab 未注入：请在 Game 场景绑定 ChatPickRow.prefab");
      return;
    }
    for (const peer of candidates.values()) {
      const node = mountPrefab(this.pickRowPrefab) as Node;
      const row = node.getComponent(ChatPickRow);
      if (!row) continue;
      row.setName(peer.username);
      row.onPick(() => {
        this.privatePeer = peer;
        this.sendPeer = peer; // 选中的会话同时作为私聊发送目标；切走查看频道也不会丢
        this.refreshInputPlaceholder();
        this.render();
      }, this);
      this.pickContent!.addChild(node);
    }
  }

  /** 空态：只切 prefab 静态节点的 active 与文案（不创建节点） */
  private showEmpty(node: Node | null, text: string) {
    if (!node) return;
    const label = node.getComponent(Label);
    if (label) label.string = text;
    node.active = true;
  }

  private hideEmpty(node: Node | null) {
    if (node) node.active = false;
  }

  //#endregion

  /**
   * 发送：通道在线就发帧；**成功与否以服务端回显为准**——发出去了才清输入框。
   * 发送频道取左下菜单选中的 `sendTab`，与上方正在看的 `tab` 无关。
   */
  private send() {
    const text = (this.chatInput?.text ?? "").trim();
    if (!text) return;
    if (RealtimeClient.status !== RealtimeStatus.Connected) {
      GameUiHelper.createErrorTipText(texts.disconnectedTip);
      return;
    }
    if (this.sendTab === "private" && !this.sendPeer) {
      GameUiHelper.createErrorTipText(texts.inputPrivateNoPeer);
      return;
    }
    const toRoleId = this.sendTab === "private" ? this.sendPeer!.roleId : undefined;
    if (CombatChannel.sendChat(this.sendTab, text, toRoleId) && this.chatInput) {
      this.chatInput.text = "";
    }
  }

  /** 释放当场状态；静态件引用留着（常驻实例下次 open 还要用） */
  protected reset() {
    this.tabBaseTexts.clear();
    this.tab = "world";
    this.sendTab = "world";
    this.privatePeer = null;
    this.sendPeer = null;
    this.channelMenu = null;
  }
}
