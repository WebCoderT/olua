import {
  Button,
  EventKeyboard,
  Input,
  isValid,
  KeyCode,
  Label,
  Node,
  Prefab,
  UITransform,
  input,
  instantiate,
} from "cc";
import { npcs } from "../../../configs/game-config";
import { npcDialogLayout, npcDialogTexts } from "../../../configs/layout/dialogs/npcDialog";
import { getText } from "../../../configs/texts";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { paginateDialog } from "../../utils/dialog/npc-dialog-pages";
import { blockClickThrough } from "../../utils/input/UiHit";
import { QuestApi } from "../../utils/net/Api";
import type { QuestState } from "../../utils/net/ApiModels";
import QuestStore from "../../core/QuestStore";
import SoundManager from "../../core/SoundManager";
import LayerManager from "../../core/LayerManager";
import GameUiHelper from "../../helpers/GameUiHelper";

/** 底部最多两个动作槽（槽位就是 prefab 里那两颗按钮，多了挤不下） */
const MAX_ACTIONS = 2;

type DialogAction = { kind: "accept" | "submit"; questId: string };

/** 动作槽里的一颗按钮：文案 + 点击行为（槽位排布由 Layout 决定，与数组顺序无关） */
type FooterButton = { label: string; run: () => void };

/**
 * 通用 NPC 对话框（#1337，底部按钮组 #1513 动态化）
 *
 * 面板本体是 `ui/prefabs/NpcDialog.prefab`（代码资产，正常入库；改版式在 Cocos 编辑器里改），
 * 由 Game 场景的 `Game.npcDialogPrefab` 静态注入（#1348，不再走 resources.load）。
 * 本类只负责五件事：拿到实例 → 贴到屏幕底边 → 填文案/翻页 → 底部按钮组 → 任务快捷动作。
 * 节点名集中在 `npcDialogLayout`；同名节点不存在时只警告，不让整块 UI 崩掉。
 *
 * ## 底部按钮组（#1513）
 *
 * 用户口径：**最后一个永远是「关闭」**，前面的按钮按这个 NPC 能做什么动态给：
 * - 纯会话 → 只有「关闭」；
 * - 配了点击功能（`npcs.feature`）→ 「打开」，点了才开功能窗（#1454 的「点一下就开窗」退场）；
 * - 有可接 / 可交付任务 → 「接受任务」「交付任务」，仍有空槽才补「打开」。
 *
 * prefab 里 `Footer/Actions` 是 `cc.Layout`（从右向左、容器自适应），关闭占最右那颗，
 * 动作槽没内容就 `active=false`，Layout 自动收拢 —— 不用在代码里算坐标。
 * 翻页不再占按钮位：点正文或 Enter（`Header/Hint` 已写提示）。
 */
export default class NpcDialog {
  private static node: Node | null = null;
  private static npcId = "";
  private static prefab: Prefab | null = null;
  private static pages: string[] = [];
  private static pageIndex = 0;
  private static actions: DialogAction[] = [];
  private static busy = false;
  /** 两个动作槽当前装的点击行为（槽位数固定，按钮在 mount 时绑一次） */
  private static slotRuns: Array<() => void> = [];

