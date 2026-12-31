import { _decorator, Component, Label, isValid, Node } from "cc";
import { buildAnnouncementViews, countUnread } from "../../../configs/announcement";
import { mapEntryRailPrefab, smallMapEntries } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import AnnouncementReadStore from "../../core/AnnouncementReadStore";
import SoundManager from "../../core/SoundManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import { bindPointerAction } from "../../utils/input/Pointer";
import { AnnouncementApi, GameMailApi } from "../../utils/net/Api";
import AnnouncementBoardDialog from "../announcement/AnnouncementBoardDialog";
import AchievementDialog from "../growth-wardrobe/AchievementDialog";
import SettingsDialog from "../settings/SettingsDialog";
import LeaderboardDialog from "../social/LeaderboardDialog";
import MailDialog from "../social/MailDialog";

const { ccclass } = _decorator;

/**
 * 功能入口条（#2160：从 SmallMap 拆出来的常驻 HUD，独立挂在 Game.scene）
 *
 * 稿 `04-hud.html` 的 `.map-rail`：小地图正下方一行五颗文字按钮
 * （排行榜 / 成就 / 消息中心+红点 / 设置 / 声音）。
 *
 * ## 为什么独立
 * 原先它住在 SmallMap 里，编辑器只能看到一个空锚点；现在五颗按钮与红点全部烘进
 * `ui/features/hud/MapEntryRail.prefab`，作为独立 HUD 实例住在 `Game.scene`。本类挂在实例根上，
 * #2301 起不再新建外壳、不复制尺寸/位置，只做接线：按 key 取节点 → 绑回调 → 红点显隐。
 *
 * 改静态文案请编辑 prefab 里 `MapEntryButton` 嵌套实例的 Label override。
 *
 * ## 五颗的分工
 * - `ranking`：打开排行榜弹窗（战力榜自己排名 + 前三名内观，数据全走服务端接口）；
 * - `achievement`：打开成就弹窗（左侧分类与成就数据全由服务端接口下发）；
 * - `mail` 开消息中心（邮件 + 公告入口，红点跟这颗走）；
 * - `config` 开设置弹窗；
 * - `sound` 切全局声音开关，按钮文字随开关在「声音已开 / 声音已关」间切换（文案在 texts）。
 *
 * ## 红点口径
 * 未读邮件 + 未领附件 + 未读公告，有任一项才显示。进游戏各探一次（失败静默），
 * 之后由邮件面板 / 公告板自己的回调驱动；红点节点是 prefab 里的静态件，代码只切 active。
 */
@ccclass("MapEntryRail")
export default class MapEntryRail extends Component {
  /** 入口节点（key → 按钮根节点，点击与红点定位用） */
  private buttons = new Map<string, Node>();
  /** 未读红点（prefab 静态件，默认隐藏） */
  private dot: Node | null = null;
  /** 声音按钮的文字（prefab 里那枚 Label，运行时只写两态文本） */
  private soundLabel: Label | null = null;

  /** 排行榜弹窗（小地图下方排行榜按钮打开；数据全走服务端接口） */
  private leaderboardDialog = new LeaderboardDialog();
  /** 成就弹窗（小地图下方成就按钮打开；数据全走服务端接口） */
  private achievementDialog = new AchievementDialog();
  /** 设置弹窗（全站共享唯一实例，与底栏「设置」/ ESC 同一扇） */
  private settingsDialog = SettingsDialog.shared();
  /** 公告板（入口在消息中心里：邮件面板 > 公告） */
  private announcementDialog = new AnnouncementBoardDialog((unread) => this.setAnnouncementUnread(unread));
  /** 消息中心（邮件 + 公告两个入口收在一颗上） */
  private mailDialog = new MailDialog({
    onUnreadChange: (unread) => this.setMailUnread(unread),
    onOpenAnnouncement: () => this.announcementDialog.open(),
  });

