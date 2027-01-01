#!/usr/bin/env node
/**
 * 配置表 / 运行时表的**唯一分类处**
 *
 * ===========================================================================
 * 这张清单决定「哪些数据能跟着 git 走」
 * ===========================================================================
 * 多人协作各自跑本地服务端时，配置（物品 / 怪物 / 掉落 / 技能…）要能对齐，而
 * 账号、角色存档、审计日志绝不能进仓库（`olua` 是 PUBLIC 仓库，里面有 scrypt 密码
 * 哈希、邮箱、登录 IP）。这两类数据现在混在**同一个 SQLite 文件**里，所以「导出哪些表」
 * 必须有一份显式清单 —— 靠「表名前缀」或「猜」都会漏。
 *
 * ## 判据
 *
 * **配置表** = 「管理端能改、改完要下发给客户端或参与结算」的表。三条都算：
 * 1. 进 `GET /game-config` 快照的（物品 / 怪物 / 技能 / 称号 / 地图 …）；
 * 2. 不进快照但服务端现算要用的（`growth_scalars` 标量、`monster_skills`、
 *    `map_spawn_areas` 刷怪区）；
 * 3. 走独立接口下发的外观几何（`equip_aligns` / `equip_in_aligns`）。
 *
 * **运行时表** = 一行代表「某个玩家 / 某台服务器此刻的状态」：账号、角色、公会成员、
 * 队伍、邮件队列、审计、世界怪物实例、区服、公告。这些换个机器本来就该不一样。
 *
 * ## 为什么强制「每张表都必须归类」
 *
 * 新加一张表时最容易犯的错是**忘了分类**。忘了的后果分两种，都很隐蔽：
 * - 配置表漏了 → 别人同步过来少一张，页面上显示「一个都没有」，看起来像数据没配；
 * - 运行时表误加 → 账号 hash 跟着 git 走，**发出去就收不回来**。
 *
 * 所以 `assertAllClassified()` 在导出时对实际库表做一次全量比对：库里每张表都必须在
 * 两个清单之一（`sqlite_%` 系统表除外），多一张就当场报错并指名道姓。这比「按清单
 * 挨个导、导完不管」强 —— 后者永远绿。
 */
"use strict";

/**
 * 配置表（会写进同步文件）
 *
 * 按字母序：导出文件里的节顺序就是这份顺序，加表时插到正确位置即可，不会因为
 * 「谁先谁后」产生无意义的 diff。
 */
