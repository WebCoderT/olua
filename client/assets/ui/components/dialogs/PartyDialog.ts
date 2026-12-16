import { instantiate, isValid, Label, Node, ScrollView, Size, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import PartyStore from "../../core/PartyStore";
import SocialStore from "../../core/SocialStore";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import UiHelper from "../../helpers/UiHelper";
import CombatChannel, { PARTY_ACTION } from "../../utils/net/CombatChannel";
import type { PartyAction, PartyInvite, PartyMemberEntry } from "../../utils/net/CombatChannel";
import { relationLabels, partyTexts as texts } from "../../../configs/social";
import { T } from "../../../configs/tokens";
import { clearChildren, hideStaticPreview } from "../../utils/node/NodeTree";
import BaseDialog, { ConfirmHost, createListEmpty } from "./dialog-kit";
import PartyBody from "./PartyBody";
import TabItem from "./TabItem";
import { createRoundedPanel, createTabStrip, paintTabStrip } from "./tab-kit";
import { roleLevelText } from "../../core/role-level-text";

/** 两个页签（成员 / 邀请） */
type PartyTab = "members" | "invite";

/** 页签顺序（与 PartyDialog.prefab 的 TabStrip.keys 烘值一一对应；partyTexts.tabs 只服务手拼兜底） */
const TABS: PartyTab[] = ["members", "invite"];

/**
 * 队伍弹窗几何（#1887 自 configs/layout/dialogs/social.ts 的 partyDialogLayout 内联）
 *
 * 手拼兜底路径仍在役（prefab 缺件时整窗按这里的几何现建，#1617），几何必须跟着代码走；
 * 配色走 tokens 直取。文案住 configs/social.ts 的 partyTexts（与 Game.ts 组合根的组队
 * 飘字共用一份）。prefab 路径（PartyDialog.prefab + PartyBody）的静态件摆位由
 * gen-party-board-prefabs.cjs 的镜像常量烘进 prefab，两边同改。
 */
const layout = {
  name: "party_dialog",
  title: "队 伍",
  size: new Size(600, 460),
  /** 页签（两枚 96 宽，与任务弹窗同款；头部下沿 225 − 小结 30 − 半行高 16 = 179） */
  tabs: {
    y: 158,
    size: new Size(96, 32),
    columns: [-51, 51],
    radius: T.radius.r2,
    activeFill: T.gold[4],
    activeText: T.surface[3],
    idleFill: T.surface[2],
    idleText: T.text[1],
    idleBorder: T.surface[3],
    fontSize: T.fontSize.f14,
  },
  /** 顶部小结（「3 / 4 人 · 同图 2 人」；没队伍时显示一句引导）—— 稿 `.psum` 在页签上方 */
  summary: { position: new Vec2(0, 122), size: new Size(556, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /** 成员 / 候选列表（稿 `.plist` 360 高，中心 -27） */
  list: { name: "party_member_list", position: new Vec2(0, -51), size: new Size(558, 320) },
  /** 成员行：名字 + 等级/状态（左）+ 动作按钮（右，最多两枚） */
  row: {
    size: new Size(552, 56),
    /** 列表空态提示行高（#1115 批次 4 收编组件内联的 32） */
    emptyHeight: 32,
    fill: T.surface[1],
    border: T.surface[3],
    radius: T.radius.r2,
    nameFontSize: T.fontSize.f13,
    metaFontSize: T.fontSize.f11,
    nameColor: T.text[1],
    metaColor: T.text[3],
    leaderColor: T.gold[4],
    offlineColor: T.text[4],
    /**
     * 动作按钮的水平中心（两枚时左右各一；一枚时用 actionX）
     * 小按钮宽 56.5：184 / 244 → 155.75~212.25 与 215.75~272.25，两枚间距 3.5、右缘留 3.75 不越行（#477）
     */
    actionX: 184,
    action2X: 244,
    /** 名字 / 次行的 x 见 quest 行的注释：文本框左缘 + 16 = 行内左缘（552 宽 → x = −100，宽 320） */
    nameX: -100,
    nameSize: new Size(320, 20),
    metaX: -100,
    metaSize: new Size(320, 18),
  },
  /** 邀请行（队伍页顶部的「某人邀请你」，高一点点放两枚按钮） */
  inviteRow: {
    size: new Size(552, 52),
    fill: T.surface[2],
    border: T.gold[2],
    radius: T.radius.r2,
    acceptX: 150,
    declineX: 232,
    /** 同上：文本框左缘 + 16 = 行内左缘（x = −100，宽 320），两枚小按钮落在 121.75~260.25 不越行 */
    nameX: -100,
    /** 标题 / 提示两行的中心 y（#1115 批次 3 收编组件内联的 10 / -12） */
    titleY: 10,
    hintY: -12,
    nameSize: new Size(320, 20),
    textFontSize: T.fontSize.f12,
  },
  /** 底部按钮（邀请 / 退出 / 解散；不是队长的「解散」不画）—— 列表底 -207 − 12 − 半高 15 = -234 */
  footer: {
    invite: new Vec2(-150, -206),
    leave: new Vec2(0, -206),
    disband: new Vec2(150, -206),
  },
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
  /** 底部按钮容器（身份变化时整份重画：队长多一枚「解散」） */
  private footer: Node | null = null;
  /** 当前页签 */
  private tab: PartyTab = "members";
  private tabNodes = new Map<PartyTab, Node>();
  private tabLabels = new Map<PartyTab, Node>();
  /** prefab 路径的实体页签（与 tabNodes 二选一） */
  private tabItems = new Map<PartyTab, TabItem>();
  /** 本体（prefab 注入成功时非空；缺件时保持 null 走旧路径） */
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
      // prefab 路径：页签与底部三键都是实体节点，只接线；缺件才退回手拼
      if (!this.mountPrefab()) {
        this.createTabs();
        this.paintFooter();
      }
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
   * 挂本体 prefab（#1617 批 4b）
   *
   * prefab 里页签 / 小结 / 列表视口 / 底部三键都是**实体节点**，这里只接线与摆位无关的
   * 那部分（文案、点击、显隐）；缺件一律退回旧路径 —— 弹窗不能因为 prefab 打不开。
   */
  private mountPrefab(): boolean {
    const prefab = PartyBody.getPrefab();
    if (!prefab) {
      console.warn("PartyDialog: partyDialogPrefab 未注入（Game.partyDialogPrefab），退回代码手拼（#1617）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(PartyBody);
    if (!view || !view.isComplete()) {
      console.warn("PartyDialog: prefab @property 引用不全，退回代码手拼（#1617）");
      node.destroy();
      return false;
    }
    this.view = view;
    hideStaticPreview(view.summaryNode);
    // 页签（#1681）：一条 TabsAnchor 实例装两颗页签，文案 / 选中 / 回调一次交全；
    // 仍留 tabItems 这张表 —— paintTabs() 与 tab-kit 旧路径共用同一套重画口径。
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
    // 底部三键：位置归 layout.footer，显隐归 paintFooter（身份变了只切 active）
    view.footInvite?.onTap(() => this.select("invite"), this);
    view.footLeave?.onTap(() => this.leave(), this);
    view.footDisband?.onTap(() => this.disband(), this);
    this.dialog!.addChild(node);
    return true;
  }

  private createTabs() {
    const dialog = this.dialog;
    if (!dialog) return;
    const { nodes, labels } = createTabStrip(dialog, layout.name, TABS, texts.tabs, layout.tabs, (tab) => this.select(tab));
    this.tabNodes = nodes;
    this.tabLabels = labels;
  }

  private select(tab: PartyTab) {
    this.tab = tab;
    this.paintTabs();
    this.refreshTabCaptions();
    this.render();
  }

  private paintTabs() {
    // prefab 路径：两态的底与字色由 TabItem 自己画（#1617）；旧路径仍重画手拼页签
    if (this.view) {
      TABS.forEach((tab) => this.tabItems.get(tab)?.setActive(tab === this.tab));
      return;
    }
    paintTabStrip(this.tabNodes, this.tabLabels, TABS, this.tab, layout.tabs);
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
      const item = this.tabItems.get(tab);
      if (item) {
        item.setText(text);
        return;
      }
      const labelNode = this.tabLabels.get(tab);
      if (!labelNode || !isValid(labelNode)) return;
      const label = labelNode.getComponent(Label);
      if (!label) return;
      label.string = text;
    });
  }

  //#endregion

  //#region 渲染

  private render() {
    const body = this.body;
    if (!body || !isValid(body)) return;
    // 旧路径每次整块重画（摘要 + 列表）；prefab 路径 body 是空容器，静态件都在 dialog 上
    if (!this.view) clearChildren(body);
    this.renderSummary();
    this.paintFooter();
    const content = this.prepareContent();
    if (!content) return;
    if (this.tab === "members") this.renderMembers(content);
    else this.renderCandidates(content);
  }

  /**
   * 内容容器：prefab 路径用实体视口（只清行，滚动位置与视口本身都不重建）；
   * 旧路径留在 body 里现建一块 —— 两条路都只把行挂到 content 上。
   */
  private prepareContent(): Node | null {
    if (this.view) {
      clearChildren(this.view.content!);
      return this.view.content;
    }
    const body = this.body;
    if (!body || !isValid(body)) return null;
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size);
    body.addChild(list);
    return list.getComponent(ScrollView)?.content ?? null;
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
    if (this.view) {
      this.view.setSummary(text);
      return;
    }
    const body = this.body;
    if (!body) return;
    body.addChild(
      UiHelper.createLabel("party_summary", text, layout.summary.color, layout.summary.fontSize, layout.summary.position, layout.summary.size),
    );
  }

  /** 成员页：待处理邀请在前（有时效，先处理），然后是成员名单 */
  private renderMembers(content: Node) {
    const invites = PartyStore.pendingInvites();
    invites.forEach((invite) => content.addChild(this.createInviteRow(invite)));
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
      content.addChild(this.createMemberRow(member, myRoleId));
    });
    if (others === 0) content.addChild(this.createEmpty(layout.name, texts.memberEmpty));
  }

  /** 邀请页：附近的人（同图才拉得到 —— 跨图邀请没有意义，服务端也只看得到在线的） */
  private renderCandidates(content: Node) {
    const list = this.invitable();
    if (list.length === 0) {
      content.addChild(this.createEmpty(layout.name, texts.inviteEmpty));
      return;
    }
    list.forEach((player) => content.addChild(this.createCandidateRow(player)));
  }

  /** 一条待处理邀请：谁邀请的 + 「同意 / 拒绝」 */
  private createInviteRow(invite: PartyInvite) {
    const row = layout.inviteRow;
    const node = createRoundedPanel(`party_invite_${invite.fromRoleId}`, row.size, row.fill, row.border, row.radius);
    const title = texts.inviteTitle
      .split("{name}")
      .join(invite.fromName)
      .split("{count}")
      .join(`${invite.memberCount}`)
      .split("{limit}")
      .join(`${invite.limit}`);
    node.addChild(
      UiHelper.createLabel(`party_invite_title_${invite.fromRoleId}`, title, layout.row.leaderColor, row.textFontSize, new Vec2(row.nameX, row.titleY), row.nameSize, Label.HorizontalAlign.LEFT),
    );
    node.addChild(
      UiHelper.createLabel(`party_invite_hint_${invite.fromRoleId}`, texts.inviteHint, layout.row.metaColor, layout.row.metaFontSize, new Vec2(row.nameX, row.hintY), row.nameSize, Label.HorizontalAlign.LEFT),
    );
    node.addChild(this.createAction(`party_accept_${invite.fromRoleId}`, texts.accept, new Vec2(row.acceptX, 0), () => this.accept(invite)));
    node.addChild(this.createAction(`party_decline_${invite.fromRoleId}`, texts.decline, new Vec2(row.declineX, 0), () => this.decline(invite)));
    return node;
  }

  /** 一名队友：名字 + 等级/状态；队长对别人多「转让 / 踢出」 */
  private createMemberRow(member: PartyMemberEntry, myRoleId: string) {
    const row = layout.row;
    const isMe = !!myRoleId && member.roleId === myRoleId;
    const node = createRoundedPanel(`party_member_${member.roleId}`, row.size, row.fill, row.border, row.radius);
    const name = `${member.name}${isMe ? "（我）" : ""}`;
    node.addChild(
      UiHelper.createLabel(
        `party_member_name_${member.roleId}`,
        name,
        member.leader ? row.leaderColor : row.nameColor,
        row.nameFontSize,
        new Vec2(row.nameX, 12),
        row.nameSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    const state = this.stateOf(member);
    // 等级统一格式（#2097）：整串「N转M级[累计T级]」
    const meta = texts.memberMeta
      .split("{level}")
      .join(roleLevelText({ reborn: member.reborn, level: member.level, totalLevel: member.totalLevel }))
      .split("{state}")
      .join(state);
    node.addChild(
      UiHelper.createLabel(
        `party_member_meta_${member.roleId}`,
        meta,
        member.online ? row.metaColor : row.offlineColor,
        row.metaFontSize,
        new Vec2(row.metaX, -12),
        row.metaSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    // 队长对**别人**才有踢人 / 转让；对自己那行什么都不画（退出走底部按钮）
    if (PartyStore.isLeader() && !isMe) {
      node.addChild(this.createAction(`party_transfer_${member.roleId}`, texts.transfer, new Vec2(row.action2X, 0), () => this.transfer(member)));
      node.addChild(this.createAction(`party_kick_${member.roleId}`, texts.kick, new Vec2(row.actionX, 0), () => this.kick(member)));
    }
    return node;
  }

  /** 附近的一名玩家：名字 + 等级/关系 + 「邀请」 */
  private createCandidateRow(player: { roleId: string; name: string; relation: string }) {
    const row = layout.row;
    const node = createRoundedPanel(`party_candidate_${player.roleId}`, row.size, row.fill, row.border, row.radius);
    node.addChild(
      UiHelper.createLabel(
        `party_candidate_name_${player.roleId}`,
        player.name,
        row.nameColor,
        row.nameFontSize,
        new Vec2(row.nameX, 12),
        row.nameSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    const meta = texts.inviteMeta.split("{relation}").join(relationLabels[player.relation as keyof typeof relationLabels] ?? "");
    node.addChild(
      UiHelper.createLabel(
        `party_candidate_meta_${player.roleId}`,
        meta,
        row.metaColor,
        row.metaFontSize,
        new Vec2(row.metaX, -12),
        row.metaSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    if (PartyStore.has(player.roleId)) {
      node.addChild(
        UiHelper.createLabel(`party_candidate_in_${player.roleId}`, texts.invited, row.metaColor, row.metaFontSize, new Vec2(row.actionX, 0), new Size(80, 20)),
      );
    } else if (this.invited.has(player.roleId)) {
      // 灰字「等待回应」而不是「邀 请」：后者和旁边真按钮长得一样，玩家会以为还能再点（#498）
      node.addChild(
        UiHelper.createLabel(`party_candidate_wait_${player.roleId}`, texts.invitePending, row.metaColor, row.metaFontSize, new Vec2(row.actionX, 0), new Size(80, 20)),
      );
    } else {
      node.addChild(this.createAction(`party_invite_${player.roleId}`, texts.invite, new Vec2(row.actionX, 0), () => this.invite(player.roleId, player.name)));
    }
    return node;
  }

  //#endregion

  //#region 底部按钮

  /**
   * 底部按钮的绘制（身份变化时重画）
   *
   * 「解散」只在我是队长时出现 —— 队员点解散一定是 50124，画出来只会让人以为功能坏了。
   * prefab 路径三枚键是实体节点：只切 `active`，**位置不动**（与旧实现的固定三点一致），
   * 也不重建节点（旧路径每帧 destroy + 重建，切身份时列表外的三颗键会闪一下）。
   */
  private paintFooter() {
    if (this.view) {
      const inParty = PartyStore.inParty();
      this.view.setFooterVisible(inParty, inParty && PartyStore.isLeader());
      return;
    }
    const dialog = this.dialog;
    if (!dialog || !isValid(dialog)) return;
    if (this.footer && isValid(this.footer)) this.footer.destroy();
    const footer = UiHelper.createGroupNode("party_footer", new Vec2());
    this.footer = footer;
    footer.addChild(this.createAction("party_footer_invite", texts.invite, layout.footer.invite, () => this.select("invite")));
    if (PartyStore.inParty()) {
      footer.addChild(this.createAction("party_footer_leave", texts.leave, layout.footer.leave, () => this.leave()));
      if (PartyStore.isLeader()) {
        footer.addChild(this.createAction("party_footer_disband", texts.disband, layout.footer.disband, () => this.disband()));
      }
    }
    dialog.addChild(footer);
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
    return createListEmpty(`${name}_empty`, text, { color: layout.row.metaColor, fontSize: layout.row.metaFontSize, width: layout.row.size.width, height: layout.row.emptyHeight });
  }

  /** 行底板（圆角 + 填充 + 描边；尺寸与配色全来自 layout） */

  /** 行内小按钮（复用 HUD 小按钮的外观，位置由调用方给） */
  private createAction(name: string, text: string, position: Vec2, onTap: () => void) {
    const button = GameUiHelper.createSmallButtion(name, text, position);
    button.on(Node.EventType.TOUCH_END, onTap, this);
    return button;
  }

  //#endregion

  /** 释放引用（关闭后） */
  protected reset() {
    // 关窗时把还挂着的确认框一起收掉（否则它留在屏幕上，对着已经关掉的弹窗做决定）
    this.closeConfirm();
    this.footer = null;
    this.tab = "members";
    this.invited.clear();
    // 在途邀请也一并作废：面板关掉之后快照才到，不该再飘一句「已邀请」（玩家已经不在这个上下文里）
    this.pendingInvite = null;
    this.tabNodes.clear();
    this.tabLabels.clear();
    this.tabItems.clear();
    this.view = null;
  }
}
