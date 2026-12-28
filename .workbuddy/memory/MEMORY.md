# olua 长期记忆（索引）

> 只留「照做就对的判据」。细节 → `topics/`；做法 → `.workbuddy/skills/*`。
> **守点体系 2026-12-16 收缩（1f92fa72）**：用户口径「UI 检测全部删除，只保留逻辑校验」——12 个 UI 外观 audit 与 47 个 UI 外观单测已物理删除。下方提到的旧守点名仅代表开发纪律，**不再有自动兜底**；现存门禁 = 17 逻辑 audit + 49 逻辑单测 + e2e + 两端编译，数量以 `audit-count-claims` 现算为准。

## 纪律
- **第一硬规则（#2142）**：TS 只写逻辑/数据，不改 UI 样式。常驻 UI 全部烘进 scene/prefab；TS 只写文本、切 `active`、播动画、绑事件，禁 `new Node`/`addComponent(UITransform|Graphics|Sprite|Label|Button|Layout|Mask)`/`setContentSize`/`setPosition`/`.color=`/`fontSize=`/`fillColor`/`Graphics.*`/非 prefab `instantiate`。
- **数据来源（用户口径 2026-12-17）**：所有数据/数值/配置从后端（快照/服务端）读，客户端 TS 不许写死数据。报错（如 #1857 fail-fast）不许用「客户端写死数据 / 代码手拼兜底」来消——prefab 未注入要修绑定/注入时机，不是退回硬编码。
- UI 静态件只在 prefab，生成器唯一来源；新 prefab 登记 `prefab-catalog.cjs`，引用只走 `lib-parts.cjs`。
- issue → 分支 → PR（写「关联 #n」不写 Closes）→ 门禁绿 → squash → 手动关 issue；gh 一律 `--body-file`。
- 主仓只停 master；改动在 `~/worktrees/olua-<issue>`。worktree 必 `make deps-link` + 从主仓 `cp client/temp/declarations/*.d.ts`。多会话先 `git status`，只 `git add <明确路径>`；合并后 `--ff-only`、删 worktree/分支、推 Gitee+GitHub。
- PUBLIC 仓库：密钥/IP/JWT/证书不入库；`website/` 不动；文档禁写「不做」→「暂时放置 + 重开条件」；待决定项实时问。

## 测试与门禁
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「自己测试」只到 `make client-check`。
- 只校验代码不校验数据；改守点必反证，反证基于 `stripComments` 后同一份文本。**守点只保留逻辑校验（读源码断言行为/协议/接线）；读素材 plist/png、prefab/scene/meta 外观结构的守点按整文件删（用户口径 2026-12-17，#2176）。现存 15 审计 / 50 e2e / 38 客户端单测，数量声明用 `audit-count-claims --write` 同步。**
- **Windows 守点两坑**：① `new URL(import.meta.url).pathname` 在 Windows 拼出 `C:\C:\...` → 用 `fileURLToPath(import.meta.url)`；② CRLF 下正则末尾 `.*$` 遇 `\r` 失配 → 本机假绿/CI(LF)真红。凡按行正则判定的守点，read/source 一律 `.replace(/\r\n/g,"\n")`。
- `make ci-static` 前置三次 `npm ci`；`make e2e-all` 先 `make server-build`；改 src 先 `make server-build`，红时读服务端日志。
- node:sqlite `db.exec(sql, params)` 不绑定参数 → 带参一律 `db.prepare(sql).run(...args)`。
- 加协议字段两端同批（`e2e-protocol-slim`）；下线旧字段 = 建表 + DTO/仓储/缓存 + 客户端回落同批删。
- 管理端列表 `size` ≤100；DTO 只写 `@ApiProperty`，whitelist 会剥字段。
- 工具链：`Grep`、`perl -pi -e`、`curl --noproxy '*'`；BSD `sed -i ''` 异常。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：400 BizException · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null。区上下文：玩家侧零 `zoneId`、取别区 404、管理端 `X-Zone-Id` 必填。
- 启动一行都不写；空表不是 bug、不回落出厂；刷怪 `nextRefreshAt` epoch 网格 + `randomSpawnCount`。
- 配置快照：`config-sync.sql` 跟 git，启动不读、导入只在管理端点；`.db` 永不入库。新增索引列必须同时改建表语句。
- 技能：状态技能无系数/效果强制 0；状态 `levels` 直接相乘；冷却 = 配置秒数×1000；`CAST_TOKENS_PER_SEC = 4`。
- 挂机每帧现算轮转，基础攻击可绑快捷栏；死亡 = 暂停，`AutoBattle.tick`/`tryCast` 都要 `isDead()` 闸。
- 设键即时可用：回调在 `setContextProvider` 注册，图标不挡交互。
- 配置 id 段位：技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999。
- 特效两条：`effect_id` 贴施法者、`target_effect_id` 贴目标/落点；本地与远端都播；`action` 空串 = 整包。
- PVP：`allow_pk` 才生效；`settleOnPlayer` 六道闸；`broadcast()` 遍历源并 `pendingPlayerHits`；AOE 候选池合并排序后只切一次上限。
- 选中/存活唯一出口 `isSelectableTargetAlive`；人物等级 `roleLevelText`；等级标签 `SHRINK`。
- 两端外观键同口径：服务端全字段判据；状态变更走 `RoleStatusService.onChanged` → `presence.invalidateAppearanceOfRole` → 广播那一拍重读。
- 等级压制四处一律 `role.totalLevel`，`gap<=0` 短路为 1。
- 转生：门槛判当前等级；累计 = 当前 + 历次门槛和；`times=max+1`。
- 仓库 28×11 不采信客户端形状；空帧唯一判据 `isBlankFrame`（装备 144px² / 其余 4px²）。
- 客户端配置落库顺序 = 快照 → 几何。

