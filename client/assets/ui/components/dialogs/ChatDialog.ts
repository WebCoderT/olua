import { Button, EditBox, Graphics, instantiate, isValid, Label, Node, Prefab, ScrollView, Size, UITransform, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import type { ChatPeer } from "../../core/ChatStore";
import ChatStore from "../../core/ChatStore";
import ChatBubbles from "../../core/ChatBubbles";
import UiHelper from "../../helpers/UiHelper";
import RealtimeClient, { RealtimeStatus } from "../../utils/net/RealtimeClient";
import CombatChannel from "../../utils/net/CombatChannel";
import type { ChatChannel, ChatEntry } from "../../utils/net/CombatChannel";
import { buttonStyle, chatBoxPrefab, chatMessageRowPrefab } from "../../../configs/hudLayout";
import { T } from "../../../configs/tokens";
import { getRelationColor, chatTexts as texts } from "../../../configs/social";
import { clearChildren } from "../../utils/node/NodeTree";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";
import BaseDialog, { createListEmpty } from "./dialog-kit";
import { paintTabStrip } from "./tab-kit";
import TabItem from "./TabItem";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { paintTonePlate } from "../common/ToneButton";

/** 聊天弹窗的四个页签（与协议频道同名，切换零映射） */
type ChatTab = ChatChannel;

/** 页签顺序（prefab 里的 TabWorld/TabMap/TabGuild/TabPrivate 与 chatTexts.tabs 一一对应） */
const TABS: ChatTab[] = ["world", "map", "guild", "private"];

/**
 * 聊天窗几何（#1887 自 configs/layout/dialogs/social.ts 的 chatDialogLayout 内联）
 *
 * 动态内容（ScrollView / EditBox / 私聊选人行）运行时建、按配置摆（#1416 拍板的手拼口径
 * 仍在役），几何必须跟着代码走；配色走 tokens 直取。文案住 configs/social.ts 的 chatTexts
 * （与 ChatBubbles 共用帮会前缀 / 私聊箭头模板）。窗体静态件（底板 / 分隔线 / 页签 /
 * 输入行底板）在 ChatBox.prefab，尺寸以 prefab 序列化为准，这里只留重画要吃的字段。
 */
const layout = {
  /** 稿 14-chat `.chat{width:356px;height:302px}`（左下常驻窗，无开关/无遮罩/无关闭壳） */
  name: "chat_box",
  /**
   * 页签（四个：世界 / 同图 / 帮会 / 私聊；贴窗顶左侧一格排开）
   *
   * 稿 `.chat-tabs{display:flex;gap:5px}` + `button{height:22px;padding:0 9px;font-size:11px}`：
   * 选中 = 金渐变底 + `text-on-gold` 字，未选中 = 半透明黑底 + `line-2` 描边 + `text-3` 字。
   * **#2163 起页签是 `TabsAnchor` 下的四颗 `TabItem`**（单选器：两态底色 / 字色 / 圆角 / 字号
   * 全是 `TabItem` 的 @property，尺寸与位置是节点自己 —— 视觉一律以 prefab 为准），
   * 这里只剩**频道菜单**（ChannelMenu 的四个选项）在借这套配色重画，故不再有 columns。
   */
  tabs: {
    /** 频道菜单行的半宽/半高基准（菜单每项 142×22，`sizes` 由调用点按 `channelMenu.size` 覆盖） */
    size: new Size(44, 22),
    radius: T.radius.r2,
    /** 稿是 `linear-gradient(180deg,gold-4,gold-3)`：平涂取中间档 gold-3，文字用深色 */
    activeFill: T.gold[3],
    activeText: T.text.onGold,
    idleFill: T.surface.sunken,
    idleText: T.text[3],
    idleBorder: T.line[2],
    fontSize: T.fontSize.f11,
  },
  /** 消息列表（窗体主体，稿 `.msgs` 354×193 中心 y −8） */
  list: { name: "chat_message_list", position: new Vec2(0, -8), size: new Size(354, 193) },
  /**
   * 消息行：时间戳 + 发送者名（按关系上色）+ 正文
   *
   * 稿 `.msg` 是**纯文字行**（没有行底板）：`[19:58] [世界] 铁头: 收 40 级武器`。
   * 行底板与描边透明（行是 ChatMessageRow.prefab 实例，不画底），文字色单独给 `text`。
   */
  row: {
    /** 稿 `.msg`：330×17（列表 354 宽各让 12 内距），行高 17 + 间距 4 */
    size: new Size(330, 17),
    /** 空态行高（#1115 批次 3 收编组件内联的 32） */
    emptyHeight: 32,
    fill: T.overlay.transparent,
    border: T.overlay.transparent,
    radius: 6,
    nameFontSize: T.fontSize.f11,
    textFontSize: T.fontSize.f11,
    metaColor: T.text[3],
  },
  /**
   * 输入行（贴窗底；私聊有对象时旁边多一枚「返回」）
   *
   * 稿 `.chat-in{padding:8px 12px 10px}`：底板重画（Graphics 绘制指令不序列化）只吃配色，
   * 位置与尺寸都在 prefab 节点上；EditBox 按这里的 position/size 现建（背景态多，不进 prefab）。
   * 输入条 26 高必须配小字号（f11）—— 默认 24 号字的字形就 24 高，会顶出框（#477）。
   */
  inputRow: {
    /** 当前频道 chip（稿 `.chat-in .chip`：26 高、`line-2` 边） */
    chip: { fill: T.surface.input, border: T.line[2], radius: T.radius.r1 },
    input: {
      position: new Vec2(-14, -127),
      size: new Vec2(215, 26),
      fontSize: T.fontSize.f11,
      /** 稿 `.chat-in .input`：rgba(0,0,0,.42) 沉底 + `line-2` 发丝线 */
      fill: T.surface.input,
      border: T.line[2],
      radius: T.radius.r2,
    },
    /** 发送键（稿 `.btn--gold`：金渐变底 + 深字，min-width 56） */
    send: {
      fill: T.gold[3],
      fillTop: T.gold[4],
      border: T.gold[5],
    },
  },
  /** 私聊选人页：一行说明 + 候选列表（聊天记录里出现过的 + 附近的人） */
  /** 频道菜单（prefab 静态件 ChannelMenu；选中态用页签同一套重画，未选中行透明） */
  channelMenu: { size: new Size(142, 22) },
  privatePick: {
    hint: { position: new Vec2(0, 84), size: new Size(320, 18) },
    list: { name: "chat_private_pick_list", position: new Vec2(0, -10), size: new Size(320, 170) },
  },
  /**
   * 选人行的行内几何（行高 / 底色 / 描边复用上面的 row，只是名字列不同）：
   * 选人行只有「名字 + 一枚按钮」，名字列按消息行的窄列摆会几乎贴到行左缘，
   * 且 120 宽装不下最长 12 字的角色名 —— 这里把名字列居中放宽到 220，按钮挪到行尾
   */
  pickRow: {
    nameX: -47,
    nameSize: new Size(220, 18),
    buttonX: 121,
  },
  /** 小字 */
  titleColor: T.gold[4],
  titleFontSize: 12,
};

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
 * 聊天窗（#395：世界 / 同图 / 帮会 / 私聊；#469 起为常驻左下角小窗）
 *
 * ## 窗体与元素内容全部来自 prefab（#1416）
 * ChatBox.prefab 承载整扇窗的静态外观：底板 / 分隔线 / 四个页签 / 频道 chip /
 * 输入框底板 / 发送 / 返回按钮（默认隐藏）；消息行是独立的 ChatMessageRow.prefab，
 * 每条消息实例化一份填文字。代码只做三件事：接线（点击 / 输入）、按配置重画
 * 裸 Graphics 的底板（绘制指令不序列化，配色只能运行时给）、填动态内容。
 * ScrollView 与 EditBox 保持代码建（行数动态 / 背景态多，见 issue #1416）。
 *
 * ## 常驻窗不进弹窗清单
 * 挂到 UI 层但不登记弹窗：#1408 的「ESC 关掉最上层弹窗」与
 * 点击置顶都是弹窗语义，聊天是常驻 HUD（#469 拍板），两者都不适用——
 * ESC 永远不该把聊天关掉。
 *
 * ## 数据从哪来
 * 全部来自 `ChatStore`（服务端帧的唯一落点）：这里不发请求、不存消息，
 * 打开时把存量画出来、订阅 `onChange` 增量重画当前页。**回显即成功**——
 * 自己发的消息也走服务端帧回来，发送侧不清空输入框的条件是「帧发出去了」
 * （`sendChat` 返回 false = 通道未连接，输入原样保留让玩家重试）。
 *
 * ## 私聊为什么有「选人」一态
 * 私聊必须有收件人，而收件人没法凭空打字选中（角色名不唯一）。候选来自两个
 * 天然的地方：**聊过的**（ChatStore 聚出来的会话列表）与**附近的人**（互见帧内存态）。
 * 选中后进入会话视图（消息过滤到这一个人 + 输入框指向他），「返回」回到选人页。
 *
 * ## 气泡联动
 * 窗打开时挂起屏幕气泡（ChatBubbles.setSuppressed）：同一条消息既在窗里
 * 又在角落冒泡是纯干扰。关闭时恢复，并把当前页标为已读。
 */
export default class ChatDialog extends BaseDialog {
  /** 当前页签 */
  private tab: ChatTab = "world";
  /** 私聊会话对象（null = 选人页） */
  private privatePeer: ChatPeer | null = null;
  /** 页签（TabsAnchor 下四颗，各挂 `TabItem` —— 单选器的四项；两态样式与文案全在 prefab） */
  private tabItems = new Map<ChatTab, TabItem>();
  /** 输入框（发送后按发送结果清空） */
  private input: Node | null = null;
  /** 频道 chip 的文字与返回按钮节点（prefab 静态件，运行时只改文字与显隐） */
  private chipLabel: Label | null = null;
  private backButton: Node | null = null;
  /** 频道 chip 的节点（菜单开合与 chip/back 槽位互换要用） */
  private chipNode: Node | null = null;
  /** 频道菜单浮层（prefab 静态件 ChannelMenu，默认隐藏；运行时只接线与画选中态） */
  private channelMenu: Node | null = null;
  /** MessageAnchor 相对窗中心的偏移（prefab 为准；动态内容的坐标减它） */
  private anchorOffset: Vec2 = new Vec2();
  /** ChatStore 订阅（打开期间有效；关闭时退订） */
  private unsubscribe: (() => void) | null = null;
  /**
   * 聊天窗场景实例（#2162：`Game.scene` 里 `game_ui/chat_box`，ChatBox.prefab 的常驻实例）
   *
   * 以前是 `instantiate(ChatBox.prefab)` 运行时生成 —— 编辑器里看不见、版式只能改 prefab。
   * 现在场景里就摆着一份，本类**收养**它：静态件全来自 prefab，代码只接线与填内容；
   * 开/关 = 切 `active`（不再销毁重建），所以接线只在收养那次做一遍。
   */
  private chatNode: Node | null;
  /** 消息行 prefab（时间戳 + 发送者 + 正文三列，#1416） */
  private messageRowPrefab: Prefab | null;

  constructor(chatNode: Node | null, messageRowPrefab: Prefab | null = null) {
    super();
    this.chatNode = chatNode;
    this.messageRowPrefab = messageRowPrefab;
    // 场景里那份实例在编辑器/预览里是激活的（要能看见、能摆位）；真跑起来默认关着，
    // 等组合根 openChatBox 或玩家按 Enter 才亮 —— 与旧实现「没打开就没有这扇窗」一致
    if (chatNode && isValid(chatNode)) chatNode.active = false;
  }

  /**
   * 打开/关闭聊天窗（#469 起为常驻左下角小窗）
   *
   * @param auto **自动开**（进游戏 / 引导走完时组合根调）：只开不关，且**不推进引导** ——
   *   「别一个人玩」那一步要的是玩家自己点开聊天，程序代开不算学会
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
    // 引导（#402）：「别一个人玩」那一步就是「打开过聊天」—— 同样只在真打开之后发；
    // 自动开窗（auto）不算（见上）
    if (!auto) GuideStore.notify(GUIDE_EVENT.OPEN_CHAT);
    this.dialog!.active = true;
    // 挂起气泡 + 订阅变化：窗开着的时候，新消息直接上屏当前页（并刷新页签角标）
    ChatBubbles.setSuppressed(true);
    this.unsubscribe = ChatStore.onChange(() => {
      this.refreshTabCaptions();
      this.renderMessages();
    });
    this.select(this.tab);
  }

  /**
   * 收养场景实例（#2162）：把它当这扇窗的根，接线 + 建动态容器
   *
   * 接线只做这一次 —— 之后开/关只切 `active`，所以页签 / 输入行的点击回调不会重复绑。
   * 动态内容（消息列表 / 选人页）仍每帧重画（`render` 前 `clearChildren`），与旧实现一致。
   *
   * @returns 收养成功（场景字段没绑 / 节点已销毁时 false，调用方直接 no-op）
   */
  private adopt(): boolean {
    const node = this.chatNode;
    if (!node || !isValid(node)) {
      console.warn("[chat] 场景节点未注入：请确认 Game 场景的 chatBoxNode 字段已绑定");
      return false;
    }
    this.dialog = node;
    // 常驻窗默认关着（编辑器里它是激活的，跑起来才按开/关切 active）
    node.active = false;
    // 窗体整体拦截指针：聊天窗底下是可点地的世界，盖住的区域不该再把点击漏给寻路
    blockClickThrough(node);
    // 常驻窗走 addToUILayer（不进弹窗清单）：ESC 关顶窗与点击置顶都是弹窗语义（见类注释）
    LayerManager.addToUILayer(node);
    this.createTabs();
    this.createInputRow();
    // 动态内容挂 prefab 的 MessageAnchor（稿 .msgs 中心 y −8）：子内容坐标 =
    // 原相对窗中心的坐标 − 锚点位置（偏移读节点实况，配置改锚点不用改这里），重画前 clearChildren
    const anchor = node.getChildByName(chatBoxPrefab.nodes.messageAnchor);
    this.anchorOffset = anchor ? new Vec2(anchor.position.x, anchor.position.y) : new Vec2();
    this.body = UiHelper.createGroupNode(`${layout.name}_body`, new Vec2());
    (anchor ?? node).addChild(this.body);
    if (!anchor) console.warn("[chat] prefab 缺节点: MessageAnchor（动态内容挂到窗根的兜底分组上）");
    return true;
  }

  /** 关闭窗（不销毁：常驻实例只切 active；订阅退掉、气泡恢复） */
  close() {
    this.onClose();
    if (this.dialog && isValid(this.dialog)) this.dialog.active = false;
    // 根节点留着给下次 open，只清当场状态（页签 / 输入框等静态件的引用不能清，见 reset）
    this.reset();
  }

  /** 关闭窗（订阅退掉、气泡恢复；节点留着，开/关只切 active） */
  protected onClose() {
    this.closeChannelMenu();
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    // 关窗即清输入（旧实现是销毁重建才丢的文本，这里显式清一次）
    const editBox = this.input?.getComponent(EditBox);
    if (editBox) editBox.string = "";
    ChatBubbles.setSuppressed(false);
  }

  /** 重贴左下角：停靠位在 prefab 根节点上（#1361 prefab 为准），无需再按配置重贴 —— 开小窗时 no-op */
  refreshDock() {
    /* 停靠位随 prefab；保留空实现以兼容开小窗流程的调用点 */
  }

  //#region 页签（prefab 静态件，接线 + 选中态重画）

  /**
   * 接四个页签（TabsAnchor 下的四颗 `TabItem`，即单选器的四项）
   *
   * **样式、选中/未选中两态、文案全在 prefab**（`TabItem` 的配色 @property + Label 的静态串，
   * #1422 组件库口径）；代码只做三件逻辑事：绑点击、切互斥选中（`paintTabs`）、私聊未读后缀。
   */
  private createTabs() {
    const dialog = this.dialog;
    if (!dialog) return;
    const anchor = dialog.getChildByName(chatBoxPrefab.nodes.tabsAnchor);
    if (!anchor) {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.tabsAnchor}`);
      return;
    }
    TABS.forEach((tab, index) => {
      const node = anchor.getChildByName(chatBoxPrefab.nodes.tabs[index]);
      const item = node?.getComponent(TabItem) ?? null;
      if (!node || !item) {
        console.warn(`[chat] prefab 缺页签或缺 TabItem 组件: ${chatBoxPrefab.nodes.tabs[index]}`);
        return;
      }
      // TabItem.onTap 内部 blockClickThrough（静态审计认这里的调用点）；点击音照旧由这里绑
      item.onTap(() => this.select(tab));
      SoundManager.bindClick(node);
      this.tabItems.set(tab, item);
    });
    this.paintTabs();
  }

  /** 切换页签（清空内容区重画；切走 = 该页已读） */
  private select(tab: ChatTab) {
    this.tab = tab;
    ChatStore.markRead(tab);
    this.privatePeer = null; // 换页回到该页的初始态（私聊 = 选人页）
    this.closeChannelMenu();
    this.paintTabs();
    this.refreshTabCaptions();
    this.paintChip();
    this.render();
  }

  /** 重画选中态（单选：只当前页签选中，其余取消；两态底/字色由 `TabItem.prefab` 决定） */
  private paintTabs() {
    TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
  }

  /** 页签角标（只有私聊有未读数；世界 / 同图 / 帮会靠屏幕气泡提醒） */
  private refreshTabCaptions() {
    const tab: ChatTab = "private";
    const item = this.tabItems.get(tab);
    if (!item) return;
    const unread = ChatStore.unreadOf("private");
    const base = texts.tabs[TABS.indexOf(tab)];
    // 有未读才加「·N」后缀；0 未读还原成 prefab 里那份静态文案（同一个串）
    item.setText(unread > 0 ? `${base}·${unread}` : base);
  }

  //#endregion

  //#region 输入行（prefab 静态件：chip / 输入框底板 / 发送 / 返回）

  /** 接输入行：chip 文字与循环切换、EditBox（动态）、发送 / 返回接线；底板按配置重画 */
  private createInputRow() {
    const dialog = this.dialog;
    if (!dialog) return;
    const row = layout.inputRow;

    // 频道 chip：底板重画（Graphics 绘制指令不序列化）+ 文字引用 + 点击循环切频道
    const chip = dialog.getChildByName(chatBoxPrefab.nodes.chip);
    if (chip) {
      const graphics = chip.getComponent(Graphics);
      const chipSize = chip.getComponent(UITransform)!.contentSize;
      if (graphics) GameUiHelper.drawGlassPlate(graphics, chipSize, row.chip.radius, row.chip.border, row.chip.fill);
      const label = chip.getChildByName(chatBoxPrefab.labelNode)?.getComponent(Label) ?? null;
      if (label) {
        UiHelper.applyDefaultFont(label);
        this.chipLabel = label;
      }
      this.chipNode = chip;
      chip.on(Node.EventType.TOUCH_END, () => {
        // 稿 `.chan-menu`：点 chip 弹频道菜单（不再循环切换——四项都在菜单里点名）
        if (this.channelMenu && isValid(this.channelMenu)) this.closeChannelMenu();
        else this.openChannelMenu();
      }, this);
      SoundManager.bindClick(chip);
      blockClickThrough(chip);
    } else {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.chip}`);
    }

    // 输入框：EditBox 动态建（背景态多，不进 prefab）；底板（InputFrame）尺寸已序列化，重画配色
    const frame = dialog.getChildByName(chatBoxPrefab.nodes.inputFrame);
    if (frame) {
      const field = row.input;
      const frameSize = frame.getComponent(UITransform)!.contentSize;
      const graphics = frame.getComponent(Graphics);
      if (graphics) GameUiHelper.drawGlassPlate(graphics, frameSize, field.radius, field.border, field.fill);
      this.input = UiHelper.createInputBox("chat_input", "", field.position, field.size, false, field.fontSize);
      dialog.addChild(this.input);
    } else {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.inputFrame}`);
    }

    // 发送键：金渐变底板重画 + 接线
    const send = dialog.getChildByName(chatBoxPrefab.nodes.sendButton);
    if (send) {
      const sendSize = send.getComponent(UITransform)!.contentSize;
      const graphics = send.getComponent(Graphics);
      if (graphics) {
        paintTonePlate(
          graphics,
          sendSize,
          { fill: row.send.fill, fillTop: row.send.fillTop, border: row.send.border, fillTopRatio: 0.55 },
          buttonStyle.radius,
          buttonStyle.borderWidth,
        );
      }
      const label = send.getChildByName(chatBoxPrefab.labelNode)?.getComponent(Label) ?? null;
      if (label) UiHelper.applyDefaultFont(label);
      send.addComponent(Button).transition = Button.Transition.SCALE;
      send.on(Node.EventType.TOUCH_END, () => this.send(), this);
      SoundManager.bindClick(send);
      blockClickThrough(send);
    } else {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.sendButton}`);
    }

    // 返回键（私聊会话态显示）：默认隐藏，显隐在 renderMessages 控制
    const back = dialog.getChildByName(chatBoxPrefab.nodes.backButton);
    if (back) {
      const backSize = back.getComponent(UITransform)!.contentSize;
      const graphics = back.getComponent(Graphics);
      if (graphics) {
        paintTonePlate(
          graphics,
          backSize,
          { fill: T.surface[3], fillTop: T.surface[4], border: T.line[2], fillTopRatio: 0.55 },
          buttonStyle.radius,
          buttonStyle.borderWidth,
        );
      }
      const label = back.getChildByName(chatBoxPrefab.labelNode)?.getComponent(Label) ?? null;
      if (label) UiHelper.applyDefaultFont(label);
      back.on(Node.EventType.TOUCH_END, () => {
        this.privatePeer = null;
        this.render();
      }, this);
      SoundManager.bindClick(back);
      blockClickThrough(back);
      this.backButton = back;
      back.active = false;
    } else {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.backButton}`);
    }
  }

  /** 当前频道 chip 文字（select 时刷新） */
  private paintChip() {
    if (!this.chipLabel) return;
    const index = Math.max(0, TABS.indexOf(this.tab));
    this.chipLabel.string = `${texts.tabs[index]} ▾`;
  }

  /**
   * 频道菜单浮层（稿 `.chan-menu`：静态件在 ChatBox.prefab 的 ChannelMenu，默认隐藏；
   * 底板与选项文字都在 prefab，运行时只接线点击与重画选中态 —— 位置与尺寸随 prefab）
   */
  private openChannelMenu() {
    if (!this.dialog || this.channelMenu) return;
    const menu = this.dialog.getChildByName(chatBoxPrefab.nodes.channelMenu);
    if (!menu) {
      console.warn(`[chat] prefab 缺节点: ${chatBoxPrefab.nodes.channelMenu}`);
      return;
    }
    const nodes = new Map<ChatTab, Node>();
    const labels = new Map<ChatTab, Node>();
    TABS.forEach((tab, index) => {
      const option = menu.getChildByName(chatBoxPrefab.nodes.channelOptions[index]);
      if (!option) return;
      const labelNode = option.getChildByName(chatBoxPrefab.labelNode);
      if (labelNode) UiHelper.applyDefaultFont(labelNode.getComponent(Label)!);
      option.on(Node.EventType.TOUCH_END, () => this.select(tab), this);
      SoundManager.bindClick(option);
      blockClickThrough(option);
      nodes.set(tab, option);
      labels.set(tab, labelNode ?? null);
    });
    // 选中态与页签同一套重画（tab-kit）：菜单里未选中行透明，只有当前频道画金底
    paintTabStrip(nodes, labels, TABS, this.tab, {
      ...layout.tabs,
      y: 0,
      sizes: TABS.map(() => layout.channelMenu.size),
      idleFill: T.overlay.transparent,
      idleBorder: T.overlay.transparent,
    });
    menu.active = true;
    this.channelMenu = menu;
  }

  private closeChannelMenu() {
    if (this.channelMenu && isValid(this.channelMenu)) this.channelMenu.active = false;
    this.channelMenu = null;
  }

  //#endregion

  //#region 渲染

  /** 按当前状态重画内容区（世界 / 帮会 = 消息列表；私聊 = 选人页或会话） */
  private render() {
    const body = this.body;
    if (!body || !isValid(body)) return;
    clearChildren(body);
    if (this.tab === "private" && !this.privatePeer) {
      this.renderPrivatePick();
      return;
    }
    this.renderMessages();
  }

  /** 消息列表（世界 / 帮会 = 全部；私聊 = 只看当前对象） */
  private renderMessages() {
    const body = this.body;
    if (!body || !isValid(body) || this.tab === "private" && !this.privatePeer) return;
    clearChildren(body);
    if (this.backButton) this.backButton.active = this.tab === "private" && !!this.privatePeer;
    if (this.input) {
      const placeholder = this.tab === "private" && this.privatePeer
        ? texts.inputPrivate.split("{name}").join(this.privatePeer.username)
        : texts[INPUT_PLACEHOLDER[this.tab as Exclude<ChatTab, "private">]];
      const editBox = this.input.getComponent(EditBox);
      if (editBox) editBox.placeholder = placeholder;
    }
    // chip ↔ back 同槽位互换：会话态盖住 chip（新窗 356 放不下第二颗脚部键）
    if (this.chipNode) this.chipNode.active = !(this.tab === "private" && this.privatePeer);
    const all = this.tab === "private" && this.privatePeer
      ? ChatStore.conversationWith(this.privatePeer.roleId)
      : ChatStore.list(this.tab);
    // 列表挂 MessageAnchor 下的 body：坐标 = 原相对窗中心 − 锚点偏移（prefab 实况）
    const list = GameUiHelper.createScrollView(layout.list.name, new Vec2(layout.list.position.x - this.anchorOffset.x, layout.list.position.y - this.anchorOffset.y), layout.list.size);
    body.addChild(list);
    const content = list.getComponent(ScrollView)?.content;
    if (!content) return;
    if (all.length === 0) {
      // 私聊会话页不能复用选人页的 privateEmpty（那句是「先点选人挑一个对象」，
      // 这里对象已经挑好了 —— #495）
      const emptyText = this.tab === "private" && this.privatePeer ? texts.privateChatEmpty : texts[`${this.tab}Empty` as const];
      content.addChild(this.createEmptyLabel(emptyText));
    } else {
      all.forEach((entry) => content.addChild(this.createMessageRow(entry)));
    }
  }

  /** 消息行：prefab 实例（ChatMessageRow）+ 填时间戳 / 发送者（按关系上色）/ 正文 */
  private createMessageRow(entry: ChatEntry) {
    if (!this.messageRowPrefab) {
      // prefab 未注入（场景字段没绑）：退化为空节点，避免整窗挂掉
      console.warn("[chat] messageRowPrefab 未注入：请在 Game 场景绑定 ChatMessageRow.prefab");
      return UiHelper.createNode(`chat_msg_${entry.ts}_${entry.from.roleId}`, new Vec2(), layout.row.size);
    }
    const row = layout.row;
    const node = instantiate(this.messageRowPrefab) as Node;
    node.name = `chat_msg_${entry.ts}_${entry.from.roleId}`;
    let name = entry.from.username;
    if (entry.from.guildName) name = texts.guildPrefix.split("{guild}").join(entry.from.guildName) + name;
    if (entry.channel === "private" && entry.to) name += texts.privateTo.split("{name}").join(entry.to.username);
    // 关系色：优先 OtherPlayerManager 的缓存（判定唯一入口是 resolveRelation，这里只读缓存）
    const relation = OtherPlayerManager.relationOfAccount(entry.from.accountId);
    const timeLabel = node.getChildByName(chatMessageRowPrefab.nodes.time)?.getComponent(Label);
    const nameLabel = node.getChildByName(chatMessageRowPrefab.nodes.name)?.getComponent(Label);
    const textLabel = node.getChildByName(chatMessageRowPrefab.nodes.text)?.getComponent(Label);
    if (timeLabel) timeLabel.string = formatClock(entry.ts);
    if (nameLabel) {
      nameLabel.string = name;
      nameLabel.color = relation ? getRelationColor(relation) : row.metaColor;
    }
    if (textLabel) textLabel.string = entry.text;
    return node;
  }

  /** 私聊选人页：聊过的 + 附近的人（按 roleId 去重；没有 roleId 的候选没法精确私聊，不列） */
  private renderPrivatePick() {
    const body = this.body;
    if (!body) return;
    // 坐标 = 原相对窗中心 − MessageAnchor 偏移（prefab 实况）
    body.addChild(
      UiHelper.createLabel(
        "chat_pick_hint",
        texts.pickHint,
        layout.titleColor,
        layout.titleFontSize,
        new Vec2(layout.privatePick.hint.position.x - this.anchorOffset.x, layout.privatePick.hint.position.y - this.anchorOffset.y),
        layout.privatePick.hint.size,
      ),
    );
    const candidates = new Map<string, ChatPeer>();
    for (const peer of ChatStore.privatePeers()) candidates.set(peer.roleId, peer);
    for (const player of OtherPlayerManager.nearby()) {
      if (!player.roleId || candidates.has(player.roleId)) continue;
      candidates.set(player.roleId, { accountId: player.accountId, roleId: player.roleId, username: player.name });
    }
    const list = GameUiHelper.createScrollView(layout.privatePick.list.name, new Vec2(layout.privatePick.list.position.x - this.anchorOffset.x, layout.privatePick.list.position.y - this.anchorOffset.y), layout.privatePick.list.size);
    body.addChild(list);
    const content = list.getComponent(ScrollView)?.content;
    if (!content) return;
    if (candidates.size === 0) {
      content.addChild(this.createEmptyLabel(texts.pickEmpty));
      return;
    }
    for (const peer of candidates.values()) {
      const row = layout.row;
      const node = UiHelper.createNode(`chat_pick_row_${peer.roleId}`, new Vec2(), row.size);
      // 行底板按配置画（与消息行同一口径：两色透明时跳过）
      if (row.fill.a > 0 || row.border.a > 0) {
        const graphics = node.addComponent(Graphics);
        UiHelper.paintRoundedPanel(graphics, row.size, row.radius, row.fill.a > 0 ? row.fill : null, row.border);
      }
      // 名字列用 pickRow（比消息行的名字列宽一倍：行里只有名字 + 按钮，名字给足才不被裁）
      const pickRow = layout.pickRow;
      node.addChild(
        UiHelper.createLabel(
          `chat_pick_name_${peer.roleId}`,
          peer.username,
          OtherPlayerManager.relationOfAccount(peer.accountId)
            ? getRelationColor(OtherPlayerManager.relationOfAccount(peer.accountId)!)
            : row.metaColor,
          row.nameFontSize,
          new Vec2(pickRow.nameX, 0),
          pickRow.nameSize,
          Label.HorizontalAlign.LEFT,
        ),
      );
      const chatButton = GameUiHelper.createSmallButtion(`chat_pick_open_${peer.roleId}`, texts.privateChat, new Vec2(pickRow.buttonX, 0));
      chatButton.on(Node.EventType.TOUCH_END, () => {
        this.privatePeer = peer;
        this.render();
      }, this);
      node.addChild(chatButton);
      content.addChild(node);
    }
  }

  //#endregion

  //#region 公共零件

  private createEmptyLabel(text: string) {
    return createListEmpty("chat_empty", text, { color: layout.row.metaColor, fontSize: layout.row.textFontSize, width: layout.row.size.width, height: layout.row.emptyHeight });
  }

  //#endregion

  /**
   * 发送：通道在线就发帧；**成功与否以服务端回显为准**——发出去了才清输入框，
   * 被服务端拒（限频 / 空消息）时 error 帧的提示由 RealtimeClient 的错误出口弹，
   * 输入原样保留让玩家改完重试。
   */
  private send() {
    const text = (this.input?.getComponent(EditBox)?.string ?? "").trim();
    if (!text) return;
    if (RealtimeClient.status !== RealtimeStatus.Connected) {
      GameUiHelper.createErrorTipText(texts.disconnectedTip);
      return;
    }
    const toRoleId = this.tab === "private" ? this.privatePeer?.roleId : undefined;
    if (CombatChannel.sendChat(this.tab, text, toRoleId)) {
      const editBox = this.input?.getComponent(EditBox);
      if (editBox) editBox.string = "";
    }
  }

  /** 释放当场状态（关闭后）；页签 / 输入框等静态件的节点引用留着 —— 常驻实例下次 open 还要用 */
  protected reset() {
    this.tab = "world";
    this.privatePeer = null;
    this.channelMenu = null;
  }
}
