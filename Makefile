# ==============================================================================
#  olua 开发命令
#
#  仓库是三端平级结构：
#    client/  Cocos Creator 3.8.7 + TypeScript 客户端（没有 npm 脚本，用编辑器打开）
#    server/  NestJS 12 + node:sqlite 服务端（同时是接口契约的唯一源头）
#    admin/   React 19 + Vite + Tailwind v4 管理端
#    tools/   跨端脚本（接口生成 + 数据快照生成 + 29 项审计 + e2e 辅助）
#
#  常用：
#    make install          首次拉仓库：装 server / admin 依赖
#    make env              生成 server/.env
#    make dev              同时起服务端与管理端开发服务器
#    make client-test      客户端单测（需要本机 Cocos 工程）
#    make test-changed     日常门禁：改动哪跑哪（提交前跑这条，秒级~分钟级）
#    make verify           一条命令跑完全部门禁（含三端构建与全部 e2e；发布前全量确认用）
#    make ci               CI 跑的那一套（本机串行版；CI 上静态与 e2e 分片并行）
#
#  门禁分工（#631）：
#    本机 = 快速反馈（test-changed，只跑受影响的那几套）
#    CI   = 权威全量（PR 上跑一次，分片并行）
#    合并后不再跑 —— PR 的 CI 跑的正是「master + 本次改动」的合并树，与 squash 后的树相同。
#
#  完整清单：make / make help
# ==============================================================================

SHELL := /bin/bash
.DEFAULT_GOAL := help

# e2e 会真实起服务、真实占端口，并行的 `make -j verify` 只会互相打架 —— 全串行。
.NOTPARALLEL:

# ------------------------------------------------------------------------------
#  运行环境
# ------------------------------------------------------------------------------
# 受限终端（如 WorkBuddy 沙箱）会往环境里注入 NODE_OPTIONS，指向一个模块垫片，
# 会让 node 子进程**不打日志、不监听端口**地静默起不来（症状：e2e 等待服务启动超时）。
# 这里统一清掉；普通终端下 `env -u` 对未设置的变量是无害 no-op。
# 想用原始环境跑：make RUN_ENV= <目标>
RUN_ENV ?= env -u NODE_OPTIONS
NODE    := $(RUN_ENV) node
NPM     := $(RUN_ENV) npm

# Cocos Creator 自带的 tsc（客户端工程不装 typescript）。
# 换版本或换机器时覆盖即可：make TSC=/path/to/tsc client-check
TSC ?= /Applications/Cocos/Creator/3.8.7/CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin/tsc

# 客户端测试需要的临时日志目录（失败时保留现场）
LOGDIR ?= /tmp

# 装依赖的方式：CI 用 install-ci（按锁文件精确安装），本机可 INSTALL=install 省时间。
# 注意 `npm ci` 的语义是**删掉 node_modules 再装**（不是增量）—— 所以两个目标都先过 deps-guard，
# 拦住「node_modules 是符号链接」这种形态（npm ci 会顺着链接清空目标，见 #1784）。
INSTALL ?= install-ci

# 用编辑器打开客户端工程时的 App 名（macOS）
CREATOR ?= CocosCreator

.PHONY: help info install install-ci deps-guard deps-link env dev dev-server dev-admin check test verify ci ci-static \
        e2e-all server-e2e-shard server-install-ci audit audit-generated audit-hardcode \
        audit-config audit-click audit-deploy test-changed audit-shared-data \
        audit-equip-align-catalog audit-docs-toc audit-count-claims docker-build docker-up \
        docker-down docker-logs client-check client-test client-test-one client-gen-monster \
        client-gen-drops client-clean-frames client-clean-frames-apply client-open \
        client-gen-declarations client-run client-installer \
        server-dev server-build server-start server-e2e server-e2e-guard \
        server-e2e-monster-resource server-e2e-monster-drop server-e2e-spawn-refresh server-e2e-equipment-slots server-e2e-ui-effect server-e2e-mail server-e2e-account-email \
        server-verify gen-api image-manifest optimize-resources admin-dev \
        admin-build admin-typecheck admin-test admin-preview icons clean \
        dev-api dev-realtime split-redis split-proxy split-api split-core split-self split-map split-combat \
        dev-windows split-windows dev-tmux split-tmux verify-split verify-admin-split

