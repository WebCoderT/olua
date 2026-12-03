import { instantiate, isValid, Node } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import type { NearbyPlayer } from "../../core/OtherPlayerManager";
import SocialStore from "../../core/SocialStore";
import { SocialApi } from "../../utils/net/Api";
import type { SocialEntry } from "../../utils/net/Api";
import { socialDialogLayout as layout } from "../../../configs/hudLayout";
import { RELATION, relationLabels, type RelationKind } from "../../../configs/social";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import CombatChannel from "../../utils/net/CombatChannel";
import ConfirmDialog from "./ConfirmDialog";
import ReportDialog from "./ReportDialog";
import GuildPanel from "./GuildPanel";
import BaseDialog from "./dialog-kit";
import SocialBody, { type SocialAddKey, type SocialListKey, type SocialTab } from "./SocialBody";
import SocialRow, { type SocialRowButton, type SocialRowData } from "./SocialRow";
import TabItem from "./TabItem";

/** 页签顺序（与 layout.tabs.columns / layout.texts.tabs 一一对应，改这里就三处一起改） */
const TABS: SocialTab[] = ["guild", "friends", "enemies", "nearby", "blocks"];

/**
 * 社交弹窗（#389：帮会 / 好友 / 敌人 / 附近；#398：黑名单；#1853 按稿 13 重做）
 *
 * ## 为什么是一个弹窗五个页签
 * 这四件事是同一个问题（「我跟别人的关系」）的四个切面：帮会是组织、好友是双向契约、
 * 敌人是我的单向标记、附近是此刻看得见谁。分成四个入口等于让玩家自己在脑子里拼，
 * 而它们要的原料是同一份 —— 一次快照、一份互见帧。
 *
 * ## 数据从哪来
 * - **好友 / 敌人 / 我的帮会**：`SocialApi.mine()`（写接口都返回同一形状），拿到就塞进
 *   `SocialStore` —— 地图上的名字颜色与这个面板读的是同一份，不会出现两边不一致；
 * - **附近**：`OtherPlayerManager.nearby()`（当前互见帧的内存态）。所以「附近」里的人是
 *   **此刻真的看得见的**，不是服务端按地图列出来的名单；
 * - **黑名单**（#398）：快照里的 `blocks`。名单里只有**我拉黑的人**。
 *
 * ## 界面从哪来（#1810 起）
 * 全部静态件在 `SocialDialog.prefab`（页签 / 五页容器 / 六段段落头 / 三处页脚带 / 输入框），
 * 每一行是 `SocialRow.prefab` 的实例。本类只做三件事：**传数据**（名字 / 说明 / 计数 /
 * 按钮文案与色调）、**接线**（点击回调）、**切显隐**（空态行 / 页签选中）。
 * 没有一处 `createLabel` / `setContentSize` / 改颜色。
 *
 * ## 帮会页是内嵌的
 * 「帮会」页由 `GuildPanel` 画（整套逻辑原样复用），本类只负责把容器交给它、切页时收回。
 */
