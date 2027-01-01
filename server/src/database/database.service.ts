import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { stableIdOf } from "../common/utils/id.util";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AdminRole } from "../common/constants/permission";
import { AnnouncementLevel } from "../common/constants/announcement";
import { resetDayOf } from "../common/utils/daily-clock";
import { rebornCountOf, rebornLevelOffsetOf } from "../common/utils/rebirth.util";
import { PUBLIC_SLOT, instanceIdOf } from "../common/utils/room-key.util";
import { TELEPORT_STAND_OFFSET } from "../common/constants/teleport";
import { EFFECT_DIRECTION_COUNT, serializeEffectOffsets } from "../common/constants/effect";
import { RUNTIME_PARAM_KEYS } from "../common/constants/runtime-params";
import { SAMSARA_DEFAULT_LABELS, SAMSARA_SEED_MARKER } from "../common/constants/samsara";
import { CARD_LEVEL_MAX, DEFAULT_CARD_LEVEL_THRESHOLDS } from "../common/constants/card-levels";

/** 可绑定的参数值（node:sqlite 支持的类型） */
export type SqlParam = string | number | bigint | null | Uint8Array;

/**
 * world_monsters.instanceId 的三种格式（#809 起只有 `m<map>_z<zone>_c<slot>_<n>`；
 * 前两种只在存量库里出现，由 `migrateWorldMonsterInstanceIds` 归一到最新一种）
 */
const WORLD_INSTANCE_ROOM_FORMAT = /^m(.+)_z(\d+)_[ci]\d+_\d+$/;
const WORLD_INSTANCE_NEW_FORMAT = /^m(.+)_z(\d+)_(\d+)$/;
const WORLD_INSTANCE_OLD_FORMAT = /^m(.+)_(\d+)$/;