# ==============================================================================
#  总览
# ==============================================================================

help: ## 显示这份帮助
	@printf '\nolua 开发命令（用法：make <目标>）\n\n'
	@grep -hE '^[a-zA-Z0-9_-]+:.*## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN { FS = ":.*?## " } { printf "  \033[36m%-26s\033[0m %s\n", $$1, $$2 }'
	@printf '\n可覆盖的变量：\n'
	@printf '  %-12s %s\n' "RUN_ENV" "清环境变量的前缀（默认 env -u NODE_OPTIONS）"
	@printf '  %-12s %s\n' "TSC" "Cocos 自带 tsc 的路径"
	@printf '  %-12s %s\n' "T" "单跑客户端单测时的脚本名（make client-test-one T=test-bag-tidy）"
	@printf '  %-12s %s\n\n' "LOGDIR" "测试失败日志目录（默认 /tmp）"

info: ## 打印当前工具链版本与关键路径
	@printf '\n工具链\n'
	@printf '  node          %s\n' "$$( $(NODE) -v )"
	@printf '  npm           %s\n' "$$( $(NPM) -v )"
	@printf '  tsc(客户端)   %s\n' "$(TSC)"
	@printf '  make          %s\n' "$$( make -v | head -1 )"
	@printf '\n工程\n'
	@for d in client server admin tools; do \
		if [ -d "$$d" ]; then printf '  %-12s ✓\n' "$$d/"; else printf '  %-12s ✗ 缺失\n' "$$d/"; fi; \
	done
	@printf '  %-12s %s\n' "server/.env" "$$( [ -f server/.env ] && echo '已生成' || echo '未生成（make env）' )"
	@for d in server/node_modules admin/node_modules; do \
		printf '  %-12s %s\n' "$$d" "$$( [ -d "$$d" ] && echo '已安装' || echo '未安装（make install）' )"; \
	done
	@printf '\n'

# ==============================================================================
#  安装与配置
# ==============================================================================

install: deps-guard ## 安装 server 与 admin 的 npm 依赖
	@echo "==> 安装服务端依赖"
	@cd server && $(NPM) install
	@echo "==> 安装管理端依赖"
	@cd admin && $(NPM) install
	@echo "==> 完成（客户端是 Cocos 工程，不需要 npm install）"

install-ci: deps-guard ## 按锁文件精确安装依赖（CI 用；锁文件与 package.json 不一致会直接失败）
	@echo "==> 按锁文件安装服务端依赖（npm ci）"
	@cd server && $(NPM) ci
	@echo "==> 按锁文件安装管理端依赖（npm ci）"
	@cd admin && $(NPM) ci
	@echo "==> 按锁文件安装客户端类型检查依赖（npm ci，提供 CI 用的 tsc）"
	@cd client && $(NPM) ci

# ------------------------------------------------------------------------------
#  worktree 里的依赖怎么共享（#1784 / #1785）
#
#  `npm ci` 和 `npm install` 都会**先把 node_modules 挪走再装**，区别只在删多深：
#    npm ci      删掉整棵树（包括链接指向的真实内容）—— 用 ln -s 共享依赖时，
#                它会把**主仓**的 node_modules 清成空壳，然后在 worktree 装自己那份；
#    npm install 只摘掉那条链接，目标内容留着（但 worktree 就没依赖了，编译会失败）。
#  实测：两个目录相隔 3 秒被清空（server 10:36:06 / admin 10:36:09），正是 install-ci 里
#  两条连续的 npm ci；而 `make ci-static` 的前置就是 $(INSTALL)，所以「合并后跑门禁」= 清空。
#
#  正确做法是**硬链接复制**（cp -al，同卷零拷贝）：worktree 与主仓共享 inode，
#  删目录项不影响源，npm ci 在 worktree 里删的也只是自己那些目录项 → 主仓一个文件都不会少。
# ------------------------------------------------------------------------------

deps-guard: ## 内部：node_modules 是符号链接就拒绝（npm ci 会清空链接指向的真目录）
	@bad=""; \
	for d in server admin client; do \
	  if [ -L "$$d/node_modules" ]; then bad="$$bad $$d"; fi; \
	done; \
	if [ -n "$$bad" ]; then \
	  echo "✗ 这些 node_modules 是符号链接：$$bad"; \
	  for d in $$bad; do echo "    $$d/node_modules → $$(readlink "$$d/node_modules")"; done; \
	  echo ""; \
	  echo "  npm ci 会顺着链接把目标目录清空（实测把主仓依赖清成空壳），所以这里直接停。"; \
	  echo "  改法：make deps-link   # 从主仓 cp -al 硬链接一份"; \
	  echo "        或 rm 掉链接后 make install"; \
	  exit 1; \
	fi