  /** 邮件侧待处理数（未读 + 未领） */
  private mailUnread = 0;
  /** 公告侧未读数 */
  private announcementUnread = 0;

  /** 场景实例就绪后接线（组合根调用一次） */
  public bind(): void {
    for (const key of smallMapEntries.entries) {
      const node = this.node.getChildByPath(`${mapEntryRailPrefab.buttonPrefix}${key}`);
      if (!node) {
        console.warn(`[map-entry-rail] prefab 缺入口按钮: ${mapEntryRailPrefab.buttonPrefix}${key}`);
        continue;
      }
      this.buttons.set(key, node);
      this.bindEntry(key, node);
    }

    this.dot = this.node.getChildByPath(mapEntryRailPrefab.nodes.dot);
    this.refreshEntryDot();
    this.refreshSoundLabel();
    // 进游戏各探一次未读（失败静默：拉不到就不显示红点）
    void this.refreshAnnouncementUnread();
    void this.refreshMailUnread();
  }

  /** 按入口 key 绑回调（五个入口全部有效） */
  private bindEntry(key: string, node: Node) {
    if (key === "ranking") bindPointerAction(node, () => this.leaderboardDialog.open(), this);
    else if (key === "achievement") bindPointerAction(node, () => this.achievementDialog.open(), this);
    else if (key === smallMapEntries.mailEntry) bindPointerAction(node, () => this.mailDialog.open(), this);
    else if (key === "config") bindPointerAction(node, () => this.settingsDialog.open(), this);
    else if (key === "sound") {
      this.soundLabel = node.getComponentInChildren(Label);
      bindPointerAction(node, () => this.toggleSound(), this);
    }
  }

  /** 声音按钮文字跟随全局开关（prefab 静态件只负责样式，这里只写两态文本） */
  private refreshSoundLabel() {
    if (!this.soundLabel || !isValid(this.soundLabel)) return;
    this.soundLabel.string = getText(SoundManager.isEnabled() ? "sound_button_on" : "sound_button_off");
  }

  /**
   * 声音开关：翻转全局开关 → 飘一句提示 + 刷新按钮文字
   *
   * 不在这里直接碰任何 AudioSource —— 那会变成第二个真相，与登录页开关各管各的。
   * 真正停播 / 恢复都归 `SoundManager.setEnabled`。
   */
  private toggleSound() {
    const enabled = SoundManager.toggleEnabled();
    this.refreshSoundLabel();
    GameUiHelper.createTip(enabled ? "sound_on_tip" : "sound_off_tip");
  }

  /** 探一次未读公告数（进游戏时调一次） */
  private async refreshAnnouncementUnread() {
    try {
      const list = await AnnouncementApi.mine({ silent: true });
      if (!isValid(this.node)) return;
      this.setAnnouncementUnread(countUnread(buildAnnouncementViews(list, AnnouncementReadStore.getReadIds())));
    } catch {
      /* 静默：入口不显示红点即可 */
    }
  }

  /** 探一次邮件待处理数（「未读 + 未领」都算要处理） */
  private async refreshMailUnread() {
    try {
      const box = await GameMailApi.mine({ silent: true });
      if (!isValid(this.node)) return;
      this.setMailUnread(box ? box.unread + box.unclaimed : 0);
    } catch {
      /* 静默：入口不显示红点即可 */
    }
  }

  /** 公告未读数变化 */
  private setAnnouncementUnread(unread: number) {
    this.announcementUnread = unread;
    this.refreshEntryDot();
  }

  /** 邮件侧待处理数变化（由邮件面板回调） */
  private setMailUnread(unread: number) {
    this.mailUnread = unread;
    this.refreshEntryDot();
  }

  /** 红点显隐：两路相加（红点节点是 prefab 的静态件，这里只切 active） */
  private refreshEntryDot() {
    if (!this.dot || !isValid(this.dot)) return;
    this.dot.active = this.mailUnread + this.announcementUnread > 0;
  }
}
