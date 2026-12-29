import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import SocialStore from "../../core/SocialStore";
import ZoneStore from "../../core/ZoneStore";
import { GuildApi } from "../../utils/net/Api";
import type { GuildApplication, GuildMember, GuildSummary, MyGuild } from "../../utils/net/Api";
import { GUILD_RANK, guildRules, guildTexts } from "../../../configs/social";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import { ConfirmHost } from "../shell/dialog-kit";
import GuildBody from "./GuildBody";
import SocialRow, { type SocialRowData } from "./SocialRow";
import { roleLevelText } from "../../core/role-level-text";

/**
 * 帮会页**本体** prefab 的节点契约（#1620 批 4c；#1853 按稿 13 重做）
 *
 * 结构在 `ui/features/social/GuildPanel.prefab`（`GuildBody` 的 @property 承载引用）。
 * 它是**内嵌页**不是弹窗：没有外壳、没有 `editor_preview`，根尺寸取 `socialDialogLayout.size`。
 * 两形态（`guild_guest` / `guild_member`）互为模板 —— 默认亮未加入那块。
 *
 * 正文三件（`guild_member_top` / `guild_member_section` / `guild_applicant_section`）都是
 * **嵌套实例**：稿里它们属于 `.panel-body.scroll`（跟着列表一起滚），而滚动区内容的孩子
 * 只能是嵌套实例（见 `SocialSection`）。行本身是数据驱动的，不在契约里。
 */


/**
 * 帮会页（#388，社交弹窗「帮会」页；#389 起由 SocialDialog 内嵌，自己不再开弹窗）
 *
 * 一个页面两种形态，靠 `myGuild` 是否为 null 切换：
 * - **未加入**：创建表单 + 全部帮会列表（每行一个「申请」）
 * - **已加入**：帮会信息 / 公告（可改）/ 成员名单 / 待审批申请 / 退出或解散
 *
 * ## 每次整块重画行，静态件一个都不动
 * 任何一次操作（审批、踢人、转让、改公告）都会同时改动「成员 / 申请 / 我的职位」三份数据，
 * 局部刷新迟早漏一块（典型症状：踢完人名单少了一行，「成员 4/50」还写着 5）。
 * 所以 `render()` 每次只清空三块**行容器**再重建行 —— 段落头 / 公告条 / 页脚带都是固定节点，
 * 重画不会让它们跳位。
 *
 * ## 界面在哪
 * 静态件全在 `GuildPanel.prefab`（`GuildBody` 的 @property 承载引用），
 * 行是 `SocialRow.prefab` 的实例 —— 本类只传数据与接线（#1810）。
 *
 * ## 权限不在客户端判
 * `canReview` / `canManage` / `canDisband` 是服务端按我的职位算好下发的：客户端只拿它们
 * 决定按钮显隐，**绝不自己再判一遍 rank** —— 否则改一次职位规则就要在两端各改一处，
 * 而漏掉的那一处，总会变成「按钮能点但请求被拒」。
 */
export default class GuildPanel {
  /** 内容容器（由 SocialDialog 提供的「帮会」页容器） */
  private body: Node | null = null;
  /** 本体（注入成功且引用齐全时非空） */
  private view: GuildBody | null = null;
  /** 当前帮会（null = 未加入） */
  private myGuild: MyGuild | null = null;
  /** 未加入时看到的全部帮会 */
  private guilds: GuildSummary[] = [];
  /** 本次开窗里已申请过的帮会（只影响按钮文案，不落盘；下次开窗重新算） */
  private appliedGuildIds = new Set<string>();
  /** 公告条是否处于编辑态（点「编辑」进、点「保存」或重画退出） */
  private noticeEditing = false;
  /** 二次确认框（同一时刻只留一个；同构段收在 ConfirmHost，#1857 批 6） */
  private confirmHost = new ConfirmHost();

  /**
   * 挂到社交弹窗的「帮会」页上并拉一次状态
   *
   * 容器由弹窗提供（切页时清空重挂），页面自己不开弹窗 —— 五个页签共用一个弹窗框，
   * 关窗 / 切页的销毁由弹窗统一负责。
   */
  mount(parent: Node) {
    this.body = parent;
    this.noticeEditing = false;
    this.mountPrefab(parent);
    void this.reload();
  }