deps-link: ## 从主仓硬链接复制 server / admin / client 的 node_modules（worktree 共享依赖的唯一做法）
	@root=$$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null | xargs dirname); \
	if [ -z "$$root" ]; then echo "✗ 不在 git 仓库里"; exit 1; fi; \
	if [ "$$root" = "$$(pwd -P)" ]; then echo "  当前就在主仓，直接 make install 即可"; exit 0; fi; \
	for d in server admin client; do \
	  src="$$root/$$d/node_modules"; dst="$$d/node_modules"; \
	  if [ ! -d "$$src" ]; then echo "  跳过 $${d}（主仓没装依赖：$${src}）"; continue; fi; \
	  if [ -e "$$dst" ] || [ -L "$$dst" ]; then rm -rf "$$dst"; fi; \
	  mkdir -p "$$d"; \
	  cp -al "$$src" "$$dst" || { echo "✗ $$d 硬链接失败（跨卷？）—— 改用 make install 装一份"; exit 1; }; \
	  echo "  $${d}/node_modules ← $${root}/$${d}（硬链接）"; \
	done; \
	echo ""; \
	echo "  硬链接共享 inode：在里面读 / 新建 / 删除都安全，别**原地改写**已有文件（会同时改主仓）。"

env: ## 生成 server/.env（已存在则跳过）
	@if [ -f server/.env ]; then \
		echo "  server/.env 已存在，跳过"; \
	else \
		cp server/.env.example server/.env; \
		echo "  已从 .env.example 生成 server/.env"; \
		echo "  注意：生产环境必须改 JWT_SECRET 与 ADMIN_REGISTER_CODE"; \
	fi
	@echo "  管理端的 .env.development / .env.production 已随仓库提供，无需生成"

# ==============================================================================
#  开发服务器
# ==============================================================================

dev: ## 同时启动服务端与管理端开发服务器（Ctrl-C 一起退出）
	@echo "服务端 :3100  ·  管理端 :5173   ·  Ctrl-C 退出"
	@# set -m：让两个后台任务各自成为一个进程组，收尾时按「进程组」杀，
	@# 这样 npm 下面的 node / ts-node 一起走，也不会误伤调用方所在的进程组。
	@set -m; \
	( cd server && $(NPM) run dev ) & srv=$$!; \
	( cd admin  && $(NPM) run dev ) & adm=$$!; \
	trap 'trap - INT TERM; kill -TERM -$$srv -$$adm 2>/dev/null' INT TERM; \
	wait

dev-server: server-dev ## dev 的别名：只起服务端

dev-admin: admin-dev ## dev 的别名：只起管理端

# ==============================================================================
#  客户端（client/）
# ==============================================================================

code-prune: ## 死代码扫描（ts-prune 三端；输出需人工复核，见 skill olua-code-quality）
	@echo "==> 死代码扫描（候选 ≠ 必删，逐条复核口径见技能文档）"
	@cd server && $(NODE) node_modules/ts-prune/lib/index.js -p tsconfig.json --ignore "generated|node_modules" \
		| grep -v "used in module" \
		| grep -vE "api/models\.ts|ApiModels\.ts|utils/net/Api\.ts" \
		| grep -vE "configs/(monster|skill-data)\.ts:.*default" \
	| grep -vE "realtime/realtime\.protocol\.ts" \
	| grep -vE "game-enums\.ts:.*(MONSTER_TIERS|MONSTER_TIER_LABELS)" \
	| grep -vE "map-config\.ts:.*MAP_DEFAULTS" \
	| grep -v "rate-limit\.util\.ts.*remainingAttempts" \
	|| true
	@echo "  已过滤：gen-api 双端生成物、Cocos 场景挂载类 default、"
	@echo "          协议帧 interface（契约文档）、remainingAttempts（e2e-guard 动态引用）、"
	@echo "          MONSTER_TIERS/MONSTER_TIER_LABELS（audit-shared-data.cjs 动态读 + admin 直引）、"
	@echo "          MAP_DEFAULTS（oneoff 脚本 require dist + test-world-map 断言）"
	@echo "  复核口径：候选还要对 e2e(.cjs 动态 require)、场景组件、模块内自用再查一遍"

