import { instantiate, isValid, Node, Prefab, Size } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import PartyStore from "../../core/PartyStore";
import SocialStore from "../../core/SocialStore";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import CombatChannel, { PARTY_ACTION } from "../../utils/net/CombatChannel";
import type { PartyAction, PartyInvite, PartyMemberEntry } from "../../utils/net/CombatChannel";
import { relationLabels, partyTexts as texts } from "../../../configs/social";
import { T } from "../../../configs/tokens";
import { clearChildren, hideStaticPreview } from "../../utils/node/NodeTree";
import BaseDialog, { ConfirmHost, createListEmpty } from "./dialog-kit";
import PartyBody from "./PartyBody";
import PartyRow, { PartyCandidateAction, PartyRowData, PartyRowHandlers } from "./PartyRow";
import TabItem from "./TabItem";
import { roleLevelText } from "../../core/role-level-text";

/** 两个页签（成员 / 邀请） */
type PartyTab = "members" | "invite";

/** 页签顺序（与 PartyDialog.prefab 的 TabStrip.keys 烘值一一对应） */
const TABS: PartyTab[] = ["members", "invite"];

/**
 * 队伍弹窗骨架几何（#1887 自 configs/layout/dialogs/social.ts 的 partyDialogLayout 内联）
 *
 * 静态件（页签 / 小结 / 视口 / 底部三键 / 三种数据行）全烘在 PartyDialog.prefab 与
 * PartyRow.prefab（由 gen-party-board-prefabs.cjs / gen-party-row-prefab.cjs 的镜像常量生成）。
 * 数据行的几何 / 配色 / 字号已随 #2218 迁入 PartyRow.prefab，这里只留外壳必需的 name/title/size
 * 与空态文案的样式（空态走 dialog-kit.createListEmpty，属 #2213 P1 子项，本刀不动）。
 * prefab 未注入即 fail-fast（#1857），无手拼兜底路径。文案住 configs/social.ts 的 partyTexts。
 */
const layout = {
  name: "party_dialog",
  title: "队 伍",
  size: new Size(600, 460),
};

/** 空列表的一句灰字样式（dialog-kit.createListEmpty 入参；样式归它，本刀不碰） */
const emptyStyle = {
  color: T.text[3],
  fontSize: T.fontSize.f11,
  width: 552,
  height: 32,
};

/**
 * 队伍弹窗（#399：成员 / 邀请 / 退出 / 解散 / 踢人 / 转让）
 *
 * ## 数据从哪来
 * 全部来自 `PartyStore`（realtime `party` 帧 + `partyInvite` 帧的落点）。
 * 弹窗**不主动拉快照**：队伍状态是「变化即推」的，打开面板时看到的已经是最新的那份；
 * 进图 / 重连时服务端会补一份（见服务端 `pushSnapshotToAccount`），所以也没有「面板空着但我在队里」的窗口。
 *
 * ## 为什么动作都走帧
 * 邀请必须即时送达别人的屏幕，而 HTTP 与 WS 在两个进程里 —— 走帧是唯一能立刻送达的路。
 * 与聊天（#395）、拉黑（#398）同一取舍。发送失败（通道没连上）只提示一句，不假装成功。
 *
 * ## 谁的按钮能点
 * 服务端是唯一裁判（`PARTY_NOT_LEADER` 等码会拒绝），这里只按身份**画**：
 * 队长多「踢出 / 转让」「解散」，队员只有「退出」。画错最多是点一下被拒，
 * 但反过来（该有的按钮没画）玩家会以为功能不存在 —— 所以宁可多画。
 */
