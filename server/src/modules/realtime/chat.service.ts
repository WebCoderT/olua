import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { GuildRepository } from "../../database/repositories/guild.repository";
import { RoleRepository } from "../../database/repositories/role.repository";
import { WorldService } from "../world/world.service";
import { BlockService } from "./block.service";
import { PlayerPresenceService } from "./player-presence.service";
import {
  matchChatCommand,
  type ChatCommandMatch,
} from "../../common/constants/chat-commands";
import type { RealtimeChatEntry, RealtimeChatMessage } from "./realtime.protocol";

/** 说话人的身份快照（presence.identityOf 的返回形状；只读） */
interface SpeakerIdentity {
  zoneId: number;
  mapId: string;
  /** 房号（`zone:map:slot`，presence 算好的）—— 同图频道按它投递 */
  roomId: string;
  roleId: string;
  guildId: string;
  guildName: string;
  username: string;
}

/**
 * 聊天服务（#395：世界 / 同图 / 帮会 / 私聊四种频道的转发与限流）
 *
 * ## 权威边界
 * 聊天是**转发**不是存储：服务端不留历史（连内存都不留，见 issue #395 的取舍），
 * 只对每一条消息做四件事——身份核实、正文净化、限频、按频道选收件人。客户端的校验
 * （长度、频道名）只是省一次往返，**全部以这里为准**。
 *
 * ## 四个频道的口径（#876：世界与同图拆开；#958：全部收成「同区」）
 * - `world`：广播给**本区在场者**（`presence.presentAccountIdsOf(zoneId)`，进过图、不限图）——
 *   #876 之前 world 按图广播是名不副实（不同图的人互相看不到）；#958 起再收一层区：
 *   区是独立服，1 区的人不该看见 2 区的叫卖与对骂；
 * - `map`：广播给**同房**观看者（`world.viewersOf(identity.roomId)`，房号是 `zone:map:slot`）——
 *   #876 之前的 world 就是它，拆出来后「就近说话」的语义有了自己的频道；
 * - `guild`：转发给帮会全部在线成员。帮会身份**每次查库**（`guildOfRole` / `members`），
 *   不用在场的懒刷新缓存——准入判断错一次（刚退帮的人还能喊一嗓子）比一次 DB 读贵得多，
 *   而聊天本来就是限频之后的低频操作；投递前再校验「发送者区 = 帮会区」（#958），
 *   只有服务器运维手改库才会不一致，宁可拒掉也不跨区喊话；
 * - `private`：定向发给 `toRoleId` 对应的账号，**仅在线可达、不落库**（离线转 mail 是
 *   后续刀）。收件人不在线时整条拒绝（含发送者回显）——「发出去了但对面永远收不到」
 *   比「发不出去」更伤体验。找人只在同区找（#957），跨区与「查无此人」同一种回复。
 *
 * ## 屏蔽过滤（#398）
 * 世界 / 同图 / 帮会在投递前逐收件人判一次「他有没有拉黑发送者」，拉黑了就不发（`reachable`）。
 * 过滤**必须在服务端**：客户端根本不知道「谁拉黑了我」，让它过滤等于让它猜。
 *
 * ## 回显
 * 发送者自己也会收到这条帧（与收件人同形）：客户端只在收到帧时把消息上屏，
 * **不在发送时本地追加** —— 顺序、成功与否、帮会名都以服务端回的为准，两端不会各说各话。
 *
 * ## 聊天指令
 * 正文命中 `CHAT_COMMANDS` 里的前缀（如 `#test_dungeon:12`）时**不进频道路由、不广播**：
 * 直接交给 `onCommand`（`RealtimeService` 接上，执行对应动作并回帧）。匹配在限频之后、
 * 选频道之前 —— 指令也吃聊天限频，且与发在哪个频道无关。没命中的文本照常走聊天。
 */
@Injectable()
export class ChatService implements OnApplicationShutdown {
  /** 限频滑窗内每账号的发送时刻（dropAccount / shutdown 时清掉） */
  private readonly sentAt = new Map<string, number[]>();

  /** 投递出口：按账号列表发同一帧（RealtimeService 接到自己的连接表上） */
  onDeliver: ((accountIds: string[], entry: RealtimeChatEntry) => void) | null = null;

  /** 拒绝出口：给发送者回一条 error 帧（低频操作，值得明确告知而不是悄悄丢弃） */
  onReject: ((accountId: string, message: string) => void) | null = null;

  /**
   * 指令出口（`RealtimeService` 接到自己的处理函数上）：正文命中聊天指令时由这里接管，
   * 不走频道投递。`ChatService` 只做文本匹配，不知道任何指令的业务含义。
   */
  onCommand: ((accountId: string, match: ChatCommandMatch) => void) | null = null;

