# server · 服务端（NestJS）

> [English](README.en.md) | 简体中文

**用大白话说：这是游戏的大脑。** 你打怪掉了几件装备、这刀砍了多少血、背包还剩几格、你到底几级 ——
全部由它说了算，然后告诉客户端「照着演」。它同时管着运营后台的所有接口：改配置、发公告、封账号都走这里。

> 账号 / 角色 / 管理接口的服务端，SQLite 落库，Swagger 文档。
> **它同时是三端接口契约的唯一源头** —— 客户端的 `ApiRoutes/ApiModels/Api.ts` 与管理端的 `routes/models/endpoints.ts` 都由它的 `openapi.json` 生成。
>
> 项目总览见 [../README.md](../README.md)；服务端的问题见 [FAQ.md](FAQ.md)；
> 客户端 / 管理端 / 跨端见 [../client/](../client/) · [../admin/](../admin/) · [../FAQ.md](../FAQ.md)。

## 技术栈

- **NestJS 12** + TypeScript
- **`node:sqlite`**（Node 22 内置，**不需要任何原生模块**，不用编译 sqlite3）
- **JWT**（`@nestjs/jwt`）—— 玩家与管理端两套受众（`aud`）
- **Swagger**（`@nestjs/swagger`）—— 既是人工文档，也是两端接口文件的机器可读来源
- 口令：`node:crypto` 的 `scrypt`（自带盐 + `timingSafeEqual`，格式 `scrypt$salt$hash`，可平滑换算法）

## 环境要求

- **Node.js 22+**（`node:sqlite` 需要 22.5 以上）
- 无需 Docker / 无需外部数据库

## 快速开始

```bash
cd server
npm install
cp .env.example .env     # 首次：端口 / 密钥 / 上限都在这里；注释里逐项说明
npm run dev              # 开发（ts-node 热启动）；npm run build && npm run start 跑构建产物
```

- 接口文档：<http://localhost:3100/api-docs>（JSON 在 `/api-docs-json`，可直接喂给 Postman / 代码生成）
- 健康检查：<http://localhost:3100/api/health>
- 数据库：默认 `server/data/olua.db`（SQLite，WAL 模式；首次启动自动建表 + 补列）