export default class PartyDialog extends BaseDialog {
  /** 当前页签 */
  private tab: PartyTab = "members";
  /** prefab 的实体页签（选中态 / 角标都走它，#2216 起为唯一路径） */
  private tabItems = new Map<PartyTab, TabItem>();
  /** 本体（prefab 注入失败即 fail-fast，#1857；不再有 nil 降级路径） */
  private view: PartyBody | null = null;
  /** PartyStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;
  /** 我这一页里已经邀请过的人（30 秒内不重复发；面板关掉就清） */
  private invited = new Set<string>();
  /**
   * 在途的邀请（**等服务端的队伍快照来确认**）
   *
   * #498：邀请是乐观 UI 的高危区 —— 帧发出去不等于服务端接受（已满 / 拉黑 / 对方离线…），
   * 而原先在发送成功的**同一刻**就飘「已邀请」并把候选行改成「等待」，被拒后两者都不撤回，
   * 于是「已邀请「xxx」」和「对方不在线」同屏打脸。
   *
   * 服务端的行为正好能当确认信号：**成功一定给发起人回一份队伍快照**
   * （`invite()` 末尾的 `sendSnapshotTo([actor.roleId])`），所有拒绝分支都直接 return、不发快照。
   * 所以这里先只记「在途」，快照到了才宣布成功。
   *
   * 只允许一份在途邀请：这样「快照 ↔ 邀请」是一对一的，不会出现「一个快照把两条邀请都确认了」。
   */
  private pendingInvite: { roleId: string; name: string; at: number } | null = null;
  /** 确认框（踢出 / 解散；同构段收在 ConfirmHost，#1857 批 6） */
  private confirmHost = new ConfirmHost();
  /** 在途邀请的确认窗口（毫秒）：超窗的快照算别的原因引起的队伍变化，不当确认 */
  private static readonly INVITE_CONFIRM_MS = 1500;

  /** 打开 / 关闭弹窗（重复点即关闭） */
  open() {
    this.openFrame(layout, () => {
      // 页签与底部三键都是实体节点，只接线；缺件即 fail-fast（#1857）
      this.mountPrefab();
      this.unsubscribe = PartyStore.onChange(() => {
        // 顺序有意义：先确认在途邀请（可能要飘一句「已邀请」），再按最新数据重画
        this.confirmPendingInvite();
        this.refreshTabCaptions();
        this.render();
      });
      // 默认停在「成员」：打开队伍面板的人先想知道「队里现在有谁」
      this.select("members");
    });
  }

  /** 关闭弹窗时退订（销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /** 是否开着（Game 里据此决定要不要把邀请提示顶到面板上） */
  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 页签

