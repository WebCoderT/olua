import { mountPrefab, placeNode, frontNode } from "../../helpers/parts/dialog-primitives";
import { Button, EventKeyboard, Input, isValid, KeyCode, Label, Node, Prefab, UITransform, input } from "cc";
import { npcs } from "../../../configs/game-config";
import { getText } from "../../../configs/texts";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { paginateDialog } from "../../utils/dialog/npc-dialog-pages";
import { blockClickThrough } from "../../utils/input/UiHit";
import { isTextEditing } from "../../utils/input/TextInputState";
import SoundManager from "../../core/SoundManager";
import LayerManager from "../../core/LayerManager";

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
 * 这里只放运行时代码必须知道的节点名契约 —— 改版式请直接改 prefab，
 * 别回到组件里用代码拼节点。
 *
 * #1843：对话框**只承接关闭**（底部一颗「关闭」+ 右上角 ×），不再有任务/功能按钮槽。
 * #1863：尺寸兜底与分页数值（size / maxChars / maxLines / maxDots）已内联进本组件常量。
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
   * Footer 那颗「关闭」按钮（#1843：全弹窗唯一的功能件）
   *
   * prefab 里 `Footer/Actions` 只剩这一颗（`cc.Layout` 从右向左，单颗即最右），
   * 节点名是 #1337 的历史命名（NextButton），别按名字猜语义。
   * 文案要写到按钮的**子节点 Label** 上（`NextButton/NextButtonLabel`），
   * 写在按钮节点上是找 `cc.Label` 找不到、静默不生效（#1513 修的既存 bug）。
   */
  buttons: {
    close: { node: "NextButton", label: "NextButtonLabel" },
  },
};

/** 按钮文案 key（用 getText 取，组件里不写中文；#1881 自 configs/layout/dialogs/npcDialog.ts 迁入） */
export const npcDialogTexts = {
  empty: "npc_dialog_empty",
  intro: "npc_dialog_intro",
  unknownNpc: "npc_dialog_unknown",
  /** 底部那颗「关闭」（#1843：弹窗唯一的功能件） */
  close: "label_npc_dialog_close",
  meta: "npc_dialog_meta",
  hint: "npc_dialog_hint",
  keyHint: "npc_dialog_key_hint",
};

/**
 * 通用 NPC 对话框（#1337 起源；#1841 配了功能的 NPC 不再进这里；#1843 收敛为纯对话）
 *
 * 面板本体是 `ui/prefabs/NpcDialog.prefab`（代码资产，正常入库；改版式在 Cocos 编辑器里改），
 * 由 Game 场景的 `Game.npcDialogPrefab` 静态注入（#1348，不再走 resources.load）。
 *
 * ## 只承接关闭（#1843 用户口径）
 *
 * 弹窗**不承接任何功能**：没有动作槽、没有任务按钮、没有「打开」。
 * 两个关闭入口（Header 右上角 × 与 Footer 底部「关闭」）走同一条 `close()`，
 * ESC 也照旧由 LayerManager 的「关最上层弹窗」统一处理（#1408）。
 * 翻页不占按钮位：点正文或 Enter（`Header/Hint` 已写提示）。
 *
 * 本类只负责四件事：拿到实例 → 贴到屏幕底边 → 填文案/翻页 → 绑两个关闭入口。
 * 节点名集中在本文件导出的 npcDialogLayout；同名节点不存在时只警告，不让整块 UI 崩掉。
 */
export default class NpcDialog {
  private static node: Node | null = null;
  private static npcId = "";
  private static prefab: Prefab | null = null;
  private static pages: string[] = [];
  private static pageIndex = 0;

  /** 打开（或刷新）对话框：没配对话文案就静默跳过；配了点击功能的 NPC 永远不进这里（#1841） */
  static open(npcId: string, dialog: string): void {
    if (npcs.get(npcId)?.feature) return;
    if (!dialog || dialog.trim().length === 0) return;
    NpcDialog.npcId = npcId;

    NpcDialog.pages = paginateDialog(dialog, {
      maxChars: PAGE_MAX_CHARS,
      maxLines: PAGE_MAX_LINES,
      emptyText: getText(npcDialogTexts.empty),
    });
    NpcDialog.pageIndex = 0;

    if (NpcDialog.node && isValid(NpcDialog.node) && NpcDialog.node.active) {
      NpcDialog.render();
      frontNode(NpcDialog.node);
      return;
    }
    NpcDialog.node = null;
    if (!NpcDialog.prefab) {
      console.warn("[npc-dialog] prefab 未注入：请确认 Game 场景的 npcDialogPrefab 字段已绑定");
      return;
    }
    NpcDialog.node = NpcDialog.mount(NpcDialog.prefab);
    NpcDialog.render();
  }

  /** 由 Game 场景在 start 时把 prefab 注入进来（#1348：静态引用，不走 resources.load） */
  static setPrefab(prefab: Prefab | null): void {
    NpcDialog.prefab = prefab;
  }

