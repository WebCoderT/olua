import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { MonsterBehaviorRow, MonsterPresentationRow, MonsterResourceRow } from "../rows";

/**
 * 怪物表现 / 资源（`monster_presentation` 表，#655）
 *
 * 一行 = 一只怪的图集路径 + 基准帧几何 + AI 视觉参数。原来的书写处是生成物
 * `monster-presentation.generated.ts`（`client/tools/gen-monster-config.cjs` 从图集
 * 实测 trim）。现在生成器**直接写库**，运行时只读这张表 —— 代码里不再有第三份副本。
 *
 * ⚠️ **三类列、三个写者**：
 * - **资源路径**（`icon` / `out`）= 运营选择（#1542）→ `updateResource` 写，
 *   管理端 PATCH /admin/monsters/:id 的 `presentation.resourceDir` / `.icon` 是唯一入口；
 * - **几何**（`out_offset_*` / `content_*`）= 素材事实 → 只有生成器写
 *   （`gen-monster-config.cjs` 直接对这几列 `UPDATE`，不走仓储）；
 * - **行为**（`aggressive` / `detect_range` / `move_speed` / `speed_rate`）= 运营旋钮 →
 *   `updateBehavior` 写，管理端 PATCH /admin/monsters/:id 是唯一入口。
 *
 * 生成器一行都不能碰行为列 —— 它一跑就会把运营调过的值抹回去（`gen-monster-config.cjs`
 * 里对应的 `UPDATE` 已经摘掉了 `aggressive`，改回去前先想清楚这条）。
 *
 * 这里**没有整行 upsert**（#751 之前有一个，11 列全覆盖、零调用者）：那种写法
 * 「插一行 = 顺手把运营调的行为参数写回出厂」，是留给下一个人的坑。
 */
@Injectable()
export class MonsterPresentationRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * 写行为参数（管理端的唯一写口）
   *
   * 只碰四列行为 + `updated_at`；几何列整句 SQL 都不出现，所以「管理端改速度顺手把
   * 图集偏移写坏」这种事故在结构上不可能发生。调用方负责把缺省字段补成库里的现值
   * （部分更新语义在 service，不在 SQL）。
   */
  updateBehavior(row: MonsterBehaviorRow): { changes: number } {
    return this.db.execute(
      `UPDATE monster_presentation
         SET aggressive = ?, detect_range = ?, move_speed = ?, speed_rate = ?, updated_at = ?
       WHERE id = ?`,
      [row.aggressive, row.detect_range, row.move_speed, row.speed_rate, row.updated_at, row.id],
    );
  }

  /**
   * 换素材目录 / 图标（#1542，管理端的唯一写口）
   *
   * `resetGeometry` 为真时把四列几何一起清零：换了图集，旧的偏移与身体尺寸对新素材就是错的
   * —— 留着比清零更糟（碰撞盒错位、头顶血条飘走、点击判定落在旧身体上）。清零后管理端
   * 「待量几何」badge 会出现，逼运营重跑 `gen-monster-config.cjs`。
   *
   * **只换图标时传 false**：图标只是后台识别图，与图集几何无关，不该顺手把身体尺寸抹掉。
   * 这个判断刻意做成显式参数而不是「调用方传 0 进来」—— 传 0 的写法会让「只换图标」
   * 也很容易跟着把几何清掉，而且 SQL 里看不出意图。
   */
  updateResource(row: MonsterResourceRow, resetGeometry: boolean): { changes: number } {
    if (resetGeometry) {
      return this.db.execute(
        `UPDATE monster_presentation
           SET icon = ?, out = ?,
               out_offset_x = 0, out_offset_y = 0, content_width = 0, content_height = 0,
               updated_at = ?
         WHERE id = ?`,
        [row.icon, row.out, row.updated_at, row.id],
      );
    }
    return this.db.execute(
      "UPDATE monster_presentation SET icon = ?, out = ?, updated_at = ? WHERE id = ?",
      [row.icon, row.out, row.updated_at, row.id],
    );
  }

  /**
   * 全部行，按 **id 数值**升序（与客户端图集命名一致）
   *
   * `id` 是 TEXT，`ORDER BY id` 会把 "10" 排在 "2" 前面 —— 快照里顺序一变，
   * 客户端 diff 就整份重下，所以排序在 SQL 里定一次。
   */
  listAll(): MonsterPresentationRow[] {
    return this.db.all<MonsterPresentationRow>(
      "SELECT * FROM monster_presentation ORDER BY CAST(id AS INTEGER) ASC, id ASC",
    );
  }

  /**
   * 一次取一页怪物的表现行（管理端列表要按 key 批量补参数）
   *
   * 与 `MonsterDropRepository.listByKeys` 同一手法：一次 IN 查完再让调用方建 Map 对齐。
   * 空数组直接返回（`IN ()` 在 SQLite 里是语法错误）。
   */
  listByKeys(ids: string[]): MonsterPresentationRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    return this.db.all<MonsterPresentationRow>(
      `SELECT * FROM monster_presentation WHERE id IN (${placeholders})`,
      ids,
    );
  }

  getById(id: string): MonsterPresentationRow | null {
    return this.db.get<MonsterPresentationRow>("SELECT * FROM monster_presentation WHERE id = ?", [id]) ?? null;
  }

  /**
   * 新建怪物时补一行表现（#1522 / #1542）
   *
   * 为什么这一处可以由代码写资源列：`gen-monster-config.cjs` 是**按表现行遍历量图集**的，
   * 行不存在就永远量不到这只怪；而几何的四个真值（偏移 / 身体尺寸）必须等生成器实测，
   * 所以这里只落 0 占位 + **运营选中的素材目录**（`monster/out/<目录>` / `monster/icon/<名>`，
   * 目录名不必等于 key）。生成器一跑就把四个几何列覆盖成实测值。
   *
   * **不要把它改成 upsert**：整行覆盖会把运营调过的行为参数写回出厂（见类注释的提醒）。
   * 这里只在「新建怪物」这一条路径上调用，插入前 service 已确认该 key 没有行。
   */
  insert(row: MonsterPresentationRow): void {
    this.db.run(
      `INSERT INTO monster_presentation
        (id, icon, out, out_offset_x, out_offset_y, content_width, content_height,
         move_speed, aggressive, detect_range, speed_rate, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.icon,
        row.out,
        row.out_offset_x,
        row.out_offset_y,
        row.content_width,
        row.content_height,
        row.move_speed,
        row.aggressive,
        row.detect_range,
        row.speed_rate,
        row.updated_at,
      ],
    );
  }

  /** 删除怪物时连带清掉表现行（#1522）：留着会变成「有资源没数值」的孤儿，生成器双向对账直接报错 */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM monster_presentation WHERE id = ?", [id]);
  }

  count(): number {
    return this.db.count("SELECT COUNT(1) AS total FROM monster_presentation");
  }
}
