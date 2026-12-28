import { _decorator, Button, Component, EventKeyboard, Input, input, isValid, KeyCode, Label, Node, Prefab, UITransform } from "cc";
import { mountPrefab, placeNode, frontNode } from "../../helpers/parts/dialog-primitives";
import { npcs } from "../../../configs/game-config";
import { getText } from "../../../configs/texts";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { paginateDialog } from "../../utils/dialog/npc-dialog-pages";
import { blockClickThrough } from "../../utils/input/UiHit";
import { isTextEditing } from "../../utils/input/TextInputState";
import SoundManager from "../../core/SoundManager";
import LayerManager from "../../core/LayerManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import CombatChannel from "../../utils/net/CombatChannel";
import ToneButton from "../common/ToneButton";

const { ccclass } = _decorator;

/** 每页最多字符数（#1863 内联，原 npcDialogLayout.maxChars：正文 20px / 1560 宽，约两到三行） */
const PAGE_MAX_CHARS = 130;
/** 每页最多物理行数（含手动换行） */
const PAGE_MAX_LINES = 3;
/** 进度点最多显示几枚（超过就只亮前几枚，不增加 prefab 节点） */
const PAGE_MAX_DOTS = 6;
/** prefab 实例没有 UITransform 时的贴底兜底高（#1863 内联，原 npcDialogLayout.size.height） */
const PREFAB_HEIGHT_FALLBACK = 324;

/**
 * 通用 NPC 对话框节点名契约（#1881 自 configs/layout/dialogs/npcDialog.ts 迁入，文件已删）
 *
 * 视觉稿：design/olua-ui/screens/24-npc-dialog.html
 * 面板本体是 **prefab**（client/assets/ui/prefabs/NpcDialog.prefab），由 Game 场景静态注入（#1348），
 * `NpcDialog.ts` 挂在 prefab 根节点，运行时实例的方法负责文案 / 翻页 / 按钮；
 * 这里只放运行时代码必须知道的节点名契约 —— 改版式请直接改 prefab，
 * 别回到组件里用代码拼节点。
 */
export const npcDialogLayout = {
  /** prefab 里的固定层级前缀（组件拼路径用，不在组件里散写资源样式路径字面量） */
  paths: {
    header: "Header/",
    body: "Body/",
    footer: "Footer/",
    actions: "Footer/Actions/",
  },
  /** prefab 节点名：组件靠这些名字取引用，重命名节点要同步这里 */
  nodes: {
    name: "Name",
    meta: "Meta",
    portraitGlyph: "PortraitGlyph",
    hint: "Hint",
    text: "Text",
    page: "PageLabel",
    dots: "Dots",
    keyHint: "KeyHint",
    /** Header 右上角的 ×（不是底部那个「关闭」，两个都在） */
    closeIcon: "CloseButton",
  },
  /**
   * Footer/Actions 的两颗按钮（都烘在 prefab 里，运行时只切 active / 绑事件）
   *
   * 节点名沿用了 #1337 的历史命名（NextButton），别按名字猜语义。
   * 关闭按钮文案烘在 `NextButton/NextButtonLabel`；打开副本按钮是 PrimaryButton
   * 嵌套实例（ToneButton），文案同样烘在 prefab 内。
   */
  buttons: {
    close: { node: "NextButton", label: "NextButtonLabel" },
    openDungeon: { node: "OpenDungeonButton" },
  },
};

/** 动态文案 key（固定文案全部烘进 prefab，这里只留随数据变化的模板与兜底） */
export const npcDialogTexts = {
  empty: "npc_dialog_empty",
  unknownNpc: "npc_dialog_unknown",
  meta: "npc_dialog_meta",
};

/**
 * 通用 NPC 对话框（#1337 起源；#1841 配了功能的 NPC 不再进这里；#1843 收敛为纯对话）
 *
 * 面板本体是 `ui/prefabs/NpcDialog.prefab`，根节点挂本组件（`@ccclass("NpcDialog")`）；
 * prefab 由 Game 场景的 `Game.npcDialogPrefab` 静态注入（#1348，不再走 resources.load）。
 *
 * ## 只承接关闭 + openDungeon 的进本入口
 *
 * 普通对话只做两件事：翻页 / 关闭（Header ×、Footer「关闭」、ESC 由 LayerManager 统一处理）。
 * `openDungeon` 功能的 NPC 也进这里（#1841 的唯一例外）：Footer/Actions 多显一颗
 * 「打开副本」按钮，点它发 `dungeonEnter` 帧，服务端判门槛后回 `dungeonEnterResult`
 * 并推 `world` 帧进副本战斗。
 *
 * 静态门面（`open` / `close` / `setPrefab` / `clear`）保留给 `Game` 与 `QuestTalk`，
 * 实例负责绑定 prefab 里的按钮、渲染动态文案与翻页。节点名集中在 npcDialogLayout；
 * 同名节点不存在时只警告，不让整块 UI 崩掉。
 */
