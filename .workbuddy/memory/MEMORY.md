# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。细节 / 原因 / 代码行 → `topics/架构不变量.md`、`topics/踩坑速查.md`、`topics/登记清单.md`、`topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- issue → 分支 → PR（写「关联 #n」不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`（`issue close` 不吃 → 先 `comment` 再 `close`）。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」就只到 `make client-check`。要跑 e2e：分支先 `merge --no-ff` 进本地 master，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后同步 + 删分支/worktree。验证只在 worktree（并行会话会 reset 主仓）。多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动。
- 现状 ≠ 正确：按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓：`reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`。反证先 `cp` 备份、结束 `cp` 回来（别 `checkout -- <file>`）；伪造「旧实例」连 `instance` 克隆；反证自带「改动真生效」断言。
- 本地 master 有未推 memory 提交 → 先 `git push <sha>:master` 再开 PR；补推后 `gh pr close/reopen`。

## 测试与门禁（→ `topics/登记清单.md`、`skills/olua-code-quality`）
- 只校验代码不校验数据：形状/字段名/映射/状态机/存在性进断言，数值/次数/位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对（顶格函数组件用 `topLevelFunction()`）；改守点必须反证。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改 src 先 build · 红时先读服务端日志。
- `make ci-static` 的前置是 `$(INSTALL)`，默认 `install-ci` = 三次 `npm ci`（每次必跑，不看依赖有没有变）。`npm ci` 撞上 symlink 的 `node_modules` 会打 `Removing non-directory` 并**清空链接指向的真目录**（`npm install` 只删链接、内容留着）——worktree 共享依赖一律 `make deps-link`（主仓 `cp -al` 硬链接），`install`/`install-ci`/`server-install-ci` 已挂 `deps-guard` 拦 symlink（#1785 实测：两目录清空相隔 3 秒）。
- `make e2e-all` 不自建：先 `rm -rf server/dist && make server-build`；e2e 自带配置（`test/lib/config-fixtures.cjs`），`:memory:` 塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑 `make ci-static`；反证可打 `dist/`，完了重新 build 再跑门禁。工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount` 隔离；验启动期迁移在同进程 `app.close()` + 重建。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落 同批删；旧断言改反向守点；PATCH 未知字段是 200 → 断言「回执里没这个键」。
- 管理端列表 `size` 上限 100（写 200 = 整页 400 假红）；全量用 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`。
- DTO 里只写 `@ApiProperty` 不写 class-validator → whitelist 剥字段（#1783：成就/任务奖励物品 `goodId` 变空串，400「奖励物品  不存在」）。**直接 `validate()` 复现不出来**（不剥），必须走真 HTTP 管道。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底（移动是刻意例外：演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`、取别区对象 404、管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源运营录入/导入）：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、启动期不许改 `min`。
- 配置快照（#1704）：`server/data/config-sync.sql` 跟 git 走、多端基线；启动不读、导入只在管理端点；流程 `pull`→导入→改→导出→提交（跳过导入直接改 = 覆盖别人的改动）；`.db` 永不入库；守点 `audit-config-snapshot`。
- 老库增量列 `ensureColumn` 追加表尾、新库按建表顺序 → 比快照比内容；列序 `canonicalColumns` 固定（pk 在前 + 字母序）。地图碰撞只认 tile 格子（索引可负）；跨进程指令落表 + 轮询。
- 成长线新建 `max(upgrade_order)+1` 进链（#1643），删行只删配置不碰存档。称号无等级号（#1727）：`titles` 主键 `id`、`maxId()+1`、不复用，战魂/军衔仍手填 `level`；行身份归一 `growthChainKeys()` + `GrowthTarget.key` + `growthStepOf()`；客户端 `keyOf` 必填；列改名原地 RENAME。
- 技能/状态数值：状态技能（分类 2）无伤害系数无战斗效果（#1680/#1691）→ 保存强制 0（残留 → `skillMaxLevelOf` 封顶 → 升级 20036）、校验跳过；状态 `levels` 是直接倍率、相乘、全系统无百分比（#1713）；四张按等级表同口径（index+1、空表 0、越档取末档），「0 = 不限制」不许 coerce。守点 `tools/test-skill-editor.ts`。
- 冷却 = 配置秒数（#1769）：`skills.cooldowns` 取档秒数 × 1000 即闸门，不乘不除 `speedRate`；令牌桶固定 `CAST_TOKENS_PER_SEC = 4`；`speedRate` 唯一语义 = 动画每秒循环几次。守点 `tools/test-skill-cooldown.ts`。
- 配置行增删（#1696）：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方。动作锁只剩「跟随动画」（#1749）：`cast_lock_ms` 已删列，怪物硬直只认 `attackActionTime`。
- 特效：`skills.effect_id` 贴施法者、`target_effect_id` 贴目标/落点、`0` = 不播，自身与怪物技能配非 0 → 400，基础攻击两列不清；状态用 `statuses.effect_id` 关联 `skill_effects`（#1685），删特效前连状态一起查（409 点名）；`action` 空串 = 整包，唯一入口 `AnimationHelper.loadFramesForEffect`（EffectManager/StatusManager/MonsterManager 三处都传）。
- 释放音效 `skills.cast_audio`（#1767）：角色 `SkillManager.tryCast`、怪物 `MonsterManager.playServerCast`（未配回落 `monster_attack`）；`warrior_attack` 已下线；`normalizeBasicAttack` 不清这列；判据 `audioPathProblem`。
- 基础攻击（#1743/#1748/#1753/#1755）：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一（`can_auto` 恒 1）；归属不设限、同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- 转生（#1781）：门槛判**当前等级**（转完扣门槛、下限 1 级、经验清零），**累计等级** = 当前 + 历次门槛和，只用于进图 / 穿戴 / 商城 / 卷轴区间 / 击杀经验差 / 等级榜；倍率 `rebirths.attr_rate` 只乘等级曲线那一份。`rebirths` 表 `times` 由 `max+1` 分配、门槛严格递增、只能删最后一转、有人停着拒删 50158；`roles.reborn`/`reborn_offset` 只是索引列，真相在 `data.rebirths`（只增，改门槛不退已付）。纯口径 `utils/rebirth.util.ts`、运行时倍率 `constants/rebirth-runtime.ts`（自包含才可单测）。新增索引列必须**同时改建表语句**（只改建迁移 = 新库只起一次服就 no such column）。守点 `test:e2e:rebirth` / `tools/test-rebirth.ts`。
- 回城石（#1780）：独立表 `return_stones` + 独立 `GOOD_TYPE.return_stone`；目标必须是安全图（改图类型反向 409 `MAP_IN_USE` 点名石头数）、落点 = 目标图复活点、`allow_recall`/复活点/图类型使用时效验、战斗中可用（不走传送冷却/费用）；服务端写 `mapAt`、客户端只调 `MapTransition.changeOnMap`；拒绝 20032/20033/20035 一律不扣。新增道具品类必须同时接进通用判据五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`），否则「能建、拾取/发奖/出售都不认识」。