const CONFIG_TABLES = Object.freeze([
  "achievements",
  // 客户端活动入口（名称 + 固定 key + 启停）：按钮显隐与活动弹窗的权威来源，跟 git 走
  "activity_entries",
  // 物品获取播报模板（管理端公告模块按途径配置；跟 git 走，导入后各机器播报文案一致）
  "announcement_templates",
  "audio_settings",
  // 卡片数量升级门槛（#2152）：全服统一配置，跟 git 走
  "card_level_thresholds",
  "combat_weights",
  "drop_tables",
  "drugs",
  // 副本配置（后台「副本配置」页）：一行 = 一个副本定义（底图 / 模式 / 时限 / 次数 / 通关要求与奖励）。
  // 配置表 —— 运营配好的副本列表要跟着 git 走，各机器一致；引用 maps / monsters / 物品只在保存时校验
  "dungeons",
  "equip_aligns",
  "equip_in_aligns",
  "equipment_appearance",
  "equipment_meta",
  "equipment_slots",
  "equipment_variants",
  "equipments",
  // 兑换比例（#1798）：全服单行设置项 `1 元 = N 绑定元宝`。配置表 —— 各机器必须一致，
  // 否则同一张红包在 A 机器到账 100、B 机器到账 200。
  "exchange_rates",
  "fashions",
  // 礼包（#2170）：一行 = 一个礼包，内容是物品 id × 数量。配置表 —— 运营维护的清单要跟 git 走
  "gift_packs",
  "growth_scalars",
  "guide_settings",
  // 通用图标展示配置（称号 / 特效在 48×48 槽内的动态静态与对齐）：配置表，运营改完跟 git 走
  "icon_display",
  "items",
  "level_scrolls",
  "mall_categories",
  "mall_goods",
  "map_collisions",
  "map_npcs",
  // 地图玩法规则（#809）：一行 = 一张图的规则覆盖（一行不存在 = 全默认）。
  // **配置表**：运营改的倍率 / 人数上限 / 准入开关要跟着 git 走，各机器一致。
  "map_rules",
  "map_spawn_areas",
  // 地图上的传送点（#1472）：某张图的一处落点 → 目标图与落点坐标。
  // **配置表**：运营摆的位置要跟着 git 走；模板在 `teleports` 表（两张表分开管）
  "map_teleports",
  "maps",
  "money_items",
  // 怪物卡片（#2147）：卡片定义 + 每星合成规则。配置表 —— 运营维护的材料清单 / 属性包
  // 要跟着 git 走，各机器一致。规则表引用 cards.id（无外键，删卡时 service 层级联删规则）
  "monster_card_stars",
  "monster_cards",
  "monster_drops",
  "monster_presentation",
  "monster_skills",
  "monsters",
  // 贵族等级（#1798）：一行 = 一档，status_ids 只是状态 id 的 JSON 清单（无外键），
  // 所以排在 statuses 之前导出也不影响导入。配置表 —— 阈值与状态挂法要跟着 git 走。
  "nobles",
  "npcs",
  "quests",
  // 任务链（#2183）：链与节点的编排（谁连谁、什么顺序）要跟着配置快照走，
  // 各机器缺行会让「进游戏自动接到哪一环」不一致。节点只引用 quest_id，不复制任务内容。
  "quest_chains",
  "quest_chain_nodes",
  "ranks",
  // 转生（#1781）：一行 = 一转（门槛 / 倍率）。**配置表**：运营可增删改，
  // 各机器必须一致 —— 门槛偏了，玩家的累计等级与能进的图就全错
  "rebirths",
  // 红包（#1798）：独立道具品类，额度与堆叠上限要跟着 git 走。引用 exchange_rates 的口径
  // 但不在行上存外键，只是使用现读那张单行表
  "red_packets",
  // 回城石（#1780）：一颗石头 = 一张目标安全地图。配置表 —— 运营开的石头要跟着 git 走；
  // 引用 maps（目标图），所以排在 maps 后面导出
  "return_stones",
  // 抽奖（#1818）：奖池与奖品清单。配置表 —— 消耗 / 限抽 / 权重是玩家面板上的数字，
  // 各机器必须一致；物品只存 good_id（引用物品总表，无外键），导出排序不受影响
  "lottery_pools",
  "lottery_items",
  // 建号欢迎邮件（单行配置）：新角色创建后自动投递的收件箱消息，运营改完要跟 git 走
  "role_create_mails",
  "role_level_curves",
  "runtime_params",
  // 六道轮回（#2148）：一道一行的固定加成 + 晋升下一道的材料，两张都是运营可增删改的配置表，
  // 要跟着 git 走（各机器缺行会让玩家看到的六道链不一样）。
  "samsara_costs",
  "samsara_paths",
  // 技能特效库（#1656）：一条记录 = 一套特效 + 类别 + 8 方向偏移。运营调的挂点要跟着 git 走；
  // 技能行按五个槽位引用它，所以它必须排在 skills 前面导出（导入时技能引用才查得到记录）
  "effects",
  // 技能书（#2164）：运营自建的书 → 技能映射，跟着配置快照走；排在 skills 后也只是导出顺序
  "skill_books",
  "skills",
  "souls",
  // 动作速度与走跑移动速度（#2391）：全服单行兜底默认。配置表 —— 各机器必须一致，
  // 否则同一套技能在 A 机器 0.25s 打完、B 机器 0.5s，走跑速度也对不上
  "speed_settings",
  "statuses",
  // 传送点（#1434）：表演配置 —— 运营维护的行要跟着 git 走（所在图 / 目标图都引用 maps）
  "teleports",
  // 世界地图（#1470）：画布节点摆位与连线 —— 运营维护的行要跟着 git 走（节点引用 maps）
  "world_map_edges",
  "world_map_nodes",
  "titles",
  "ui_effects",
]);

