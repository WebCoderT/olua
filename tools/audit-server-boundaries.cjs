#!/usr/bin/env node
/**
 * 守卫：服务端内部边界（#36）—— 跨模块 import 只能走白名单边，仓储只由 DatabaseModule 装配
 *
 * ===========================================================================
 * 为什么必须有这个
 * ===========================================================================
 * 服务端在一个进程里已经真的持有战斗（realtime）与世界（world），内部边界划错，
 * 下一步「拆进程」(#37) 就要从「挪目录」变成「重写」。边界最容易腐化的方式不是大改，
 * 而是**顺手多加一条跨模块 import**：某次赶时间直接 `import { RoleRepository }`
 * 进了控制器，边界就破了 —— 而这种事 review 里几乎看不出来，因为它能编译、能跑。
 *
 * 所以把边界钉成机器判据：
 *
 *   1. **跨模块边（deny-by-default）**：modules/ 下的一个域要引另一个域，
 *      只能走下面 `ALLOWED_EDGES` 里显式列出的边。加新边 = 改这个白名单 = 有意识的决策；
 *   2. **仓储装配唯一**：8 个仓储只许在 `database.module.ts` 里出现，业务模块的
 *      providers 里再注册一个同名类，会与全局单例并存出第二个实例（mail 曾踩过）；
 *   3. **combat 是纯函数库**：只许引基础层（common / shared / config），不许引任何
 *      modules 与 database —— 它被三端两侧引用，往上引就会造成环。
 *
 * ===========================================================================
 * 判据口径
 * ===========================================================================
 * - 域 = 文件在 `server/src` 下的目录前缀：modules/<name> 各自成域；
 *   common / shared / config / swagger / token / security / main.ts / app.module.ts 是基础层；
 *   database/ 是持久化层（其中 rows.ts 与 sort-specs.ts 是**契约文件**，谁都可以引）。
 * - 相对 import 按文件位置解析成 src 内绝对路径再判域；跳过 `@generated` 文件。
 * - 白名单按「源域 → 目标路径前缀」列，注释里写清楚这条边为什么存在。
 *
 * 输出风格与其他审计一致：违规逐条指名道姓，exit 1。
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "server", "src");

/** 基础层：谁都可以引，它们自己之间互相引也不算跨域 */
const BASE_DIRS = ["common", "shared", "config", "swagger", "token", "security"];

/** 持久化层的契约文件：只含类型与排序白名单，允许被任何域引 */
const PERSIST_CONTRACT_FILES = ["database/rows.ts", "database/sort-specs.ts"];

/**
 * 跨模块边白名单：`源目录/文件 → 允许引用的目标路径前缀`。
 * 一条边一行，注释写清这条边为什么存在；不在这张表里的跨 modules/ 引用一律违规。
 */
