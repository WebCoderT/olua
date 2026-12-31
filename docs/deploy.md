# 部署与更新手册

> 目标机器：腾讯云 **Ubuntu 24.04 LTS**（Docker CE 应用模板），代码目录 `/opt/olua`。
>  服务器 IP / 登录密钥 / 邀请码 / JWT 密钥**一律不进版本库**，只放在根目录 `deploy.env`（见[第 2 节](#2-配置文件deployenv密钥只住在这里)）。

---

## 1. 拓扑：这套部署长什么样

```
浏览器 ──► :80 入口容器(管理端镜像里的 nginx，按 server_name 分流，域名全是环境变量)
              ├─ yimw.cn / www        ─► 官网容器(nginx，挂 ./website 纯静态)
              ├─ admin.yimw.cn / IP   ─► 管理端（本容器静态页 + 单页前端路由，default_server 兜底）
              │    ├─►  /api/*  ────────────────┐
              │    └─►  /game-resources/*  → 本容器 alias（挂 ./game/resources，不经 game 容器）
              │                                 │
              └─ game.yimw.cn         ─► 游戏容器(nginx，同一份 Cocos 产物)
                    ├─►  /api/*  ─────────┤（含 /api/realtime 的 WS upgrade 头）
                    ▼                     ▼
              服务端容器(:3100)   实时进程容器(:3101)
              （仅 compose 内网可达，同一镜像、不同入口）
                             └─► SQLite（具名卷 olua-data，WAL 双进程共享）

浏览器 ──► :8080 游戏容器（:80 那条游戏入口的直连等价物，调试用）
```

开了 HTTPS（`OLUA_TLS=on`，见[第 10 节](#10-https边缘-terminated-tls)）时，最前面多一跳，
其余部分一行不变：

```
浏览器 ──► edge 容器 :80 / :443（nginx 终止 TLS，一张四域名证书）
              ├─ :80  ─► 只应答 ACME 校验（/.well-known/acme-challenge/），其余 301 到 https
              └─ :443 ─► 整站反代到 admin:80（Host 原样透传 → 上面那张图的分流照旧生效）
          此时宿主机 :80 归 edge，admin 退回 127.0.0.1:8081（只给本机验收用）
```

**域名是环境变量，不是配置**：`admin/nginx.conf.template` 是 envsubst 模板，三站域名在
`deploy.env` 的 `OLUA_SITE_DOMAINS` / `OLUA_ADMIN_DOMAIN` / `OLUA_GAME_DOMAIN` 里给，
deploy.sh 每次部署生成 compose `.env` 上传 → 换域名只改 deploy.env 重发，不改代码、不重建镜像。

管理端的图片 / 音效选择器与装备对齐工作台走 `/game-resources/`，由**管理端容器自己的 nginx**
从挂进来的 `./game/resources` 直出（`alias`，与 server 的 `EQUIPMENT_APPEARANCE_RES_DIR` 是同一份）：
那份素材（`client/assets/resources`，含 `image-manifest.json` / `audio-manifest.json`）
**不在 Cocos 构建产物里**，要单独 `deploy.sh --resources` 增量同步。
**不要改回反代 game 容器**（#1305）：素材与游戏进程是两个生命周期，game 停机时（如"只保留官网"
的停服期）反代拿到 502，而页面只会说"文件不在资源包里"，排查方向直接跑偏。

五条设计约束，改动时别破坏：

| 约束 | 为什么 |
| --- | --- |
| 管理端与接口**同源**（都从 :80 进，`/api` 由 nginx 反代） | 浏览器压根不发跨域请求 → 服务端**不需要配 CORS**，少一处会配错且配错难发现的地方 |
| 服务端 `:3100` **不映射到宿主机** | 对外多开一个端口只是把签名接口和 Swagger 一并暴露，没有收益。要本地调试就把 `docker-compose.yml` 里那四行注释打开 |
| 实时进程 `:3101` **同样不映射**（#175 拆进程） | game 容器把 `/api/realtime*` 按路径反代到 `server-realtime`（含 WS upgrade 头），客户端零改动；两进程共享同一个 SQLite 卷（WAL） |
| **管理端块必须 `default_server`** | nginx 的 `_` 不是通配符；不标默认站点的话，未匹配域名（如 IP 直访）会落到 :80 的**第一个** server 块（官网站）拿 404 |
| **TLS 只在最外层终结**（#742，`edge` 容器） | 三站分流已经在 admin 的模板里；边缘只做「同一个 Host 原样转进去」，所以它只有一段 `location`。让 admin 自己 `listen 443` 就得把 80 跳转与 443 站点各写一份三站 server 块 —— 同一套路由两份配置 |

数据落在具名卷 `olua-data`，`docker compose down` **不会**删它；只有 `down -v` 才会。

### 1.1 官网为什么自建，而不是 GitHub Pages

官网 `website/` 是**零构建的纯静态站**，扔到哪个静态托管都能跑，最后选了自建，理由只有三条：

| 方案 | 代价 | 结论 |
| --- | --- | --- |
| GitHub Pages | 地址是 `https://<owner>.github.io/olua/website/` 这种**子路径**，跟游戏/管理端的域名对不上；Pages 的构建与缓存我们插不上手 | 否 |
| 第三方静态托管（Vercel / Netlify） | 多一个平台、多一份账号与构建配置，还要再绑域名 | 否 |
| **自建：compose 里的 `website` 服务 + `server_name` 分流** | 占服务器几十 MB 内存；换域名要重新部署 | **是** |

关键在于**它已经和另外三端在同一个入口后面**：`deploy.sh` 的 `git archive` 顺手就把 `website/` 带上去了，
`./website` 是**只读 bind mount** → 解压即生效，**不用重建镜像、不用重启容器**，一条 `deploy.sh --no-build` 就完成发布。
换任何外部托管都要多一步「额外 push 一次站点」，而这一步恰恰最容易忘。

> 副作用：站点文件随仓库走，所以 `website/` 里**不要放**构建产物或大图原图 —— 截图原图走 `.gitignore`
> 的 `/_screenshots_src/`，站点只用压缩后的 jpg。

---

## 2. 配置文件 `deploy.env`：密钥只住在这里

仓库根目录这两个文件，**只提交模板**：

| 文件 | 是否提交 | 内容 |
| --- | --- | --- |
| `deploy.env.example` | ✅ 提交 | 模板：字段 + 注释，值全是占位符 |
| `deploy.env` | ❌ **永不提交**（已在 `.gitignore`） | 真实值：`DEPLOY_HOST` / `DEPLOY_USER` / `DEPLOY_KEY` / 邀请码 / JWT 密钥 |

首次配置：

```bash
cp deploy.env.example deploy.env
$EDITOR deploy.env      # 填真实值
```

`JWT_SECRET` 必须是随机长串，别手编：`openssl rand -hex 32`

开 HTTPS 只需要在这份文件里再加两个键：`OLUA_TLS=on` 与 `OLUA_ACME_EMAIL=<你的邮箱>`
（deploy.sh 会派生 compose 侧需要的全部变量，不用手工改 compose，见第 10 节）。

> **安全红线**：`.gitignore` 已排除 `deploy.env` 与 `*.pem`（`server/.gitignore` 也排除了 `server/.env`）。
>  仓库是公开的 —— 任何一次把 `deploy.env`、`olua.pem` 或 `server/.env` 提交上去，
>  都等同于把服务器交出去。提交前 `git status` 看一眼，它们**不该出现**在待提交列表里。

---

## 3. 代码怎么上服务器：**归档导出**，不是 git pull

> **为什么不用 `git pull`**：实测这台服务器访问 GitHub 极不稳定（clone 跑 10 分钟未完成，
>  `curl https://github.com` 直接失败，只有 `codeload` 偶尔能通）。
>  所以改为**从管理机（本地仓库）导出归档再上传** —— 确定性高、不受 GitHub 连通性影响，
>  且 `git archive` 天然只含**已提交文件**，不会把 `node_modules`、素材、`deploy.env` 带上去。

前提（一次性）：服务器装好 Docker CE、`ubuntu` 在 docker 组、控制台防火墙放行 **80**；
开 HTTPS 还要放行 **443**（见第 10 节）。

```bash
# 0) 读配置
. ./deploy.env

# 1) 导出当前提交的代码（只含已跟踪文件）
git archive --format=tar.gz -o /tmp/olua-src.tgz HEAD

# 2) 上传 + 解压到部署目录
scp -i "$DEPLOY_KEY" /tmp/olua-src.tgz "$DEPLOY_USER@$DEPLOY_HOST:/tmp/olua-src.tgz"
ssh -i "$DEPLOY_KEY" "$DEPLOY_USER@$DEPLOY_HOST" \
  'cd /opt/olua && tar xzf /tmp/olua-src.tgz && rm -f /tmp/olua-src.tgz'

# 3) 生成服务端配置（抄模板，只覆盖两个密钥；其余保持模板默认）
cp server/.env.example /tmp/olua-server.env
#   JWT_SECRET=<deploy.env 里的随机长串>
#   ADMIN_REGISTER_CODE=<deploy.env 里的邀请码>
scp -i "$DEPLOY_KEY" /tmp/olua-server.env "$DEPLOY_USER@$DEPLOY_HOST:/opt/olua/server/.env"

# 4) 构建并起（首次几分钟）
ssh -i "$DEPLOY_KEY" "$DEPLOY_USER@$DEPLOY_HOST" 'cd /opt/olua && docker compose up -d --build'
```

> compose 会用 `environment` 覆盖 `DB_PATH` / `TRUST_PROXY` / `CORS_ORIGINS` / `NODE_ENV`，
>  所以 `server/.env` 里这几项保持模板默认即可，不用改。

验收：

```bash
ssh -i "$DEPLOY_KEY" "$DEPLOY_USER@$DEPLOY_HOST" '
  cd /opt/olua
  docker compose ps
  curl --noproxy "*" -s http://127.0.0.1/api/health
  curl --noproxy "*" -s -o /dev/null -w "page=%{http_code}\n" http://127.0.0.1/
  curl --noproxy "*" -s -o /dev/null -w "realtime-ticket=%{http_code}\n" -X POST http://127.0.0.1:8080/api/realtime/ticket'
```

浏览器打开 `http://<服务器公网IP>` → 管理端注册页，用 `deploy.env` 里的邀请码注册**第一个管理员**（第一个自动成为超管）。

---

## 4. 日常更新

在**管理机**上跑一遍第 3 节的第 1、2、4 步（代码有改动才需要重新上传；只改配置就只传 `.env`）：

```bash
. ./deploy.env
git archive --format=tar.gz -o /tmp/olua-src.tgz HEAD
scp -i "$DEPLOY_KEY" /tmp/olua-src.tgz "$DEPLOY_USER@$DEPLOY_HOST:/tmp/olua-src.tgz"
ssh -i "$DEPLOY_KEY" "$DEPLOY_USER@$DEPLOY_HOST" \
  'cd /opt/olua && tar xzf /tmp/olua-src.tgz && rm -f /tmp/olua-src.tgz && docker compose up -d --build'
```

两点注意：

- **覆盖式解压不会删除服务器上已删掉的文件**。若本次更新包含文件删除，先清空目录再解压
  （注意**保留** `server/.env` 与 `backup/`）：
  ```bash
  ssh ... 'cd /opt/olua && cp server/.env /tmp/env.keep \
           && find . -mindepth 1 -maxdepth 1 ! -name backup -exec rm -rf {} + \
           && mkdir -p server && cp /tmp/env.keep server/.env'
  ```
  然后再上传解压。
- 改了 `docker-compose.yml` / `admin/nginx.conf` / 任一 `Dockerfile`，先在本机跑 `make audit`
  （其中 `audit-deploy` 会校验服务名、端口、卷、反代前缀、密钥隔离是否还接得上）。

### 4.1 存档迁移（`make migrate`）

存档结构版本（`data.schemaVersion`，见 [33 篇](./33-存档与账号设计.md) 第三节）**落后时会在玩家
进游戏那一刻自动迁移并落库**，所以漏跑不会把人关在门外。批量跑一次的意义是「让库里的版本号
真的前进」，并在发布前看清版本分布：

```bash
ssh ... 'cd /opt/olua && docker compose run --rm server \
  node --disable-warning=ExperimentalWarning scripts/migrate-role-data.cjs --dry-run'
# 先看「角色总数 / 版本分布 / 需要迁移」；确认无误再去掉 --dry-run 真跑
```

- **退出码 1 = 有迁不动的行**（坏档 / 存档版本比代码新，后者通常是回滚发布方向搞反了），
  脚本一行都不写，先人工处理再发布；
- 脚本只改 `data` 一列，不动 `revision` 与 `updated_at`，重跑幂等。

---

## 5. 回滚

回滚 = 导出**旧提交**的归档重新上传：

```bash
git log --oneline -5
git archive --format=tar.gz -o /tmp/olua-src.tgz <旧commit>
# 再走第 3 节的上传 + 解压 + up -d --build
```

数据卷不受影响；但若新版本的**数据库结构**变过，回滚后可能不兼容 —— 先备份（第 7 节）。

---

## 6. 运维常用命令

```bash
cd /opt/olua
docker compose ps                     # 容器状态（应有 server / server-realtime / admin / website 四个；
                                      # game 挂 profiles:["game"]（#1314）默认不启动，发客户端后才在）
docker compose logs -f server         # 存档进程日志（Ctrl-C 退出）
docker compose logs -f server-realtime # 实时进程日志（WS / 世界 / 结算都在这里）
docker compose logs -f admin          # 管理端 nginx 日志
docker compose restart server         # 只重启存档进程（实时进程在跑的连接不受影响）
docker compose restart server-realtime # 只重启实时进程（世界状态会全量落盘后退出，重启恢复）
docker compose down                   # 收（数据卷保留）
docker compose down -v                # 收并删卷 —— **会丢库**，别乱用
docker system prune -a                # 清无用镜像层（磁盘紧张时用）
```

开了 HTTPS 之后还会多两个容器（只在 `--profile tls` 下存在，`.env` 里
`COMPOSE_PROFILES=tls` 会自动带上）：

```bash
docker compose ps                     # 多出 edge（:80/:443）与 certbot 两个
docker compose logs -f edge           # 边缘 nginx：证书缺失、301、WS 握手问题都看这里
docker compose logs certbot           # 续期记录（每 12 小时一次，静默 = 没到期）
docker compose exec certbot certbot certificates   # 当前证书、SAN、到期时间
```

---

## 7. 数据备份

SQLite 库在具名卷 `olua-data` 里。备份 = 把库文件拷出来：

```bash
mkdir -p /opt/olua/backup
docker run --rm -v olua-data:/data -v /opt/olua/backup:/backup \
  alpine sh -c 'cp /data/olua.db /backup/olua-$(date +%F).db'
```

恢复是反向 `cp`，然后 `docker compose restart server`。

> 备份自动化见 issue #22。

---

## 8. 故障排查

| 现象 | 先看这里 |
| --- | --- |
| `docker info` 报权限错误 | `ubuntu` 不在 docker 组 → `sudo usermod -aG docker ubuntu`，**重新登录**才生效 |
| 看起来「Docker 没启动」 | 别只信 `docker info`（它受 socket 权限影响），看 `systemctl status docker` |
| 管理端 502 | nginx 反代用的 `server:3100` 是 compose 内网域名；`docker compose logs server` 看服务端是否真起来了 |
| 能登录但实时通道连不上 | `docker compose logs server-realtime` 看实时进程；`/api/realtime*` 必须反代到它且带 WS upgrade 头（`make audit` 会查）；**edge 不得开 http2**（CFNetwork 在 h2 上发不出 WS 升级，#1320） |
| 页面能开但接口 404 | 反代前缀 `/api/` 必须与服务端 `API_PREFIX=api` 一致（`make audit` 会查） |
| 登录限流把所有人锁死 | `TRUST_PROXY` 必须为 `true`（compose 已设），否则来源 IP 全是 nginx 容器的 |
| 上传 40M 归档被中断 | `scp` 可能超过前台命令时限，放到后台跑即可，不是网络故障 |
| `pkill -f "git clone"` 把自己也杀了 | 模式会匹配到自身命令行，写成 `pkill -f "git clon[e]"` |
| 管理端注册不了 | 配了 `ADMIN_REGISTER_CODE` 就必须带相同邀请码；**留空不等于开放注册**（需显式 `ADMIN_REGISTER_OPEN=true`） |
| `edge` 起来了但页面打不开 | `docker compose logs edge`：若打印「还没有证书」，说明首次签发没跑 → `deploy.sh --tls-init` |
| https 打不开、http 还 301 跳过去 | 证书没就位或 443 没在控制台放行；`docker compose logs edge` 与 `curl -k https://<域名>/` |
| 浏览器一直跳 https，但证书报错 | 301 被浏览器缓存了（换域名或清缓存才能回退），所以证书要先签好再开 `OLUA_TLS` |
| 续期失败 | certbot 走 webroot：`edge` 必须在跑（:80 上要有 `/.well-known/acme-challenge/`），且 80 对公网可达 |

---

## 9. 游戏客户端（Web 端，:8080）

游戏是**本机 Cocos Creator 构建出来的静态产物**，用 nginx 托管在与管理端**互不干扰的独立端口**。

```
本机 Cocos Creator（GUI 构建）
      └─► client/build/web-desktop-001/     ← 不在版本库里（client/build/ 已 gitignore）
              └─ rsync ──► 服务器 /opt/olua/game/  ← 挂载给 game 容器
```

### 9.1 产物为什么得在 GUI 里构建

`client/build/` 体积 3G 量级且全是二进制，**有意不入库**；服务器也没有构建环境。
命令行构建（Cocos Creator CLI）在本机走不通，原因是链式的，每一层都误导过一次排查：

1. Electron 的命令行模式会被环境变量 `ELECTRON_RUN_AS_NODE=1` 劫持成纯 node
   （表现为 `--help` 吐出 node 的用法说明）→ 需要 `env -u ELECTRON_RUN_AS_NODE` 调用。
2. 即便如此，Chromium 派生 GPU / 网络子进程会被拒（`sandbox initialization failed`）
   → GPU 进程连崩 → `FATAL: GPU process isn't usable`。
3. 用 `--disable-gpu` 绕开，会触发 Sentry 上报的**自激循环**（上报失败抛异常、抛异常又上报），
   几十万行日志把进程拖死。
4. 脱离工具沙箱重跑，`sandbox initialization failed` 依旧 —— 是本机环境层面挡的。

所以：**用 Cocos Creator 打开 `client/`，在构建面板构建 `web-desktop` 平台**，产物落在
`client/build/web-desktop-001/`（有同名目录时会自动加后缀，同步前确认自己要的是哪一份）。

判断是否是一份完整产物：**顶层必须有 `index.html`**。缺了就是构建没跑完或被中断了。

### 9.2 同步到服务器

```bash
bash .workbuddy/skills/olua-deploy/scripts/deploy.sh --game                       # 默认 web-desktop-001
bash .workbuddy/skills/olua-deploy/scripts/deploy.sh --game client/build/web-desktop
```

脚本会：校验源目录有 `index.html`（防把空目录 rsync 上去）→ `rsync -az --delete` 同步 →
`docker compose --profile game up -d game`（**显式打开 profile**：game 默认不启动，#1314）→ 验收。
不想发客户端了就 `docker compose rm -sf game` 把容器拿掉，普通部署不会再把它拉回来。

> ⚠️ `--game` 与 `--resources` 的目标是**嵌套**的：`game/resources/`（管理端素材）挂在
> `game/`（Web 产物）里面。`--game` 的 rsync 必须带 `--exclude=/resources`（#1318，脚本里已
> 写死并有审计守点），否则 `--delete` 会把管理端素材整目录清掉——地图切片、装备对齐、
> `/game-resources/` 全 404，只能靠重跑 `--resources`（2.4G 全量）恢复。

### 9.3 体积与耗时（做好心理预期）

| 项 | 事实 |
| --- | --- |
| 产物体积 | 约 3G，其中 **99% 是素材**（角色帧序列 / 背景图 / 配置 json），代码只占几 MB |
| 能不能压小 | **压缩基本无效**：抽样 200MB → gzip 195MB。素材里主要是已经压过的 PNG |
| 首传耗时 | 约 1 小时（放到后台跑，`scp` 会超时但 rsync 不会） |
| 之后每次更新 | **很快** —— rsync 只传差异，游戏资源变动通常很小 |

### 9.4 三个容易踩的点

- **接口地址由 `DEV_MODE` 一个开关决定**（`client/assets/configs/network.ts`）：`true` = 开发，
  走 `http://<页面 host>:3100/api`（主机取自**当前页面**，所以手机用局域网 IP 打开也能连）；
  `false` = 打包，**按页面宿主自动二分**（#1316）：网页版（http(s) + 非 localhost 宿主）走同源 `/api`；
  **原生安装包 / file:// / localhost 宿主**（没有同源后端可落）走 `PROD_API_ORIGIN`
  （`https://admin.yimw.cn`，edge → admin → server / realtime，不依赖 game 容器）。
  **同源这一条就是 HTTPS 天然兼容的原因**：页面是 https，
  `/api` 自然是 https，实时通道的地址也按 `http→ws / https→wss` 从 baseUrl 推导 ——
  换协议客户端一行都不用改（#742 核过一遍）。⚠ 发布前把 `DEV_MODE` 改回 `false`。
  管理端 nginx 的 `location /api/realtime` 带 WS 升级头（#1316），安装包的实时通道从 admin 域走。
- **edge 绝不能开 HTTP/2（#1320）**：edge 在 ALPN 里广播 h2 时，Apple CFNetwork（macOS/iOS
  原生包的网络栈）会选 h2 并尝试 RFC 8441 扩展 CONNECT 升级 WebSocket —— nginx 不支持、
  客户端也不回退，升级请求在 h2 层就被拒（连 access log 都没有）。实测症状：原生包登录 /
  进图正常，但实时通道永远握不上手 → 心跳清算判下线 → 操作全被拒、没有怪物。浏览器会自动
  回退 HTTP/1.1 所以网页版没事。`make audit` 有守点，把 `http2 on;` 加回 edge 必红。
- **缺资源必须报 404**：`deploy/nginx-game.conf` **故意不写** SPA 那种 `try_files $uri /index.html`，
  否则缺图时会回一段 HTML 给资源加载器，错误极难定位。
- **缓存策略**：构建没开 `md5Cache`，文件名不带内容哈希 → 资源只能短期缓存（`assets/` 设 1 小时）；
  `index.html` 完全不缓存，保证发版立刻生效。

### 9.5 防火墙

`:8080` 要在云厂商控制台放行，**这台机器上的 `ufw`/iptables 改不了那层**。

开 HTTPS 之后：**放行 443**（否则只有 301 能过去、页面打不开），`:8080` 可以不再对外 ——
玩家走 `https://game.yimw.cn`（经 edge 的 443 → admin → game），8080 只是本机调试入口。
注意 `:8080` 是**明文**，对外开放时等于留了一条绕过 HTTPS 的旁路。

---

## 10. HTTPS（边缘 terminated TLS）

> 目标（#742）：四个 host 全部 HTTPS、http 301 到 https、一张证书覆盖四个域名、自动续期。
> 上线前的事实：443 完全没监听，管理端密码与 JWT 在公网明文走，分享卡片因 `og:image`
> 是 http 取不到图。

### 10.1 拓扑与分工

最前面加一跳 `edge`（nginx），它是宿主机 `:80` / `:443` 的**唯一主人**：

| 容器 | 职责 | 什么时候存在 |
| --- | --- | --- |
| `edge` | 终止 TLS，持证书；`:80` 只应答 ACME 校验并 301 到 https；`:443` 把同一个 Host 反代到 `admin:80` | `--profile tls` |
| `certbot` | 每 12 小时 `renew` 一次（webroot），证书落在具名卷 `olua-letsencrypt` | `--profile tls` |
| `admin` | 三站分流**照旧**（它收到的还是原来的 Host）；TLS 下不再对外发布端口，只绑 `127.0.0.1:8081` | 一直都有 |

为什么不让 `admin` 自己 `listen 443`：三站分流已经在它的模板里，边缘只做「原样转进去」，
所以边缘只有一段 `location`。反过来做，80 跳转与 443 站点就得各写一份三站 server 块 ——
同一套路由两份配置，改一处忘一处只在线上看得出来。详见 `deploy/nginx-edge.conf` 头部。

### 10.2 打开它

```bash
# deploy.env 里加两行（这个文件永不提交）
OLUA_TLS=on
OLUA_ACME_EMAIL=you@example.com      # Let's Encrypt 的到期提醒走这里
```

deploy.sh 会自动派生 compose 侧需要的三样东西，**不需要手工改 compose**：

| 写进服务器 `.env` | 作用 |
| --- | --- |
| `COMPOSE_PROFILES=tls` | `docker compose up -d` 自动带上 `edge` / `certbot`（不用每次多打 `--profile`） |
| `OLUA_ADMIN_BIND=127.0.0.1` | 让 admin 不再占公网 `:80` |
| `OLUA_ADMIN_PORT=8081` | admin 退到 8081，把 `:80` 让给 edge |

### 10.3 首次签发（只跑一次）

前提两件事，缺一件就会卡在「校验文件 404」或「连接超时」：

1. 四个域名（`yimw.cn` / `www` / `admin` / `game`）都**解析到这台机器**；
2. 云厂商控制台放行 **80 与 443**（本机 ufw/iptables 改不了那层）。

```bash
bash .workbuddy/skills/olua-deploy/scripts/deploy.sh --tls-init
```

它做的事（顺序不能反）：起后端与静态站但**不起 edge** → 用 `certbot` 的 `--standalone`
占住 `:80` 应答校验（此时 `:80` 是空的）→ 签出 `--cert-name 墨龙诀・初章` 的四域名证书 →
再起 `edge` → 跑完整验收。

> 为什么首次不用 webroot：鸡生蛋 —— webroot 要求 `:80` 上有人把校验文件供出来，而 `:80`
> 归 edge，edge 又要证书才能起 nginx。之后所有**续期**才走 webroot（edge 已在服务）。

### 10.4 续期（无人值守）

| 谁 | 多久 | 做什么 |
| --- | --- | --- |
| `certbot` 容器 | 每 12 小时 | `certbot renew`（剩 30 天才真续，其余静默退出） |
| `edge` 容器 | 每 6 小时 | `nginx -s reload` —— certbot 在**另一个容器**里，这一层没有 Docker socket，只能自己定期重读证书 |

reload 是热操作（不断连接）。就算续期发生在两次 reload 之间，最坏也是「新证书晚 6 小时生效」，
而证书是 90 天有效期，没有任何风险。

### 10.5 验收

`deploy.sh --verify` 在 TLS 模式下的输出多三行，正是 #742 的验收项：

```
admin page: 200                       # https://127.0.0.1/（-k，用 IP 打时证书名对不上）
admin 内网口: 200                      # http://127.0.0.1:8081/（直连后端，验证它自己没坏）
--- HTTPS 专项
http→https: 301 → https://admin.yimw.cn/
证书到期: notAfter=Feb 13 12:00:00 2027 GMT
证书 SAN: DNS:yimw.cn, DNS:www.yimw.cn, DNS:admin.yimw.cn, DNS:game.yimw.cn
```

外部视角再核一遍（本机 DNS 与浏览器缓存都可能骗人）：

```bash
for h in yimw.cn www.yimw.cn admin.yimw.cn game.yimw.cn; do
  curl -s -o /dev/null -w "$h  https=%{http_code}  " "https://$h/"
  curl -s -o /dev/null -w "http=%{http_code}\n" "http://$h/"
done
```

分享卡片：微信调试工具 / opengraph 校验工具读 `https://yimw.cn/`，`og:image` 应当能取到图。

### 10.6 回滚（回到明文 :80）

```bash
# deploy.env 里 OLUA_TLS=off，然后正常发一次
bash .workbuddy/skills/olua-deploy/scripts/deploy.sh
```

`build_compose_env` 不再写 `COMPOSE_PROFILES` / `OLUA_ADMIN_BIND` / `OLUA_ADMIN_PORT`，
compose 回到默认值：admin 重新占 `:80`，edge 与 certbot 因为 profile 不激活而**不会被拉起**
（容器会在下次 `up -d` 时被清掉）。证书留在卷里，再打开 `OLUA_TLS=on` 时可以直接复用。

> ⚠ 浏览器侧不可逆：**301 会被缓存**，回滚后访问过 https 的浏览器仍会往 https 跳。
> 真要回退，得换域名或让用户清缓存 —— 所以「先签好证书、确认 https 全绿，再开 `OLUA_TLS`」。

### 10.7 暂时放置（不是不做）

| 项 | 为什么现在不做 | 重开条件 |
| --- | --- | --- |
| HSTS（`Strict-Transport-Security`） | 一旦下发，浏览器在 max-age 内**强制** https，证书出问题就没有回退余地 | https 稳定跑满一个续期周期（≥90 天）无事故 |
| 证书到期监控告警 | 现在靠 `deploy.sh --verify` 的「证书到期」一行人工看 | 有第二个人接手运维，或出现一次「忘了看」 |
| DNS-01 / 泛域名证书 | 需要 DNSPod API 密钥进服务器；四个固定域名用 http-01 就够 | 出现「动态子域名」需求（如每个副本一个域名） |
| IPv6 / OCSP stapling | 当前没有 AAAA 记录，OCSP 效果也取决于客户端 | 域名加 AAAA 记录 |
