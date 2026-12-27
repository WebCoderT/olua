import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { QuestChainNodeRow, QuestChainRow } from "../rows";

/** 链列（主键 `id` 就是 UUID）；带表别名版给 join 查询用（`chainOfQuest`） */
const CHAIN_COLUMNS = "id, label, kind, enabled, sort_order, updated_at";
const CHAIN_COLUMNS_C = "c.id, c.label, c.kind, c.enabled, c.sort_order, c.updated_at";

/**
 * 任务链数据访问（#2183）
 *
 * 一条链 = 一组有序任务。链本身不是玩家进度，是**运营编排**：谁连谁、什么顺序。
 * 玩家侧只认 quest_progress —— 本仓储提供「链首 / 下一环 / 补接当前环」的读判据，
 * 写回仍由 QuestService 落 quest_progress（服务端权威）。
 *
 * ## 与 prev_quest_id 的关系
 * `quests.prev_quest_id` 保留作单链条目的门控（客户端 QuestStore.eligible 与
 * QuestService.prevClaimed 都读它）。链节点增删/调序后由管理端调 `syncPrevOfChain`
 * 回写：链首 prev 清空、其余 prev = 上一节点 id。这样两处判据永远同源，
 * 不需要客户端理解「链」这个概念。
 *
 * ## 主键（2026-12-27 统一 UUID）
 * 表里 `id` 是 UUID 主键；`quest_chain_nodes` 的 `chain_id` / `quest_id` 存的也是 UUID。
 */
@Injectable()
export class QuestChainRepository {
  constructor(private readonly db: DatabaseService) {}

  // —— 链 ——

  listChains(): QuestChainRow[] {
    return this.db.all<QuestChainRow>(
      `SELECT ${CHAIN_COLUMNS} FROM quest_chains ORDER BY sort_order ASC, id ASC`,
    );
  }

  findChain(id: string): QuestChainRow | undefined {
    return this.db.get<QuestChainRow>(`SELECT ${CHAIN_COLUMNS} FROM quest_chains WHERE id = ?`, [id]);
  }

  insertChain(row: QuestChainRow): void {
    this.db.run(
      `INSERT INTO quest_chains (id, label, kind, enabled, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.label, row.kind, row.enabled, row.sort_order, row.updated_at],
    );
  }

  updateChain(row: QuestChainRow): void {
    this.db.run(
      `UPDATE quest_chains SET label = ?, kind = ?, enabled = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      [row.label, row.kind, row.enabled, row.sort_order, row.updated_at, row.id],
    );
  }

  removeChain(id: string): void {
    this.db.run("DELETE FROM quest_chains WHERE id = ?", [id]);
    this.db.run("DELETE FROM quest_chain_nodes WHERE chain_id = ?", [id]);
  }

  /** 链 id 是否被玩家进度引用（任一节点 quest_id 有进度行 → 拒绝删链） */
  chainHasProgress(id: string): boolean {
    return this.db.count(
      `SELECT COUNT(1) AS total FROM quest_progress p
       JOIN quest_chain_nodes n ON n.quest_id = p.quest_id
       WHERE n.chain_id = ?`,
      [id],
    ) > 0;
  }

  // —— 节点 ——

  /** 一条链的节点，按链内顺序（seq ASC，再按 quest_id 稳定兜底） */
  nodesOf(chainId: string): QuestChainNodeRow[] {
    return this.db.all<QuestChainNodeRow>(
      "SELECT * FROM quest_chain_nodes WHERE chain_id = ? ORDER BY seq ASC, quest_id ASC",
      [chainId],
    );
  }

  /** 某任务在哪个启用链上（一个任务只应属于一条启用链；多条时取 sort_order 最小那条） */
  chainOfQuest(questId: string): QuestChainRow | undefined {
    return this.db.get<QuestChainRow>(
      `SELECT ${CHAIN_COLUMNS_C} FROM quest_chains c
       JOIN quest_chain_nodes n ON n.chain_id = c.id
       WHERE n.quest_id = ? AND c.enabled = 1
       ORDER BY c.sort_order ASC, c.id ASC LIMIT 1`,
      [questId],
    );
  }

  nodeOf(chainId: string, questId: string): QuestChainNodeRow | undefined {
    return this.db.get<QuestChainNodeRow>(
      "SELECT * FROM quest_chain_nodes WHERE chain_id = ? AND quest_id = ?",
      [chainId, questId],
    );
  }

