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
 * #1841：配了点击功能的 NPC 点一下**直接开功能窗**（对话条退场）——
 * 「打开」按钮多一步，实测没人需要先看一条空对话再进商店/传送。
 * 例外是 `openDungeon`：它走 `onClick` 打开底部 `NpcDialog`，由 Footer 的
 * 「打开副本」按钮请求进本（不开功能弹窗，所以不冲突）。
 * talk 上报照旧发：服务端把「点一下 NPC」当一次对话推进 talk 任务，
 * 开功能窗不等于这次对话没发生。
 */
export default class QuestTalk {
  /**
   * 点 NPC：配了功能直接进功能窗，没配的走对话上报（#396）
   *
   * 两条路**都要发 talk**：任务进度（talk 型目标计数）与对话文案都靠这一发带回。
   */
  static report(npcId: string): void {
    const npc = npcs.get(npcId);
    if (npc?.feature) npc.onClick?.();
    this.talk(npcId, false);
  }

  /** 发一次对话上报：`retried` 防递归 —— 重试那次再被距离闸拒绝就认了，不再弹也不再试 */
  private static talk(npcId: string, retried: boolean): void {
    if (!npcId) return;
    void QuestApi.npcTalk({ npcId }, { silent: true })
      .then((result) => {
        for (const state of result.quests) QuestStore.applyState(state);
        // #1337：后台配的对话文案由通用底部对话条显示（#1843 起纯对话：只翻页 + 关闭，
        // 任务按钮已退场；任务状态已在上一步进 QuestStore，任务面板/追踪器照旧）。
        // #1841：配了点击功能的 NPC 不弹对话条（点的时候已经直接进功能窗了），
        // 这里的 open 对它们是空操作（NpcDialog 自己挡）；openDungeon 例外，走同一条对话条刷新文案。
        NpcDialog.open(npcId, result.dialog);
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