  static close(): void {
    if (NpcDialog.node && isValid(NpcDialog.node)) NpcDialog.node.destroy();
    NpcDialog.node = null;
    NpcDialog.pages = [];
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

    const nodes = npcDialogLayout.nodes;
    // 两个关闭入口：右上角 ×（Header/CloseButton）与底部「关闭」（Footer/Actions/NextButton）
    NpcDialog.bindButton(node, npcDialogLayout.paths.header + nodes.closeIcon, () => NpcDialog.close());
    NpcDialog.bindButton(node, npcDialogLayout.paths.actions + npcDialogLayout.buttons.close.node, () => NpcDialog.close());

    const textNode = node.getChildByName(nodes.text);
    if (textNode) {
      // 正文整块可点翻页：它自己也要占住鼠标通道，否则这一下会穿透到底下的世界/HUD
      blockClickThrough(textNode);
      textNode.on(Node.EventType.TOUCH_END, () => NpcDialog.advance(), NpcDialog);
    }
    node.once(Node.EventType.NODE_DESTROYED, () => {
      input.off(Input.EventType.KEY_DOWN, NpcDialog.onKeyDown, NpcDialog);
      // 状态清理由销毁钩子统一兜底：close() 与 ESC/× 等外部销毁（LayerManager.closeTopDialog
      // 不走 close()）都会经过这里，翻页状态不会残留到下一次对话
      NpcDialog.pages = [];
      if (NpcDialog.node === node) NpcDialog.node = null;
    });
    input.on(Input.EventType.KEY_DOWN, NpcDialog.onKeyDown, NpcDialog);
    return node;
  }

  /** `path` 是相对根节点的完整路径（`Header/…` / `Footer/Actions/…`），不接受裸节点名 */
  private static bindButton(root: Node, path: string, handler: () => void): void {
    const target = root.getChildByPath(path);
    if (!target) {
      console.warn(`[npc-dialog] 关闭入口缺失：${path}`);
      return;
    }
    SoundManager.bindClick(target);
    const button = target.getComponent(Button);
    if (button) target.on(Button.EventType.CLICK, handler, NpcDialog);
  }

  /** 全局键盘按下：ENTER 翻页。ESC 关窗归 LayerManager.closeTopDialog（#1408），这里不再抢 */
  private static onKeyDown(event: EventKeyboard): void {
    // 输入框编辑时让路（#2041）：回车是「发送聊天」，不能顺手翻 NPC 对话
    if (isTextEditing()) return;
    if (event.keyCode === KeyCode.ENTER) NpcDialog.advance();
  }

  private static advance(): void {
    if (NpcDialog.pageIndex + 1 < NpcDialog.pages.length) {
      NpcDialog.pageIndex += 1;
      NpcDialog.render();
    } else {
      NpcDialog.close();
    }
  }

  private static render(): void {
    const root = NpcDialog.node;
    if (!root || !isValid(root) || !root.active) return;
    const nodes = npcDialogLayout.nodes;
    // NPC 名字取客户端快照（服务端 npcs 表整表下发），没配过名字时用统一兜底文案
    const label = (npcs.get(NpcDialog.npcId) && npcs.get(NpcDialog.npcId)!.label) || getText(npcDialogTexts.unknownNpc);
    NpcDialog.setString(root, npcDialogLayout.paths.header + nodes.name, label);
    NpcDialog.setString(root, npcDialogLayout.paths.header + nodes.meta, getText(npcDialogTexts.meta, { id: NpcDialog.npcId }));
    NpcDialog.setString(root, npcDialogLayout.paths.header + nodes.portraitGlyph, label.slice(0, 1));
    NpcDialog.setString(root, npcDialogLayout.paths.header + nodes.hint, getText(npcDialogTexts.hint));
    NpcDialog.setString(root, npcDialogLayout.paths.body + nodes.text, NpcDialog.pages[NpcDialog.pageIndex] || "");
    NpcDialog.setString(root, npcDialogLayout.paths.footer + nodes.page, `${NpcDialog.pageIndex + 1} / ${NpcDialog.pages.length}`);
    // 底部「关闭」文案写在按钮的子 Label 上（写按钮节点上是找 cc.Label 找不到，静默不生效）
    const close = npcDialogLayout.buttons.close;
    NpcDialog.setString(root, npcDialogLayout.paths.actions + close.node + "/" + close.label, getText(npcDialogTexts.close));

    const dots = root.getChildByPath(npcDialogLayout.paths.footer + nodes.dots);
    if (dots) {
      for (let i = 0; i < dots.children.length; i++) dots.children[i].active = i < NpcDialog.pageIndex + 1 && i < PAGE_MAX_DOTS;
    }
  }

  private static setString(root: Node, path: string, value: string): void {
    const node = root.getChildByPath(path);
    if (!node) return;
    const label = node.getComponent(Label);
    if (label) label.string = value;
  }
}