/**
 * 运行时表（绝不写进同步文件）
 *
 * 分组只是为了读起来清楚，导出时按字母序处理：
 * - 身份：accounts / admins / audit_logs / announcements（+ announcement_playbacks 播放指令流水，#1955）
 * - 存档：roles / role_* / quest_progress
 * - 社交：guilds / guild_members / guild_applications / parties / party_members
 * - 投递：mail_queue
 * - 监控投影：map_monitor_state / map_monitor_events（#665 实时地图监控，重启丢也无所谓）
 * - 世界：world_monsters / world_meta / zones
 * - 状态：role_status（#822，在线角色身上生效中的状态；配置侧是 `statuses`）
 * - 商城计数：mall_sales / mall_stock / mall_lifetime_sales（#846 每日限购次数与全服已售件数；终生限购按角色累计件数跨天不清；配置侧是 `mall_goods` 的列）
 */
const RUNTIME_TABLES = Object.freeze([
  "accounts",
  "admins",
  "announcements",
  "audit_logs",
  // 玩家行为流水（#886）：纯运行时，绝不进同步文件（几万行玩家流水混进配置 diff 会让导出不可读）
  "event_logs",
  "config_meta",
  // 配置版本链（#881 / #882）：版本计数器与回滚历史 —— 每台机器各写各的，绝不进同步文件
  // （进了文件就变成「别人的版本号盖掉我的」，而且 payload 里装着整份配置，文件会翻几倍）
  "config_revisions",
  "config_version",
  "guild_applications",
  "guild_members",
  "guilds",
  // 跑马灯播放指令流水（#1955）：append-only，一条 = 客户端滚一遍 —— 「这台机器什么时候播过」
  // 是运行时状态，进同步文件等于把播放历史盖到别的机器上
  "announcement_playbacks",
  "mail_queue",
  // 商城计数（#846）：配置只有 daily_limit / stock，「今天买了几个 / 全服卖了几件」是运行时状态 ——
  // 写进同步文件就等于「别人机器上的销量盖掉我的」，而这个数本来就该各机器不同
  "mall_sales",
  "mall_stock",
  // 终生限购计数（按角色 × 商品累计，跨天不清、不进同步文件；配置侧是 mall_goods.lifetime_limit）
  "mall_lifetime_sales",
  // 抽奖限抽计数（#1818）：「今天抽了几次」是运行时状态（配置侧是 lottery_pools.daily_limit），
  // 写进同步文件就等于「别人机器上的抽奖次数盖掉我的」
  "lottery_daily",
  // 运营群发批次（#438）：一批一行 = 「谁在什么时候发给了谁」的运行时记录，
  // 跟着 git 走会把 A 机器的发送历史盖到 B 机器上（且 role_mails 那些行并不会一起过去）
  "mail_broadcasts",
  "map_monitor_events",
  "map_monitor_state",
  // 掉落的地面投影与终态流水（#802）：权威在实时进程内存，表只是跨进程通道与可查历史 ——
  // 投影重启清空、流水按 7 天裁剪，两者都绝不进同步文件（否则「别人的地上有几件」会盖掉我的）
  "world_drops",
  "drop_records",
  // 清空某图地面的跨进程指令（#802 建表、#805 接）：一行一次请求，只增不删
  "drop_clear_requests",
  // 副本登记簿（#1001 第二刀）：管理端开、实时进程守，行里记「还允不允许进、几时收场」——
  // 世界本身在 world_monsters（slot=i<n>），副本不允许从库恢复，所以这张表只是登记，不进同步文件
  "map_instances",
  // 副本每日次数（一个角色一个副本一天一行）：运行时状态，绝不进同步文件
  "dungeon_daily",
  "parties",
  "party_members",
  "quest_progress",
  "role_achievements",
  "role_blocks",
  "role_enemies",
  "role_friends",
  "role_mails",
  "role_reports",
  // 角色位置快照（#862/#863）：实时进程每秒写的「他此刻在哪」，纯运行时投影 ——
  // 进同步文件等于把「别人的机器上谁站在哪」搬过来，而且重启就会重新填满
  "role_positions",
  "role_status",
  "roles",
  // 玩家持有的卡片数量（#2152）：运行时数据，不进配置快照文件
  "role_cards",
  "world_meta",
  "world_monsters",
  // 单图热重载请求（#809）：管理端写 pending、实时进程轮询执行的**跨进程待办** ——
  // 纯运行时（「谁的机器上正在重载哪张图」不该跟着 git 走），重启即作废也无妨。
  "world_reload_requests",
  "zones",
  // 区级世界代际（#961）：合区 / 换图时 bump，实时进程据此只作废那个区的内存房间 ——
  // 纯运行时（「哪台机器上某个区跑到第几代」），跟着 git 走没有意义
  "zone_world_meta",
]);

