import { Body, Controller, Get, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiPlayerDoc } from "../../common/decorators/api-doc.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { AuthenticatedUser } from "../../common/interfaces/api-envelope.interface";
import {
  MyQuestsDto,
  NpcTalkDto,
  NpcTalkResultDto,
  QuestIdDto,
  QuestSubmitResultDto,
  QuestTeleportTargetDto,
} from "./dto/quest-state.dto";
import { QuestService } from "./quest.service";

/**
 * 客户端 · 任务（#396）
 *
 * 全部以**令牌里的账号**为准，落到该账号的在线角色上。**结算权威在服务端**：
 * 这里只有「接 / 交 / 对话 / 查」四个动作，没有任何「上报进度」的口子 ——
 * kill 由 realtime 击杀结算推进、collect 交付时查背包；talk 目标 #2183 起删除。
 * 任务按「任务链」自动一个连着一个：进游戏自动接链首、交完自动接下一环，接取不再要求站 NPC。
 */
@Controller("quests")
export class QuestController {
  constructor(private readonly questService: QuestService) {}

  @Get("me")
  @ApiPlayerDoc({
    operationId: "quest.mine",
    summary: "我的任务快照",
    description:
      "当前角色的全部进度行（accepted / ready / claimed）。**可接任务不在内**：" +
      "客户端按配置快照（quests）与 claimed 行自己算「哪些能接」（等级 / 前置链都是纯读计算）。",
  })
  @ApiDataResponse(MyQuestsDto, { description: "我的任务快照" })
  mine(@CurrentUser() user: AuthenticatedUser): MyQuestsDto {
    return this.questService.mine(user.id);
  }

  @Post("accept")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "quest.accept",
    summary: "接取任务",
    description:
      "#2183 起**免 NPC 接取**：任务按链自动接取，不再要求站到发布 NPC 旁边。" +
      "等级（20016）、主线链前置（20015）仍在服务端复核；重复接取（含已完成的主线）返回 20015。\n\n" +
      "日常按**每日 05:00 切日**、周常按**周一 05:00 切周**：本轮已领过返回 20027，" +
      "行属于更早的轮次则原地覆盖重置（进度清零、回进行中）。接取成功返回最新快照。",
  })
  @ApiDataResponse(MyQuestsDto, { description: "接取后的任务快照" })
  accept(@CurrentUser() user: AuthenticatedUser, @Body() dto: QuestIdDto): MyQuestsDto {
    return this.questService.accept(user.id, dto.questId);
  }

  @Post("abandon")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "quest.abandon",
    summary: "放弃任务（#865）",
    description:
      "只放**进行中 / 可交付**的行：已领奖的不能放弃（那是「这一轮领过」的证据，删了日常就能刷）。" +
      "放弃 = 删掉进度行 = 回到可接态，日常 / 周常本轮**还能再接一次**（没领奖就没占额度）。" +
      "没接过的任务返回 20015。",
  })
  @ApiDataResponse(MyQuestsDto, { description: "放弃后的任务快照" })
  abandon(@CurrentUser() user: AuthenticatedUser, @Body() dto: QuestIdDto): MyQuestsDto {
    return this.questService.abandon(user.id, dto.questId);
  }

  @Post("submit")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "quest.submit",
    summary: "交付任务并领奖",
    description:
      "kill 要先到 ready（进度满）；collect 直接查背包 —— 材料不足 20017、" +
      "奖励物品放不下背包 20012（进度行保持原状，补齐后可再来）。\n\n" +
      "**过期的行不能交付**（20033）：日常 / 周常跨轮之后，旧行不再发奖（以前会白给一轮）。" +
      "发奖（绑定元宝 / 经验 / 物品）与扣材料**一次落库**；daily / weekly / main 领奖后都" +
      "**保留 claimed 行**（删行会抹掉「这一轮领过」的证据），下一轮由 `reset_day` 判定。",
  })
  @ApiDataResponse(QuestSubmitResultDto, { description: "交付结果（快照 + 奖励结算）" })
  submit(@CurrentUser() user: AuthenticatedUser, @Body() dto: QuestIdDto): QuestSubmitResultDto {
    return this.questService.submit(user.id, dto.questId);
  }

  @Post("teleport-target")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "quest.teleportTarget",
    summary: "任务目标传送落点",
    description:
      "HUD 传送按钮用：服务端按当前角色的一条进行中 kill 任务解析目标怪的刷怪区中心，" +
      "返回地图 id 与世界坐标。只认进行中 / 可交付的 kill 任务；收集任务或没有刷怪区的目标返回错误。" +
      "客户端拿结果走既有切图流程，目标图进入门槛仍由实时通道复核。",
  })
  @ApiDataResponse(QuestTeleportTargetDto, { description: "目标怪刷怪区落点" })
  teleportTarget(@CurrentUser() user: AuthenticatedUser, @Body() dto: QuestIdDto): QuestTeleportTargetDto {
    return this.questService.teleportTarget(user.id, dto.questId);
  }

  @Post("npc-talk")
  @HttpCode(HttpStatus.OK)
  @ApiPlayerDoc({
    operationId: "quest.npcTalk",
    summary: "与 NPC 对话",
    description:
      "#2183 起 talk 目标已删除，对话**不再推进任何任务进度**，只带回对话文案与该 NPC 名下任务状态。" +
      "**必须先站到 NPC 旁边**（位置快照超过 10 秒没更新、NPC 不在本图、距离超过 120 像素都返 20032 " +
      "`not_near_npc`）；带回该 NPC 名下全部任务的状态（含可接但未接的 `available`）与管理端配置的对话文案。" +
      "NPC 不存在返回 50020。",
  })
  @ApiDataResponse(NpcTalkResultDto, { description: "对话结果（文案 + 任务状态）" })
  npcTalk(@CurrentUser() user: AuthenticatedUser, @Body() dto: NpcTalkDto): NpcTalkResultDto {
    return this.questService.npcTalk(user.id, dto.npcId);
  }
}
