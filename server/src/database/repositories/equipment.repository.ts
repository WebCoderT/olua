import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { EquipmentMetaRow, EquipmentRow, EquipmentSlotRow } from "../rows";
import { EQUIPMENT_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/**
 * 可 seed / 更新的列（顺序即参数顺序）
 *
 * 手写 20 个占位符的写法在 #603 加显示字段时漏过列 —— 改成「列名一份 + 自动拼 SQL」，
 * 加字段只要在这个数组里补一行，`seedRow` / `update` / `backfillAppearance` 自动跟上。
 */
const EQUIPMENT_COLUMNS: (keyof EquipmentRow)[] = [
  "slot",
  "level",
  "sell_price",
  "label",
  "occupation",
  "sex",
  "description",
  "icon",
  // 物品槽图标对齐（48×48 good_icon）：seedRow / insert / update 三条 SQL 都靠这份列清单
  "icon_offset_x",
  "icon_offset_y",
  "icon_scale",
  "in_atlas",
  "out_atlas",
  "tags",
  "in_pos_x",
  "in_pos_y",
  "in_scale_x",
  "in_scale_y",
  "in_rotate",
  "out_scale",
  "out_positions",
  "max_hp",
  "hp_recover",
  "physical_attack_min",
  "physical_attack_max",
  "magic_attack_min",
  "magic_attack_max",
  "taoist_attack_min",
  "taoist_attack_max",
  "physical_defense_min",
  "physical_defense_max",
  "magic_defense_min",
  "magic_defense_max",
  "taoist_defense_min",
  "taoist_defense_max",
  // 掉落强制绑定（#789）：加在这里，seedRow / insert / update 三条 SQL 自动跟上
  "bind_on_drop",
  // 获取时播报：同上，三条 SQL 自动跟上
  "broadcast_on_gain",
  "updated_at",
  "weapon_type",
];

/** 装备基础件列表查询条件 */
export interface EquipmentListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id 与名称 */
  keyword?: string;
  /** 按部位筛（EQUIPMENT_TYPE 的枚举值，如 `cloth`） */
  slot?: string;
  /** 按职业限制筛 */
  occupation?: string;
  /** 按性别限制筛 */
  sex?: string;
  /** 按武器外形种类筛（WEAPON_TYPES 之一） */
  weaponType?: string;
  /** 等级段下限（含） */
  minLevel?: number;
  /** 等级段上限（含） */
  maxLevel?: number;
  sort?: string;
  order?: string;
}

/**
 * 装备基础件数据访问（#252）
 *
 * 行来源有两条：启动 seed（`seedRow`，INSERT OR IGNORE 幂等）与**管理端新建**（`insert`，
 * 撞 id 由服务端先查再拒，见 `EQUIPMENT_ALREADY_EXISTS`）；删除只有管理端那一个入口
 * （`remove`），连带清理变体与对齐几何由 service 做。部位（`slot`）仍是槽位表里的固定清单 ——
 * 新增的是「这个部位下的装备」，不是新部位。
 */