const ALLOWED_EDGES = [
  // admin 复用存档域的「数据形状」与校验口径（管理端改的就是这些数据，形状必须同源）
  { from: "modules/admin", to: "modules/auth/dto/", why: "账号 DTO 形状复用" },
  { from: "modules/admin", to: "modules/roles/role-data.util.ts", why: "角色结构校验与文案复用" },
  { from: "modules/admin", to: "modules/roles/dto/", why: "角色 DTO 形状复用" },
  // 管理端改背包 / 装备与玩家共用同一套算子（#836）：元数据认领与叠加上限校验只能有一份，
  // 管理端自己抄一份必然漂移（它漏了 bound 认领，运营一改背包全员绑定件变可交易）
  { from: "modules/admin", to: "modules/roles/role-inventory.ts", why: "背包守恒与元数据认领算子复用（#836）" },
  { from: "modules/admin", to: "modules/roles/role-growth-wear.ts", why: "改 title/soulOfWar 进度后夹取双槽位复用存档域算子（#1406）" },
  { from: "modules/admin", to: "modules/roles/role-authority.ts", why: "血蓝上限夹取与存档域同一把尺（#836）" },
  // 管理端 PATCH 角色后属性与战斗力当场重算（#836）：与玩家侧 applyAuthoritativeAttributes
  // 同一对纯函数（summarize + apply），两处各抄一份必然漂移
  { from: "modules/admin", to: "modules/combat/role-attributes.ts", why: "属性汇总与写回纯函数（#836）" },
  // 审计是横切能力：登录（auth）与管理端（admin）都要写操作日志（经 AuditModule 导出的服务）
  // 公告读「玩家在哪个区」只能问 roles（#963）：`onlineZoneOf` 是「在线角色所在区」的唯一口径，
  // 公告域自己读 accounts / roles 两张表就等于把「区怎么算」抄了第二份（改口径必然漏一处）。
  // 只用一个只读方法，不构成「公告域依赖角色域业务」。
  { from: "modules/announcement", to: "modules/roles/roles.service.ts", why: "公告按区可见性取「当前角色区」（#963）" },
  // 物品获取播报：统一入包算子（roles）落库成功后按途径调用公告域的播报出口，
  // 只入队一条播放指令，不碰 WS；八类模板与手动 / 定时公告共用一套指令表
  { from: "modules/roles", to: "modules/announcement/gain-broadcast.service.ts", why: "统一入包算子按途径触发物品获取播报" },
  { from: "modules/auth", to: "modules/audit/audit.service.ts", why: "登录写审计" },
  { from: "modules/admin", to: "modules/audit/audit.service.ts", why: "管理端写审计" },
  // 玩家行为流水（#886）与审计同理是横切能力：登录（auth）、领取（game-mail）、
  // 进图（realtime）、拾取 / 获得 / 消耗（roles）各在自己的**成功点**写一笔 ——
  // 这条边只有 `record` 一个方法（同步写、永不抛），不构成「域之间互相依赖业务逻辑」。
  // 另两条（击杀 / 任务）走事件总线订阅（`EventLogListener`），**没有**反向 import：
  // 结算与任务域不需要知道流水的存在。
  { from: "modules/auth", to: "modules/event-log/event-log.service.ts", why: "登录成功与失败写流水（#886）" },
  { from: "modules/game-mail", to: "modules/event-log/event-log.service.ts", why: "邮件领取写流水（#886）" },
  { from: "modules/realtime", to: "modules/event-log/event-log.service.ts", why: "进图成功写流水（#886）" },
  { from: "modules/roles", to: "modules/event-log/event-log.service.ts", why: "拾取 / 获得 / 消耗写流水（#886）" },
  // roles 的属性汇总口径来自 combat 纯函数（存档返回值要带战斗力）
  { from: "modules/roles", to: "modules/combat/role-attributes.ts", why: "属性汇总纯函数" },
  // 卡片累积属性（#2189）：管理端设定角色卡片数量后要当场重算写档 —— 与 admin 改档同构，
  // 复用存档域的数据解码口径与 combat 的属性汇总/写回纯函数，避免抄出第二套算法。
  { from: "modules/game-config", to: "modules/roles/role-data.util.ts", why: "改卡片数量后解码存档复用存档域口径（#2189）" },
  { from: "modules/game-config", to: "modules/combat/role-attributes.ts", why: "卡片属性写档的属性汇总/写回纯函数（#2189）" },
  // 状态数值口径（#822）：角色状态的汇总与格挡公式是纯函数，结算侧与存档侧各用一半 ——
  // 放在 combat 里是因为它是「三端同源的一份公式」（客户端 BattleMath 是同一套向量的规格），
  // 任何一侧复制一份都会走成两套数字
  { from: "modules/roles", to: "modules/combat/status-combat.ts", why: "状态数值口径（结算/受击共用）" },
  // 帮会规则门槛（#605）：建帮 / 改公告的长度校验读运行时参数（与快照下发同一份配置）
  { from: "modules/social", to: "modules/game-config/runtime-params.service.ts", why: "帮会规则门槛读运行时参数" },
  // 背包物品全局冷却（#2055）：所有使用动作共用的一道闸读同一份运行时参数（服务判定 + 快照下发同源）
  { from: "modules/roles", to: "modules/game-config/runtime-params.service.ts", why: "背包物品全局冷却读运行时参数" },
  // 掉落监控的「单图上限占用水位」（#805）要读 `drop.maxGroundPerMap`：夹逼与坏值回落的口径
  // 只在 RuntimeParamsService 里有一份，管理端不自己解析那份 JSON
  { from: "modules/drops", to: "modules/game-config/runtime-params.service.ts", why: "单图上限水位读运行时参数（#805）" },
  // 商城购买收权（#304）：扣费与入包在存档域，成交价读 game-config 的定价服务（特殊价/统一价同源）
  { from: "modules/roles", to: "modules/game-config/mall-pricing.service.ts", why: "商城购买读成交价" },
  // 建号落点（#1449）：新角色 `onMap` 与 #859「还没有位置记录只准进这张」的准入闸
  // **必须读同一个值**，而这个值的唯一口径在 map 域（`MapService.startMapId()`，
  // 读 `maps.is_initial` + 回退 0 号图）。roles 自己再存一份「新手村 id」配置就是
  // 两处真相 —— 运营改了落地图，新号落在 X 图却被闸拒回，卡在加载页。
  // 只用 startMapId() 一个只读方法，不碰地图的写入口。
  { from: "modules/roles", to: "modules/map/map.service.ts", why: "建号读新角色落地地图（#1449）" },
  // 限购 / 库存视图（#846）：购买回执与 GET mall-limits 返回的是 game-config 定义的同一个形状，
  // 在 roles 里重新声明一份就等于有了两个会漂移的「限购视图」
  { from: "modules/roles", to: "modules/game-config/dto/mall.dto.ts", why: "商城限购 / 库存视图形状复用（#846）" },
  // 卡片收集：玩家持有数量由 roles 域持有，星级门槛与现算口径由 game-config 域统一提供（#2152）
  { from: "modules/roles", to: "modules/game-config/card-level.service.ts", why: "角色卡片收集读统一门槛现算星级" },
  { from: "modules/roles", to: "modules/game-config/dto/card-level.dto.ts", why: "角色卡片收集接口复用 DTO 形状" },
  // 区服（#295）：管理端开区/合并区直接复用 ZoneService 的一份实现（admin 控制器只做鉴权与审计）
  { from: "modules/admin", to: "modules/zone/", why: "区服管理复用 ZoneService 的开区/合并实现" },
  // 后台看榜（#959）：与玩家侧读**同一份**物化快照（LeaderboardService.adminPage）。
  // 让管理端自己排一份榜 = 客服看到的和玩家看到的不是同一个数，出了问题没法对账
  { from: "modules/admin", to: "modules/leaderboard/", why: "后台榜单与玩家侧共用一份物化快照（#959）" },
  // 合并区改名（#957）：撞名时的截断长度必须与建角校验读同一个 ROLE_NAME_MAX_LENGTH，
  // 在 zone 里抄一个数字，等哪天名字上限调了就会出现「合区后角色名超长」——
  // 只有这一个常量，没有业务逻辑
  { from: "modules/zone", to: "modules/roles/role-data.util.ts", why: "合区改名截断长度取存档域的同一份上限（#957）" },
  // realtime（gateway+结算）依赖 world 与存档的公开服务，依赖 combat 纯函数
  { from: "modules/realtime", to: "modules/combat/role-attributes.ts", why: "结算取属性汇总" },
  { from: "modules/realtime", to: "modules/combat/status-combat.ts", why: "受击算格挡与减伤（#822，纯函数）" },
  { from: "modules/realtime", to: "modules/world/world.service.ts", why: "世界权威公开服务" },
  // 副本生命周期（#1001 第二刀）：实时通道每秒问一次「该提醒谁、该收谁」，并据此
  // 广播 `instanceClosing` / 把人送回原图 —— 判据（`entryOfRoom` / `sweep`）只有世界域
  // 那一份，通道侧不许自己再算一遍「过期没 / 空房多久了」。它不碰仓储（类型也经它转出）
  { from: "modules/realtime", to: "modules/world/map-instance.service.ts", why: "副本进本判据 + 收场扫地（#1001 第二刀）" },
  // 怪物实例的类型契约（#809）：AI 与监控采集器都要按实例读 `slot / areaId / hp / respawnAt`。
  // 只有类型与两个纯函数（行 ↔ 对象、快照投影）—— 活的生命周期仍在 world 域，realtime 只消费
  { from: "modules/realtime", to: "modules/world/world-monster.ts", why: "怪物实例类型与快照投影（#809）" },
  { from: "modules/realtime", to: "modules/roles/roles.service.ts", why: "结算读写存档走存档服务" },
  { from: "modules/realtime", to: "modules/roles/role-status.service.ts", why: "互见外观带生效状态清单（snapshotOf，#1978；RolesModule 已 export，非新装配）" },
  { from: "modules/realtime", to: "modules/roles/role-data.util.ts", why: "roleUpdate 组帧解码存档（#541）" },
  // 掉落溯源（#789）：账本里的 `BagOrigin` 就是背包格子 `BagCell.from` 的形状，只能有一份 ——
  // 结算侧照抄存档域的格子合约（只 import type，不调它的函数），免得两端各写一个字段名
  { from: "modules/realtime", to: "modules/roles/role-inventory.ts", why: "掉落溯源沿用背包格子的类型合约（#789）" },
  // 实时进程定期重装运营配置（#732）：管理端写操作后的进程内 refreshAll 跨不过进程边界，
  // 实时进程的属性现算（roleUpdate 帧 + 伤害结算）不吃到新配置就会与存档进程各执一份值 ——
  // 客户端战斗力显示在两个数之间来回翻。这条边是真实合约：实时域本来就消费 game-config 的运行时缓存
  { from: "modules/realtime", to: "modules/game-config/runtime-config.service.ts", why: "实时进程定期重装运营配置（两进程缓存同步）" },
  // 变体随机掉落（#1286）：击杀抽档要现读前后缀掉落权重，走 game-config 的只读公开口，
  // 与 runtime-config.service 同性质（管理端改完下一刀生效）；结算不直连装备仓储
  { from: "modules/realtime", to: "modules/game-config/game-config.service.ts", why: "掉落抽档现读装备规则的前后缀权重" },
  { from: "modules/realtime", to: "modules/game-config/card-level.service.ts", why: "卡片掉落拾取直接计入角色卡片数量（#2152）" },
  { from: "modules/roles", to: "modules/game-config/game-config.service.ts", why: "抽奖抽装备变体复用同一份前后缀权重（#1818，与掉落同口径）" },
  // 社交（#388/#389）：所有帮会 / 好友动作都落在「账号的在线角色」上，
  // 而哪个角色在线只有存档域知道（accounts.online_role_id）—— 不让社交域自己摸账号表
  { from: "modules/social", to: "modules/roles/roles.service.ts", why: "社交动作取账号的在线角色" },
  // 榜单分区（#959）：榜要看「这个账号现在是哪个区」（进图后是在线角色的区，没选角色时是
  // 账号的当前浏览区）。这条判断只能有一份 —— 在 leaderboard 里照抄一遍读法，
  // 等哪天区归属规则再变（合区 / 换区清在线角色），榜就会和社交 / 实时各说各话
  { from: "modules/leaderboard", to: "modules/roles/roles.service.ts", why: "榜单按账号推导当前区（#959）" },
  // 任务（#396）：接取 / 交付落在账号的在线角色上；交付发奖走存档域的单次落库方法
  { from: "modules/quest", to: "modules/roles/roles.service.ts", why: "任务动作取在线角色与交付发奖" },
  { from: "modules/quest", to: "modules/game-config/dto/", why: "任务配置 DTO（管理端编辑入参的形状）" },
  // realtime 结算把击杀事件递给任务服务（进度推进 + quest 帧接线，都经 QuestService 公开口）
  { from: "modules/realtime", to: "modules/quest/quest.service.ts", why: "击杀事件推进任务进度" },
  // 队伍（#399）：队伍动作落在「账号的在线角色」上，与社交同一条理由 —— 不让队伍域自己摸账号表；
  // 队伍帧的形状（party / partyInvite / expGain）与实时通道共用一份类型，所以引 realtime 的协议文件
  { from: "modules/party", to: "modules/roles/roles.service.ts", why: "队伍动作取账号的在线角色与名字" },
  { from: "modules/party", to: "modules/realtime/realtime.protocol.ts", why: "队伍帧形状与实时通道同源" },
  // realtime → party：击杀者的同图队友要分经验（CombatSettlement 调 sharePartyExp），
  // 进图补快照与互见帧的 partyId 也经 PartyService 的只读口
  { from: "modules/realtime", to: "modules/party/party.service.ts", why: "队友分经验 + 队伍快照 + 互见 partyId" },
  // 排行榜（#400）：榜上的「战力」与角色详情里的战斗力必须是同一个数（否则玩家会看到两个战力），
  // 所以直接引 combat 的纯函数，而不是在榜单域里再复刻一份
  { from: "modules/leaderboard", to: "modules/combat/role-attributes.ts", why: "榜单战力与角色属性同源" },
  // 成就（#401）：与任务同一套「落在账号的在线角色上」的理由；
  // 战力类成就的门槛必须与角色详情里的战斗力是同一个数（引 combat 纯函数，不复刻一份）
  { from: "modules/achievement", to: "modules/roles/roles.service.ts", why: "成就取在线角色、查背包、领取走单次落库发奖" },
  { from: "modules/achievement", to: "modules/roles/dto/", why: "在线角色的形状（RoleDto）" },
  { from: "modules/achievement", to: "modules/combat/role-attributes.ts", why: "战力成就的门槛与角色属性同源" },
  // 邮件（#429）：成就领奖背包满时把整份奖励转成邮件（服务端内部降级，客户端不需多一步）
  { from: "modules/achievement", to: "modules/game-mail/game-mail.service.ts", why: "成就领奖背包满 → 整份奖励转邮件" },
  // 副本通关发奖（dungeon）：与成就领奖同一条降级 —— 背包满（20012）整份奖励转邮件，
  // 不让玩家猜是哪件东西放不下，也不因为满包把元宝 / 经验一起吞掉
  { from: "modules/realtime", to: "modules/game-mail/game-mail.service.ts", why: "副本通关奖励背包满 → 整份奖励转邮件" },
  { from: "modules/game-mail", to: "modules/roles/roles.service.ts", why: "附件领取走与任务 / 成就同一个单次落库发奖入口" },
  // 群发（#438）：`scope=all` 要遍历「所有未合并的区」才拿到区清单。
  // 刻意不在群发里自己查 zones 表（那会多一条仓储边），也不做「不带 zone 的 SQL」——
  // 逐个区发让每条查询都带区，静态守点（audit-zone-scope）不用为群发开豁免
  { from: "modules/game-mail", to: "modules/zone/zone.service.ts", why: "全服群发遍历区清单（ZoneService.states）" },
  // 社交（#436）：好友申请给对方留一条社交频道的消息 —— 只是通知，状态仍以 social 表为准
  { from: "modules/social", to: "modules/game-mail/game-mail.service.ts", why: "好友申请 → 一条社交消息（消息中心频道化）" },
  { from: "modules/social", to: "modules/roles/dto/", why: "在线角色的形状（RoleDto）：消息正文要用角色名与等级" },
  // 地图（#573）：玩法配置从客户端搬到服务端 `maps` 表之后，
  // 配置快照要下发它（game-config）—— 走 MapService 的公开口，不许直接读表。
  { from: "modules/game-config", to: "modules/map/", why: "配置快照下发地图玩法配置" },
  // 进图门槛（#606）：判定从客户端搬到服务端之后，实时通道在 `mapEnter` / `worldJoin`
  // 两处调 MapService.enterRejectOf —— 判据只有那一处，realtime 不许自己复刻一份门槛算术
  { from: "modules/realtime", to: "modules/map/", why: "进图门槛判定（mapEnter / worldJoin）" },
  { from: "modules/game-config", to: "modules/ui-effect/", why: "配置快照下发界面特效参数（#594）" },
  // 音效（#683）：配置快照下发固定音效项（文件路径 / 音量 / 循环 / 开关），
  // 公开接口 `GET /game-config/audio` 也复用同一个 service（登录页没有令牌）——
  // 两条路读的都是 `audio_settings` 表经 AudioSettingService 的公开口，不直接摸表
  { from: "modules/game-config", to: "modules/audio-setting/", why: "配置快照 + 公开接口下发音效配置（#683）" },
];