## 客户端 / 引擎（全量 → `skills/olua-client`、`topics/踩坑速查.md`）
- **挂机出手技能 = 本职业第一个「已学 + canAuto」**（#1774）：候选只取 `oeccupationSkills.get(role.occupation)`，不许扫整张 `skills` 表（否则 1000 基础剑术压过本职基础攻击）；技能面板/左键普攻/挂机同口径。守点 `test-auto-battle-skill.cjs`。
- 玩家碰撞体 = 圆 r=18；取碰撞范围走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- prefab：HUD 固定件留空槽 + `onLoad` 现画（#1632）；脚本生成节点必须自带 `cc.UITransform`（#1729）；弹窗只留静态件、外壳运行时 `createDialog`（#1689）；引用 prefab 用字段级 `@property({type: Prefab})`（#1655）。
- 成长线三栏窗 = `gen-growth-dialog-prefabs.cjs` 一张 `KINDS` 表（战魂/称号/军衔/转生四窗同源几何）；新窗必须进 `prefab-shell-assert.cjs` 的 `NESTED_SHELL_PREFABS`（否则判「挂着第二份壳」），且 `costValue`/`balanceValue` 字段名沿用（语义可换）。生成器**不写 `.meta`**：新脚本 / prefab 的 `.meta` 与场景 uuid 手写；重跑会把老 prefab 的嵌套实例 fileId 全换掉 → 只留本次要的那份、其余 `checkout --` 还原。转生窗无手拼兜底（用户口径）：缺注入 `dialog.destroy()` 不出空窗（#1787）。
- 新配置快照段 = 契约 `SNAPSHOT_SECTIONS` + DTO + `snapshot()` + `apply-snapshot` 调用（`audit-snapshot-contract` 兜前三条）；会改「客户端单测套数」声明 → `audit-count-claims --write`。e2e 断言快照值要跟管理端列表**动态比**（同一套里前面的段改过配置，写死 = 假红）。
- UI 库：按钮只用 `lib/ToneButton.prefab`（#1689），底板只画一次 `paintTonePlate()`（#1697）；文字只有 `lib/TextLabel.prefab`（#1676）；组件库只有 `ui/prefabs/lib/` 一份；守点 `audit-ui-library`。
- 嵌套实例：`appendPrefabInstance`；占位节点无 `_name/_children/_components`、override 走 `localID`、生成器不写 `.meta`、要查值不只查存在；`nestedPrefabInstanceRoots` 只写在根节点 `_prefab` 指向的 PrefabInfo（#1686）；契约 `nodes` 键是逻辑名、`@property` 侧带 `Node`。守点 `audit-prefab-nesting`。
- 编辑器「保存全部」会静默删节点 + 置空引用（#1659）：单测红先 `git checkout <重存提交>~1 -- <prefab>`；Graphics 现画烘进 prefab 会消失 → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- 全局字体 `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与 `createLabel` 仍要 `defaultFont`；换字体必查缺字。
- 锚点：怪物在脚底（#1758，与角色/NPC/传送点同口径）——外观抬半高、血条整高 +14、碰撞盒 `offset.y = 半高`、光圈 0；自绘浮层恒 0.5/0.5（#1746），要上下长补 `±高度/2` + `SIZE_CHANGED` 复摆。守点 `test-monster-anchor`、`test-hover-tip-placement`。
- 状态身上特效（#1685）：`playMode` 只有 `loop` 循环、其余停尾帧，`lifeSeconds` 传 0 由 duration 销毁；偏移 = 全局基准 + 当前朝向那组。
- 一份 prefab 只值一层容器（#1760）：运行时件挂宿主锚点节点；GRID + `FIXED_ROW` 不是「最多 N 行」→ 换行必须 `constraint = NONE` + 固定宽度。守点 `test-role-info-bar`。
- 技能行名字列（#1771）：宽度 = 有快捷键 `desc 198 - 90`、无 198，中心 `descLeft + nameWidth/2`；守点 `test-skill-row-name-layout`。嵌套实例 localID 会重复 → 测试按「下一个 `_name` 之前」分组找 `_lpos`。
- 刷怪区地图显示（#1778）：快照 `spawnAreas` 带 `name/w/h`；四角 `spawnAreaCornerSegments`（朝内、夹半宽高、同一 Graphics 不许 clear、按 1/zoom）；改 DTO 必须 `make gen-api`。守点 `test-spawn-area-marks`。
- 弹窗内容 = prefab 里的真实节点，代码只改数据（#1788 → #1791 传送弹窗先例）：生成器按 `server/data/config-sync.sql` 现读铺（`tools/lib/config-seed.cjs`，分组镜像服务端常量）；分组型内容登 `GROUPED_CONTENTS`（不受「恰好一枚行实例」约束）；两态各摆一套件、只切 `active`，`UIOpacity`/改字色/算 `cellSize` 都算「代码决定效果」。删掉手拼降级路径（缺件就提示 + 不打开）。守点 `test-shell-dialog-prefabs`、`audit-dialog-static`。
- 内容件要 prefab 化时两条硬约束（#1791）：① **实例不能当容器** —— 占位节点没有 `_children`，要装子节点的（网格 / 分组）只能留普通节点，与它对应的 prefab 共用一份构造（`lib/map-teleport-parts.cjs` 的 `addMapGrid()`）并由守点核两侧参数；② **文案不能逐实例烘** —— 「宿主 → 实例 → TextLabel」是两层 override（3.8.7 未验证，见 `audit-text-label` 的 ALLOW），改成实例根上挂 `@executeInEditMode` 组件（`MapTeleportCell` / `MapTeleportGroupTitle`），弹窗只 override 组件 props（`title`/`mapName`/`levelText`，同 `ToneButton.text`），编辑器里照样显示真值。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`；别信本地 `origin/master` → 判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `--ff-only`；URL fetch 不更新 `refs/remotes/*`，要 `update-ref`。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`；`gh pr create` 带 `--head WebCoderT:<branch>`；合并后补推两侧，`ls-remote` 核对。
- 死分支不看 `--is-ancestor`（squash 后永远判未合并）：判据 = PR `mergeCommit` 在不在 master 历史；清理三处同步（本地 `-D` + GitHub `push --delete` + Gitee）。
- 主仓有未提交编辑器产物时，`cp` 进「基于 `FETCH_HEAD` 新建的 worktree」提交；合并后主仓 `reset --hard` 再补 memory 提交。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位（#1658）。
- `resources` 全量入库（`.meta` 必随素材保 UUID）；Gitee 单仓 1GB 硬限（`git count-objects -vH`）；一致性靠 `git ls-files`；`image/audio-manifest.json` 是生成产物。素材目录改名 = 三处同批（#1702）：`rootDir` + 库里存量完整路径（启动迁移按前缀收平）+ 文档/夹具。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。
- 缩略图尺寸只由组件 `size` 给（#1720）：`GameIcon` img 必须 `max-w-none`、`GameFrame`/`FrameAnimation` 画布 `maxWidth/maxHeight = size`；守点 `test-thumbnail-size.ts`。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典订阅着读；`Field` 是 `<label>`（放按钮要 `preventDefault`）；状态弹窗 `xl`（#1706）；`Input` 自带 `w-full`。
- 异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅（#1646）；`gameData` 写完必须 `refreshGameData()`；档位按 `growthLevels`。
- 预览参考物必须读库里当前值（#1661）：裸模/缩放取 `useRoleAlign()`（`audit-shared-data` 守）；动画字段 = `IconField` atlas + `atlasKeys`（服务端现扫、`.plist`+`.png` 成对）+ `tileSize=72`，开弹窗即重扫（#1700）。
- 格子级覆盖层先合并矩形（`cellsToRects`），禁静默兜底（#1645）。两端共用算法放 `server/src/common/constants/<域>.ts` 且自包含（ESM 不容忍无扩展名相对 import），admin 直引不复制（#1649）。
- 动画预览唯一入口 `FrameAnimation`（#1664）；跨页共用清单抽 `components/<域>-library.ts`；按记录字段过滤的预览一路传到底（#1731），帧缓存键带该键。
- 工作台参考物 = 技能表 `action` 同名角色动作段（#1740）：`stand`/`attack_near`/`attack_skill_1`/`attack_far`，表在 `roleReferences.ts`，`cycle = 1 / defaultRoleSpeedRate[动作]`；守点 `test-role-reference.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 `test-*.ts` 被 `make admin-test` 收编；新 e2e 补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本被 `tools/audit-*.cjs` 收编。
- `audit-count-claims --write` 只改它认的写法 → 审绿 ≠ 全仓数字对，改完自己 grep 旧数字；§九 e2e 表里别给字段名加反引号（会被当套件名）。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
