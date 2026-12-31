import { isValid, Label, Node, tween, UITransform, Vec3 } from "cc";
import { _decorator, Component } from "cc";
import { marqueeTextWidth, planAnnouncementMarquee } from "../../../configs/announcement";
import type { AnnouncementMarqueePriority } from "../../../configs/announcement";
import { announcementMarqueePrefab } from "../../../configs/hud";
import { textFontSize } from "../../helpers/parts/view-bindings";
const { ccclass } = _decorator;

/**
 * 游戏界面上方的公告跑马灯（#1955）
 *
 * ## 数据链路（客户端零决策、零存储）
 * - 服务端把「标题：正文全文」拼好，经实时通道 `announcementMarquee` 帧推下来；
 * - `RealtimeClient` → `CombatChannel.onAnnouncementMarquee` → 组合根 → 本类 `play()`；
 * - 本类只把帧里的 `text` 写进 Label、按现算计划滚一遍、滚完隐藏。
 * - **客户端不存储任何信息**：不写 localStorage / 存档 / 已读记录，重连不补播历史；
 *   内存里只有「当前这一遍」的节点引用与 tween，滚完即弃（seq 只用来丢弃乱序旧帧）。
 *
 * ## 静态件与动态的边界（#1810 / #2301）
 * 满宽横条底板 / 「公告」标签 / 视口遮罩 / 文字字号颜色全烘在
 * `ui/features/hud/AnnouncementMarquee.prefab`；本类挂在 prefab 实例根上，只读引用，
 * 写 `label.string` 并 tween 文字节点 x（横向滚动 = 播动画）。
 *
 * ## 生命周期
 * 常驻实例住在 Game.scene（同 message_log 的做法），组合根绑定一次、每帧不驱动；
 * 优先级由服务端随帧下发：公告列表（`high`）可打断在途滚动重头播，物品获取播报
 * （`normal`）在滚动中直接丢弃（不排队），滚完后新到的帧才播。
 * `dispose()` 在 Game.onDestroy 里调用，停掉在途 tween（节点随场景销毁）。
 */
@ccclass("AnnouncementMarquee")
export default class AnnouncementMarquee extends Component {
  /** 滚动文字节点（prefab 实例里取 cc.Label） */
  private textNode: Node | null = null;
  /** 视口遮罩节点（读它的 contentSize 得可视宽度） */
  private viewportNode: Node | null = null;
  /** 最近收到的播放序号：丢弃乱序 / 重复的旧帧（纯内存，不落盘） */
  private lastSeq = 0;
  /** 是否收到过第一帧（首帧无条件接受，与 lastSeq=0 区分） */
  private started = false;
  /** 是否正在滚动：normal 帧在滚动中直接丢弃，不排队、不打断（纯内存） */
  private rolling = false;

  /** 场景实例就绪后取 prefab 子件引用（组合根调用一次） */
  public bind(): void {
    const paths = announcementMarqueePrefab.nodes;
    this.viewportNode = this.node.getChildByPath(paths.viewport);
    this.textNode = this.node.getChildByPath(paths.text);
    if (!this.viewportNode) console.warn(`[announcement-marquee] prefab 缺节点: ${paths.viewport}`);
    if (!this.textNode) console.warn(`[announcement-marquee] prefab 缺节点: ${paths.text}`);
    // 无公告时整条不占屏；首帧到达才 active=true
    this.node.active = false;
  }

  /**
   * 播一遍：收到服务端的一条播放指令（含 seq、拼好的 text 与优先级）。
   *
   * `high`（公告列表手动 / 定时）打断在途滚动重头播；
   * `normal`（物品获取播报）在滚动中直接丢弃，滚完后新到的帧才播。
   * 不写任何存储，帧里没带的字段一概不猜。
   */
  public play(seq: number, text: string, priority: AnnouncementMarqueePriority = "high"): void {
    if (!isValid(this.node)) return;
    if (!Number.isFinite(seq) || typeof text !== "string" || !text) return;
    // 乱序 / 重复帧：同一条指令不该让文字跳回去重播（纯内存判重，不落盘、不跨会话）
    if (this.started && seq <= this.lastSeq) return;
    // 物品获取播报不抢公告列表的屏：滚动中丢弃，且不推进 seq 游标（这条没播过）
    if (priority !== "high" && this.rolling) return;
    this.started = true;
    this.lastSeq = seq;

    const label = this.textNode?.getComponent(Label) ?? null;
    const viewport = this.viewportNode?.getComponent(UITransform) ?? null;
    if (!label || !viewport || !this.textNode) return;
    const viewWidth = viewport.contentSize.width;
    // 文字宽度按字数现算（服务端拼好的单行中文串）；Label 的不换行设置烘在 prefab，无需改尺寸
    const textWidth = marqueeTextWidth(text, textFontSize(label));
    const plan = planAnnouncementMarquee(viewWidth, textWidth);
    if (!plan) return;

    // bind() 把整条烘成 inactive（无公告时不占屏），收到可播帧必须先激活再起 tween
    this.node.active = true;
    this.rolling = true;
    // 先停掉上一遍的 tween，再从右缘外重新起跑（高优先级新帧 = 打断重头播）
    tween(this.textNode).stop();
    label.string = text;
    const movingNode = this.textNode;
    tween(movingNode)
      .set({ position: Vec3.ZERO.clone().set(plan.startX, 0, 0) })
      .to(plan.durationSec, { position: Vec3.ZERO.clone().set(plan.endX, 0, 0) })
      .call(() => {
        // 滚一遍就停：整条隐藏，内存里的文字清掉（不写任何存储）
        if (!isValid(this.node)) return;
        this.rolling = false;
        this.node.active = false;
        label.string = "";
      })
      .start();
  }

  /** 场景销毁时停掉在途 tween（节点随 UI 层一起销毁） */
  public dispose(): void {
    if (this.textNode && isValid(this.textNode)) tween(this.textNode).stop();
    this.rolling = false;
    this.textNode = null;
    this.viewportNode = null;
  }
}