  /**
   * 挂本体 prefab（#1617 批 4b；#2216 起 fail-fast）
   *
   * prefab 里页签 / 小结 / 列表视口 / 底部三键都是**实体节点**，这里只接线（文案、点击、显隐）。
   * 缺件（场景没绑 / @property 没连）按 #1857 直接抛错 —— 修绑定，不再退回 tab-kit 手拼。
   */
  private mountPrefab(): void {
    const prefab = PartyBody.getPrefab();
    if (!prefab) {
      throw new Error("[party] PartyDialog.prefab not injected: Game.scene partyDialogPrefab unbound (#1857 fail fast)");
    }
    const node = instantiate(prefab);
    const view = node.getComponent(PartyBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[party] PartyDialog.prefab incomplete @property refs (tabBar / summary / scroll / content / footer), fail fast (#1857)");
    }
    this.view = view;
    hideStaticPreview(view.summaryNode);
    // 页签（#1681）：一条 TabsAnchor 实例装两颗页签，文案 / 选中 / 回调一次交全
    this.tabItems = new Map();
    const tabBar = view.tabBar;
    if (tabBar) {
      // 页签名与顺序烘在 PartyDialog.prefab 的 TabStrip.keys；角标只拼数字，静态中文读 prefab 原文
      tabBar.bindStatic({
        active: this.tab,
        namePrefix: layout.name,
        onSelect: (tab: PartyTab) => this.select(tab),
      });
      TABS.forEach((tab) => {
        const item = view.tabOf(tab);
        if (item) this.tabItems.set(tab, item);
      });
    }
    // 底部三键：位置烘在 prefab，显隐归 paintFooter（身份变了只切 active）
    view.footInvite?.onTap(() => this.select("invite"), this);
    view.footLeave?.onTap(() => this.leave(), this);
    view.footDisband?.onTap(() => this.disband(), this);
    this.dialog!.addChild(node);
  }

  private select(tab: PartyTab) {
    this.tab = tab;
    this.paintTabs();
    this.refreshTabCaptions();
    this.render();
  }

  private paintTabs() {
    // 两态的底与字色由 TabItem 自己画（#1617），这里只切 active
    TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
  }

  /** 页签角标：待处理邀请数 / 附近可邀请的人数（数字才值得提醒） */
  private refreshTabCaptions() {
    const counts: Record<PartyTab, number> = {
      members: PartyStore.pendingInvites().length,
      invite: this.invitable().length,
    };
    TABS.forEach((tab, index) => {
      const base = this.view?.tabBar?.bakedText(tab) ?? texts.tabs[index];
      const count = counts[tab];
      const text = count > 0 ? `${base}·${count}` : base;
      this.tabItems.get(tab)?.setText(text);
    });
  }

  //#endregion

  //#region 渲染

  private render() {
    // 静态件都在 dialog/prefab 上，body 只是运行时挂行的容器；这里只清行、填数据
    const view = this.view;
    if (!view || !view.content || !view.rowPrefab) {
      throw new Error("[party] PartyBody.rowPrefab / content 未绑，队伍行无法显示 —— 在 PartyDialog.prefab 的 PartyBody 上绑 PartyRow.prefab（#2218）");
    }
    const content = view.content;
    clearChildren(content);
    this.renderSummary();
    this.paintFooter();
    if (this.tab === "members") this.renderMembers(content, view.rowPrefab);
    else this.renderCandidates(content, view.rowPrefab);
  }

  /**
   * 建一行队伍数据：instantiate `PartyRow.prefab` + 填数据（#2218）
   *
   * 行底 / 两列文字 / 邀请标题提示 / 动作按钮全烘在 PartyRow.prefab，这里只把动态文本与
   * 状态交给 `PartyRow.apply()` —— 不 new 节点、不画 Graphics、不写坐标 / 尺寸 / 颜色。
   */
  private createRow(prefab: Prefab, name: string, data: PartyRowData, handlers: PartyRowHandlers): Node {
    const node = instantiate(prefab);
    node.name = name;
    const row = node.getComponent(PartyRow);
    if (!row || !row.isComplete()) {
      node.destroy();
      throw new Error("PartyRow.prefab @property 引用不全：两态行底 / 两档文字 / 邀请标题提示 / 动作按钮与灰字都要绑（#2218）");
    }
    row.apply(data, handlers);
    return node;
  }

  /** 顶部小结：在队伍里显示人数 / 同图人数，没队伍显示一句引导 */
  private renderSummary() {
    const snapshot = PartyStore.current();
    const text = snapshot
      ? texts.summary
          .split("{count}")
          .join(`${snapshot.members.length}`)
          .split("{limit}")
          .join(`${snapshot.limit}`)
          .split("{sameMap}")
          .join(`${PartyStore.sameMapCount()}`)
      : texts.solo;
    this.view?.setSummary(text);
  }

  /** 成员页：待处理邀请在前（有时效，先处理），然后是成员名单 */
  private renderMembers(content: Node, prefab: Prefab) {
    const invites = PartyStore.pendingInvites();
    invites.forEach((invite) => {
      const title = texts.inviteTitle
        .split("{name}")
        .join(invite.fromName)
        .split("{count}")
        .join(`${invite.memberCount}`)
        .split("{limit}")
        .join(`${invite.limit}`);
      content.addChild(
        this.createRow(
          prefab,
          `party_invite_${invite.fromRoleId}`,
          // 邀请行的标题 / 提示 / 按钮文案全烘在 prefab，这里只拼标题里的动态名字与人数
          { kind: "invite", name: "", meta: "", inviteTitle: title, leader: false, offline: false, leaderOps: false, inviteState: "invite" },
          { onAccept: () => this.accept(invite), onDecline: () => this.decline(invite) },
        ),
      );
    });
    const snapshot = PartyStore.current();
    if (!snapshot) {
      if (invites.length === 0) {
        // 没队伍时用 noPartyEmpty（中性占位）：memberEmpty 说的是「队伍里只有你一个人」，
        // 和顶部 solo 的「你还没有队伍」同屏就是两句互相打脸（#491）
        content.addChild(this.createEmpty(layout.name, texts.noPartyEmpty));
      }
      return;
    }
    const myRoleId = this.myRoleId();
    let others = 0;
    snapshot.members.forEach((member) => {
      if (member.roleId !== myRoleId) others += 1;
      const isMe = !!myRoleId && member.roleId === myRoleId;
      const name = `${member.name}${isMe ? "（我）" : ""}`;
      // 等级统一格式（#2097）：整串「N转M级[累计T级]」
      const meta = texts.memberMeta
        .split("{level}")
        .join(roleLevelText({ reborn: member.reborn, level: member.level, totalLevel: member.totalLevel }))
        .split("{state}")
        .join(this.stateOf(member));
      content.addChild(
        this.createRow(
          prefab,
          `party_member_${member.roleId}`,
          {
            kind: "member", name, meta, inviteTitle: "",
            leader: member.leader, offline: !member.online,
            // 队长对**别人**才有踢人 / 转让；对自己那行什么都不画（退出走底部按钮）
            leaderOps: PartyStore.isLeader() && !isMe,
            inviteState: "invite",
          },
          { onTransfer: () => this.transfer(member), onKick: () => this.kick(member) },
        ),
      );
    });
    if (others === 0) content.addChild(this.createEmpty(layout.name, texts.memberEmpty));
  }

  /** 邀请页：附近的人（同图才拉得到 —— 跨图邀请没有意义，服务端也只看得到在线的） */
  private renderCandidates(content: Node, prefab: Prefab) {
    const list = this.invitable();
    if (list.length === 0) {
      content.addChild(this.createEmpty(layout.name, texts.inviteEmpty));
      return;
    }
    list.forEach((player) => {
      const meta = texts.inviteMeta.split("{relation}").join(relationLabels[player.relation as keyof typeof relationLabels] ?? "");
      // 三态：已在队 / 已邀请等待回应（灰字，不绑点击）/ 可邀请（真按钮）—— 与 #498 口径一致
      const inviteState: PartyCandidateAction = PartyStore.has(player.roleId)
        ? "inParty"
        : this.invited.has(player.roleId)
          ? "wait"
          : "invite";
      content.addChild(
        this.createRow(
          prefab,
          `party_candidate_${player.roleId}`,
          { kind: "candidate", name: player.name, meta, inviteTitle: "", leader: false, offline: false, leaderOps: false, inviteState },
          { onInvite: () => this.invite(player.roleId, player.name) },
        ),
      );
    });
  }

  //#endregion

  //#region 底部按钮

  /**
   * 底部按钮显隐（身份变化时切 active）
   *
   * 「解散」只在我是队长时出现 —— 队员点解散一定是 50124，画出来只会让人以为功能坏了。
   * 三枚键是 prefab 的实体节点：只切 `active`，位置不动、不重建。
   */
  private paintFooter() {
    const inParty = PartyStore.inParty();
    this.view?.setFooterVisible(inParty, inParty && PartyStore.isLeader());
  }

  //#endregion

  //#region 动作

  /**
   * 邀请一个人（顺手建队由服务端做：邀请人没队伍时自动建一支并自任队长）
   *
   * 这里**只发帧**：成功与否由服务端说了算，等它回的快照来确认（见 `pendingInvite`）。
   * 发送失败（通道没连上）由 `send` 自己提示，不假装成功。
   */
  private invite(roleId: string, name: string): void {
    // 已有一份在途邀请就不再发：既防连点，也保证「快照 ↔ 邀请」一对一
    if (this.pendingInvite) return;
    if (!this.send(PARTY_ACTION.INVITE, roleId)) return;
    this.pendingInvite = { roleId, name, at: Date.now() };
  }

  /**
   * 快照到了 → 在途的邀请成立（服务端只在**成功**时回快照）
   *
   * 超窗口的快照不算（队伍因别的原因变化时也会来快照），此时静默丢弃在途记录：
   * 候选行从头到尾都是「邀请」按钮，玩家可以再点一次，屏幕上只会留下服务端给的拒绝原因。
   */
  private confirmPendingInvite(): void {
    const pending = this.pendingInvite;
    if (!pending) return;
    this.pendingInvite = null;
    if (Date.now() - pending.at > PartyDialog.INVITE_CONFIRM_MS) return;
    this.invited.add(pending.roleId);
    GameUiHelper.createTipText(texts.invitedTip.split("{name}").join(pending.name));
  }

  /** 同意一条邀请（成功与否看服务端：满员 / 已在别的队都会被拒） */
  private accept(invite: PartyInvite): void {
    if (!this.send(PARTY_ACTION.ACCEPT, invite.fromRoleId)) return;
    PartyStore.dropInvite(invite.fromRoleId);
  }

  /** 拒绝（静默：服务端把邀请摘掉就行，不必给对方提示） */
  private decline(invite: PartyInvite): void {
    if (!this.send(PARTY_ACTION.DECLINE, invite.fromRoleId)) return;
    PartyStore.dropInvite(invite.fromRoleId);
  }

  /**
   * 退出队伍
   *
   * 不在这里抢答「你已退出队伍」（原先是乐观飘字）：退队成功服务端会推一份空快照，
   * 组合根 `onParty` 已经按「before 有队、after 没队」飘了「你已不在队伍中」——
   * 两处都飘是重复；而失败时（比如服务端不认为你在队里）抢答的那句就是假话（#498 同一类）。
   */
  private leave(): void {
    this.send(PARTY_ACTION.LEAVE);
  }

  /** 踢出（稿 12 onote：踢出弹确认框；确认后才发帧） */
  private kick(member: PartyMemberEntry): void {
    this.confirm(
      texts.kickConfirmTitle,
      texts.kickConfirmText.split("{name}").join(member.name),
      () => void this.send(PARTY_ACTION.KICK, member.roleId),
    );
  }

  private transfer(member: PartyMemberEntry): void {
    if (!this.send(PARTY_ACTION.TRANSFER, member.roleId)) return;
    GameUiHelper.createTipText(texts.transferTip.split("{name}").join(member.name));
  }

  /** 解散（稿 12 onote：解散弹确认框；确认后才发帧，成功提示由快照变化驱动） */
  private disband(): void {
    this.confirm(texts.disbandConfirmTitle, texts.disbandConfirmText, () => {
      if (this.send(PARTY_ACTION.DISBAND)) GameUiHelper.createTipText(texts.disbandedTip);
    });
  }

  /** 弹一个确认框（同构段委托 ConfirmHost；确定/取消都由确认框关掉自己后再回调） */
  private confirm(title: string, message: string, onConfirm: () => void) {
    this.confirmHost.confirm(title, message, onConfirm);
  }

  /** 收掉确认框（关弹窗 / 再弹一个之前调用；没开着时什么也不做） */
  private closeConfirm() {
    this.confirmHost.closeConfirm();
  }

  /** 发一个动作（通道没连上就提示一句，别假装成功） */
  private send(action: PartyAction, roleId?: string): boolean {
    if (CombatChannel.sendParty(action, roleId)) return true;
    GameUiHelper.createTipText(texts.disconnectedTip);
    return false;
  }

  //#endregion

  //#region 零件

  /** 一名成员的第二行状态：队长 > 离线 > 异图 > 在线 */
  private stateOf(member: PartyMemberEntry): string {
    if (member.leader) return texts.stateLeader;
    if (!member.online) return texts.stateOffline;
    if (!member.sameMap) return texts.stateOtherMap;
    return texts.stateOnline;
  }

  /** 我自己的角色 id（标记「（我）」并隐藏对自己那行的踢人按钮；拿不到就不标） */
  private myRoleId(): string {
    const snapshot = SocialStore.get();
    return snapshot ? snapshot.myRoleId : "";
  }

  /** 可邀请的人：附近列表里排除自己与已在队里的人 */
  private invitable(): Array<{ roleId: string; name: string; relation: string }> {
    const myRoleId = this.myRoleId();
    return OtherPlayerManager.nearby()
      .filter((player) => player.roleId && player.roleId !== myRoleId && !PartyStore.has(player.roleId))
      .map((player) => ({ roleId: player.roleId, name: player.name, relation: player.relation }));
  }

  /** 空列表/空页的一句灰字 */
  private createEmpty(name: string, text: string) {
    return createListEmpty(`${name}_empty`, text, emptyStyle);
  }

  //#endregion

  /** 释放引用（关闭后） */
  protected reset() {
    // 关窗时把还挂着的确认框一起收掉（否则它留在屏幕上，对着已经关掉的弹窗做决定）
    this.closeConfirm();
    this.tab = "members";
    this.invited.clear();
    // 在途邀请也一并作废：面板关掉之后快照才到，不该再飘一句「已邀请」（玩家已经不在这个上下文里）
    this.pendingInvite = null;
    this.tabItems.clear();
    this.view = null;
  }
}