  /** 离开这一页（收掉确认框；快照留着，切回来时 reload 会覆盖） */
  unmount() {
    this.closeConfirm();
    this.body = null;
    this.view = null;
    this.noticeEditing = false;
  }

  /**
   * 挂本体 prefab
   *
   * 缺件直接报错（不再有代码手拼的降级路径）：prefab 没注入是**资源绑定漏了**，
   * 手拼一份出来只会把「Game 场景少绑了一个字段」变成「界面看着能用但和稿不一样」。
   */
  private mountPrefab(parent: Node): boolean {
    const prefab = GuildBody.getPrefab();
    if (!prefab) {
      console.error("GuildPanel: guildPanelPrefab 未注入（Game 场景 guildPanelPrefab 字段），帮会页打不开");
      return false;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(GuildBody);
    if (!view || !view.isComplete()) {
      console.error("GuildPanel: GuildPanel.prefab 的 @property 引用不全，帮会页打不开");
      node.destroy();
      return false;
    }
    parent.addChild(node);
    this.view = view;
    const nameBox = view.nameInput?.editBox;
    if (nameBox) nameBox.maxLength = guildRules.nameMax;
    const noticeBox = view.noticeInput?.editBox;
    if (noticeBox) noticeBox.maxLength = guildRules.noticeMax;
    // 键只接一次（onTap 不去重，per-render 接线会叠）
    view.createButton?.onTap(() => this.submitCreate(), this);
    view.noticeEditButton?.onTap(() => this.beginNoticeEdit(), this);
    view.saveButton?.onTap(() => this.submitNotice(), this);
    view.leaveButton?.onTap(() => this.askLeaveCurrent(), this);
    view.disbandButton?.onTap(() => this.askDisbandCurrent(), this);
    return true;
  }

  /**
   * 拉一次服务端状态并重画
   *
   * 先问「我在不在帮会里」再决定要不要拉列表：已在帮会的人不需要那份列表，
   * 只有未加入的人才需要 —— 两个请求串起来，省掉一次无意义的往返。
   */
  private async reload() {
    try {
      const mine = await GuildApi.mine();
      const guilds = mine ? [] : await GuildApi.list();
      // 请求期间可能已经切页 / 关窗：此时 body 已不是我们的容器，一个节点都不该碰
      if (!this.body || !isValid(this.body)) return;
      this.myGuild = mine;
      this.guilds = guilds;
      this.noticeEditing = false;
      this.render();
    } catch {
      // 失败提示由 HttpClient 的全局出口统一弹出，这里只保证界面保持原样
    }
  }

  /** 按当前状态重画（只重建行与文案，静态件留在原地） */
  private render() {
    const body = this.body;
    const view = this.view;
    if (!body || !isValid(body) || !view) return;
    view.showForm(!!this.myGuild);
    if (this.myGuild) this.renderMember(this.myGuild);
    else this.renderGuest();
  }

  //#region 行

  /** 造一行（`SocialRow.prefab` 实例 + 只写数据） */
  private makeRow(data: SocialRowData): Node | null {
    const prefab = this.view?.rowPrefab;
    if (!prefab) {
      console.error("GuildPanel: SocialRow.prefab 未注入（GuildBody.rowPrefab），列表画不出来");
      return null;
    }
    const node = mountPrefab(prefab);
    node.getComponent(SocialRow)?.apply(data);
    return node;
  }

  /** 往一块里填行（顺便处理空态） */
  private fillRows(content: Node | null, emptyKey: "list" | "member" | "applicant", rows: SocialRowData[], emptyText: string) {
    const view = this.view;
    if (!view || !content || !isValid(content)) return;
    clearChildren(content);
    if (rows.length === 0) {
      view.setEmpty(emptyKey, emptyText);
      return;
    }
    view.hideEmpty(emptyKey);
    rows.forEach((data) => {
      const row = this.makeRow(data);
      if (row) content.addChild(row);
    });
  }

  //#endregion

  //#region 未加入：创建 + 帮会列表

  /** 未加入帮会时的形态：创建表单 + 全部帮会 */
  private renderGuest() {
    const view = this.view;
    if (!view) return;
    const texts = guildTexts;
    // 建帮门槛（#872）：等级 / 花费随运营配置（`guildRules` 由快照覆写），都为 0 就说原来那句
    const requirement = this.createRequirementText();
    const hint = requirement ? this.text(texts.guestHintWithCost, { need: requirement }) : texts.guestHint;
    // 帮会是**按区**的，标题前挂区名，否则会让人以为「全部帮会」是全服总数
    const zone = ZoneStore.currentName();
    const title = `${zone ? getText("zone_title_prefix", { zone }) : ""}${texts.listTitle}`;
    view.setGuestTexts(hint, title, `${this.guilds.length}`);
    this.fillRows(
      view.listContent,
      "list",
      this.guilds.map((guild) => this.guildRowData(guild)),
      texts.listEmpty,
    );
  }

  /** 帮会列表的一行：帮会名 + 「帮主 X · N 人」+ 申请键 */
  private guildRowData(guild: GuildSummary): SocialRowData {
    const texts = guildTexts;
    const applied = this.appliedGuildIds.has(guild.id);
    return {
      name: guild.name,
      meta: `${this.text(texts.rowLeader, { leader: guild.leaderName })} · ${this.text(texts.rowMembers, { count: guild.memberCount })}`,
      avatar: "",
      buttons: [
        {
          text: applied ? texts.applyDone : texts.applyButton,
          tone: applied ? "ghost" : "gold",
          enabled: !applied,
          onTap: () => void this.applyTo(guild),
        },
      ],
    };
  }

  //#endregion

  //#region 已加入：信息 / 公告 / 成员 / 审批 / 退出

  /** 已加入帮会时的形态 */
  private renderMember(guild: MyGuild) {
    const view = this.view;
    if (!view) return;
    const texts = guildTexts;
    const summary = this.text(texts.summary, { count: guild.memberCount, limit: guild.memberLimit, rank: guild.myRankLabel });
    const notice = guild.notice ? this.text(texts.noticePrefix, { notice: guild.notice }) : texts.noticeNone;
    view.setMemberTexts(guild.name, summary, notice);
    // 公告条：浏览态 / 编辑态（编辑态只在管理人员点「编辑」后进入）
    view.setNoticeEditing(this.noticeEditing, guild.canManage);
    if (this.noticeEditing) {
      const box = view.noticeInput?.editBox;
      if (box) box.string = guild.notice;
    }
    view.setMemberCounts(`${guild.memberCount} / ${guild.memberLimit}`, guild.canReview ? `${guild.applicants.length}` : "—");
    view.setFoot(guild.canDisband);

    this.fillRows(
      view.memberContent,
      "member",
      guild.members.map((item) => this.memberRowData(item, guild)),
      texts.memberEmpty,
    );
    if (!guild.canReview) {
      this.fillRows(view.applicantContent, "applicant", [], texts.applicantEmptyLocked);
      return;
    }
    this.fillRows(
      view.applicantContent,
      "applicant",
      guild.applicants.map((item) => this.applicantRowData(item)),
      texts.applicantEmpty,
    );
  }

  /** 成员行：头像（职业）+ 名字 / 等级 · 职位 + 任命 / 转让 / 踢出（自己那一行金边 + 职位角标） */
  private memberRowData(item: GuildMember, guild: MyGuild): SocialRowData {
    const texts = guildTexts;
    const self = item.roleId === guild.myRoleId;
    const buttons: SocialRowData["buttons"] = [];
    // 踢人：我管得着、对方不是我、不是帮主；副帮主之间互不踢（服务端同样拒，先不给按钮）
    const canKick =
      guild.canManage && !self && item.rank !== GUILD_RANK.LEADER && !(guild.myRank === GUILD_RANK.VICE && item.rank === GUILD_RANK.VICE);
    if (canKick) buttons.push({ text: texts.kick, tone: "danger", onTap: () => this.askKick(item) });
    // 转让：只有帮主、且对方不是自己
    if (guild.myRank === GUILD_RANK.LEADER && !self) {
      buttons.push({ text: texts.transfer, tone: "ghost", onTap: () => this.askTransfer(item) });
    }
    // 任命 / 卸任副帮主（#871）：只有帮主能派、对方不是自己也不是帮主
    if (guild.canAppoint && !self && item.rank !== GUILD_RANK.LEADER) {
      const isVice = item.rank === GUILD_RANK.VICE;
      buttons.push({
        text: isVice ? texts.demote : texts.appoint,
        tone: "ghost",
        onTap: () => void this.appoint(item, isVice),
      });
    }
    return {
      name: self ? `${item.name}${texts.selfSuffix}` : item.name,
      // 等级统一格式（#2097）：整串「N转M级[累计T级]」
      meta: this.text(texts.memberMeta, {
        level: roleLevelText({ reborn: item.reborn, level: item.level, totalLevel: item.totalLevel }),
        rank: item.rankLabel,
      }),
      avatar: item.occupation ? item.occupation.slice(0, 1) : "",
      self,
      badge: self ? item.rankLabel : "",
      buttons,
    };
  }

  /** 申请行：申请人 / 等级 · 留言 + 通过 / 拒绝 */
  private applicantRowData(item: GuildApplication): SocialRowData {
    const texts = guildTexts;
    const applicantLevel = roleLevelText({ reborn: item.reborn, level: item.level, totalLevel: item.totalLevel });
    return {
      name: item.name,
      meta: item.message
        ? this.text(texts.applicantMetaWithMessage, { level: applicantLevel, message: item.message })
        : this.text(texts.applicantMeta, { level: applicantLevel }),
      avatar: "",
      buttons: [
        { text: texts.reject, tone: "ghost", onTap: () => void this.review(item, false) },
        { text: texts.accept, tone: "gold", onTap: () => void this.review(item, true) },
      ],
    };
  }

  //#endregion

  //#region 动作（全部直接打服务端，成功后重画）

  /** 建帮：客户端只挡长度，重名 / 已在帮会里都由服务端判 */
  private async createGuild(name: string) {
    if (name.length < guildRules.nameMin || name.length > guildRules.nameMax) {
      GameUiHelper.createErrorTipText(this.text(guildTexts.nameRule, { min: guildRules.nameMin, max: guildRules.nameMax }));
      return;
    }
    try {
      await GuildApi.create({ name });
      GameUiHelper.createTipText(guildTexts.createdTip);
      // 建帮换了我的 guildId：地图上「同帮的人名字是蓝的」判定要立刻跟上
      void SocialStore.refresh();
      await this.reload();
    } catch {
      // 提示已由全局出口弹出（重名 50102 / 已在帮会 50103 等），界面保持不变
    }
  }

  /** 申请入帮：成功后这一行的键换成「已申请」（不重画整页，免得列表跳回顶部） */
  private async applyTo(guild: GuildSummary) {
    if (this.appliedGuildIds.has(guild.id)) return;
    try {
      await GuildApi.apply(guild.id, {});
      this.appliedGuildIds.add(guild.id);
      GameUiHelper.createTipText(guildTexts.appliedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 审批：通过 / 拒绝都返回最新的「我」（成员名单与申请列表会同时变） */
  private async review(applicant: GuildApplication, approve: boolean) {
    try {
      this.myGuild = await GuildApi.review(applicant.roleId, { approve });
      this.render();
    } catch {
      // 同上
    }
  }

  /** 改公告（空串 = 清空） */
  private async saveNotice(notice: string) {
    try {
      this.myGuild = await GuildApi.notice({ notice });
      this.noticeEditing = false;
      GameUiHelper.createTipText(guildTexts.noticeSaved);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 踢人 */
  private async kick(member: GuildMember) {
    try {
      this.myGuild = await GuildApi.kick(member.roleId);
      GameUiHelper.createTipText(guildTexts.kickedTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /** 转让帮主（双方职位互换，我变成普通成员） */
  private async transfer(member: GuildMember) {
    try {
      this.myGuild = await GuildApi.transfer({ roleId: member.roleId });
      GameUiHelper.createTipText(guildTexts.transferredTip);
      this.render();
    } catch {
      // 同上
    }
  }

  /**
   * 任命 / 卸任副帮主（#871；仅帮主）
   *
   * 名额由服务端判，满了报 50148 —— 客户端不提前数人数（那等于把「几个副帮主算满」写死一遍）。
   */
  private async appoint(member: GuildMember, dismiss: boolean) {
    try {
      this.myGuild = await GuildApi.appoint({ roleId: member.roleId, rank: dismiss ? GUILD_RANK.MEMBER : GUILD_RANK.VICE });
      GameUiHelper.createTipText(dismiss ? guildTexts.demotedTip : guildTexts.appointedTip);
      this.render();
    } catch {
      // 同上（50148 名额已满 / 50108 目标不合法都由全局出口提示）
    }
  }

  /** 退出帮会（帮主走不到这里：只有成员才看得到退出按钮） */
  private async leave() {
    try {
      await GuildApi.leave();
      GameUiHelper.createTipText(guildTexts.leftTip);
      void SocialStore.refresh();
      await this.reload();
    } catch {
      // 同上
    }
  }

  /** 解散帮会（仅帮主；成员与待审批申请由外键级联清除） */
  private async disband() {
    try {
      await GuildApi.disband();
      GameUiHelper.createTipText(guildTexts.disbandedTip);
      void SocialStore.refresh();
      await this.reload();
    } catch {
      // 同上
    }
  }

  //#endregion

  //#region prefab 路径的按钮入口

  /**
   * 三处按钮的无参接线点
   *
   * 输入框与当前帮会都是**实例状态**，接线时还不可靠（prefab 在 mount 时就接，数据要等
   * `GuildApi.mine()` 回来），所以一律在点击时读字段。
   */
  private submitCreate(): void {
    const name = (this.view?.nameInput?.editBox?.string ?? "").trim();
    void this.createGuild(name);
  }

  /** 进编辑态（点「编辑」：正文收起来，输入框带着现有公告） */
  private beginNoticeEdit(): void {
    const guild = this.myGuild;
    if (!guild || !guild.canManage) return;
    this.noticeEditing = true;
    this.render();
  }

  private submitNotice(): void {
    const notice = (this.view?.noticeInput?.editBox?.string ?? "").trim();
    void this.saveNotice(notice);
  }

  private askLeaveCurrent(): void {
    if (this.myGuild) this.askLeave(this.myGuild);
  }

  private askDisbandCurrent(): void {
    if (this.myGuild) this.askDisband(this.myGuild);
  }

  //#endregion

  //#region 二次确认（不可恢复 / 影响他人的操作先问一句）

  private askLeave(guild: MyGuild) {
    this.confirm(guildTexts.confirmLeaveTitle, this.text(guildTexts.confirmLeaveText, { name: guild.name }), () => void this.leave());
  }

  private askDisband(guild: MyGuild) {
    this.confirm(guildTexts.confirmDisbandTitle, this.text(guildTexts.confirmDisbandText, { name: guild.name }), () => void this.disband());
  }

  private askKick(member: GuildMember) {
    this.confirm(guildTexts.confirmKickTitle, this.text(guildTexts.confirmKickText, { name: member.name }), () => void this.kick(member));
  }

  private askTransfer(member: GuildMember) {
    this.confirm(guildTexts.confirmTransferTitle, this.text(guildTexts.confirmTransferText, { name: member.name }), () =>
      void this.transfer(member),
    );
  }

  /** 弹一个确认框（同构段委托 ConfirmHost；确定/取消都由确认框关掉自己后再回调） */
  private confirm(title: string, message: string, onConfirm: () => void) {
    this.confirmHost.confirm(title, message, onConfirm);
  }

  /** 收掉确认框（关弹窗 / 再弹一个之前调用；没开着时什么也不做） */
  private closeConfirm() {
    this.confirmHost.closeConfirm();
  }

  //#endregion

  /** 文案模板替换（模板集中在 configs/social.ts 的 guildTexts） */
  private text(template: string, params: Record<string, string | number>) {
    return Object.keys(params).reduce((acc, key) => acc.split(`{${key}}`).join(String(params[key])), template);
  }

  /**
   * 建帮门槛的一句话（#872）：「10 级 + 100000 绑定元宝」，两项都为 0 时返回空串
   *
   * 数字来自 `guildRules`（登录时由快照覆写，与服务端同一个来源）。这里只做拼接与
   * 「哪一项该出现」的判断 —— 门槛本身由服务端判，客户端写错也放不进去人。
   */
  private createRequirementText(): string {
    const texts = guildTexts;
    const parts: string[] = [];
    if (guildRules.createLevelMin > 0) parts.push(this.text(texts.createNeedLevel, { level: guildRules.createLevelMin }));
    if (guildRules.createCostBindGold > 0)
      parts.push(this.text(texts.createNeedBindGold, { amount: guildRules.createCostBindGold }));
    return parts.join(texts.createNeedJoin);
  }
}