@ccclass("NpcDialog")
export default class NpcDialog extends Component {
  private static node: Node | null = null;
  private static view: NpcDialog | null = null;
  private static prefab: Prefab | null = null;

  /** 打开（或刷新）对话框：没配对话文案就静默跳过；除 openDungeon 外配了功能的 NPC 不进这里 */
  static open(npcId: string, dialog: string): void {
    const npc = npcs.get(npcId);
    const feature = npc?.feature ?? "";
    // #1841：配了功能的 NPC 直开对应弹窗；openDungeon 例外 —— 它要靠这个对话框承载「打开副本」按钮
    if (feature && feature !== "openDungeon") return;
    const dungeonId = feature === "openDungeon" ? (npc?.dungeonId ?? "") : "";
    if (feature === "openDungeon" && !dungeonId) {
      console.warn(`[npc-dialog] NPC ${npcId} 配了 openDungeon 但没配置副本 id`);
      return;
    }
    if (!feature && (!dialog || dialog.trim().length === 0)) return;

    if (NpcDialog.node && isValid(NpcDialog.node) && NpcDialog.node.active && NpcDialog.view) {
      NpcDialog.view.show(npcId, dialog, dungeonId);
      frontNode(NpcDialog.node);
      return;
    }
    NpcDialog.node = null;
    NpcDialog.view = null;
    if (!NpcDialog.prefab) {
      console.warn("[npc-dialog] prefab 未注入：请确认 Game 场景的 npcDialogPrefab 字段已绑定");
      return;
    }
    const node = NpcDialog.mount(NpcDialog.prefab);
    const view = node.getComponent(NpcDialog);
    if (!view) {
      console.warn("[npc-dialog] prefab 根节点未挂 NpcDialog 组件");
      node.destroy();
      NpcDialog.node = null;
      return;
    }
    NpcDialog.node = node;
    NpcDialog.view = view;
    view.show(npcId, dialog, dungeonId);
  }

  /** 由 Game 场景在 start 时把 prefab 注入进来（#1348：静态引用，不走 resources.load） */
  static setPrefab(prefab: Prefab | null): void {
    NpcDialog.prefab = prefab;
  }

  static close(): void {
    if (NpcDialog.node && isValid(NpcDialog.node)) NpcDialog.node.destroy();
    NpcDialog.node = null;
    NpcDialog.view = null;
  }

  /** 场景销毁时可主动清引用（节点销毁监听里也会自清） */
  static clear(): void {
    NpcDialog.close();
  }

  private static mount(prefab: Prefab): Node {
    const node = mountPrefab(prefab);
    const transform = node.getComponent(UITransform);
    const height = transform ? transform.contentSize.height : PREFAB_HEIGHT_FALLBACK;
    // UILayer 以屏幕中心为原点（见 LayerManager.initLayer）；面板锚点 0.5/0.5，
    // 因此 y = -设计半屏 + 面板半高，正好贴底边。宽度沿用 prefab，代码不覆写。
    placeNode(node, 0, -designResolution.height / 2 + height / 2, 0);
    // 登记进弹窗清单（#1408）：参与「ESC 关最上层弹窗」的排序（不再自己监听 ESC，
    // 与其它弹窗同一条关闭路径 —— 有更上层弹窗开着时先关那个，再按一次才轮到对话条）
    LayerManager.addDialogToUILayer(node);
    blockClickThrough(node);
    return node;
  }

  // —— 实例状态（挂在 prefab 根节点的组件）——

  private npcId = "";
  private dungeonId = "";
  private pages: string[] = [];
  private pageIndex = 0;

  protected onLoad(): void {
    const nodes = npcDialogLayout.nodes;
    // 两个关闭入口：右上角 ×（Header/CloseButton）与底部「关闭」（Footer/Actions/NextButton）
    this.bindButton(npcDialogLayout.paths.header + nodes.closeIcon, () => NpcDialog.close());
    this.bindButton(npcDialogLayout.paths.actions + npcDialogLayout.buttons.close.node, () => NpcDialog.close());

    // 「打开副本」按钮是 PrimaryButton 嵌套实例（ToneButton），点击只发一次进本请求
    const openDungeon = this.node.getChildByPath(
      npcDialogLayout.paths.actions + npcDialogLayout.buttons.openDungeon.node,
    );
    if (openDungeon) {
      const tone = openDungeon.getComponent(ToneButton);
      if (tone) tone.onTap(() => this.enterDungeon(), this);
      else console.warn(`[npc-dialog] 打开副本按钮缺 ToneButton 组件：${openDungeon.name}`);
    }

    const textNode = this.node.getChildByName(nodes.text);
    if (textNode) {
      // 正文整块可点翻页：它自己也要占住鼠标通道，否则这一下会穿透到底下的世界/HUD
      blockClickThrough(textNode);
      textNode.on(Node.EventType.TOUCH_END, () => this.advance(), this);
    }
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }

  protected onDestroy(): void {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    this.pages = [];
    // close() 与 ESC/× 等外部销毁（LayerManager.closeTopDialog 不走 close()）都会经过这里，
    // 翻页状态与静态引用不会残留到下一次对话
    if (NpcDialog.view === this) NpcDialog.view = null;
    if (NpcDialog.node === this.node) NpcDialog.node = null;
  }

  /** 填入这次对话的数据并渲染（静态门面可重复调用以刷新 talk 带回的文案） */
  public show(npcId: string, dialog: string, dungeonId: string): void {
    this.npcId = npcId;
    this.dungeonId = dungeonId;
    this.pages = paginateDialog(dialog, {
      maxChars: PAGE_MAX_CHARS,
      maxLines: PAGE_MAX_LINES,
      emptyText: getText(npcDialogTexts.empty),
    });
    this.pageIndex = 0;
    this.render();
  }

  /** `path` 是相对根节点的完整路径（`Header/…` / `Footer/Actions/…`），不接受裸节点名 */
  private bindButton(path: string, handler: () => void): void {
    const target = this.node.getChildByPath(path);
    if (!target) {
      console.warn(`[npc-dialog] 关闭入口缺失：${path}`);
      return;
    }
    SoundManager.bindClick(target);
    const button = target.getComponent(Button);
    if (button) target.on(Button.EventType.CLICK, handler, this);
  }

  private enterDungeon(): void {
    if (!this.dungeonId) return;
    if (!CombatChannel.sendDungeonEnter(this.dungeonId)) {
      GameUiHelper.createTip("dungeon_enter_offline_tip");
    }
  }

  /** 全局键盘按下：ENTER 翻页。ESC 关窗归 LayerManager.closeTopDialog（#1408），这里不再抢 */
  private onKeyDown(event: EventKeyboard): void {
    // 输入框编辑时让路（#2041）：回车是「发送聊天」，不能顺手翻 NPC 对话
    if (isTextEditing()) return;
    if (event.keyCode === KeyCode.ENTER) this.advance();
  }

  private advance(): void {
    if (this.pageIndex + 1 < this.pages.length) {
      this.pageIndex += 1;
      this.render();
    } else {
      NpcDialog.close();
    }
  }

  private render(): void {
    if (!isValid(this.node) || !this.node.active) return;
    const nodes = npcDialogLayout.nodes;
    // NPC 名字取客户端快照（服务端 npcs 表整表下发），没配过名字时用统一兜底文案
    const npc = npcs.get(this.npcId);
    const label = npc?.label || getText(npcDialogTexts.unknownNpc);
    this.setString(npcDialogLayout.paths.header + nodes.name, label);
    this.setString(npcDialogLayout.paths.header + nodes.meta, getText(npcDialogTexts.meta, { id: this.npcId }));
    this.setString(npcDialogLayout.paths.header + nodes.portraitGlyph, label.slice(0, 1));
    this.setString(npcDialogLayout.paths.body + nodes.text, this.pages[this.pageIndex] || "");
    this.setString(npcDialogLayout.paths.footer + nodes.page, `${this.pageIndex + 1} / ${this.pages.length}`);

    // 只有 openDungeon 功能的 NPC 才显示「打开副本」按钮；其余对话切换 active 时不留残留
    const openDungeon = this.node.getChildByPath(
      npcDialogLayout.paths.actions + npcDialogLayout.buttons.openDungeon.node,
    );
    if (openDungeon) openDungeon.active = this.dungeonId !== "";

    const dots = this.node.getChildByPath(npcDialogLayout.paths.footer + nodes.dots);
    if (dots) {
      for (let i = 0; i < dots.children.length; i++) dots.children[i].active = i < this.pageIndex + 1 && i < PAGE_MAX_DOTS;
    }
  }

  private setString(path: string, value: string): void {
    const node = this.node.getChildByPath(path);
    if (!node) return;
    const label = node.getComponent(Label);
    if (label) label.string = value;
  }
}