  /** 链首任务 id（无节点返回空串） */
  firstQuestOf(chainId: string): string {
    return (
      this.db.get<{ quest_id: string }>(
        "SELECT quest_id FROM quest_chain_nodes WHERE chain_id = ? ORDER BY seq ASC, quest_id ASC LIMIT 1",
        [chainId],
      )?.quest_id ?? ""
    );
  }

  /** 某节点在链里的下一环 quest_id（末环返回空串） */
  nextQuestOf(chainId: string, questId: string): string {
    const node = this.nodeOf(chainId, questId);
    if (!node) return "";
    return (
      this.db.get<{ quest_id: string }>(
        `SELECT quest_id FROM quest_chain_nodes
         WHERE chain_id = ? AND seq > ?
         ORDER BY seq ASC, quest_id ASC LIMIT 1`,
        [chainId, node.seq],
      )?.quest_id ?? ""
    );
  }

  /**
   * 整链重排节点（管理端「一个连一个」的唯一写入口）
   *
   * 调用方先校验 questIds 全部存在、无重复。内部一条事务：删旧节点 → 按顺序插新节点
   * → 回写 quests.prev_quest_id。回写放在同一事务，避免「链改了但客户端门控没改」的中间态。
   */
  reorderNodes(chainId: string, questIds: string[]): void {
    this.db.transaction(() => {
      this.db.run("DELETE FROM quest_chain_nodes WHERE chain_id = ?", [chainId]);
      const now = Date.now();
      questIds.forEach((questId, seq) => {
        this.db.run(
          "INSERT INTO quest_chain_nodes (chain_id, quest_id, seq) VALUES (?, ?, ?)",
          [chainId, questId, seq],
        );
        const prev = seq === 0 ? "" : questIds[seq - 1];
        this.db.run("UPDATE quests SET prev_quest_id = ?, updated_at = ? WHERE id = ?", [prev, now, questId]);
      });
      this.db.run("UPDATE quest_chains SET updated_at = ? WHERE id = ?", [now, chainId]);
    });
  }

  /** 链被移出的任务 prev 要清掉（否则它还挂着上一个链节点，永远接不了） */
  clearPrevOf(questId: string): void {
    this.db.run("UPDATE quests SET prev_quest_id = '', updated_at = ? WHERE id = ?", [Date.now(), questId]);
  }

  /** 同步一条链所有节点的 prev（脚本/存量修复用；与 reorderNodes 的回写同一口径） */
  syncPrevOfChain(chainId: string): void {
    const ids = this.nodesOf(chainId).map((node) => node.quest_id);
    const now = Date.now();
    this.db.transaction(() => {
      ids.forEach((questId, seq) => {
        this.db.run(
          "UPDATE quests SET prev_quest_id = ?, updated_at = ? WHERE id = ?",
          [seq === 0 ? "" : ids[seq - 1], now, questId],
        );
      });
    });
  }

  /** 启用链按 sort_order 升序（补接当前环用；v1 只有一条，结构支持多条） */
  enabledChains(): QuestChainRow[] {
    return this.db.all<QuestChainRow>(
      `SELECT ${CHAIN_COLUMNS} FROM quest_chains WHERE enabled = 1 ORDER BY sort_order ASC, id ASC`,
    );
  }

  /** 某任务是否已被任意链引用（删除任务前的守卫） */
  isQuestInAnyChain(questId: string): boolean {
    return this.db.count("SELECT COUNT(1) AS total FROM quest_chain_nodes WHERE quest_id = ?", [questId]) > 0;
  }

  /**
   * 一条启用链上，该角色「当前该进行」的那一环
   *
   * 从链首按 seq 走，返回第一个未 claimed 的节点（有进度行但未领 / 无进度行都算当前环）：
   * - 前面全 claimed → 下一环（交完自动接的落点）；
   * - 本环已 accepted/ready → 就是它，不重复接；
   * - 本环无进度行 → 就是它，调用方按等级门槛决定是否补接；
   * - 全 claimed → 空串（链走完）。
   *
   * 严格按 seq，不越过未完成的环 —— 否则玩家放弃中间某环后会直接跳到下一环，
   * 而那个环的 prev_quest_id 还指向被放弃的环，客户端判 locked、服务端 prevClaimed 也拒。
   */
  currentNodeOf(chainId: string, roleId: string, isClaimed: (questId: string) => boolean): string {
    for (const node of this.nodesOf(chainId)) {
      if (!isClaimed(node.quest_id)) return node.quest_id;
    }
    return "";
  }
}