## UI / prefab
- **Win32 原生包 Label 描边/阴影恒无效**（2026-12-28 实证）：Cocos 3.8.7 `native/.../win32/modules/CanvasRenderingContext2DDelegate.cpp` 的 `strokeText()` 是空函数、无 shadow 实现，只有 `fillText()` 有效；编辑器/Web 预览可见描边，打 Windows 包就没。要轮廓只能静态烘替代（偏移黑字层 / 深色底条 / 描边 BMFont），别再改 `_enableOutline` 排查。全仓 Label 字体统一烘 `global.ttf`：`node client/tools/migrate-static-font.cjs`（编辑器回写后会退回系统字体）。
- 同步帧动画必须在入场景后 `play`，否则 `spriteFrame` 恒 null。
- Cocos 编辑器回写可能**删除嵌套实例**（如 MonsterAvatarFramePlate），不是只重排 `__id__`；提交编辑器回写前必须跑 prefab 结构守点，0 dangling / 节点数增加不能证明安全。Windows 下按文件 hash 判幂等一律先 `.replace(/\r\n/g,"\n")`（编辑器 CRLF、生成器 LF）。
- **绝对规则（用户强制 2026-12-20）**：prefab/scene 静态 UI 必须手动在 Cocos 编辑器编辑；禁止使用生成器、禁止保留生成器代码；一次性脚本用完必须当场删除，不提交。`client/tools/gen-*.cjs` 全部删除，守点只校验静态 prefab/scene，不读/不跑生成器。
- `TargetInfo.localID` 只有一段；编辑器回写易物化孤儿副本。改序列化必须 ↔ TS `@property` 一一对应。
- HUD 样板 = BottomBar：子件烘 prefab，根 `@property(Node)` 集中引用，控制器只调 View 数据接口。
- prefab 旧键名 = 绑定等于没绑：迁移残留键 TS 不认识会静默丢弃。
- `@property` 声明类型必须与 prefab 引用对象真实 `__type__` 一致（#2170）：生成器 `b.label()` 返回**节点** id，若组件声明 `Label` 会静默强转 → 写 `.string` 落空、全显示样板值；要么 `@property(Node)` + 运行时 `getComponent(Label)`，要么生成器改塞组件 id。诊断先看 prefab 里该字段指向对象的 `__type__`。

## 仓库 / 远端
- `git fetch origin` 卡 → `git fetch <URL> master` → `--ff-only`（URL fetch 不更新 remote refs）。
- 推 GitHub：**优先 SSH-over-443**（`ssh://git@ssh.github.com:443/WebCoderT/olua.git`，配 `GIT_SSH_COMMAND="ssh -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new"`）；github.com:443 直连常不通、环境代理 502，但 ssh.github.com:443 与 api.github.com（gh api）通。Gitee 用 origin SSH；`gh pr create --head WebCoderT:<branch>`。
- filter-repo 会删 origin，重写后必须重建。死分支判据 = PR `mergeCommit` 在不在 master 历史。

## 素材 / 部署 / admin
- 素材缺图看 DB icon 表 + `images.ts` + `audit-resource-refs`；resources 全量入库（`.meta` 保 UUID）；改名三处同批。`test1`/`test3` 不是垃圾。
- `make optimize-resources APPLY=1`；量化不减显存；改 PNG 重算 trim。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。`--game` 必须显式传 `client/build/web-desktop`，`--resources` 前置 `make image-manifest`。
- nginx-game.conf 单文件 bind-mount 挂 inode：覆盖后必须 `--force-recreate game` 或写同一 inode；rsync 后必须 `nginx -s reload`。
- 网页外壳只由 `client/build-templates/web-desktop/` 控。
- 设计稿 `design/olua-ui/` 全站 38 页：组件只在 ui.css，页面 style 只定位。
- admin：token 唯一来源 `index.css @theme`；`Field` 是 `<label>`；动画唯一入口 `FrameAnimation`；共用算法放 `common/constants/<域>.ts`。

## 口径与登记
- 数字以现算为准：`audit-count-claims --write` 同步文档/skill/website 声明；新增单测分组行要手工挂 docs/13。
- 新 PR 登记、装备等级档、抽奖原文等见 `topics/踩坑速查.md` 末尾。