code-dup: ## 重复代码扫描（jscpd ≥120 token；数据表/DTO 样板/生成物属合理形态）
	@echo "==> 重复代码扫描"
	@cd server && ./node_modules/.bin/jscpd src ../admin/src ../client/assets/ui ../client/assets/configs ../tools \
		--min-tokens 120 --reporters consoleFull --silent 2>&1 | tail -3

client-check: ## 客户端类型检查（Cocos 自带 tsc，0 错才算过）
	@echo "==> 客户端类型检查"
	@cd client && $(NODE) "$(TSC)" -p tools/tsconfig.check.json && echo "  0 错"

client-test: ## 跑客户端全部单测（client/tools/test-*.cjs）
	@echo "==> 客户端单测"
	@pass=0; fail=0; \
	for t in client/tools/test-*.cjs; do \
		name=$$(basename $$t); \
		if $(NODE) "$$t" > "$(LOGDIR)/olua-$$name.log" 2>&1; then \
			printf '  \033[32mPASS\033[0m %s\n' "$$name"; pass=$$((pass+1)); \
		else \
			printf '  \033[31mFAIL\033[0m %s\n' "$$name"; fail=$$((fail+1)); \
		fi; \
	done; \
	printf '  -------------------------------\n'; \
	printf '  %d 通过 / %d 失败\n' "$$pass" "$$fail"; \
	if [ $$fail -ne 0 ]; then \
		echo "  失败现场：$(LOGDIR)/olua-test-*.log（tail 一下即可）"; exit 1; \
	fi

client-test-one: ## 单跑一套客户端单测：make client-test-one T=test-bag-tidy
	@if [ -z "$(T)" ]; then echo "用法：make client-test-one T=test-bag-tidy"; exit 1; fi
	@if [ ! -f "client/tools/$(T).cjs" ]; then \
		echo "找不到 client/tools/$(T).cjs"; \
		echo "可选："; ls client/tools/test-*.cjs | sed 's#.*/##; s#\.cjs$$##; s#^#  #'; \
		exit 1; \
	fi
	@echo "==> $(T)"
	@$(NODE) client/tools/$(T).cjs

client-gen-monster: ## 批量重算怪物表现几何并写库（#1556 起不是必跑步骤：管理端选目录时服务端已自动量）
	@echo "==> 重新生成怪物配置"
	@$(NODE) client/tools/gen-monster-config.cjs
	@echo "  改完务必跑：make client-test-one T=test-monster-config"

client-gen-drops: ## 重新生成怪物掉落配置
	@echo "==> 重新生成掉落配置"
	@$(NODE) client/tools/gen-monster-drops.cjs

client-clean-frames: ## 预演清理 role 空帧（只列清单，不动文件）
	@$(NODE) client/tools/clean-role-empty-frames.cjs

client-clean-frames-apply: ## 备份并删除 role 空帧（会写到 .workbuddy/backup/）
	@echo "==> 备份到 .workbuddy/backup/ 后删除空帧"
	@$(NODE) client/tools/clean-role-empty-frames.cjs --apply

client-open: ## 用 Cocos Creator 打开客户端工程（macOS）
	@open -a "$(CREATOR)" client && echo "  已用 $(CREATOR) 打开 client/"

client-gen-declarations: ## 重新生成 client/types/engine/（升级 Cocos 后用；需先打开过编辑器）
	@echo "==> 重新生成客户端类型声明（vendoring，去绝对路径）"
	@$(NODE) client/tools/gen-declarations.cjs

#  Windows 原生包
#  配方刻意用裸 node + 单行简单命令：cmd / PowerShell / Git Bash 三种环境都能跑
#  （不用 $(NODE)，cmd 下没有 env -u；NODE_OPTIONS 垫片只影响 WorkBuddy 沙箱，不影响本机）
client-run: ## 启动 Windows 包（前台运行，Ctrl+C 或关窗口退出）
	@cd client/build/windows/proj/Release && olua.exe

client-installer: ## 打 Windows 安装包（Inno Setup，产出 client/build/installer/olua-setup-*.exe）
	@node client/tools/make-installer.cjs $(ARGS)

