/**
 * 通用 NPC 对话框布局（#1337，底部按钮槽 #1513）
 *
 * 视觉稿：design/olua-ui/screens/24-npc-dialog.html
 * 面板本体是 **prefab**（client/assets/ui/prefabs/NpcDialog.prefab），由 Game 场景静态注入（#1348），
 * 这里只放运行时代码必须知道的节点名、按钮槽与分页口径 —— 改版式请直接改 prefab，
 * 别回到组件里用代码拼节点。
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
   * Footer 按钮槽（#1513 动态按钮组）
   *
   * `Footer/Actions` 是 `cc.Layout`（横向、**从右向左**、容器宽自适应），
   * 子节点顺序 Next → Submit → Accept 就是视觉上的「右 → 左」。于是：
   * - `close` **永远显示、永远在最右**（用户口径：最后一个永远是「关闭」）；
   * - `first` / `second` 是通用动作槽，运行时按状态填；没内容就 `active = false`，
   *   Layout 自动收拢、不留空位（纯会话 NPC 就只剩一颗「关闭」）。
   *
   * **节点名是 #1337 的历史命名，别按名字猜语义**：Next 现在装的是「关闭」，
   * Accept / Submit 只是第一、第二动作槽（任务 / 打开都由运行时写文案）。
   * 文案要写到按钮的**子节点 Label** 上（`NextButton/NextButtonLabel`），
   * 写在按钮节点上是找 `cc.Label` 找不到、静默不生效（#1513 修的既存 bug）。
   */
  buttons: {
    first: { node: "AcceptButton", label: "AcceptButtonLabel" },
    second: { node: "SubmitButton", label: "SubmitButtonLabel" },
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
  accept: "label_npc_dialog_accept",
  submit: "label_npc_dialog_submit",
  /** 底部最后一个按钮（永远显示） */
  close: "label_npc_dialog_close",
  /** 配了点击功能的 NPC：点它才开功能窗（#1513） */
  open: "label_npc_dialog_open",
  meta: "npc_dialog_meta",
  hint: "npc_dialog_hint",
  keyHint: "npc_dialog_key_hint",
  accepted: "npc_dialog_accepted_tip",
  submitted: "npc_dialog_submitted_tip",
};