/** 仓储 → 允许注入它的业务模块（持久化实现不许被表外的文件摸到） */
const REPO_EDGES = {
  // 传送点模板（#1434）：归 game-config 域读写（接口 / 管理端页都在那）。
  // 归属校验（maps 表存在性）在仓储里直接 SQL 查，不开 game-config → map 的跨域边。
  // #1472 拆出「地图放置」后地图域多了一条**只读**边：摆一处传送点要先确认模板存在
  // （`findByKey`）才拿得到缺省显示名 —— 模板的写入口仍只在 game-config。
  "database/repositories/teleport.repository.ts": ["modules/game-config", "modules/map"],
  // 地图传送点放置（#1472）：只有地图域读写它 —— 「通向哪里」是地图页的事，
  // 客户端按进图快照消费；模板域的引用计数走 SQL 直查（见上一个仓储的注释）
  "database/repositories/map-teleport.repository.ts": ["modules/map"],
  // 世界地图（#1470）：归 game-config 域读写（接口 / 管理端编辑器都在那）——
  // 存在性校验在仓储里直接 SQL 查，不开 game-config → map 的跨域边
  "database/repositories/world-map.repository.ts": ["modules/game-config"],
  // 转生配置（#1781）：一行 = 一转，管理端页 / 玩家转生动作的口径都在 game-config + roles 域；
  // 运行时倍率由 `runtime-config-cache` 现查，所以 game-config 自己读、自己写
  "database/repositories/rebirth.repository.ts": ["modules/game-config"],
  "database/repositories/monster-card.repository.ts": ["modules/game-config"],
  "database/repositories/monster-card-star.repository.ts": ["modules/game-config"],
  // 卡片数量升级门槛与玩家持有数量（#2152）：规则归 game-config 域读写
  "database/repositories/card-level-threshold.repository.ts": ["modules/game-config"],
  "database/repositories/role-card.repository.ts": ["modules/game-config"],
  "database/repositories/account.repository.ts": [
    "modules/auth",
    "modules/roles",
    "modules/admin",
    "modules/mail",
    // 踢下线巡检（#175）：实时进程轮询 online_role_id 断开被踢连接 —— 只读一行，不写账号
    "modules/realtime",
    // 合并区（#295）：搬账号在 ZoneService 的合并事务里（SQL 收在仓储，业务不摸 DatabaseService）
    "modules/zone",
    // 排行榜（#400）：`me` 要知道「当前在线的是哪个角色」，这是 accounts 行上的事实
    "modules/leaderboard",
  ],
  "database/repositories/admin.repository.ts": ["modules/admin"],
  "database/repositories/role.repository.ts": [
    "modules/roles",
    "modules/admin",
    // 转生配置的「拒删」判据（#1781）：删第 N 转前要知道有没有玩家停在这一转
    // （`countRebornAtLeast`）。与「删技能/状态前点名引用方」同口径 —— 拒删的理由属于
    // 配置域（它要给出人话），但 SQL 只能落在仓储里，所以开这一条**只读**边。
    "modules/game-config",
    // 聊天（#395）：帮会频道把成员角色映射成账号（findManyByIds）、私聊按 roleId 找收件人
    "modules/realtime",
    // 排行榜（#400）：物化时一次读全表（等级 / 击杀是索引列，战力从存档现算）
    "modules/leaderboard",
    // 合并区（#957）：区归属的唯一权威是 roles.zone_id，搬角色必须在 ZoneService 的合并事务里
    // （搬账号 → 搬世界发牌 → 改角色区，三步同生共死；拆到 roles 域就没法回滚了）
    "modules/zone",
  ],
  "database/repositories/audit.repository.ts": ["modules/audit", "modules/admin"],
  "database/repositories/announcement.repository.ts": ["modules/announcement"],
  // 跑马灯播放指令（#1955）：公告域写（手动 / 定时），实时域按游标读并广播 —— 跨两个进程共享库
  "database/repositories/announcement-playback.repository.ts": ["modules/announcement", "modules/realtime"],
  "database/repositories/announcement-template.repository.ts": ["modules/announcement"],
  // 地图玩法配置（#573）：只有地图域读写它 —— 配置快照与进图校验都经 MapService
  // 世界播种（#655）：刷怪区与地图行都归这里，WorldService 进图发牌时只读（写仍在地图域）
  // 回城石（#1780）：保存石头时要判目标图 `type` 是不是安全图 —— 只读一行（getById），
  // 写入口仍只在地图域；不加这条边就得让配置域摸 DatabaseService（更糟）
  "database/repositories/map.repository.ts": ["modules/map", "modules/world", "modules/game-config"],
  // 怪物表现 / 资源（#655）：实时进程的权威 AI 读 aggressive / detectRange / moveSpeed，
  // 配置快照经 GameConfigService 下发 —— 两处都读，没有写入口
  "database/repositories/monster-presentation.repository.ts": ["modules/realtime", "modules/game-config"],
  // 界面特效（#594）：只有特效域读写它 —— 配置快照经 UiEffectService
  "database/repositories/ui-effect.repository.ts": ["modules/ui-effect"],
  "database/repositories/mail.repository.ts": ["modules/mail"],
  "database/repositories/system.repository.ts": ["modules/system"],
  "database/repositories/world-monster.repository.ts": [
    "modules/world",
    // 合并区（#295）：重排 from 区世界发牌（instanceId 换 to 区区段）在 ZoneService 事务里
    "modules/zone",
    // 地图管理（#571）：只读地图页按图/区聚合场上实例数（countByMap）
    "modules/map",
  ],
  // 区服（#295）：注册选区校验活区（auth）、世界代际巡检（world）、开区/合并（zone）
  "database/repositories/zone.repository.ts": [
    "modules/zone",
    "modules/auth",
    "modules/world",
    // 单图重载（#809）：一次重载要发给**每个存活区**（刷怪区是全服共用配置，
    // 每个区各有一份这张图的世界），所以地图域要读 zones.listLive() —— 只读，不写区服
    "modules/map",
    // 区状态巡检（#961）：实时进程轮询 `zones.status / merged_into`，转维护就广播倒计时、
    // 被合并就发 zoneMerged 并断线。只读状态列（写仍在管理端）；不能经 ZoneService ——
    // 那个服务为了合区还装配了帮会 / 监控 / 位置 / 重载四个仓储，实时进程不需要这些
    "modules/realtime",
  ],
  // 实时地图监控（#665）：**两个域各占一半** —— 实时进程的采集器写（快照 + 击杀/刷新事件），
  // 地图域只读（管理端 `/admin/maps/:id/monitor`）。它不是配置，是运行时的投影。
  // 合并区（#961）：zone 域在合并事务里删源区的投影行（removeZone）—— 投影跟着区走，
  // 留着就是「一个不存在的区还在监控列表里」
  "database/repositories/map-monitor.repository.ts": ["modules/realtime", "modules/map", "modules/zone"],
  // 刷怪区（#295）：播种来源表，与世界实例同属 world 模块
  "database/repositories/map-spawn-area.repository.ts": [
    "modules/world",
    // 地图管理（#571）：只读地图页要按图统计刷怪区行数（countByMap），不写任何东西
    "modules/map",
    // 删怪物前的引用检查（#1522）：与「删 NPC 查 map_npcs」同一范式 —— 配置域删一行之前
    // 问一次「地图域还有没有引用」，只读计数（countByMonster），不写刷怪区
    "modules/game-config",
    // 任务目标传送（#2199）：HUD 按钮按 kill 目标解析刷怪区中心，只读 firstByMonster，
    // 不写刷怪区；与删怪引用检查同一条「配置表只读引用」边
    "modules/quest",
  ],
  // 地图玩法规则（#809）：**两个域各占一半** —— 地图域读写（管理端 `/admin/maps/:id/rules`），
  // 世界域只读（`RoomManager.capacityOf` 每次现读单房间人数上限；改完即生效，不必重载）
  "database/repositories/map-rule.repository.ts": ["modules/map", "modules/world"],
  // 单图热重载请求（#809）：写在地图域（管理端点「重载」写一行 pending），
  // 读 + 改成 done 在世界域（实时进程的 RoomReloadService 每秒轮询）—— 跨进程的一问一答。
  // 合并区（#961）：zone 域把源区 pending 置 failed（`failPendingOfZone`）—— 必须在合并
  // 事务里做，否则实时进程下一拍就在**死区**上重载并重新播种，合并等于白做
  "database/repositories/world-reload-request.repository.ts": ["modules/map", "modules/world", "modules/zone"],
  // 副本登记（#1001 第二刀）：**两个域各占一半**，理由与单图热重载同一条 ——
  // 写在地图域（管理端「开一场 / 让这场收场」写行），读 + 守在世界域（实时进程每秒扫地：
  // 该提醒谁、该收谁）。跨进程只共享这张表，所以两边都得直连，没有「谁转发给谁」这条路。
  // 副本定义（dungeons）：配置域删定义前要判「还有没有没打完的场次」（countOpenByDungeon，只读），
  // 与删技能 / 删图前点名引用方同一口径 —— 拒删的理由在配置域，SQL 只能在仓储里。
  "database/repositories/map-instance.repository.ts": ["modules/map", "modules/world", "modules/game-config"],
  // 副本定义（dungeons）。两个域各占一半：配置 CRUD / 快照在 game-config；
  // 实时进程进本时现读配置（按需开局）并读写每日次数（dungeon_daily：跨进程要留，所以落库）。
  // 跨进程只共享 SQLite —— 与 map_instances 同一条理由，没有「配置域转发给实时域」这条路。
  // modules/world（#1001 副本怪物独立配置）：`RoomManager` 创建副本房时要按
  // `dungeons.monsters` 一次生成固定数量的怪（只读定义，不写配置、不碰每日次数）
  "database/repositories/dungeon.repository.ts": ["modules/game-config", "modules/realtime", "modules/world"],
  // 地面掉落（#802）：**权威在实时进程内存，这张表是投影** —— 实时域 100ms 一拍批量写
  // （生成 / 拾取 / 过期），管理端只读（「这张图地上现在有什么」）。没有第三个模块连它：
  // 掉落从生成那一刻起就不归存档域管（角色身上的是「已入包」，那是 roles 表的事）
  // 管理端监控页（#805）：按区读「现在地上有什么」。写入仍只在实时进程。
  "database/repositories/world-drop.repository.ts": ["modules/realtime", "modules/drops"],
  // 掉落终态流水（#803）：实时进程写（DropService.resolve）、掉落管理端读（列表 / 概况）
  "database/repositories/drop-record.repository.ts": ["modules/realtime", "modules/drops"],
  // 清空某图地面的跨进程待办（#805）：管理端插一行、实时进程轮询执行并回写
  "database/repositories/drop-clear-request.repository.ts": ["modules/drops", "modules/realtime"],
  // NPC 点位（#672）：点位归后台，只有地图域读写（管理端画布 + 配置快照）
  "database/repositories/map-npc.repository.ts": ["modules/map", "modules/quest", "modules/game-config"],
  // 碰撞盒（#676）：与点位同理 —— 只有地图域读写（画布增删改 + 配置快照下发）；
  // 客户端是从快照里拿矩形自己建碰撞体的，没有第二个模块连这张表
  "database/repositories/map-collision.repository.ts": ["modules/map"],
  // 音效配置（#680）：只有音效模块读写（管理端保存 + 启动 seed）。
  // 本轮还**没有**下发配置快照，所以也没有第二个模块连这张表 —— 客户端对接后
  // 若走 ClientConfigService 下发，那条边在这里补 "modules/game-config"
  "database/repositories/audio-setting.repository.ts": ["modules/audio-setting"],
  // 配置版本链（#881 / #882）：`config_version` / `config_revisions` 两张运行时表 +
  // **全部配置表的整表 dump / 替换**。表名是数据（清单在 scripts/lib/config-tables.cjs），
  // `DELETE FROM ?` 在 SQLite 里不成立 —— 只能运行期拼串，所以这段 SQL 必须在仓储里。
  // 只有 game-config 摸它：写版本在拦截器（属该模块），回滚在 ConfigRevisionService。
  "database/repositories/config-revision.repository.ts": ["modules/game-config"],
  // 玩家行为流水（#886）：只有 event-log 域读写 `event_logs`。写入口分散在
  // auth / roles / realtime / game-mail —— 但它们都经 `EventLogService`，不直连仓储。
  "database/repositories/event-log.repository.ts": ["modules/event-log"],
  // 注：音效配置进快照（#683）之后，game-config **没有**加进这一行 —— 它注入的是
  // AudioSettingService（AudioSettingModule 导出），不直接摸表。仓储边保持只有音效域，
  // 「谁能读这张表」与「谁能拿到配音效服务」是两件事，别把后者的便利当理由放开前者。
  // 养成配置（#213）：称号 / 战魂配置的读写只在 game-config 模块内 —— 玩家侧消费走
  // game-data.generated 快照（与角色属性同一来源），不直连这两张表
  // 管理端改 title/soulOfWar 进度后要夹取双槽位（#1406）：夹取算子复用存档域那一份，不复制
  "database/repositories/title.repository.ts": ["modules/game-config", "modules/roles", "modules/admin"],
  "database/repositories/soul.repository.ts": ["modules/game-config", "modules/roles", "modules/admin"],
  // 成长曲线（#256）：等级经验 / 曲线分段 / 标量参数同称号 / 战魂；
  // 击杀经验收权（#316）后存档域（roles）与结算（realtime，读标量算经验）也读
  "database/repositories/growth.repository.ts": ["modules/game-config", "modules/roles", "modules/realtime"],
  // 运行时参数（#605）：game-config 读写（管理端 + 快照）；
  // social 只**读帮会规则门槛**（名字 / 公告 / 申请留言长度），建帮与改公告的校验在那边
  // #655：怪物 AI 的运行时参数（刷新 / 追击 / 脱战）也从这里读 —— 纯读，写入口仍在 game-config
  "database/repositories/runtime-params.repository.ts": ["modules/game-config", "modules/social", "modules/realtime"],
  "database/repositories/combat-weights.repository.ts": ["modules/game-config"],
  "database/repositories/guide-settings.repository.ts": ["modules/game-config"],
  // 动作速度与走跑速度（#2391）：单行表，只有配置域读写（管理端「动作速度」页 + 快照 speedSettings）
  "database/repositories/speed-settings.repository.ts": ["modules/game-config"],
  // 装备外观（#695）：边框 + 详情背景的 key 映射（单行表），只有配置域读写
  "database/repositories/equipment-appearance.repository.ts": ["modules/game-config"],
  "database/repositories/rank.repository.ts": ["modules/game-config", "modules/roles"],
  // 装备基础件（#252）：同称号 / 战魂 / 军衔，只在 game-config 模块内读写；
  // 战斗结算读的是 `equipment_variants` 的快照覆盖层，不直连这两个仓储
  "database/repositories/equipment.repository.ts": ["modules/game-config"],
  // 装备变体（#655）：逐行配置，只有 game-config 读写（管理端 + 快照）；
  // 战斗结算走 `common/runtime-overrides` 的覆盖层，不直连仓储
  "database/repositories/equipment-variant.repository.ts": ["modules/game-config"],
  // 等级曲线（#786）：4 条 × 6 段参数，只有 game-config 读写；结算同样走覆盖层（同上）。
  // 逐级表 role_levels 已删 —— 等级不再是一张表，所以这里也就没有「第二个域要读它」。
  "database/repositories/role-level-curve.repository.ts": ["modules/game-config"],
  // 装备对齐几何（#513）：只属于 game-config —— 它存的是客户端布局，服务端不参与任何计算，
  // 也就没有第二个域该读它（客户端那条路走的是快照接口，不经过仓储）
  "database/repositories/equip-align.repository.ts": ["modules/game-config"],
  // 装备内观几何（#523）：同上，只有 game-config 读写（客户端走 /game-config/equip-in-align）
  "database/repositories/equip-in-align.repository.ts": ["modules/game-config"],
  // 通用图标展示配置：只属于 game-config（管理端读写 + 配置快照下发），结算域不读它
  "database/repositories/icon-display.repository.ts": ["modules/game-config"],
  // 药品（#253）：game-config 读写；用药收权（#308）后存档域（roles）也读回复量
  "database/repositories/drug.repository.ts": ["modules/game-config", "modules/roles"],
  // 货币道具（#785）：game-config 读写（管理端增删改 + 快照下发）；
  // 使用收权后存档域（roles）也读面值与币种 —— 客户端报的金额一律不算数
  "database/repositories/money-item.repository.ts": ["modules/game-config", "modules/roles"],
  // 礼包（#2170）：game-config 读写（管理端增删改 + 快照下发）；roles 使用时读内容清单展开发奖
  "database/repositories/gift-pack.repository.ts": ["modules/game-config", "modules/roles"],
  // 升级卷轴（#787）：同货币道具 —— game-config 读写 + 快照下发；使用收权后 roles 也读区间
  // （客户端报「用哪一格」，能不能用由服务端按等级判）
  "database/repositories/level-scroll.repository.ts": ["modules/game-config", "modules/roles"],
  // 技能书（#2164）：game-config 读写 + 快照下发；roles 使用结算现读书教会哪个技能
  "database/repositories/skill-book.repository.ts": ["modules/game-config", "modules/roles"],
  // 回城石（#1780）：同货币道具的形态 —— game-config 读写 + 快照下发；使用收权后 roles
  // 只读目标图（客户端报「用哪一格」，回哪张图由服务端定）。地图域那条边是**反查**：
  // 把安全图改成非安全图 / 删图之前要问一句「还有没有石头指着它」（countByTargetMap，只读）
  "database/repositories/return-stone.repository.ts": ["modules/game-config", "modules/roles", "modules/map"],
  // 红包（#1798）：同回城石的形态 —— game-config 读写 + 快照下发；使用收权后 roles
  // 只读额度（客户端报「用哪一格」，比例 / 双账入账由服务端定）
  "database/repositories/red-packet.repository.ts": ["modules/game-config", "modules/roles"],
  // 抽奖（#1818）：池子 CRUD 在 game-config（管理端），抽奖结算在 roles（玩家侧）—— 同一张表两个域
  "database/repositories/lottery.repository.ts": ["modules/game-config", "modules/roles"],
  // 客户端活动入口：活动 CRUD 在 game-config（管理端），开启活动读取在 roles（玩家侧）—— 同一张表两个域
  "database/repositories/activity.repository.ts": ["modules/game-config", "modules/roles"],
  // 六道轮回（#2148）：配置 CRUD 与快照编排都在 game-config；玩家晋升接口后续也读同一份配置
  "database/repositories/samsara.repository.ts": ["modules/game-config"],
  // 兑换比例（#1798）：全服单行设置。game-config 读写（管理端页）；roles 使用红包时现读
  // —— 资金路径不进运行时缓存（改完下一发红包就按新比例算）
  "database/repositories/exchange-rate.repository.ts": ["modules/game-config", "modules/roles"],
  // 贵族等级（#1798）：game-config 读写（管理端页）；roles 状态层读时现算「额度够哪一档」
  // —— 贵族状态是永久虚拟条目，不写 role_status 表
  "database/repositories/noble.repository.ts": ["modules/game-config", "modules/roles"],
  // 卡片持有与配置（#2189）：配置 CRUD 在 game-config；持有量发放（realtime）与写档重算（roles）
  // 都直读同一份表 —— 卡片累积属性必须在同一套数据上算，否则「发卡时加了、重算又没了」。
  "database/repositories/role-card.repository.ts": ["modules/game-config", "modules/roles"],
  "database/repositories/monster-card.repository.ts": ["modules/game-config", "modules/roles"],
  "database/repositories/monster-card-star.repository.ts": ["modules/game-config", "modules/roles"],
  "database/repositories/card-level-threshold.repository.ts": ["modules/game-config", "modules/roles"],

  // 物品与材料（#255）：同上，只在 game-config 模块内读写
  "database/repositories/item.repository.ts": ["modules/game-config"],
  // 怪物基础数据（#258）：game-config 读写之外，世界播种（world）与伤害结算（realtime）
  // 也直读本表 —— 管理端改数值即时生效（#655 起库里就是唯一权威，没有生成物可绕）
  // #588：地图详情的刷怪区显示怪物名 —— 名字的权威来源是 monsters 表（只读一行），不再读生成物
  "database/repositories/monster.repository.ts": ["modules/game-config", "modules/world", "modules/realtime", "modules/map", "modules/drops"],
  // NPC 基础数据（#258）：同称号 / 战魂 / 军衔 / 装备，只在 game-config 模块内读写；
  // 任务（#396）的 npc-talk 也读（对话文案 + 存在性校验）
  // #672：地图域放点位时要校验 npcId 存在并取名字（只读一行），与 monster.repository 同一理由
  "database/repositories/npc.repository.ts": ["modules/game-config", "modules/quest", "modules/map"],
  // 商城定价（#251）：同上，只在 game-config 模块内读写（特殊价行动态增删，商品清单来自生成物）
  // 商城（#758）：配置读写都在 game-config；**购买链路（#846）在 roles** ——
  // 限购与库存要在同一个事务里占位，事务透传在仓储上（业务 service 不摸 DatabaseService）
  "database/repositories/mall.repository.ts": ["modules/game-config", "modules/roles"],
  // 时装配置（#257）：同称号 / 战魂 / 军衔 / 装备，只在 game-config 模块内读写；
  // 时装收权（#596）后购买 / 穿脱（roles）也直读 —— 「拥有才给穿」与渠道校验都在服务端
  "database/repositories/fashion.repository.ts": ["modules/game-config", "modules/roles"],
  // 掉落配置（#254）：game-config 读写；击杀掉落收权（#316）后结算（realtime）也直读
  // 两表 —— 管理端改掉落即时生效（具名表允许动态增删，每怪行与怪物一一对应）
  // 掉落表（#805）：怪物掉落反查要把「引用具名表」的条目池摊平，只读
  "database/repositories/drop-table.repository.ts": ["modules/game-config", "modules/realtime", "modules/drops"],
  "database/repositories/monster-drop.repository.ts": ["modules/game-config", "modules/realtime", "modules/drops"],
  // 技能与状态（#367）：game-config 读写；怪物侧释放（#372）后 realtime 的 MonsterAiService
  // 也读这两张表（技能行 + 状态修正），1 秒 TTL 缓存，改配置最多 1 秒生效
  "database/repositories/skill.repository.ts": ["modules/game-config", "modules/realtime"],
  "database/repositories/status.repository.ts": ["modules/game-config", "modules/realtime"],
  // 技能特效库（#1656）：**纯表现**，只有 game-config 读写（管理端页 + 进图快照）。
  // 服务端不参与任何特效计算 —— 播什么、播多久、往哪偏都由客户端按这份配置演，
  // 所以没有第二个域该连它（连 realtime 都不该：谁连它谁就有机会把表现当规则）。
  "database/repositories/effect.repository.ts": ["modules/game-config"],
  // 怪物技能挂载（#372）：game-config 管挂载清单（整份替换），realtime 的 AI 读它决定放哪些技能
  "database/repositories/monster-skill.repository.ts": ["modules/game-config", "modules/realtime"],
  // 帮会（#388）：社交域独占三张表的读写（管理端控制器也在 social 域内，不额外开边）。
  // 合并区（#961）：zone 域在合并事务里把 `guilds.zone_id` 改挂目标区（moveZoneOfGuilds）——
  // 帮会跟着帮主角色走，必须与搬角色同生共死
  "database/repositories/guild.repository.ts": ["modules/social", "modules/realtime", "modules/zone"],
  // 屏蔽（#398）：社交域读写；实时进程的 BlockService 整表缓存它做过滤（聊天投递 / 互见帧）
  "database/repositories/social.repository.ts": ["modules/social", "modules/realtime"],
  // 举报（#398）：只在大陆侧社交模块内读写（管理端只读列表也在 social 域内）
  "database/repositories/report.repository.ts": ["modules/social"],
  // 任务（#396）：配置表读写归 game-config（管理端页 + seed），进度表归 quest 域；
  // 击杀推进度（realtime 的 QuestService）与删除守卫（game-config 的 deleteQuest）是两条只读例外
  "database/repositories/quest.repository.ts": ["modules/game-config", "modules/quest"],
  "database/repositories/quest-progress.repository.ts": ["modules/quest", "modules/game-config"],
  // 任务链（#2183）：链配置读写归 game-config（管理端建链/调序），quest 域只读链做
  // 「自动接当前环 / 交完接下一环」；两边都不写对方的进度表。
  "database/repositories/quest-chain.repository.ts": ["modules/game-config", "modules/quest"],
  // 角色位置快照（#862/#863）：实时进程是**唯一写者**（在场表按 1 秒节流落一份），
  // 任务域只读它判「有没有站在 NPC 旁边」。开这条边的正当性就在这里 ——
  // 存档进程要是也能写它，客户端改个包就能让自己瞬移到 NPC 面前。
  // 合并区（#961）：zone 域**只在合并事务里删**源区角色的行（`removeByZoneRoles`），
  // 而且必须在搬角色**之前**删 —— 这张表没有 zone_id，搬完就再也认不出源区残留了。
  "database/repositories/role-position.repository.ts": ["modules/realtime", "modules/quest", "modules/zone"],
  // 成就（#401）：配置表读写归 game-config（管理端页 + seed），记录表归 achievement 域；
  // game-config 只做删除守卫的只读 count（有玩家记录拒删）
  "database/repositories/achievement.repository.ts": ["modules/game-config", "modules/achievement"],
  "database/repositories/role-achievement.repository.ts": ["modules/achievement", "modules/game-config"],
  // 游戏内邮件（#429）：收件箱只归 game-mail 域读写（成就只通过 GameMailService 发信，不碰表）
  "database/repositories/role-mail.repository.ts": ["modules/game-mail"],
  // 建号欢迎邮件模板（单行配置）：只在消息域读写，由 role:created 订阅方投递
  "database/repositories/role-create-mail.repository.ts": ["modules/game-mail"],
  // 群发批次（#438）：与收件箱同域 —— 一批一行，只有 game-mail 写（幂等闸门）与读（管理端列表）
  "database/repositories/mail-broadcast.repository.ts": ["modules/game-mail"],
  // 队伍（#399）：队伍与成员两表唯一写者是 party 域（PartyService）；
  // realtime 只读（伤害结算要问「击杀者的同图队友」，进图补快照要问「他在哪个队」）
  "database/repositories/party.repository.ts": ["modules/party", "modules/realtime"],
  // 角色状态（#822）：`role_status` 是「谁此刻挂着什么」，施加/到期/清空全在存档域
  // （RoleStatusService）—— 死亡清在存档进程、结算读在实时进程，实时进程**经
  // RolesService.statusModifiersOf / statusSnapshotOf 取**，不直连仓储。
  // 配置侧是 `statuses` 表（上面那条边），两张表不要混。
  "database/repositories/role-status.repository.ts": ["modules/roles"],
};

