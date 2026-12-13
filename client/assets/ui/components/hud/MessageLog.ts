import { Color, Label, Node, Size, UITransform, Vec2, isValid } from "cc";
import MessageLogStore from "../../core/MessageLogStore";
import UiHelper from "../../helpers/UiHelper";
import { clearChildren } from "../../utils/node/NodeTree";
import { T, messageLogPrefab } from "../../../configs/hudLayout";

/**
 * 行排版常量（#2160：消息记录只剩纯文字列表）
 *
 * 行是运行时按条数重建的，没有 prefab 载体 —— 字号 / 颜色 / 行高 / 左右留白只能在这里。
 * 容器宽高不在这里：取 `RowsAnchor` 的 UITransform（尺寸归 prefab，改版只改 prefab）。
 */
const LAYOUT = {
  /** 常驻行数（最近 N 条；仓的上限另有 MessageLogStore.CAPACITY 管清空） */
  count: 10,
  /** 行高 */
  height: 21,
  /** 行区左右留白 */
  paddingX: 12,
  fontSize: T.fontSize.f11,
  color: T.text[2],
  emptyText: "\u6682\u65e0\u8bb0\u5f55",
  emptyColor: T.text[4],
};

/**
 * 消息记录（#1224 建 / #1229 扩成个人流水 / #2160 版式简化为纯文字列表）
 *
 * ## 它显示什么
 * 与「我」相关的一切变化：经验 / 等级 / 货币 / 物品获得与消耗 / 成长（点数、四维、战力、技能、
 * 战魂、称号、军衔、装备、时装）/ 任务 / 系统提示；聊天对话不进这里 —— 聊天在左下常驻窗。
 * 只把最近 `LAYOUT.count` 条的正文按时间顺序渲成一行行文字。
 *
 * 标题 / 计数 / 容量条 / 收起钮 / 底部注释 / 面板底板 / 时间戳 / 分类标签**全部下线**：
 * 稿上这些层已从 prefab 删掉，代码不再补建（#2160 口径：prefab 里没有的东西代码不造）。
 *
 * ## 骨架与数据的边界
 * prefab（`ui/prefabs/hud/MessageLog.prefab`）只剩根 + `RowsAnchor`：
 * 位置、尺寸、锚点全归 prefab；代码只往 RowsAnchor 里建文字行、按它给的宽高排版。
 *
 * ## 数据与生命周期
 * - 数据只在 `MessageLogStore`（纯内存：不落存档、不发请求，重新上线即清空）；
 * - 写入方主要是 `ui/core/storage/role-delta-log.ts`（角色数据差分），本类只读；
 * - 本类**不发请求、不存状态**，订阅 onChange 局部重画（行区整块重建，最多 `LAYOUT.count` 行）；
 * - 离开游戏场景时组合根先 `dispose()` 再 `MessageLogStore.clear()`（#1188 口径：先退订再 reset，
 *   否则销毁期 emit 会摸到被 `_destruct` 置 null 的字段）。
 *
 * ## 交互
 * 无。纯展示块（不再挡穿透、不再有收起钮）—— 右下角照常可以点地面走路。
 */
export default class MessageLog extends Node {
  /** MessageLogStore 订阅（销毁时退订） */
  private unsubscribe: (() => void) | null = null;
  /** 行容器（prefab 的 RowsAnchor；缺件只警告，不打断 Game.start） */
  private rowsAnchor: Node | null = null;

  constructor(logNode: Node) {
    super("message_log");
    if (!logNode) {
      console.warn("[message-log] 场景节点未注入：请确认 Game 场景的 messageLogNode 字段已绑定");
      return;
    }
    // 场景里的 prefab 实例（gen-game-scene.cjs 烘进 Game.scene，#1829）：收养子件到本节点，壳体收养完即销毁
    const shellTransform = logNode.getComponent(UITransform);
    this.addComponent(UITransform).setContentSize(shellTransform ? shellTransform.contentSize : new Size());
    const children = logNode.children.slice();
    for (const child of children) child.setParent(this);
    this.setPosition(logNode.position.x, logNode.position.y, 0);
    logNode.destroy();

    const path = messageLogPrefab.nodes.rows;
    const found = this.getChildByPath(path);
    if (!found) console.warn(`[message-log] prefab 缺节点: ${path}`);
    this.rowsAnchor = found;

    this.unsubscribe = MessageLogStore.onChange(() => this.render());
    this.render();
  }

  /** 释放订阅（组合根在 Game.onDestroy 里调用，之后节点随场景销毁） */
  dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /** 局部重画：行区整块重建（onChange 全量重画口径；最多 10 行，重建比差量省心且不会漏） */
  private render() {
    if (!isValid(this)) return;
    const anchor = this.rowsAnchor;
    if (!anchor || !isValid(anchor)) return;
    const transform = anchor.getComponent(UITransform);
    if (!transform) return;
    clearChildren(anchor);

    const { width, height } = transform.contentSize;
    const entries = MessageLogStore.all().slice(-LAYOUT.count);
    if (!entries.length) {
      this.addRow(anchor, LAYOUT.emptyText, LAYOUT.emptyColor, 0, width, height);
      return;
    }
    // 从容器顶边往下排，每行垂直居中在自己的格子里（行 y = 顶边 - 半行 - 已排行数 × 行高）
    entries.forEach((entry, index) => {
      const y = height / 2 - (index + 0.5) * LAYOUT.height;
      this.addRow(anchor, entry.text, LAYOUT.color, y, width, LAYOUT.height);
    });
  }

  /** 往行容器里追加一行文字（单行左对齐，超出裁掉；x 居中 + 左对齐 = 左右各留 paddingX） */
  private addRow(anchor: Node, text: string, color: Color, y: number, anchorWidth: number, rowHeight: number) {
    anchor.addChild(
      UiHelper.createLabel(
        "message_log_row",
        text,
        color,
        LAYOUT.fontSize,
        new Vec2(0, y),
        new Size(anchorWidth - LAYOUT.paddingX * 2, rowHeight),
        Label.HorizontalAlign.LEFT,
      ),
    );
  }
}