  /** 打开（或刷新）对话框：无文案、无任务、也没有点击功能时静默跳过 */
  static open(npcId: string, dialog: string, quests: QuestState[] = []): void {
    const actions = actionsOf(quests);
    const text = dialog && dialog.trim().length > 0 ? dialog : getText(npcDialogTexts.intro);
    // #1513：配了点击功能的 NPC 即使没配对话文案也要弹 —— 功能入口是条上的「打开」按钮
    if (!dialog && actions.length === 0 && !npcs.get(npcId)?.feature) return;
    NpcDialog.npcId = npcId;

    NpcDialog.pages = paginateDialog(text, {
      maxChars: npcDialogLayout.maxChars,
      maxLines: npcDialogLayout.maxLines,
      emptyText: getText(npcDialogTexts.empty),
    });
    NpcDialog.pageIndex = 0;
    NpcDialog.actions = actions;
    NpcDialog.busy = false;

    if (NpcDialog.node && isValid(NpcDialog.node) && NpcDialog.node.active) {
      NpcDialog.render();
      NpcDialog.node.setSiblingIndex(NpcDialog.node.parent ? NpcDialog.node.parent.children.length : 0);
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
    NpcDialog.actions = [];
    NpcDialog.slotRuns = [];
    NpcDialog.busy = false;
  }

  /** 场景销毁时可主动清引用（节点销毁监听里也会自清） */
  static clear(): void {
    NpcDialog.close();
  }

  private static mount(prefab: Prefab): Node {
    const node = instantiate(prefab);
    const transform = node.getComponent(UITransform);
    const height = transform ? transform.contentSize.height : npcDialogLayout.size.height;
    // UILayer 以屏幕中心为原点（见 LayerManager.initLayer）；面板锚点 0.5/0.5，
    // 因此 y = -设计半屏 + 面板半高，正好贴底边。宽度沿用 prefab，代码不覆写。
    node.setPosition(0, -designResolution.height / 2 + height / 2, 0);
    // 登记进弹窗清单（#1408）：参与「ESC 关最上层弹窗」的排序（不再自己监听 ESC，
    // 与其它弹窗同一条关闭路径 —— 有更上层弹窗开着时先关那个，再按一次才轮到对话条）
    LayerManager.addDialogToUILayer(node);
    blockClickThrough(node);

    const nodes = npcDialogLayout.nodes;
    const buttons = npcDialogLayout.buttons;
    const slots = npcDialogLayout.paths.actions;
    // 右上角 × 与底部「关闭」是两颗按钮，都走 close()（#1513 修：× 以前按裸节点名找不到，绑不上）
    NpcDialog.bindButton(node, npcDialogLayout.paths.header + nodes.closeIcon, () => NpcDialog.close());
    NpcDialog.bindButton(node, slots + buttons.close.node, () => NpcDialog.close());
    NpcDialog.bindButton(node, slots + buttons.first.node, () => NpcDialog.runSlot(0));
    NpcDialog.bindButton(node, slots + buttons.second.node, () => NpcDialog.runSlot(1));
    const textNode = node.getChildByName(nodes.text);
    if (textNode) {
      // 正文整块可点翻页：它自己也要占住鼠标通道，否则这一下会穿透到底下的世界/HUD
      blockClickThrough(textNode);
      textNode.on(Node.EventType.TOUCH_END, () => NpcDialog.advance(), NpcDialog);
    }
    node.once(Node.EventType.NODE_DESTROYED, () => {
      input.off(Input.EventType.KEY_DOWN, NpcDialog.onKeyDown, NpcDialog);
      // 状态清理由销毁钩子统一兜底：close() 与 ESC/× 等外部销毁（LayerManager.closeTopDialog
      // 不走 close()）都会经过这里，翻页与按钮槽不会残留到下一次对话
      NpcDialog.pages = [];
      NpcDialog.actions = [];
      NpcDialog.slotRuns = [];
      NpcDialog.busy = false;
      if (NpcDialog.node === node) NpcDialog.node = null;
    });
    input.on(Input.EventType.KEY_DOWN, NpcDialog.onKeyDown, NpcDialog);
    return node;
  }

  /** `path` 是相对根节点的完整路径（`Header/…` / `Footer/Actions/…`），不接受裸节点名 */
  private static bindButton(root: Node, path: string, handler: () => void): void {
    const target = root.getChildByPath(path);
    if (!target) return;
    SoundManager.bindClick(target);
    const button = target.getComponent(Button);
    if (button) target.on(Button.EventType.CLICK, handler, NpcDialog);
  }

  /** 全局键盘按下：ENTER 翻页。ESC 关窗归 LayerManager.closeTopDialog（#1408），这里不再抢 */
  private static onKeyDown(event: EventKeyboard): void {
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

    const dots = root.getChildByPath(npcDialogLayout.paths.footer + nodes.dots);
    if (dots) {
      for (let i = 0; i < dots.children.length; i++) dots.children[i].active = i < NpcDialog.pageIndex + 1 && i < npcDialogLayout.maxDots;
    }
    NpcDialog.renderFooter(root);
  }

  /**
   * 底部动作槽：按「这个 NPC 能做什么」填 0~2 颗，关闭单独占最右那颗、永远显示
   *
   * 文案要写到按钮的**子节点 Label** 上 —— 按钮节点本身没有 `cc.Label`，
   * 写在按钮上是静默不生效（#1513 修的既存 bug，prefab 里「完成」就是这么一直没变过）。
   */
  private static renderFooter(root: Node): void {
    const items = NpcDialog.footerButtons();
    NpcDialog.slotRuns = items.map((item) => item.run);
    const slots = [npcDialogLayout.buttons.first, npcDialogLayout.buttons.second];
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const node = root.getChildByPath(npcDialogLayout.paths.actions + slot.node);
      if (!node) continue;
      const item = items[i];
      node.active = !!item;
      if (!item) continue;
      NpcDialog.setString(root, npcDialogLayout.paths.actions + slot.node + "/" + slot.label, item.label);
      NpcDialog.setInteractable(node, !NpcDialog.busy);
    }
    const close = npcDialogLayout.buttons.close;
    NpcDialog.setString(root, npcDialogLayout.paths.actions + close.node + "/" + close.label, getText(npcDialogTexts.close));
    const closeNode = root.getChildByPath(npcDialogLayout.paths.actions + close.node);
    // 关闭不受 busy 影响：任务请求卡住时玩家总得能退出
    if (closeNode) NpcDialog.setInteractable(closeNode, true);
  }