  /**
   * 连接在不在（私聊的「对方在线吗」判据；RealtimeService 接到自己的连接表上）
   *
   * ChatService 刻意不持有连接表：那是通道的私产，这里只要一个布尔答案。
   */
  isConnected: ((accountId: string) => boolean) | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly presence: PlayerPresenceService,
    private readonly world: WorldService,
    private readonly guilds: GuildRepository,
    private readonly roles: RoleRepository,
    private readonly blocks: BlockService,
  ) {}

  onApplicationShutdown(): void {
    this.sentAt.clear();
  }

  /** 连接断开 / 被踢时限频窗口一并清掉（重连是新会话，不该背旧窗口） */
  dropAccount(accountId: string): void {
    this.sentAt.delete(accountId);
  }

  /** 处理一条来自客户端的聊天消息（已过 JSON 解析；内容合法性全部在这里判） */
  say(accountId: string, request: RealtimeChatMessage["data"]): void {
    const identity = this.presence.identityOf(accountId);
    if (!identity || !identity.roleId) {
      this.reject(accountId, "还没进入世界，无法发言");
      return;
    }

    const text = this.sanitize(request.text);
    if (!text) {
      this.reject(accountId, "消息不能为空");
      return;
    }
    if (text.length > this.maxLength()) {
      this.reject(accountId, `消息最长 ${this.maxLength()} 字`);
      return;
    }
    if (!this.allowSend(accountId)) {
      this.reject(accountId, "发言太频繁，稍后再试");
      return;
    }
    // 聊天指令：命中登记的前缀就当指令执行（不广播、不按频道分流）；没命中照常走聊天
    const command = matchChatCommand(text);
    if (command) {
      if (this.onCommand) this.onCommand(accountId, command);
      else this.reject(accountId, "指令功能暂不可用");
      return;
    }

    switch (request.channel) {
      case "world":
        this.sayWorld(accountId, identity, text);
        return;
      case "map":
        this.sayMap(accountId, identity, text);
        return;
      case "guild":
        this.sayGuild(accountId, identity, text);
        return;
      case "private":
        this.sayPrivate(accountId, identity, text, request.toRoleId ?? "");
        return;
      default:
        this.reject(accountId, "不认识的频道");
    }
  }

  //#region 四个频道

  /** 世界频道：**本区**在场者（发送者一定在集合里，天然带回显；屏蔽过滤照走） */
  private sayWorld(accountId: string, identity: SpeakerIdentity, text: string): void {
    this.deliver(this.reachable(this.presence.presentAccountIdsOf(identity.zoneId), accountId, identity), accountId, identity, {
      channel: "world",
      text,
      from: { guildName: identity.guildName },
    });
  }

  /** 同图频道：同房观看者（发送者也在观看者集合里，天然带回显） */
  private sayMap(accountId: string, identity: SpeakerIdentity, text: string): void {
    this.deliver(this.reachable([...this.world.viewersOf(identity.roomId)], accountId, identity), accountId, identity, {
      channel: "map",
      text,
      from: { guildName: identity.guildName },
    });
  }

  /** 帮会频道：帮会全部在线成员（成员身份以库为准；帮会名用库里现查的，不用缓存值） */
  private sayGuild(accountId: string, identity: SpeakerIdentity, text: string): void {
    const guild = this.guilds.guildOfRole(identity.roleId);
    if (!guild) {
      this.reject(accountId, "你还没有帮会，帮会频道不可用");
      return;
    }
    // 帮会不跨区（#958）：成员表已经按区收口，这里是「发送者站错了区」的兜底
    // （合区 / 维护中手改库才会不一致）。拒掉而不是照发：一条跨区消息会带出别区的帮会名。
    if (guild.zone_id !== identity.zoneId) {
      this.reject(accountId, "这个帮会不属于当前区服，帮会频道不可用");
      return;
    }
    const roleIds = this.guilds.members(guild.id).map((member) => member.role_id);
    const accountIds = this.roles.findManyByIds(roleIds).map((role) => role.account_id);
    this.deliver(this.reachable(accountIds, accountId, identity), accountId, identity, {
      channel: "guild",
      text,
      from: { guildName: guild.name },
    });
  }

  /** 私聊：定向发给收件人 + 给发送者回显；收件人不在线整条拒绝 */
  private sayPrivate(accountId: string, identity: SpeakerIdentity, text: string, toRoleId: string): void {
    if (!toRoleId) {
      this.reject(accountId, "缺少私聊对象");
      return;
    }
    // 只在同一区里找（#957）：跨区私聊与「查无此人」同一种回复，不泄露别区有没有这个 id
    const target = this.roles.findById(identity.zoneId, toRoleId);
    if (!target) {
      this.reject(accountId, "查无此人");
      return;
    }
    if (target.id === identity.roleId) {
      this.reject(accountId, "不能私聊自己");
      return;
    }
    // 屏蔽（#398）：两个方向都挡，但**说法不一样**
    // - 他拉黑了我 → 说「不在线」：告诉他「你被拉黑了」等于把屏蔽变成一条可观测的信号，
    //   换个号再来的人反而被引导了；
    // - 我拉黑了他 → 明说：这是我自己的设置，玩家需要知道「为什么发不出去」以及怎么解除。
    if (this.blocks.hiddenFor(target.id, identity.roleId)) {
      this.reject(accountId, "对方不在线，消息没有送达");
      return;
    }
    if (this.blocks.hiddenFor(identity.roleId, target.id)) {
      this.reject(accountId, "你已把对方拉黑，先解除才能私聊");
      return;
    }
    // 仅在线可达（issue #395 的口径）：收件人不在线整条拒绝（含发送者回显）——
    // 「发出去了但对面永远收不到」比「发不出去」更伤体验；离线转 mail 是后续刀
    if (!this.isConnected || !this.isConnected(target.account_id)) {
      this.reject(accountId, "对方不在线，消息没有送达");
      return;
    }
    this.deliver([target.account_id, accountId], accountId, identity, {
      channel: "private",
      text,
      from: { guildName: identity.guildName },
      to: { accountId: target.account_id, roleId: target.id, username: target.name },
    });
  }

  //#endregion

  //#region 内部

  /**
   * 从收件人里剔掉「拉黑了发送者」的账号（#398）
   *
   * 只认一个方向：**收件人拉黑了发送者 → 他收不到**。反过来（发送者拉黑了收件人）
   * 不在这里处理 —— 那时发送者自己要不要看到回显是另一件事（私聊里显式判了）。
   * 拿不到在场身份（还没 worldJoin 的旁观者）按「没拉黑」处理：宁可多送一帧，
   * 也不要把一个缺字段的人静音。
   */
  private reachable(accountIds: string[], senderAccountId: string, sender: SpeakerIdentity): string[] {
    return accountIds.filter((id) => {
      // 发送者自己的回显永远发（他拉黑了谁不影响「我这条发出去了」这件事）
      if (id === senderAccountId) return true;
      const viewerRoleId = this.presence.identityOf(id)?.roleId ?? "";
      return !this.blocks.hiddenFor(viewerRoleId, sender.roleId);
    });
  }

  /**
   * 投递一帧（组好完整的 entry 交给出口；接收方是否真的连着由 RealtimeService 判）
   *
   * 接收方列表里必须包含发送者自己（世界 / 同图 / 帮会天然如此；私聊显式带上）——
   * 客户端只在收到帧时上屏，回显就是「服务端确认过的成功」。
   */
  private deliver(
    accountIds: string[],
    senderAccountId: string,
    identity: SpeakerIdentity,
    partial: Pick<RealtimeChatEntry, "channel" | "text"> & {
      from: Pick<RealtimeChatEntry["from"], "guildName">;
      to?: RealtimeChatEntry["to"];
    },
  ): void {
    if (!this.onDeliver) return;
    this.onDeliver(accountIds, {
      ...partial,
      ts: Date.now(),
      from: {
        accountId: senderAccountId,
        roleId: identity.roleId,
        username: identity.username,
        guildName: partial.from.guildName,
      },
    });
  }

  /** 正文净化：去首尾空白 + 折叠连续空白；敏感词过滤在此占位（首版无词表） */
  private sanitize(text: unknown): string {
    if (typeof text !== "string") return "";
    // 敏感词 hook：未来在这里替换 / 拒绝词表命中（词表进配置或管理端，另开刀）
    return text.replace(/\s+/g, " ").trim();
  }

  /** 滑窗限频：窗口内的发送次数达到上限就拒绝（通过校验的消息才计数） */
  private allowSend(accountId: string): boolean {
    const now = Date.now();
    const windowMs = this.rateWindowMs();
    const timestamps = (this.sentAt.get(accountId) ?? []).filter((ts) => now - ts < windowMs);
    if (timestamps.length >= this.rateLimit()) {
      this.sentAt.set(accountId, timestamps);
      return false;
    }
    timestamps.push(now);
    this.sentAt.set(accountId, timestamps);
    return true;
  }

  private reject(accountId: string, message: string): void {
    if (this.onReject) this.onReject(accountId, message);
  }

  private maxLength(): number {
    return Math.max(1, Number(this.config.get<number>("chatMaxLength") ?? 120));
  }

  private rateLimit(): number {
    return Math.max(1, Number(this.config.get<number>("chatRateLimit") ?? 5));
  }

  private rateWindowMs(): number {
    return Math.max(1000, Number(this.config.get<number>("chatRateWindowMs") ?? 10_000));
  }

  //#endregion
}