/**
 * SQLite 连接（Node 22 内置 `node:sqlite`，**零原生依赖**）
 *
 * 只做「连接 + 建表 + 薄封装」，SQL 一律写在各 Repository 里（便于全文检索某张表的用法）。
 * 数据文件路径来自配置（DB_PATH），`:memory:` 表示内存库（e2e 测试用）。
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private db!: DatabaseSync;
  /** 当前事务嵌套深度（见 `transaction`）：0 = 不在事务里，> 0 = 已在事务里，再调并入外层 */
  private txDepth = 0;
  /**
   * #1713：本次启动的库是否还是「旧口径」（`statuses.combat` 列还在）。
   *
   * 判据必须是**列是否存在**，不能只看 `config_meta` 标记：新库导入 `config-sync.sql` 时
   * `levels` 已经是直接倍率（1.05），但快照不带 `config_meta`，只看标记会把 1.05 再
   * 转成 1.0105。老库的 combat 列在 `dropStatusLegacyColumns()` 里被删掉，所以要在删之前
   * 把这个信号记下来。
   */
  private legacyStatusRatios = false;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const path = this.config.get<string>("dbPath") ?? ":memory:";
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // WAL 提升并发读性能；外键打开后删账号会级联删角色
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
      // synchronous = NORMAL（#1299）：WAL 模式下 SQLite 官方推荐的档位 —— 提交只写 WAL 文件、
      // 不逐笔 fsync（fsync 留给 checkpoint 做）。默认的 FULL 让**每一次提交都同步刷盘**，而
      // 击杀结算（角色存档 UPDATE + 行为流水 INSERT）与拾取入包是全服共享事件循环上的同步代码，
      // 挂机时每秒几十次提交 = 每秒几十次 fsync 排队，实时进程被磁盘同步拖住，全图一起卡。
      // 取舍：进程崩溃不丢数据（WAL 文件还在，下次启动照常恢复）；只有操作系统崩溃 / 断电
      // 才可能丢最近一拍提交 —— 对本服务可接受：世界状态本来就是内存权威（重启清场），
      // 角色存档最多丢最后一两秒的操作，与「硬杀进程丢最后一批掉落投影」同一量级。
      this.db.exec("PRAGMA synchronous = NORMAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    // busy_timeout（#35 起服务端有了常驻写）：写操作撞上锁时等一等再报错，而不是立刻抛
    // SQLITE_BUSY。世界状态的节流落盘与玩家存档防抖推送可能同时写，SQLite 单文件一锁全库，
    // 没有这个等待的话偶发的并发写就会变成玩家看到的报错。5 秒足够越过一次备份 checkpoint。
    if (path !== ":memory:") this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
    // #1518 / #1604：没有首启自举，也没有出厂快照，**启动时一行数据都不写**。
    // 配置以库为唯一权威 —— 空库只告警，由人在管理端「系统信息」页导入配置快照。
    const skills = Number(this.db.prepare("SELECT COUNT(1) AS total FROM skills").get()!.total);
    if (skills === 0) {
      this.logger.warn("配置表为空：请到管理端「系统信息」页导入配置快照；服务端不灌任何出厂数据。");
    }
    // 基础攻击的释放音效（#1767）：`warrior_attack` 音效项已下线，普攻音改由技能行自己的
    // `cast_audio` 表达。存量库在这里点名「还没配音的基础攻击」，否则表现只是「普攻突然没声音」，
    // 而日志里一个字都没有 —— 与音效加载失败那种「没声音」长得一模一样
    const silentBasic = (
      this.db.prepare("SELECT id FROM skills WHERE is_basic_attack = 1 AND cast_audio = '' ORDER BY id ASC").all() as Array<{
        id: string;
      }>
    ).map((row) => row.id);
    if (silentBasic.length > 0) {
      this.logger.warn(`基础攻击技能还没有配释放音效（请在「技能管理」里选一条 audio/ 文件）：${silentBasic.join(", ")}`);
    }
    this.logger.log(`SQLite 就绪：${path}`);
  }

  /**
   * 优雅关闭：把 WAL 合并回主文件并关掉连接
   *
   * 不这么做的话，进程被 kill 时 `-wal` / `-shm` 会**留在磁盘上**（只有干净的 close 才会
   * checkpoint 并删掉它们）。它们本身不丢数据，但会让运维分不清「服务是不是还在跑」——
   * 备份/恢复脚本正是拿这个当信号用的，误报多了那个保护就等于没有。
   *
   * 依赖 `main.ts` 里的 `app.enableShutdownHooks()`（否则这个钩子根本不会被调用）。
   */
  onApplicationShutdown() {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      this.logger.log("已把 WAL 合并回主文件");
    } catch (error) {
      this.logger.warn(`WAL 合并失败（不影响已提交的数据）：${error instanceof Error ? error.message : String(error)}`);
    }
    this.db.close();
  }

  /** 建表（IF NOT EXISTS，可重复执行；新增字段时在此加 ALTER 并做存在性判断） */
  private migrate() {
    // 旧库升级前置（#350 / #809）：exec 块里有引用 zone_id（idx_world_monsters_zone）与
    // slot（idx_world_monsters_room）的索引，而这两列的 ALTER 原本排在 exec 之后——
    // 旧 schema 的库（无该列）会在建索引时直接炸 no such column，起不了服。
    // 这里赶在建索引前对「已存在的旧表」补列；新库没有这两张表，跳过，exec 后段的
    // ensureColumn 幂等兜底。
    if (this.count("SELECT COUNT(1) AS total FROM sqlite_master WHERE type = 'table' AND name = ?", ["accounts"]) > 0) {
      // #957：账号不再属于区 —— 这一列降级成「当前浏览区」，名字也跟着改，免得有人拿它当归属读。
      // 旧库就地改名（SQLite 3.25+ 的 RENAME COLUMN，值不丢），新库由下面的 ALTER 补。
      if (this.hasColumn("accounts", "zone_id") && !this.hasColumn("accounts", "active_zone_id")) {
        this.db.exec("ALTER TABLE accounts RENAME COLUMN zone_id TO active_zone_id");
        this.logger.log("accounts.zone_id → active_zone_id（降级为「当前浏览区」，角色归属见 roles.zone_id， #957）");
      }
      this.ensureColumn("accounts", "active_zone_id", "INTEGER NOT NULL DEFAULT 1");
    }
    // 称号等级号下线（#1727）：主键 `level` → `id`，新建由服务端分配 UUID。
    // **只改列名、值不动** —— 玩家存档里的 `title` / `titleWorn` / `titleEffective` 记的是这个数，
    // 原地改名等于「老档零迁移」；一旦改成从 1 重新编号，所有人的称号都会指到别的档上去。
    // 判断条件是「有 level 且没有 id」：新库直接建 `id`，跑不到这一段。
    if (this.hasTable("titles") && this.hasColumn("titles", "level") && !this.hasColumn("titles", "id")) {
      this.db.exec("ALTER TABLE titles RENAME COLUMN level TO id");
      this.logger.log("titles.level → id（等级号下线，新建由服务端分配 UUID，#1727）");
    }
    // 特效库整表改名（#1957 特效管理定稿）：skill_effects → effects。
    // 全游戏的特效只有这一张表 —— 技能伴随 / 状态身上光 / 贵族外显全引用它，表名对齐概念，
    // 行数据零迁移。必须排在后面所有 skill_effects 老迁移之前：老库先改名，那些迁移才读得到表。
    if (this.hasTable("skill_effects") && !this.hasTable("effects")) {
      this.db.exec("ALTER TABLE skill_effects RENAME TO effects");
      this.logger.log("skill_effects → effects（特效管理整表改名，行数据零迁移，#1957）");
    }
    // 角色带区（#957）：加列 + 按「账号当时的区」回填。只在**第一次**加列时回填 ——
    // 之后再跑会拿账号的当前浏览区覆盖角色的真实归属（合并区之后就错得更远）。
    if (this.hasTable("roles") && !this.hasColumn("roles", "zone_id")) {
      this.ensureColumn("roles", "zone_id", "INTEGER NOT NULL DEFAULT 1");
      // 注意列名是**改名之后**的 active_zone_id：上面那一步已经把 accounts.zone_id 就地改掉了，
      // 这里再写旧名会「no such column」直接启动失败（升级路径，新库走不到这一段）
      this.db.exec(
        "UPDATE roles SET zone_id = COALESCE((SELECT a.active_zone_id FROM accounts a WHERE a.id = roles.account_id), 1)",
      );
      this.logger.log("roles.zone_id 已加列，并按账号原区回填（#957）");
    }
    // 转生（#1781）：两个索引列，真相在存档 `data.rebirths`（历史流水，只增）。
    // 只在**第一次**加列时按存档回填 —— 之后这两列由转生动作维护，再跑会拿存档覆盖掉
    // 「转生那一刻写下的门槛和」，运营改过门槛之后就对不上了。
    // 转生倍率下线（#2073）：属性改按累计等级取曲线值，`attr_rate` 不再有读者。
    // 列在就删掉（老库有），删前把行数打出来 —— 之后要靠备份才能从这条日志反推。
    if (this.hasTable("rebirths") && this.hasColumn("rebirths", "attr_rate")) {
      const total = this.count("SELECT COUNT(1) AS total FROM rebirths");
      this.logger.warn(`rebirths.attr_rate 即将删除（当前 ${total} 行配置，倍率已由累计等级取代，#2073）`);
      this.dropColumnIfExists("rebirths", "attr_rate");
    }
    // 转生消耗道具：存量库补一列 JSON 文本，默认 `[]` = 沿用原来「只按等级转」的口径
    if (this.hasTable("rebirths") && !this.hasColumn("rebirths", "costs")) {
      this.ensureColumn("rebirths", "costs", "TEXT NOT NULL DEFAULT '[]'");
      this.logger.log("rebirths.costs 已加列（转生消耗道具清单，默认 []）");
    }
    // 转生费用独立成列（#2367）：绑定元宝不再进道具清单，每转一个固定费用字段
    if (this.hasTable("rebirths") && !this.hasColumn("rebirths", "bind_gold_cost")) {
      this.ensureColumn("rebirths", "bind_gold_cost", "INTEGER NOT NULL DEFAULT 0");
      this.migrateRebirthCostsToBindGoldCost();
      this.logger.log("rebirths.bind_gold_cost 已加列（转生费用，绑定元宝，默认 0）");
    }
    // 军衔晋升所需道具（#2377）：存量库补一列 JSON 文本，默认 `[]` = 沿用原来「只扣绑定元宝」的口径
    if (this.hasTable("ranks") && !this.hasColumn("ranks", "costs")) {
      this.ensureColumn("ranks", "costs", "TEXT NOT NULL DEFAULT '[]'");
      this.logger.log("ranks.costs 已加列（军衔晋升所需道具清单，默认 []）");
    }
    // 称号 / 战魂升级所需道具（#2379）：与军衔同口径，存量库补列默认 `[]` = 只扣绑定元宝
    if (this.hasTable("titles") && !this.hasColumn("titles", "costs")) {
      this.ensureColumn("titles", "costs", "TEXT NOT NULL DEFAULT '[]'");
      this.logger.log("titles.costs 已加列（称号升级所需道具清单，默认 []）");
    }
    if (this.hasTable("souls") && !this.hasColumn("souls", "costs")) {
      this.ensureColumn("souls", "costs", "TEXT NOT NULL DEFAULT '[]'");
      this.logger.log("souls.costs 已加列（战魂升级所需道具清单，默认 []）");
    }
    // 奖池挂客户端活动（固定 key）：存量库补空串 = 不挂活动，管理端重新选一次即可
    if (this.hasTable("lottery_pools") && !this.hasColumn("lottery_pools", "activity_key")) {
      this.ensureColumn("lottery_pools", "activity_key", "TEXT NOT NULL DEFAULT ''");
      this.logger.log("lottery_pools.activity_key 已加列（关联客户端活动固定 key，默认空）");
    }
    if (this.hasTable("roles") && !this.hasColumn("roles", "reborn")) {
      this.ensureColumn("roles", "reborn", "INTEGER NOT NULL DEFAULT 0");
      this.ensureColumn("roles", "reborn_offset", "INTEGER NOT NULL DEFAULT 0");
      this.backfillRebirthColumns();
      this.logger.log("roles.reborn / reborn_offset 已加列，并按存档 data.rebirths 回填（#1781）");
    }
    // 充值额度（#1798）：索引列追加在 reborn / reborn_offset **之后**，与新库建表列序一致。
    // 存量库补成 0（= 还没用过红包），不按存档回填 —— 老档本来就没有这个字段，0 就是事实。
    // 此后由红包使用动作在每次写档时同步，运营调配置不会改动角色的额度。
    if (this.hasTable("roles") && !this.hasColumn("roles", "recharge_total")) {
      this.ensureColumn("roles", "recharge_total", "INTEGER NOT NULL DEFAULT 0");
      this.logger.log("roles.recharge_total 已加列（充值额度索引投影，#1798）");
    }
    // 帮会绑区（#958）：加列 + 按**帮主角色的区**回填，然后把跨区成员踢出去并发一封系统邮件。
    // 只在第一次加列时做这三件事：之后再跑会拿「现在的区」重新裁一遍成员，
    // 而合区之后本来合法的成员正是「从 from 区搬过来」的那批人。
    if (this.hasTable("guilds") && !this.hasColumn("guilds", "zone_id")) {
      this.ensureColumn("guilds", "zone_id", "INTEGER NOT NULL DEFAULT 1");
      // 帮主的区就是帮会的区：帮主是唯一必须有区的人（帮会没有区之前，成员可以来自任何区）
      this.db.exec(
        "UPDATE guilds SET zone_id = COALESCE((SELECT r.zone_id FROM roles r WHERE r.id = guilds.leader_id), 1)",
      );
      this.evictCrossZoneGuildMembers();
      this.logger.log("guilds.zone_id 已加列，按帮主角色区回填并移出跨区成员（#958）");
    }
    if (this.hasTable("world_monsters")) {
      this.ensureColumn("world_monsters", "zone_id", "INTEGER NOT NULL DEFAULT 1");
      // slot 也要在 exec 之前补：下面立刻给 (zone_id, map_id, slot) 建索引
      this.ensureColumn("world_monsters", "slot", "TEXT NOT NULL DEFAULT '0'");
    }
    // 监控投影表的主键 #809 起是三列（含 slot，按线各存一份）。SQLite 改不了主键，而这张表是
    // **运行时投影**（每秒被覆盖写一次）：丢一帧没有任何损失，所以直接 DROP 让下面的
    // CREATE 建新形状 —— 不写「建新表 + 搬数据 + 改名」那套（为一个可以随便丢的表做搬迁不划算）。
    if (this.hasTable("map_monitor_state") && !this.hasColumn("map_monitor_state", "slot")) {
      this.db.exec("DROP TABLE map_monitor_state");
      this.logger.log("map_monitor_state 主键扩成三列（含 slot）：旧投影已丢弃（运行时投影，一秒后重建）");
    }
    // 碰撞盒矩形 → 多边形（#1190）：老库加 points 列、把矩形四角回填成 4 点多边形、摘掉旧列。
    // 三件事只在「老形状还在」时做一次（新库的 CREATE 已是多边形形状，hasColumn(cx) 为 false 直接跳过）；
    // 回填用 SQLite 内置 json_array 拼四角（左下 → 右下 → 右上 → 左上，世界坐标 y 向上），
    // 摘列放最后：回填还引用 cx/cy/w/h，先摘会 no such column。
    if (this.hasTable("map_collisions") && !this.hasColumn("map_collisions", "points")) {
      this.ensureColumn("map_collisions", "points", "TEXT NOT NULL DEFAULT '[]'");
    }
    if (this.hasTable("map_collisions") && this.hasColumn("map_collisions", "cx")) {
      this.db.exec(`
        UPDATE map_collisions SET points = json_array(
          json_array(cx - w / 2, cy - h / 2),
          json_array(cx + w / 2, cy - h / 2),
          json_array(cx + w / 2, cy + h / 2),
          json_array(cx - w / 2, cy + h / 2)
        );
      `);
      for (const column of ["cx", "cy", "w", "h"]) {
        this.db.exec(`ALTER TABLE map_collisions DROP COLUMN ${column}`);
      }
      this.logger.log("map_collisions 已从矩形（cx/cy/w/h）迁到多边形（points JSON，#1190）：存量矩形按四角转 4 点");
    }
    // 传送点拆两层（#1472）：老库的 teleports 是「地图上的传送点」（含 map_id / to_map_id），
    // 新结构里它变成**可复用模板**、放置行搬到 map_teleports。老表先改名让路 —— 下面的大 exec
    // 用 CREATE TABLE IF NOT EXISTS 建新结构的空表；搬数据放在 exec 之后（那时 map_teleports 已存在）
    if (this.hasTable("teleports") && this.hasColumn("teleports", "map_id")) {
      this.db.exec("ALTER TABLE teleports RENAME TO teleports_legacy");
      // 索引跟着表改名但索引名不变，先摘掉：新表不再有 map_id 列
      this.db.exec("DROP INDEX IF EXISTS idx_teleports_map");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id             TEXT PRIMARY KEY,
        username       TEXT NOT NULL UNIQUE,
        password       TEXT NOT NULL,
        email          TEXT,
        status         TEXT NOT NULL DEFAULT 'active',
        online_role_id TEXT,
        online_heartbeat_at INTEGER,
        token_version  INTEGER NOT NULL DEFAULT 0,
        ban_reason     TEXT,
        ban_until      INTEGER,
        banned_by      TEXT,
        banned_at      INTEGER,
        created_at     INTEGER NOT NULL,
        updated_at     INTEGER NOT NULL,
        last_login_at  INTEGER
      );

      CREATE TABLE IF NOT EXISTS roles (
        id         TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        -- 区（#957）：**角色属于区**，账号不再属于区（accounts.zone_id 降级为「当前浏览区」，
        -- 改名 active_zone_id）。一个账号可以在各区各建角色，所以区必须落在这一行上。
        zone_id    INTEGER NOT NULL DEFAULT 1,
        name       TEXT NOT NULL,
        occupation TEXT NOT NULL DEFAULT '',
        sex        TEXT NOT NULL DEFAULT '',
        level      INTEGER NOT NULL DEFAULT 1,
        kills      INTEGER NOT NULL DEFAULT 0,
        data       TEXT NOT NULL,
        revision   INTEGER NOT NULL DEFAULT 1,
        corrupted  INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        -- 转生（#1781）：真相是存档里的 data.rebirths（只增的历史流水），这两列是它的索引投影，
        -- 供列表 / 榜单 / 门槛判定直接读，不必每次都解 JSON。
        -- **写在表尾**：旧库是 ensureColumn 追加的（也是表尾），新库按这个顺序建 —— 两边列序一致，
        -- 迁移只补值不改结构（列序对齐能让「老库 vs 新库」的 schema 差异只剩数据）。
        reborn        INTEGER NOT NULL DEFAULT 0,
        reborn_offset INTEGER NOT NULL DEFAULT 0,
        -- 充值额度（#1798）：真相是存档里的 data.rechargeTotal（服务端账本字段），这一列是它的索引投影，
        -- 供贵族等级判定、管理端列表/筛选直接读，不必每次都解 JSON。单位 = 人民币「元」。
        -- **写在表尾**：旧库是 ensureColumn 追加的（也是表尾），新库按这个顺序建 —— 两边列序一致。
        recharge_total INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_roles_account ON roles(account_id);
      -- 按区索引（#959）：分区榜每次重算读**整区**角色，区名查重 / 按名找人也都按它收口。
      -- 没有这条索引时「一区一查」会退化成全表扫 + 过滤，区一多就是「扫 N 遍全表」。
      CREATE INDEX IF NOT EXISTS idx_roles_zone ON roles(zone_id);

      CREATE TABLE IF NOT EXISTS admins (
        id            TEXT PRIMARY KEY,
        username      TEXT NOT NULL UNIQUE,
        password      TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'active',
        role          TEXT NOT NULL DEFAULT '${AdminRole.ADMIN}',
        token_version INTEGER NOT NULL DEFAULT 0,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        last_login_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id            TEXT PRIMARY KEY,
        actor_id      TEXT,
        actor_name    TEXT,
        actor_role    TEXT,
        action        TEXT NOT NULL,
        target_type   TEXT,
        target_id     TEXT,
        detail        TEXT,
        ip            TEXT,
        method        TEXT,
        path          TEXT,
        -- 这次操作发生在哪个区（#960）：跨区追责要能答「这个客服在几区干过什么」。
        -- 全区性接口（配置 / 管理员 / 区目录）与登录失败这类没有区的请求为空。
        zone_id       INTEGER,
        status_code   INTEGER,
        success       INTEGER NOT NULL DEFAULT 1,
        error_code    INTEGER,
        error_message TEXT,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);
      CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_logs(target_type, target_id);

      -- 玩家行为流水（#886 / J3）。与 audit_logs 刻意分开：
      -- audit_logs 回答「**管理员**点了什么」，event_logs 回答「**玩家**做了什么」——
      -- 操作人、目标、保留期、查询页、权限点全不同，合表会让审计页被拾取流水刷没。
      -- role_name 冗余存名字：角色被删后只留 id 谁也认不出这条记的是谁。
      CREATE TABLE IF NOT EXISTS event_logs (
        id         TEXT PRIMARY KEY,
        type       TEXT NOT NULL,
        account_id TEXT,
        role_id    TEXT,
        role_name  TEXT,
        zone_id    INTEGER,
        map_id     TEXT,
        target     TEXT,
        amount     INTEGER,
        detail     TEXT,
        ip         TEXT,
        success    INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_event_created ON event_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_event_role ON event_logs(role_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_event_type ON event_logs(type, created_at DESC);

      CREATE TABLE IF NOT EXISTS announcements (
        id         TEXT PRIMARY KEY,
        title      TEXT NOT NULL,
        content    TEXT NOT NULL,
        level      TEXT NOT NULL DEFAULT '${AnnouncementLevel.NORMAL}',
        enabled    INTEGER NOT NULL DEFAULT 1,
        starts_at  INTEGER,
        ends_at    INTEGER,
        -- 投放范围（#963）：NULL = 全服（所有区可见），否则只对该区可见
        zone_id    INTEGER,
        -- 跑马灯定时播放（#1955）：off 不定时 / once 单次时间点 / daily 每日时刻
        play_mode       TEXT    NOT NULL DEFAULT 'off',
        play_at         INTEGER,
        play_daily_time TEXT,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      -- 生效中公告的取数条件就是 (enabled, starts_at, ends_at) 三列，按这个顺序建索引让它走同一棵树
      CREATE INDEX IF NOT EXISTS idx_announcements_window ON announcements(enabled, starts_at, ends_at);

      -- 物品获取播报模板（管理端公告模块按八类途径配置；与手动 / 定时公告互不影响）
      CREATE TABLE IF NOT EXISTS announcement_templates (
        path            TEXT    PRIMARY KEY,
        content         TEXT    NOT NULL,
        enabled         INTEGER NOT NULL DEFAULT 1,
        updated_at      INTEGER NOT NULL DEFAULT 0
      );

      -- 跑马灯播放指令（#1955）：append-only，一条 = 客户端滚一遍。
      -- 手动点一次写一行（连点 N 次滚 N 次）；定时用 dedupe_key 去重（同一时间点/同一天只写一次）。
      -- 实时进程按内存游标扫 seq > 上次推送的指令广播，进程重启从 MAX(seq) 起 —— 不补历史。
      CREATE TABLE IF NOT EXISTS announcement_playbacks (
        seq             INTEGER PRIMARY KEY AUTOINCREMENT,
        announcement_id TEXT    NOT NULL,
        text            TEXT    NOT NULL,
        zone_id         INTEGER,
        source          TEXT    NOT NULL,
        dedupe_key      TEXT    NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_announce_playback_dedupe ON announcement_playbacks(dedupe_key);

      -- 邮件投递队列：status + next_retry_at 是调度器挑任务的全部条件（到期未发 & 待重试）
      CREATE TABLE IF NOT EXISTS mail_queue (
        id            TEXT PRIMARY KEY,
        to_email      TEXT NOT NULL,
        account_id    TEXT,
        template_key  TEXT NOT NULL,
        subject       TEXT NOT NULL,
        body          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'pending',
        attempts      INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER,
        last_error    TEXT,
        created_by    TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        sent_at       INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_mail_queue_due ON mail_queue(status, next_retry_at);
      CREATE INDEX IF NOT EXISTS idx_mail_queue_created ON mail_queue(created_at DESC);

      -- 世界权威（#35）：服务端持有的怪物实例状态。
      -- 一行 = 一只场上怪：身份 / 所属区 + 地图 + 线 / 出生点 / 血量 / 存活与重生时刻。
      -- instanceId 带区段与线（#295 阶段二 / #809：m<mapId>_z<zone>_c<slot>_<n>），
      -- 同一张图各区各线各发各的牌。服务端是唯一写者（客户端只通过实时通道间接改它），
      -- 所以不需要乐观锁列。
      CREATE TABLE IF NOT EXISTS world_monsters (
        instance_id TEXT PRIMARY KEY,
        map_id      TEXT NOT NULL,
        zone_id     INTEGER NOT NULL DEFAULT 1,
        -- 线（#809）：'0' = 公共线，'1'.. = 分线，'i<seq>' = 副本。本刀只产出 '0'
        slot        TEXT NOT NULL DEFAULT '0',
        monster_key TEXT NOT NULL,
        area_id     TEXT,
        x           REAL NOT NULL,
        y           REAL NOT NULL,
        hp          REAL NOT NULL,
        max_hp      REAL NOT NULL,
        alive       INTEGER NOT NULL DEFAULT 1,
        killed_at   INTEGER,
        respawn_at  INTEGER,
        updated_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_monsters_map ON world_monsters(map_id);
      CREATE INDEX IF NOT EXISTS idx_world_monsters_zone ON world_monsters(zone_id, map_id);
      -- 重载与按房间读（#809）：删一间房的实例是 WHERE zone_id=? AND map_id=? AND slot=?
      CREATE INDEX IF NOT EXISTS idx_world_monsters_room ON world_monsters(zone_id, map_id, slot);

      -- 单图热重载请求（#809，收 #669）
      --
      -- 为什么不用 zones.epoch 做单图重载：epoch 是**全局**代际，动它等于把所有图的
      -- 内存世界全作废（合并区才付得起这个代价）。改一块刷怪区只该影响那一个房间，
      -- 所以走一张请求表 —— 跨进程（管理端在 3100 写、实时进程在 3101 读）。
      --
      -- mode：'respawn' = 只重播刷怪区（保留实例血量？**不保留**，整份重播）；
      --       'reload'  = 连 AI 运行时一起重载（与 respawn 的差别在 AI 侧的重建）。
      -- status：'pending' → 'done' / 'failed'。同一 (zone,map,slot) 的多次请求在写库时合并。
      CREATE TABLE IF NOT EXISTS world_reload_requests (
        id           TEXT PRIMARY KEY,
        zone_id      INTEGER NOT NULL,
        map_id       TEXT    NOT NULL,
        slot         TEXT    NOT NULL DEFAULT '0',
        mode         TEXT    NOT NULL,
        requested_by TEXT    NOT NULL,
        requested_at INTEGER NOT NULL,
        -- 等空窗的截止时刻：到点强制执行（在场玩家会看到怪整体重刷一次，并收到提示）
        force_at     INTEGER NOT NULL,
        status       TEXT    NOT NULL DEFAULT 'pending',
        done_at      INTEGER,
        -- 执行结果摘要（'done' 时是重播只数，'failed' 时是最后一次错误）
        detail       TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_world_reload_pending ON world_reload_requests(status, requested_at);

      -- 副本登记簿（#1001 第二刀 / docs/20 §2.8）
      --
      -- 一行 = 一场副本（「谁开的、哪张图、几个人上限、什么时候必须收场」）。
      -- **房间本身不在库里**：副本的世界（怪物）与普通房间同一套 world_monsters，
      -- 靠 slot 段区分，而「副本不允许从库恢复」—— 房间没了就是世界没了，
      -- 所以这张表只记**登记**（还允不允许进、还差多久收场），不记世界状态。
      --
      -- id 就是发牌序号：slot = 'i' || id（i7 = 第 7 场）。重启后新开的副本
      -- 从 max(id) 往后接，不会与内存里 / 日志里出现过的 id 撞车。
      --
      -- started_at：第一次真的有人进去的时刻。**null = 还没人进过**，与「进过但世界已经
      -- 丢了（进程重启）」是两件不同的事 —— 前者按刷怪区现播种，后者拒绝并清残留行。
      --
      -- closed_at / close_reason：收场（所有人离开 / 超时 / 通关 / 管理端强制）。
      -- 行不删，留着看「这场副本怎么结束的」；world_monsters 里那批怪在收场时删干净。
      CREATE TABLE IF NOT EXISTS map_instances (
        id             TEXT PRIMARY KEY,
        zone_id        INTEGER NOT NULL,
        map_id         TEXT    NOT NULL,
        slot           TEXT    NOT NULL,
        -- 散场回哪张图（进场前那张图；issue 原口径是「送回主城」，改成回原地）
        origin_map_id  TEXT    NOT NULL,
        -- JSON 数组：允许进场的角色 id。空数组 = 谁都能进（管理端开的公开本）
        owner_role_ids TEXT    NOT NULL DEFAULT '[]',
        max_players    INTEGER NOT NULL,
        ttl_ms         INTEGER NOT NULL,
        created_at     INTEGER NOT NULL,
        expires_at     INTEGER NOT NULL,
        started_at     INTEGER,
        closed_at      INTEGER,
        close_reason   TEXT,
        created_by     TEXT,
        -- 副本定义 id（dungeons.id 的 UUID；空串 = 管理端手动开的测试场 / 普通场）
        dungeon_id     TEXT NOT NULL DEFAULT '',
        -- 组队副本的队伍 id（parties.id；空串 = 单人副本或手动开的场）
        party_id       TEXT    NOT NULL DEFAULT ''
      );
      -- 按 slot 唯一（同一个 slot 只能是同一场）；进副本判定与列表都靠它
      CREATE UNIQUE INDEX IF NOT EXISTS idx_map_instances_slot ON map_instances(zone_id, map_id, slot);
      -- 扫地（超时 / 收场）只看还开着的那几行
      CREATE INDEX IF NOT EXISTS idx_map_instances_open ON map_instances(closed_at, expires_at);

      -- 副本定义（dungeons）：运营在管理端「副本配置」页维护、随配置快照下发。
      -- 玩家点入口时按这份定义现开一场（map_instances.dungeon_id 指向它）。
      -- 定义可随时改 / 下架；正在打的场次用开场时抄进去的 ttl / 人数 / 回图，不受影响。
      CREATE TABLE IF NOT EXISTS dungeons (
        -- 服务端分配 UUID（管理端新建不填 id、建后不可改）
        id               TEXT PRIMARY KEY,
        label            TEXT    NOT NULL DEFAULT '',
        description      TEXT    NOT NULL DEFAULT '',
        sort             INTEGER NOT NULL DEFAULT 0,
        enabled          INTEGER NOT NULL DEFAULT 1,
        -- solo 单人副本（每人各开一场）/ party 组队副本（一队共享一场）
        mode             TEXT    NOT NULL DEFAULT 'solo',
        map_id           TEXT    NOT NULL,
        -- 进本落点（空 = 用底图出生点）
        entry_x          REAL,
        entry_y          REAL,
        -- 收场后直接传送回哪张图（非空 = 一律传回这张图，不留副本内；空 = 进本前那张图）
        origin_map_id    TEXT    NOT NULL DEFAULT '',
        ttl_ms           INTEGER NOT NULL DEFAULT 1800000,
        min_level        INTEGER NOT NULL DEFAULT 0,
        -- 每人每日次数（0 = 不限；进本即扣）
        daily_limit      INTEGER NOT NULL DEFAULT 0,
        min_players      INTEGER NOT NULL DEFAULT 1,
        max_players      INTEGER NOT NULL DEFAULT 1,
        -- 通关要求 JSON（当前只有 [{type:'clear_all'}]：清光全场，全部满足才算通关）
        clear_conditions TEXT    NOT NULL DEFAULT '[]',
        -- 通关奖励 JSON（{bindGold, exp, items:[{goodId,count}]}，与任务奖励同形）
        clear_rewards    TEXT    NOT NULL DEFAULT '{}',
        updated_at       INTEGER NOT NULL DEFAULT 0
      );

      -- 副本每日次数（运行时表）：一个角色一个副本一天一行，day = common/utils/daily-clock 的天号（05:00 切日）
      CREATE TABLE IF NOT EXISTS dungeon_daily (
        role_id    TEXT    NOT NULL,
        dungeon_id TEXT NOT NULL,
        day        INTEGER NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, dungeon_id, day)
      );

      -- 实时地图监控（#665）：世界进程每秒把「这张图现在长什么样」投影成一行，管理端只读它。
      --
      -- 为什么还要一张镜像表（world_monsters 不是已经有状态了吗）：那张表的 x/y 是**出生点**
      -- （世界里唯一稳定的真相），而监控要看的是**此刻**的位置 —— 怪物 AI 的模拟坐标只活在
      -- 实时进程内存里，且不落盘（见 monster-ai.service 的 MonsterRuntime）。管理端接口在
      -- 存档进程（3100），两个进程之间只有 SQLite 这一条路，所以这里做一份高频镜像：
      -- 它是**运行时投影，不是配置**，config-sync 的配置表里没有它，重启清空也无所谓。
      --
      -- 主键 #809 起是三列（含 slot）：分线之后「这张图此刻什么样」要按线各存一份。
      CREATE TABLE IF NOT EXISTS map_monitor_state (
        zone_id    INTEGER NOT NULL,
        map_id     TEXT    NOT NULL,
        slot       TEXT    NOT NULL DEFAULT '0',
        -- JSON：{ monsters: [...], players: [...], sampledAt }
        payload    TEXT    NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (zone_id, map_id, slot)
      );

      -- 实时地图监控的文字流（#665）：一次击杀 / 一只怪重生 = 一行。
      -- 存库而不是只放内存环形缓冲：管理端可能「刚打开页面」，这时它需要知道**它没看见的
      -- 那几分钟发生过什么**；内存缓冲对「后来的人」等于不存在。行数按 (区, 图) 裁剪到上限。
      CREATE TABLE IF NOT EXISTS map_monitor_events (
        id      TEXT PRIMARY KEY,
        zone_id INTEGER NOT NULL,
        map_id  TEXT    NOT NULL,
        at      INTEGER NOT NULL,
        -- kill = 击杀（自带掉落与两个坐标）/ respawn = 刷新
        kind    TEXT    NOT NULL,
        payload TEXT    NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_map_monitor_events_map ON map_monitor_events(zone_id, map_id, id);
      -- 时间闸（#887）按 at 扫全表：没有这条索引就是「每次清理全表读一遍」，图越多越慢。
      -- 上面那条是 (zone_id, map_id, id)，前缀用不上 —— 时间闸与图无关。
      CREATE INDEX IF NOT EXISTS idx_map_monitor_events_at ON map_monitor_events(at);

      -- 地面掉落物的**当前投影**（#802）：实时进程写、存档进程（管理端）读。
      -- 权威在实时进程内存（DropService.ground），这张表只是跨进程的那一条路 ——
      -- 进程重启会整份清空（每条记一行 restart_lost 流水），所以它不进 config-sync。
      CREATE TABLE IF NOT EXISTS world_drops (
        drop_id             TEXT PRIMARY KEY,
        zone_id             INTEGER NOT NULL,
        map_id              TEXT    NOT NULL,
        good_id             TEXT    NOT NULL,
        count               INTEGER NOT NULL,
        bound               INTEGER NOT NULL DEFAULT 0,
        x                   REAL    NOT NULL,
        y                   REAL    NOT NULL,
        owner_account_id    TEXT    NOT NULL,
        owner_role_id       TEXT    NOT NULL,
        owner_name          TEXT    NOT NULL,
        party_id            TEXT,
        monster_key         TEXT    NOT NULL,
        -- 怪物显示名（#803）：起手就冗余存一份，重启清场把这一行转成 restart_lost 流水时
        -- 才不需要回头去查 monsters 表（那份配置可能已经改名，甚至被删）
        monster_label       TEXT,
        monster_instance_id TEXT    NOT NULL,
        origin_role         TEXT,
        origin_at           INTEGER,
        created_at          INTEGER NOT NULL,
        expire_at           INTEGER NOT NULL,
        protect_until       INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_drops_map ON world_drops(zone_id, map_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_drops_expire ON world_drops(expire_at);

      -- 掉落的**终态流水**（#802 建表、#803 起才是写入方）：一件掉落的一生只写一行。
      -- 物品名与怪物名是冗余存下来的 —— 物品日后被删，这条记录仍要能看懂。
      CREATE TABLE IF NOT EXISTS drop_records (
        id                  TEXT PRIMARY KEY,
        drop_id             TEXT    NOT NULL,
        zone_id             INTEGER NOT NULL,
        map_id              TEXT    NOT NULL,
        good_id             TEXT    NOT NULL,
        good_type           TEXT,
        good_label          TEXT,
        count               INTEGER NOT NULL,
        bound               INTEGER NOT NULL DEFAULT 0,
        monster_key         TEXT    NOT NULL,
        monster_label       TEXT,
        monster_instance_id TEXT    NOT NULL,
        owner_account_id    TEXT    NOT NULL,
        owner_role_id       TEXT    NOT NULL,
        owner_name          TEXT    NOT NULL,
        result              TEXT    NOT NULL,
        -- 结果细分（#803）：overflow 的两个来源要能分开 —— auto（超单图上限被挤掉）与
        -- manual_clear（管理端清空，#805）。其余结果这一列为 null（结果本身已经说清了）
        reason              TEXT,
        picked_account_id   TEXT,
        picked_role_id      TEXT,
        picked_name         TEXT,
        created_at          INTEGER NOT NULL,
        resolved_at         INTEGER NOT NULL,
        lived_ms            INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_drop_records_time ON drop_records(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_drop_records_map ON drop_records(zone_id, map_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_drop_records_owner ON drop_records(owner_name, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_drop_records_result ON drop_records(result, created_at DESC);

      -- 清空某图地面的**跨进程指令**（#805 的写入口；本刀只建表不接）。
      -- 不复用 runtime_params 里的时间戳：清空是按图发起的，可能同时对三张图发起，时间戳会互相覆盖。
      CREATE TABLE IF NOT EXISTS drop_clear_requests (
        id           TEXT PRIMARY KEY,
        zone_id      TEXT    NOT NULL,
        map_id       TEXT    NOT NULL,
        requested_at INTEGER NOT NULL,
        done_at      INTEGER,
        cleared      INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_drop_clear_pending ON drop_clear_requests(done_at, id);

      -- 角色位置快照（#930 的产物，服务 #862/#863 的距离校验）：
      -- 一行 = 一个进过图的角色的最新坐标 + 那一次的时刻。
      --
      -- 为什么要落一份到库：位置唯一副本在**实时进程**的 PlayerPresenceService 内存里，
      -- 而 NPC 对话 / 接取任务这些 HTTP 接口跑在**存档进程**（3100），两个进程只有 SQLite
      -- 一条路。不落库的话「玩家隔着半张图点 NPC」根本无从判断（#817 拾取距离也是缺这一块）。
      --
      -- 写入方只有实时进程（1 秒节流），读取方是任务域；**运行时投影不是配置**，
      -- config-sync 的表清单里没有它，重启清空也无所谓（人会重新进图）。
      -- updated_at 是**判新鲜度的唯一依据**：超过 NPC 交互的新鲜窗口就当「不知道他在哪」，
      -- 掉线 / 崩溃留下的行不会变成一张永久有效的通行证。
      CREATE TABLE IF NOT EXISTS role_positions (
        role_id    TEXT PRIMARY KEY,
        map_id     TEXT NOT NULL,
        x          REAL NOT NULL,
        y          REAL NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 刷怪区（#295 阶段一 / #667 后台绘制）：一行 = 地图上一个矩形区域。
      -- #667 起由**管理端地图页拖框建/改/删**（POST/PATCH/DELETE /admin/maps/:id/spawn-areas），
      -- TMX 的 monster 对象组不再是来源，导入工具也不写这张表（审计守点盯着）。
      -- 坐标口径与客户端世界坐标一致（cx/cy 区域中心、w/h 尺寸），播种时区域内随机取点。
      -- (map_id, name) 唯一：同名区域在一张图里没有并存的意义（接口先查再插，翻成中文 409）。
      CREATE TABLE IF NOT EXISTS map_spawn_areas (
        id          TEXT PRIMARY KEY,
        map_id      TEXT    NOT NULL,
        name        TEXT    NOT NULL,
        monster_key TEXT    NOT NULL,
        min         INTEGER NOT NULL DEFAULT 0,
        max         INTEGER NOT NULL DEFAULT 0,
        -- 刷新间隔（秒；#1559）：按自然时间对齐，30 = 每分钟 :00/:30，3600 = 每个整点。
        -- 0 / NULL 不出现：管理端表单范围 5~86400，存量行补列时垫 30（与旧全局重生同值）
        refresh_sec INTEGER NOT NULL DEFAULT 30,
        cx          REAL    NOT NULL,
        cy          REAL    NOT NULL,
        w           REAL    NOT NULL,
        h           REAL    NOT NULL,
        -- 已废弃（#1559）：人数系数与峰谷系数整套去掉，min / max 就是绝对值。
        -- 三列留给老库与导出兼容，新代码不读不写（见 map-spawn-area.repository）
        density_peak REAL,
        density_off  REAL,
        peak_hours   TEXT,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_map_spawn_areas_natural ON map_spawn_areas(map_id, name);
      CREATE INDEX IF NOT EXISTS idx_map_spawn_areas_map ON map_spawn_areas(map_id);

      -- NPC 点位（#672）：一行 = 「某个 NPC 站在某张图的某个点上」。
      -- #672 之前这张表不存在：点位写在 TMX 的 npc 对象组里（属性 id 关联 npcs 表），
      -- 客户端四处读它（生成节点 / 预加载动画 / 寻路障碍 / 小地图标记）。
      -- 现在**点位归后台**：TMX 里的对象组只剩资源对照，没有消费方。
      -- 坐标是世界坐标（原点 = 地图左上角、y 轴向上，cy 为负），与 map_spawn_areas 同口径：
      -- 写进来的与读出去的同构，Tiled 口径的换算只在管理端画布那一处。
      -- (map_id, npc_id) 唯一：同一个 NPC 在一张图摆两份没有意义（多张图各一份是正常的，比如传送使者）。
      -- NPC 的外观（label / src / scale / 偏移）在 npcs 表，这张表只管「站在哪」。
      CREATE TABLE IF NOT EXISTS map_npcs (
        id         TEXT PRIMARY KEY,
        map_id     TEXT    NOT NULL,
        npc_id     TEXT    NOT NULL,
        cx         REAL    NOT NULL,
        cy         REAL    NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_map_npcs_natural ON map_npcs(map_id, npc_id);
      CREATE INDEX IF NOT EXISTS idx_map_npcs_map ON map_npcs(map_id);

      -- 碰撞多边形（#676 由管理端绘制；#1190 起一行 = 一个任意简单多边形）：
      -- points 是 JSON 顶点数组 [[x,y],...]（≥3 个顶点，按绘制顺序，首尾自动闭合），坐标是世界坐标
      -- （原点在地图左上角、x 向右、y 轴向上，故 y 为负）。以前这批矩形只活在 TMX 的
      -- collision 对象组里（客户端两处读：生成静态碰撞体 / 自动战斗的静态障碍），后台只能看。
      -- **允许超出地图边界**：现有每张图的四面围墙本来就画在图外（x=-64），那是「把玩家
      -- 关在图里」的手段，不是数据错误，所以这里没有越界拒绝，只有「整块在图外」的展示标记。
      -- 没有名字列：碰撞多边形是匿名的（Tiled 里这批对象也都没起名），页面按 id 指认。
      CREATE TABLE IF NOT EXISTS map_collisions (
        id         TEXT PRIMARY KEY,
        map_id     TEXT    NOT NULL,
        points     TEXT    NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_map_collisions_map ON map_collisions(map_id);

      -- 地图玩法配置（#573）：一行 = 一张图的「整理结果」。
      -- 客户端只存资源本体（TMX / 图 / 预览图），名称 / 类型 / 进入条件这些**玩法数据**归服务端，
      -- 管理端「地图管理」页可视化地改它们，客户端进游戏时随配置快照拉走（configs/apply-snapshot）。
      -- map_id 与 resources/map/<id>/<id>.tmx 的目录名对应 —— 资源清单的真相仍在客户端，
      -- 所以这里**没有「新建地图」接口**：新图要先把 TMX 放进资源包，再跑工具，行由 seed 补出来。
      -- 没有 sort_order：地图 id 是数字字符串，界面与接口一律按数值升序（10 排在 9 后面）。
      CREATE TABLE IF NOT EXISTS maps (
        map_id      TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        type        TEXT    NOT NULL DEFAULT '0',
        -- 进入门槛只剩等级一项（#1177）：战斗力 / 战魂阶两列已删，别加回来
        level       INTEGER NOT NULL DEFAULT 0,
        -- 地图几何（#655）：以前是 'map-sizes.generated.ts' / 'map-content.generated.ts'
        -- 两份编译期快照（源自 Tiled 的 TMX 头），现在只是这一行的列。
        -- 判据没变：几何来自资源，运营不改它；运营改的是上面三行（名称 / 类型 / 进入等级）。
        grid_cols   INTEGER NOT NULL DEFAULT 0,
        grid_rows   INTEGER NOT NULL DEFAULT 0,
        tile_width  INTEGER NOT NULL DEFAULT 128,
        tile_height INTEGER NOT NULL DEFAULT 128,
        pixel_width INTEGER NOT NULL DEFAULT 0,
        pixel_height INTEGER NOT NULL DEFAULT 0,
        -- 图层结构（JSON：'{ layers: [...], groups: [...] }'）—— 管理端详情页的「图层」块渲染它。
        -- #676 起 TMX 里的对象组已经整组删掉（点位 / 刷怪区 / 碰撞盒全在各自的表里），
        -- 所以 groups 现在恒为空数组：留着这个键只是为了让老库的 JSON 还能被同一个解析器读。
        -- 刷怪区 / NPC / 碰撞盒各有一张表，不在这里。
        content     TEXT    NOT NULL DEFAULT '{"layers":[],"groups":[]}',
        -- 客户端资源来源地图（#1401）：空 = 用自身 id；非空 = 指向另一张已有地图的 TMX 目录。
        -- 允许「一张客户端地图 → 多张服务端配置」，派生图复制几何但玩法配置各自独立。
        src_map_id  TEXT    NOT NULL DEFAULT '',
        -- 复活点（#672）：每张图最多一个，NULL = 这张图没有复活点（客户端不进图定位、不回点复活）。
        -- 以前是 TMX 里 class=revive 的那个点，现在归后台；单值跟地图同生命周期，就不单开表了
        revive_cx   REAL,
        revive_cy   REAL,
        -- 新角色落地地图（#1449）：1 = 新角色建号落在这一张（全局唯一，写时用一条 UPDATE 清完全表再置一）。
        -- 0 或全表都没有 = 回退 DEFAULT_START_MAP_ID（"0"），与 #1449 之前的行为逐字一致 —— 所以
        -- 出厂快照不需要动，运营在管理端点了下拉才会出现第一行 1。
        is_initial  INTEGER NOT NULL DEFAULT 0,
        -- 是否出现在「传送 NPC」的地图传送弹窗里（1 = 显示，0 = 不显示）。
        -- 默认 1：存量图与新建图都照旧出现在弹窗，运营在管理端取消勾选才隐藏。
        allow_teleport INTEGER NOT NULL DEFAULT 1,
        updated_by  TEXT    NOT NULL DEFAULT '',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 地图级玩法规则（#809 / docs/20 §2.2）：一行 = 一张图的规则覆盖。
      --
      -- **一行不存在 = 全默认**（新建图不用先填 15 个字段）—— 这是这张表最重要的口径：
      -- 读的一方一律「取行，取不到就用这里的默认值」，不靠 seed 补行。
      --
      -- 为什么不给 maps 加 15 个列：列一多就没人敢动，而且绝大多数图只用默认值；
      -- 规则是「玩法」不是「几何」，与 maps 那张纯配置表的修改频率差一个量级。
      --
      -- 倍率（exp/drop/money）**只在服务端结算时乘，不下发客户端** —— 否则「客户端算出来的
      -- 经验」和「服务端给的经验」迟早不一致。本刀（#809）只消费者 capacity 三项：
      -- max_players_per_room / max_channels / simulate_when_empty；其余列先到位，
      -- 消费方见 docs/20 §5.5（结算倍率）与 §2.6（分线），属于第④刀。
      CREATE TABLE IF NOT EXISTS map_rules (
        map_id                 TEXT    PRIMARY KEY,
        exp_rate               REAL    NOT NULL DEFAULT 1.0,
        drop_rate              REAL    NOT NULL DEFAULT 1.0,
        money_rate             REAL    NOT NULL DEFAULT 1.0,
        allow_pk               INTEGER NOT NULL DEFAULT 0,
        allow_auto_battle      INTEGER NOT NULL DEFAULT 1,
        allow_recall           INTEGER NOT NULL DEFAULT 1,
        allow_drop             INTEGER NOT NULL DEFAULT 1,
        -- 容量（#809）：0 = 不限；出厂 30。分线数量 >1 才真的会开新线（第④刀）
        max_players_per_room   INTEGER NOT NULL DEFAULT 30,
        max_channels           INTEGER NOT NULL DEFAULT 1,
        transfer_cost_money    INTEGER NOT NULL DEFAULT 0,
        transfer_cooldown_ms   INTEGER NOT NULL DEFAULT 0,
        deny_transfer_in_combat INTEGER NOT NULL DEFAULT 0,
        -- 中间级重生时长（NULL = 继承全局 worldRespawnMs；见 docs/27 §2.2.2 的三级继承）
        respawn_ms_override    INTEGER,
        -- 无人时冻结（0 = 冻结，现状）还是低频 tick（1 = 继续跑世界事件）
        simulate_when_empty    INTEGER NOT NULL DEFAULT 0,
        updated_by             TEXT    NOT NULL DEFAULT '',
        updated_at             INTEGER NOT NULL DEFAULT 0
      );

      -- 特效配置（#594 升级特效 / #634 掉落光效）：一行 = 一个特效 key 的「摆位 / 缩放 / 旋转 / 时长 / 开关」
      -- （与武器外观同一套取向）。图集本体在客户端资源包里，路径是两端约定
      -- effect/<key>/<key>.plist —— **不入库**（#573 同一条纪律：存了只会让人把客户端
      -- 指到不存在的图上）。行由启动 seed 按 UI_EFFECT_DEFAULTS 补出来，
      -- 一个 key 存在的前提是客户端有消费代码，所以没有「新建 / 删除特效」接口。
      CREATE TABLE IF NOT EXISTS ui_effects (
        effect_key  TEXT    PRIMARY KEY,
        offset_x    INTEGER NOT NULL DEFAULT 0,
        offset_y    INTEGER NOT NULL DEFAULT 0,
        scale_x     REAL    NOT NULL DEFAULT 1,
        scale_y     REAL    NOT NULL DEFAULT 1,
        rotate      INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 1000,
        enabled     INTEGER NOT NULL DEFAULT 1,
        updated_by  TEXT    NOT NULL DEFAULT '',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 音效配置（#680）：一行 = 一个音效项的「用哪个文件 / 多大声 / 循环不循环 / 开不开」。
      -- 文件本体在客户端资源包里（client/assets/resources/audio/），这里只存**资源相对路径**
      -- （带扩展名，如 'audio/login-bg.wav'）—— 换一首曲子只要新文件已进资源包，不必重打客户端。
      -- file_path 允许空串（= 未配置，这一项不响）；行由启动 seed 按 AUDIO_DEFAULTS 补出来，
      -- 一个 key 存在的前提是客户端有播它的代码，所以没有「新建 / 删除音效」接口。
      CREATE TABLE IF NOT EXISTS audio_settings (
        audio_key  TEXT    PRIMARY KEY,
        file_path  TEXT    NOT NULL DEFAULT '',
        volume     INTEGER NOT NULL DEFAULT 100,
        loop       INTEGER NOT NULL DEFAULT 0,
        enabled    INTEGER NOT NULL DEFAULT 1,
        updated_by TEXT    NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 区服（#295 阶段二）：一行 = 一个游戏区。账号注册时选定归属区，
      -- 各区的世界（怪物实例）相互独立；合并区后 from 区在此打 merged_into 标记
      -- （不删行：区号是历史事实，管理端列表还要展示「已并入 X 区」）。
      -- 名字唯一：区服列表是给玩家选的，重名没有意义。
      CREATE TABLE IF NOT EXISTS zones (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL UNIQUE,
        -- 运营状态（#960 / #961）：open / maintenance / closed。已合并看 merged_into，两者不是一回事
        status      TEXT    NOT NULL DEFAULT 'open',
        -- 下拉排序（#960）：升序，同值按 id
        sort        INTEGER NOT NULL DEFAULT 0,
        -- 开服时间（#961）：与 created_at 分开（一区的 created_at 是 0）
        opened_at   INTEGER NOT NULL DEFAULT 0,
        -- 推荐区（#961）：选服弹窗里标「推荐」
        recommended INTEGER NOT NULL DEFAULT 0,
        -- 运营备注（#961）：内部可见，客户端拿不到
        note        TEXT,
        merged_into INTEGER,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      -- 一区恒在（id=1，账号默认区）：seed 在 migrate 里做，CREATE 单独兜底
      INSERT OR IGNORE INTO zones (id, name, merged_into, created_at, updated_at) VALUES (1, '一区', NULL, 0, 0);

      -- 历史单行表（#295 阶段二建的）：epoch 已被 #961 的按区代际 zone_world_meta 取代，
      -- 世界服务不再读这一列。留着表是为了 coord_origin（坐标系平移的一次性标记）和
      -- 老库的兼容 —— 存量库的区代际由下面那条 INSERT ... SELECT 从这里的值起步。
      CREATE TABLE IF NOT EXISTS world_meta (
        id    INTEGER PRIMARY KEY CHECK (id = 1),
        epoch INTEGER NOT NULL DEFAULT 0,
        -- 世界坐标口径（#566）：topleft = 地图左上角为原点（当前口径），
        -- center = 旧口径（地图中心为原点，存量库补列时落到这个值，然后被一次性迁移抹平）
        coord_origin TEXT NOT NULL DEFAULT 'topleft'
      );
      INSERT OR IGNORE INTO world_meta (id, epoch) VALUES (1, 0);

      -- 装备对齐几何（#513）：一行 = 一件衣服 / 一把武器 / 一套裸模的外观几何。
      -- 为什么进库而不是只留在客户端配置：位置要能"管理端调完立刻生效"，而客户端配置是
      -- 打包进 bundle 的（改一行要重打 3G 的包）。所以把"布局覆盖"也当配置下发，客户端进游戏
      -- 时套一遍（configs/apply-snapshot 的 applyEquipAlignRows）。
      -- id 形如 cloth:cloth_1 / weapon:weapon_1 / role:1（裸模按性别）；**没有行 = 用客户端配置里的值**，
      -- 所以"重置"就是删行，不需要存一份"默认值"的副本。
      -- out_positions 是 8 个方向的 [x, y]（顺序见 configs/animation 的 directions）。
      -- 只有**外观**：内观（角色信息弹窗里站在圆盘上那套）走下面单独一张表 ——
      -- 两者字段形状完全不同（8 向 vs 单帧、位置 vs 缩放），混在一行会让「只调了外观」
      -- 和「只调了内观」都要存一份对方字段的副本。
      -- 通用图标展示配置（icon_display）：按「实体类型 + 行 id」存 48×48 槽内的展示口径
      -- （是否动态 / 偏移 / 缩放 / 帧率 / 特效动作分组）。资源路径仍由各实体自己持有，这里不存第二份。
      -- 没有行 = 回退缺省（静态 / 0 偏移 / scale 1）。随快照 iconDisplay 段下发，GoodSlot 统一读取。
      CREATE TABLE IF NOT EXISTS icon_display (
        kind        TEXT    NOT NULL,
        ref_id      TEXT NOT NULL,
        animated    INTEGER NOT NULL DEFAULT 0,
        offset_x    REAL    NOT NULL DEFAULT 0,
        offset_y    REAL    NOT NULL DEFAULT 0,
        scale       REAL    NOT NULL DEFAULT 1,
        frame_rate  INTEGER NOT NULL DEFAULT 0,
        action      TEXT    NOT NULL DEFAULT '',
        updated_at  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (kind, ref_id)
      );

      CREATE TABLE IF NOT EXISTS equip_aligns (
        id            TEXT    PRIMARY KEY,
        out_scale     REAL    NOT NULL DEFAULT 1,
        out_positions TEXT    NOT NULL,
        out_manual    INTEGER NOT NULL DEFAULT 0,
        updated_by    TEXT,
        updated_at    INTEGER NOT NULL
      );

      -- 装备内观几何（#523）：一行 = 一件衣服 / 一把武器在角色信息弹窗里的位置与缩放。
      -- 与 equip_aligns 分开的理由见上一条注释；两表的 id 形态也略窄（内观没有裸模）。
      -- in_position 拍成两列而不是 JSON：内观只有**一个**位置，塞 JSON 只是给自己加解析负担。
      -- in_manual 只对武器有意义：true = 用手调的绝对位置（工作台调过），
      -- false/缺省 = 客户端仍按「当前衣服的内容 bbox」自动算（#505 的算法），渐进替换。
      -- **没有行 = 用客户端配置里的值**，所以"重置"就是删行。
      CREATE TABLE IF NOT EXISTS equip_in_aligns (
        id          TEXT    PRIMARY KEY,
        in_scale_x  REAL    NOT NULL DEFAULT 1,
        in_scale_y  REAL    NOT NULL DEFAULT 1,
        in_x        REAL    NOT NULL DEFAULT 0,
        in_y        REAL    NOT NULL DEFAULT 0,
        in_manual   INTEGER NOT NULL DEFAULT 0,
        updated_by  TEXT,
        updated_at  INTEGER NOT NULL
      );

      -- 养成配置（#213）：称号 / 战魂两个序列（#1727 起称号的行 id 自动分配，战魂仍是手填阶数），
      -- 行可新建 / 删除；没有 created_at，只有 updated_at。
      -- 八项属性拍平成 min/max 两列（区间型六项 + 单值两项），避免 JSON 列没法建索引与校验。
      CREATE TABLE IF NOT EXISTS titles (
        -- 行 id（#1727 起自动分配，不再叫「等级号」）：不可改、不可填，删除后不复用。
        -- 玩家的 title / titleWorn / titleEffective 存的就是它 —— 序号本身没有业务含义，
        -- 「哪一档在前」只由 upgrade_order 决定。
        id                   TEXT PRIMARY KEY,
        label                TEXT    NOT NULL,
        description          TEXT    NOT NULL DEFAULT '',
        animation            TEXT    NOT NULL DEFAULT '',
        animation_frame_rate INTEGER NOT NULL DEFAULT 10,
        bind_gold            INTEGER NOT NULL DEFAULT 0,
        -- 升到该档额外要交的物品道具（#2379）：JSON 文本 [{kind:"item",id,count}]，空数组 = 无额外道具
        costs                TEXT    NOT NULL DEFAULT '[]',
        acquire_channel      TEXT    NOT NULL DEFAULT 'unavailable',
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        -- 称号成长列表顺序（#230）：可空；仅 acquire_channel='upgrade' 的行持有（1 起），
        -- 升级链顺序与等级号解耦，运营拖动成长列表改的就是它；部分唯一索引防重号
        upgrade_order        INTEGER,
        updated_at           INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS souls (
        level                INTEGER PRIMARY KEY,
        label                TEXT    NOT NULL,
        description          TEXT    NOT NULL DEFAULT '',
        animation            TEXT    NOT NULL DEFAULT '',
        animation_frame_rate INTEGER NOT NULL DEFAULT 10,
        bind_gold            INTEGER NOT NULL DEFAULT 0,
        -- 升到该阶额外要交的物品道具（#2379）：与 titles.costs 同口径
        costs                TEXT    NOT NULL DEFAULT '[]',
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0
      );

      -- 角色等级曲线（#786）：一行 = 一条曲线（exp / hp / attack_max / defense_max）的一段。
      -- 公式：value(level) = start_value + per_level*k + accel*k*(k-1)/2（k = level - from_level）。
      -- 4 条 × 6 段 = 24 行就定义了 1..100 万级 —— #786 起**不再逐级存表**：
      -- 旧的 role_levels（60 行）已删除，逐级存 100 万行要 60MB 库 / 1.5GB 快照，不可行。
      -- 求值在 common/constants/role-level-curve.ts（服务端与生成脚本共用同一份）。
      CREATE TABLE IF NOT EXISTS role_level_curves (
        curve       TEXT    NOT NULL,
        seq         INTEGER NOT NULL,
        from_level  INTEGER NOT NULL,
        to_level    INTEGER NOT NULL,
        start_value INTEGER NOT NULL DEFAULT 0,
        per_level   INTEGER NOT NULL DEFAULT 0,
        accel       INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (curve, seq)
      );

      -- #786：逐级表已废弃（等级改由曲线派生）。存量库把这张表删掉 ——
      -- 留着它没有读方，但会让人以为「改这里有用」。
      DROP TABLE IF EXISTS role_levels;

      -- 装备变体表（#655）：一行 = 一件**具体可掉落/可穿戴**的装备（基础件 × 前后缀，
      -- 基础件数 × 15 行）。这是「移除变体倍率」后的唯一书写处：不再由基础件乘倍率现算，
      -- 每行的属性 / 卖价 / 穿戴等级都可单独改。equipments 只留基础件（模板与名称）。
      CREATE TABLE IF NOT EXISTS equipment_variants (
        id                   TEXT    PRIMARY KEY,
        base_id              TEXT    NOT NULL,
        prefix               INTEGER NOT NULL DEFAULT 0,
        suffix               INTEGER NOT NULL DEFAULT 0,
        label                TEXT    NOT NULL DEFAULT '',
        level                INTEGER NOT NULL DEFAULT 1,
        sell_price           INTEGER NOT NULL DEFAULT 0,
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_equipment_variants_base ON equipment_variants(base_id);

      -- 成长标量（#256）：等级上限 / 区间倍率 / 经验节奏 / 回蓝这类**非曲线**参数。
      -- #786 起等级本身也回到曲线（role_level_curves）：这里是「全线一个数」的那几个，
      -- 每级涨多少由曲线段决定。
      CREATE TABLE IF NOT EXISTS growth_scalars (
        key         TEXT PRIMARY KEY,
        value       REAL    NOT NULL,
        description TEXT    NOT NULL DEFAULT '',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 成长标量的**行归运营**（#1604）：启动不补任何键 —— 空表就是没配，
      -- 「成长参数」页从 0 行起步，点「新增参数」逐个建（PATCH 对不存在的键 = 新建）。
      -- 以前这里有一组 INSERT OR IGNORE（泡点 / 暴击 / 属性点 / 等级差），2026-12 起删掉：
      -- 代码里的默认值会让人分不清「这是运营配的」还是「代码替他配的」。

      -- 军衔配置（#250）：与 titles / souls 同构（100 阶全量就是成长链，顺序天然按阶，
      -- 没有 upgrade_order 列 —— 军衔不拖动排序）；多 tier 列（大段名），少 animation 两列。
      CREATE TABLE IF NOT EXISTS ranks (
        level                INTEGER PRIMARY KEY,
        label                TEXT    NOT NULL,
        tier                 TEXT    NOT NULL DEFAULT '',
        description          TEXT    NOT NULL DEFAULT '',
        bind_gold            INTEGER NOT NULL DEFAULT 0,
        costs                TEXT    NOT NULL DEFAULT '[]',
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0
      );

      -- 装备基础件配置（#252）：主键是基础件 id（如 cloth_1），id / 部位结构固定不可增删行；
      -- 属性列与 titles / souls / ranks 同构（SoulRowShape 十四列），变体不进库
      --
      -- #603 第九域起**显示与规则字段也在库里**（此前只有名称与数值，图标 / 图集 / 缩放 /
      -- 8 向位置 / 职业性别限制全写死在客户端 configs/equipments）：客户端对应文件只剩
      -- 纯函数与空运行时表，改这些值不再需要重新打包。
      -- 几何是**出厂值**：管理端「装备对齐 / 内观对齐」工作台的保存结果落在 equip_aligns /
      -- equip_in_aligns 表、每次进图另发（覆盖语义），这里改了只在「没调过对齐」的装备上可见。
      -- 列名用 in_atlas / out_atlas 而不是 in / out（in 是 SQL 关键字）
      CREATE TABLE IF NOT EXISTS equipments (
        id                   TEXT    PRIMARY KEY,
        slot                 TEXT    NOT NULL,
        level                INTEGER NOT NULL DEFAULT 1,
        sell_price           INTEGER NOT NULL DEFAULT 0,
        label                TEXT    NOT NULL DEFAULT '',
        occupation           TEXT    NOT NULL DEFAULT '4',
        sex                  TEXT    NOT NULL DEFAULT '3',
        description          TEXT    NOT NULL DEFAULT '',
        icon                 TEXT    NOT NULL DEFAULT '',
        in_atlas             TEXT    NOT NULL DEFAULT '',
        out_atlas            TEXT    NOT NULL DEFAULT '',
        tags                 TEXT    NOT NULL DEFAULT '[]',
        in_pos_x             REAL    NOT NULL DEFAULT 0,
        in_pos_y             REAL    NOT NULL DEFAULT 0,
        in_scale_x           REAL    NOT NULL DEFAULT 1,
        in_scale_y           REAL    NOT NULL DEFAULT 1,
        in_rotate            REAL    NOT NULL DEFAULT 0,
        out_scale            REAL    NOT NULL DEFAULT 1,
        out_positions        TEXT    NOT NULL DEFAULT '[]',
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0,
        -- 掉落强制绑定（#789）：1 = 这件装备掉出来就绑定角色、不可交易。
        bind_on_drop         INTEGER NOT NULL DEFAULT 0,
        -- 物品槽图标对齐（GoodSlot 48×48 格子的 good_icon 节点；与 equip_aligns 内外观几何无关）：
        -- 原图尺寸居中，用户调偏移与缩放，随快照下发后客户端直接作用于 good_icon。
        -- **这几列必须放在最后**：存量库是 ALTER TABLE ADD COLUMN 补的，只能追加在末尾，
        -- 新库若插在中间，两边的 SELECT * 列序不同，配置导出会是一整份假 diff
        icon_offset_x        REAL    NOT NULL DEFAULT 0,
        icon_offset_y        REAL    NOT NULL DEFAULT 0,
        icon_scale           REAL    NOT NULL DEFAULT 1,
        -- 武器外形种类（刀 / 剑 / 杖 / 扇 / 斧 / …；取值见 WEAPON_TYPES，空串 = 未分类）
        weapon_type          TEXT    NOT NULL DEFAULT ''
      );

      -- 装备槽位表（#603 第九域）：13 行，主键是 EQUIPMENT_TYPE 的枚举值。
      -- 顺序即角色弹窗的槽位排列与背包「一键整理」的部位序（sort_order）；
      -- 表结构固定不可增删行（枚举是封闭的，新增部位属于代码改动）
      CREATE TABLE IF NOT EXISTS equipment_slots (
        key        TEXT    PRIMARY KEY,
        label      TEXT    NOT NULL DEFAULT '',
        image_src  TEXT    NOT NULL DEFAULT '',
        position   TEXT    NOT NULL DEFAULT 'bottom',
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 装备规则（#603 第九域）：单行表（id 恒为 1），存前后缀倍率 / 文案 / 文字颜色（#720）。
      -- 六个数组都是 JSON 文本 —— 它们是「一组同长的表」，拆成列反而要多维护行数约束。
      -- 回收价曲线 #655 下架（逐条价在 equipment_variants.sell_price），老库那列由 ensure 段删掉
      CREATE TABLE IF NOT EXISTS equipment_meta (
        id            INTEGER PRIMARY KEY CHECK (id = 1),
        prefix_rates  TEXT    NOT NULL DEFAULT '[]',
        suffix_rates  TEXT    NOT NULL DEFAULT '[]',
        prefix_labels TEXT    NOT NULL DEFAULT '[]',
        suffix_labels TEXT    NOT NULL DEFAULT '[]',
        prefix_colors TEXT    NOT NULL DEFAULT '[]',
        suffix_colors TEXT    NOT NULL DEFAULT '[]',
        prefix_drop_weights TEXT NOT NULL DEFAULT '[]',
        suffix_drop_weights TEXT NOT NULL DEFAULT '[]',
        updated_at    INTEGER NOT NULL DEFAULT 0
      );

      -- 药品配置（#253）：主键是药品 id（如 drug_hp_1），id 清单固定不可增删行；
      -- effects 数组按键求和拍平成四列（与客户端 resolveDrugRecovery 累加口径等价）
      CREATE TABLE IF NOT EXISTS drugs (
        id                 TEXT    PRIMARY KEY,
        label              TEXT    NOT NULL DEFAULT '',
        description        TEXT    NOT NULL DEFAULT '',
        icon               TEXT    NOT NULL DEFAULT '',
        level              INTEGER NOT NULL DEFAULT 1,
        sell_price         INTEGER NOT NULL DEFAULT 0,
        max_stack          INTEGER NOT NULL DEFAULT 99,
        cooldown           INTEGER NOT NULL DEFAULT 0,
        effect_hp          INTEGER NOT NULL DEFAULT 0,
        effect_mp          INTEGER NOT NULL DEFAULT 0,
        effect_hp_percent  INTEGER NOT NULL DEFAULT 0,
        effect_mp_percent  INTEGER NOT NULL DEFAULT 0,
        updated_at         INTEGER NOT NULL DEFAULT 0,
        -- 掉落强制绑定（#789），语义同 equipments.bind_on_drop（同样必须在最后一列）
        bind_on_drop       INTEGER NOT NULL DEFAULT 0
      );

      -- 物品与材料配置（#255）：主键是物品 id（如 material_hide），id 清单固定不可增删行；
      -- 只收 MATERIAL / OTHER 大类（装备与药品各有自己的表）
      CREATE TABLE IF NOT EXISTS items (
        id           TEXT    PRIMARY KEY,
        type         TEXT    NOT NULL DEFAULT 'material',
        label        TEXT    NOT NULL DEFAULT '',
        description  TEXT    NOT NULL DEFAULT '',
        icon         TEXT    NOT NULL DEFAULT '',
        level        INTEGER NOT NULL DEFAULT 1,
        sell_price   INTEGER NOT NULL DEFAULT 0,
        max_stack    INTEGER NOT NULL DEFAULT 99,
        updated_at   INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0,
        border_key   TEXT    NOT NULL DEFAULT ''
      );

      -- 货币物品（#785）：使用后直接给角色账本入账
      -- 货币收敛（#843、#844）：唯一币种 bindGold（绑定元宝），旧币种字段已整体移除
      -- 与药品 / 物品不同，**可以增删行** —— 面值由运营在「货币物品」页自己开
      CREATE TABLE IF NOT EXISTS money_items (
        id          TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        description TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        currency    TEXT    NOT NULL DEFAULT 'bindGold',
        amount      INTEGER NOT NULL DEFAULT 0,
        max_stack   INTEGER NOT NULL DEFAULT 999,
        sell_price  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0
      );

      -- 礼包（#2170）：一行 = 一个礼包。id 就是背包里的物品 id（gift 类型），
      -- items 是「物品 id × 数量」的 JSON 清单；使用后由服务端展开走统一发奖逻辑。
      -- 与货币物品同一取向 —— 可增删行；删行不碰玩家存档（背包里旧 id 变认不出的格子）。
      CREATE TABLE IF NOT EXISTS gift_packs (
        id          TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        description TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        items       TEXT    NOT NULL DEFAULT '[]',
        -- 获取方式：all = 全发；random = 按权重不放回随机抽 random_count 种整条发
        mode        TEXT    NOT NULL DEFAULT 'all',
        random_count INTEGER NOT NULL DEFAULT 0,
        -- 动态边框：key 形如 border-30123，effect 是偏移/倍率 JSON（与装备外观同格式）
        border_key   TEXT    NOT NULL DEFAULT '',
        border_effect TEXT   NOT NULL DEFAULT '',
        max_stack   INTEGER NOT NULL DEFAULT 99,
        sell_price  INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 升级卷轴（#787）：使用后硬性 +1 级，带等级区间（min_level ~ max_level）
      -- 与货币物品同一取向 —— **可以增删行**：等级上限调大后运营自己再开一卷
      CREATE TABLE IF NOT EXISTS level_scrolls (
        id          TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        description TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        min_level   INTEGER NOT NULL DEFAULT 1,
        max_level   INTEGER NOT NULL DEFAULT 1,
        max_stack   INTEGER NOT NULL DEFAULT 999,
        sell_price  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0
      );

      -- 技能书（#2164）：一行 = 一本书。id 是背包里的物品 id，skill_id 指向它教会玩家哪个技能。
      -- 空表是合法状态：新角色只认基础攻击，其他技能要靠运营在这里配书、发给玩家后使用学习。
      CREATE TABLE IF NOT EXISTS skill_books (
        id          TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        description TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        skill_id    TEXT    NOT NULL DEFAULT '',
        max_stack   INTEGER NOT NULL DEFAULT 999,
        sell_price  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0,
        -- 使用职业限制：与角色 occupation 同码（1/2/3），4 = 全职业。
        -- 写在表尾：存量库是 ensureColumn 追加的（也是表尾），两边列序一致
        occupation  TEXT    NOT NULL DEFAULT '4'
      );

      -- 转生配置（#1781 / #2073）：一行 = 一转。times 必须从 1 起连续，
      -- 「第 2 转不存在」时下一转为 null = 转不了了（不跳号）。
      -- level_need 是**累计等级**门槛（第 N 转 = 60 × N）；#2073 起没有 attr_rate 倍率列。
      -- bind_gold_cost 是独立的转生费用（绑定元宝，角色账本扣，0 = 不收）；
      -- costs 是所需物品道具清单 JSON（[{kind:"item",id,count}]，只收后台「物品配置」items 表里的物品）；
      -- 空数组 = 这一转不额外消耗道具。删行前由 service 层校验「没有玩家已经转到这个次数」—— 见 rows.ts 的 RebirthRow。
      CREATE TABLE IF NOT EXISTS rebirths (
        times          INTEGER PRIMARY KEY,
        level_need     INTEGER NOT NULL DEFAULT 1,
        label          TEXT    NOT NULL DEFAULT '',
        bind_gold_cost INTEGER NOT NULL DEFAULT 0,
        costs          TEXT    NOT NULL DEFAULT '[]',
        updated_at     INTEGER NOT NULL DEFAULT 0
      );

      -- 回城石（#1780）：使用后送回**某一张安全地图**的复活点。
      -- 与升级卷轴同一取向 —— **可以增删行**；目标图是行上的列（一颗石头一张图），
      -- 保存时校验 maps.type = "0"（安全地图），使用时会再判一次
      CREATE TABLE IF NOT EXISTS return_stones (
        id            TEXT    PRIMARY KEY,
        label         TEXT    NOT NULL DEFAULT '',
        description   TEXT    NOT NULL DEFAULT '',
        icon          TEXT    NOT NULL DEFAULT '',
        target_map_id TEXT    NOT NULL DEFAULT '',
        max_stack     INTEGER NOT NULL DEFAULT 9999,
        sell_price    INTEGER NOT NULL DEFAULT 0,
        updated_at    INTEGER NOT NULL DEFAULT 0,
        bind_on_drop  INTEGER NOT NULL DEFAULT 0
      );

      -- 兑换比例（#1798）：全服**单行**设置项，id 恒 1。空表 = 未配置（红包使用时明确报错，不回落 1:1）。
      -- 口径（用户拍板）：1 元 = N 绑定元宝；红包行上的 amount_yuan 是「元」，乘这一行得到到手绑定元宝。
      CREATE TABLE IF NOT EXISTS exchange_rates (
        id                  INTEGER PRIMARY KEY,
        bind_gold_per_yuan  INTEGER NOT NULL DEFAULT 0,
        updated_at          INTEGER NOT NULL DEFAULT 0
      );

      -- 红包（#1798）：独立的道具品类，使用后按额度 × 兑换比例给绑定元宝，并把额度累进角色充值额度。
      -- 与货币物品 / 回城石同一取向 —— **可以增删行**，服务端不补出厂行（数据由运营自己添加）。
      CREATE TABLE IF NOT EXISTS red_packets (
        id           TEXT    PRIMARY KEY,
        label        TEXT    NOT NULL DEFAULT '',
        description  TEXT    NOT NULL DEFAULT '',
        icon         TEXT    NOT NULL DEFAULT '',
        amount_yuan  INTEGER NOT NULL DEFAULT 0,
        max_stack    INTEGER NOT NULL DEFAULT 9999,
        sell_price   INTEGER NOT NULL DEFAULT 0,
        updated_at   INTEGER NOT NULL DEFAULT 0,
        bind_on_drop INTEGER NOT NULL DEFAULT 0
      );

      -- 贵族等级（#1798）：一行 = 一档。threshold 是**充值额度阈值（元）**，读时取
      -- 「threshold <= rechargeTotal」里最高的一档，只让这一档的 status_ids 生效（低档不叠加）。
      -- status_ids 是 statuses.id 的 JSON 数组；不写 role_status（永久虚拟状态，见 RoleStatusService）。
      -- discount 是**数字折扣倍率**（0.9 = 9 折；0 / ≥1 = 不打折）：商城结算按它乘价，
      -- 展示文案（「9 折」）由数字现算，不再存手写文案。
      -- title_id / effect_id 是**真关联**（#1957）：该档自动获得的称号（titles.id）与特效（effects.id），
      -- 0 = 不配。达到档位自动获得，特效自动常驻播放；称号进收藏，属性仍走称号自己的激活槽。
      -- 特权文案卡三列（#1951 的 discount 文案 / title_privilege / effect_privilege）已下线：
      -- 展示由真实称号 / 特效记录自动生成。
      -- 可增删行，服务端不补出厂行。
      CREATE TABLE IF NOT EXISTS nobles (
        id              TEXT PRIMARY KEY,
        label           TEXT    NOT NULL DEFAULT '',
        description     TEXT    NOT NULL DEFAULT '',
        icon            TEXT    NOT NULL DEFAULT '',
        threshold       INTEGER NOT NULL DEFAULT 0,
        status_ids      TEXT    NOT NULL DEFAULT '[]',
        discount        REAL    NOT NULL DEFAULT 0,
        title_id        TEXT NOT NULL DEFAULT '',
        effect_id       TEXT NOT NULL DEFAULT '',
        updated_at      INTEGER NOT NULL DEFAULT 0
      );

      -- 客户端活动入口：一行 = 一个固定 key 的活动（如「魔龙宝藏」/ mo_long_bao_zang）。
      -- 管理端只配名称 + 固定 key + 启停；客户端按钮脚本按 key 读开启活动决定显隐。
      -- 行不 seed，全部由运营在管理端添加。
      CREATE TABLE IF NOT EXISTS activity_entries (
        id          TEXT PRIMARY KEY,
        name        TEXT    NOT NULL DEFAULT '',
        key         TEXT    NOT NULL UNIQUE,
        enabled     INTEGER NOT NULL DEFAULT 1,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 奖池（#1818）：一行 = 一个可抽奖的池子。id 由服务端分配 UUID；
      -- 行不 seed，全部由运营在管理端添加。抽奖结算每次现读库（不进运行时缓存）。
      -- activity_key = 关联的客户端活动固定 key（空 = 不挂活动；对应 activity_entries.key）。
      CREATE TABLE IF NOT EXISTS lottery_pools (
        id             TEXT PRIMARY KEY,
        name           TEXT    NOT NULL DEFAULT '',
        activity_key   TEXT    NOT NULL DEFAULT '',
        cost_bind_gold INTEGER NOT NULL DEFAULT 1,
        daily_limit    INTEGER NOT NULL DEFAULT 0,
        enabled        INTEGER NOT NULL DEFAULT 1,
        sort_order     INTEGER NOT NULL DEFAULT 0,
        updated_at     INTEGER NOT NULL DEFAULT 0
      );

      -- 奖池物品（#1818）：一行 = 池子里的一件奖品。主键 (pool_id, good_id) 同池同物品唯一；
      -- 概率 = weight / 池内 Σweight（服务端权威 roll，管理端只配权重不配概率）。
      -- sort_order / is_grand：池内展示顺序（0 起，整份替换时按提交顺序写 0..n-1）
      -- 与大奖标记（可勾任意多条，客户端只展示这些大奖、不展示小奖；小奖仍参与 roll）。
      CREATE TABLE IF NOT EXISTS lottery_items (
        pool_id    TEXT    NOT NULL,
        good_id    TEXT       NOT NULL,
        weight     INTEGER    NOT NULL DEFAULT 1,
        count      INTEGER    NOT NULL DEFAULT 1,
        sort_order INTEGER    NOT NULL DEFAULT 0,
        is_grand   INTEGER    NOT NULL DEFAULT 0,
        PRIMARY KEY (pool_id, good_id)
      );

      -- 六道轮回（#2148）：一行 = 一道。id 由服务端分配 UUID；
      -- sort_order 是晋升链顺序（唯一索引，整链重排）；bonuses 是白名单加成的 JSON。
      -- 一次性出厂 6 行由 config_meta 标记控制（seedDefaultSamsaraPaths），运营随后可增删改。
      CREATE TABLE IF NOT EXISTS samsara_paths (
        id          TEXT PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        sort_order  INTEGER NOT NULL DEFAULT 0,
        description TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        bonuses     TEXT    NOT NULL DEFAULT '{}',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_samsara_paths_order ON samsara_paths(sort_order);

      -- 晋升材料：一行 = 「本道晋升下一道要这一种材料」。同道同材料唯一（改数量不新增行），
      -- good_id 引 items 表（只收 MATERIAL / OTHER，无外键 —— 快照整表替换时顺序无关）。
      CREATE TABLE IF NOT EXISTS samsara_costs (
        path_id    TEXT NOT NULL,
        good_id    TEXT    NOT NULL,
        count      INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (path_id, good_id)
      );

      -- 传送点模板（#1472）：可复用的「传送门外观」= 名字 + 素材 + 附加光效 + 缩放/偏移。
      -- **不含所在图 / 目标图** —— 那是「地图上的放置」，见 map_teleports。
      -- 表演配置的定位不变：触发换图的判定归地图模块（后续接），这里只管运营维护
      CREATE TABLE IF NOT EXISTS teleports (
        id         TEXT PRIMARY KEY,
        label      TEXT    NOT NULL DEFAULT '',
        -- 素材图集目录（#1472）：resources 相对路径（如 teleport/00001），空串 = 不显示。
        -- 与 npcs.src 同一口径：只存路径，贴图本身在客户端素材包里
        src        TEXT    NOT NULL DEFAULT '',
        -- 附加光效（#1439）：客户端特效图集路径（相对 resources、去扩展名，如
        -- effect/light/light-1），空串 = 不播
        effect     TEXT    NOT NULL DEFAULT '',
        -- 缩放与对齐偏移（#1472，与 npcs 同口径）：pos 是相对落点的像素偏移
        scale_x    REAL    NOT NULL DEFAULT 1,
        scale_y    REAL    NOT NULL DEFAULT 1,
        pos_x      REAL    NOT NULL DEFAULT 0,
        pos_y      REAL    NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      -- 地图上的传送点（#1472）：某张图的一扇门 → 目标图。
      -- 坐标是世界坐标（原点左上、y 轴向上，与地图页画布同一口径）。
      -- #1587 起**不存落点**：A→B 的落点 = B 图「通向 A 的那扇门」的 land_x / land_y，
      -- 所以一对图之间只留一扇门（下面的唯一索引兜底），落点永远只有一份。
      CREATE TABLE IF NOT EXISTS map_teleports (
        id          TEXT PRIMARY KEY,
        map_id      TEXT    NOT NULL,
        teleport_id TEXT NOT NULL,
        -- 该放置的显示名（默认取模板名，可改 —— 同一套外观在图上的两处可以是「东门」「西门」）
        label       TEXT    NOT NULL DEFAULT '',
        x           REAL    NOT NULL DEFAULT 0,
        y           REAL    NOT NULL DEFAULT 0,
        to_map_id   TEXT    NOT NULL,
        -- 进门站位：从别处传到这扇门时玩家站哪（世界坐标、角色脚底口径）
        land_x      REAL    NOT NULL DEFAULT 0,
        land_y      REAL    NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_map_teleports_map ON map_teleports (map_id);
      -- 一对图之间只允许一扇门（#1587）：A→B 与 B→A 必须各一条，落点才能反查唯一。
      -- 唯一索引**不在这里建**：存量库可能有重复配对，建索引会抛错让服务起不来 ——
      -- 交给 migrateTeleportLanding()（回填站位之后、有重复则告警跳过）
      -- 世界地图节点（#1470）：库里某张图摆在世界地图画布上的位置
      -- 画布逻辑坐标 660×380，原点左上、y 轴向上（与地图世界坐标同一惯例）；
      -- 没摆的图不出现在客户端世界地图弹窗里
      CREATE TABLE IF NOT EXISTS world_map_nodes (
        map_id     TEXT    PRIMARY KEY,
        x          REAL    NOT NULL DEFAULT 380,
        y          REAL    NOT NULL DEFAULT 280,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      -- 世界地图连线（#1470）：图与图之间的一条线 = 传送关系（触发逻辑归地图模块，后续接）
      -- 线是无向的：两端按字典序归一化存储（from < to），同一对图只允许一条线
      -- curve（#1495）：弧度 = 控制点相对中点的垂直偏移（画布单位，正 = 沿 from→to 左手侧）
      CREATE TABLE IF NOT EXISTS world_map_edges (
        id          TEXT PRIMARY KEY,
        from_map_id TEXT    NOT NULL,
        to_map_id   TEXT    NOT NULL,
        style       TEXT    NOT NULL DEFAULT 'solid',
        updated_at  INTEGER NOT NULL DEFAULT 0,
        curve       REAL    NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_world_map_edges_pair ON world_map_edges (from_map_id, to_map_id);
      -- 怪物基础数据（#258）：主键是怪物 key（configs/monster 的关联键），清单固定不可增删行；
      -- 战斗数值 seed 自生成物 MONSTERS，世界播种与伤害结算直读本表（改值即时生效）
      CREATE TABLE IF NOT EXISTS monsters (
        id                   TEXT    PRIMARY KEY,
        label                TEXT    NOT NULL DEFAULT '',
        tier                 TEXT    NOT NULL DEFAULT 'normal',
        level                INTEGER NOT NULL DEFAULT 1,
        max_hp               INTEGER NOT NULL DEFAULT 1,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0,
        training_dummy       INTEGER NOT NULL DEFAULT 0
      );

      -- 怪物表现 / 资源（#588 / #655）：一行 = 一只怪的图集路径 + 基准帧几何 + AI 视觉参数。
      -- 以前是生成物 'monster-presentation.generated.ts'（生成器实测图集基准帧的 trim），
      -- 现在只是表 —— 客户端从快照拿它拼资源，服务端权威 AI 读 aggressive / detectRange / moveSpeed。
      -- **数值不在这张表**（label / level / 六项在 'monsters'），这里只有「长什么样、怎么动」。
      CREATE TABLE IF NOT EXISTS monster_presentation (
        id             TEXT    PRIMARY KEY,
        icon           TEXT    NOT NULL DEFAULT '',
        out            TEXT    NOT NULL DEFAULT '',
        out_offset_x   INTEGER NOT NULL DEFAULT 0,
        out_offset_y   INTEGER NOT NULL DEFAULT 0,
        content_width  INTEGER NOT NULL DEFAULT 0,
        content_height INTEGER NOT NULL DEFAULT 0,
        select_width   REAL    NOT NULL DEFAULT 0,
        select_height  REAL    NOT NULL DEFAULT 0,
        -- 每方向独立的选中尺寸（8 项 JSON，顺序同 positions；空数组 = 沿用 select_width/height 单一值）
        select_sizes   TEXT    NOT NULL DEFAULT '[]',
        scale_x        REAL    NOT NULL DEFAULT 1,
        scale_y        REAL    NOT NULL DEFAULT 1,
        positions      TEXT    NOT NULL DEFAULT '[]',
        move_speed     REAL    NOT NULL DEFAULT 0,
        aggressive     INTEGER NOT NULL DEFAULT 0,
        detect_range   INTEGER NOT NULL DEFAULT 0,
        -- 可选的速度倍率覆写（动作名 → 倍率），空 JSON = 全用默认
        speed_rate     TEXT    NOT NULL DEFAULT '{}',
        updated_at     INTEGER NOT NULL DEFAULT 0
      );

      -- NPC 数据（#258 / #603 第七域）：主键是 NPC id（Tiled 对象组的关联键），清单固定不可增删行；
      -- label / dialog / src / scale / position 全是运营可改的表现数据（客户端不再存一份），
      -- 进游戏由 GET /game-config 快照下发；src 是 resources 下的素材目录（图集动画）
      CREATE TABLE IF NOT EXISTS npcs (
        -- id = UUID 主键（全站统一口径，见 common/utils/id.util.ts）；业务编号已废除
        id         TEXT    PRIMARY KEY,
        label      TEXT    NOT NULL DEFAULT '',
        dialog     TEXT    NOT NULL DEFAULT '',
        src        TEXT    NOT NULL DEFAULT '',
        scale_x    REAL    NOT NULL DEFAULT 1,
        scale_y    REAL    NOT NULL DEFAULT 1,
        pos_x      REAL    NOT NULL DEFAULT 0,
        pos_y      REAL    NOT NULL DEFAULT 0,
        feature    TEXT    NOT NULL DEFAULT '',
        dungeon_id TEXT    NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 商城分类（#758）：**运营自建**（动态增删行）—— 分类只是陈列分组，不带数值；
      -- 删除前 service 层校验分类下没有上架商品
      CREATE TABLE IF NOT EXISTS mall_categories (
        id         TEXT    PRIMARY KEY,
        label      TEXT    NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 商城上架商品（#758）：主键是商品 id（装备变体 id），**运营手动上架/下架** ——
      -- 商品本体（名称/图标/部位）是装备数据，这里只存售价与购买等级两个运营字段；
      -- 不在表里的商品不在商城售卖（客户端陈列与购买都以这张表为准）
      --
      -- 限购与库存（#846）是**纯配置**，卖出去的计数不在这张表里（见下面 mall_sales / mall_stock）：
      -- 这张表进配置快照，把 sold 写进来会被「导入 / 回滚 / 另一台机器的快照」盖回去。
      -- 语义：daily_limit / lifetime_limit = 0 = 不限购（与 drugs.cooldown = 0 同口径），
      -- 两者**互斥**（不得同时 > 0）；stock = -1 = 不限量，0 才是「售罄停售」——
      -- 限购与库存默认值不同是因为「限购 0 次」没有意义，而「库存 0 件」有。
      CREATE TABLE IF NOT EXISTS mall_goods (
        id             TEXT    PRIMARY KEY,
        category_id    TEXT    NOT NULL,
        price          INTEGER NOT NULL DEFAULT 0,
        required_level INTEGER NOT NULL DEFAULT 0,
        daily_limit    INTEGER NOT NULL DEFAULT 0,
        lifetime_limit INTEGER NOT NULL DEFAULT 0,
        stock          INTEGER NOT NULL DEFAULT -1,
        updated_at     INTEGER NOT NULL DEFAULT 0
      );

      -- 每日限购计数（#846）：**运行时**表，不进配置快照
      -- 主键 (role_id, good_id, day)：一个角色一件商品一天一行，天号来自 common/utils/daily-clock
      -- （每日 05:00 切日，与日常任务同一把尺子）。跨天不需要结算 —— 天号对不上就是新的一天，
      -- 旧行由购买链路顺手清掉（限购只对今天有意义，留着也没人读）。
      CREATE TABLE IF NOT EXISTS mall_sales (
        role_id    TEXT    NOT NULL,
        good_id    TEXT    NOT NULL,
        day        INTEGER NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, good_id, day)
      );
      CREATE INDEX IF NOT EXISTS idx_mall_sales_day ON mall_sales(day);

      -- 终生限购计数：**运行时**表，不进配置快照
      -- 主键 (role_id, good_id)：一个角色一件商品一行，永远不被 purgeSalesBefore 清掉。
      -- 与 mall_sales 分表而不是累加所有天：每日计数每天会被清理，无法作为终生依据。
      CREATE TABLE IF NOT EXISTS mall_lifetime_sales (
        role_id    TEXT    NOT NULL,
        good_id    TEXT    NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, good_id)
      );

      -- 全服库存计数（#846）：**运行时**表，不进配置快照
      -- 只记「卖了几件」，总量在 mall_goods.stock（运营改小 = 立刻停售，改大 = 续货）。
      -- 单独一张表而不是 mall_goods 一列：同上的快照覆盖问题，且这样「重置库存」= 把这里清零，
      -- 与「改配置」是两件不同的事（后者会让客户端配置版本 +1）。
      CREATE TABLE IF NOT EXISTS mall_stock (
        good_id    TEXT    PRIMARY KEY,
        sold       INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 奖池限抽计数（#1818）：**运行时**表，不进配置快照。
      -- 主键 (role_id, pool_id, day)：一个角色一个池子一天一行，天号来自 common/utils/daily-clock
      -- （每日 05:00 切日，与 mall_sales 同一把尺子）。跨天不需要结算 ——
      -- 天号对不上就是新的一天。占位走条件自增（changes > 0 才算数）。
      CREATE TABLE IF NOT EXISTS lottery_daily (
        role_id    TEXT    NOT NULL,
        pool_id    TEXT NOT NULL,
        day        INTEGER NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, pool_id, day)
      );
      CREATE INDEX IF NOT EXISTS idx_lottery_daily_day ON lottery_daily(day);


      -- 时装配置（#257）：主键是时装 id（配置快照），清单固定不可增删行；
      -- 名称 / 文案 / 售卖价 / 属性 / 获得渠道 seed 自生成物 FASHIONS，运营可改；
      -- icon / in / out 是客户端资源路径（表现层），后台不改
      CREATE TABLE IF NOT EXISTS fashions (
        id                   TEXT    PRIMARY KEY,
        label                TEXT    NOT NULL DEFAULT '',
        description          TEXT    NOT NULL DEFAULT '',
        icon                 TEXT    NOT NULL DEFAULT '',
        in_res               TEXT    NOT NULL DEFAULT '',
        out_res              TEXT    NOT NULL DEFAULT '',
        sell_price           INTEGER NOT NULL DEFAULT 0,
        acquire_channel      TEXT    NOT NULL DEFAULT 'unavailable',
        max_hp               INTEGER NOT NULL DEFAULT 0,
        hp_recover           INTEGER NOT NULL DEFAULT 0,
        physical_attack_min  INTEGER NOT NULL DEFAULT 0,
        physical_attack_max  INTEGER NOT NULL DEFAULT 0,
        magic_attack_min     INTEGER NOT NULL DEFAULT 0,
        magic_attack_max     INTEGER NOT NULL DEFAULT 0,
        taoist_attack_min    INTEGER NOT NULL DEFAULT 0,
        taoist_attack_max    INTEGER NOT NULL DEFAULT 0,
        physical_defense_min INTEGER NOT NULL DEFAULT 0,
        physical_defense_max INTEGER NOT NULL DEFAULT 0,
        magic_defense_min    INTEGER NOT NULL DEFAULT 0,
        magic_defense_max    INTEGER NOT NULL DEFAULT 0,
        taoist_defense_min   INTEGER NOT NULL DEFAULT 0,
        taoist_defense_max   INTEGER NOT NULL DEFAULT 0,
        updated_at           INTEGER NOT NULL DEFAULT 0,
        /* 排序值：存量库由 ensureColumn 追加在表尾，新建库列序保持一致 */
        sort                 INTEGER NOT NULL DEFAULT 0
      );

      -- 具名掉落表（#254）：主键是表 id（出厂值见配置快照的 common/elite/boss + 兜底 default）；
      -- **允许动态增删**（运营自建新表给多怪复用，同 mall_prices 定位），
      -- 被 monster_drops.table_id 引用中的行在 service 拒删。
      -- note 是运营注释（UUID 化之前的表名，让管理端一眼认出这张表是干什么的）
      CREATE TABLE IF NOT EXISTS drop_tables (
        id         TEXT    PRIMARY KEY,
        note       TEXT    NOT NULL DEFAULT '',
        picks      TEXT    NOT NULL DEFAULT '1',
        entries    TEXT    NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 每怪掉落配置（#254）：主键是怪物 key（= monsters.id，与怪物一一对应不可增删行）；
      -- source 标注 table / entries / none 三态，seed 自生成物 MONSTER_DROPS（220 只全内联）；
      -- 后台 PATCH 整份替换，将来的服务端掉落结算直读本表
      CREATE TABLE IF NOT EXISTS monster_drops (
        monster_key TEXT    PRIMARY KEY,
        source      TEXT    NOT NULL DEFAULT 'none',
        table_id    TEXT,
        picks       TEXT,
        entries     TEXT,
        updated_at  INTEGER NOT NULL DEFAULT 0,
        -- 掉落整体强制绑定（#789）：1 = 这只怪掉出来的东西一律绑定角色（同样必须在最后一列）
        bind_drops  INTEGER NOT NULL DEFAULT 0
      );

      -- 怪物卡片（#2147）：一行 = 一种怪物卡片。来源怪物只存 id（无外键，删怪不级联）；
      -- quality 是品质等级（数值越大越高，代码不当枚举）；max_star 是这张卡能合成到的最高星。
      -- 本期只有配置模型，玩家持有卡片是运行时数据，后续单独设计。
      CREATE TABLE IF NOT EXISTS monster_cards (
        id          TEXT    PRIMARY KEY,
        monster_id  TEXT    NOT NULL DEFAULT '',
        label       TEXT    NOT NULL DEFAULT '',
        icon        TEXT    NOT NULL DEFAULT '',
        quality     INTEGER NOT NULL DEFAULT 1,
        max_star    INTEGER NOT NULL DEFAULT 10,
        -- 这张卡选定的属性键（#2151）：缺省 maxHp，白名单见 monster-cards.ts；全星共用这一个属性
        attr_key    TEXT    NOT NULL DEFAULT 'maxHp',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 卡片星级合成规则（#2147 / #2151）：(card_id, target_star) 联合主键，一行 = 升到某一星的规则。
      -- materials 是通用材料清单 JSON（[{star,count}]）；attr_value 是**这一星**给角色属性的加成数
      -- （#2151 从自由 JSON attr_bonus 改为单数值，属性由卡片表的 attr_key 统一指定，缺省 1）。
      -- 服务端只校验形状、不参与任何战斗结算（本期只做配置 + 管理端）。
      -- target_star 从 2 起（1 星是初始态，没有「合成到 1 星」）；删卡时级联删规则。
      CREATE TABLE IF NOT EXISTS monster_card_stars (
        card_id      TEXT    NOT NULL,
        target_star  INTEGER NOT NULL,
        materials    TEXT    NOT NULL DEFAULT '[]',
        attr_value   INTEGER NOT NULL DEFAULT 1,
        updated_at   INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (card_id, target_star)
      );

      -- 卡片数量升级门槛（#2152）：全服统一，一行 = 一个星级需要的持有张数。
      -- 这是唯一的升级口径；monster_card_stars.materials 只留作旧配置留档，不再参与升级判定。
      CREATE TABLE IF NOT EXISTS card_level_thresholds (
        star           INTEGER PRIMARY KEY,
        required_count INTEGER NOT NULL DEFAULT 1,
        updated_at     INTEGER NOT NULL DEFAULT 0
      );

      -- 玩家持有的每张卡数量（#2152）：一行 = 一个角色一种卡。
      -- 星级与升级进度都从 count + card_level_thresholds 现算，表里不存冗余 star。
      CREATE TABLE IF NOT EXISTS role_cards (
        role_id    TEXT    NOT NULL,
        card_id    TEXT    NOT NULL,
        count      INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, card_id)
      );

      -- 技能（#367）：owner 区分角色 / 怪物，同一张表 —— 技能对两边完全同构，
      -- 拆两张表只会让「同一个技能既给人又给怪」变成复制。
      -- 角色行 seed 自生成物 SKILLS（id 被技能栏 / 快捷键 / 角色存档引用，不可增删）；
      -- damage_coefficients 是 JSON（下标 = 技能等级），status_id 非空 = 释放后给自己挂状态。
      CREATE TABLE IF NOT EXISTS skills (
        id                  TEXT    PRIMARY KEY,
        owner               TEXT    NOT NULL DEFAULT 'role',
        label               TEXT    NOT NULL DEFAULT '',
        icon                TEXT    NOT NULL DEFAULT '',
        category            TEXT    NOT NULL DEFAULT 'attack',
        target_type         TEXT    NOT NULL DEFAULT 'single',
        action              TEXT    NOT NULL DEFAULT '',
        distance            REAL    NOT NULL DEFAULT 0,
        -- 区域 / 群体技能的伤害半径与命中上限（#2216）：与施法距离 distance 分开。
        -- distance 只管「施法者到落点最多多远、超出不放」；aoe_radius 管「落点周围多大一圈」。
        -- 两者都填 0 时保持老行为：半径沿用 distance、上限沿用 AOE_MAX_TARGETS(8)，存量技能零变化。
        aoe_radius          REAL    NOT NULL DEFAULT 0,
        max_targets         INTEGER NOT NULL DEFAULT 0,
        level_req           INTEGER NOT NULL DEFAULT 1,
        description         TEXT    NOT NULL DEFAULT '',
        damage_coefficients TEXT    NOT NULL DEFAULT '[]',
        status_id           TEXT    NOT NULL DEFAULT '',
        require_target      INTEGER NOT NULL DEFAULT 1,
        can_auto            INTEGER NOT NULL DEFAULT 0,
        occupation          TEXT    NOT NULL DEFAULT '4',
        push_distance       REAL    NOT NULL DEFAULT 0,
        push_chance         REAL    NOT NULL DEFAULT 1,
        -- 暴击与破防（#826）：技能自带的暴击率 / 暴击倍率 / 无视防御比例。
        -- crit_damage = 0 表示「用角色那一份」，不覆盖角色属性；def_ignore = 1 等于无视全部防御。
        crit_rate           REAL    NOT NULL DEFAULT 0,
        crit_damage         REAL    NOT NULL DEFAULT 0,
        def_ignore          REAL    NOT NULL DEFAULT 0,
        -- 两段连击（#826 第三批）：第二段的伤害 = 第一段 × 这个系数，0 = 没有第二段。
        -- 系数而不是绝对伤害：第一段吃攻击区间随机与暴击，第二段必须跟着同一份随机走，
        -- 否则「同一次出手两段伤害差得比换装备还多」。
        second_hit_ratio    REAL    NOT NULL DEFAULT 0,
        -- 拉人（#826 第三批）：把目标朝施法者拉回多少像素，0 = 不拉。与 push_distance
        -- 方向相反（推是远离施法者），两者可以同时配（先拉后推这种技能不常见，但语义不冲突）
        pull_distance       REAL    NOT NULL DEFAULT 0,
        updated_at          INTEGER NOT NULL DEFAULT 0,
        -- 释放行为（#1166）：attack 单体攻击 / status 自身状态 / dash 自身突进。
        -- 客户端按它分发释放实现；默认 attack 与 #1166 之前所有单体技能的老行为一致。
        -- 放在 updated_at 之后：与存量库 ALTER TABLE ADD COLUMN 补出来的列序一致
        behavior            TEXT    NOT NULL DEFAULT 'attack',
        -- 动作伴随特效（#1742）：释放技能时在施法者身上播的那一条 effects，0 = 不播。
        -- #1656 的四槽位（攻击 / 技能 / 目标 / 区域）在这里合并成一列 —— 技能特效不再分
        -- 「贴谁、落在哪」，资源与挂点全走记录自己的配置。
        effect_id           TEXT NOT NULL DEFAULT '',
        -- 按等级的冷却与蓝耗（#1674 / #1684）：JSON 数组，下标 + 1 = 技能等级。
        -- #1684 起单值 cooldown / mp_cost 已下线（启动迁移把旧单值写成第 1 档再删列），
        -- 空数组 = 0（不限制冷却 / 不消耗法力）；越档取最后一档
        -- （见 common/constants/skill-cooldown 与 skill-mp-cost）。
        -- 放在最后与 ALTER 补列顺序对齐
        cooldowns           TEXT    NOT NULL DEFAULT '[]',
        mp_costs            TEXT    NOT NULL DEFAULT '[]',
        -- 按等级的动作速度（#2389）：JSON 数组（每秒循环次数），下标 + 1 = 技能等级；
        -- 0 / 空数组 = 继承角色该动作的基础倍率（纯演出，不进冷却与结算）
        action_speeds       TEXT    NOT NULL DEFAULT '[]',
        -- 基础攻击技能（#1743）：每个职业的「普通攻击」（左键点怪那一发）。
        -- 1 = 该行是基础攻击：分类 / 目标 / 行为 / 等级需求 / 挂载状态 / 特殊效果
        -- 由服务端归一（见 game-config.service 的 normalizeBasicAttack）；
        -- 冷却 / 蓝耗 / 动作速度 / 伤害系数按等级可配、可升级（缺省 1 秒 / 0 点 / 物攻 ×1），
        -- 也能绑快捷键。
        is_basic_attack     INTEGER NOT NULL DEFAULT 0,
        -- 目标伴随特效（#1752）：释放后在**目标那边**播的那一条 effects，0 = 不播。
        -- 与 effect_id 的分工是「贴谁」：effect_id 只贴施法者（动作伴随），这一列只贴目标。
        -- 单体（target_type = 1）贴被打的那只怪；区域 / 群体（0 / 2）贴落点。
        -- 自身（3）没有目标 —— 配了会被校验拒掉，而不是配了不生效（静默失效最坏）。
        -- 放在最后与 ALTER 补列顺序对齐
        target_effect_id    TEXT NOT NULL DEFAULT '',
        -- 释放音效（#1767）：resources 相对路径、带扩展名（如 audio/skill-1000.wav），
        -- 空串 = 不播。技能音效按「这一个技能」配，不占用音效配置那 13 个固定 key
        -- （那些 key 的前提是客户端有播放代码；技能是数据行，音效跟着行走）。
        -- 放在最后与 ALTER 补列顺序对齐
        cast_audio          TEXT    NOT NULL DEFAULT '',
        -- 按等级的升级等级条件（2026-12-26）：JSON 数组，下标 + 1 = 技能等级，
        -- 值 = 升到该级所需的角色累计等级（0 / 空数组 = 不限；越档取最后一档）。
        -- 放在最后与 ALTER 补列顺序对齐
        upgrade_level_reqs  TEXT    NOT NULL DEFAULT '[]',
        -- 客户端右键允许自动释放后的快捷栏边框 key（如 border-30135；空串 = 不显示）。
        -- 只有服务端 can_auto = 1 且客户端也允许时，快捷栏才显示这个边框；效果跟随边框清单
        auto_border_key     TEXT    NOT NULL DEFAULT ''
      );

      -- 状态（#367 / #1713）：同样 owner 区分角色 / 怪物；原先的 combat 数值修正整块下线
      CREATE TABLE IF NOT EXISTS statuses (
        id               TEXT    PRIMARY KEY,
        owner            TEXT    NOT NULL DEFAULT 'role',
        label            TEXT    NOT NULL DEFAULT '',
        icon             TEXT    NOT NULL DEFAULT '',
        duration         REAL    NOT NULL DEFAULT 0,
        source           TEXT    NOT NULL DEFAULT 'skill',
        description      TEXT    NOT NULL DEFAULT '',
        -- 控制标记：{stun:1, root:1, silence:1}。stun = 禁移动 + 禁出手，root = 只禁移动，
        -- silence = 只禁出手。眩晕与麻痹在服务端是同一条判据（都是 stun），只是来源 / 图标不同
        control_flags    TEXT    NOT NULL DEFAULT '{}',
        updated_at       INTEGER NOT NULL DEFAULT 0,
        -- 按等级的属性调整倍率（#1674 / #1713）：JSON 数组，index + 1 = 技能等级，
        -- 元素是 STATUS_LEVEL_RATIO_KEYS 那 11 项的可选子集（值 = 直接倍率：1.1 = ×1.1，100 血 → 110）。
        -- 空数组 = 所有等级都不调整（= #1674 之前的行为），所以存量行零迁移
        levels           TEXT    NOT NULL DEFAULT '[]',
        -- 身上持续特效（#1685）：关联一条 effects 记录，0 = 没配。
        -- #1685 之前这里是 effect（资源路径）+ effect_hold_last + 三个挂点列，
        -- 状态自己一套口径；现在资源 / 8 方向偏移 / 缩放 / 播放形态全部读记录，
        -- 启动迁移把旧值折成记录后删掉那五列。放在最后与 ALTER 补列顺序对齐
        effect_id        TEXT NOT NULL DEFAULT ''
      );

      -- 技能特效库（#1656）：一条记录 = 一套图集 + 8 方向偏移 + 缩放 + 播放形态。
      -- 技能行（effect_id）与状态行（statuses.effect_id）按 id 引用它，同一条特效可以被
      -- 多处复用；「往哪摆」全在记录自己的偏移里（#1742 起技能侧只有一个「动作伴随特效」槽，
      -- 永远贴施法者；#1736 起记录上没有类别，管理端参考物由运营自选）。
      -- **状态技能的身上持续特效也是引用这里的记录**（#1685 起 statuses.effect_id），
      -- 状态侧不再有第二套「资源路径 + 单组偏移」的配置。
      -- offsets 是 JSON（[{x,y} × 8]，下标同客户端 configs/animation.directions）；
      -- 全 0 存 []（读侧补定长），存量行因此只占一个空数组。
      -- 删除受引用保护：仍被技能引用时服务端拒绝（配置表不建外键，SQLite 外键不校验 ORM 侧语义）
      CREATE TABLE IF NOT EXISTS effects (
        id          TEXT PRIMARY KEY,
        name        TEXT    NOT NULL DEFAULT '',
        resource    TEXT    NOT NULL DEFAULT '',
        -- 动作分组（#1726）：图集里一套动作的分组名（帧路径中间那一段，如 casting / loop）。
        -- 空串 = 整包播（#1726 之前的所有行都是这个语义，零迁移）
        action      TEXT    NOT NULL DEFAULT '',
        play_mode   TEXT    NOT NULL DEFAULT 'once',
        duration    REAL    NOT NULL DEFAULT 0,
        layer       TEXT    NOT NULL DEFAULT 'over',
        offsets     TEXT    NOT NULL DEFAULT '[]',
        scale       REAL    NOT NULL DEFAULT 1,
        note        TEXT    NOT NULL DEFAULT '',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 怪物技能挂载（#372）：哪只怪放哪些技能 + 优先级 + 冷却覆写。
      -- 与技能表分家的原因：技能行可被多只怪共用（同表 owner=monster），挂载是关系不是属性。
      -- 复合主键 = 一只怪同一个技能只能挂一次；整份替换时删掉的行就是「不放了」。
      CREATE TABLE IF NOT EXISTS monster_skills (
        monster_key      TEXT    NOT NULL,
        skill_id         TEXT    NOT NULL,
        priority         INTEGER NOT NULL DEFAULT 0,
        cooldown         REAL,
        updated_at       INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (monster_key, skill_id)
      );

      -- 帮会（#388，社交 epic #387 刀一）：一个角色只能在一个帮会里，
      -- 这条由 guild_members 的唯一索引约束，不靠业务自觉。
      -- level / funds 只占位（帮会等级与资金不在这一刀），写业务前先想清楚它们由谁改。
      CREATE TABLE IF NOT EXISTS guilds (
        id         TEXT PRIMARY KEY,
        -- 所属区（#958）：建帮时取帮主角色的区，成员 / 列表 / 申请全按它收口。
        -- 名字仍然**全局唯一**（跨区同名会让搜索、举报、客服沟通无法区分）
        zone_id    INTEGER NOT NULL DEFAULT 1,
        name       TEXT NOT NULL UNIQUE,
        notice     TEXT NOT NULL DEFAULT '',
        leader_id  TEXT NOT NULL,
        level      INTEGER NOT NULL DEFAULT 1,
        funds      INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 成员：复合主键 = 同一个人在同一个帮会里只有一行；role_id 唯一 = 一个人只能在一个帮会
      CREATE TABLE IF NOT EXISTS guild_members (
        guild_id  TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
        role_id   TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        rank      TEXT NOT NULL DEFAULT 'member',
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, role_id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_guild_members_role ON guild_members(role_id);

      -- 入帮申请：同一人对同一帮会只留一条（重复申请 = 覆盖留言，不堆积）
      CREATE TABLE IF NOT EXISTS guild_applications (
        guild_id   TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
        role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        message    TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, role_id)
      );

      -- 社交：好友与敌人（#389）
      CREATE TABLE IF NOT EXISTS role_friends (
        role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        friend_id  TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        -- pending 待处理 / accepted 已互为好友
        status     TEXT NOT NULL DEFAULT 'pending',
        -- 这一对是谁发起的（同意 / 拒绝都要知道「谁在等我」）
        requested_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (role_id, friend_id)
      );
      CREATE TABLE IF NOT EXISTS role_enemies (
        role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        enemy_id   TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (role_id, enemy_id)
      );

      -- 屏蔽 / 拉黑（#398）：单向一行（同 role_enemies 口径）——我拉黑我的，对方既不知道
      -- 也不受影响。过滤由服务端做（聊天投递前剔除、互见帧按观看者剔除），客户端拿不到
      -- 「谁拉黑了我」这层信息，也就没法据此反制
      CREATE TABLE IF NOT EXISTS role_blocks (
        role_id         TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        blocked_role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        created_at      INTEGER NOT NULL,
        PRIMARY KEY (role_id, blocked_role_id)
      );
      -- 反查「谁拉黑了我」：聊天 / 互见的过滤只看正向（我拉黑了谁），
      -- 这个索引留给好友申请的准入判定（他不该看到我拉黑他的人发来的申请）
      CREATE INDEX IF NOT EXISTS idx_role_blocks_blocked ON role_blocks(blocked_role_id);

      -- 举报（#398）：只落库 + 管理端只读列表，**不做自动处罚**（判定交给人）
      -- 刻意不加角色外键：被举报的人 / 举报的人被删号后，这条记录仍要能查（证据不该随人消失），
      -- 名字在查询时 LEFT JOIN 出来，查不到就显示 id
      CREATE TABLE IF NOT EXISTS role_reports (
        id               TEXT PRIMARY KEY,
        role_id          TEXT NOT NULL,
        target_role_id   TEXT NOT NULL,
        category         TEXT NOT NULL DEFAULT 'other',
        reason           TEXT NOT NULL DEFAULT '',
        status           TEXT NOT NULL DEFAULT 'pending',
        created_at       INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_role_reports_created ON role_reports(created_at);
      CREATE INDEX IF NOT EXISTS idx_role_reports_pair ON role_reports(role_id, target_role_id);

      -- 队伍（#399）：两张表 —— 队伍本体（谁建的 / 谁是队长）与成员表（谁在队里）
      -- 与聊天 / 拾取那种纯内存账本不同，队伍**落库**：实时进程一重启就把所有人的队伍清空
      -- 说不过去（重连回来还在同一个队才符合预期），而且存档进程也要能读到它。
      -- 队长的唯一写者就是 parties.leader_role_id（成员表不存 is_leader，否则两个写者会漂）
      CREATE TABLE IF NOT EXISTS parties (
        id             TEXT PRIMARY KEY,
        leader_role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        created_at     INTEGER NOT NULL
      );
      -- role_id UNIQUE = 一个角色只能在一个队里：把「一人一队」交给数据库，
      -- 业务代码就不用每次并发加入前先查一遍再写（查了也会被并发穿过去）
      CREATE TABLE IF NOT EXISTS party_members (
        party_id  TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
        role_id   TEXT NOT NULL UNIQUE REFERENCES roles(id) ON DELETE CASCADE,
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (party_id, role_id)
      );
      CREATE INDEX IF NOT EXISTS idx_party_members_party ON party_members(party_id);

      -- 任务配置（#396，epic #394）：quests 表是管理端「任务配置」的可改层，
      -- seed 来自共享快照 QUESTS（INSERT OR IGNORE，运营改过的行不会被重启覆盖）；
      -- 允许动态增删，被 quest_progress 引用中的行在业务层拒删
      CREATE TABLE IF NOT EXISTS quests (
        -- id = UUID 主键（全站统一口径）；进度 / 任务链 / prev_quest_id 引用的也是它
        id              TEXT    PRIMARY KEY,
        kind            TEXT    NOT NULL DEFAULT 'main',
        label           TEXT    NOT NULL DEFAULT '',
        description     TEXT    NOT NULL DEFAULT '',
        prev_quest_id   TEXT    NOT NULL DEFAULT '',
        min_level       INTEGER NOT NULL DEFAULT 1,
        npc_id          TEXT    NOT NULL DEFAULT '',
        objective_type  TEXT    NOT NULL DEFAULT 'kill',
        objective_target TEXT   NOT NULL DEFAULT '',
        objective_count INTEGER NOT NULL DEFAULT 1,
        reward_bind_gold INTEGER NOT NULL DEFAULT 0,
        reward_exp      INTEGER NOT NULL DEFAULT 0,
        reward_items    TEXT    NOT NULL DEFAULT '[]',
        updated_at      INTEGER NOT NULL DEFAULT 0
      );

      -- 任务进度状态机（#396）：可接 = 无行；accepted 进行中 → ready 可交付 → claimed 已领奖。
      -- **daily 与 main 一样保留 claimed 行**（#815）：删行就把「今天领过」的证据一起删了，
      -- 闸门只能另建计数器。保留行 + reset_day（每日 05:00 切日）天然一行一状态、天然可审计。
      -- 不加 REFERENCES quests(id) 外键：任务下架不该连带抹掉玩家进度历史
      CREATE TABLE IF NOT EXISTS quest_progress (
        role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        quest_id   TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'accepted',
        progress   INTEGER NOT NULL DEFAULT 0,
        claimed_at INTEGER,
        reset_day  INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (role_id, quest_id)
      );
      CREATE INDEX IF NOT EXISTS idx_quest_progress_quest ON quest_progress(quest_id);

      -- 任务链（#2183）：一条链 = 一组有序任务，玩家进游戏自动接链首、交完自动接下一环。
      -- 链是「运营编排」，quests 是「单条任务配置」：链节点引用 quest_id，不复制任务内容。
      -- 建链/调序时同步回写 quests.prev_quest_id = 上一节点 id，让客户端 QuestStore.eligible
      -- 与服务端 prevClaimed 沿用同一判据（不新增第二套可接口径）。
      CREATE TABLE IF NOT EXISTS quest_chains (
        -- id = UUID 主键（quest_chain_nodes.chain_id 引用的也是它）
        id          TEXT    PRIMARY KEY,
        label       TEXT    NOT NULL DEFAULT '',
        kind        TEXT    NOT NULL DEFAULT 'main',
        enabled     INTEGER NOT NULL DEFAULT 1,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS quest_chain_nodes (
        chain_id    TEXT NOT NULL,
        quest_id    TEXT NOT NULL,
        seq         INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (chain_id, quest_id)
      );
      CREATE INDEX IF NOT EXISTS idx_quest_chain_nodes_chain ON quest_chain_nodes(chain_id, seq);

      -- 成就配置（#401，epic #394）：achievements 表是管理端「成就配置」的可改层，
      -- seed 来自共享快照 ACHIEVEMENTS（INSERT OR IGNORE，运营改过的行不会被重启覆盖）；
      -- 允许动态增删，被 role_achievements 引用中的行在业务层拒删
      CREATE TABLE IF NOT EXISTS achievements (
        -- id = UUID 主键（role_achievements.achievement_id 引用的也是它）
        id               TEXT    PRIMARY KEY,
        category         TEXT    NOT NULL DEFAULT 'battle',
        label            TEXT    NOT NULL DEFAULT '',
        description      TEXT    NOT NULL DEFAULT '',
        condition_type   TEXT    NOT NULL DEFAULT 'kill',
        condition_target TEXT    NOT NULL DEFAULT '',
        condition_count  INTEGER NOT NULL DEFAULT 1,
        reward_bind_gold INTEGER NOT NULL DEFAULT 0,
        reward_exp       INTEGER NOT NULL DEFAULT 0,
        reward_items     TEXT    NOT NULL DEFAULT '[]',
        -- 奖励称号（真关联 titles.id，空串 = 不奖称号；选了就自动把称号渠道切到 achievement）
        reward_title_id  TEXT    NOT NULL DEFAULT '',
        sort_order       INTEGER NOT NULL DEFAULT 0,
        hidden           INTEGER NOT NULL DEFAULT 0,
        updated_at       INTEGER NOT NULL DEFAULT 0
      );

      -- 成就进度（#401）：只有**累计型**条件（kill / quest）在这里落进度 ——
      -- 状态型（level / combat / collect）每次查询按角色当前状态现算，存投影只会得到
      -- 「角色变强了进度没动」的死数据。
      -- achieved_at 非空 = 已达成（可领）；claimed_at 非空 = 已领奖（不可重复领）。
      -- 不加 REFERENCES achievements(id) 外键：成就下架不该连带抹掉玩家的达成记录
      CREATE TABLE IF NOT EXISTS role_achievements (
        role_id        TEXT    NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        achievement_id TEXT    NOT NULL,
        progress       INTEGER NOT NULL DEFAULT 0,
        achieved_at    INTEGER,
        claimed_at     INTEGER,
        updated_at     INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, achievement_id)
      );
      CREATE INDEX IF NOT EXISTS idx_role_achievements_achievement ON role_achievements(achievement_id);

      -- 游戏内邮件（#429）：与上面的 mail_queue（外发 SMTP 投递队列）**不是一回事** ——
      -- 那张表是「把信发到玩家注册邮箱」，这张表是「玩家在游戏里打开的收件箱」。
      -- 附件（绑定元宝 / 经验 / attachments）在**领取时**才入包：先领后删，未领的邮件带着附件留在箱里。
      CREATE TABLE IF NOT EXISTS role_mails (
        id          TEXT    PRIMARY KEY,
        role_id     TEXT    NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        -- 玩家看到的频道（#436）：system / reward / social / combat，四个枚举必须收敛
        channel     TEXT    NOT NULL DEFAULT 'system',
        kind        TEXT    NOT NULL DEFAULT 'system',
        title       TEXT    NOT NULL DEFAULT '',
        body        TEXT    NOT NULL DEFAULT '',
        bind_gold   INTEGER NOT NULL DEFAULT 0,
        exp         INTEGER NOT NULL DEFAULT 0,
        attachments TEXT    NOT NULL DEFAULT '[]',
        read_at     INTEGER,
        claimed_at  INTEGER,
        -- 收件箱保质期（#439）：毫秒时间戳，NULL = 永不过期。
        -- 与 mail_queue 的 MAIL_RETENTION_DAYS（投递记录保留期）是两件事，别混
        expires_at  INTEGER,
        -- 过期前自动入包（#867）：到期前 3 天由 GameMailAutoClaimService 把奖励塞进背包。
        -- 只存「结果」两列，不存「计划时刻」—— 那个由 expires_at 减 3 天唯一决定，
        -- 落库就是第二份真相（改了提前量还得刷全表）。0 = 还没成功过
        auto_claimed_at     INTEGER NOT NULL DEFAULT 0,
        -- 失败次数（背包满 / 乐观锁冲突）。到上限就停手，邮件留在箱里等人工 —— 绝不「悄悄删掉」
        auto_attempts       INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL DEFAULT 0
      );
      -- 收件箱永远按「这个角色 + 时间倒序」取，未领数也用得上 claimed_at
      CREATE INDEX IF NOT EXISTS idx_role_mails_box ON role_mails(role_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_role_mails_unclaimed ON role_mails(role_id, claimed_at);
      -- 自动入包的扫描键：只有「有保质期且还没领」的行会被扫到（部分索引，别全表扫）
      CREATE INDEX IF NOT EXISTS idx_role_mails_auto ON role_mails(expires_at) WHERE claimed_at IS NULL;

      -- 建号欢迎邮件（单行配置）：新角色创建后自动投递一封收件箱消息，附件可携带礼包道具。
      -- 配置表（跟 git 走）：运营改完，下一个新角色建号即按新配置发；不重试历史角色。
      CREATE TABLE IF NOT EXISTS role_create_mails (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        enabled     INTEGER NOT NULL DEFAULT 0,
        title       TEXT    NOT NULL DEFAULT '',
        body        TEXT    NOT NULL DEFAULT '',
        bind_gold   INTEGER NOT NULL DEFAULT 0,
        exp         INTEGER NOT NULL DEFAULT 0,
        items       TEXT    NOT NULL DEFAULT '[]',
        -- 保质期（天）：0 = 永久，> 0 = 指定天数（默认 30 天，与系统投递口径一致）
        ttl_days    INTEGER NOT NULL DEFAULT 30,
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 运营群发批次（#438）：一次群发一行，不是「一次群发每人一行」。
      -- 这是幂等的唯一闸门（id 由运营端生成，重复提交同一批次直接返回既有结果），
      -- 也是「这条群发是谁在什么时候发给多少人」的唯一记录 —— role_mails 那几万行只带
      -- 一个 batch_id 指回来，正文与附件在这里存一份（不随行数膨胀）。
      CREATE TABLE IF NOT EXISTS mail_broadcasts (
        -- 批次号：运营界面上看到的那串；**由调用方给**，服务端不生成（否则重试换号就不幂等了）
        id            TEXT    PRIMARY KEY,
        channel       TEXT    NOT NULL,
        kind          TEXT    NOT NULL DEFAULT 'admin-broadcast',
        title         TEXT    NOT NULL DEFAULT '',
        body          TEXT    NOT NULL DEFAULT '',
        bind_gold     INTEGER NOT NULL DEFAULT 0,
        exp           INTEGER NOT NULL DEFAULT 0,
        attachments   TEXT    NOT NULL DEFAULT '[]',
        -- 投放范围快照（JSON：scope / zoneId / minLevel / maxLevel）
        -- 存快照而不是存外键：区后来被合并了、等级段口径变了，历史批次仍要能解释「当时发给了谁」
        filter        TEXT    NOT NULL DEFAULT '{}',
        -- 目标人数（发送前按筛选条件算一次）与实发条数（每批累加）。
        -- 两个数不等是正常的：发送过程中有角色创建 / 删除；差异本身就是排查线索
        target_count  INTEGER NOT NULL DEFAULT 0,
        sent_count    INTEGER NOT NULL DEFAULT 0,
        operator_id   TEXT    NOT NULL DEFAULT '',
        operator_name TEXT    NOT NULL DEFAULT '',
        created_at    INTEGER NOT NULL DEFAULT 0,
        -- 完成时刻（NULL = 还在写；进程挂在中间时这一列会停在 NULL，见 GameMailBroadcastService）
        finished_at   INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_mail_broadcasts_time ON mail_broadcasts(created_at DESC);

      -- 客户端运行时参数（#605）：单行表（id 恒为 1），三个分组各一列 JSON。
      -- drop / autoBattle 服务端不消费（只随配置快照下发，客户端用来调手感）；
      -- guild 是**服务端校验门槛**（帮会名 / 公告 / 申请留言长度），客户端读到只为提前提示。
      -- 存 JSON 而不是 22 个列：参数按分组增删频繁，加一个参数不该动表结构。
      CREATE TABLE IF NOT EXISTS runtime_params (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        -- 列名带后缀：drop 是 SQL 保留字，裸用会让整段建表 SQL 语法错（第一次就踩了）
        drop_params TEXT    NOT NULL DEFAULT '{}',
        auto_battle TEXT    NOT NULL DEFAULT '{}',
        guild_rules TEXT    NOT NULL DEFAULT '{}',
        -- 物品冷却（#2055 建组，#2062 按类型分组）：每类一个毫秒值，0 = 该类不限制。
        -- 服务端判定与客户端倒计时共用同一份（旧口径是单值 cooldownMs，启动迁移会拆成八类）
        item_use    TEXT    NOT NULL DEFAULT '{"drugMs":1000,"moneyMs":1000,"scrollMs":1000,"returnStoneMs":1000,"redPacketMs":1000,"equipmentMs":1000,"fashionMs":1000,"bagOpMs":1000}',
        -- 怪物 AI（#655）：攻击间隔 / 攻击距离 / 游荡半径… 原本是生成物 'MONSTER_AI'
        -- 的六个常量，服务端权威 AI 每 tick 读它。进这里而不是另开一张表：它同样是
        -- 「一进程一份、运营可调的参数」，与上面三组同性质
        monster_ai  TEXT    NOT NULL DEFAULT '{}',
        -- 位移校验（#811）：档位 + 速度上限 + 容差 + 穿墙开关 + 拉回节流。
        -- 与 monster_ai 同性质（一进程一份、运营可调、服务端独占、不进客户端快照），
        -- 所以进这一行而不是另开一张表
        movement    TEXT    NOT NULL DEFAULT '{}',
        -- 出手距离闸（#1030）：档位 + 抖动余量。与 movement 同性质（服务端独占、
        -- 不进客户端快照），**单独一列**而不是并进 movement：两者要能分别回滚
        -- （距离闸误伤时只关它，不能把移动校验一起关掉）
        cast_range  TEXT    NOT NULL DEFAULT '{}',
        -- AOI 推送口径（#1170）：格子边长 / 单帧实体上限 / 离开延迟 / 广播节拍。
        -- 与 movement / cast_range 同性质（服务端独占、不进客户端快照）；**重启生效** ——
        -- 格子边长热切会让已成形索引作废，四个参数统一启动时读一次
        aoi         TEXT    NOT NULL DEFAULT '{}',
        updated_at  INTEGER NOT NULL DEFAULT 0
      );

      -- 战斗力权重（#605）：属性名 → 倍率，**一个属性一行**。
      -- 为什么是 KV 行而不是单行宽表：键就是属性名（maxHp / physicalAttack …），
      -- 与快照 combatWeights 段（Record<string, number>）1:1，将来多一个权重属性
      -- 只多一行、不动表结构；读写都是「按 key 取」，不需要知道总共有几列。
      -- 出厂值在配置快照（生成物 COMBAT_WEIGHTS 的源头），缺行回落出厂。
      CREATE TABLE IF NOT EXISTS combat_weights (
        key        TEXT PRIMARY KEY,
        weight     REAL    NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 新手引导步骤（#605）：单行表，整张步骤表存一列 JSON 数组。
      -- 为什么整表一列而不是一行一步：步骤是**有序的一小张表**（出厂 6 步、上限 64 步），
      -- 运营调的是「顺序 / 文案 / 高亮位 / 推进事件」，整份保存比逐行增删更贴近编辑动作
      -- （与 equipment_meta 的回收价曲线同一手法）。行内顺序即体验顺序。
      CREATE TABLE IF NOT EXISTS guide_settings (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        steps      TEXT    NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL DEFAULT 0
      );

      -- 动作速度与移动速度（#2391）：单行表，全服一份兜底默认。
      -- 角色 / 怪物动作倍率各一列 JSON（键 = 动作枚举值，值 = 每秒循环次数），
      -- 走 / 跑移动速度各一列整数（像素/秒）。缺行 / 坏数据由 SpeedSettingsService 自检报错，
      -- 出厂行由配置快照导入 —— 启动不补行、不写默认值。
      CREATE TABLE IF NOT EXISTS speed_settings (
        id                 INTEGER PRIMARY KEY CHECK (id = 1),
        role_speed_rate    TEXT    NOT NULL DEFAULT '{}',
        monster_speed_rate TEXT    NOT NULL DEFAULT '{}',
        walk_speed         INTEGER NOT NULL DEFAULT 0,
        run_speed          INTEGER NOT NULL DEFAULT 0,
        updated_at         INTEGER NOT NULL DEFAULT 0
      );

      -- 装备外观（#695）：单行表，「哪个前后缀组合用哪个边框 / 详情背景」+「哪件特殊装备单独用哪个」。
      -- 四组各存一列 JSON 数组（15 组合 ×2 + 特殊装备自定义 ×2）；素材本体在客户端资源包，
      -- 服务端只存 key 字符串（与音效路径入库同一取向）。出厂值由服务常量 seed（INSERT OR IGNORE）。
      CREATE TABLE IF NOT EXISTS equipment_appearance (
        id                  INTEGER PRIMARY KEY CHECK (id = 1),
        borders             TEXT    NOT NULL DEFAULT '[]',
        backgrounds         TEXT    NOT NULL DEFAULT '[]',
        custom_borders      TEXT    NOT NULL DEFAULT '[]',
        custom_backgrounds  TEXT    NOT NULL DEFAULT '[]',
        border_items        TEXT    NOT NULL DEFAULT '[]',
        background_items    TEXT    NOT NULL DEFAULT '[]',
        updated_at          INTEGER NOT NULL DEFAULT 0
      );

      -- 角色身上生效中的状态（#822 / docs/22 A4）：**运行时表**，不是配置表 ——
      -- 不进快照、不进 config-sync，也不参与存档 v3 的迁移（存档里的 roles.data 没有它）。
      -- 一条 = 一个角色身上的一个状态（同 id 不并存：重复获得是叠层 + 刷新到期，不是新增行），
      -- 到期由读取方惰性清理 + 服务端每 5 秒扫一次（见 RoleStatusService）。
      -- 为什么落库而不是进程内 Map：怪物那份状态是「这只怪这一轮的表现」，掉线/重启丢掉无所谓；
      -- 角色状态会改结算（防御倍率 / 格挡），重启后凭空消失等于「登录即被白打一刀」，
      -- 而它又要跨两个进程读（存档进程死亡清、实时进程结算读），只能落库。
      CREATE TABLE IF NOT EXISTS role_status (
        role_id      TEXT    NOT NULL,
        status_id    TEXT    NOT NULL,
        stacks       INTEGER NOT NULL DEFAULT 1,
        expire_at    INTEGER NOT NULL,          -- 毫秒；服务端权威时间，不看客户端时钟
        source_skill TEXT    NOT NULL DEFAULT '',
        -- 历史列：#1713 起叠层与周期结算整块下线，本列不再被写入或读取（保留兼容旧存档）
        ticked_at    INTEGER NOT NULL DEFAULT 0,
        -- 挂上这个状态时技能是几级（#1674）：按等级取 statuses.levels 的那一档。
        -- 0 = 不知道（老行 / 怪物顺手挂的），读侧按第 1 档
        skill_level  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (role_id, status_id)
      );
      -- 清扫与「这个角色现在还有什么」都按这两列走
      CREATE INDEX IF NOT EXISTS idx_role_status_expire ON role_status(expire_at);
    `);

    // 存量库补列（CREATE TABLE IF NOT EXISTS 不会改已有表结构）
    // 掉落流水的「结果细分」（#803）：`overflow` 要能区分 auto / manual_clear。
    // 存量行留 null —— 那一列只有 overflow 用得上，其它结果的语义在 result 里已经完整
    this.ensureColumn("drop_records", "reason", "TEXT");
    // 训练假人（伤害测试桩）：存量行补 0 = 普通怪，行为与改动前一致
    this.ensureColumn("monsters", "training_dummy", "INTEGER NOT NULL DEFAULT 0");
    // 投影行冗余怪物名（#803）：存量行留 null（只是显示名，缺了不影响清场与拾取）
    this.ensureColumn("world_drops", "monster_label", "TEXT");
    // 边框 / 背景的实体注册表（#714）：清单本体住在列表页，棋盘与自定义表只引用 key ——
    // 出厂空表，读取时自动把被引用的 key 补进清单（老数据与 config-sync 出厂数据都不用迁移）
    this.ensureColumn("equipment_appearance", "border_items", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("equipment_appearance", "background_items", "TEXT NOT NULL DEFAULT '[]'");
    // 技能特效的动作分组（#1726）：存量行补空串 = 继续整包播，行为与改动前逐帧一致
    this.ensureColumn("effects", "action", "TEXT NOT NULL DEFAULT ''");
    // 武器外形种类：存量行补空串 = 未分类，不影响既有装备行为
    this.ensureColumn("equipments", "weapon_type", "TEXT NOT NULL DEFAULT ''");
    // 技能特效下线「类别」（#1736）：归属改由技能行的四列表达，工作台参考物改自选
    this.dropEffectCategoryColumn();
    // 暴击 / 破防（#826）：存量库补列后默认 0 —— 老行等于「不暴击、不破防」，行为与改动前一致
    this.ensureColumn("skills", "crit_rate", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("skills", "crit_damage", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("skills", "def_ignore", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("admins", "role", `TEXT NOT NULL DEFAULT '${AdminRole.ADMIN}'`);
    // 修订号（乐观锁）：存量库补列后老角色都是 1，客户端读到 1 推回来也是 1，不会误判冲突
    this.ensureColumn("roles", "revision", "INTEGER NOT NULL DEFAULT 1");
    // 令牌版本号（改密即失效旧令牌）：存量库补列后默认 0，而存量令牌里没有 ver 字段也按 0 处理，两者一致
    this.ensureColumn("accounts", "token_version", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("admins", "token_version", "INTEGER NOT NULL DEFAULT 0");
    // 奖池物品的展示顺序与大奖标记（#2051）：存量行两列都是默认值 —— `sort_order = 0` 在读取侧
    // 回落「权重降序」，老池子的展示顺序与改动前逐行一致；运营保存一次清单后顺序才由配置接管
    this.ensureColumn("lottery_items", "sort_order", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("lottery_items", "is_grand", "INTEGER NOT NULL DEFAULT 0");
    // 技能书使用职业限制（#2164）：存量行补 '4' —— 老书保持「全职业都能用」的旧行为
    this.ensureColumn("skill_books", "occupation", "TEXT NOT NULL DEFAULT '4'");
    // 上次作业区（#960）：管理端不绑区，但下拉框要记住上次的选择。存量管理员留 NULL，
    // 登录页会回退到第一个可选区（不写死 1：一区可能已经被合并了）
    this.ensureColumn("admins", "last_zone_id", "INTEGER");
    this.ensureColumn("audit_logs", "zone_id", "INTEGER");
    // 区服运营字段（#960）：P5 的开区 / 关区 / 排序先只需要这两个 ——
    // 存量区一律 open（历史上没有「关区」这个概念）
    this.ensureColumn("zones", "status", "TEXT NOT NULL DEFAULT 'open'");
    this.ensureColumn("zones", "sort", "INTEGER NOT NULL DEFAULT 0");
    // 开服时间 / 推荐 / 备注（#961）：`opened_at` 与 `created_at` 分开 —— 一区的 created_at
    // 是 0（seed 行），拿它算「开了多少天」会得到 1970 年；补列后存量区回落 created_at
    this.ensureColumn("zones", "opened_at", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("zones", "recommended", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("zones", "note", "TEXT");
    // 时装展示顺序（管理端列表与客户端衣柜共用）：存量行补 0，按 id 升序稳定回退
    this.ensureColumn("fashions", "sort", "INTEGER NOT NULL DEFAULT 0");
    this.run("UPDATE zones SET opened_at = created_at WHERE opened_at = 0 AND created_at > 0");
    // 区级世界代际（#961）：存量库第一次跑时按当前全局 epoch 补齐每一行 ——
    // 补 0 会让所有区的内存世界在同一拍全部作废（玩家看到本图怪整体重刷一次），
    // 而它们其实什么都没变
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS zone_world_meta (
        zone_id INTEGER PRIMARY KEY,
        epoch   INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO zone_world_meta (zone_id, epoch)
        SELECT z.id, (SELECT epoch FROM world_meta WHERE id = 1) FROM zones z;
    `);
    // 封禁闭环：原因 / 到期时间（null = 永久）/ 执行人 / 执行时间
    this.ensureColumn("accounts", "ban_reason", "TEXT");
    this.ensureColumn("accounts", "ban_until", "INTEGER");
    this.ensureColumn("accounts", "banned_by", "TEXT");
    this.ensureColumn("accounts", "banned_at", "INTEGER");
    // 玩家邮箱（个人信息）：可空；大小写不敏感唯一（同一邮箱只绑一个账号，未填写不限）
    this.ensureColumn("accounts", "email", "TEXT");
    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_email ON accounts(LOWER(email)) WHERE email IS NOT NULL;",
    );
    // 当前浏览区（#295 阶段二 → #957 降级）：存量账号全部归入一区。
    // **它不是归属**：角色属于哪个区只认 `roles.zone_id`；这一列只决定「选角页拉哪个区的角色」。
    this.ensureColumn("accounts", "active_zone_id", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("world_monsters", "zone_id", "INTEGER NOT NULL DEFAULT 1");
    // 在线心跳（#547）：与 online_role_id 同生同灭。补列后存量在线标记的心跳是 NULL，
    // 而「NULL 心跳」在清算判据里等于已过期 —— 直接上线会把所有在线玩家 mass kick。
    // 这里垫成启动时刻，给活连接一个完整宽限窗让实时进程接管续约；真死连接宽限期后照清。
    this.ensureColumn("accounts", "online_heartbeat_at", "INTEGER");
    this.db
      .prepare("UPDATE accounts SET online_heartbeat_at = ? WHERE online_role_id IS NOT NULL AND online_heartbeat_at IS NULL")
      .run(Date.now());

    // 消息频道（#436）：存量邮件按 kind 回填一次 —— 成就兜底的邮件属于「奖励」频道，
    // 其余留在「系统」。幂等：只动「还是默认值且来源已明确」的行
    this.ensureColumn("role_mails", "channel", "TEXT NOT NULL DEFAULT 'system'");
    this.db.exec("UPDATE role_mails SET channel = 'reward' WHERE kind = 'achievement' AND channel = 'system'");
    // 收件箱保质期（#439）：存量行全是 NULL = 永不过期（与「没有该字段」同义，老邮件不因为补列而消失）
    this.ensureColumn("role_mails", "expires_at", "INTEGER");
    // 过期前自动入包（#867）：两列都是「结果」，0 = 没有过。存量行不动（老邮件按老口径走：
    // 没 `expires_at` 就不会被扫到）。部分索引也在这里补 —— 老库的 CREATE TABLE 阶段过去了
    this.ensureColumn("role_mails", "auto_claimed_at", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("role_mails", "auto_attempts", "INTEGER NOT NULL DEFAULT 0");
    this.db.exec(
      "CREATE INDEX IF NOT EXISTS idx_role_mails_auto ON role_mails(expires_at) WHERE claimed_at IS NULL",
    );
    // 群发批次号（#438）：**可空** —— 单发 / 系统投递没有批次，NULL 就是「不属于任何群发」。
    // 不给默认值：默认空串会让「有没有群发」变成一个要判空串的布尔，而 NULL 在 SQL 里本来就
    // 是「不知道 / 不适用」。存量行一律 NULL（历史上没有群发这回事）
    this.ensureColumn("role_mails", "batch_id", "TEXT");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_role_mails_batch ON role_mails(batch_id) WHERE batch_id IS NOT NULL");
    // 击杀数（#400）：排行榜的原料。放在 roles 行上而不是独立表 —— 写路径唯一（结算时 +1），
    // 客户端的存档覆盖（PUT /roles/:id 换 data）压根碰不到这一列，多一张表只会多一次 join。
    this.ensureColumn("roles", "kills", "INTEGER NOT NULL DEFAULT 0");
    // 坏档标记（#819 / I6）：`data` 这列解析不出来时置 1，进入游戏直接被拒（20029），
    // 等人工把 JSON 修好、下一次解析成功再自动清掉。**不删行、不改 data** ——
    // 删行是「毁掉证据」，改 data 是「把坏档洗成空档」，两者都让事后查不清发生了什么
    this.ensureColumn("roles", "corrupted", "INTEGER NOT NULL DEFAULT 0");
    // NPC 外观（#603 第七域）：客户端不再存素材目录 / 缩放 / 偏移，老库补列；
    // src 先落空串，随后由 GameConfigService.seedNpcs 的 backfillAppearance 填（只在空串时填）
    this.ensureColumn("npcs", "src", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("npcs", "scale_x", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("npcs", "scale_y", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("npcs", "pos_x", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("npcs", "pos_y", "REAL NOT NULL DEFAULT 0");
    // 入口功能绑定（#1369）：'' = 没绑；'title' 称号 / 'soul' 战魂 / 'rank' 军衔。
    // 客户端点击该 NPC 直开对应弹窗；一个功能同时只绑一个 NPC（互斥由 updateNpc 维护）
    this.ensureColumn("npcs", "feature", "TEXT NOT NULL DEFAULT ''");
    // 装备显示与规则字段（#603 第九域）：老库只有名称与数值，补列后由 seedEquipments 的
    // backfillAppearance 一次性回填（只在 icon 还是空串时填 —— 见那个方法的注释）
    this.ensureColumn("equipments", "occupation", "TEXT NOT NULL DEFAULT '4'");
    this.ensureColumn("equipments", "sex", "TEXT NOT NULL DEFAULT '3'");
    this.ensureColumn("equipments", "description", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("equipments", "icon", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("equipments", "in_atlas", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("equipments", "out_atlas", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("equipments", "tags", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("equipments", "in_pos_x", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("equipments", "in_pos_y", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("equipments", "in_scale_x", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("equipments", "in_scale_y", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("equipments", "in_rotate", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("equipments", "out_scale", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("equipments", "out_positions", "TEXT NOT NULL DEFAULT '[]'");
    // 怪物表现参数（#2339）：可选中节点尺寸缺省沿用素材实测身体尺寸，缩放缺省 1，8 向偏移缺省 0。
    this.ensureColumn("monster_presentation", "select_width", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("monster_presentation", "select_height", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("monster_presentation", "select_sizes", "TEXT NOT NULL DEFAULT '[]'");
    // 礼包（#2171）：获取方式 + 动态边框（存量库补列）
    this.ensureColumn("gift_packs", "mode", "TEXT NOT NULL DEFAULT 'all'");
    this.ensureColumn("gift_packs", "random_count", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("gift_packs", "border_key", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("gift_packs", "border_effect", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("monster_presentation", "scale_x", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("monster_presentation", "scale_y", "REAL NOT NULL DEFAULT 1");
    this.ensureColumn("monster_presentation", "positions", "TEXT NOT NULL DEFAULT '[]'");
    this.db.exec(
      "UPDATE monster_presentation SET select_width = content_width, select_height = content_height WHERE select_width = 0 AND content_width > 0 AND content_height > 0",
    );
    // 线（#809）：存量行全落公共线 `'0'`（分线 / 副本是本刀之后的事）。补列必须在这条
    // 迁移之前 —— 它要把 slot 一起写进新的 instanceId（`m3_z1_c0_12`）
    this.ensureColumn("world_monsters", "slot", "TEXT NOT NULL DEFAULT '0'");
    this.migrateWorldMonsterInstanceIds();
    // 药品 / 物品图标（#603 第十域）：客户端不再存图标（它拼不出 `item/drug-hp-1` 这类路径，
    // 与地图 / 特效那种「能按 id 推导」的不同）—— 老库补列后由 seedDrugs / seedItems
    // 的 backfillIcon 一次性回填（只在 icon 还是空串时填）
    this.ensureColumn("drugs", "icon", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("items", "icon", "TEXT NOT NULL DEFAULT ''");
    // 技能职业归属与击退距离（#603 第十一域）：客户端技能栏按 occupation 重建「职业→技能」映射，
    // push_distance 以前只写在客户端配置里（快照不覆盖它），不补列这两项会一起丢
    this.ensureColumn("skills", "occupation", "TEXT NOT NULL DEFAULT '4'");
    this.ensureColumn("skills", "push_distance", "REAL NOT NULL DEFAULT 0");
    // 撞飞概率（#826 第二批）：0 = 从不撞飞，1 = 必撞；带 DEFAULT，存量行自动补 1（必推，与旧行为一致）
    this.ensureColumn("skills", "push_chance", "REAL NOT NULL DEFAULT 1");
    // 两段连击 / 拉人（#826 第三批）：默认 0 = 都没有，存量行行为不变
    this.ensureColumn("skills", "second_hit_ratio", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("skills", "pull_distance", "REAL NOT NULL DEFAULT 0");
    // 伤害半径 / 命中上限（#2216）：补列默认 0 = 沿用旧口径（半径=施法距离、上限=8），
    // 存量技能行为完全不变；管理端填了新值才改用独立配置。
    this.ensureColumn("skills", "aoe_radius", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("skills", "max_targets", "INTEGER NOT NULL DEFAULT 0");
    // 释放行为（#1166）：attack / status / dash。补列默认 attack（= 所有单体技能的老行为）；
    // 紧接着把「历史行为正确」的两类行回填到位 —— 1008 十步一杀一直是突进、
    // category=2 的行一直是自身状态。条件限定 behavior 还是默认值：
    // 运营在管理端显式改过的行为不会被启动回填覆盖。
    this.ensureColumn("skills", "behavior", "TEXT NOT NULL DEFAULT 'attack'");
    // 动作伴随特效（#1742）：四槽位合并成一列，0 = 只播动作。
    // 默认 0 = 存量行行为不变；旧四列的值由 migrateEffectSlotsToOne 清空后删列
    this.ensureColumn("skills", "effect_id", "TEXT NOT NULL DEFAULT ''");
    // 按等级的冷却与蓝耗（#1674 / #1684）：默认 '[]' = 不限制 / 不消耗。
    // 存量行由后面的 migrateSkillLevelTiers 把旧单值搬进第 1 档，不是靠默认值兜
    this.ensureColumn("skills", "cooldowns", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("skills", "mp_costs", "TEXT NOT NULL DEFAULT '[]'");
    // 按等级动作速度（#2389）：存量行补 '[]' = 全部继承角色基础倍率，表现与改动前完全一致
    this.ensureColumn("skills", "action_speeds", "TEXT NOT NULL DEFAULT '[]'");
    // 基础攻击技能标记（#1743）：存量行补 0 = 都不是基础攻击，行为与改动前一致
    this.ensureColumn("skills", "is_basic_attack", "INTEGER NOT NULL DEFAULT 0");
    // 目标伴随特效（#1752）：0 = 不播。存量行补 0 后行为与改动前完全一致
    // （只有动作伴随特效那一条，不额外多播一条贴在目标身上的）
    this.ensureColumn("skills", "target_effect_id", "TEXT NOT NULL DEFAULT ''");
    // 释放音效（#1767）：空串 = 不播。存量行补空串后行为与改动前一致
    // （战士普攻那一声由「音效配置」的 warrior_attack 迁到技能自己的这一列，
    // 存量库在运营配好之前会**少**那一声 —— 启动期会打一行 Warn 点名还没配音的技能）
    this.ensureColumn("skills", "cast_audio", "TEXT NOT NULL DEFAULT ''");
    // 按等级升级等级条件（2026-12-26）：存量行补 '[]' = 全部等级不限，升级行为与改动前完全一致
    this.ensureColumn("skills", "upgrade_level_reqs", "TEXT NOT NULL DEFAULT '[]'");
    // 自动释放边框 key（2026-12-26）：存量行补空串 = 不显示边框，客户端右键开关行为不受影响
    this.ensureColumn("skills", "auto_border_key", "TEXT NOT NULL DEFAULT ''");
    this.run("UPDATE skills SET behavior = 'status' WHERE behavior = 'attack' AND category = '2'");
    this.run("UPDATE skills SET behavior = 'dash' WHERE behavior = 'attack' AND id = '1008'");
    // 控制标记（#826 第三批）：空 = 无控制。#1713 起原来的三类 / 层数 / 周期整块下线
    this.ensureColumn("statuses", "control_flags", "TEXT NOT NULL DEFAULT '{}'");
    // 身上特效改为关联 effects 记录（#1685）：0 = 没配。
    // 旧五列（effect / effect_hold_last / 三个挂点）由后面的 migrateStatusEffects 折成记录后删掉
    this.ensureColumn("statuses", "effect_id", "TEXT NOT NULL DEFAULT ''");
    // 按等级的属性调整比例（#1674 / #1713）：空数组 = 所有等级都没调整（= 存量行为）
    this.ensureColumn("statuses", "levels", "TEXT NOT NULL DEFAULT '[]'");
    // 状态的类型 / 层数 / 周期四列（#826 第三批）整块下线（#1713）
    this.dropStatusLegacyColumns();
    this.ensureColumn("role_status", "ticked_at", "INTEGER NOT NULL DEFAULT 0");
    // 挂状态时的技能等级（#1674）：0 = 不知道（老行），读侧按第 1 档
    this.ensureColumn("role_status", "skill_level", "INTEGER NOT NULL DEFAULT 0");
    // 世界坐标口径（#566）：存量库补列时落到旧口径 'center'，紧接着由 migrateMapCoordinateOrigin 抹平
    this.ensureColumn("world_meta", "coord_origin", "TEXT NOT NULL DEFAULT 'center'");
    this.migrateMapCoordinateOrigin();
    // 复活点（#672）：可空 —— NULL 就是「这张图没有复活点」，不能垫 0（(0,0) 是图左上角那个点，
    // 会变成「一进图就飞到角上」）。存量库的初值由 migrate-map-points.cjs 从 TMX 对象组灌一次
    this.ensureColumn("maps", "revive_cx", "REAL");
    this.ensureColumn("maps", "revive_cy", "REAL");
    // 地图类型收敛（#1177）：四类 → 野外，两个门槛列没有消费方，删掉
    // （不删的话 SELECT * 导出会把它们一直带进配置快照，下一个人以为是旋钮）。
    // 历史：`"2"` 已被 Boss 地图复用（#1435），`"3"` 已被副本地图复用 —— 旧的「战魂 / 战斗力」
    // 地图类型迁移在 #1177 已随发布跑完，这里不再做 `type` 的 UPDATE（否则会把新类型改掉）。
    if (this.hasTable("maps")) {
      this.dropColumnIfExists("maps", "combat");
      this.dropColumnIfExists("maps", "soul_of_war");
      // 新角色落地地图（#1449）：存量库补列后全 0 = 「没指定」，运行期回退 DEFAULT_START_MAP_ID
      this.ensureColumn("maps", "is_initial", "INTEGER NOT NULL DEFAULT 0");
      // 传送弹窗可见开关：存量库补列后全 1 = 照旧全部显示，运营取消勾选才隐藏某张图
      this.ensureColumn("maps", "allow_teleport", "INTEGER NOT NULL DEFAULT 1");
    }
    // 曲线退场的收尾（#655）：老库的这两张表还留着就会让人以为「还能改」—— 每次启动顺手清掉
    // （`IF EXISTS`，新库就是两条空操作；数据早已由快照灌进 role_levels）
    this.db.exec("DROP TABLE IF EXISTS level_exps; DROP TABLE IF EXISTS growth_segments;");
    // 回收价曲线同样下架（#655）：老库 equipment_meta 里还留着 recycle_curve 列，
    // 导出是 `SELECT *`，不删列它就会一直躺在配置快照里
    this.dropColumnIfExists("equipment_meta", "recycle_curve");
    // 品质文字颜色收管理端（#720）：存量库补列（空数组 = 客户端按内置色渲染，零迁移）
    this.ensureColumn("equipment_meta", "prefix_colors", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("equipment_meta", "suffix_colors", "TEXT NOT NULL DEFAULT '[]'");
    // 变体掉落权重（#1286）：存量库补列后是空数组。
    // #1604 起**不再回填出厂递减值** —— 空权重就是「没配」，掉落只出光板（p0s0），
    // 要前后缀就在管理端「前后缀管理」页自己填权重。
    this.ensureColumn("equipment_meta", "prefix_drop_weights", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("equipment_meta", "suffix_drop_weights", "TEXT NOT NULL DEFAULT '[]'");
    // 称号成长列表顺序（#230）：存量库补列；部分唯一索引保证 upgrade 渠道的行不重号（可空行不参与）
    this.ensureColumn("titles", "upgrade_order", "INTEGER");
    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_titles_upgrade_order ON titles(upgrade_order) WHERE upgrade_order IS NOT NULL;",
    );
    // 战魂成长列表下线：与军衔同口径按阶升序，不再有 upgrade_order 列。
    // 老库删列前先去部分唯一索引（SQLite 不允许删被索引引用的列）
    if (this.hasTable("souls") && this.hasColumn("souls", "upgrade_order")) {
      this.db.exec("DROP INDEX IF EXISTS idx_souls_upgrade_order;");
      this.dropColumnIfExists("souls", "upgrade_order");
    }
    // 地图几何 / 对象组（#655）：存量库补列，值由 `node scripts/absorb-generated.cjs` 一次性灌；
    // 新库由配置快照直接带过来（快照里就有这几列）
    this.ensureColumn("maps", "grid_cols", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("maps", "grid_rows", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("maps", "tile_width", "INTEGER NOT NULL DEFAULT 128");
    this.ensureColumn("maps", "tile_height", "INTEGER NOT NULL DEFAULT 128");
    this.ensureColumn("maps", "pixel_width", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("maps", "pixel_height", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("maps", "content", `TEXT NOT NULL DEFAULT '{"layers":[],"groups":[]}'`);
    // 资源来源地图（#1401）：存量行补 '' = 用自身 id 拼 TMX 路径，行为与改动前完全一致
    this.ensureColumn("maps", "src_map_id", "TEXT NOT NULL DEFAULT ''");
    // 怪物 AI 参数（#655）：原本是生成物 `MONSTER_AI` 的六个常量，现在并进运行时参数单行表
    // 物品冷却（#2055 建组，#2062 按类型分组）：存量库补八类默认 1000ms（0 = 该类不限制）
    this.ensureColumn(
      "runtime_params",
      "item_use",
      'TEXT NOT NULL DEFAULT \'{"drugMs":1000,"moneyMs":1000,"scrollMs":1000,"returnStoneMs":1000,"redPacketMs":1000,"equipmentMs":1000,"fashionMs":1000,"bagOpMs":1000}\'',
    );
    this.ensureColumn("runtime_params", "monster_ai", "TEXT NOT NULL DEFAULT '{}'");
    // 位移校验参数（#811）：存量库补一列空的 '{}'，读取侧缺键按「最小可用值」兜住
    // （`MovementGuardService`），到管理端导入配置快照才有出厂档位 `log`
    this.ensureColumn("runtime_params", "movement", "TEXT NOT NULL DEFAULT '{}'");
    // 出手距离闸（#1030）：存量库补一列空的 '{}'，读取侧缺键按 `off` 兜底
    // （`CastGuardService`），到管理端导入配置快照才有出厂档位 `log`
    this.ensureColumn("runtime_params", "cast_range", "TEXT NOT NULL DEFAULT '{}'");
    // AOI 推送口径（#1170）：存量库补一列空的 '{}'，读取侧缺键按历史常量兜底
    // （`AoiService`，512 / 200 / 1000ms / 10Hz 与旧行为完全一致），
    // 到管理端导入配置快照才有出厂值
    this.ensureColumn("runtime_params", "aoi", "TEXT NOT NULL DEFAULT '{}'");
    // 自动战斗 JSON 列的键迁移：
    // - #1334 曾加过 `classicWalkMode`（经典 / 连续两种模式），#1514 只保留经典走路，
    //   模式开关与 #1334 之前连续模式专用的 `waypointTolerance` 一起退役 —— 存量库里
    //   删掉这两个键，免得管理端/排查时看到「改了没效果」的死配置；
    // - #1564 把走跑共用的 `classicStepLength` 拆成 `walkStepLength` / `runStepLength`。
    //   存量库把旧步长同时搬给走与跑，再删旧键。
    // - #2391 走 / 跑速度移到 `speed_settings`（管理端「动作速度」页）：存量库的
    //   `walkSpeed` / `runSpeed` 键退役并删除。
    // 改代码不会让存量库的 JSON 长出新键，而 `RUNTIME_PARAM_KEYS` 启动自检会把缺键点名报错。
    // 幂等：键已在 / 已删就什么都不做
    {
      const row = this.db.prepare("SELECT auto_battle FROM runtime_params WHERE id = 1").get() as
        | { auto_battle: string }
        | undefined;
      if (row) {
        let parsed: Record<string, unknown> = {};
        try {
          const value: unknown = JSON.parse(row.auto_battle || "{}");
          if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        let changed = false;
        for (const retired of ["classicWalkMode", "waypointTolerance"]) {
          if (retired in parsed) {
            delete parsed[retired];
            changed = true;
          }
        }
        // 旧步长可能是数字也可能是手改出来的字符串：能转成有限数就搬，否则按出厂 100
        const legacyNumeric = Number(parsed.classicStepLength);
        const legacyStep = parsed.classicStepLength !== undefined && Number.isFinite(legacyNumeric) ? legacyNumeric : undefined;
        if (parsed.classicStepLength !== undefined) {
          delete parsed.classicStepLength;
          changed = true;
        }
        if (parsed.walkStepLength === undefined) {
          parsed.walkStepLength = legacyStep ?? 100;
          changed = true;
        }
        if (parsed.runStepLength === undefined) {
          parsed.runStepLength = parsed.walkStepLength;
          changed = true;
        }
        // #2391：走 / 跑速度已移到 `speed_settings`（管理端「动作速度」页），
        // 存量库里这两个键退役 —— 删掉，免得管理端 / 排查时看到改了没效果的死配置
        for (const retired of ["walkSpeed", "runSpeed"]) {
          if (retired in parsed) {
            delete parsed[retired];
            changed = true;
          }
        }
        if (changed) {
          this.db
            .prepare("UPDATE runtime_params SET auto_battle = ? WHERE id = 1")
            .run(JSON.stringify(parsed));
        }
      }
    }
    // 全屏自动拾取（#1380）：drop_params JSON 列里补键（改代码不会让存量库的 JSON 长出新键，
    // 而 RUNTIME_PARAM_KEYS 启动自检会把缺键点名报错）。缺省 false = 加键前行为完全一致；幂等
    {
      const row = this.db.prepare("SELECT drop_params FROM runtime_params WHERE id = 1").get() as
        | { drop_params: string }
        | undefined;
      if (row) {
        let parsed: Record<string, unknown> = {};
        try {
          const value: unknown = JSON.parse(row.drop_params || "{}");
          if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        if (parsed.fullScreenPickup === undefined) {
          parsed.fullScreenPickup = false;
          this.db
            .prepare("UPDATE runtime_params SET drop_params = ? WHERE id = 1")
            .run(JSON.stringify(parsed));
        }
      }
    }
    // 物品冷却从「全局一个值」改成「按类型各一个值」（#2062）：
    // 存量库的 `{"cooldownMs":N}` 把那个 N 搬给八类（保留运营已经调过的意图），
    // 缺键按出厂 1000 补 —— 与建表默认值同源。幂等：旧键已删就什么都不做
    {
      const row = this.db.prepare("SELECT item_use FROM runtime_params WHERE id = 1").get() as
        | { item_use: string }
        | undefined;
      if (row) {
        let parsed: Record<string, unknown> = {};
        try {
          const value: unknown = JSON.parse(row.item_use || "{}");
          if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        const legacy = Number(parsed.cooldownMs);
        // 旧值可能是数字也可能是手改出来的字符串：能转成有限数就搬，否则按出厂 1000
        const legacyMs = parsed.cooldownMs !== undefined && Number.isFinite(legacy) ? Math.max(0, Math.floor(legacy)) : 1000;
        let changed = false;
        if (parsed.cooldownMs !== undefined) {
          delete parsed.cooldownMs;
          changed = true;
        }
        for (const key of RUNTIME_PARAM_KEYS.itemUse) {
          if (parsed[key] === undefined) {
            parsed[key] = legacyMs;
            changed = true;
          }
        }
        if (changed) {
          this.db
            .prepare("UPDATE runtime_params SET item_use = ? WHERE id = 1")
            .run(JSON.stringify(parsed));
        }
      }
    }
    // 掉落强制绑定（#789）：五张道具表各一列「掉出来就绑定」+ 每怪一列「这只怪掉的东西都绑定」。
    // 默认 0 = 不强制 —— 存量库补列后行为与之前完全一样（绑定只由 drop_params.bindChance 掷）
    this.ensureColumn("equipments", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("drugs", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("items", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("money_items", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("level_scrolls", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("return_stones", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    // 副本配置里**不配怪物**：副本的怪物 / 刷怪区 / 碰撞 / 地形全部读副本地图（`maps.type = "3"`）
    // 自己的配置。上一版曾给 `dungeons` 加过 `monsters` 列（未发布，已作废）—— 删掉它，
    // 否则 `SELECT *` 导出会把这列死列一直带进配置快照，下一个人以为还能配。
    this.dropColumnIfExists("dungeons", "monsters");
    // 副本配置（dungeons）：场次行补两列 —— 哪份定义开出来的、组队本的队伍 id。
    // 新库建表语句已带，这两行只兜住旧库。
    this.ensureColumn("map_instances", "dungeon_id", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("map_instances", "party_id", "TEXT NOT NULL DEFAULT ''");
    // 红包（#1798）：新表建表语句已带这一列，这行只兜住「表是从更老的版本建出来」的情形
    this.ensureColumn("red_packets", "bind_on_drop", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("monster_drops", "bind_drops", "INTEGER NOT NULL DEFAULT 0");
    // 物品动态边框（#2358）：与礼包一致，只存对「装备边框」清单 key 的引用；默认空串 = 无边框
    this.ensureColumn("items", "border_key", "TEXT NOT NULL DEFAULT ''");
    // 商城限购与库存（#846）：两列都是**配置**，老库存量行补成「不限购 / 不限量」——
    // 与加列前的行为完全一致（否则上线瞬间所有商品都会变成买不了）
    this.ensureColumn("mall_goods", "daily_limit", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("mall_goods", "lifetime_limit", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("achievements", "reward_title_id", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("mall_goods", "stock", "INTEGER NOT NULL DEFAULT -1");
    // 日常日切（#815）：存量库补列后老行都是 0（真实天号在 20000 以上），一次性垫成今天 ——
    // 昨天接的日常今天还能交一次，而不是凭空从面板上消失。幂等：天号 0 只可能是补列那一批
    this.ensureColumn("quest_progress", "reset_day", "INTEGER NOT NULL DEFAULT 0");
    // 投放密度曲线与世界侧的区归属（#852）：三列系数空 = 1.0（不改行为），
    // area_id 让 tick 能按区数「这一区现在几只」；存量实例没有值，按出生点反查回填
    this.ensureColumn("map_spawn_areas", "density_peak", "REAL");
    this.ensureColumn("map_spawn_areas", "density_off", "REAL");
    this.ensureColumn("map_spawn_areas", "peak_hours", "TEXT");
    // 刷新间隔（#1559）：存量行垫 30 秒 —— 与旧的全局重生时长同值，上线那一刻体感不变。
    // 三个密度系数列从这一刀起不再读写（min / max 变成绝对值），列留着只为老备份导入
    this.ensureColumn("map_spawn_areas", "refresh_sec", "INTEGER NOT NULL DEFAULT 30");
    this.ensureColumn("world_monsters", "area_id", "INTEGER");
    // 传送点动画帧文件（#1439）：存量库补列（空 = 不播，不改任何既有行为）。
    // #1472 之后 effect 属新结构，这里是「从 #1439 之前的老库一路升上来」的兜底
    this.ensureColumn("teleports", "effect", "TEXT NOT NULL DEFAULT ''");
    // 世界地图连线弧度（#1495）：存量库补列，默认 0 = 直线（不改任何既有线形）
    this.ensureColumn("world_map_edges", "curve", "REAL NOT NULL DEFAULT 0");
    // 传送点拆两层的收尾（#1472）：老表的放置行搬进 map_teleports，并留一条默认模板
    // —— 老数据没有「素材 / 缩放」的概念，新列全部取缺省（空 = 不显示，行为不变）。
    // 搬完删 legacy 表，所以这段只会跑一次（再启动时 hasTable 为 false）
    if (this.hasTable("teleports_legacy")) {
      const now = Date.now();
      const templateId = randomUUID();
      this.run(
        "INSERT INTO teleports (id, label, src, effect, scale_x, scale_y, pos_x, pos_y, updated_at) VALUES (?, ?, ?, ?, 1, 1, 0, 0, ?)",
        [templateId, "传送点", "", "", now],
      );
      const moved = this.execute(
        `INSERT INTO map_teleports (map_id, teleport_id, label, x, y, to_map_id, land_x, land_y, updated_at)
         SELECT map_id, ?, label, x, y, to_map_id, x,
                MAX(y - ${TELEPORT_STAND_OFFSET}, -COALESCE((SELECT m.pixel_height FROM maps m WHERE m.map_id = teleports_legacy.map_id), 1000000) + 1),
                updated_at
         FROM teleports_legacy`,
        [templateId],
      ).changes;
      this.db.exec("DROP TABLE teleports_legacy");
      this.logger.log(`传送点已拆成「模板 + 地图放置」（#1472）：${moved} 行放置搬进 map_teleports，留 1 条默认模板`);
    }
    // 传送点落点改派生（#1587）：每扇门自带「进门站位」，A→B 的落点不再存
    this.migrateTeleportLanding();
    // 这里曾有「老行 min = max 一律抹成 0」的清理（#931 密度时代）：当时 min 是死列、
    // 管理端刷怪区只有一个数量框（落库 min = max），这条下限会把密度系数顶死。
    // #1559 起 min / max 是绝对值，min = max 就是「这一区刚好维持 N 只」的**合法配置** ——
    // 那条 UPDATE 每次启动都会跑一遍，把运营填的下限悄悄改成 0（#1625 实测：6 个区全被抹平）。
    // **不要再加回来**：启动不写配置行（#1604），存量库也没必要替运营改语义（min = max = N
    // 在新口径下就是「维持 N 只」，比改成 0 更接近原意）。

    // 公告按区投放（#963）：存量库补列，**不加 DEFAULT** —— 存量公告保持「全服可见」，
    // 补成 1 会让历史上所有公告突然只在 1 区出现（2 区的人一条都看不到 = 静默丢功能）
    this.ensureColumn("announcements", "zone_id", "INTEGER");

    // 贵族表结构升级（#1957）：真关联两列 + 折扣数字化 + 特权文案卡下线。
    // 老库的 discount 是 TEXT 文案（「9 折」），SQLite 改不了列亲和 —— 只能整表重建：
    // 文案里**纯数字**的按倍率换算（>1 视为折数 ÷10，「9」→ 0.9；「0.9」原样），带汉字的解析不出置 0。
    if (this.hasTable("nobles") && !this.hasColumn("nobles", "title_id")) {
      const legacyCards = this.count(
        "SELECT COUNT(1) AS total FROM nobles WHERE title_privilege <> '' OR effect_privilege <> ''",
      );
      if (legacyCards > 0) {
        this.logger.warn(
          `贵族特权文案卡下线：${legacyCards} 行的手配文案不再保留（展示改由真实称号 / 特效记录自动生成，#1957）`,
        );
      }
      const discountIsText =
        (this.all<{ name: string; type: string }>("PRAGMA table_info(nobles)").find((c) => c.name === "discount")
          ?.type ?? "") === "TEXT";
      this.db.exec(`
        CREATE TABLE nobles_rebuild (
          id              INTEGER PRIMARY KEY,
          label           TEXT    NOT NULL DEFAULT '',
          description     TEXT    NOT NULL DEFAULT '',
          icon            TEXT    NOT NULL DEFAULT '',
          threshold       INTEGER NOT NULL DEFAULT 0,
          status_ids      TEXT    NOT NULL DEFAULT '[]',
          discount        REAL    NOT NULL DEFAULT 0,
          title_id        TEXT NOT NULL DEFAULT '',
          effect_id       TEXT NOT NULL DEFAULT '',
          updated_at      INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO nobles_rebuild (id, label, description, icon, threshold, status_ids, discount, title_id, effect_id, updated_at)
          SELECT id, label, description, icon, threshold, status_ids,
            CASE
              WHEN discount IS NOT NULL AND trim(discount) <> '' AND discount NOT GLOB '*[^0-9.]*'
                THEN CASE WHEN CAST(discount AS REAL) > 1 THEN CAST(discount AS REAL) / 10.0 ELSE CAST(discount AS REAL) END
              ELSE 0
            END,
            0, 0, updated_at
          FROM nobles;
        DROP TABLE nobles;
        ALTER TABLE nobles_rebuild RENAME TO nobles;
      `);
      this.logger.log(
        discountIsText
          ? "nobles 表已重建：discount TEXT → REAL（纯数字文案按倍率换算，其余置 0）+ 真关联两列 + 特权卡三列下线（#1957）"
          : "nobles 表已重建：真关联两列（title_id / effect_id）+ 特权卡三列下线（#1957）",
      );
    } else if (this.hasTable("nobles")) {
      this.ensureColumn("nobles", "title_id", "TEXT NOT NULL DEFAULT ''");
      this.ensureColumn("nobles", "effect_id", "TEXT NOT NULL DEFAULT ''");
    }
    this.dropColumnIfExists("nobles", "title_privilege");
    this.dropColumnIfExists("nobles", "effect_privilege");

    // 货币统一命名（#843、#844）：奖励列与邮件附件列统一挂 bindGold 语汇（存量库一次性改名，幂等）
    this.renameColumnIfExists("quests", "reward_gold", "reward_bind_gold");
    this.renameColumnIfExists("achievements", "reward_gold", "reward_bind_gold");
    this.renameColumnIfExists("role_mails", "gold", "bind_gold");
    this.db.prepare("UPDATE quest_progress SET reset_day = ? WHERE reset_day = 0").run(resetDayOf(Date.now()));
    // 一次性标记表（#1518 起建表落在这里，原先由首启自举顺带创建）
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS config_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT ''
      );
    `);
    // 六道轮回（#2148）：只在**从来没有初始化过**时灌 6 行出厂道。
    // 标记在 config_meta 里：运营删到空表也不会在重启后被灌回来（空表是合法状态）。
    this.seedDefaultSamsaraPaths();
    // 把运营误按「百分比整数」填进来的等级值还原成小数（#1713，跑一次）
    this.restoreStatusLevelRatios();
    // 配置版本链（#881 / #882）：两张**运行时**表
    //
    // - `config_version`：单行自增计数器。每次配置写成功后 +1（`ConfigVersionService`），
    //   快照的 ETag 与客户端的「配置是不是变了」都以它为唯一判据 —— 不按时间、不按内容哈希。
    // - `config_revisions`：每层一份**全部配置表**的 JSON 整块，保留最近 20 层。
    //   存全量而不是 diff：回滚要「一键」，diff 回滚需要按顺序重放，任一环失败就是半套配置。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS config_version (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        version    INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS config_revisions (
        version     INTEGER PRIMARY KEY,
        label       TEXT NOT NULL DEFAULT '',
        payload     TEXT NOT NULL,
        byte_size   INTEGER NOT NULL DEFAULT 0,
        table_count INTEGER NOT NULL DEFAULT 0,
        row_count   INTEGER NOT NULL DEFAULT 0,
        created_by  TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL
      );
    `);
    this.db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '');");
    this.migrateLegacyMallPricing();
    // 卡片属性成长（#2151）：卡片表补属性键（缺省 maxHp）；星级规则表的自由 JSON
    // attr_bonus 收口成单数值 attr_value（取 maxHp 值，没有就取第一个数值键，都没有用 1）
    this.migrateCardAttrs();
    // 卡片数量升级门槛（#2152）：新库塞默认 10 档；老库缺档补齐，已改过的值不覆盖
    this.seedCardLevelThresholds();
    // 冷却 / 蓝耗收口到「按等级」（#1684）：旧的单值 cooldown / mp_cost 搬进第 1 档后删列
    this.migrateSkillLevelTiers();
    // 旧版单特效下线（#1680）：技能特效只剩 `effects` 一套记录口径。
    // 必须在 `migrateEffectStatusSlotAway` 之前跑完 —— 那个迁移要读 `effect_status_id`
    // 与 `effect_id`，但不读这次要删的五列。
    this.dropLegacyEffectColumns();
    // 下线「状态」槽位（#1670）：把已经落进 effect_status_id 的存量行分流到状态特效
    this.migrateEffectStatusSlotAway();
    // 四槽位合并成「动作伴随特效」一列（#1742）：旧四列的值一律不搬，清空后删列
    this.migrateEffectSlotsToOne();
    // 动作锁下线（#1749）：所有技能一律跟随动画，旧列删掉（删前 Warn 配了非 0 的行数）
    this.migrateSkillCastLockAway();
    // 基础攻击固定自动释放（#1748）：普攻就是自动战斗的默认出手技能
    this.migrateBasicAttackAutoCast();
    // 区域技能固定跟随鼠标释放（2026-12-27）：存量行清掉自动释放与要求目标
    this.migratePlaceSkillAutoCast();
    // 状态身上特效收口到「关联一条 effects 记录」（#1685）：旧五列折成记录后删列。
    // 必须在 `migrateEffectStatusSlotAway` **之后**跑 —— 那一步会把状态型技能的
    // 「状态」槽位记录回填到 `statuses.effect_id`，先搬旧值再补槽位不会互相盖掉
    this.migrateStatusEffects();
    // 跑马灯定时播放（#1955）：存量库补列 + 播放指令表。补列与建表都幂等。
    // 存量的公告没有定时配置 → 默认 off（不定时），手动播放照常可用。
    this.ensureColumn("announcements", "play_mode", "TEXT NOT NULL DEFAULT 'off'");
    this.ensureColumn("announcements", "play_at", "INTEGER");
    this.ensureColumn("announcements", "play_daily_time", "TEXT");
    // NPC「打开副本」功能关联一个副本定义 id（空串 = 未配置；存量库补列幂等）
    this.ensureColumn("npcs", "dungeon_id", "TEXT NOT NULL DEFAULT ''");
    // 物品获取播报（按途径走公告模板）：九类可入包物品各自加开关，默认 0 = 不播，存量行为不变
    for (const table of [
      "equipments", "drugs", "items", "money_items", "gift_packs",
      "level_scrolls", "skill_books", "return_stones", "red_packets",
    ]) {
      this.ensureColumn(table, "broadcast_on_gain", "INTEGER NOT NULL DEFAULT 0");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS announcement_playbacks (
        seq             INTEGER PRIMARY KEY AUTOINCREMENT,
        announcement_id TEXT    NOT NULL,
        text            TEXT    NOT NULL,
        zone_id         INTEGER,
        source          TEXT    NOT NULL,
        dedupe_key      TEXT    NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_announce_playback_dedupe ON announcement_playbacks(dedupe_key);

      CREATE TABLE IF NOT EXISTS announcement_templates (
        path            TEXT    PRIMARY KEY,
        content         TEXT    NOT NULL,
        enabled         INTEGER NOT NULL DEFAULT 1,
        updated_at      INTEGER NOT NULL DEFAULT 0
      );
    `);

    // 主键统一成 UUID 是**存量库一次性搬迁**：迁过就在库头记一笔（`PRAGMA user_version = 1`），
    // 之后启动不再反复扫（也不会把测试夹具 / 手工灌进来的旧形状 id 当成存量再改一遍）。
    // 以后再加新的 id 域迁移时把版本号 +1 并在这里补跑即可。
    const userVersion = (this.db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0;
    // 掉落表注释列（UUID 化之后补）：老库在 migrateRowIdsToUuid 之前先有列，旧表名才能写进去；
    // 已经迁过的库也靠这一步补列，注释由配置快照导入带进来。
    this.ensureDropTableNoteColumn();
    if (userVersion < 1) {
      // 任务域四张表原来拿业务编号当主键，现在 id 就是 UUID、业务编号不再保留（早期版本留过的 code 列一并删掉）
      this.migrateTaskDomainUuid();
      // 配置域（第二批）：物品 / 装备 / 怪物 / 技能 / 地图 / 副本… 行 id 与引用列统一换成 UUID
      this.migrateRowIdsToUuid();
      this.db.exec("PRAGMA user_version = 1");
    }
    if (userVersion < 2) {
      // 运行时表（副本登记簿 / 掉落流水 / 地图监控 / 清空与热重载请求）：代码里的主键早就是
      // TEXT 了，但它们不参与上面的「配置域」迁移，存量库上还留着 INTEGER PRIMARY KEY ——
      // 往 INTEGER 主键塞 UUID 会直接报 `datatype mismatch`，所以这里按需重建一次。
      this.migrateRuntimeTableUuidSchemas();
      this.db.exec("PRAGMA user_version = 2");
    }
    if (userVersion < 3) {
      // UUID 改造的收尾（2026-12-27）：角色域 / 角色邮件 / 装备对齐 key 等剩余旧口径，
      // 存量库里仍是 INTEGER 声明的 UUID 引用列，以及按旧 id 写进去的历史投影行。
      this.migrateUuidLeftovers();
      this.db.exec("PRAGMA user_version = 3");
    }
    if (userVersion < 4) {
      // 怪物对齐属性按模型目录共享（#2400）：存量库里同 out 目录的不同怪物可能各存了一份，
      // 只调过其中一只，另一只仍停在默认 —— 这里按目录归一成同一份。
      this.migrateMonsterAlignByOut();
      this.db.exec("PRAGMA user_version = 4");
    }
    if (userVersion < 5) {
      // 存量脏档的 `onMap` 纠回服务端权威 `mapAt`（#2404）：此前副本收场只写 mapAt、
      // 延迟到达的旧存档把 onMap 带回副本地图，导致画面卡在副本、回城石报「已在城里」、
      // worldJoin 又被副本门槛拒回 ok=false。一次性把两字段对齐，老角色重启即自愈。
      this.migrateRoleOnMapToMapAt();
      this.db.exec("PRAGMA user_version = 5");
    }
    // 技能图标目录收平（#1702）：素材从 `skill/icon/` 提到了 `skill/`
    this.migrateSkillIconDir();
    this.ensureRoleNameUnique();
    this.ensureSuperAdmin();
  }

  /**
   * 按存档 `data.rebirths` 回填两个索引列（#1781）
   *
   * 只在**第一次**加列时跑（见 migrate）：那时列刚被 ALTER 成默认 0，存量角色的转生
   * 记录只存在于存档里。之后这两列由转生动作维护，再跑会把「转生那一刻写下的门槛和」
   * 换成按当前存档重算的值 —— 运营改过门槛之后就对不上了。
   *
   * 解析失败按 0 次处理（与 `rebirthsOf` 同一取向）：坏档由 `corrupted` 那条路单独管，
   * 这里不该让一个坏 JSON 把整个启动卡住。
   */
  private backfillRebirthColumns(): void {
    const rows = this.all<{ id: string; data: string }>("SELECT id, data FROM roles");
    const update = this.db.prepare("UPDATE roles SET reborn = ?, reborn_offset = ? WHERE id = ?");
    let touched = 0;
    for (const row of rows) {
      let history: unknown;
      try {
        history = (JSON.parse(row.data) as { rebirths?: unknown })?.rebirths;
      } catch {
        history = undefined;
      }
      const reborn = rebornCountOf(history);
      const offset = rebornLevelOffsetOf(history);
      if (reborn === 0 && offset === 0) continue;
      update.run(reborn, offset, row.id);
      touched += 1;
    }
    if (touched > 0) this.logger.log(`转生索引列回填：${touched} 个角色（#1781）`);
  }

  /**
   * 历史转生消耗清单收敛（#2367）
   *
   * 绑定元宝从 `costs` 拆出来汇总进 `bind_gold_cost`（不丢已配费用）；
   * 货币道具按新口径不再参与转生，记 warn 后移除，避免管理端出现看不见的隐藏消耗。
   * 重写后的 `costs` 只含 `item`，重复执行不会重复累加，迁移幂等。
   */
  private migrateRebirthCostsToBindGoldCost(): void {
    const rows = this.all<{ times: number; costs: string }>("SELECT times, costs FROM rebirths");
    const update = this.db.prepare("UPDATE rebirths SET bind_gold_cost = ?, costs = ? WHERE times = ?");
    let feeRows = 0;
    let droppedMoney = 0;
    for (const row of rows) {
      let list: unknown;
      try {
        list = JSON.parse(row.costs || "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;
      let fee = 0;
      const items: Array<{ kind: "item"; id: string; count: number }> = [];
      const seen = new Set<string>();
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        const item = entry as { kind?: unknown; id?: unknown; count?: unknown };
        const count = Math.floor(Number(item.count) || 0);
        if (count < 1) continue;
        if (item.kind === "bindGold") {
          fee += count;
        } else if (item.kind === "money") {
          droppedMoney += 1;
        } else if (item.kind === "item") {
          const id = String(item.id ?? "").trim();
          if (!id || seen.has(id)) continue;
          seen.add(id);
          items.push({ kind: "item", id, count });
        }
      }
      if (fee === 0 && droppedMoney === 0) continue;
      update.run(fee, JSON.stringify(items), row.times);
      if (fee > 0) feeRows += 1;
    }
    if (feeRows > 0 || droppedMoney > 0) {
      this.logger.warn(
        `转生消耗清单已收敛：${feeRows} 转的绑定元宝汇总到 bind_gold_cost，${droppedMoney} 条历史货币道具消耗已移除（#2367）`,
      );
    }
  }

  /**
   * 帮会绑区的一次性清理（#958）：把「角色区 ≠ 帮会区」的成员与申请移出去
   *
   * 什么时候会存在这些人：帮会绑区之前，成员可以来自任何区（那时帮会没有区），
   * 于是 2 区的角色可能在 1 区的帮会里。绑区之后这些人就成了漏洞 ——
   * 帮会频道跨区喊话、经验分成跨区、列表里出现别区的名字。
   *
   * 处理方式：**移出**而不是给帮会补区，也不是让成员带着帮会跨区搬 ——
   * 帮会归属已按帮主定了，成员只是「站错了地方」。移出必须让玩家知道原因，
   * 所以每人发一封系统邮件（`role_mails` 直插：这一步在启动迁移里，拿不到业务层的服务）。
   *
   * 幂等：清理完之后再跑一次查不到任何行。只在第一次加列时调用（见 onModuleInit）。
   */
  private evictCrossZoneGuildMembers(): void {
    const evicted = this.db
      .prepare(
        `SELECT m.role_id AS role_id, r.name AS role_name, g.name AS guild_name,
                g.zone_id AS guild_zone, r.zone_id AS role_zone
           FROM guild_members m
           JOIN roles r ON r.id = m.role_id
           JOIN guilds g ON g.id = m.guild_id
          WHERE r.zone_id <> g.zone_id`,
      )
      .all() as Array<{
      role_id: string;
      role_name: string;
      guild_name: string;
      guild_zone: number;
      role_zone: number;
    }>;
    if (evicted.length === 0) return;
    const withMail = this.hasTable("role_mails");
    const now = Date.now();
    for (const row of evicted) {
      this.db.prepare("DELETE FROM guild_members WHERE role_id = ?").run(row.role_id);
      if (!withMail) continue;
      this.db
        .prepare(
          `INSERT INTO role_mails
             (id, role_id, channel, kind, title, body, bind_gold, exp, attachments, read_at, claimed_at, expires_at, created_at)
           VALUES (?, ?, 'system', 'guild_zone_reset', ?, ?, 0, 0, '[]', NULL, NULL, NULL, ?)`,
        )
        .run(
          randomUUID(),
          row.role_id,
          "帮会调整通知",
          `你所在的帮会「${row.guild_name}」属于 ${row.guild_zone} 区，而你所在的 ${row.role_zone} 区与它不同区，` +
            `因此已自动退出该帮会。可以在本区重新创建或申请帮会。`,
          now,
        );
    }
    // 跨区申请一并作废（申请本身不跨区，留着只会在审批时炸）
    this.db
      .prepare(
        `DELETE FROM guild_applications
          WHERE role_id IN (SELECT r.id FROM roles r JOIN guilds g ON g.id = guild_applications.guild_id
                             WHERE r.zone_id <> g.zone_id)`,
      )
      .run();
    this.logger.warn(`移出 ${evicted.length} 名跨区帮会成员（已发系统邮件），并清掉跨区入帮申请（#958）`);
  }

  /**
   * 角色名唯一索引：`UNIQUE(account_id, zone_id, name)`（#878 / I3，区维度见 #957）
   *
   * 每区各自唯一：同一个账号在 1 区叫「张三」、2 区也叫「张三」是允许的（区是独立服，
   * 玩家进新区当然想用老名字）。反过来，**同区同账号**重名必须拦住——客户端选角页
   * 只显示名字，同区重名会让人分不清哪个是自己的。
   *
   * 以前重名只靠 `RolesService.create` 里的一次「查了再插」—— 两条并发请求可以双双查到
   * 「没有」，然后各插一行。表上没有约束，应用层的检查就只是**概率**上的检查。
   *
   * 为什么先查重复再建索引：存量库若有并发残留的重复行，直接 `CREATE UNIQUE INDEX` 会抛，
   * 而这一步在 `onModuleInit` 里 —— 崩的是整个进程（服起不来），代价远大于收益。
   * 所以这里的取舍是**不擅自改玩家名字**：报一条 ERROR 把账号与名字列出来、本次不建索引
   * （应用层查重照旧），人工在管理端改名后重启即自动补上。
   */
  private ensureRoleNameUnique(): void {
    const duplicates = this.db
      .prepare(
        "SELECT account_id, zone_id, name, COUNT(1) AS total FROM roles GROUP BY account_id, zone_id, name HAVING COUNT(1) > 1",
      )
      .all() as { account_id: string; zone_id: number; name: string; total: number }[];
    if (duplicates.length > 0) {
      const detail = duplicates.map((row) => `${row.account_id} / z${row.zone_id} / ${row.name} ×${row.total}`).join("；");
      this.logger.error(
        `角色名唯一索引未建立：库里有 ${duplicates.length} 组同账号同名角色（${detail}）。` +
          "这是并发建号留下的重复行 —— 在管理端把这些角色改名后重启即可自动建索引；" +
          "在此之前重名只有应用层查重这一道闸",
      );
      return;
    }
    // 旧的两列索引要显式删掉：同名索引不冲突，但它在的每一天都在阻止「同账号跨区同名」
    this.db.exec("DROP INDEX IF EXISTS idx_roles_account_name");
    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_roles_account_zone_name ON roles(account_id, zone_id, name)",
    );
  }

  /**
   * 六道轮回（#2148）一次性出厂行
   *
   * 与「启动一行都不写」的普通配置不同，这一批是用户确认过的默认 6 道（地狱 / 饿鬼 /
   * 畜生 / 阿修罗 / 人 / 天）。只跑一次：标记落 config_meta，运营改过的名字、顺序、
   * 加成与材料从此不再被启动覆盖；删空表也不会复活（空表是合法配置）。
   */
  private seedDefaultSamsaraPaths(): void {
    const marker = this.get<{ value: string }>("SELECT value FROM config_meta WHERE key = ?", [SAMSARA_SEED_MARKER]);
    if (marker) return;
    this.transaction(() => {
      const total = this.count("SELECT COUNT(1) AS total FROM samsara_paths");
      if (total === 0) {
        SAMSARA_DEFAULT_LABELS.forEach((label, index) => {
          this.run(
            `INSERT INTO samsara_paths (id, label, sort_order, description, icon, bonuses, updated_at)
             VALUES (?, ?, ?, '', '', '{}', 0)`,
            [index + 1, label, index],
          );
        });
        this.logger.log(`六道轮回已灌入 ${SAMSARA_DEFAULT_LABELS.length} 行出厂配置（#2148）`);
      }
      this.run("INSERT OR IGNORE INTO config_meta (key, value) VALUES (?, '1')", [SAMSARA_SEED_MARKER]);
    });
  }

  /**
   * 商城改版一次性迁移（#758，幂等）：老的「统一价 + 特殊价」模型搬进新模型
   *
   * 老表还在（存量库）就把特殊价行搬进「默认分类」（购买等级 0，运营随后自行调整），然后
   * 删掉两张老表 —— 表没了这个迁移自然不会再跑，无需额外标记。新库没有老表，全程跳过。
   */
  private migrateLegacyMallPricing(): void {
    const hasLegacy =
      this.count("SELECT COUNT(1) AS total FROM sqlite_master WHERE type = 'table' AND name = 'mall_prices'") > 0;
    if (!hasLegacy) return;
    this.run(
      "INSERT OR IGNORE INTO mall_categories (id, label, sort_order, updated_at) VALUES ('default', '默认分类', 0, 0)",
    );
    this.db.exec(
      "INSERT OR IGNORE INTO mall_goods (id, category_id, price, required_level, updated_at) " +
        "SELECT id, 'default', price, 0, updated_at FROM mall_prices",
    );
    this.db.exec("DROP TABLE IF EXISTS mall_prices; DROP TABLE IF EXISTS mall_settings;");
    const moved = this.count("SELECT COUNT(1) AS total FROM mall_goods");
    this.logger.log(`商城改版迁移完成：老特殊价已并入「默认分类」（当前上架 ${moved} 件），老表已删除`);
  }

  /**
   * 存量库兜底：老库没有 role 列，补列后所有管理员都成了「管理员」——
   * 那样**没人有 admin:manage**，等于后台再也管不了管理员。
   * 所以库里有管理员却一个超管都没有时，把最早创建的那位提为超管（一次性）。
   * 新库不受影响：第一个注册的管理员本来就是超管（见 AdminAuthService.register）。
   */
  private ensureSuperAdmin(): void {
    if (this.count("SELECT COUNT(1) AS total FROM admins WHERE role = ?", [AdminRole.SUPER]) > 0) return;
    const oldest = this.get<{ id: string }>("SELECT id FROM admins ORDER BY created_at ASC LIMIT 1");
    if (!oldest) return;
    this.run("UPDATE admins SET role = ? WHERE id = ?", [AdminRole.SUPER, oldest.id]);
    this.logger.log(`存量库没有超级管理员，已把最早创建的管理员提升为超级管理员（${oldest.id}）`);
  }

  /**
   * 旧版单特效下线（#1680，幂等）：删掉 `skills` 上已经没有消费方的六列
   *
   * ## 为什么删
   *
   * #1652 的单特效（`effect` / `effect_on_self` + 行上的偏移与缩放）在 #1656 被四槽位取代，
   * 当时刻意留着旧列当「客户端兜底」。#1680 把兜底也删了：两套口径并存的代价是运营在
   * 管理端看到四个下拉，却还有一个「旧版特效」折叠区能改另一套值 —— 而槽位非空时改了
   * 也不生效。配置快照是 `SELECT *` 导出的，留着一列没人读的字段，下一个人会以为那还是
   * 个旋钮（与 `dropColumnIfExists` 的注释同一条理由）。
   *
   * `effect_migrated` 是 #1656 迁移的幂等键，迁移本身随列一起下线，它也没有意义了。
   *
   * ## 删之前先点一次数
   *
   * 理论上 #1656 的启动迁移已经把每个非空 `effect` 搬进槽位了（迁过的行 `effect_migrated = 1`）。
   * 但手工改库 / 从备份恢复的行可能漏掉 —— 这些行删列后会**彻底没有施法特效**。
   * 这里不拦截（伴随特效是唯一口径，运营去「技能特效」页补配即可），只把条数打进日志：
   * 静默丢配置比丢配置更糟。
   *
   * #1742 起判据是 `effect_id`（四槽位已合并），warn 文案也随之改成「伴随特效」。
   */
  private dropLegacyEffectColumns(): void {
    if (!this.hasColumn("skills", "effect")) return;
    const orphan = this.count(
      `SELECT COUNT(1) AS total FROM skills
        WHERE effect <> '' AND (effect_id IS NULL OR effect_id = '' OR effect_id = 0)`,
    );
    if (orphan > 0) {
      this.logger.warn(
        `旧版技能特效下线：${orphan} 条技能只有旧 effect、动作伴随特效为空，删列后这些技能没有施法特效（去「技能特效」页补配）`,
      );
    }
    for (const column of ["effect", "effect_on_self", "effect_offset_x", "effect_offset_y", "effect_scale", "effect_migrated"]) {
      this.dropColumnIfExists("skills", column);
    }
  }

  /**
   * 技能冷却 / 蓝耗收口到「按等级」（#1684）
   *
   * ## 为什么
   *
   * 用户口径：「所有技能的冷却和蓝耗，都必须按照技能的等级来配置」「单值不留了，
   * 全部添加一个 1 级配置，将填写的值放进去」。所以旧单值 `cooldown` / `mp_cost`
   * 不再是兜底，而是**迁移素材**：把它写进等级表第 1 档，然后删列。
   *
   * ## 怎么迁
   *
   * - **无条件搬**（包括 0）：0 也是「1 级不限制 / 不消耗」的有效配置，运营打开
   *   任意一条技能都该看到 Lv.1 这一行，而不是「什么都没有」；
   * - 只在等级表**还空着**时搬（`cooldowns = '[]'`）—— 运营在 #1674 之后已经配过的
   *   等级表是更新的一份，不能拿旧单值盖掉；
   * - 幂等判据是**列是否存在**：删列之后整段 no-op，新库（没有这两列）也是 no-op；
   * - 删列前先把「等级表空且单值 > 0」的行数量化 —— 理论上为 0（上面刚搬完），
   *   非 0 说明有行没搬走，删列就等于静默丢掉一次配置。
   */
  /**
   * 卡片属性成长迁移（#2151）
   *
   * - `monster_cards` 补 `attr_key`（缺省 maxHp）—— 新卡走建表默认值，存量库补列即可。
   * - `monster_card_stars` 的 `attr_bonus`（自由 JSON）换成 `attr_value`（单数值）：
   *   旧配置里挑 maxHp 的值，没有就取第一个有限数值，都没有就留 1（每星 +1）。
   *   属性键由卡片表统一指定，所以每星只搬一个数，不搬整包。
   */
  /** 卡片数量升级门槛种子（#2152）：只补缺档，不覆盖运营在管理端改过的值 */
  private seedCardLevelThresholds(): void {
    const now = Date.now();
    for (let star = 1; star <= CARD_LEVEL_MAX; star++) {
      this.run(
        "INSERT OR IGNORE INTO card_level_thresholds (star, required_count, updated_at) VALUES (?, ?, ?)",
        [star, DEFAULT_CARD_LEVEL_THRESHOLDS[star - 1], now],
      );
    }
  }

  private migrateCardAttrs(): void {
    if (!this.hasTable("monster_cards")) return;
    if (!this.hasColumn("monster_cards", "attr_key")) {
      this.ensureColumn("monster_cards", "attr_key", "TEXT NOT NULL DEFAULT 'maxHp'");
      this.logger.log("monster_cards.attr_key 已加列（缺省 maxHp，#2151）");
    }
    if (!this.hasTable("monster_card_stars")) return;
    if (this.hasColumn("monster_card_stars", "attr_value")) {
      // 新形状已就位（新库或迁移跑过）：只清可能残留的旧列
      this.dropColumnIfExists("monster_card_stars", "attr_bonus");
      return;
    }
    this.ensureColumn("monster_card_stars", "attr_value", "INTEGER NOT NULL DEFAULT 1");
    if (this.hasColumn("monster_card_stars", "attr_bonus")) {
      let moved = 0;
      const legacyRows = this.db.prepare("SELECT card_id, target_star, attr_bonus FROM monster_card_stars").all() as Array<{
        card_id: string; target_star: number; attr_bonus: string;
      }>;
      for (const row of legacyRows) {
        let value = 1;
        try {
          const bonus = JSON.parse(row.attr_bonus || "{}") as Record<string, unknown>;
          const pick = bonus.maxHp ?? Object.values(bonus).find((v) => typeof v === "number");
          const num = Number(pick);
          if (Number.isFinite(num)) value = Math.round(num);
        } catch {
          /* 坏 JSON 当缺省 1 */
        }
        this.execute(
          "UPDATE monster_card_stars SET attr_value = ? WHERE card_id = ? AND target_star = ?",
          [value, row.card_id, row.target_star],
        );
        moved += 1;
      }
      this.dropColumnIfExists("monster_card_stars", "attr_bonus");
      this.logger.log(`卡片星级规则：${moved} 行的 attr_bonus 已折成 attr_value（#2151）`);
    }
  }

  private migrateSkillLevelTiers(): void {
    let movedCooldowns = 0;
    let movedMpCosts = 0;
    if (this.hasColumn("skills", "cooldown")) {
      movedCooldowns = this.execute(
        `UPDATE skills
            SET cooldowns = '[' || CAST(cooldown AS TEXT) || ']'
          WHERE cooldowns = '[]'`,
      ).changes;
    }
    if (this.hasColumn("skills", "mp_cost")) {
      movedMpCosts = this.execute(
        `UPDATE skills
            SET mp_costs = '[' || CAST(mp_cost AS TEXT) || ']'
          WHERE mp_costs = '[]'`,
      ).changes;
    }
    if (movedCooldowns > 0 || movedMpCosts > 0) {
      this.logger.log(
        `技能等级表迁移：${movedCooldowns} 条冷却 / ${movedMpCosts} 条蓝耗从单值搬进第 1 档`,
      );
    }
    // 删列前量化：等级表已有值时以等级表为准（那是运营更晚改的一份），单值直接丢 —— 记一句
    for (const [legacy, tiers] of [
      ["cooldown", "cooldowns"],
      ["mp_cost", "mp_costs"],
    ] as const) {
      if (!this.hasColumn("skills", legacy)) continue;
      const both = this.count(
        `SELECT COUNT(1) AS total FROM skills WHERE ${tiers} <> '[]' AND ${legacy} <> 0`,
      );
      if (both > 0) {
        this.logger.log(`技能等级表：${both} 条技能的 ${tiers} 已配置，单值 ${legacy} 不再生效（即将删列）`);
      }
    }
    this.dropColumnIfExists("skills", "cooldown");
    this.dropColumnIfExists("skills", "mp_cost");
    // 用户口径是「全技能都有 1 级」：还空着的行只可能来自手工改库 / 导入，
    // 语义是 0（不限制 / 免费）。不拦，但要让人知道去哪儿补
    const empty = this.count(
      `SELECT COUNT(1) AS total FROM skills WHERE cooldowns = '[]' OR mp_costs = '[]'`,
    );
    if (empty > 0) {
      this.logger.warn(
        `技能等级表：${empty} 条技能的冷却或蓝耗等级表为空（按 0 处理 = 不限制 / 不消耗），去技能页补 Lv.1`,
      );
    }
  }

  /**
   * 状态身上特效收口到「关联一条 `effects` 记录」（#1685）
   *
   * ## 为什么
   *
   * 用户口径：「状态配置中，是关联特效，不是自成一派，关联的就是技能特效中的数据」。
   * #1656 / #1680 之后技能侧已经完全收口到记录（资源 / 8 方向偏移 / 缩放 / 播放形态全在
   * 记录里，技能行只存 id），而状态侧还留着一套自己的 `effect` + `effect_hold_last` +
   * 三个挂点列 —— 同一个「身上有光」要配两遍，两边永远对不齐。
   *
   * ## 怎么迁
   *
   * - 扫 `effect <> ''` 且 `effect_id = 0` 的行，按旧五列折成一条记录：
   *   类别取 `skill`（贴施法者，与旧 `statuses.effect` 的语义一致）、
   *   播放形态 `effect_hold_last ? 'hold_last' : 'loop'`、时长 0（跟着状态时长走）、
   *   层级 `over`、**单组偏移铺满 8 个方向**（旧口径本来就不分方向）、缩放原样；
   * - **同资源的记录会复用**：三条状态共用一个 `effect/status/2004@0` 时不该造三个 id，
   *   复用判据是「资源 + 播放形态 + 偏移 + 缩放」全同（名字 / 备注不参与）；
   * - 回填 `effect_id` 后把五列删掉。`effect_id = 0` 就是「没配」，所以迁移条件天然幂等；
   *   幂等判据仍看**列是否存在**：删列之后整段 no-op，新库（没有这些列）也是 no-op。
   */
  private migrateStatusEffects(): void {
    if (!this.hasColumn("statuses", "effect")) return;
    // 五列必须同时在场才搬得动（手工改过库的极端情况：缺一列就整段跳过，
    // 宁可留着旧列让人看见，也不要搬出一半的状态特效）
    const legacyColumns = ["effect_hold_last", "effect_offset_x", "effect_offset_y", "effect_scale"];
    const missing = legacyColumns.filter((column) => !this.hasColumn("statuses", column));
    if (missing.length > 0) {
      this.logger.warn(
        `状态特效迁移跳过：statuses 缺列 ${missing.join(" / ")}（旧五列不完整，先补齐再重启）`,
      );
      return;
    }
    const rows = this.all<{
      id: string;
      label: string;
      effect: string;
      effect_hold_last: number;
      effect_offset_x: number;
      effect_offset_y: number;
      effect_scale: number;
    }>(
      `SELECT id, label, effect, effect_hold_last, effect_offset_x, effect_offset_y, effect_scale
         FROM statuses WHERE effect <> '' AND (effect_id IS NULL OR effect_id = '' OR effect_id = 0) ORDER BY rowid ASC`,
    );
    if (rows.length === 0) {
      this.dropStatusEffectColumns();
      this.logger.log("状态特效已收口到 effects 记录（#1685）：没有需要迁移的存量行");
      return;
    }
    const now = Date.now();
    /** 复用判据：资源 + 播放形态 + 偏移 + 缩放（同一条特效被多条状态共用是常态） */
    const seen = new Map<string, string>();
    let created = 0;
    for (const row of rows) {
      const playMode = row.effect_hold_last === 1 ? "hold_last" : "loop";
      const offsetX = Number(row.effect_offset_x) || 0;
      const offsetY = Number(row.effect_offset_y) || 0;
      const scale = Number(row.effect_scale) > 0 ? Number(row.effect_scale) : 1;
      const offsets = serializeEffectOffsets(
        Array.from({ length: EFFECT_DIRECTION_COUNT }, () => ({ x: offsetX, y: offsetY })),
      );
      const key = `${row.effect}|${playMode}|${offsets}|${scale}`;
      let effectId = seen.get(key);
      if (effectId === undefined) {
        effectId = randomUUID();
        this.run(
          `INSERT INTO effects
             (id, name, resource, play_mode, duration, layer, offsets, scale, note, updated_at)
           VALUES (?, ?, ?, ?, 0, 'over', ?, ?, ?, ?)`,
          [
            effectId,
            `${row.label || row.id}（身上特效）`.slice(0, 50),
            row.effect,
            playMode,
            offsets,
            scale,
            `#1685 迁移自状态 ${row.id} 的旧特效配置`,
            now,
          ],
        );
        seen.set(key, effectId);
        created += 1;
      }
      this.run("UPDATE statuses SET effect_id = ? WHERE id = ?", [effectId, row.id]);
    }
    const reused = rows.length - created;
    this.logger.log(
      `状态特效迁移：${rows.length} 条状态折成 ${created} 条 effects 记录` +
        (reused > 0 ? `（${reused} 条复用同一条）` : ""),
    );
    this.dropStatusEffectColumns();
  }

  /**
   * 一次性把老口径的等级调整值换成倍率（#1713）
   *
   * 老口径是「加成量」：0.05 = +5%，结算时 `1 + 0.05`；新口径是**直接倍率**：1.05 = ×1.05。
   * 运营还曾把 5% 直接填成整数 5 —— 两种写法都转成 1.05：
   * - `0 < v < 1` → `1 + v`（0.05 → 1.05）；
   * - `v > 1`     → `1 + v / 100`（5 → 1.05）；
   * - `v === 1`   → 原样（本来就是 ×1）。
   * 跑完打标记，只跑一次。
   */
  private restoreStatusLevelRatios(): void {
    // 新库（含导入快照的库）levels 已是直接倍率，绝不能再套一次旧口径转换
    if (!this.legacyStatusRatios) return;
    const marker = "status_level_multiplier_v1";
    if (this.count("SELECT COUNT(1) AS total FROM config_meta WHERE key = ?", [marker]) > 0) return;
    const rows = this.db.prepare("SELECT id, levels FROM statuses").all() as Array<{ id: string; levels: string }>;
    let converted = 0;
    for (const row of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.levels || "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      let dirty = false;
      const next = parsed.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return item;
        const out: Record<string, unknown> = { ...(item as Record<string, unknown>) };
        for (const [key, value] of Object.entries(out)) {
          if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value === 1) continue;
          out[key] = value > 1 ? 1 + value / 100 : 1 + value;
          dirty = true;
        }
        return out;
      });
      if (!dirty) continue;
      this.run("UPDATE statuses SET levels = ? WHERE id = ?", [JSON.stringify(next), row.id]);
      converted += 1;
    }
    this.run("INSERT OR REPLACE INTO config_meta (key, value) VALUES (?, ?)", [marker, String(Date.now())]);
    if (converted > 0) {
      this.logger.warn(`状态等级调整值已换成直接倍率：${converted} 行（0.05 或 5 → 1.05）`);
    }
  }

  /**
   * 删掉状态的「分类 / 层数 / 周期」四列（#1713）：这些配置连同叠层与每拍结算整块下线。
   *
   * 删之前先数一遍非零配置并 warn —— 运营可能真的配过周期伤害，静默删列会让人以为
   * 「还在配置里写着，怎么不掉了」。列不存在（新库 / 已迁移）就直接跳过。
   */
  private dropStatusLegacyColumns(): void {
    // 先记下「这是老口径的库」—— 删列之后就再也看不出来了（迁移判据见字段注释）
    this.legacyStatusRatios = this.hasColumn("statuses", "combat");
    if (!this.hasColumn("statuses", "tick_ms") && !this.hasColumn("statuses", "combat")) return;
    const typed = this.hasColumn("statuses", "kind")
      ? this.count("SELECT COUNT(1) AS total FROM statuses WHERE kind <> 'buff'")
      : 0;
    const stacked = this.hasColumn("statuses", "max_stacks")
      ? this.count("SELECT COUNT(1) AS total FROM statuses WHERE max_stacks > 1")
      : 0;
    const periodic = this.hasColumn("statuses", "tick_ms")
      ? this.count("SELECT COUNT(1) AS total FROM statuses WHERE tick_ms > 0 OR tick_effect <> '{}'")
      : 0;
    const combat = this.hasColumn("statuses", "combat")
      ? this.count("SELECT COUNT(1) AS total FROM statuses WHERE combat <> '{}'")
      : 0;
    if (typed + stacked + periodic + combat > 0) {
      this.logger.warn(
        `状态下线「分类 / 层数 / 周期 / 战斗数值修正」：仍有 ${typed} 条非 buff 分类、${stacked} 条多层、` +
          `${periodic} 条周期配置、${combat} 条战斗修正 —— 这些效果不再结算，数据随列一起删除`,
      );
    }
    for (const column of ["kind", "max_stacks", "tick_ms", "tick_effect", "combat"]) {
      this.dropColumnIfExists("statuses", column);
    }
  }

  /** 删掉状态特效的旧五列（`migrateStatusEffects` 的最后一步，单独抽出来给「无需迁移」分支复用） */
  private dropStatusEffectColumns(): void {
    for (const column of [
      "effect_hold_last",
      "effect_offset_x",
      "effect_offset_y",
      "effect_scale",
      "effect",
    ]) {
      this.dropColumnIfExists("statuses", column);
    }
  }

  /**
   * 删掉 `effects.category`（#1736）
   *
   * 归属改由技能行 / 状态行的引用表达（#1742 起技能侧只有 `effect_id` 一列），
   * 工作台参考物改成运营自选。删之前先把行数打进日志：这是唯一一次能从启动日志确认
   * 「删字段带走了什么」的机会 —— 已经被引用的记录不受影响，但「只靠类别被找到、
   * 从没挂进任何技能 / 状态」的记录从此没有任何归属信息。
   *
   * 幂等判据是**列是否存在**：新库建表就没有这一列，直接 no-op。
   */
  private dropEffectCategoryColumn(): void {
    if (!this.hasColumn("effects", "category")) return;
    const total = this.count("SELECT COUNT(1) AS total FROM effects");
    if (total > 0) {
      this.logger.warn(
        `技能特效下线「类别」字段：${total} 条记录不再带类别（归属由技能 / 状态行的引用表达，工作台参考物改为自选）`,
      );
    }
    this.dropColumnIfExists("effects", "category");
  }

  /**
   * 技能图标目录收平（#1702）：`skill/icon/<编号>` → `skill/<编号>`
   *
   * 素材包把技能图标从 `resources/skill/icon/` 提到了 `resources/skill/`（`icon/` 这层没了）。
   * 库里存的是**完整路径**（`skills.icon` / `statuses.icon`），不改的话客户端 `resources.load`
   * 一路静默空白 —— 没有报错、没有兜底，只有图标位置空着。
   *
   * 状态图标本来就选的是同一批技能图标（状态页的图标字段指向 `skill/`），两个表一起改。
   * 幂等判据是**前缀**：只动 `skill/icon/` 开头的行，跑第二次 0 条。
   */
  private migrateSkillIconDir(): void {
    const legacy = "skill/icon/";
    const skills = this.execute(
      `UPDATE skills
          SET icon = 'skill/' || substr(icon, ${legacy.length + 1})
        WHERE icon LIKE '${legacy}%'`,
    ).changes;
    const statuses = this.execute(
      `UPDATE statuses
          SET icon = 'skill/' || substr(icon, ${legacy.length + 1})
        WHERE icon LIKE '${legacy}%'`,
    ).changes;
    if (skills + statuses > 0) {
      this.logger.log(
        `技能图标目录迁移：skills ${skills} 行 / statuses ${statuses} 行 skill/icon/ → skill/`,
      );
    }
  }

  /**
   * 下线技能侧「状态」特效槽位（#1670）
   *
   * 为什么下线：`status` 槽位与状态行自己的 `effect` 是同一层表现（#1656 之后
   * 9002 狂怒 / 9003 硬化皮肤 两处配了同一个资源，施法瞬间 + 持续期间各播一遍），
   * 而客户端本来就把四个「贴人」槽位在同一时刻一起播 —— 类别名与行为对不上。
   *
   * 存量分两路，客户端行为都不变：
   * - **状态型技能**（behavior=status / category=2）：清槽位。状态行没配特效的，
   *   把槽位那条记录直接关联过去（`statuses.effect_id`，#1685 起状态只存记录 id），
   *   保证「原来有光、迁移后变成没光」不会发生；
   * - **其余技能**：不清也不搬 —— #1742 起四槽位合并成一条「动作伴随特效」，用户口径是
   *   **一律清空、人工重配**，所以这里不再往 `effect_skill_id` 回填（那一列随后被删）。
   *
   * 幂等判据是**列是否存在**：删列之后这段整体 no-op。
   *
   * 「类别归位」那句（`category = 'status'` → `'skill'`）随 #1736 一起删了：这一列已经
   * 下线，而 `status` 在 #1670 那一轮就搬走了 —— 留着只会在新库上撞「no such column」。
   */
  private migrateEffectStatusSlotAway(): void {
    if (!this.hasColumn("skills", "effect_status_id")) return;
    const statusSkill = "(s.behavior = 'status' OR s.category = '2')";
    // 槽位有没有配：旧库存 0，UUID 口径下是空串 —— 两种哨兵都要当空
    const slotFilled = "(s.effect_status_id IS NOT NULL AND TRIM(CAST(s.effect_status_id AS TEXT)) NOT IN ('', '0'))";
    // 1) 状态型技能：状态行还没有身上特效时，把槽位里的资源补过去（保底不丢表现）
    //
    // 两种落点（#1685 前后）：`statuses.effect` 还在时补那一路（随后由 `migrateStatusEffects`
    // 折成记录）；已经收口到 `effect_id` 的库直接按记录 id 回填。判据是**列是否存在**，
    // 与整段迁移的幂等口径一致 —— 写死其中一路会在另一种库上静默失效。
    if (this.hasColumn("statuses", "effect")) {
      this.run(`
        UPDATE statuses SET
          effect = (
            SELECT e.resource FROM skills s JOIN effects e ON e.id = s.effect_status_id
             WHERE s.status_id = statuses.id AND ${slotFilled} AND ${statusSkill}
             LIMIT 1
          ),
          effect_hold_last = (
            SELECT CASE WHEN e.play_mode = 'loop' THEN 0 ELSE 1 END
              FROM skills s JOIN effects e ON e.id = s.effect_status_id
             WHERE s.status_id = statuses.id AND ${slotFilled} AND ${statusSkill}
             LIMIT 1
          )
         WHERE effect = ''
           AND EXISTS (
             SELECT 1 FROM skills s JOIN effects e ON e.id = s.effect_status_id
              WHERE s.status_id = statuses.id AND ${slotFilled} AND ${statusSkill}
           )
      `);
    } else if (this.hasColumn("statuses", "effect_id")) {
      this.run(`
        UPDATE statuses SET
          effect_id = (
            SELECT s.effect_status_id FROM skills s
             WHERE s.status_id = statuses.id AND ${slotFilled} AND ${statusSkill}
             LIMIT 1
          )
         WHERE (effect_id IS NULL OR effect_id = '' OR effect_id = 0)
           AND EXISTS (
             SELECT 1 FROM skills s
              WHERE s.status_id = statuses.id AND ${slotFilled} AND ${statusSkill}
           )
      `);
    }
    // 2) 清空并删列（列留着会让配置快照一直带一个没人读的旋钮）。
    // 非状态型技能的那条槽位值不再搬进任何地方（#1742：伴随特效四槽位合并、存量一律清空）
    this.run(
      "UPDATE skills SET effect_status_id = '' WHERE effect_status_id IS NOT NULL AND TRIM(CAST(effect_status_id AS TEXT)) NOT IN ('', '0')",
    );
    this.dropColumnIfExists("skills", "effect_status_id");
    this.logger.log("技能侧「状态」特效槽位已下线（#1670）：状态特效只在 statuses.effect_id");
  }

  /**
   * 四槽位合并成「动作伴随特效」（#1742）
   *
   * ## 为什么
   *
   * 用户口径：「技能管理中，将技能特效下的 4 个位置合并成 1 个，改名为动作伴随特效
   * （释放动作时在自身表演）……其他参数全部走特效的配置」，并且明确**可以不选**——
   * 不选就是「只播动作」。四个槽位（攻击 / 技能 / 目标 / 区域）里只有「贴施法者」
   * 是真实用到的语义，另外几路把「往哪摆」拆成了第二份知识，运营在技能页只能看到
   * 四个都空的下拉。
   *
   * ## 存量
   *
   * 用户选择：**全部清空、人工重配**。所以这里不搬运任何一条旧槽位值，只把它们归 0
   * 后删列；删前列出「本次会丢配置」的技能条数，避免静默。
   *
   * 幂等判据是**列是否存在**：四列都删掉之后这段整体 no-op。
   */
  private migrateEffectSlotsToOne(): void {
    const legacy = ["effect_attack_id", "effect_skill_id", "effect_target_id", "effect_area_id"];
    const present = legacy.filter((column) => this.hasColumn("skills", column));
    if (!present.length) return;
    const configured = this.count(
      `SELECT COUNT(1) AS total FROM skills WHERE ${present.map((column) => `${column} <> 0`).join(" OR ")}`,
    );
    if (configured > 0) {
      this.logger.warn(
        `技能特效四槽位合并：${configured} 条技能配了的旧槽位按口径清空（人工重配「动作伴随特效」），涉及列 ${present.join(" / ")}`,
      );
    }
    this.run(
      "UPDATE skills SET effect_id = '' WHERE effect_id IS NOT NULL AND TRIM(CAST(effect_id AS TEXT)) NOT IN ('', '0')",
    );
    for (const column of present) this.dropColumnIfExists("skills", column);
    this.logger.log("技能特效四槽位已合并为「动作伴随特效」（#1742）：skills.effect_id，空 = 只播动作");
  }

  /**
   * 动作锁下线（#1749，幂等）
   *
   * 「动作锁」以前是每个技能手填的硬直毫秒数：0 = 跟随动画时长，> 0 = 覆写成固定毫秒。
   * 用户口径改成**所有技能一律跟随动画**、不再由人填，所以这个旋钮整个下线 ——
   * 留一个恒 0 的列只会让人以为还能改，而且导出是 `SELECT *`，它会一直躺在配置快照里。
   *
   * 删之前先点一次数：配了非 0 的行删列后硬直会变成跟随动画（出手后锁得更短 / 更贴动画）。
   * 这是有意的行为变更，但静默改行为比改行为更糟 —— 把条数与 id 打进日志，
   * 让人能回去逐个确认手感（要保留更长的硬直，只能改动作帧时长，那是素材层的事）。
   */
  private migrateSkillCastLockAway(): void {
    if (!this.hasTable("skills") || !this.hasColumn("skills", "cast_lock_ms")) return;
    const customised = this.all<{ id: string; cast_lock_ms: number }>(
      "SELECT id, cast_lock_ms FROM skills WHERE cast_lock_ms > 0 ORDER BY id",
    );
    if (customised.length > 0) {
      const detail = customised.map((row) => `${row.id}=${row.cast_lock_ms}ms`).join(" / ");
      this.logger.warn(
        `动作锁下线：${customised.length} 条技能原本配了固定硬直，现在一律跟随动画 —— ${detail}`,
      );
    }
    this.dropColumnIfExists("skills", "cast_lock_ms");
    this.logger.log("技能动作锁已下线（#1749）：所有技能一律跟随动画，skills.cast_lock_ms 已删除");
  }

  /**
   * 基础攻击技能固定「可被自动战斗释放」（#1748，幂等）
   *
   * 普攻就是战斗里自动出手的那一发：`AutoBattle` 开启要求「已学习且 canAuto 的技能」，
   * 挂机的默认出手技能也按这一列挑。标记勾上之前建的行可能还留着 `can_auto = 0`
   * （新建表单以前根本没提交这个字段），启动时按标记补齐 —— 判据就是两个列的当前值，
   * 没有标记位：已经全为 1 的库这段 no-op。
   */
  private migrateBasicAttackAutoCast(): void {
    if (!this.hasTable("skills") || !this.hasColumn("skills", "can_auto") || !this.hasColumn("skills", "is_basic_attack")) {
      return;
    }
    const stale = this.count("SELECT COUNT(1) AS total FROM skills WHERE is_basic_attack = 1 AND can_auto <> 1");
    if (stale === 0) return;
    this.run("UPDATE skills SET can_auto = 1 WHERE is_basic_attack = 1 AND can_auto <> 1");
    this.logger.log(`基础攻击技能自动释放已补齐（#1748）：${stale} 条 is_basic_attack = 1 的行 can_auto 置 1`);
  }

  /**
   * 区域技能固定「跟随鼠标位置释放」（2026-12-27，幂等）
   *
   * 区域技能不允许自动释放、不要求选中目标；老库可能还留着 can_auto = 1 /
   * require_target = 1 / auto_border_key 非空（例如 1006 地钉）。启动时按 target_type = '0'
   * 整批归一，与服务端的 `normalizePlaceSkill` 同一口径，不改其它目标类型的技能。
   */
  private migratePlaceSkillAutoCast(): void {
    if (!this.hasTable("skills") || !this.hasColumn("skills", "target_type") || !this.hasColumn("skills", "can_auto")) {
      return;
    }
    const stale = this.count(
      "SELECT COUNT(1) AS total FROM skills WHERE target_type = '0' AND (can_auto <> 0 OR require_target <> 0 OR auto_border_key <> '')",
    );
    if (stale === 0) return;
    this.run(
      "UPDATE skills SET can_auto = 0, require_target = 0, auto_border_key = '' WHERE target_type = '0' AND (can_auto <> 0 OR require_target <> 0 OR auto_border_key <> '')",
    );
    this.logger.log(`区域技能自动释放与要求目标已清零（2026-12-27）：${stale} 条 target_type = 0 的行已归一`);
  }

  /**
   * world_monsters.instanceId 的格式归一（#295 阶段二引入区段、#809 引入线，幂等）
   *
   * 三种格式都在野外出现过，一律归到 `m<mapId>_z<zone>_c<slot>_<n>`：
   * - `m<mapId>_<n>`（#295 之前）
   * - `m<mapId>_z<zone>_<n>`（#295 阶段二 ~ #809 之前，**现网就是这个**）
   * - `m<mapId>_z<zone>_c<slot>_<n>` / `_i<seq>_<n>`（#809 起）
   *
   * 识别口径**先细后粗**：带 slot 段的先排除，剩下的按「有区段」→「无区段」两档改写。
   * 反过来（先粗后细）会把 `m1_z1_c0_3` 的 mapId 段读成 `1_z1_c0`，改出一条错 id。
   *
   * 为什么要改写存量行而不是「新老并存」：观战中的客户端手里握着 instanceId，两种格式
   * 并存时 `parseInstanceSeq()` 虽然都认，但**同一只怪在两批日志里长得不一样**会让人
   * 以为出了两只怪。改写是幂等的，代价是一次「全区代际 +1」（世界内存按库重载一次）。
   */
  private migrateWorldMonsterInstanceIds(): void {
    const rows = this.all<{ instance_id: string; zone_id: number; slot: string | null }>(
      "SELECT instance_id, zone_id, slot FROM world_monsters",
    );
    let migrated = 0;
    for (const row of rows) {
      if (WORLD_INSTANCE_ROOM_FORMAT.test(row.instance_id)) continue;
      // 空串当公共线：`slot TEXT NOT NULL DEFAULT '0'` 正常写不出空串，但手工改库 / 老备份
      // 里出现过就麻烦了 —— 空串会成为一个「谁也不认识、谁也不进去」的独立房间
      const slot = row.slot ? row.slot : PUBLIC_SLOT;
      let next: string | null = null;
      const withZone = WORLD_INSTANCE_NEW_FORMAT.exec(row.instance_id);
      if (withZone) {
        next = instanceIdOf(withZone[1], row.zone_id, slot, Number(withZone[2]));
      } else {
        const legacy = WORLD_INSTANCE_OLD_FORMAT.exec(row.instance_id);
        if (!legacy) {
          this.logger.warn(`world_monsters 存在无法识别的 instanceId（${row.instance_id}），跳过线段改写`);
          continue;
        }
        next = instanceIdOf(legacy[1], row.zone_id, slot, Number(legacy[2]));
      }
      if (this.count("SELECT COUNT(1) AS total FROM world_monsters WHERE instance_id = ?", [next]) > 0) {
        this.logger.warn(`world_monsters 改写目标 id 已存在（${row.instance_id} → ${next}），跳过（理论不可达，报出来便于排查）`);
        continue;
      }
      this.run("UPDATE world_monsters SET instance_id = ?, slot = ? WHERE instance_id = ?", [next, slot, row.instance_id]);
      migrated += 1;
    }
    if (migrated > 0) {
      // 改写之后，**已经跑着的实时进程**手里还是旧 id：代际 +1 让它在下一个 tick 把手上的
      // 世界整份作废并按库重载（#851 的收口路径）。不 bump 的话，那些进程要到「分域空闲卸载」
      // 或重启才换过来 —— 而它们手里旧 id 的怪在库里已经不存在，出手就是 20008。
      //
      // #961 起代际是**按区**的（`zone_world_meta`）：合并只作废参与的区，而这条迁移改的是
      // 全表 instanceId，所以每个区都得推一格 —— 先给已有行 +1，再给还没有行的区补 1
      // （缺行读作 0，补 1 即视为变化，与 bumpEpochs 同一口径）。
      this.run("UPDATE zone_world_meta SET epoch = epoch + 1");
      this.run("INSERT OR IGNORE INTO zone_world_meta (zone_id, epoch) SELECT id, 1 FROM zones");
      this.logger.log(`world_monsters 存量 instanceId 已补线段（改写 ${migrated} 行，全区代际 +1 以作废在跑的旧内存）`);
    }
  }

  /**
   * 世界坐标口径升级（#566）：地图原点从「地图中心」改成「地图左上角」
   *
   * 客户端把 `TiledMap` 节点的锚点设成 (0,1)，瓦片从此铺在 `x∈[0,W]`、`y∈[-H,0]` ——
   * Tiled 坐标只差一次 y 取反就能用，不再需要「减半宽、翻半高」。代价是**同一个世界位置的
   * 数值整体平移了** `(W/2, -H/2)`（8192 像素的图就是 +4096 / -4096），
   * 而库里存着两批旧口径的坐标：`map_spawn_areas`（刷怪区中心）与 `world_monsters`（怪物落点）。
   * 不平移的话，升级后怪物会按旧坐标出现在离正确位置半张图远的地方（多半在地图外）。
   *
   * 平移不可重复执行（再来一次就整体偏半张图），所以用 `world_meta.coord_origin` 打标记：
   * 只在它还是 'center' 时做一次，做完置 'topleft'。地图尺寸读 `maps` 的几何列
   * （`tools/import-map-resources.cjs` 从 TMX 头写进来的），认不出的 map_id 只 warn、不动数据。
   */
  private migrateMapCoordinateOrigin(): void {
    const pending = this.count("SELECT COUNT(1) AS total FROM world_meta WHERE coord_origin = 'center'");
    if (pending === 0) return;
    const sizes = this.all<{ map_id: string; pixel_width: number; pixel_height: number }>(
      "SELECT map_id, pixel_width, pixel_height FROM maps",
    );
    let moved = 0;
    this.transaction(() => {
      for (const size of sizes) {
        if (size.pixel_width <= 0 || size.pixel_height <= 0) continue;
        const dx = size.pixel_width / 2;
        const dy = -size.pixel_height / 2;
        moved += this.execute("UPDATE map_spawn_areas SET cx = cx + ?, cy = cy + ? WHERE map_id = ?", [dx, dy, size.map_id]).changes;
        moved += this.execute("UPDATE world_monsters SET x = x + ?, y = y + ? WHERE map_id = ?", [dx, dy, size.map_id]).changes;
      }
      this.run("UPDATE world_meta SET coord_origin = 'topleft' WHERE id = 1");
    });
    const known = new Set(sizes.filter((row) => row.pixel_width > 0).map((row) => row.map_id));
    const unknown = this.all<{ map_id: string }>(
      "SELECT DISTINCT map_id FROM world_monsters UNION SELECT DISTINCT map_id FROM map_spawn_areas",
    ).filter((row) => !known.has(row.map_id));
    if (unknown.length > 0) {
      this.logger.warn(`地图原点迁移：这些 map_id 没有几何（先跑 node tools/import-map-resources.cjs），坐标未平移 —— ${unknown.map((row) => row.map_id).join(", ")}`);
    }
    this.logger.log(`地图原点已改为左上角：平移 ${moved} 条世界坐标（${known.size} 张图）`);
  }

  /**
   * 传送点落点改派生（#1587）：每扇门自带「进门站位」，A→B 的落点不再存
   *
   * 三件事，顺序不能换：
   * 1. 补 `land_x / land_y`；
   * 2. 老行按「门下方 48px、夹进图内」回填 —— 老的 `to_x / to_y` 是**目标图**的坐标，
   *    语义不同，不能拿来当本站位（那是这次要废掉的那份）；
   * 3. 摘掉 `to_x / to_y`（快照是 `SELECT *` 导出的，留着就会被当成旋钮）。
   *
   * 唯一索引放最后：存量库真出现「一对图两扇门」时不能把服务启崩 —— 告警 + 跳过，
   * 写入仍由 `MapService` 逐条校验；清掉重复行后下次启动自动补上索引。
   */
  private migrateTeleportLanding(): void {
    if (!this.hasTable("map_teleports")) return;
    this.ensureColumn("map_teleports", "land_x", "REAL NOT NULL DEFAULT 0");
    this.ensureColumn("map_teleports", "land_y", "REAL NOT NULL DEFAULT 0");
    if (this.hasColumn("map_teleports", "to_x")) {
      const heights = new Map(
        this.all<{ map_id: string; pixel_height: number }>("SELECT map_id, pixel_height FROM maps").map((row) => [
          row.map_id,
          row.pixel_height,
        ]),
      );
      const rows = this.all<{ id: number; map_id: string; x: number; y: number }>(
        "SELECT id, map_id, x, y FROM map_teleports",
      );
      this.transaction(() => {
        for (const row of rows) {
          const height = heights.get(row.map_id) ?? 0;
          const down = row.y - TELEPORT_STAND_OFFSET;
          // 夹到图底（留 1px，与点位越界同一容差）；没有几何的图不夹
          const floor = height > 0 ? -height + 1 : down;
          this.run("UPDATE map_teleports SET land_x = ?, land_y = ? WHERE id = ?", [row.x, Math.max(down, floor), row.id]);
        }
      });
      this.dropColumnIfExists("map_teleports", "to_x");
      this.dropColumnIfExists("map_teleports", "to_y");
      this.logger.log(
        `传送点落点改为派生（#1587）：${rows.length} 行按「门下方 ${TELEPORT_STAND_OFFSET}px」回填进门站位，旧的落点列已摘除`,
      );
    }
    const duplicates = this.all<{ map_id: string; to_map_id: string; total: number }>(
      "SELECT map_id, to_map_id, COUNT(1) AS total FROM map_teleports GROUP BY map_id, to_map_id HAVING COUNT(1) > 1",
    );
    if (duplicates.length > 0) {
      this.logger.warn(
        "传送点存在重复配对（一对图多扇门），唯一索引未建 —— 这些对要人工各留一条：" +
          duplicates.map((row) => `${row.map_id}→${row.to_map_id}×${row.total}`).join("、"),
      );
      return;
    }
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_map_teleports_pair ON map_teleports (map_id, to_map_id)");
  }

  /**
   * 任务域四张表（npcs / quests / quest_chains / achievements）的主键统一成 UUID（幂等）
   *
   * 口径：**只有 UUID，不再保留业务编号**。三种库形态都能收敛过来：
   * - 老库（`id` 还是业务编号、没有 `code` 列）：`id` 换成 `stableIdOf(表, 旧编号)`；
   * - 过渡版（跑过上一版迁移、多了一列 `code`）：业务编号在 `code`、`id` 已是 UUID ——
   *   把引用列从编号改写成 UUID，然后删掉 `code` 列和它的唯一索引；
   * - 新库：建表就没有 `code` 列、也没有非 UUID 的 `id`，这里什么都不做。
   *
   * 「业务编号 → UUID」的映射一律从表里读，引用列（`npc_id` / `prev_quest_id` /
   * `chain_id` / `quest_id` / `achievement_id`）按同一份映射改写，全部在一个事务里。
   */
  private migrateTaskDomainUuid(): void {
    const tables = ["npcs", "quests", "quest_chains", "achievements"] as const;
    const refs: Array<{ table: string; column: string; domain: string }> = [
      { table: "map_npcs", column: "npc_id", domain: "npcs" },
      { table: "quests", column: "npc_id", domain: "npcs" },
      { table: "quests", column: "prev_quest_id", domain: "quests" },
      { table: "quest_chain_nodes", column: "chain_id", domain: "quest_chains" },
      { table: "quest_chain_nodes", column: "quest_id", domain: "quests" },
      { table: "quest_progress", column: "quest_id", domain: "quests" },
      { table: "role_achievements", column: "achievement_id", domain: "achievements" },
    ];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const maps = new Map<string, Map<string, string>>();

    for (const table of tables) {
      if (!this.hasTable(table)) continue;
      const hasCode = this.hasColumn(table, "code");
      if (hasCode) {
        const rows = this.all<{ id: string; code: string }>(`SELECT id, code FROM ${table}`);
        const map = new Map<string, string>();
        for (const row of rows) if (row.code) map.set(row.code, row.id);
        maps.set(table, map);
        continue;
      }
      // 没有 code 列：老库的 id 是业务编号 → 就地换成 UUID（映射留着给引用列改写）
      const legacy = this.all<{ id: string }>(`SELECT id FROM ${table}`).filter((row) => !uuidPattern.test(row.id));
      if (legacy.length === 0) continue;
      const map = new Map<string, string>();
      const update = this.db.prepare(`UPDATE ${table} SET id = ? WHERE id = ?`);
      this.transaction(() => {
        for (const row of legacy) {
          const next = stableIdOf(table, row.id);
          update.run(next, row.id);
          map.set(row.id, next);
        }
      });
      maps.set(table, map);
      this.logger.log(`表 ${table}：主键 id 统一为 UUID（${legacy.length} 行）`);
    }

    // 引用列：业务编号 → UUID
    this.transaction(() => {
      for (const ref of refs) {
        const map = maps.get(ref.domain);
        if (!map || map.size === 0) continue;
        if (!this.hasTable(ref.table) || !this.hasColumn(ref.table, ref.column)) continue;
        const update = this.db.prepare(`UPDATE ${ref.table} SET ${ref.column} = ? WHERE ${ref.column} = ?`);
        for (const [oldKey, newId] of map) {
          if (oldKey !== newId) update.run(newId, oldKey);
        }
      }
      // 过渡版的 code 列作废：删索引再删列
      for (const table of tables) {
        if (!this.hasTable(table) || !this.hasColumn(table, "code")) continue;
        this.db.exec(`DROP INDEX IF EXISTS uq_${table}_code`);
        this.db.exec(`ALTER TABLE ${table} DROP COLUMN code`);
        this.logger.log(`表 ${table}：业务编号 code 列已删除（主键只留 UUID）`);
      }
    });
  }

  /**
   * 运行时表的存量主键类型收口（2026-12-27，`user_version = 2`）
   *
   * 这五张表代码里早就是 `id TEXT PRIMARY KEY`，但它们不属于「配置域」/「任务域」，
   * 没进 `migrateRowIdsToUuid` 的表清单 —— 存量库上 `CREATE TABLE IF NOT EXISTS` 不会改
   * 已有表，表里仍是旧的 `id INTEGER PRIMARY KEY AUTOINCREMENT`。后果是往主键写 UUID
   * 立刻 `datatype mismatch`（写入侧 `newId()`）或主键全是 NULL（写入侧省略 id）。
   *
   * 处理：把建表语句里的 `INTEGER PRIMARY KEY [AUTOINCREMENT]` 改写成 `TEXT PRIMARY KEY`，
   * 整表重建；老行 id 用 `stableIdOf(表名, 旧 id)` 换成稳定 UUID（各台机器结果一致），
   * 其余列原样搬过去。新库的表本来就是 TEXT，进来什么都不做（幂等）。
   */
  private migrateRuntimeTableUuidSchemas(): void {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tables = [
      "map_instances",
      "drop_records",
      "drop_clear_requests",
      "map_monitor_events",
      "world_reload_requests",
    ];
    this.transaction(() => {
      for (const table of tables) {
        if (!this.hasTable(table) || !this.hasColumn(table, "id")) continue;
        const idColumn = (this.all<{ name: string; type: string }>(`PRAGMA table_info("${table}")`) ?? []).find(
          (column) => column.name === "id",
        );
        if (!idColumn || idColumn.type.toUpperCase() === "TEXT") continue;

        const rawSchema = this.get<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
          [table],
        )?.sql;
        if (!rawSchema) continue;
        let nextSchema = rawSchema.replace(
          /([(,]\s*"?id"?\s+)INTEGER\s+PRIMARY\s+KEY(?:\s+AUTOINCREMENT)?/i,
          "$1TEXT PRIMARY KEY",
        );
        if (nextSchema === rawSchema) continue;
        // 副本登记簿的 dungeon_id 曾经是 `INTEGER NOT NULL DEFAULT 0`（数字 0 = 手动场），
        // 现在是 TEXT + 空串哨兵 —— 一起改掉，免得重建后还留着旧列类型
        if (table === "map_instances") {
          nextSchema = nextSchema.replace(
            /("?dungeon_id"?\s+)INTEGER\s+NOT\s+NULL\s+DEFAULT\s+0/i,
            "$1TEXT NOT NULL DEFAULT ''",
          );
        }

        const indexSqls = this.all<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
          [table],
        ).map((row) => row.sql);
        const columns = (this.all<{ name: string }>(`PRAGMA table_info("${table}")`) ?? []).map((c) => c.name);
        const rows = this.all<Record<string, unknown>>(`SELECT * FROM "${table}"`);

        this.db.exec(`DROP TABLE "${table}"`);
        this.db.exec(nextSchema);
        if (rows.length > 0) {
          const insert = this.db.prepare(
            `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${columns
              .map(() => "?")
              .join(", ")})`,
          );
          for (const row of rows) {
            const oldId = String(row.id ?? "");
            const nextId = uuidPattern.test(oldId) ? oldId : stableIdOf(table, oldId);
            insert.run(...columns.map((name) => (name === "id" ? nextId : (row[name] as SqlParam))));
          }
        }
        for (const sql of indexSqls) this.db.exec(sql);
        this.logger.log(`表 ${table}：主键 INTEGER → TEXT，${rows.length} 行 id 换成 UUID`);
      }
    });
  }

  /**
   * 存量库 UUID 改造收尾（2026-12-27，`user_version = 3`）
   *
   * v1/v2 之后还剩三类「旧口径」：
   * 1. **列声明**：一批 UUID 引用列在存量库上还是 `INTEGER`（新库建表时已是 TEXT，
   *    `CREATE TABLE IF NOT EXISTS` 不会改老表）—— `skills.effect_id`、`nobles.title_id`、
   *    `lottery_items.pool_id`、`dungeon_daily.dungeon_id`、`icon_display.ref_id`、`world_monsters.area_id` 等；
   * 2. **没进迁移域的表/值**：角色 id 还是旧时间戳串、角色邮件 id 还是 `mail_...`、
   *    装备对齐 key 还是旧装备编号（`cloth:clothes_00001` / `fashion:cloth_2`，客户端按
   *    装备/时装行 id 匹配，旧 key 已经对不上号 = 调过的几何静默失效）；
   * 3. **按旧 id 留下的历史行**：已删地图/刷怪区的 world_monsters 实例、旧监控事件、
   *    `event_logs.map_id`、悬挂的怪物卡来源与掉落 good_id、以及 `config_revisions` 里
   *    那些整包旧 id 的配置快照（回滚会把旧 id 带回来）。
   *
   * 角色 / 邮件用 `stableIdOf` 派生新 UUID（跨机器结果一致）；其余按映射或清空处理。
   * 新库进来全是空操作。
   */
  private migrateUuidLeftovers(): void {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isUuid = (value: string): boolean => uuidPattern.test(value);

    /** 剥掉建表 SQL 里的注释（列定义前的 `--` 会挡住列替换正则） */
    const stripSqlComments = (input: string): string => {
      let out = "";
      let i = 0;
      let quote: string | null = null;
      while (i < input.length) {
        const ch = input[i];
        const next = input[i + 1];
        if (quote) {
          out += ch;
          if (ch === quote) {
            if (next === quote) {
              out += next;
              i += 2;
              continue;
            }
            quote = null;
          }
          i += 1;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          out += ch;
          i += 1;
          continue;
        }
        if (ch === "-" && next === "-") {
          while (i < input.length && input[i] !== "\n") i += 1;
          continue;
        }
        if (ch === "/" && next === "*") {
          i += 2;
          while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i += 1;
          i += 2;
          out += " ";
          continue;
        }
        out += ch;
        i += 1;
      }
      return out;
    };

    /** 把存量库里仍声明为 INTEGER 的列重建为 TEXT（`emptyDefault` = 空值哨兵是 ''，默认值也从 0 改 ''） */
    const rebuildColumns = (table: string, columns: Record<string, boolean>): void => {
      if (!this.hasTable(table)) return;
      const info = this.all<{ name: string; type: string }>(`PRAGMA table_info("${table}")`);
      const pending = Object.keys(columns).filter((name) => {
        const col = info.find((c) => c.name === name);
        return col !== undefined && (col.type ?? "").toUpperCase() !== "TEXT";
      });
      if (pending.length === 0) return;
      const rawSchema = this.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        [table],
      )?.sql;
      if (!rawSchema) return;
      let schema = stripSqlComments(rawSchema);
      for (const name of pending) {
        const re = new RegExp(
          `(\\n[ \\t]*"?${name}"?[ \\t]+)INTEGER\\b(?:[ \\t]+NOT[ \\t]+NULL)?(?:[ \\t]+DEFAULT[ \\t]+0\\b)?`,
          "i",
        );
        schema = schema.replace(re, (matched, head: string) => {
          const notNull = /NOT\s+NULL/i.test(matched) ? " NOT NULL" : "";
          return `${head}TEXT${notNull}${columns[name] ? " DEFAULT ''" : ""}`;
        });
      }
      const temp = `__v3_${table}`;
      const createSql = schema.replace(
        new RegExp(`^(\\s*CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?"?)${table}("?)`, "i"),
        `$1${temp}$2`,
      );
      if (createSql === schema) return;
      const indexSqls = this.all<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = ? AND sql IS NOT NULL",
        [table],
      ).map((row) => row.sql);
      const columnList = info.map((c) => `"${c.name}"`).join(", ");
      this.db.exec(`DROP TABLE IF EXISTS "${temp}"`);
      this.db.exec(createSql);
      // 连 rowid 一起搬：这些表的缺省排序靠 rowid 稳定
      this.db.exec(`INSERT INTO "${temp}" (rowid, ${columnList}) SELECT rowid, ${columnList} FROM "${table}"`);
      this.db.exec(`DROP TABLE "${table}"`);
      this.db.exec(`ALTER TABLE "${temp}" RENAME TO "${table}"`);
      for (const sql of indexSqls) this.db.exec(sql);
      this.logger.log(`表 ${table}：${pending.join(", ")} 列类型 INTEGER → TEXT`);
    };

    this.db.exec("PRAGMA foreign_keys = OFF;");
    try {
      this.transaction(() => {
        // ① 列声明对齐（与当前建表语句一致；新库已经是 TEXT，跳过）
        rebuildColumns("skills", { effect_id: true, target_effect_id: true });
        rebuildColumns("statuses", { effect_id: true });
        rebuildColumns("nobles", { title_id: true, effect_id: true });
        rebuildColumns("lottery_items", { pool_id: false });
        rebuildColumns("lottery_daily", { pool_id: false });
        rebuildColumns("samsara_costs", { path_id: false });
        rebuildColumns("map_teleports", { teleport_id: false });
        rebuildColumns("dungeon_daily", { dungeon_id: false });
        rebuildColumns("icon_display", { ref_id: false });
        rebuildColumns("world_monsters", { area_id: false });

        // ② 角色域：roles.id 与全部 role_id 引用列（含存档 JSON 的 id 字段）
        const roleMap = new Map<string, string>();
        if (this.hasTable("roles")) {
          for (const row of this.all<{ id: string; data: string }>("SELECT id, data FROM roles")) {
            if (isUuid(row.id)) continue;
            const nextId = stableIdOf("roles", row.id);
            roleMap.set(row.id, nextId);
            let nextData = row.data;
            try {
              const doc = JSON.parse(row.data) as Record<string, unknown>;
              if (doc && typeof doc === "object" && doc.id === row.id) {
                doc.id = nextId;
                nextData = JSON.stringify(doc);
              }
            } catch {
              /* 坏档只改主键，存档内容原样留着给 corrupted 那条路 */
            }
            this.run("UPDATE roles SET id = ?, data = ? WHERE id = ?", [nextId, nextData, row.id]);
          }
        }
        if (roleMap.size > 0) {
          const roleColumns = new Set([
            "role_id",
            "owner_role_id",
            "picked_role_id",
            "blocked_role_id",
            "friend_id",
            "enemy_id",
            "target_role_id",
          ]);
          const tables = this.all<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
          ).map((row) => row.name);
          for (const table of tables) {
            if (table === "roles") continue;
            for (const col of this.all<{ name: string }>(`PRAGMA table_info("${table}")`).map((c) => c.name)) {
              if (!roleColumns.has(col)) continue;
              const update = this.db.prepare(`UPDATE "${table}" SET "${col}" = ? WHERE "${col}" = ?`);
              for (const [oldId, nextId] of roleMap) update.run(nextId, oldId);
            }
          }
          // 副本登记簿的 owner_role_ids 是 JSON 数组
          if (this.hasColumn("map_instances", "owner_role_ids")) {
            const update = this.db.prepare("UPDATE map_instances SET owner_role_ids = ? WHERE id = ?");
            for (const row of this.all<{ id: string; owner_role_ids: string }>(
              "SELECT id, owner_role_ids FROM map_instances WHERE owner_role_ids <> ''",
            )) {
              try {
                const owners = JSON.parse(row.owner_role_ids) as unknown;
                if (!Array.isArray(owners)) continue;
                const next = owners.map((v) => (typeof v === "string" ? (roleMap.get(v) ?? v) : v));
                update.run(JSON.stringify(next), row.id);
              } catch {
                /* 坏 JSON 不动 */
              }
            }
          }
          // 审计日志里记的目标 / 请求路径也替换成新 id（否则点不进角色）
          if (this.hasTable("audit_logs")) {
            for (const col of ["target_id", "path", "detail"]) {
              if (!this.hasColumn("audit_logs", col)) continue;
              const update = this.db.prepare(
                `UPDATE audit_logs SET "${col}" = REPLACE("${col}", ?, ?) WHERE INSTR("${col}", ?) > 0`,
              );
              for (const [oldId, nextId] of roleMap) update.run(oldId, nextId, oldId);
            }
          }
          this.logger.log(`roles：${roleMap.size} 个角色 id 换成 UUID（引用列同步改写）`);
        }

        // ③ 角色邮件 id：`mail_<ts>_<hex>` → UUID
        if (this.hasTable("role_mails")) {
          let migrated = 0;
          for (const row of this.all<{ id: string }>("SELECT id FROM role_mails")) {
            if (isUuid(row.id)) continue;
            this.run("UPDATE role_mails SET id = ? WHERE id = ?", [stableIdOf("role_mails", row.id), row.id]);
            migrated += 1;
          }
          if (migrated > 0) this.logger.log(`role_mails：${migrated} 封邮件 id 换成 UUID`);
        }

        // ④ 已删角色的残余行：关系 / 进度 / 记录一并清掉（drop_records 流水保留，只清角色列）
        const orphanRoleTables = [
          "role_cards",
          "role_positions",
          "role_status",
          "role_achievements",
          "role_friends",
          "role_enemies",
          "role_blocks",
          "role_reports",
          "role_mails",
          "quest_progress",
          "lottery_daily",
          "event_logs",
          "dungeon_daily",
          "guild_members",
          "guild_applications",
          "party_members",
        ];
        for (const table of orphanRoleTables) {
          if (!this.hasTable(table) || !this.hasColumn(table, "role_id")) continue;
          const { changes } = this.execute(
            `DELETE FROM "${table}" WHERE role_id IS NOT NULL AND role_id <> '' AND role_id NOT IN (SELECT id FROM roles)`,
          );
          if (changes > 0) this.logger.log(`表 ${table}：删掉 ${changes} 行已删角色的残余`);
        }
        if (this.hasTable("drop_records")) {
          for (const col of ["owner_role_id", "picked_role_id"]) {
            if (!this.hasColumn("drop_records", col)) continue;
            this.run(
              `UPDATE drop_records SET "${col}" = '' WHERE "${col}" <> '' AND "${col}" NOT IN (SELECT id FROM roles)`,
            );
          }
        }
        // 副本的 owner_role_ids 里若还有不存在的角色，剔掉
        if (this.hasColumn("map_instances", "owner_role_ids")) {
          const update = this.db.prepare("UPDATE map_instances SET owner_role_ids = ? WHERE id = ?");
          for (const row of this.all<{ id: string; owner_role_ids: string }>(
            "SELECT id, owner_role_ids FROM map_instances WHERE owner_role_ids <> ''",
          )) {
            try {
              const owners = JSON.parse(row.owner_role_ids) as unknown;
              if (!Array.isArray(owners)) continue;
              const kept = owners.filter(
                (v) => typeof v !== "string" || this.count("SELECT COUNT(1) AS n FROM roles WHERE id = ?", [v]) > 0,
              );
              if (kept.length !== owners.length) update.run(JSON.stringify(kept), row.id);
            } catch {
              /* 坏 JSON 不动 */
            }
          }
        }

        // ⑤ 装备对齐 key：旧装备/时装编号 → 行 UUID（客户端按行 id 匹配，旧 key 已失效）
        for (const table of ["equip_aligns", "equip_in_aligns"]) {
          if (!this.hasTable(table)) continue;
          const rows = this.all<{ id: string }>(`SELECT id FROM "${table}"`);
          const known = new Set(rows.map((row) => row.id));
          const remove = this.db.prepare(`DELETE FROM "${table}" WHERE id = ?`);
          const rekey = this.db.prepare(`UPDATE "${table}" SET id = ? WHERE id = ?`);
          let migrated = 0;
          for (const row of rows) {
            const match = /^(cloth|weapon|fashion):(.+)$/.exec(row.id);
            if (!match) continue;
            const prefix = match[1];
            const key = match[2];
            if (isUuid(key)) continue;
            const scope = prefix === "fashion" ? "fashions" : "equipments";
            const nextKey = stableIdOf(scope, key);
            const exists = this.count(`SELECT COUNT(1) AS n FROM "${scope}" WHERE id = ?`, [nextKey]) > 0;
            const nextId = `${prefix}:${nextKey}`;
            if (!exists || known.has(nextId)) {
              // 目标不存在（旧外观早已删）或已有同目标的新行 → 旧行没有保留价值
              remove.run(row.id);
              known.delete(row.id);
              continue;
            }
            rekey.run(nextId, row.id);
            known.delete(row.id);
            known.add(nextId);
            migrated += 1;
          }
          if (migrated > 0) this.logger.log(`表 ${table}：${migrated} 条对齐 key 换成 UUID`);
        }

        // ⑥ 悬挂引用：怪物卡来源、副本 dungeon_id、掉落流水 good_id
        if (this.hasTable("monster_cards")) {
          const { changes } = this.execute(
            "UPDATE monster_cards SET monster_id = '' WHERE monster_id <> '' AND monster_id NOT IN (SELECT id FROM monsters)",
          );
          if (changes > 0) this.logger.log(`monster_cards：${changes} 张卡的来源怪物已不存在，来源清空`);
        }
        if (this.hasTable("map_instances")) {
          this.run(
            "UPDATE map_instances SET dungeon_id = '' WHERE dungeon_id <> '' AND dungeon_id NOT IN (SELECT id FROM dungeons)",
          );
        }
        if (this.hasTable("drop_records") && this.hasColumn("drop_records", "good_id")) {
          const goodsTables = [
            "items",
            "drugs",
            "money_items",
            "level_scrolls",
            "return_stones",
            "skill_books",
            "gift_packs",
            "red_packets",
            "fashions",
            "equipments",
            "equipment_variants",
            "monster_cards",
          ].filter((table) => this.hasTable(table));
          if (goodsTables.length > 0) {
            const union = goodsTables.map((table) => `SELECT id FROM "${table}"`).join(" UNION ");
            const { changes } = this.execute(
              `UPDATE drop_records SET good_id = '' WHERE good_id <> '' AND good_id NOT IN (${union})`,
            );
            if (changes > 0) this.logger.log(`drop_records：${changes} 行流水指向已删物品，good_id 清空`);
          }
        }

        // ⑦ 世界怪物 / 地图监控投影：删掉按旧 map / 旧区 / 旧怪物 id 留下的行
        if (this.hasTable("world_monsters")) {
          const { changes } = this.execute(
            `DELETE FROM world_monsters
              WHERE map_id NOT IN (SELECT map_id FROM maps)
                 OR (area_id IS NOT NULL AND area_id <> '' AND area_id NOT IN (SELECT id FROM map_spawn_areas))
                 OR monster_key NOT IN (SELECT id FROM monsters)`,
          );
          if (changes > 0) this.logger.log(`world_monsters：删掉 ${changes} 只已删地图/刷怪区的旧实例`);
          // 存活实例的 instance_id 里的地图段还是旧编号（`m00001_z1_c0_4977`）—— 归一成
          // `m<mapId>_z<zone>_<slot>_<seq>`，与 `instanceIdOf()` 的新口径一致（尾段序号原样保留）
          const rows = this.all<{ instance_id: string; map_id: string; zone_id: number; slot: string }>(
            "SELECT instance_id, map_id, zone_id, slot FROM world_monsters",
          );
          const known = new Set(rows.map((row) => row.instance_id));
          const rekey = this.db.prepare("UPDATE world_monsters SET instance_id = ? WHERE instance_id = ?");
          let renamed = 0;
          for (const row of rows) {
            const at = row.instance_id.lastIndexOf("_");
            const seq = at >= 0 ? Number(row.instance_id.slice(at + 1)) : 0;
            if (!Number.isInteger(seq) || seq <= 0) continue;
            const next = instanceIdOf(row.map_id, row.zone_id, row.slot || PUBLIC_SLOT, seq);
            if (next === row.instance_id || known.has(next)) continue;
            rekey.run(next, row.instance_id);
            known.delete(row.instance_id);
            known.add(next);
            renamed += 1;
          }
          if (renamed > 0) this.logger.log(`world_monsters：${renamed} 只实例的 instance_id 地图段换成 UUID`);
        }
        if (this.hasTable("map_monitor_state")) {
          const mapIds = new Set(this.all<{ map_id: string }>("SELECT map_id FROM maps").map((row) => row.map_id));
          const remove = this.db.prepare("DELETE FROM map_monitor_state WHERE zone_id = ? AND map_id = ? AND slot = ?");
          let removed = 0;
          for (const row of this.all<{ zone_id: number; map_id: string; slot: string; payload: string }>(
            "SELECT zone_id, map_id, slot, payload FROM map_monitor_state",
          )) {
            let stale = !mapIds.has(row.map_id);
            if (!stale) {
              try {
                const payload = JSON.parse(row.payload) as { monsters?: Array<{ monsterKey?: unknown }> };
                stale = (payload.monsters ?? []).some(
                  (m) => typeof m.monsterKey === "string" && m.monsterKey !== "" && !isUuid(m.monsterKey),
                );
              } catch {
                stale = true;
              }
            }
            if (stale) {
              remove.run(row.zone_id, row.map_id, row.slot);
              removed += 1;
            }
          }
          if (removed > 0) this.logger.log(`map_monitor_state：删掉 ${removed} 行旧投影`);
        }
        if (this.hasTable("map_monitor_events")) {
          const remove = this.db.prepare("DELETE FROM map_monitor_events WHERE id = ?");
          let removed = 0;
          for (const row of this.all<{ id: string; payload: string }>("SELECT id, payload FROM map_monitor_events")) {
            let stale = false;
            try {
              const payload = JSON.parse(row.payload) as {
                monsterKey?: unknown;
                instanceId?: unknown;
                drops?: Array<{ goodId?: unknown }>;
              };
              if (typeof payload.monsterKey === "string" && payload.monsterKey !== "" && !isUuid(payload.monsterKey)) {
                stale = true;
              }
              const inst = typeof payload.instanceId === "string" ? payload.instanceId : "";
              const instMap = /^m(.+)_z\d+_/.exec(inst)?.[1] ?? "";
              if (instMap !== "" && !isUuid(instMap)) stale = true;
              for (const d of payload.drops ?? []) {
                if (typeof d.goodId === "string" && d.goodId !== "" && !isUuid(d.goodId)) stale = true;
              }
            } catch {
              stale = true;
            }
            if (stale) {
              remove.run(row.id);
              removed += 1;
            }
          }
          if (removed > 0) this.logger.log(`map_monitor_events：删掉 ${removed} 条旧格式事件`);
        }

        // ⑧ 事件日志的 map_id：旧地图编号 → UUID；映射不到（已删地图）置空
        if (this.hasTable("event_logs") && this.hasColumn("event_logs", "map_id")) {
          const mapIds = new Set(this.all<{ map_id: string }>("SELECT map_id FROM maps").map((row) => row.map_id));
          const oldIds = this.all<{ map_id: string }>("SELECT DISTINCT map_id FROM event_logs WHERE map_id <> ''")
            .map((row) => row.map_id)
            .filter((mapId) => !isUuid(mapId));
          if (oldIds.length > 0) {
            const update = this.db.prepare("UPDATE event_logs SET map_id = ? WHERE map_id = ?");
            let rows = 0;
            for (const oldId of oldIds) {
              const next = stableIdOf("maps", oldId);
              const applied = update.run(mapIds.has(next) ? next : "", oldId);
              rows += Number(applied.changes);
            }
            this.logger.log(`event_logs：${rows} 行旧地图编号改写成 UUID / 空串`);
          }
        }

        // ⑨ 配置版本快照：整包 payload 是旧 id 的版本再也回滚不回来（回滚会把旧 id 灌回来），清掉
        if (this.hasTable("config_revisions")) {
          const { changes } = this.execute("DELETE FROM config_revisions");
          if (changes > 0) this.logger.log(`config_revisions：清空 ${changes} 份旧 id 口径的配置快照`);
        }
      });
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  /**
   * 配置域行 id 统一 UUID（2026-12-27 第二批，接着任务域四张表）
   *
   * 范围：配置域里「行 id」是业务编号 / 自增号的表（物品、装备、怪物、技能、状态、特效、称号、
   * 贵族、地图与地图子表、副本、奖池、六道、商城分类与商品）。策略与任务域一致：
   * - 主键值换成 `stableIdOf(域, 旧 id)`（按域派生 → 各台机器迁移结果一致，配置快照不会是假 diff）；
   * - INTEGER 主键表重建为 TEXT 主键（SQLite 的 INTEGER PRIMARY KEY 是 rowid 别名，存不了 UUID 文本）；
   * - 引用列、JSON 列（掉落表 / 礼包 / 任务奖励 / 邮件附件 / 商城 / 角色存档…）按同一份映射改写。
   *
   * 不动的表：自然键（`ranks.level`、`souls.level`、`rebirths.times`、按序号的主键）、单行配置表
   * （`id = 1` 的 CHECK 表）、装备对齐（`slot:外观` 本身就是业务键）。
   * 幂等：id 全是 UUID 的库进来什么都不做。
   */
  /** 幂等补齐 drop_tables.note 列（UUID 改造之后新增的运营注释列） */
  private ensureDropTableNoteColumn(): void {
    if (!this.hasTable("drop_tables") || this.hasColumn("drop_tables", "note")) return;
    this.db.exec(`ALTER TABLE drop_tables ADD COLUMN note TEXT NOT NULL DEFAULT ''`);
  }

  /**
   * 怪物对齐属性按**模型目录**归一（#2400）
   *
   * 对齐（可选中尺寸 / 缩放 / 8 向偏移）是素材事实，不同名称的怪物可以共用同一个
   * `monster/out/<目录>`。此前按怪物 id 存，运营只调了其中一只时，同模型另一只仍是默认值，
   * 游戏里表现为「同一套模型不同怪错位」。这里按 `out` 分组，把组内不一致的行统一成
   * 同一份；代表行优先挑「已经调过」的（非零偏移 / 非 1 缩放 / 每向尺寸 / 选中尺寸与几何不同），
   * 同分取入库序第一条，避免把调好的值冲回默认。幂等：组内已一致时不动任何行。
   */
  private migrateMonsterAlignByOut(): void {
    type AlignRow = {
      _rowid: number;
      out: string;
      content_width: number;
      content_height: number;
      select_width: number;
      select_height: number;
      select_sizes: string;
      scale_x: number;
      scale_y: number;
      positions: string;
    };
    const rows = this.db
      .prepare(
        `SELECT rowid AS _rowid, out, content_width, content_height, select_width, select_height,
                select_sizes, scale_x, scale_y, positions
           FROM monster_presentation
          WHERE out <> ''`,
      )
      .all() as AlignRow[];
    const groups = new Map<string, AlignRow[]>();
    for (const row of rows) {
      const list = groups.get(row.out) ?? [];
      list.push(row);
      groups.set(row.out, list);
    }
    const signature = (row: AlignRow): string =>
      JSON.stringify([row.select_width, row.select_height, row.select_sizes, row.scale_x, row.scale_y, row.positions]);
    const score = (row: AlignRow): number => {
      let points = 0;
      if (row.select_sizes && row.select_sizes !== "[]" && row.select_sizes !== "") points += 4;
      if (Number(row.scale_x) !== 1 || Number(row.scale_y) !== 1) points += 2;
      try {
        const positions = JSON.parse(row.positions || "[]") as Array<{ x?: number; y?: number }>;
        if (positions.some((point) => Number(point.x) !== 0 || Number(point.y) !== 0)) points += 8;
      } catch {
        /* 坏 JSON 按未调过处理 */
      }
      if (Number(row.select_width) !== Number(row.content_width) || Number(row.select_height) !== Number(row.content_height)) points += 1;
      return points;
    };
    const now = Date.now();
    for (const [out, list] of groups) {
      if (list.length < 2) continue;
      const best = [...list].sort((a, b) => score(b) - score(a) || a._rowid - b._rowid)[0];
      const target = signature(best);
      for (const row of list) {
        if (signature(row) === target) continue;
        this.db
          .prepare(
            `UPDATE monster_presentation
                SET select_width = ?, select_height = ?, select_sizes = ?, scale_x = ?, scale_y = ?, positions = ?, updated_at = ?
              WHERE out = ?`,
          )
          .run(best.select_width, best.select_height, best.select_sizes, best.scale_x, best.scale_y, best.positions, now, out);
      }
    }
  }

  /**
   * 存量角色存档的 `onMap` 纠回服务端权威 `mapAt`（#2404，`user_version = 5`）
   *
   * `mapAt` 是服务端唯一接受的进图判据，`onMap` 是客户端加载场景读的那份图。
   * 副本收场只写 `mapAt` 的旧代码会留下「mapAt=青溪村、onMap=激情烤猪(简单)」的脏档：
   * 画面停在副本、回城石报「你已经在青溪村」、客户端按 onMap 重载进副本又被门槛拒回
   * `mapEnterResult(ok=false)`，人彻底卡死。这里以 mapAt 为准一次性对齐，幂等。
   */
  private migrateRoleOnMapToMapAt(): void {
    const rows = this.db.prepare("SELECT id, data FROM roles").all() as Array<{ id: string; data: string }>;
    const update = this.db.prepare("UPDATE roles SET data = ? WHERE id = ?");
    for (const row of rows) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(row.data || "{}") as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof data.mapAt !== "string" || !data.mapAt || data.onMap === data.mapAt) continue;
      data.onMap = data.mapAt;
      update.run(JSON.stringify(data), row.id);
    }
  }

  private migrateRowIdsToUuid(): void {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    /** 商品命名空间：掉落 / 背包 / 商城 / 奖励里的 goodId 指向这几张表任意一张 */
    const goodsTables = [
      "items",
      "drugs",
      "money_items",
      "level_scrolls",
      "return_stones",
      "skill_books",
      "gift_packs",
      "red_packets",
      "fashions",
      "equipments",
      "equipment_variants",
      "monster_cards",
    ];

    /** 行 id 换 UUID 的表（列名 + 派生域；`__goods` = 按商品命名空间解析，用于 mall_goods） */
    const specs: Array<{ table: string; column: string; domain: string }> = [
      ...goodsTables.map((table) => ({ table, column: "id", domain: table })),
      { table: "monsters", column: "id", domain: "monsters" },
      // monster_presentation.id 就是怪物 key（与 monsters.id 同域 → 映射后仍一一对应）
      { table: "monster_presentation", column: "id", domain: "monsters" },
      { table: "drop_tables", column: "id", domain: "drop_tables" },
      { table: "skills", column: "id", domain: "skills" },
      { table: "statuses", column: "id", domain: "statuses" },
      { table: "effects", column: "id", domain: "effects" },
      { table: "titles", column: "id", domain: "titles" },
      { table: "nobles", column: "id", domain: "nobles" },
      { table: "maps", column: "map_id", domain: "maps" },
      { table: "map_npcs", column: "id", domain: "map_npcs" },
      { table: "map_collisions", column: "id", domain: "map_collisions" },
      { table: "map_spawn_areas", column: "id", domain: "map_spawn_areas" },
      { table: "map_teleports", column: "id", domain: "map_teleports" },
      { table: "teleports", column: "id", domain: "teleports" },
      { table: "world_map_edges", column: "id", domain: "world_map_edges" },
      { table: "dungeons", column: "id", domain: "dungeons" },
      { table: "activity_entries", column: "id", domain: "activity_entries" },
      { table: "lottery_pools", column: "id", domain: "lottery_pools" },
      { table: "samsara_paths", column: "id", domain: "samsara_paths" },
      { table: "mall_categories", column: "id", domain: "mall_categories" },
      { table: "mall_goods", column: "id", domain: "__goods" },
    ];

    const domainMaps = new Map<string, Map<string, string>>();
    const goodsMap = new Map<string, string>();

    /** 剥掉建表 SQL 里的注释（列定义前的 `--` 或块注释会挡住下面的主键正则；注释对重建没有意义） */
    const stripSqlComments = (input: string): string => {
      let out = "";
      let i = 0;
      let quote: string | null = null;
      while (i < input.length) {
        const ch = input[i];
        const next = input[i + 1];
        if (quote) {
          out += ch;
          if (ch === quote) {
            if (next === quote) {
              out += next;
              i += 2;
              continue;
            }
            quote = null;
          }
          i += 1;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          out += ch;
          i += 1;
          continue;
        }
        if (ch === "-" && next === "-") {
          while (i < input.length && input[i] !== "\n") i += 1;
          continue;
        }
        if (ch === "/" && next === "*") {
          i += 2;
          while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i += 1;
          i += 2;
          out += " ";
          continue;
        }
        out += ch;
        i += 1;
      }
      return out;
    };

    /** 重建 INTEGER 主键表为 TEXT 主键，同时把 id 值换成映射后的 UUID */
    const rebuildTable = (table: string, column: string, map: Map<string, string>): void => {
      const rawSchema = this.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        [table],
      )?.sql;
      if (!rawSchema) return;
      const schema = stripSqlComments(rawSchema);
      const nextSchema = schema.replace(
        new RegExp(`([(,]\\s*"?${column}"?\\s+)INTEGER PRIMARY KEY(?: AUTOINCREMENT)?`, "i"),
        "$1TEXT PRIMARY KEY",
      );
      if (nextSchema === schema) {
        // 没匹配到（理论上不该发生）：退回普通 UPDATE，至少把值换掉
        const update = this.db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${column}" = ?`);
        for (const [oldId, nextId] of map) update.run(nextId, oldId);
        return;
      }
      const indexSqls = this.all<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
        [table],
      ).map((row) => row.sql);
      const columns = this.all<{ name: string }>(`PRAGMA table_info("${table}")`).map((c) => c.name);
      const rows = this.all<Record<string, unknown>>(`SELECT * FROM "${table}"`);
      this.db.exec(`DROP TABLE "${table}"`);
      this.db.exec(nextSchema);
      if (rows.length > 0) {
        const insert = this.db.prepare(
          `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${columns
            .map(() => "?")
            .join(", ")})`,
        );
        for (const row of rows) {
          const oldId = String(row[column] ?? "");
          const nextId = map.get(oldId) ?? oldId;
          insert.run(...columns.map((name) => (name === column ? nextId : (row[name] as SqlParam))));
        }
      }
      for (const sql of indexSqls) this.db.exec(sql);
    };

    this.db.exec("PRAGMA foreign_keys = OFF;");
    try {
      this.transaction(() => {
        // 地图资源目录（src_map_id）保留旧 TMX 目录名：空 = 原先用自身 map_id 当目录 → 先填上再换 id
        if (this.hasTable("maps") && this.hasColumn("maps", "src_map_id")) {
          this.db.exec("UPDATE maps SET src_map_id = map_id WHERE src_map_id = ''");
        }

        for (const spec of specs) {
          if (!this.hasTable(spec.table) || !this.hasColumn(spec.table, spec.column)) continue;
          const info = this.all<{ name: string; type: string }>(`PRAGMA table_info("${spec.table}")`).find(
            (c) => c.name === spec.column,
          );
          const rows = this.all<Record<string, unknown>>(`SELECT "${spec.column}" AS id FROM "${spec.table}"`);
          const map = new Map<string, string>();
          for (const row of rows) {
            const oldId = String(row.id ?? "");
            if (!oldId || uuidPattern.test(oldId)) continue;
            if (spec.domain === "__goods") {
              map.set(oldId, goodsMap.get(oldId) ?? stableIdOf("mall_goods", oldId));
            } else {
              map.set(oldId, stableIdOf(spec.domain, oldId));
            }
          }
          // 掉落表：主键换成 UUID 之前，先把旧表名留在 note 里（管理端靠注释认出这张表原本的用途）
          if (spec.table === "drop_tables" && map.size > 0 && this.hasColumn("drop_tables", "note")) {
            const fillNote = this.db.prepare(
              `UPDATE drop_tables SET note = ? WHERE "${spec.column}" = ? AND note = ''`,
            );
            for (const [oldId] of map) fillNote.run(oldId, oldId);
          }
          if ((info?.type ?? "").toUpperCase() === "TEXT") {
            if (map.size > 0) {
              const update = this.db.prepare(`UPDATE "${spec.table}" SET "${spec.column}" = ? WHERE "${spec.column}" = ?`);
              for (const [oldId, nextId] of map) update.run(nextId, oldId);
            }
          } else {
            rebuildTable(spec.table, spec.column, map);
          }
          if (spec.domain === "__goods") {
            for (const [oldId, nextId] of map) goodsMap.set(oldId, nextId);
          } else {
            const target = domainMaps.get(spec.domain) ?? new Map<string, string>();
            for (const [oldId, nextId] of map) target.set(oldId, nextId);
            domainMaps.set(spec.domain, target);
            // 商品命名空间（goods）：所有商品表（items / equipments / fashions / monster_cards …）
            // 的旧 id 都要并进 goodsMap —— 引用方（抽奖 / 商城 / 掉落 / 礼包 / 存档背包）只认这一个域。
            // 早先只把 mall_goods 自己的映射塞进 goodsMap，导致这些引用全体没改写、商城主键也错成
            // stableIdOf("mall_goods", 旧id)，各页面显示一团糟。
            if (goodsTables.includes(spec.table)) {
              for (const [oldId, nextId] of map) goodsMap.set(oldId, nextId);
            }
          }
          if (map.size > 0) this.logger.log(`表 ${spec.table}：行 id 统一为 UUID（${map.size} 行）`);
        }
        if (goodsMap.size > 0) domainMaps.set("goods", goodsMap);

        // 引用列：旧 id → 新 UUID
        const refs: Array<{ table: string; column: string; domain: string }> = [
          // 商品命名空间
          { table: "lottery_items", column: "good_id", domain: "goods" },
          { table: "samsara_costs", column: "good_id", domain: "goods" },
          { table: "mall_sales", column: "good_id", domain: "goods" },
          { table: "mall_lifetime_sales", column: "good_id", domain: "goods" },
          { table: "mall_stock", column: "good_id", domain: "goods" },
          { table: "drop_records", column: "good_id", domain: "goods" },
          { table: "world_drops", column: "good_id", domain: "goods" },
          // 怪物
          { table: "monster_drops", column: "monster_key", domain: "monsters" },
          { table: "monster_skills", column: "monster_key", domain: "monsters" },
          { table: "monster_cards", column: "monster_id", domain: "monsters" },
          { table: "map_spawn_areas", column: "monster_key", domain: "monsters" },
          { table: "world_monsters", column: "monster_key", domain: "monsters" },
          { table: "world_drops", column: "monster_key", domain: "monsters" },
          { table: "drop_records", column: "monster_key", domain: "monsters" },
          // 技能 / 状态 / 特效
          { table: "skills", column: "status_id", domain: "statuses" },
          { table: "skills", column: "effect_id", domain: "effects" },
          { table: "skills", column: "target_effect_id", domain: "effects" },
          { table: "statuses", column: "effect_id", domain: "effects" },
          { table: "skill_books", column: "skill_id", domain: "skills" },
          { table: "monster_skills", column: "skill_id", domain: "skills" },
          { table: "nobles", column: "title_id", domain: "titles" },
          { table: "achievements", column: "reward_title_id", domain: "titles" },
          { table: "nobles", column: "effect_id", domain: "effects" },
          // 掉落表
          { table: "monster_drops", column: "table_id", domain: "drop_tables" },
          // 怪物卡
          { table: "monster_card_stars", column: "card_id", domain: "monster_cards" },
          { table: "role_cards", column: "card_id", domain: "monster_cards" },
          // 地图
          { table: "map_spawn_areas", column: "map_id", domain: "maps" },
          { table: "map_collisions", column: "map_id", domain: "maps" },
          { table: "map_npcs", column: "map_id", domain: "maps" },
          { table: "map_rules", column: "map_id", domain: "maps" },
          { table: "map_teleports", column: "map_id", domain: "maps" },
          { table: "map_teleports", column: "to_map_id", domain: "maps" },
          { table: "map_teleports", column: "teleport_id", domain: "teleports" },
          { table: "world_map_nodes", column: "map_id", domain: "maps" },
          { table: "world_map_edges", column: "from_map_id", domain: "maps" },
          { table: "world_map_edges", column: "to_map_id", domain: "maps" },
          { table: "dungeons", column: "map_id", domain: "maps" },
          { table: "dungeons", column: "origin_map_id", domain: "maps" },
          { table: "map_instances", column: "map_id", domain: "maps" },
          { table: "map_instances", column: "origin_map_id", domain: "maps" },
          { table: "map_instances", column: "dungeon_id", domain: "dungeons" },
          { table: "map_monitor_events", column: "map_id", domain: "maps" },
          { table: "map_monitor_state", column: "map_id", domain: "maps" },
          { table: "world_monsters", column: "map_id", domain: "maps" },
          { table: "world_monsters", column: "area_id", domain: "map_spawn_areas" },
          { table: "world_drops", column: "map_id", domain: "maps" },
          { table: "drop_records", column: "map_id", domain: "maps" },
          { table: "drop_clear_requests", column: "map_id", domain: "maps" },
          { table: "world_reload_requests", column: "map_id", domain: "maps" },
          { table: "dungeon_daily", column: "dungeon_id", domain: "dungeons" },
          { table: "return_stones", column: "target_map_id", domain: "maps" },
          { table: "role_positions", column: "map_id", domain: "maps" },
          // 奖池 / 轮回 / 商城
          { table: "lottery_items", column: "pool_id", domain: "lottery_pools" },
          { table: "lottery_daily", column: "pool_id", domain: "lottery_pools" },
          { table: "samsara_costs", column: "path_id", domain: "samsara_paths" },
          { table: "mall_goods", column: "category_id", domain: "mall_categories" },
          // 装备变体
          { table: "equipment_variants", column: "base_id", domain: "equipments" },
        ];
        for (const ref of refs) {
          if (!this.hasTable(ref.table) || !this.hasColumn(ref.table, ref.column)) continue;
          const map = ref.domain === "goods" ? goodsMap : domainMaps.get(ref.domain);
          if (!map || map.size === 0) continue;
          const update = this.db.prepare(`UPDATE "${ref.table}" SET "${ref.column}" = ? WHERE "${ref.column}" = ?`);
          for (const [oldId, nextId] of map) {
            if (oldId !== nextId) update.run(nextId, oldId);
          }
        }

        // 引用列的空值哨兵收口：旧库存的是数字 0（INTEGER 列时代），新口径是空串 ——
        // 一律收成 ''，免得 `= ''` / `<> ''` 的判据在混着两种哨兵的库上翻车
        for (const ref of [
          { table: "skills", column: "effect_id" },
          { table: "skills", column: "target_effect_id" },
          { table: "statuses", column: "effect_id" },
          { table: "nobles", column: "title_id" },
          { table: "nobles", column: "effect_id" },
          { table: "map_instances", column: "dungeon_id" },
        ]) {
          if (!this.hasTable(ref.table) || !this.hasColumn(ref.table, ref.column)) continue;
          this.run(
            `UPDATE "${ref.table}" SET "${ref.column}" = '' WHERE "${ref.column}" = 0 OR "${ref.column}" = '0'`,
          );
        }

        // icon_display.ref_id 按 kind 分域（effect → effects / title → titles）
        if (this.hasTable("icon_display") && this.hasColumn("icon_display", "ref_id")) {
          for (const [kind, domain] of [
            ["effect", "effects"],
            ["title", "titles"],
          ] as const) {
            const map = domainMaps.get(domain);
            if (!map) continue;
            const update = this.db.prepare("UPDATE icon_display SET ref_id = ? WHERE ref_id = ? AND kind = ?");
            for (const [oldId, nextId] of map) {
              if (oldId !== nextId) update.run(nextId, oldId, kind);
            }
          }
        }

        // —— JSON 列：按列/字段语义改写（不做全局盲换，短 id 会误伤）——
        const remap = (domain: string, value: unknown): unknown => {
          if (typeof value !== "string") return value;
          const map = domainMaps.get(domain);
          return map?.get(value) ?? value;
        };
        const remapGoods = (value: unknown): unknown => remap("goods", value);
        const walkJson = (table: string, column: string, transform: (value: unknown) => unknown): void => {
          if (!this.hasTable(table) || !this.hasColumn(table, column)) return;
          const rows = this.all<{ rid: number; text: string }>(
            `SELECT rowid AS rid, "${column}" AS text FROM "${table}" WHERE typeof("${column}") = 'text' AND ("${column}" LIKE '[%' OR "${column}" LIKE '{%')`,
          );
          const update = this.db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE rowid = ?`);
          for (const row of rows) {
            let parsed: unknown;
            try {
              parsed = JSON.parse(row.text);
            } catch {
              continue;
            }
            const before = JSON.stringify(parsed);
            const after = transform(parsed);
            const text = JSON.stringify(after === undefined ? parsed : after);
            if (text !== before) update.run(text, row.rid);
          }
        };
        /** `[{ goodId, count }]` 形状的奖励/附件列表 */
        const remapGoodList = (value: unknown): unknown => {
          if (!Array.isArray(value)) return value;
          for (const entry of value) {
            if (entry && typeof entry === "object") {
              const record = entry as Record<string, unknown>;
              if (typeof record.goodId === "string") record.goodId = remapGoods(record.goodId);
            }
          }
          return value;
        };
        /** `[{ kind, id, count }]` 形状的消耗列表（通用 goods 空间） */
        const remapCostList = (value: unknown): unknown => {
          if (!Array.isArray(value)) return value;
          for (const entry of value) {
            if (entry && typeof entry === "object") {
              const record = entry as Record<string, unknown>;
              if (typeof record.id === "string") record.id = remapGoods(record.id);
            }
          }
          return value;
        };
        /** 掉落表条目 `[{ kind, goodId, weight }]` */
        const remapDropEntries = (value: unknown): unknown => {
          if (!Array.isArray(value)) return value;
          for (const entry of value) {
            if (entry && typeof entry === "object") {
              const record = entry as Record<string, unknown>;
              if (typeof record.goodId === "string") record.goodId = remapGoods(record.goodId);
            }
          }
          return value;
        };

        walkJson("gift_packs", "items", remapGoodList);
        walkJson("drop_tables", "entries", remapDropEntries);
        walkJson("monster_drops", "entries", remapDropEntries);
        walkJson("quests", "reward_items", remapGoodList);
        walkJson("achievements", "reward_items", remapGoodList);
        walkJson("role_mails", "attachments", remapGoodList);
        walkJson("role_create_mails", "items", remapGoodList);
        walkJson("mail_broadcasts", "attachments", remapGoodList);
        walkJson("ranks", "costs", remapCostList);
        walkJson("souls", "costs", remapCostList);
        walkJson("titles", "costs", remapCostList);
        walkJson("rebirths", "costs", remapCostList);
        walkJson("nobles", "status_ids", (value) => {
          if (!Array.isArray(value)) return value;
          return value.map((id) => remap("statuses", id));
        });
        walkJson("dungeons", "clear_conditions", (value) => {
          if (!Array.isArray(value)) return value;
          for (const entry of value) {
            if (entry && typeof entry === "object") {
              const record = entry as Record<string, unknown>;
              if (typeof record.monsterKey === "string") record.monsterKey = remap("monsters", record.monsterKey);
            }
          }
          return value;
        });
        walkJson("dungeons", "clear_rewards", (value) => {
          if (!value || typeof value !== "object") return value;
          const record = value as Record<string, unknown>;
          if (record.items !== undefined) record.items = remapGoodList(record.items);
          return value;
        });

        // 目标列的引用按「类型」区分（同一列复用：kill → 怪物 / collect → 物品；quest → 任务）
        if (this.hasTable("quests") && this.hasColumn("quests", "objective_type")) {
          const killMap = domainMaps.get("monsters");
          const goodMap = goodsMap;
          if (killMap) {
            const update = this.db.prepare("UPDATE quests SET objective_target = ? WHERE objective_type = 'kill' AND objective_target = ?");
            for (const [oldId, nextId] of killMap) if (oldId !== nextId) update.run(nextId, oldId);
          }
          if (goodMap.size > 0) {
            const update = this.db.prepare("UPDATE quests SET objective_target = ? WHERE objective_type = 'collect' AND objective_target = ?");
            for (const [oldId, nextId] of goodMap) if (oldId !== nextId) update.run(nextId, oldId);
          }
        }
        if (this.hasTable("achievements") && this.hasColumn("achievements", "condition_type")) {
          for (const [type, domain] of [
            ["kill", "monsters"],
            ["collect", "goods"],
            ["quest", "quests"],
          ] as const) {
            const map = domainMaps.get(domain);
            if (!map) continue;
            const update = this.db.prepare("UPDATE achievements SET condition_target = ? WHERE condition_type = ? AND condition_target = ?");
            for (const [oldId, nextId] of map) if (oldId !== nextId) update.run(nextId, oldId, type);
          }
        }

        // 角色存档（roles.data）：背包 / 仓库 / 装备 / 技能 / 快捷键 / 时装 / 地图 / 称号 / 贵族 / 怪物来源
        this.migrateRoleDataRefs(domainMaps, goodsMap);
      });
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  /** roles.data 里引用旧配置 id 的字段改写（`migrateRowIdsToUuid` 的一部分） */
  private migrateRoleDataRefs(domainMaps: Map<string, Map<string, string>>, goodsMap: Map<string, string>): void {
    if (!this.hasTable("roles") || !this.hasColumn("roles", "data")) return;
    const at = (domain: string, value: unknown): unknown => {
      if (typeof value !== "string" && typeof value !== "number") return value;
      return domainMaps.get(domain)?.get(String(value)) ?? value;
    };
    const atGoods = (value: unknown): unknown => {
      if (typeof value !== "string") return value;
      return goodsMap.get(value) ?? value;
    };
    const remapCell = (cell: unknown): unknown => {
      if (!cell || typeof cell !== "object") return cell;
      const record = cell as Record<string, unknown>;
      if (record.id !== undefined) record.id = atGoods(record.id);
      if (record.from && typeof record.from === "object") {
        const from = record.from as Record<string, unknown>;
        if (from.monster !== undefined) from.monster = at("monsters", from.monster);
      }
      return record;
    };
    const rows = this.all<{ rid: number; data: string }>("SELECT rowid AS rid, data FROM roles WHERE json_valid(data) = 1");
    const update = this.db.prepare("UPDATE roles SET data = ? WHERE rowid = ?");
    let touched = 0;
    for (const row of rows) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(row.data) as Record<string, unknown>;
      } catch {
        continue;
      }
      const before = JSON.stringify(data);
      // 装备（槽位 → 单元）
      if (data.equipments && typeof data.equipments === "object") {
        for (const slot of Object.keys(data.equipments as Record<string, unknown>)) {
          const cell = (data.equipments as Record<string, unknown>)[slot];
          if (cell && typeof cell === "object") remapCell(cell);
        }
      }
      // 背包 / 仓库（页 → 格）
      for (const key of ["bag", "warehouse"] as const) {
        const pages = data[key];
        if (!Array.isArray(pages)) continue;
        for (const page of pages) {
          if (!Array.isArray(page)) continue;
          for (let i = 0; i < page.length; i += 1) page[i] = remapCell(page[i]);
        }
      }
      // 技能（技能 id → 等级）
      if (data.skills && typeof data.skills === "object" && !Array.isArray(data.skills)) {
        const nextSkills: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(data.skills as Record<string, unknown>)) {
          const mapped = at("skills", key);
          nextSkills[typeof mapped === "string" ? mapped : key] = value;
        }
        data.skills = nextSkills;
      }
      // 快捷键（skillId）
      if (Array.isArray(data.shortcutKeys)) {
        for (const entry of data.shortcutKeys) {
          if (entry && typeof entry === "object") {
            const record = entry as Record<string, unknown>;
            if (typeof record.skillId === "string" && record.skillId) record.skillId = at("skills", record.skillId);
          }
        }
      }
      // 时装
      if (data.fashionCloth !== undefined && data.fashionCloth !== null) data.fashionCloth = at("fashions", data.fashionCloth);
      if (Array.isArray(data.fashionsOwned)) data.fashionsOwned = data.fashionsOwned.map((id) => at("fashions", id));
      // 地图
      if (typeof data.onMap === "string") data.onMap = at("maps", data.onMap);
      if (typeof data.mapAt === "string") data.mapAt = at("maps", data.mapAt);
      if (data.lastPosition && typeof data.lastPosition === "object") {
        const last = data.lastPosition as Record<string, unknown>;
        if (typeof last.mapId === "string") last.mapId = at("maps", last.mapId);
      }
      // 称号（数字序号 → UUID 字符串）
      for (const key of ["title", "titleWorn", "titleEffective"] as const) {
        if (data[key] === undefined || data[key] === null) continue;
        const mapped = at("titles", data[key]);
        if (typeof mapped === "string") data[key] = mapped;
      }
      // nobleTitles 存的是「贵族各档配的称号 id」（titles 域，不是 nobles 行 id）
      if (Array.isArray(data.nobleTitles)) data.nobleTitles = data.nobleTitles.map((id) => at("titles", id));
      // achievementTitles 是「领取成就获得的称号 id」（titles 域）
      if (Array.isArray(data.achievementTitles)) data.achievementTitles = data.achievementTitles.map((id) => at("titles", id));
      if (data.nobleEffect && typeof data.nobleEffect === "object") {
        const effect = data.nobleEffect as Record<string, unknown>;
        if (effect.id !== undefined) effect.id = at("effects", effect.id);
      }
      const after = JSON.stringify(data);
      if (after !== before) {
        update.run(after, row.rid);
        touched += 1;
      }
    }
    if (touched > 0) this.logger.log(`角色存档 roles.data：配置 id 已改写为 UUID（${touched} 行）`);
  }

  /** 给已有表补一列（列已存在则不动；SQLite 的 ADD COLUMN 带 NOT NULL 必须有默认值） */
  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    if (columns.some((item) => item.name === column)) return;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    this.logger.log(`表 ${table} 补列：${column}`);
  }

  /** 这张表在不在（迁移要「表存在才处理」时用；比 `SELECT` 一条空表便宜也更直白） */
  private hasTable(table: string): boolean {
    return this.count("SELECT COUNT(1) AS total FROM sqlite_master WHERE type = 'table' AND name = ?", [table]) > 0;
  }

  /** 这张表有没有这一列（与 `ensureColumn` 同一口径的只读版） */
  private hasColumn(table: string, column: string): boolean {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    return columns.some((item) => item.name === column);
  }

  /**
   * 删掉一张表上已经没有消费方的列（只在列还在时动作）
   *
   * 为什么需要它：配置快照是 `SELECT *` 导出的 —— 表里留着一列没人读的字段，
   * 它就会一直出现在配置快照里，下一个人会以为那还是个旋钮。
   */
  private dropColumnIfExists(table: string, column: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    if (!columns.some((item) => item.name === column)) return;
    this.db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    this.logger.log(`表 ${table} 删列：${column}（已无消费方）`);
  }

  /** 给已有表改列名（新列名已存在则不动；货币统一命名 #843、#844 的存量迁移用） */
  private renameColumnIfExists(table: string, from: string, to: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    if (!columns.some((item) => item.name === from) || columns.some((item) => item.name === to)) return;
    this.db.exec(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`);
    this.logger.log(`表 ${table} 改列名：${from} → ${to}`);
  }

  /** 执行写语句（无返回） */
  run(sql: string, params: SqlParam[] = []): void {
    this.db.prepare(sql).run(...params);
  }

  /** 执行写语句并返回影响行数（用于判断是否存在） */
  execute(sql: string, params: SqlParam[] = []): { changes: number } {
    const result = this.db.prepare(sql).run(...params);
    return { changes: Number(result.changes) };
  }

  /** 执行插入语句并返回自增主键（zones 这类自增 id 表用；TEXT 主键的表用不到它） */
  insertReturningId(sql: string, params: SqlParam[] = []): number {
    const result = this.db.prepare(sql).run(...params);
    return Number(result.lastInsertRowid);
  }

  /** 取一行（无结果返回 undefined） */
  get<T>(sql: string, params: SqlParam[] = []): T | undefined {
    const row = this.db.prepare(sql).get(...params);
    // node:sqlite 返回 null 原型对象，转成普通对象免得下游（如 JSON 序列化、展开）踩坑
    return row ? ({ ...row } as unknown as T) : undefined;
  }

  /** 取多行 */
  all<T>(sql: string, params: SqlParam[] = []): T[] {
    return (this.db.prepare(sql).all(...params) as unknown as Record<string, unknown>[]).map((row) => ({ ...row }) as unknown as T);
  }

  /** 取单个数值（COUNT 之类） */
  count(sql: string, params: SqlParam[] = []): number {
    const row = this.get<Record<string, number>>(sql, params);
    if (!row) return 0;
    const value = Object.values(row)[0];
    return Number(value ?? 0);
  }

  /**
   * 事务（回调内抛异常会整体回滚）
   *
   * **可重入**（#868）：已经在事务里再调一次不会发第二个 `BEGIN` —— SQLite 对嵌套 BEGIN
   * 直接报 `cannot start a transaction within a transaction`，而调用方往往把这个异常
   * 当「日志写失败」warn 吞掉，结果就是**静默丢数据**（`EventLogService.recordMany`
   * 内部自己包了一层事务，行数 > 1 时走的就是那条路；e2e-event-log 抓到过
   * 「邮件附件另记 gain」四条全空）。现在内层并入外层：回滚只有一个，由最外层决定。
   *
   * 需要「内层失败但外层继续」请用 `SAVEPOINT`，这里刻意不做 —— 现有调用方都不需要，
   * 加了反而让人以为内层能单独回滚。
   */
  transaction<T>(work: () => T): T {
    if (this.txDepth > 0) return work();
    this.db.exec("BEGIN");
    this.txDepth += 1;
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.txDepth -= 1;
    }
  }
}