@Injectable()
export class EquipmentRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: EquipmentRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO equipments (id, ${EQUIPMENT_COLUMNS.join(", ")})
       VALUES (?, ${EQUIPMENT_COLUMNS.map(() => "?").join(", ")})`,
      [row.id, ...EQUIPMENT_COLUMNS.map((column) => row[column])],
    );
  }

  /** 新建一行（管理端「新建装备」用；撞 id 会抛 SQLite 的约束错误，调用方先查再插） */
  insert(row: EquipmentRow): void {
    this.db.run(
      `INSERT INTO equipments (id, ${EQUIPMENT_COLUMNS.join(", ")})
       VALUES (?, ${EQUIPMENT_COLUMNS.map(() => "?").join(", ")})`,
      [row.id, ...EQUIPMENT_COLUMNS.map((column) => row[column])],
    );
  }

  /** 删一行（连带清理由 service 负责：变体 / 对齐几何 / 商城引用检查） */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM equipments WHERE id = ?", [id]);
  }

  /** 每个部位的装备件数（管理端部位页签的计数徽章；`equipment_slots` 里没有行的部位不出现） */
  countBySlot(): Array<{ slot: string; count: number }> {
    return this.db.all<{ slot: string; count: number }>(
      "SELECT slot, COUNT(1) AS count FROM equipments GROUP BY slot",
    );
  }

  /** 按武器外形种类盘点（管理端武器页签的类型总览） */
  countByWeaponType(): Array<{ type: string; count: number }> {
    return this.db.all<{ type: string; count: number }>(
      "SELECT weapon_type AS type, COUNT(1) AS count FROM equipments WHERE slot = 'weapon' GROUP BY weapon_type",
    );
  }

  /** 按职业盘点某个部位的装备件数（管理端武器 / 衣服页签的职业数量总览） */
  countOccupationsBySlot(slot: string): Array<{ occupation: string; count: number }> {
    return this.db.all<{ occupation: string; count: number }>(
      "SELECT occupation, COUNT(1) AS count FROM equipments WHERE slot = ? GROUP BY occupation",
      [slot],
    );
  }

  /** 按职业盘点武器件数（管理端武器页签的职业数量总览） */
  countWeaponOccupations(): Array<{ occupation: string; count: number }> {
    return this.countOccupationsBySlot("weapon");
  }

  /** 按职业盘点衣服件数（管理端衣服页签的职业数量总览） */
  countClothOccupations(): Array<{ occupation: string; count: number }> {
    return this.countOccupationsBySlot("cloth");
  }

  update(row: EquipmentRow): { changes: number } {
    return this.db.execute(
      `UPDATE equipments SET ${EQUIPMENT_COLUMNS.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`,
      [...EQUIPMENT_COLUMNS.map((column) => row[column]), row.id],
    );
  }

  /**
   * 老库补显示字段（#603 第九域）
   *
   * 存量库的行是「只有 id + 名称 + 数值」的形态，`seedRow` 的 `INSERT OR IGNORE` 会整行跳过 ——
   * 不补的话升级后客户端的图标 / 图集 / 几何全空，装备列表与角色外观直接不可用。
   *
   * **只碰显示列，不碰数值列**（等级 / 价格 / 八项属性可能已被运营改过，回填不该把它们抹回出厂值）；
   * 判据是 `icon = ''`（新库 seed 时已经写满，这里 0 行）。
   */
  backfillAppearance(row: EquipmentRow): { changes: number } {
    const columns: (keyof EquipmentRow)[] = [
      "occupation",
      "sex",
      "description",
      "icon",
      "icon_offset_x",
      "icon_offset_y",
      "icon_scale",
      "in_atlas",
      "out_atlas",
      "tags",
      "in_pos_x",
      "in_pos_y",
      "in_scale_x",
      "in_scale_y",
      "in_rotate",
      "out_scale",
      "out_positions",
      "updated_at",
    ];
    return this.db.execute(
      `UPDATE equipments SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ? AND icon = ''`,
      [...columns.map((column) => row[column]), row.id],
    );
  }

  // —— 槽位表（#603 第九域）——

  // 槽位行由运营维护（#1604 起启动不再补行）：空表时用 `insertSlot` 逐行新建，
  // 已有行走 `updateSlot`。key 集仍由客户端枚举写死（`EQUIPMENT_SLOT_KEYS`），
  // 所以没有 `removeSlot` —— 删掉一个部位等于让客户端那一栏永远空着。

  /** 全量槽位（按 sort_order 升序 —— 顺序即角色弹窗排列与背包整理序） */
  listSlots(): EquipmentSlotRow[] {
    return this.db.all<EquipmentSlotRow>("SELECT * FROM equipment_slots ORDER BY sort_order ASC, key ASC");
  }

  findSlot(key: string): EquipmentSlotRow | undefined {
    return this.db.get<EquipmentSlotRow>("SELECT * FROM equipment_slots WHERE key = ?", [key]);
  }

  /** 新建一行（key 已存在会抛主键冲突；调用方先查再插） */
  insertSlot(row: EquipmentSlotRow): void {
    this.db.run(
      "INSERT INTO equipment_slots (key, label, image_src, position, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [row.key, row.label, row.image_src, row.position, row.sort_order, row.updated_at],
    );
  }

  updateSlot(row: EquipmentSlotRow): { changes: number } {
    return this.db.execute(
      `UPDATE equipment_slots SET label = ?, image_src = ?, position = ?, sort_order = ?, updated_at = ? WHERE key = ?`,
      [row.label, row.image_src, row.position, row.sort_order, row.updated_at, row.key],
    );
  }

  // —— 规则表（#603 第九域，单行 id = 1）——

  /** 取规则行（表里没有行时返回 undefined —— 调用方决定兜什么） */
  getMeta(): EquipmentMetaRow | undefined {
    return this.db.get<EquipmentMetaRow>("SELECT * FROM equipment_meta WHERE id = 1");
  }

  /**
   * 写规则行（**没有行就建**，#1600）
   *
   * 单行表不存在「没有行」的合法状态 —— 以前这里是纯 `UPDATE ... WHERE id = 1`，
   * 表被清空（新库 / 配置导入 / 手改库）之后写库**影响 0 行且不报错**，
   * 接口回 200、管理端 toast 成功、刷新回退，用户看到的就是「保存不上」。
   *
   * 改成 upsert 之后：即便启动补行没跑到（比如运行中导入把表清了、还没重启），
   * 保存也能把整行写回去。
   */
  updateMeta(row: EquipmentMetaRow): { changes: number } {
    return this.db.execute(
      `INSERT INTO equipment_meta
         (id, prefix_rates, suffix_rates, prefix_labels, suffix_labels,
          prefix_colors, suffix_colors, prefix_drop_weights, suffix_drop_weights, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         prefix_rates = excluded.prefix_rates,
         suffix_rates = excluded.suffix_rates,
         prefix_labels = excluded.prefix_labels,
         suffix_labels = excluded.suffix_labels,
         prefix_colors = excluded.prefix_colors,
         suffix_colors = excluded.suffix_colors,
         prefix_drop_weights = excluded.prefix_drop_weights,
         suffix_drop_weights = excluded.suffix_drop_weights,
         updated_at = excluded.updated_at`,
      [
        row.prefix_rates, row.suffix_rates, row.prefix_labels, row.suffix_labels,
        row.prefix_colors, row.suffix_colors, row.prefix_drop_weights, row.suffix_drop_weights, row.updated_at,
      ],
    );
  }

  findByKey(id: string): EquipmentRow | undefined {
    return this.db.get<EquipmentRow>("SELECT * FROM equipments WHERE id = ?", [id]);
  }

  /**
   * 按 id 批量取基础件（#781：变体列表只补它这一页真正引用的基础件）
   *
   * 以前变体列表为了拼「显示字段取基础件」把**整张表**读进内存（`list({size: 1_000_000})`），
   * 685 件时看着无所谓，但那是每次请求都全表投影一遍。这里只取当前页出现的 base_id。
   */
  listByIds(ids: string[]): EquipmentRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    return this.db.all<EquipmentRow>(`SELECT * FROM equipments WHERE id IN (${placeholders})`, ids);
  }

  /** 分页检索（默认按等级升序 —— 等级是装备定强的主轴） */
  list(options: EquipmentListOptions): EquipmentRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<EquipmentRow>(
      `SELECT * FROM equipments ${clause}
       ORDER BY ${resolveSort(EQUIPMENT_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: EquipmentListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM equipments ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: EquipmentListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与称号 / 战魂 / 军衔同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    if (options.slot) {
      where.push("slot = ?");
      params.push(options.slot);
    }
    if (options.occupation) {
      where.push("occupation = ?");
      params.push(options.occupation);
    }
    if (options.sex) {
      where.push("sex = ?");
      params.push(options.sex);
    }
    if (options.weaponType) {
      where.push("weapon_type = ?");
      params.push(options.weaponType);
    }
    if (options.minLevel !== undefined) {
      where.push("level >= ?");
      params.push(options.minLevel);
    }
    if (options.maxLevel !== undefined) {
      where.push("level <= ?");
      params.push(options.maxLevel);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