  /** 动作槽内容：任务优先（接取在左、交付在中），还有空槽且配了点击功能才补「打开」 */
  private static footerButtons(): FooterButton[] {
    const result: FooterButton[] = [];
    if (NpcDialog.hasAction("accept")) {
      result.push({ label: getText(npcDialogTexts.accept), run: () => void NpcDialog.runAction("accept") });
    }
    if (NpcDialog.hasAction("submit")) {
      result.push({ label: getText(npcDialogTexts.submit), run: () => void NpcDialog.runAction("submit") });
    }
    const feature = npcs.get(NpcDialog.npcId)?.feature;
    if (feature && result.length < MAX_ACTIONS) {
      result.push({ label: getText(npcDialogTexts.open), run: () => NpcDialog.openFeature() });
    }
    return result;
  }

  /** 点「打开」：先收对话条，再走这个 NPC 的点击功能（注册表在 configs/npcClicks，按 feature 路由） */
  private static openFeature(): void {
    const npc = npcs.get(NpcDialog.npcId);
    if (!npc || !npc.feature) return;
    // close() 会清 npcId，先把点击行为取出来
    const click = npc.onClick;
    NpcDialog.close();
    click?.();
  }

  private static runSlot(index: number): void {
    if (NpcDialog.busy) return;
    const run = NpcDialog.slotRuns[index];
    if (run) run();
  }

  private static setString(root: Node, path: string, value: string): void {
    const node = root.getChildByPath(path);
    if (!node) return;
    const label = node.getComponent(Label);
    if (label) label.string = value;
  }

  private static setInteractable(node: Node, value: boolean): void {
    const button = node.getComponent(Button);
    if (button) button.interactable = value;
  }

  private static hasAction(kind: "accept" | "submit"): boolean {
    for (let i = 0; i < NpcDialog.actions.length; i++) {
      if (NpcDialog.actions[i].kind === kind) return true;
    }
    return false;
  }

  private static async runAction(kind: "accept" | "submit"): Promise<void> {
    if (NpcDialog.busy) return;
    // #1365：数组顺序固定（可交付在前），取**第一个**同类动作 ——
    // 取最后一个会让玩家对着「第一个任务」的语境点按钮、实际发出去的却是另一个 questId
    const action = NpcDialog.actions.find((item) => item.kind === kind) ?? null;
    if (!action) return;
    NpcDialog.busy = true;
    NpcDialog.render();
    try {
      if (kind === "accept") {
        QuestStore.applyStates((await QuestApi.accept({ questId: action.questId })).quests);
        GameUiHelper.createTipText(getText(npcDialogTexts.accepted));
      } else {
        const result = await QuestApi.submit({ questId: action.questId });
        QuestStore.applyStates(result.quests);
        GameUiHelper.createTipText(
          getText(npcDialogTexts.submitted, { exp: result.reward.exp, bindGold: result.reward.bindGold }),
        );
      }
      NpcDialog.close();
    } catch {
      // 业务失败文案由请求层统一弹（等级/前置链/材料不足都有具体原因）
      NpcDialog.busy = false;
      NpcDialog.render();
    }
  }
}

/** 从服务端带回的该 NPC 任务状态里取「可接 / 可交付」各一个，顺序固定：交付优先 */
export function actionsOf(quests: QuestState[]): DialogAction[] {
  const result: DialogAction[] = [];
  for (let i = 0; i < quests.length && result.length < MAX_ACTIONS; i++) {
    const q = quests[i];
    if (q.status === "ready") result.push({ kind: "submit", questId: q.questId });
  }
  for (let i = 0; i < quests.length && result.length < MAX_ACTIONS; i++) {
    const q = quests[i];
    if (q.status === "available") result.push({ kind: "accept", questId: q.questId });
  }
  return result;
}
