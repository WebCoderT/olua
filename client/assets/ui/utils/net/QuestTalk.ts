import { QuestApi } from "./Api";
import QuestStore from "../../core/QuestStore";
import NpcDialog from "../../components/dialogs/NpcDialog";
import { npcs } from "../../../configs/game-config";

/** 服务端 talk 距离闸的业务码（`BizCode.QUEST_NOT_NEAR_NPC`，20032）：客户端不引服务端码表，字面量对齐 */
const BIZ_NOT_NEAR_NPC = 20032;

/**
 * 距离闸拒绝后的重试延迟（毫秒）
 *
 * #1210：触发用的是客户端坐标，服务端按 `role_positions` 位置快照判距离，快照写库有
 * 最多 1 秒的滞后 —— 玩家刚走完最后一步就触发时，服务端眼里他还在 120px 之外。
 * 等这一拍落库后重试必过闸；800ms 在快照写库节拍之内，又不至于让人感觉卡顿。
 */
const NOT_NEAR_RETRY_DELAY_MS = 800;

/**
 * 与 NPC 对话（#396）
 *
 * 服务端把「点一下 NPC」当成一次对话：推进进行中的 talk 目标（到量转 ready），
 * 再把该 NPC 名下全部任务的状态带回来。客户端这里只做两件事 ——
 * 发请求、把回来的状态**合并**进 `QuestStore`（对话响应只含这个 NPC 的任务，
 * 不能整份覆盖，否则会把别的 NPC 的进度抹掉）。
 *
 * 失败静默：点 NPC 是高频动作，网络抖一下不该弹窗。静默靠**请求层**的 `silent` 完成 ——
 * 业务层的 `.catch(() => undefined)` 只是不再二次处理，拦不住 `HttpClient` 全局失败出口
 * （#1210 实测：没带 silent 时「离 NPC 太远了」红字就是从那里弹出来的）。
 *
 * #1513：配了点击功能的 NPC 在**发请求前**就把对话条摆出来 —— 功能入口是条上的「打开」，
 * 不能因为这一发失败就变得不可达；接口回来后再原地刷新文案与任务按钮。
 */
export default class QuestTalk {
  /**
   * 发一次对话上报并弹对话条（#396）
   *
   * #1513 起**配了点击功能的 NPC 也走这里**：功能入口变成对话条上的「打开」按钮，
   * 不再点一下就直接开功能窗（#1454 的「静默上报」分支随之退场）。
   */
  static report(npcId: string): void {
    // 先摆出「打开」入口，不等网络（talk 失败 / 距离闸重试期间玩家也能进功能）
    if (npcs.get(npcId)?.feature) NpcDialog.open(npcId, "");
    this.talk(npcId, false);
  }

  /** 发一次对话上报：`retried` 防递归 —— 重试那次再被距离闸拒绝就认了，不再弹也不再试 */
  private static talk(npcId: string, retried: boolean): void {
    if (!npcId) return;
    void QuestApi.npcTalk({ npcId }, { silent: true })
      .then((result) => {
        for (const state of result.quests) QuestStore.applyState(state);
        // #1337：后台配的对话文案由通用底部对话条显示；无文案且无可操作任务时它自己静默跳过。
        // #1513：配了点击功能的 NPC 也要弹（条上给「打开」入口）。
        NpcDialog.open(npcId, result.dialog, result.quests);
      })
      .catch((error: { code?: number }) => {
        // 服务端距离闸拒绝：位置快照滞后导致的假拒，等一拍重试一次（仍静默），
        // talk 型任务的进度不因这次抖动丢失；其余失败（网络抖动等）照旧静默
        if (!retried && error?.code === BIZ_NOT_NEAR_NPC) {
          setTimeout(() => this.talk(npcId, true), NOT_NEAR_RETRY_DELAY_MS);
        }
      });
  }
}
