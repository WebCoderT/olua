/**
 * 通用 NPC 对话框布局（#1337 起源，#1843 收敛为纯对话）
 *
 * 视觉稿：design/olua-ui/screens/24-npc-dialog.html
 * 面板本体是 **prefab**（client/assets/ui/prefabs/NpcDialog.prefab），由 Game 场景静态注入（#1348），
 * 这里只放运行时代码必须知道的节点名与分页口径 —— 改版式请直接改 prefab，
 * 别回到组件里用代码拼节点。
 *
 * #1843：对话框**只承接关闭**（底部一颗「关闭」+ 右上角 ×），不再有任务/功能按钮槽。
 */
import { Size } from "cc";

export const npcDialogLayout = {
  /** 设计稿尺寸；运行时只按设计分辨率把 prefab 实例贴到屏幕底边，不改它的宽高 */
  size: new Size(1920, 324),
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
  /** 每页最多字符数（正文 20px / 1560 宽，约两到三行） */
  maxChars: 130,
  /** 每页最多物理行数（含手动换行） */
  maxLines: 3,
  /** 进度点最多显示几枚（超过就只亮前几枚，不增加 prefab 节点） */
  maxDots: 6,
};

/** 按钮文案 key（用 getText 取，组件里不写中文） */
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