/** 同步文件的格式标记（导入时校验，防止拿错文件把配置清空） */
const FORMAT_TAG = "-- olua config snapshot v1";

/** 文件里的表清单行（`-- tables: a,b,c`）—— 导入时靠它判断「这份文件是全量的」 */
const TABLES_LINE_PREFIX = "-- tables: ";

/**
 * 文件里的配置版本行（`-- config-version: 42`，#883）
 *
 * 这是**元信息不是内容**：`config-check` / 导入后的逐字节校验都会把它剔掉再比 ——
 * 两台机器的版本计数天然不同（各写各的），拿它比内容会天天误报「快照落后了」。
 * 它只在导入时用一次：文件比目标库旧就拒绝（见 `checkImportVersion`）。
 */
const VERSION_LINE_PREFIX = "-- config-version: ";

/**
 * 校验库里每张表都已归类
 *
 * `options` 只给测试用（注入一份小规模清单，省得在测试里建 63 张表）。
 * **生产路径不传**：全量清单是守点，不能被调用方随手缩小 —— 传了就等于自己关掉检查。
 *
 * @param {string[]} actualTables 库里实际存在的表（sqlite_master，已排除 sqlite_%）
 * @param {{config?: readonly string[], runtime?: readonly string[]}} [options]
 * @returns {{config: string[], runtime: string[]}} 实际命中的两类表
 */
function assertAllClassified(actualTables, options = {}) {
  const configTables = options.config ?? CONFIG_TABLES;
  const runtimeTables = options.runtime ?? RUNTIME_TABLES;
  const actual = new Set(actualTables);
  const known = new Set([...configTables, ...runtimeTables]);

  const unknown = actualTables.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(
      `库里这些表还没归类：${unknown.join(", ")}\n` +
        `  修法：在 server/scripts/lib/config-tables.cjs 里判断它是「配置」还是「运行时」，加进对应清单。\n` +
        `  判据：一行代表某个玩家 / 某台服务器的此刻状态 → 运行时；管理端能改、要下发或参与结算 → 配置。`,
    );
  }

  const missing = configTables.filter((name) => !actual.has(name));
  if (missing.length > 0) {
    throw new Error(
      `库里缺少这些配置表：${missing.join(", ")}\n` +
        `  说明这个文件不是 olua 的库，或者服务端版本比脚本旧（先启动一次服务端建表）。`,
    );
  }

  return {
    config: configTables.filter((name) => actual.has(name)),
    runtime: runtimeTables.filter((name) => actual.has(name)),
  };
}

module.exports = {
  CONFIG_TABLES,
  FORMAT_TAG,
  RUNTIME_TABLES,
  TABLES_LINE_PREFIX,
  VERSION_LINE_PREFIX,
  assertAllClassified,
};