export default class SocialDialog extends BaseDialog {
  /** 当前页签 */
  private tab: SocialTab = "guild";
  /** prefab 路径的实体页签 */
  private tabItems = new Map<SocialTab, TabItem>();
  /** 本体（prefab 注入成功时非空） */
  private view: SocialBody | null = null;
  /** 帮会页（内嵌；只在「帮会」页签时挂到内容区） */
  private guildPanel = new GuildPanel();
  /** 二次确认框（同一时刻只留一个） */
  private confirmDialog: Node | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, () => {
      if (!this.mountPrefab()) return;
      this.select("guild");
    });
  }

  /** 关闭弹窗（确认框、内嵌页一起收掉；销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    this.closeConfirm();
    this.guildPanel.unmount();
  }

  //#region 页签

  /**
   * 挂本体 prefab
   *
   * 缺件直接报错（不再有代码手拼的降级路径）：prefab 没注入是**资源绑定漏了**，
   * 手拼一份出来只会把「Game 场景少绑了一个字段」变成「界面看着能用但和稿不一样」。
   */
  private mountPrefab(): boolean {
    const prefab = SocialBody.getPrefab();
    if (!prefab) {
      console.error("SocialDialog: socialDialogPrefab 未注入（Game 场景 socialDialogPrefab 字段），社交窗打不开");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(SocialBody);
    if (!view || !view.isComplete()) {
      console.error("SocialDialog: SocialDialog.prefab 的 @property 引用不全，社交窗打不开");
      node.destroy();
      return false;
    }
    this.view = view;
    // 页签：一条 TabBar.prefab 实例装五颗页签，文案 / 选中 / 回调一次交全
    this.tabItems = new Map();
    view.tabBar?.setup({
      keys: TABS,
      texts: layout.texts.tabs,
      active: this.tab,
      namePrefix: layout.name,
      onSelect: (tab) => this.select(tab),
    });
    TABS.forEach((tab) => {
      const item = view.tabOf(tab);
      if (item) this.tabItems.set(tab, item);
    });
    view.showPage("guild");
    // 底部三处「按名加人」：键只接一次（onTap 不去重，per-render 接线会叠）
    (["friend", "enemy", "block"] as SocialAddKey[]).forEach((kind) => {
      const row = view.addRowOf(kind);
      if (!row.input || !row.button) return;
      row.button.onTap(() => this.submitAddRow(kind), this);
    });
    this.dialog!.addChild(node);
    return true;
  }

  /** 底部「按名加人」的提交（点键时现读输入框） */
  private submitAddRow(kind: SocialAddKey): void {
    const name = (this.view?.addRowOf(kind).input?.editBox?.string ?? "").trim();
    if (kind === "friend") void this.addFriendByName(name);
    else if (kind === "enemy") void this.addEnemyByName(name);
    else void this.addBlockByName(name);
  }

  /** 切换页签（先按现有快照画一遍，再拉一次最新覆盖） */
  private select(tab: SocialTab) {
    if (this.tab === "guild" && tab !== "guild") this.guildPanel.unmount();
    this.tab = tab;
    this.paintTabs();
    this.view?.showPage(tab);
    this.render();
    void this.reload();
  }

  /** 页签选中态（两态的底与字色由 `TabItem` 自己画） */
  private paintTabs() {
    TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
  }

  /** 页签上的角标（「好友」页签带待处理数：不打开面板也知道有人加你） */
  private refreshTabCaptions() {
    const incoming = SocialStore.incomingCount();
    TABS.forEach((tab, index) => {
      const base = layout.texts.tabs[index];
      const text = tab === "friends" && incoming > 0 ? `${base}·${incoming}` : base;
      this.tabItems.get(tab)?.setText(text);
    });
  }

  //#endregion

  //#region 数据

  /** 重拉我的社交快照（切页 / 每次写操作之后；失败静默 —— 提示由 HttpClient 全局出口弹） */
  private async reload() {
    try {
      const snapshot = await SocialApi.mine();
      SocialStore.set(snapshot);
      this.refreshTabCaptions();
      // 帮会页自己管渲染（它拉的是 /guilds/me）：这里再画一次会把帮会页整块重挂、多打一次请求
      if (this.tab !== "guild") this.render();
    } catch {
      // 忽略：面板保持上一次的样子（社交是装饰性数据，不该打断主流程）
    }
  }

  /** 按当前页签重画内容区 */
  private render() {
    if (this.tab === "guild") {
      const page = this.guildPage();
      if (!page) return;
      clearChildren(page);
      this.guildPanel.mount(page);
      return;
    }
    if (this.tab === "friends") this.renderFriends();
    else if (this.tab === "enemies") this.renderEnemies();
    else if (this.tab === "blocks") this.renderBlocks();
    else this.renderNearby();
  }

  /** 帮会页挂载点（实体页容器） */
  private guildPage(): Node | null {
    const page = this.view?.pageOf("guild");
    return page && isValid(page) ? page : null;
  }

  //#endregion

  //#region 行

  /**
   * 造一行（`SocialRow.prefab` 实例 + 只写数据）
   *
   * 行不自己算坐标：头像有没有、按钮几个都由 Layout 排（见 `SocialRow` 的注释）。
   */
  private makeRow(data: SocialRowData): Node | null {
    const prefab = this.view?.rowPrefab;
    if (!prefab) {
      console.error("SocialDialog: SocialRow.prefab 未注入（SocialBody.rowPrefab），列表画不出来");
      return null;
    }
    const node = instantiate(prefab);
    node.getComponent(SocialRow)?.apply(data);
    return node;
  }

  /** 往某一段里填行（顺便处理空态） */
  private fillSection(key: SocialListKey, rows: SocialRowData[], emptyText: string) {
    const view = this.view;
    if (!view) return;
    const content = view.contentOf(key);
    if (!content || !isValid(content)) return;
    clearChildren(content);
    if (rows.length === 0) {
      view.setEmpty(key, emptyText);
      return;
    }
    view.hideEmpty(key);
    rows.forEach((data) => {
      const row = this.makeRow(data);
      if (row) content.addChild(row);
    });
  }

  /** 好友 / 敌人 / 黑名单共用的「名字 + 等级 · 职业」行数据 */
  private entryData(entry: SocialEntry, relation: RelationKind | null, button: SocialRowData["buttons"]): SocialRowData {
    return {
      name: entry.name,
      relation,
      avatar: entry.occupation ? entry.occupation.slice(0, 1) : "",
      meta: this.text(layout.texts.friendMeta, { level: entry.level, occupation: entry.occupation || "—" }),
      buttons: button,
    };
  }

  //#endregion

  //#region 好友页

  private renderFriends() {
    const snapshot = SocialStore.get();
    const texts = layout.texts;
    const view = this.view;
    if (!view) return;
    const incoming = snapshot?.incoming ?? [];
    const friends = snapshot?.friends ?? [];
    const outgoing = snapshot?.outgoing ?? [];
    view.setCount("incoming", `${incoming.length}`);
    view.setCount("friend", `${friends.length}`);
    view.setCount("outgoing", `${outgoing.length}`);

    this.fillSection(
      "incoming",
      incoming.map((entry) =>
        this.entryData(entry, null, [
          { text: texts.reject, tone: "ghost", onTap: () => void this.rejectFriend(entry) },
          { text: texts.accept, tone: "gold", onTap: () => void this.acceptFriend(entry) },
        ]),
      ),
      texts.incomingEmpty,
    );
    this.fillSection(
      "friend",
      friends.map((entry) =>
        this.entryData(entry, RELATION.FRIEND, [
          { text: texts.removeFriend, tone: "danger", onTap: () => this.askRemoveFriend(entry) },
        ]),
      ),
      texts.friendsEmpty,
    );
    this.fillSection(
      "outgoing",
      outgoing.map((entry) =>
        this.entryData(entry, null, [{ text: texts.cancel, tone: "ghost", onTap: () => void this.removeFriend(entry) }]),
      ),
      texts.outgoingEmpty,
    );
    view.addRowOf("friend").button?.setText(texts.addFriend);
  }

  //#endregion

  //#region 敌人页

  private renderEnemies() {
    const snapshot = SocialStore.get();
    const texts = layout.texts;
    const enemies = snapshot?.enemies ?? [];
    this.view?.setCount("enemy", `${enemies.length}`);
    this.fillSection(
      "enemy",
      enemies.map((entry) =>
        this.entryData(entry, RELATION.ENEMY, [{ text: texts.removeEnemy, tone: "danger", onTap: () => this.askRemoveEnemy(entry) }]),
      ),
      texts.enemiesEmpty,
    );
    this.view?.addRowOf("enemy").button?.setText(texts.addEnemy);
  }

  //#endregion

  //#region 黑名单页（#398）

  private renderBlocks() {
    const snapshot = SocialStore.get();
    const texts = layout.texts;
    const blocks = snapshot?.blocks ?? [];
    this.view?.setCount("block", `${blocks.length}`);
    this.fillSection(
      "block",
      blocks.map((entry) =>
        this.entryData(entry, RELATION.BLOCK, [{ text: texts.removeBlock, tone: "ghost", onTap: () => this.askRemoveBlock(entry) }]),
      ),
      texts.blocksEmpty,
    );
    this.view?.addRowOf("block").button?.setText(texts.addBlock);
  }

  //#endregion

  //#region 附近页

  /** 附近页：此刻同图看得见的人（取源是互见帧，不是服务端名单） */
  private renderNearby() {
    const players = OtherPlayerManager.nearby();
    const texts = layout.texts;
    this.view?.setCount("nearby", `${players.length}`);
    this.fillSection(
      "nearby",
      players.map((player): SocialRowData => {
        // 右起：举报 → 拉黑 → 标敌人 → 加好友（已是好友 / 已拉黑就灰掉）
        const buttons: SocialRowButton[] = [
          { text: texts.report, tone: "ghost", onTap: () => this.openReport(player) },
          this.blockButtonOf(player),
          this.enemyButtonOf(player),
          this.friendButtonOf(player),
        ].filter((button): button is SocialRowButton => !!button);
        return {
          name: player.name,
          relation: player.relation,
          avatar: "",
          meta: player.guildName ? this.text(texts.guildMeta, { guild: player.guildName }) : texts.noGuild,
          buttons,
        };
      }),
      texts.nearbyEmpty,
    );
  }

  /** 附近行的「加好友」（已是好友 → 灰掉，不再发请求） */
  private friendButtonOf(player: NearbyPlayer): SocialRowButton {
    const isFriend = SocialStore.isFriend(player.roleId);
    return {
      text: isFriend ? relationLabels[RELATION.FRIEND] : layout.texts.addFriend,
      tone: "gold" as const,
      enabled: !isFriend && !!player.roleId,
      onTap: () => void this.addFriendById(player),
    };
  }

  /** 附近行的「标敌人」（已标过 → 灰掉） */
  private enemyButtonOf(player: NearbyPlayer): SocialRowButton {
    const isEnemy = SocialStore.isEnemy(player.roleId);
    return {
      text: layout.texts.addEnemy,
      tone: "ghost" as const,
      enabled: !isEnemy && !!player.roleId,
      onTap: () => void this.addEnemyById(player),
    };
  }

  /** 附近行的「拉黑」（已拉黑 → 灰掉；拉黑要二次确认） */
  private blockButtonOf(player: NearbyPlayer): SocialRowButton {
    const isBlocked = SocialStore.isBlocked(player.roleId);
    return {
      text: isBlocked ? layout.texts.blocked : layout.texts.block,
      tone: "ghost" as const,
      enabled: !isBlocked && !!player.roleId,
      onTap: () => this.askBlockById(player),
    };
  }

  //#endregion

  //#region 动作（全部直接打服务端，成功用响应里的快照覆盖）

  /** 按名加好友（角色名只在同账号内唯一，重名由服务端给 50116） */
  private async addFriendByName(name: string) {
    if (!name) {
      GameUiHelper.createErrorTipText(layout.texts.nameEmptyTip);
      return;
    }
    try {
      SocialStore.set(await SocialApi.addFriend({ name }));
      GameUiHelper.createTipText(layout.texts.friendRequestedTip);
      this.render();
    } catch {
      // 50116 重名 / 50109 查无此人：提示已由全局出口弹出
    }
  }

  /** 点「附近」的某个人加好友（roleId 精确，不存在重名问题） */
  private async addFriendById(player: NearbyPlayer) {
    try {
      SocialStore.set(await SocialApi.addFriend({ roleId: player.roleId }));
      GameUiHelper.createTipText(layout.texts.friendRequestedTip);
      this.render();
    } catch {
      // 50111 已是好友 / 50110 不能加自己：同上
    }
  }

  /** 同意好友申请 */
  private async acceptFriend(entry: SocialEntry) {
    try {
      SocialStore.set(await SocialApi.acceptFriend(entry.roleId));
      GameUiHelper.createTipText(layout.texts.friendAcceptedTip);
      this.render();
    } catch {
      // 50112 申请已失效：同上
    }
  }

  /** 拒绝好友申请（服务端直接删掉这一对，不留记录） */
  private async rejectFriend(entry: SocialEntry) {
    try {
      SocialStore.set(await SocialApi.rejectFriend(entry.roleId));
      GameUiHelper.createTipText(layout.texts.friendRejectedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 删好友 / 撤回申请（同一个接口：双向消失） */
  private async removeFriend(entry: SocialEntry) {
    try {
      SocialStore.set(await SocialApi.removeFriend(entry.roleId));
      GameUiHelper.createTipText(layout.texts.friendRemovedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 按名标敌人 */
  private async addEnemyByName(name: string) {
    if (!name) {
      GameUiHelper.createErrorTipText(layout.texts.nameEmptyTip);
      return;
    }
    try {
      SocialStore.set(await SocialApi.addEnemy({ name }));
      GameUiHelper.createTipText(layout.texts.enemyAddedTip);
      this.render();
    } catch {
      // 50113 已标过 / 50116 重名：同上
    }
  }

  /** 点「附近」的某个人标敌人 */
  private async addEnemyById(player: NearbyPlayer) {
    try {
      SocialStore.set(await SocialApi.addEnemy({ roleId: player.roleId }));
      GameUiHelper.createTipText(layout.texts.enemyAddedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 解除敌人 */
  private async removeEnemy(entry: SocialEntry) {
    try {
      SocialStore.set(await SocialApi.removeEnemy(entry.roleId));
      GameUiHelper.createTipText(layout.texts.enemyRemovedTip);
      this.render();
    } catch {
      // 50114 本来就没标：同上
    }
  }

  /** 按名拉黑 */
  private async addBlockByName(name: string) {
    if (!name) {
      GameUiHelper.createErrorTipText(layout.texts.nameEmptyTip);
      return;
    }
    try {
      SocialStore.set(await SocialApi.addBlock({ name }));
      GameUiHelper.createTipText(layout.texts.blockAddedTip);
      this.render();
    } catch {
      // 50117 已拉黑 / 50119 名单满 / 50116 重名：提示已由全局出口弹出
    }
  }

  /**
   * 拉黑一个人（roleId 精确）
   *
   * 拉黑成功后 `SocialStore.set` 会通知 `OtherPlayerManager.applyRelations`，
   * 场上那个人的节点当场摘掉 —— 不必等下一次互见帧。
   */
  private async blockById(roleId: string) {
    try {
      SocialStore.set(await SocialApi.addBlock({ roleId }));
      GameUiHelper.createTipText(layout.texts.blockAddedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 解除拉黑（解除后重发一次进图登记，把「本该看得见的人」的全量快照拉回来） */
  private async removeBlock(entry: SocialEntry) {
    try {
      SocialStore.set(await SocialApi.removeBlock(entry.roleId));
      GameUiHelper.createTipText(layout.texts.blockRemovedTip);
      this.render();
      CombatChannel.resendWorldJoin();
    } catch {
      // 50118 本来就没拉黑：同上
    }
  }

  /** 打开举报框（类别 + 可选说明；提交成功后刷新当前页） */
  private openReport(player: NearbyPlayer) {
    ReportDialog.open({
      targetRoleId: player.roleId,
      targetName: player.name,
      onSubmitted: () => {
        GameUiHelper.createTipText(layout.texts.reportSubmittedTip);
        this.render();
      },
    });
  }

  //#endregion

  /** 文案模板替换（模板集中在 configs/layout/dialogs/social.ts 的 texts） */
  private text(template: string, params: Record<string, string | number>) {
    return Object.keys(params).reduce((acc, key) => acc.split(`{${key}}`).join(String(params[key])), template);
  }

  //#region 二次确认（删好友 / 解除敌人 / 拉黑：影响对方或影响自己的视野，先问一句）

  private askRemoveFriend(entry: SocialEntry) {
    this.confirm(
      layout.texts.confirmRemoveFriendTitle,
      this.text(layout.texts.confirmRemoveFriendText, { name: entry.name }),
      () => void this.removeFriend(entry),
    );
  }

  private askRemoveEnemy(entry: SocialEntry) {
    this.confirm(
      layout.texts.confirmRemoveEnemyTitle,
      this.text(layout.texts.confirmRemoveEnemyText, { name: entry.name }),
      () => void this.removeEnemy(entry),
    );
  }

  /** 拉黑要问一句（会剪掉好友 / 敌人关系，且对方的位置立刻从屏幕上消失） */
  private askBlockById(player: NearbyPlayer) {
    this.confirm(
      layout.texts.confirmBlockTitle,
      this.text(layout.texts.confirmBlockText, { name: player.name }),
      () => void this.blockById(player.roleId),
    );
  }

  private askRemoveBlock(entry: SocialEntry) {
    this.confirm(
      layout.texts.confirmRemoveBlockTitle,
      this.text(layout.texts.confirmRemoveBlockText, { name: entry.name }),
      () => void this.removeBlock(entry),
    );
  }

  /** 弹一个确认框（同一时刻只留一个；确定/取消都由 ConfirmDialog 关掉自己后再回调） */
  private confirm(title: string, message: string, onConfirm: () => void) {
    this.closeConfirm();
    const dialog = new ConfirmDialog({
      title,
      message,
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        this.confirmDialog = null;
        onConfirm();
      },
      onCancel: () => {
        this.confirmDialog = null;
      },
    });
    this.confirmDialog = dialog;
    LayerManager.addDialogToUILayer(dialog);
  }

  /** 收掉确认框（关弹窗 / 再弹一个之前调用；没开着时什么也不做） */
  private closeConfirm() {
    if (this.confirmDialog && isValid(this.confirmDialog)) this.confirmDialog.destroy();
    this.confirmDialog = null;
  }

  //#endregion

  /** 释放引用（关闭后） */
  protected reset() {
    this.tab = "guild";
    this.tabItems.clear();
    this.view = null;
    this.confirmDialog = null;
  }
}