# ==============================================================================
#  服务端（server/）
# ==============================================================================

server-dev: ## 服务端开发模式（ts-node 直接跑源码，端口 3100）
	@cd server && $(NPM) run dev

server-build: ## 编译服务端到 server/dist
	@cd server && $(NPM) run build

server-start: ## 跑服务端已构建产物（需先 make server-build）
	@cd server && $(NPM) run start

# ------------------------------------------------------------------------------
#  多进程本地运行（realtime 拆分架构，2026-12-16）
#
#  两种用法：
#    1) 单进程 target：每个终端窗口跑一个 make 命令，日志实时打在该窗口 —— 天然跨平台。
#    2) 一键多窗口：dev-windows/split-windows（Windows Terminal）、dev-tmux/split-tmux（mac/Linux）。
#
#  开发模式（REALTIME_SPLIT=false，改 src 自动重启）：
#    make dev-api       存档 :3100      make dev-realtime   实时 :3101
#  拆分模式（REALTIME_SPLIT=true，模拟线上，每个区一组三条 WS）：
#    make split-redis   Redis5 :6380   make split-proxy    代理 :3100
#    make split-api     存档 :3200     make split-core     计算核心 :3101
#    make split-self    推送区1/self :3111   make split-map   推送区1/map :3112
#    make split-combat  推送区1/combat :3113
# ------------------------------------------------------------------------------

dev-api: ## 开发模式：存档进程 :3100（改代码自动重启；本窗口看日志）
	@bash scripts/run-one.sh dev-server

dev-realtime: ## 开发模式：实时进程 :3101（改代码自动重启；本窗口看日志）
	@bash scripts/run-one.sh dev-realtime

split-redis: ## 拆分模式：Redis5 :6380（Streams 总线；本窗口看日志）
	@bash scripts/run-one.sh redis

split-proxy: ## 拆分模式：本地代理 :3100（按路径分流到三条 push + 核心）
	@bash scripts/run-one.sh proxy

split-api: server-build ## 拆分模式：存档进程 :3200（登录/取票；先编译）
	@bash scripts/run-one.sh server

split-core: server-build ## 拆分模式：计算核心 :3101（SPLIT=true；先编译，本窗口看日志）
	@bash scripts/run-one.sh core

split-self: server-build ## 拆分模式：推送区1/self :3111（先编译；本窗口看 Push:z1/self 日志）
	@bash scripts/run-one.sh push-self

split-map: server-build ## 拆分模式：推送区1/map :3112（先编译；本窗口看 Push:z1/map 日志）
	@bash scripts/run-one.sh push-map

split-combat: server-build ## 拆分模式：推送区1/combat :3113（先编译；本窗口看 Push:z1/combat 日志）
	@bash scripts/run-one.sh push-combat

# 一键多窗口（每个窗口/标签一个进程，标题带区/频道）
dev-windows: ## Windows：一键开开发模式多标签（存档+实时）
	@powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/dev-windows.ps1

split-windows: ## Windows：一键开拆分模式多标签（Redis+代理+存档+核心+三推送）
	@powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/split-windows.ps1

dev-tmux: ## macOS/Linux：一键开开发模式多窗口（tmux）
	@bash scripts/dev-tmux.sh

split-tmux: ## macOS/Linux：一键开拆分模式多窗口（tmux）
	@bash scripts/split-tmux.sh

verify-split: ## 拆分模式端到端验证（先起 split，再跑这条）
	@node scripts/verify-split.cjs

verify-admin-split: ## 拆分模式管理端监控验证（先起 split，再跑这条）
	@node scripts/verify-admin-split.cjs

server-e2e: ## 服务端主 e2e
	@cd server && $(NPM) run test:e2e

server-e2e-guard: ## 服务端运营与安全底座专项 e2e（283 条）
	@cd server && $(NPM) run test:e2e:guard

server-e2e-mail: ## 服务端邮件通道专项 e2e（假发信器：入队 / 投递 / 重试上限 / 未启用时禁用）
	@cd server && $(NPM) run test:e2e:mail

server-e2e-account-email: ## 服务端玩家邮箱字段专项 e2e（可见性 / 补录 / 去重 / 发信兜底）
	@cd server && $(NPM) run test:e2e:account-email