/** 全局守卫回查库是设计行为（两层守卫都住在守卫里），单独开边 */
const EXTRA_FILE_EDGES = [
  { from: "common/guards/auth.guard.ts", to: "database/repositories/", why: "守卫每次请求回查库" },
];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    const stat = fs.statSync(p);
    if (stat.isDirectory()) walk(p, out);
    else if (name.endsWith(".ts")) out.push(p);
  }
  return out;
}

function srcRel(file) {
  return path.relative(SRC, file).split(path.sep).join("/");
}

function domainOf(rel) {
  if (BASE_DIRS.some((d) => rel === `${d}` || rel.startsWith(`${d}/`))) return "base";
  // modules/ 下的基础设施（JWT 令牌 / 安全装配）按基础层对待：全局模块，谁都可以用
  if (/^modules\/(token|security)\//.test(rel)) return "base";
  if (rel === "main.ts" || rel === "app.module.ts") return "base";
  const m = rel.match(/^modules\/([^/]+)/);
  if (m) return m[1];
  if (rel.startsWith("database/")) return "persist";
  return "unknown";
}

function isContract(rel) {
  return PERSIST_CONTRACT_FILES.includes(rel);
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  // 省略 .js / /index 的两种写法都按 TS 源文件解析
  let target = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    target,
    `${target}.ts`,
    path.join(target, "index.ts"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return srcRel(c);
  }
  return null;
}

const failures = [];

// ── 1. 跨模块 import 边 ────────────────────────────────────────────────────
const files = walk(SRC);
const moduleFiles = [];

for (const file of files) {
  const rel = srcRel(file);
  const text = fs.readFileSync(file, "utf8");
  if (text.includes("@generated")) continue;
  if (/\.module\.ts$/.test(rel)) moduleFiles.push({ rel, text });

  const fromDomain = domainOf(rel);
  if (fromDomain === "base" || fromDomain === "unknown") continue;

  const importRe = /(?:from|import)\s*["'](\.[^"']+)["']/g;
  let m;
  while ((m = importRe.exec(text)) !== null) {
    const target = resolveImport(file, m[1]);
    if (!target) continue;
    // Nest 装配：模块文件 import 另一个模块文件是接线（imports 数组），不是跨域调用
    if (target.endsWith(".module.ts")) continue;
    const targetDomain = domainOf(target);

    // 同域 / 基础层 / 持久化契约文件：放行
    if (targetDomain === fromDomain) continue;
    if (targetDomain === "base") continue;
    if (targetDomain === "persist" && isContract(target)) continue;

    // combat 是纯函数库：除了自己只许引基础层（上面已放行），引别的就是环
    if (fromDomain === "combat") {
      failures.push(`${rel} → ${target}：combat 只许引基础层（common/shared/config），不许引 ${targetDomain}`);
      continue;
    }

    // 持久化实现：统一走仓储边表（world 也一样 —— 它只许摸 world-monster 仓储，
    // 不许因为「我是状态持有者」就连角色表一起翻）
    if (targetDomain === "persist") {
      const allowed = Object.entries(REPO_EDGES).some(([repo, mods]) => target === repo && mods.some((mod) => rel.startsWith(mod)));
      if (allowed) continue;
      failures.push(`${rel} → ${target}：仓储装配/注入不在白名单（REPO_EDGES 无这条边）`);
      continue;
    }

    // 跨业务域：查边白名单
    const edge =
      ALLOWED_EDGES.some((e) => rel.startsWith(e.from) && target.startsWith(e.to)) ||
      EXTRA_FILE_EDGES.some((e) => rel === e.from && target.startsWith(e.to));
    if (edge) continue;

    failures.push(`${rel} → ${target}：跨域 import 不在白名单（ALLOWED_EDGES 无这条边）`);
  }
}

// ── 2. 仓储装配唯一：业务模块不许注册仓储 ──────────────────────────────────
for (const { rel, text } of moduleFiles) {
  if (rel.endsWith("database.module.ts")) continue;
  if (/providers\s*:\s*\[[^\]]*Repository/.test(text)) {
    failures.push(`${rel}：providers 里注册了仓储 —— 8 个仓储只许由全局 DatabaseModule 装配（同名本地注册会造出第二个实例）`);
  }
}

if (failures.length > 0) {
  console.log(`✗ 服务端内部边界违规 ${failures.length} 处：\n`);
  for (const f of failures) console.log(`  - ${f}`);
  console.log("\n跨域引用请走白名单边：改 ALLOWED_EDGES / REPO_EDGES 前先想清楚这条边属于哪个域的合约。");
  process.exit(1);
}

console.log("✔ 服务端内部边界干净（跨模块边走白名单 / 仓储只由 DatabaseModule 装配 / combat 不引实现）");