> ⚠️ **在受限终端里跑不起来**（不打日志、不监听端口、看不到任何报错）通常是环境注入了 `NODE_OPTIONS`：
> `env -u NODE_OPTIONS npm run dev`。见 [FAQ.md](FAQ.md#跑测试时一直等待服务启动超时也不打日志为什么)。

## npm 脚本

| 脚本 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式（ts-node 直接跑源码） |
| `npm run build` | 编译到 `dist/` |
| `npm run start` | 跑已构建产物 |
| `npm run swagger:emit` | 编译 + 由源码产出 `openapi.json`（契约的唯一来源） |
| `npm run gen:api` | `swagger:emit` + `node ../tools/gen-api.cjs` —— **重新生成两端接口文件** |
| `npm run test:e2e` | 主 e2e |
| `npm run test:e2e:guard` | 运营与安全底座专项（283 条） |
| `npm run test:e2e:mail` | 邮件通道专项（120 条；**假发信器**，不需要 SMTP 服务器） |
| `npm run test:e2e:account-email` | 玩家邮箱字段专项（28 条） |
| `npm run test:e2e:levelup` | 升级路径统一专项（33 条；#899：四条路径共用 `settleLevelUp` / `data.level` 同步 / 满级经验封顶 / 上限缺失兜底） |
| `npm run test:e2e:attr-points` | 属性点与自由加点专项（70 条；#833：建号 1 点 + 四维全 0 / 20038 空请求不推 revision / **非法入参 40000 + HTTP 400、白名单外字段被丢掉** / 20037 点数不足且一点没动 / PUT 存档改四维被回填 / **泡点升级后「余点 + 已分配 = 等级」** / 四维真的进面板（系数调大后加点，生命上限变大）/ 洗点 20009 · 20039 与扣费归零 / `attrResetCost = 0` 免费 / 存量库按等级补发且重启不重复） |
| `npm run test:e2e:mail-expiry` | 收件箱保质期专项（15 条；#439：ttl 写入 / 读口即时消失 / 清理判据 / 批量上限） |
| `npm run test:e2e:ui-effect` | 特效专项（34 条；#594 升级特效 + #634 掉落光效六档：可读不可写 / 出厂值 seed 顺序 / 无新建·删除 / 数值边界 / 快照即最新 / 审计与文档契约） |
| `npm run test:e2e:equipment-slots` | 装备槽位专项（21 条；#1588：空库启动补 13 行 / 键序 = 客户端枚举 / `updatedAt = 0` / 快照同源 / **能建出第一件装备** / 补行不覆盖改名） |
| 管理端「系统信息」→ 导出配置快照 | 把当前库的配置表导出成 SQL 文本（账号与角色存档不动） |
| 管理端「系统信息」→ 导入配置快照 | 把 SQL 文本灌进当前库（整表替换，导入前自动留档） |
| `npm run test:config-sync` | 配置快照导出 / 导入测试（不起服务） |
| `npm run verify:api` | `swagger:emit` + 生成物一致性审计 |
| `npm run verify` | 本地串行全验：编译 + e2e（1 主套 + 37 专项，链里手写） + 生成物审计。**`package.json` 里共 1 主套 + 55 专项** —— 没进这条链的那些由 CI 分片跑（分片清单派生自 `package.json`，新增自动进 CI） |

> 仓库根的 `make` 是这些脚本的快捷方式：`make server-dev` / `make server-verify` /
> `make gen-api` / `make server-e2e-guard` 等，`make help` 看全部。
> Makefile 已统一处理 `env -u NODE_OPTIONS`，受限终端里不用再手写前缀。

## 环境变量

全部在 `server/.env`（模板见 `.env.example`，**每一项都有注释说明**）。
代码里不允许再出现这些值的字面量 —— `node ../tools/audit-api-hardcode.cjs` 会检查「用到的键是否都在 `.env.example` 里登记过」。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3100` | 监听端口 |
| `SERVER_HOST` | 空 | 监听地址。空 = 听所有网卡（局域网真机调试 / 容器部署都要这个，启动日志会列出可用地址）；只想本机访问填 `127.0.0.1`。**存档进程与实时进程共用** |
| `API_PREFIX` | `api` | 全局路由前缀（Swagger 固定在 `/api-docs`，不带前缀） |
| `DB_PATH` | `data/olua.db` | SQLite 文件（相对 `server/`）；`:memory:` 则进程退出即丢 |
| `JWT_SECRET` | 开发占位值 | **生产必须换成随机长串** |
| `JWT_EXPIRES_IN` | `7d` | 令牌有效期 |
| `ADMIN_REGISTER_CODE` | 有值 | 管理端注册码；留空 = 开放注册 |
| `CORS_ORIGINS` | `*` | 允许的跨域来源，逗号分隔 |
| `NODE_ENV` | `development` | 只影响标记，不改变行为 |
| `LOG_REQUESTS` | `true` | 是否打印每请求日志（只打方法/路径/耗时，**不打请求体**） |
| `LOG_DIR` | `logs` | 模块日志文件目录（相对 `server/` 工作目录） |
| `TRUST_PROXY` | `false` | 是否信任反代传来的客户端 IP（**双向陷阱，见下**） |
| `LOGIN_MAX_FAILURES` | `5` | 同一用户名连续失败多少次锁定 |
| `LOGIN_LOCK_MS` | `600000` | 用户名维度锁定时长（10 分钟） |
| `LOGIN_IP_MAX_FAILURES` | `20` | 同一 IP 在锁定时长内失败多少次锁定 |
| `LOGIN_IP_LOCK_MS` | `600000` | IP 维度锁定时长 |
| `AUDIT_LOG_MAX_ROWS` | `20000` | 操作日志保留上限（超出自动清最旧；`0` = 不清理） |
| `EVENT_LOG_MAX_ROWS` | `100000` | 玩家行为流水保留上限（#886；超出自动清最旧，`0` = 不清理。这张表比审计写得快，所以上限默认高一个量级） |
| `EVENT_LOG_RETENTION_DAYS` | `30` | 玩家行为流水保留天数（#886；与条数上限两道独立闸） |
| `MAP_MONITOR_RETENTION_DAYS` | `7` | 地图监控文字流的时间闸（#887；按 `at` 删，与有没有人在看 / 有没有人在写无关。`0` = 关闭，只按每图条数裁剪） |
| `MAP_MONITOR_PRUNE_MS` | `21600000` | 时间闸扫描间隔（#887，6 小时；独立定时器，启动时也补跑一次） |
| `CONFIG_REVISION_RETAIN` | `20` | 配置回滚历史保留层数（#882，每层是一份全量 38 表 JSON；先删最老再插新） |
| `CONFIG_REVISION_THROTTLE_MS` | `10000` | 同一操作人的连续写在这一窗口内合并成一层（#882；跨人从不合并，回滚自身不参与节流） |
| `MAIL_RETENTION_DAYS` | `90` | 投递记录保留天数（早于该天数的自动清理；`0` = 不按时间清理） |
| `MAIL_QUEUE_MAX_ROWS` | `20000` | 投递记录保留上限（只对已发送 / 已失败生效，避免删掉还没发出去的信；`0` = 不清理） |
| `MAIL_PURGE_BATCH` | `500` | 收件箱过期清理的一批条数（#439，一次最多删这么多，剩下的下一轮；**与 `MAIL_RETENTION_DAYS` 是两件事**——那个管外发投递记录的保留期，这个管游戏内收件箱的保质期回收） |
| `MAIL_PURGE_INTERVAL_MS` | `60000` | 收件箱过期清理的扫描间隔（≤ 0 = 不启动清理任务；过期的行在读口始终不可见，这里只影响磁盘回收） |
| `MAIL_AUTO_CLAIM_INTERVAL_MS` | `3600000` | 过期前自动入包的扫描间隔（#867；`≤ 0` = 不启动该任务，到期邮件只能等玩家自己领） |
| `MAIL_AUTO_CLAIM_LEAD_MS` | `259200000` | 提前量：还剩这么久就过期的邮件才动手（3 天。太早会「偷走」玩家的领取动作，太晚则来不及重试背包满） |
| `MAIL_AUTO_CLAIM_BATCH` | `200` | 一轮最多处理多少封（剩下的下一轮，避免一次卡太久） |
| `MAIL_AUTO_CLAIM_MAX_ATTEMPTS` | `5` | 同一封最多试几次（背包满这种硬失败累加计数，到上限停手、**不删**，等玩家自己领或人工处理） |
| `MAIL_DEFAULT_TTL_MS` | `2592000000` | 新邮件的默认保质期（30 天；**`0` = 永久**。运营补发恒显式传 `0`，所以「忘了给」与「故意永久」不会混成一种） |
| `REALTIME_TICKET_TTL_MS` | `30000` | 实时连接票据的有效期（一次性、用过即焚；票据可以出现在 URL 里，所以只能活 30 秒） |
| `REALTIME_HEARTBEAT_MS` | `30000` | WebSocket 存活探测间隔（服务端发协议层 ping；客户端用它决定应用层 `ping` 的节奏） |
| `REALTIME_EMBEDDED` | `true` | 实时通道是否内嵌主进程；`false` = 独立进程形态（主进程不挂 WS 与取票接口，由 `main.realtime.ts` 单独起实时进程，#37） |
| `REALTIME_PORT` | `3101` | 实时进程的监听端口（只有独立进程形态会用到；nginx 把 `/api/realtime*` 反代到它） |
| `REALTIME_KICK_POLL_MS` | `3000` | 踢下线巡检间隔（轮询库里的在线角色标记，发现被清就断开连接；`0` = 关闭） |
| `REALTIME_STATS_INTERVAL_MS` | `10000` | 广播统计的汇总间隔（#767：世界 / 怪物 AI / 玩家互见三条出口的收件人数 / 帧数 / 字节数 / stringify 耗时 / 实际间隔，各打一行日志；`0` = 关闭统计） |
| `CHAT_MAX_LENGTH` | `120` | 单条聊天消息的最大长度（字符；服务端净化后量长度，客户端校验只是省往返） |
| `CHAT_RATE_LIMIT` | `5` | 限频窗口内的最大发言条数（滑窗；超限回 error 帧而不是静默丢弃） |
| `CHAT_RATE_WINDOW_MS` | `10000` | 限频窗口宽度（毫秒；下限 1000，防把窗口配成零等于关掉限频） |

> **`TRUST_PROXY` 的双向陷阱**：挂在 Nginx / 网关后面**必须设 `true`** —— 否则所有请求的来源 IP 都是代理的，
> 登录限流会把全部玩家当成同一个人、一起锁死；反过来**直连暴露时必须保持 `false`** —— 开着等于允许调用方
> 随便伪造 `X-Forwarded-For` 绕过 IP 限流。这一条在 `.env.example` 里也写明了。

> **一个账号 6 个角色**（`ROLE_MAX_PER_ACCOUNT`，默认 6）：超限建号 400 / 20018，文案带上限数字；
> 客户端选角界面按网格自动排列（`configs/layout/scenes` 的 `roleSelectorLayout.roleGrid`），
> 但**不存这个数字、也不预拦** —— 上限只在服务端一处（#878）。

## 目录结构

```
server/
├── src/
│   ├── main.ts                     引导（NestExpressApplication + trust proxy + ValidationPipe + CORS）
│   ├── app.module.ts
│   ├── config/configuration.ts     ← 所有环境变量的唯一读取处（含类型转换与默认值）
│   ├── common/
│   │   ├── constants/biz-code.ts       业务码（1xxxx 账号 / 2xxxx 角色 / 3xxxx 管理端 / 4xxxx 通用）
│   │   ├── constants/permission.ts     ← 权限点与管理员角色的唯一来源
│   │   ├── constants/swagger-tags.ts   文档分组（顺序即展示顺序）
│   │   ├── constants/status.ts         状态常量
│   │   ├── decorators/                 api-doc / api-data-response / api-query-model /
│   │   │                               audience / audit-target / current-user / permission / public
│   │   ├── events/                  游戏事件总线（#401：monster:killed / quest:claimed，进程内同步分发 + 订阅方异常隔离）
│   │   ├── dto/api-envelope.dto.ts     统一响应包裹
│   │   ├── errors/biz.exception.ts     业务异常
│   │   ├── filters/all-exceptions.filter.ts   统一错误出口
│   │   ├── guards/auth.guard.ts        受众校验 + 每次回查库（封禁/删除/令牌版本即时生效）
│   │   ├── guards/permission.guard.ts  权限点校验（注册在 AuthGuard 之后）
│   │   ├── interceptors/audit.interceptor.ts   管理端写接口自动记日志
│   │   ├── interceptors/transform.interceptor.ts · logging.interceptor.ts
│   │   ├── interfaces/api-envelope.interface.ts
│   │   ├── security/login-throttle.service.ts   内存计数器（用户名 + IP 双维度）
│   │   └── utils/password.util.ts（scrypt）· rate-limit.util.ts（限流纯函数）
│   ├── database/
│   │   ├── database.service.ts     连接 / 建表 / ensureColumn 补列 / ensureSuperAdmin 兜底
│   │   ├── database.module.ts
│   │   ├── rows.ts                 行类型与 JSON 列解析
│   │   └── repositories/           account / admin / role / audit / system / announcement / mail / world-monster / map-spawn-area / map / zone / title / soul / growth / rank / equipment / drug / item / monster / npc / mall / fashion / drop-table / monster-drop / skill / status / monster-skill / guild / social / quest / quest-progress / report / party / achievement / role-achievement / role-mail / equip-align / equip-in-align / ui-effect
│   ├── modules/
│   │   ├── auth/                   玩家注册登录（JWT、令牌版本）
│   │   ├── roles/                  角色 CRUD / 选角在线 / 存档推送（含 20006 / 20007 判定）
│   │   ├── admin/                  管理端：认证 / 账号 / 角色 / 管理员 / 口令 / 公告
│   │   ├── announcement/           公告：客户端拉「生效中」（公共）+ 管理端 CRUD
│   │   ├── mail/                   邮件：模板 + 投递队列 + 后台调度（发信只入队）
│   │   ├── zone/                   区服（#295 阶段二）：活区列表（公共）/ 开区 / 合并区
│   │   ├── social/                 社交：帮会（#388：创建 / 申请 / 审批 / 成员 / 转让 / 解散，管理端改名与强制解散）+ 好友与敌人（#389）+ 屏蔽与举报（#398：拉黑单向一行 / 举报只落库 + 管理端只读列表 + `report:read`）
│   │   ├── party/                  队伍（#399）：邀请即建队 / 同意拒绝 / 踢人转让 / 队长退出自动移交 / 解散；
│   │   │                           队伍与成员两表落库（一人一队由 `role_id UNIQUE` 兜底），邀请存内存 30 秒过期
│   │   ├── leaderboard/            排行榜（#400）：等级 / 战力 / 击杀三榜，进程内物化按周期重算，
│   │   │                           排序·名次·截断·字段裁剪全在服务端（击杀数读 `roles.kills` 索引列）
│   │   ├── achievement/            成就（#401）：累计型（kill / quest）由事件 +1 记账、状态型（level / combat / collect）
│   │   │                           查询现算不落进度；达成与领取分离（`achieved_at` / `claimed_at`），管理端配置 CRUD
│   │   ├── game-mail/             游戏内邮件（#429）：玩家收件箱 + 附件领取（走与任务 / 成就同一个发奖入口），
│   │   │                           **奖励没领不能删**（绑定元宝 / 经验 / 附件任一，#866）、
│   │   │                           **发奖与标已领同一事务且先标后发**（#868，`markClaimed` 兼跨进程互斥）、
│   │   │                           未领角标只数「有奖励且未领」（#869）、一键领取逐封容错 + 失败清单（#870）；
│   │   │                           成就领奖背包满时整份奖励转成一封邮件（服务端内部降级）；
│   │   │                           #436 频道：`channel` 四枚举 + 每栏角标（接口不做过滤）、按栏一键领取、
│   │   │                           战斗频道走 `monster:killed` 订阅（只对 boss 落消息）
│   │   ├── realtime/               实时通道：票据换 WebSocket 连接 / 心跳 / 优雅关闭 / 聊天转发（#395：世界=同图 / 帮会 / 私聊，限频与长度上限在服务端；#398 起聊天与互见都按 `role_blocks` 逐收件人剔除）
│   │   ├── audit/                  操作日志查询
│   │   ├── system/                 系统信息（运行时 / 各表行数 / 脱敏配置快照）
│   │   ├── token/                  JWT 签发与校验（双受众）
│   │   └── health/
│   ├── shared/                     ← #655 起已删除：数据在库里，配置同步只走管理端
│   └── swagger/
│       ├── setup.ts                文档挂载（抽成函数，好让测试也生成一次来验分组/权限/悬空 $ref）
│       ├── models.ts               文档用的响应模型
│       └── emit.ts                 ← 离线产出 openapi.json
├── scripts/                        配置同步（config-export / config-import + lib/config-sql.cjs，表分组在 lib/config-tables.cjs）+ 地图/角色迁移脚本
├── test/
│   ├── e2e.cjs（真实起服务 + 真实 HTTP 请求）
│   ├── e2e-guard.cjs
│   ├── e2e-mail.cjs（假发信器：入队 / 投递 / 重试上限 / 未启用时禁用）
│   ├── e2e-account-email.cjs（邮箱可见性 / 补录去重 / 发信按账号兜底）
│   ├── e2e-levelup.cjs（升级路径统一 #899：四条路共用 settleLevelUp / data.level 同步 / 满级经验封顶 / 上限缺失兜底）
│   ├── e2e-attr-points.cjs（属性点与自由加点 #833：建号 1 点 / 20038 · 20037 两码 / 四维进面板 / 洗点扣费与归零 / 存量补发幂等）
│   ├── e2e-mail-expiry.cjs（收件箱保质期 #439：ttl 三态写入（不传 = 30 天 · 0 = 永久）/ 读口即时消失 / 过期单封操作按不存在 / 清理判据：没领奖励不删（绑定元宝也算）·三样都没有才删 / 批量上限跨批；17 条断言）
│   ├── e2e-ui-effect.cjs（特效 #594 升级 + #634 掉落光效六档：观察员可读不可写 / seed 出厂值与顺序 / 没有新建·删除 / 数值边界 / key 404 / 保存追账 / 快照即最新 / 审计 / 文档契约）
│   ├── …（其余 e2e-*.cjs 与 package.json 的 test:e2e* 一一对应，这里只列常用几套）
│   └── config-sync.cjs（配置快照：分类守点 / 值转义 / 往返 / 改动同步 / 坏文件拒绝）
├── openapi.json                    机器可读契约（提交进仓库）
├── data/                           SQLite 数据文件（不进版本库）
└── .env.example · package.json · tsconfig.json · tsconfig.build.json
```

## 配置同步：多机各自跑本地时怎么对齐（#653）

配置存在库里，而**种子只对空库生效**（所有 `seedRow` 都是 `INSERT OR IGNORE`）——
改完种子推上去，对方 `git pull` 重启后库里那行还在，种子被整行跳过，一个值都不会变。
要生效只能删库重建，而他那份库里有账号和角色存档。

所以配置走**导入导出 SQL**，不碰种子、也不碰运行时数据：

```bash
#1518 起没有出厂快照文件，也没有命令行导出/导入入口。
源机器：管理端「系统信息」→ 导出配置快照（下载 SQL 文本）
目标机器：管理端「系统信息」→ 导入配置快照（整表替换；账号与角色存档保留）
# 然后重启服务端（配置在进程内存里有副本）
```

| 命令 | 作用 |
| --- | --- |
| 管理端导出配置快照 | 库 → SQL 文本（只读导出，服务在跑也能导） |
| 管理端导入配置快照 | SQL 文本 → 库（整表替换，一个事务） |


**哪些表进文件**：唯一分类处是 `scripts/lib/config-tables.cjs` —— 51 张配置表 + 40 张运行时表。
账号 / 角色存档 / 审计 / 世界怪物实例永远不进。库里出现**没归类的表**时导出
直接报错（新加表忘了分类，比漏同步更难查）。

**为什么是整表替换而不是 upsert**：upsert 表达不了删除。配置里删掉一条之后，upsert 会让
对方那行永远留着。所以每张表都是 `DELETE` + 逐行 `INSERT`，文件即快照。代价是**文件必须是
全量的**，所以导入前会校验：格式标记、表清单完全一致、每张表恰好一条 `DELETE`、不含运行时表
—— 少一张就拒绝（否则那张会被清空）。

**三道自保**：导入前把当前配置留档到 `data/backups/config-before-import-<时间>.sql`；
导入前校验；导入后**重新生成一份快照与文件逐字节比对**（不是「没抛异常就算成功」）。

> 导入后必须**重启服务端**：`RuntimeConfigService` / `CombatWeightsService` 在启动时把值装进
> 进程内存，实时进程 3101 也是各自的副本。单进程本地开发重启 3100 即可，四容器部署要连
> `server-realtime` 一起重启。

**例外：新功能的出厂「行」**。整份快照只在**空库首启**灌一次，所以「这批功能需要几条新配置行」
不能只靠改快照 —— 存量库重启后那几行就是不存在。这类情况走**一次性补数据**：
`seedMoneyItemsOnce` / `seedLevelScrollsOnce` / `seedLevelCurvesOnce` / `seedCombatStatusesOnce`，
取值在 `common/constants/*-seed.ts`，靠 `config_meta` 的 marker 只跑一次（跑第二次会把运营
删掉的行又长回来）。口径统一是 **`INSERT OR IGNORE` 补行 + 只在出厂空值时才写值**。

同一个套路还有一个**不补配置行、补角色存档字段**的：`seedSkillPointsOnce`（#828）——
老档案没有 `data.skillPoints`，启动时按 `roles.level` 补一次（已有该字段的一律不碰，
坏 JSON 跳过，不推 revision）。它与上面几个的差别只在「补的是玩家的数据」，
所以口径要更保守：**只补缺省，绝不重算**（详见 `docs/22` §2.5.1）。

`seedAttrPointsOnce`（#833）与它同形：老档案没有 `data.attrPoints`，按 `roles.level` 补一次，marker 是 `config_meta.attr_points_seeded`。**只补「可分配点数」，不替玩家加到某一项上** ——
那是玩家的选择（`docs/23` §9.1）。

## 数据模型

数据表全部由 `DatabaseService` 在启动时 `CREATE TABLE IF NOT EXISTS` 建出；**存量库靠 `ensureColumn`（PRAGMA table_info）补列**，不需要迁移脚本。

| 表 | 存什么 | 关键点 |
| --- | --- | --- |
| `accounts` | 玩家账号 | 口令存 scrypt 摘要；`status` 封禁位；**`token_version`** 令牌版本号 |
| `roles` | 角色 | `data` 列存客户端 `entities/Role` 的 **JSON 字符串**；索引字段（id/name/occupation/sex/level）另落列；**`revision`** 乐观锁版本（#820 起请求**必须**带基线，缺了 400/40000；落库再由 `WHERE id = ? AND revision = ?` 复核，不一致 20006）；`data.schemaVersion` 是存档结构版本（#818，进游戏时惰性迁移，`make migrate` 批量落库）；**`corrupted`** 标记坏档（#819，置 1 时该角色进不了游戏，修好 JSON 自动清）；`online_role_id` 由账号侧指向当前在线角色 |
| `admins` | 管理端账号 | 独立于玩家账号体系；`role`（super_admin / admin / viewer）；**`token_version`** |
| `audit_logs` | 操作日志 | 动作 = 接口 `operationId`；`detail` 落请求体（已打码）；`success` / `status_code` / `actor_name` / `target_id` / `path` |
| `announcements` | 公告 | 标题 / 正文 / `level`（`important` 优先展示）/ `enabled`；`starts_at` / `ends_at` 组成生效时间窗，**「生效中」的判据就是这三列**（建了 `idx_announcements_window`） |
| `mail_queue` | 邮件投递队列 | **渲染后的**标题与正文（冻在入队那一刻）/ `status` / `attempts` / `next_retry_at` / `last_error`；发信接口只入队，投递由后台调度器做 |
| `world_monsters` | 世界权威的怪物实例 | **服务端持有怪物状态**：instanceId（`m<mapId>_z<zone>_<n>` 发牌、带区段、跨重启稳定）/ zone_id / mapId / monsterKey / 出生点 x,y / hp / alive / killed_at / respawn_at；tick 检查重生 + dirty 批量落盘 |
| `zones` | 区服（#295 阶段二） | 一行 = 一个游戏区；注册时选定归属区（`accounts.zone_id` 引用）；合并区在 `merged_into` 打去向标记（不删行，历史可查）；一区 seed 恒在（id=1，默认区） |
| `guilds` | 帮会（#388） | 帮会名**全局唯一**；`leader_id` 是帮主的**第一份身份**（第二份是 `guild_members.rank='leader'` 那行，转让必须同一事务改两处）；`level` / `funds` 只占位（等级与资金业务未做）；人数上限**不在这里**，走 `GUILD_MEMBER_LIMIT` 配置 |
| `guild_members` | 帮会成员（#388） | `PRIMARY KEY (guild_id, role_id)` + **`role_id` 唯一索引** —— 「一个人只能在一个帮会」是库约束，不是业务自觉（并发两次入帮靠自觉必然留下两条）；`rank`（leader / vice / member）。副帮主名额 `GUILD_VICE_LIMIT_DEFAULT = 1`（#871），**任命与卸任同一个接口** `POST guilds/me/rank`，只有帮主能调，`rank=leader` 不收（换帮主必须走转让） |
| `guild_applications` | 入帮申请（#388） | `PRIMARY KEY (guild_id, role_id)`：**重复申请只覆盖留言**，不会堆出两条待办；拒绝 = 直接删行（不留记录）；通过 = 写成员行 + 删申请 + 清掉申请人挂在别处的申请（同一事务） |
| `role_friends` | 好友关系（#389） | **镜像两行**：A↔B 各一行（`PRIMARY KEY (role_id, friend_id)`），`status`（pending / accepted）+ `requested_by` 记发起人。所有查询都是一次主键前缀查，不必 `OR` 两方向再判方向；代价是同意 / 拒绝 / 删除要**成对改**（一律走事务）。只有两态，**没有拉黑**（本项目无私聊，多一态只会让每处查询多记一个合法值） |
| `role_enemies` | 敌人标记（#389） | **单向一行**：`PRIMARY KEY (role_id, enemy_id)`，我标我的，对方既不知道也不受影响（没有通知、不需要事务）。关系优先级里敌意压过同帮与好友 |
| `quests` | 任务配置（#396） | 单目标（kill / talk / collect）+ 奖励（绑定元宝 / 经验 / 物品 JSON 列）；`kind` 分主线（一次性）与日常（领奖删行可重接）；`prev_quest_id` 组线性链，环检测在 service（`assertQuestConsistency`）。管理端可增删改，改完随配置快照下发 |
| `quest_progress` | 玩家任务进度（#396） | `PRIMARY KEY (role_id, quest_id)`；`status`（accepted / ready / claimed）+ `progress` + `reset_day`。kill 由实时进程发 `monster:killed`、任务服务订阅后写（#401 起走总线），talk 由 NPC 对话推进，collect 在交付时查背包；main / daily / weekly 领奖后都留 `claimed` 行（#815：删行会抹掉「这一轮领过」的证据）。`reset_day` 存**本轮起点天号**：日常 = 那天、周常 = 本周周一（#864），落后即过期（`submit` 返 20033），跨轮再接时原地覆盖重置。放弃（#865）删非 claimed 行 |
| `role_positions` | 角色位置快照（#862/#863） | `PRIMARY KEY (role_id)` + `map_id` / `x` / `y` / `updated_at`。**唯一写者是实时进程**（`PlayerPresenceService` 按 `rolePositionPersistMs` 默认 1 秒节流，坐标没变不写，`dropAccount` 删行），存档进程只读它判「有没有站在 NPC 旁边」（新鲜度窗口 10 秒）。运行时投影，不进 `config-sync` |
| `achievements` | 成就配置（#401） | 条件（`condition_type` / `target` / `count`）+ 奖励（绑定元宝 / 经验 / 物品 JSON 列）+ `category` / `sort_order` / `hidden`；出厂行由管理端导入的配置快照带进来，管理端可增删改，**有玩家记录拒删** |
| `role_achievements` | 玩家成就记录（#401） | `PRIMARY KEY (role_id, achievement_id)`；**只有累计型写 `progress`**（状态型查询时现算，故没有行也正常）；`achieved_at` 非空 = 可领、`claimed_at` 非空 = 已领；达成后不再累加，行不会因达成而删除 |
| `equip_aligns` | 装备外观对齐几何（#513） | 一行 = 一件衣服 / 一把武器 / 一套裸模的**外观**几何：`id` 形如 `cloth:cloth_1` / `weapon:weapon_1` / `role:1`；`out_positions` 是 8 个方向的 `[x, y]` JSON；`out_manual = 1` 表示绝对位置（武器的渐进语义）；**没有行 = 用客户端配置里的值**，所以「重置」就是删行 |
| `role_mails` | 游戏内邮件（#429 / 频道 #436 / 保质期 #439） | `id` 主键 + `role_id`（外键级联）；`channel`（四枚举：system / reward / social / combat，默认 system，与来源标签 `kind` 分工）/ `kind` / `title` / `body` / 附件（`bind_gold` / `exp` / `attachments` JSON 列）+ `read_at` / `claimed_at` + `expires_at`（毫秒时间戳，NULL = 永不过期，由投递方在 send 时给 `ttlMs`）。**与 `mail_queue` 无关**（那张是外发 SMTP 投递队列，其 `MAIL_RETENTION_DAYS` 是投递记录的保留期，与收件箱保质期是两件事）。附件在领取时才入包；`claimed_at` 为空且带附件的行拒绝删除；**带未领附件的行即使过期也不清理**（过期不等于替玩家扔奖励），清理任务每轮最多删 `MAIL_PURGE_BATCH` 条；索引 `(role_id, created_at DESC)` 取箱、`(role_id, claimed_at)` 数未领 |
| `world_meta` | 世界代际（#295 阶段二） | 单行表（id 恒为 1）；合并区时 `epoch`+1，两个进程的世界内存靠轮询它作废旧状态（跨进程的「库被改写过」信号） |
| `map_spawn_areas` | 刷怪区（#295 阶段一 / #667 后台绘制 / #1559 定时刷新） | **管理端地图页拖框绘制**（`POST/PATCH/DELETE /admin/maps/:id/spawn-areas`），TMX 的 monster 组不再是来源；每区配 `min` / `max` / `refresh_sec`，按**自然时间**对齐检查（30 秒 = 每分钟 `:00/:30`，3600 秒 = 每个整点）：到点清尸体，存活数低于 `min` 随机补到 `min~max`；平时每秒只裁超额与孤儿（改小 / 删区 1 秒内收敛）。启动预加载「本片活区 × 有区的图 × 公共线」，公共线不卸载。实例的归属区记在 `world_monsters.area_id` |
| `role_level_curves` | 角色等级曲线（#786） | 主键 `(curve, seq)`：4 条独立曲线（`exp` / `hp` / `attack_max` / `defense_max`）× 6 段，每行 = 一段的 `from_level` / `to_level` / `start_value` / `per_level` / `accel`；段内 `start + per_level×k + accel×k(k-1)/2`（`k = level - from_level`），超出末段外推，所以上限调大不用改曲线。蓝 = 血/2、回血 = 血/100、攻防下限 = 上限×0.7、三系同值全是派生的。**只可改不可增删**（非末段改 `to_level` 会联动下一段 `from_level`）。旧的 `level_exps` / `growth_segments` / `role_levels`（#655 逐级 60 行）已随 #786 下线并 `DROP TABLE` |
| `growth_scalars` | 成长标量参数（#256） | 等级上限 / 经验节奏 / 自然回蓝 / 泡点 / 暴击 / **属性点系数与洗点花费（#833）** / **等级差压制系数（#834）**；各键取值域见 `GROWTH_SCALAR_SPECS`；改 `roleMaxLevel` 会把四条曲线末段 `to_level` 一起拉平 |
| `ranks` | 军衔配置（#250） | 阶数序列固定（1..100），只可改不可增删；衔名 / 大段名 / 晋升价格 / 八项属性（出厂 = rank-seed 展开，#590） |
| `equipments` | 装备基础件配置（#252 / #773） | 主键是基础件 id（如 `cloth_1`，变体在 `equipment_variants`）；部位 / 等级需求 / 售卖价 / 八项属性；**可新建 / 删除**（新建连带展开全部变体，删除连带删变体与工作台几何；商城在架时拒删） |
| `drugs` | 药品配置（#253） | 主键是药品 id（如 `drug_hp_1`，被掉落表与背包引用）；名称 / 描述 / 售卖价 / 堆叠 / 冷却 / 四项回复量（effects 按键求和）；id 清单固定，只可改不可增删 |
| `items` | 物品与材料配置（#255） | 主键是物品 id（如 `material_hide`，被掉落表与脚本引用）；只收 MATERIAL / OTHER 大类；名称 / 描述 / 售卖价 / 堆叠；id 清单固定，只可改不可增删 |
| `money_items` | 货币道具（#785） | 主键是道具 id（如 `money_bind_gold_100`，派生自「币种 + 面值」）；`currency`（恒为 `bindGold`，**就是存档账本字段名**；取值域外的行整条丢弃）/ `amount`（面值）/ 名称 / 描述 / 图标 / 堆叠 / 售价；使用走 `POST roles/:id/money-use`，金额与币种**直读本表**（客户端只报格子）；**允许增删改**（运营道具表），删行后背包旧格子变 `20023`「认不出的道具」 |
| `level_scrolls` | 升级卷轴（#787） | 主键是道具 id（`level_scroll_1` … 出厂 7 卷，或按区间派生的 `level_scroll_<下限>_<上限>`）；`min_level` / `max_level` 是**可用等级区间**（两列可改的数，「每 1000 级一卷」只是出厂切法）；`max_stack` / `sell_price` / 描述 / 图标。使用走 `POST roles/:id/level-scroll-use`：**硬性 +1 级、不扣经验**，区间与 +1 一律读本表；区间外 `20025`、到等级上限 `20026`、格子不是卷轴或区间配置坏 `20024`；**允许增删改**，改区间即时生效，`id` 不可改（改 id = 换一件物品） |
| `return_stones` | 回城石（#1780） | 主键是道具 id（缺省按目标图派生 `return_stone_<图id>`）；`target_map_id` 指回 `maps.id` 且**必须是安全图**（`type = 0`，改类型 / 删图前地图域会反查引用并 409）；落点不另配 —— 用目标图的复活点（`maps.revive_cx/cy`）。`max_stack` 上限 9999、`sell_price` 出厂 0（不可回收）。使用走 `POST roles/:id/return-stone-use`：目标图 / 是否安全 / `allow_recall` / 复活点**一律现读库**，失败 `20032` 格子不对 / `20033` 已经在该图 / `20035` 目标图不可用，且**都不扣数量**；成功只写 `data.mapAt` 并扣 1 —— 客户端随后走既有换图链路，因为位置已是目标图所以免门槛、免传送费、免冷却，也不受「战斗中禁止传送」限制。**允许增删改**；`id` 不可改（改 id = 换一件物品） |
| `monsters` | 怪物基础数据（#258） | 主键是怪物 key（怪物种子 `monster-seed.ts` 的关联键，被地图刷怪点 / 掉落表引用；#588 起客户端无副本，数值随快照下发）；名称 / 等级 / 定位 / 生命 / 六项攻防区间；**世界播种与伤害结算直读本表（改值即时生效）**；key 清单固定，只可改不可增删 |
| `npcs` | NPC 基础数据（#258） | 主键是 NPC id（Tiled 对象组的关联键）；名称 / 对话文案（seed 为空串，客户端暂无对话数据形态）；id 清单固定，只可改不可增删 |
| `skills` | 技能配置（#367） | 主键是技能 id；**角色与怪物同表**，`owner`（`role` / `monster`）区分并可按归属筛选；分类 / 目标类型 / 动作 / 特效 / 冷却 / 耗蓝 / 距离 / 等级 / 伤害系数（JSON，下标 = 等级 - 1）/ 挂载状态 `status_id` / **释放限制**（`require_target`；动作锁 #1749 起一律跟随动画、已不可配）/ **战斗扩展**（`crit_rate` / `crit_damage` / `def_ignore` / `push_distance` / `push_chance` / `second_hit_ratio` 两段连击系数 / `pull_distance` 拉人距离，后两者互斥且推优先）；跨字段约束在 service（状态型必须挂状态、主动至少一条倍率、`status_id` 必须存在）；**怪物技能（9000 段）可增删**（角色技能清单固定，id 被技能栏 / 快捷键 / 存档引用；被怪物挂载引用中的行拒删）；**玩家技能等级只由 `POST /roles/:id/skill-upgrade` 推进**（#828：花费 = 当前等级点、上限 = 伤害系数档数） |
| `statuses` | 状态配置（#367 / #1713） | 主键是状态 id（被 `skills.status_id` 引用）；`owner` 同上分流；时长 / 来源 / 图标 / 身上特效（`effect_id` 关联 `skill_effects` 的一行，#1685，不受本次改动影响）/ **按等级属性调整倍率** `levels`（`1.1` = ×1.1，100 血 → 110；`0.9` = ×0.9；多条相乘，管理端填的就是库里那个数）/ `control_flags`（`stun` / `root` / `silence`）；~~`combat`（格挡概率 / 格挡系数 / 防御倍率 / 攻击倍率）与 `kind` / `max_stacks` / `tick_ms` / `tick_effect`~~ 暂时放置：重复获得只刷新持续时间，不再叠层与周期结算。重开条件见 [22 篇](../docs/22-战斗与技能重构设计.md) §2.3；JSON 列解析出口是 `common/config-json.ts` 与 `common/constants/status-level-ratio.ts`；id 清单固定，只可改不可增删 |
| `monster_skills` | 怪物技能挂载（#372） | 复合主键（`monster_key` + `skill_id`）；一只怪放哪些技能、`priority`（越小越先）、`cooldown`（秒，NULL = 用技能自身的冷却）；**整份替换**（PUT 这份清单就是全部，空数组 = 只普攻）；校验技能必须存在且 `owner=monster`、同怪不重复挂 |
| `fashions` | 时装配置（#257） | 主键是时装 id（出厂在配置快照里，如 `cloth_2`）；名称 / 描述 / 售卖价 / 获得渠道（复用 AcquireChannel，seed 默认 unavailable）/ 八项属性（seed 全 0）；`icon` / `in_res` / `out_res` 资源路径可改（管理端图片选择器）；id 清单固定，只可改不可增删；**角色存档的 `fashionCloth` 存的就是这里的 id**（#377 穿戴系统，null = 没穿） |
| `mall_categories` | 商城分类（#758） | 运营自建的陈列分组（id 服务端生成 `mc_*`），只带显示名与排序；**允许动态增删**的配置表，分类下还有上架商品时拒删（409 50028） |
| `mall_goods` | 商城上架商品（#758） | 主键是商品 id（装备变体 id）；运营手动上架/下架，只存**售价**与**购买等级**两个运营字段（名称/图标/部位是装备数据）；购买链路与快照同读这张表；**允许动态增删**（同分类一起接手老 mall_prices 的「唯一可增删」定位） |
| `drop_tables` | 掉落表（#254） | 主键是表 id（`[a-z][a-z0-9_]{0,49}`）；`picks`（捞取次数）与 `entries`（goodId / 权重 / 概率 / 数量区间）都是 JSON 列，结构校验在 service（goodId 必须在生成物 ITEM_LABELS 里）；**允许动态增删的配置表**（同 mall_prices 定位），被 `monster_drops.table_id` 引用中的行拒删；seed 三张具名表 common / elite / boss + default 兜底 |
| `monster_drops` | 怪物掉落（#254） | 主键是怪物 key（怪物种子 `monster-seed.ts` 关联键）；`source` 三选一：`table`（引用 drop_tables）/ `entries`（内联条目 + 必填 picks）/ `none`（清空）；key 与怪物一一对应，只有 list + PATCH 整份替换，不可增删 |

**角色数据是「不透明文档」**：服务端**不复制**游戏配置，只校验结构 / 归属 / 数量上限 / 重名，内容原样存。
原因与代价见 [FAQ.md](FAQ.md#服务端为什么不校验角色数据的内容)。

文档里唯一例外被单独校验的是**新手引导进度**（`guide`，#402）：`step` 必须是整数且不超过体量上限
（`ROLE_GUIDE_STEP_MAX`，与等级上限同性质，**不是「客户端的引导配置有几步」**）、
`done` / `skipped` 必须是布尔、多余字段丢弃；**没有这个字段时服务端不会补默认值** ——
客户端正是靠「文档里有没有 `guide`」区分老号（视为已完成，不弹引导）与新号。

⚠️ 读写路径态度不同：**读取容错**（坏数据当空对象），**编辑必须严格解析、失败即报错** ——
用空对象兜底去写会把玩家的背包/装备清空（踩过的坑，e2e 里钉了断言）。

## 内部边界：跨模块调用走白名单边

模块按职责分域：**gateway**（`realtime/`：HTTP 取票 + WS 入口 + 伤害结算）、**world**（`world/`：怪物实例与 tick）、**combat**（`combat/`：属性汇总与比对**纯函数**）、**存档**（`auth/` `roles/` `admin/` 与仓储层）。规矩有三条，全由 `tools/audit-server-boundaries.cjs` 机器把守：

- **跨域 import 走白名单边**：不在这张表里的跨模块引用，CI 直接 fail —— 加新边 = 改 `ALLOWED_EDGES` / `REPO_EDGES` = 有意识的决策，而不是顺手 `import` 一下；
- **仓储只由全局 `DatabaseModule` 装配**（仓储都在它那里 provide + export）：业务模块的 providers 里再注册一个同名仓储类，会与全局单例并存出**第二个实例**（mail 踩过：本地又注册了一遍 `AccountRepository`）；
- **combat 只许引基础层**（common / shared / config）：它被存档与结算两侧引用，往上引任何实现都会成环。

## 进程拆分：存档进程与实时进程（#175）

同一份代码、两个入口，按需装配（`AppModule.register({ realtime })`）：

| | 存档进程（`main.ts`） | 实时进程（`main.realtime.ts`） |
| --- | --- | --- |
| 端口 | `PORT`（默认 3100） | `REALTIME_PORT`（默认 3101） |
| 监听地址 | `SERVER_HOST`（空 = 所有网卡） | 同左（**必须一致**，否则手机会「能登录、一进图就掉线」） |
| 装载 | 全部 HTTP 模块（玩家 / 管理端 / 公告 / 邮件 / 备份） | 实时通道 + 取票 + 世界权威 + 结算 |
| 默认形态 | `REALTIME_EMBEDDED=true` 时**兼载**实时模块（单进程，本地开发与全部 e2e 的形态） | 只在独立部署时起 |

- **客户端零改动**：取票与 WS 走同一个 `/api/realtime*` 路径前缀，部署时 nginx 按路径把这一段反代到实时进程 —— `configs/network.ts` 的单一来源约定不破；
- **踢下线跨进程**：管理端在存档进程清 `online_role_id`（库），实时进程按 `REALTIME_KICK_POLL_MS` 巡检发现连接对应的账号已无在线角色 → 主动断开（`4000`）。内嵌形态下同样生效（补上「踢下线不立即断 WS」的欠账）；
- **令牌作废天然跨进程**：`token_version` 每次请求对库比对，两进程各读各的库就是同一份真相；
- **存储**：两进程共享同一个 SQLite 文件（WAL + `busy_timeout`，见根 FAQ「为什么选 SQLite」）—— 实时进程写 `world_monsters` 与结算血量，存档进程写账号 / 角色表，各写各的表。

## 怪物 AI 与技能释放（#323 / #372）

怪物的**行为权威在服务端**（`MonsterAiService`，tick 100ms / 广播按 100ms 节流，#768 起 10Hz）：
目标选择、追击、待机游走、普攻、以及**放技能**都由服务端决定，客户端只做演出。

- **技能从表里来**：`monster_skills` 决定「这只怪放哪些、什么顺序」（先状态型 buff、再伤害型，
  同类型内 `priority` 升序、同优先级按技能 id 稳定排序），`skills` 提供动作 / 特效 / 倍率 / 距离 /
  施法硬直，`statuses` 提供状态时长与数值修正。三者都**读库 + 1 秒 TTL 缓存** ——
  管理端改完最多 1 秒生效（两个进程只能靠共享 SQLite 交换改动，没有通知通道）；
- **`casts` 帧**：`{ instanceId, skillId, statusId? }`。客户端据它播动作与特效，
  **不带伤害**（数值权威在 `hits` 帧），所以状态型技能（没有伤害）也能被演出来；
  普攻没有单独的出手事件，客户端用 `hits` 反推并跳过已被 `casts` 覆盖的实例；
- **状态在服务端真的生效**（#1713 收口）：按等级属性调整倍率在 `summarizeOnlineAttributes` 里一次算清，
  控制标记在出手闸与 `pos` 帧各判一次；到期惰性清理、重复获得只刷新持续时间；~~攻防倍率 / 格挡~~
  暂时放置（重开条件：重新设计状态战斗修正字段与两端结算口径）；
- **两侧都能挂状态（#826 第三批）**：怪打人时限伤技能把 `status_id` 挂到**被打的玩家**身上
  （`role_status` 落库，跨进程 / 跨重启活着），同时给本人推一帧 `statuses` 快照 ——
  不推的话他要等下一次出手被 `rejected: "stunned"` 拒了才知道自己被控。玩家打怪方向相反：
  技能命中后按 `status_id` 挂到**怪**身上，状态住 AI 运行时的 `Map`（不落盘：冻结 / 重生即重建）；
- **控制标记（#826 第三批 / #1713 收口）**：`control_flags` 的 `stun` 既禁移动也禁出手、
  `root` 只禁移动、`silence` 只禁出手；~~周期伤害（`tick_ms` / `StatusTickService`）与叠层~~
  暂时放置：`role_status.stacks` / `ticked_at` 只是历史存档列，已无人消费；重开条件见 [22 篇](../docs/22-战斗与技能重构设计.md) §2.3；
- **施法硬直**：动作锁一律跟随动画（#1749，`cast_lock_ms` 已下线），服务端按运行时 `attackActionTime` 算 —— 期间既不移动也不出手，普攻间隔一并推后；
- **刻意不做的**：怪物位置不落盘（持久真相是出生点）、玩家位置不权威（客户端节流上报当 AI 输入）、
  怪物不消耗魔法值。

## 认证与权限

两层，**都在守卫里，业务代码禁止写角色判断**：

1. **受众**（`AuthGuard`）：令牌里的 `aud` 是 `player` 还是 `admin`，守卫按接口要求校验；
   并且**每次请求都回查一次库** —— 封禁 / 删除 / 改口令因此即时生效，不用等令牌过期
2. **权限点**（`PermissionGuard`，注册在 `AuthGuard` 之后）：直接用 `request.user.role` 不再查库

权限点的唯一来源是 `src/common/constants/permission.ts`：

| 角色 | 权限 |
| --- | --- |
| 超级管理员 `super_admin` | 全部（含「管理管理员」与「重置管理员密码」） |
| 管理员 `admin` | 除「管理管理员」外全部 —— 管理员之间不能互相提权 |
| 只读观察员 `viewer` | 只看：概览 / 账号列表与详情 / 角色列表与详情 / **公告列表** / **养成配置列表** / **区服列表** / **帮会列表**（**看不到操作日志、系统信息，也看不到邮件投递记录与玩家举报**） |

> 公告为什么给观察员留了**只读**：它是面向全服的公开内容，读了不等于能改；而「发布 / 编辑」是单列的
> `announcement:write`（对外发声，会直接推给玩家），观察员拿不到。
>
> 邮件**反过来**不给观察员（`mail:read` 不在它的六个读权限里）：投递记录里有玩家的**邮箱地址**，
> 属于个人信息 —— 观察员的定位是看业务数据，不该顺手拿到一份可导出的玩家联系方式。
> 这条界线看起来像「只是又一个读权限」，很容易顺手加错。

**加管理端接口必须用 `@ApiAdminDoc({ permissions: [Permission.X] })`** —— 它同时落三处：
① 文档说明 ② `x-olua-permissions` 扩展（给机器读）③ `RequirePermissions` 运行时元数据。
**漏了就是真放行**（曾只写文档不校验，权限全放行，被 e2e 抓出）。

拒绝时：无权限 `403` + 业务码 **30006**；保护性拒绝 `403` + **30007**（**最后一个启用中的超管**不能降级 / 停用 / 删除）。

## 接口与契约

接口按「谁能调」分三组（`common/constants/swagger-tags.ts` 声明，顺序即展示顺序）：

| 分组 | 数量 | 令牌要求 |
| --- | --- | --- |
| 公共接口 | 7 | 无需令牌（健康检查、玩家注册登录、管理员登录注册、拉取生效中的公告、**拉取活区列表**） |
| 客户端 | 65 | `player` 令牌，只能操作自己账号的数据 |
| 管理端 | 174 | `admin` 令牌 + 每个接口各自的权限点 |

**分组是按「方法」标的，不是按控制器**：一个控制器里常同时有公共与需登录接口（例如 `auth` 的 `register/login` 属公共、`me` 属客户端）。
所以**控制器不写类级 `@ApiTags`**，统一用 `common/decorators/api-doc.decorator` 的组合装饰器；
并且 `createDocument(..., { autoTagControllers: false })` 必须关掉（默认 `true` 会拿控制器类名当分组，文档里会多出一堆
`Health` / `Auth` 之类的类名分组）。e2e 钉了「每个接口恰好属于一个分组」。

### 改接口 = 改服务端 + 重新生成两端

```bash
cd server && npm run gen:api     # = swagger:emit + node ../tools/gen-api.cjs
```

**唯一的代码生成方向**：

```
server/src（控制器 + DTO + 装饰器）   ← 唯一手写的地方
      │ npm run swagger:emit
      ▼
server/openapi.json（提交进仓库的契约）
      │ node ../tools/gen-api.cjs
      ▼
client/assets/ui/utils/net/{ApiRoutes,ApiModels,Api}.ts
admin/src/api/{routes,models,endpoints}.ts
```

生成器认文档里的这几个字段（由装饰器写入，不靠猜）；完整的字段表见
[../README.md 的「改接口 = 改服务端 + 重新生成」](../README.md#4-改接口--改服务端--重新生成)。
生成物禁止手改，`../tools/audit-api-generated.cjs` 会逐字节盯着。

## 运营与安全底座

四块能力放在一起说，因为它们是同一批补上的运营缺口：

### 口令管理

- 玩家**没有找回流程**，只能客服在管理端重置；管理端注册码由 `ADMIN_REGISTER_CODE` 控制
- 管理员**改自己的密码**走「我的账号」（要验证原密码），成功后服务端**下发新令牌** ——
  否则库里版本号已 +1、旧令牌当场失效，改完立刻被自己踢回登录页
- 改密与版本号自增写在**同一条 SQL** 里，避免「口令改了但版本号没加」的半截状态

### 令牌主动作废

无状态 JWT 光改口令踢不掉旧令牌，所以 `accounts` / `admins` 各加一列 `token_version`：
签发令牌时写进载荷（`ver`），`AuthGuard` 每次请求回查库比对，不符就 `401` + 业务码 **40103**。
存量令牌没有 `ver` 字段按 `0` 处理（向后兼容，不需要清库）。

### 登录限流

- **纯函数 + 内存计数器**：判定全在 `common/utils/rate-limit.util.ts`（`afterFailure` / `lockedForMs` /
  `remainingAttempts` / `describeWait`…），计数在 `LoginThrottleService` 的 Map 里（`u:<小写用户名>` 与 `i:<ip>`）
- **两个维度**任一超限即锁；**达阈值时计数归零**（锁定期满从 0 重算）—— 把「误锁之后一错再错」的体验问题，
  换成「爆破速率上限 = 阈值 ÷ 锁定时间」
- **用户名去空格 + 转小写**后再计数，换个大小写绕不开限流
- `maxFailures <= 0` = 关闭该维度（e2e 正是靠它把 IP 维度放宽到 1000，才能单独验用户名维度）
- 不落库：这是短命速率状态，落库只会带来写放大与垃圾；代价是进程重启归零，单实例 SQLite 可接受，
  将来换 Redis 接口形状不变

### 踢下线

只清 `online_role_id` 是拦不住人的 —— 玩家本地还在跑，1.5 秒后照样把存档推上来。
所以 `RolesService.save` 加了一道判定：**推上来的角色必须仍是账号当前的在线角色**，否则 `409` + 业务码 **20007**。
判定放在**乐观锁之前** —— 被踢的玩家该看到「回选角」，而不是反复重试「版本冲突」。

### 操作审计

- 只看 `POST/PUT/PATCH/DELETE`，跳过 `@Public()` 与玩家令牌。**读接口不记** —— 否则翻一页列表就把日志刷满
- **动作就是接口标识**：`@ApiAdminDoc({ operationId })` 顺带 `SetMetadata(AUDIT_ACTION_KEY, operationId)`，
  于是「文档里的接口标识」与「日志里的 action」永远是同一个字符串，**新增接口零额外工作**
- **登录成功与失败都记**（那时还没有已认证的操作人，所以操作人留空、把尝试的账号名放进 `detail`）
- **敏感字段递归打码**：字段名命中 `/pass(word)?|secret|token|registercode|credential/i` 就换成 `***`，宁可多打
- **绝不影响主流程**：`record()` 内部吞掉一切异常（日志表写不进去也不该让一次封号失败）；超量时每写 200 条顺手清一次最旧的
- 目标名字用相关子查询取当前值（一张表打三种目标，JOIN 要写三段 UNION），目标已删就显示「（已删除）」+ id

## 测试与回归

六十八套 e2e 都是**真实起服务进程 + 真实 HTTP 请求**（不是 mock），
外加一套 `config-sync` 是纯脚本测试（配置快照不经过 HTTP，起服务只会把两类问题混在一起）：

| 脚本 | 断言数 | 覆盖 |
| --- | --- | --- |
| `test/e2e.cjs` | **248** | 注册登录 / 角色 CRUD 与重名 / 保存与切换在线 / 越权与令牌受众隔离 / 管理端全流程 / **文档三组分类与每个接口的权限标注** / 只读观察员越权 / 超管保护 / **公告的公共拉取与生效时间窗** |
| `test/e2e-role-corrupted.cjs` | **22** | 坏档（#819）：坏 JSON 拒登 20029 + `corrupted=1` + 字节原样保留 / 修好自动解封 / 在线期间变坏档写入被拒 / 缺字段按空值回填（不再采信客户端那份） |
| `test/e2e-role-optimistic.cjs` | **27** | 乐观锁（#820）：不带 `revision` → 400/40000（存档 + 商城 + 背包 + 成长线四条路径）/ 过期基线 → 20006 且一行不写库 / 并发两次只有一次成功、revision 只 +1 / `UPDATE … WHERE id = ? AND revision = ?` 的静态断言 |
| `test/e2e-guard.cjs` | **283** | 运营与安全底座：口令重置与令牌作废 / 自助改密 / 操作日志落库·打码·筛选·导出 / 用户名与 IP 双维度限流 / 踢下线 / 封禁闭环 / 看板 / 列表排序 / 系统信息与启动自检 |
| `test/e2e-mail.cjs` | **120** | 邮件通道：入队即返回 / 后台投递到已发送 / **指数退避重试与用尽上限后标失败**（原因可查）/ 手动重投把次数归零 / 未配置 SMTP 时整体禁用 / 密钥只报形态 / 模板必填变量缺失即拒发。用**可注入的假发信器**（`MAIL_TRANSPORT=fake|fail`），不需要真实 SMTP |
| `test/e2e-account-email.cjs` | **28** | 玩家邮箱字段：只读观察员看不到也改不了 / 补录·查看·清空 / 格式校验与同邮去重（大小写不敏感）/ 发信按关联账号邮箱兜底 / 契约权限点标注 |
| `test/config-sync.cjs` | **43** | 配置快照导出 / 导入（**不起服务**）：分类守点（新表漏归类当场报错）/ 值转义（单引号·换行·NULL）/ 往返逐字节等价 / 改值与删行能同步过去 / 有五种坏文件被拒绝 / `compare` 能定位到落后的是哪张表 |


```bash
cd server && npm run verify          # 编译 + 全套 e2e（清单自动扫 package.json 的 test:e2e*）+ 生成物一致性
env -u NODE_OPTIONS npm run verify   # 受限终端里要清掉 NODE_OPTIONS
```

改了哪块就优先跑对应那套（改口令 / 审计 / 限流 / 踢下线 / 管理端权限 → `test:e2e:guard`；改邮件 → `test:e2e:mail` 与 `test:e2e:mail-expiry`；改区服 → `test:e2e:zone-*`；改存档迁移 / 乐观锁 → `test:e2e:role-optimistic`、`test:e2e:role-corrupted`；改属性点 / 仓库 → `test:e2e:attr-points`、`test:e2e:warehouse`），
但**提交前 `npm run verify` 都该过一遍**。

## 相关文档

- [FAQ.md](FAQ.md) —— 启动、数据模型、权限、限流与审计的具体问题
- [../FAQ.md](../FAQ.md) —— 跨端机制（地址唯一来源、契约管线、三端联动、环境坑）
- [../README.md](../README.md) —— 项目总览、三端索引、目录结构
- [../admin/README.md](../admin/README.md) —— 消费这些接口的后台
- [../client/README.md](../client/README.md) —— 消费这些接口的客户端