server-e2e-role-corrupted: ## 服务端坏档 e2e（坏档拒登 20029 与 corrupted 标记 / 修好自动解封 / 缺字段不再采信客户端）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:role-corrupted

server-e2e-role-optimistic: ## 服务端乐观锁 e2e（不带 revision 一律 400 / 过期基线 20006 / 并发只一个赢家 / UPDATE 带 revision 条件）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:role-optimistic

server-e2e-mail-expiry: ## 服务端邮件过期回收 e2e（到期清理 / 附件回收 / 幂等）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:mail-expiry

server-e2e-ui-effect: ## 服务端界面特效配置 e2e（下发表 / 只许改不许增删 / 权限）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:ui-effect

server-e2e-monster-resource: ## 服务端怪物素材目录 e2e（#1542：扫盘清单 / 新建绑非 key 目录 / 换目录清几何）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:monster-resource

server-e2e-monster-drop: ## 服务端每怪掉落读写 e2e（#1551：缺行 = 走兜底 / 首次保存插入 / 改写同一行）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:monster-drop

server-e2e-spawn-refresh: ## 服务端刷怪区定时刷新 e2e（#1559：检查点对齐 / 到点前不补 / 尸体留到下个点 / 预加载）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:spawn-refresh

server-e2e-equipment-slots: ## 服务端装备槽位 e2e（#1588：空库补 13 行 / 键序 = 枚举 / 快照同源 / 能建装备 / 补行不覆盖）
	@cd server && env -u NODE_OPTIONS npm run test:e2e:equipment-slots

server-install-ci: deps-guard ## 只装服务端依赖（CI 的 e2e 分片用，比 install-ci 少装两端的包）
	@cd server && $(NPM) ci

e2e-all: ## 全部服务端 e2e（套件清单从 server/package.json 派生，新增脚本自动纳入）
	@$(NODE) tools/run-e2e.cjs

server-e2e-shard: ## CI 的 e2e 分片：make server-e2e-shard I=0 N=4（按实测耗时装箱，不用维护分组）
	@if [ -z "$(I)" ] || [ -z "$(N)" ]; then echo "用法：make server-e2e-shard I=0 N=4"; exit 1; fi
	@$(NODE) tools/run-e2e.cjs --shard=$(I)/$(N)

server-verify: ## 服务端一条命令全验（编译 + 全部 e2e + 生成物审计）
	@cd server && $(NPM) run verify

db-migrate-map-collisions: ## 一次性：把 maps.content 里的碰撞矩形灌进 map_collisions（#676）
	cd server && $(NODE) --disable-warning=ExperimentalWarning scripts/migrate-map-collisions.cjs

migrate: server-build ## 存档结构迁移到当前 schemaVersion（发布前跑；ARGS="--dry-run" 只看分布）
	@cd server && $(NODE) --disable-warning=ExperimentalWarning scripts/migrate-role-data.cjs $(ARGS)

map-strip-objects: ## 把 TMX 里的对象组整组删掉（地图文件只留瓦片；#676）
	$(NODE) tools/strip-map-objects.cjs

gen-api: ## 重新生成接口契约（openapi.json + 客户端与管理端生成物）
	@echo "==> swagger:emit + gen-api"
	@cd server && $(NPM) run gen:api
	@$(NODE) tools/audit-api-generated.cjs > /dev/null && echo "  生成物一致性 ✓"
	@echo "  下一步：管理端 make admin-build，客户端 make client-check（签名不一致会直接编译报错）"

# ==============================================================================
#  管理端（admin/）
# ==============================================================================

admin-dev: ## 管理端开发服务器（Vite，默认 5173）
	@cd admin && $(NPM) run dev

admin-test: ## 管理端纯函数单测（tools/test-*.ts，node 直跑 .ts，不进 ci-static 就没价值）
	@echo "==> 管理端单测"
	@files=$$(ls tools/test-*.ts 2>/dev/null); \
	if [ -z "$$files" ]; then echo "  （没有 tools/test-*.ts，跳过）"; exit 0; fi; \
	pass=0; fail=0; \
	for t in $$files; do \
		name=$$(basename $$t); \
		if $(NODE) --experimental-strip-types --no-warnings "$$t" > "$(LOGDIR)/olua-$$name.log" 2>&1; then \
			printf '  \033[32mPASS\033[0m %s\n' "$$name"; pass=$$((pass+1)); \
		else \
			printf '  \033[31mFAIL\033[0m %s\n' "$$name"; fail=$$((fail+1)); \
		fi; \
	done; \
	printf '  -------------------------------\n'; \
	printf '  %d 通过 / %d 失败\n' "$$pass" "$$fail"; \
	if [ $$fail -ne 0 ]; then \
		echo "  失败现场：$(LOGDIR)/olua-test-*.log（tail 一下即可）"; exit 1; \
	fi

admin-typecheck: ## 管理端只做类型检查（不产出）
	@cd admin && $(NPM) run typecheck

admin-build: ## 管理端类型检查 + 构建到 admin/dist
	@cd admin && $(NPM) run build

admin-preview: ## 预览管理端已构建产物（需先 make admin-build）
	@cd admin && $(NPM) run preview

icons: ## 从官网 logo 重新生成各端应用图标（管理端 favicon / web 模板 / 原生 AppIcon；需 python3-pillow）
	@python3 tools/gen-app-icons.py

# ==============================================================================
#  审计（tools/，跨端静态检查）
# ==============================================================================

audit: ## 跑全部跨端审计（生成物 / 硬编码 / 配置外泄 / 点击穿透 / 部署接线 / 战斗规则两端一致 / 装备对齐清单）
	@echo "==> 跨端审计"
	@fail=0; \
	for t in tools/audit-*.cjs; do \
		name=$$(basename $$t .cjs); \
		if $(NODE) "$$t" > "$(LOGDIR)/olua-$$name.log" 2>&1; then \
			printf '  \033[32mPASS\033[0m %s\n' "$$name"; \
		else \
			printf '  \033[31mFAIL\033[0m %s\n' "$$name"; tail -12 "$(LOGDIR)/olua-$$name.log"; fail=$$((fail+1)); \
		fi; \
	done; \
	if [ $$fail -ne 0 ]; then echo "  失败项见 $(LOGDIR)/olua-audit-*.log"; exit 1; fi; \
	echo "  $$(ls tools/audit-*.cjs | wc -l | tr -d ' ') 个审计全部通过"

audit-generated: ## 生成物与 openapi.json 是否逐字节一致
	@$(NODE) tools/audit-api-generated.cjs

audit-hardcode: ## 接口地址 / 请求出口 / 路径是否只有一处来源
	@$(NODE) tools/audit-api-hardcode.cjs

audit-config: ## 可配置项有没有外泄到逻辑里
	@$(NODE) tools/audit-config-leak.cjs

audit-click: ## 全屏模态是否两条路都拦住了点击穿透
	@$(NODE) tools/audit-ui-click-through.cjs

audit-deploy: ## Docker / compose / nginx 的跨文件接线是否对得上
	@$(NODE) tools/audit-deploy.cjs

audit-shared-data: ## 配置快照完整（表齐 / 每张非空 / 行数自洽）+ 枚举与客户端逐值一致 + 业务代码里没有第二份枚举 + 跨端常量对齐
	@$(NODE) tools/audit-shared-data.cjs

audit-equip-align-catalog: ## 装备对齐清单（管理端工作台的数据源）是否与客户端 configs 逐字节一致 + 无展开变体 / 缺方向 / 缩成点
	@$(NODE) tools/audit-equip-align-catalog.cjs

audit-docs-toc: ## docs/README 目录表的登记 / 序号 / 死链 / 接口数是否与磁盘一致（加接口后先 --write）
	@$(NODE) tools/audit-docs-toc.cjs

audit-count-claims: ## 全仓「N 项审计 / N 套 e2e / N 套单测 / N 张表 / 页面·路由 / Manager」声明是否等于实际 + docs/13 §九 分组表结构（加脚本或表后先 --write）
	@$(NODE) tools/audit-count-claims.cjs


# ==============================================================================
#  部署（Docker / docker compose）
# ==============================================================================
docker-build: ## 构建服务端与管理端镜像
	@docker compose build

docker-up: ## 起一套（前置：cp server/.env.example server/.env 并改密钥）
	@if [ ! -f server/.env ]; then echo "  缺少 server/.env —— 先 cp server/.env.example server/.env 并改 JWT_SECRET / ADMIN_REGISTER_CODE"; exit 1; fi
	@docker compose up -d --build
	@echo ""
	@echo "  管理端：http://localhost:$${OLUA_ADMIN_PORT:-8080}"
	@echo "  接口文档：http://localhost:$${OLUA_SERVER_PORT:-3100}/api-docs"
	@echo "  看日志：make docker-logs   收起：make docker-down"

docker-down: ## 停掉并删除容器（数据在具名卷里，不会丢）
	@docker compose down

docker-logs: ## 跟服务端日志（Ctrl+C 退出）
	@docker compose logs -f server

# ==============================================================================
#  组合门禁
# ==============================================================================

check: client-check admin-typecheck audit ## 快速静态检查：客户端 tsc + 管理端 typecheck + 全部审计
	@echo ""
	@echo "✓ 静态检查通过（未跑测试）"

test-changed: ## 日常门禁（提交前跑这条）：改动哪跑哪（BASE=master 可指定基准）
	@$(NODE) tools/test-changed.cjs $(if $(BASE),--base=$(BASE),)

test: client-test e2e-all ## 全部测试：客户端 70 套 + 服务端全部 e2e（清单派生自 package.json）
	@echo ""
	@echo "✓ 测试全部通过"

verify: check server-build test admin-build ## 完整门禁：三端静态检查 + 三端构建 + 全部测试（含全部服务端 e2e）
	@echo ""
	@echo "✓ 全部门禁通过（发布前跑这个；日常用 test-changed）"

# ------------------------------------------------------------------------------
#  CI（.github/workflows/ci.yml 只调 ci-static 与 server-e2e-shard）
#
#  PR 上跑一次全套，分两个 job 并行：
#    static  = ci-static（类型检查 / 审计 / 两端构建）
#    e2e × 4 = server-e2e-shard（套件清单派生自 server/package.json，按耗时装箱）
#  合并后**不再跑**：PR 的 CI 跑的是 refs/pull/N/merge，即「master + 本次改动」，
#  与 squash 之后的树相同，再跑一遍测不到新东西（#631）。
#
#  客户端门禁分两半（见根 FAQ「为什么 CI 不覆盖客户端」，决定走路径 B）：
#   - `make client-check`（全工程 tsc）进 CI：Cocos 类型声明被 vendoring 进
#     client/types/engine/（相对路径、含真实引擎 cc.d.ts），CI 无需 Cocos 编辑器。
#   - `make client-test` 的单测里有若干套断言 assets/resources/ 下的真实素材
#     （图集/帧序列/怪物帧 .meta），素材体积大、**有意不入库**（见 .gitignore），
#     所以单测仍是「本地专属」，不在 CI 覆盖范围内，别把它当成漏跑。
# ------------------------------------------------------------------------------

ci-static: $(INSTALL) client-check admin-test audit server-build admin-build ## CI 静态半边：类型检查 + 管理端单测 + 审计 + 两端构建
	@echo ""
	@echo "✓ 静态半边通过（CI 上它与 4 个 e2e 分片并行跑）"

ci: ci-static e2e-all ## 门禁全量（本机串行版 = CI 跑过的全部内容；不放心时手动跑）
	@echo ""
	@echo "✓ 门禁全量通过"
	@echo "  未覆盖（本地专属）：make client-test —— 需要本机 Cocos 工程与 assets/resources 素材"
	@echo "  已覆盖：make client-check（类型声明 vendoring 进 client/types/engine/，无需编辑器）"

# ==============================================================================
#  image-manifest（管理端图标选择器数据源）
# ==============================================================================

image-manifest: ## 生成客户端素材的图片清单（管理端图标选择器在生产环境的数据源）
	$(NODE) tools/gen-image-manifest.cjs

optimize-resources: ## 把 resources 图集重打成 256 色调色板 PNG（默认只算不写；落盘加 APPLY=1）
	@python3 tools/optimize-resource-png.py $(if $(APPLY),--apply,)

# ==============================================================================
#  清理
# ==============================================================================

clean: ## 清理构建产物与临时日志（不动 assets 与 client 缓存目录）
	@rm -rf server/dist admin/dist
	@rm -f "$(LOGDIR)"/olua-*.log
	@echo "已清理 server/dist · admin/dist · $(LOGDIR)/olua-*.log"
	@echo "（client/library · client/temp · client/build 交给 Cocos 编辑器管理，未动）"
