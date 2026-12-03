# olua-ui 组件速查（design/olua-ui/ui.css）

用组件前先到 `design/olua-ui/index.html` 看演示与参数表（每个组件都有可视化 demo + spec 表）。此处只列**语义与坑**，样式细节以 ui.css 为准。

## 基础骨架

| 组件 | 类名 | 说明与坑 |
|---|---|---|
| 舞台 | `.stage > .stage-inner` | 1920×1080；弹窗页骨架 = stage-inner > (.stage-bg--blur + .stage-scrim) + .layer.layer--dialog.center |
| 面板 | `.panel` + `--rivet`（铆钉款）/ `--veil`（HUD 常驻无头款） | HUD 常驻件用 veil、不带头 |
| 头/体/脚 | `.panel-head`（title + close）/ `.panel-body.scroll` / `.panel-foot` | foot 可拆卸：没有真操作就不渲染（`:empty` 自动隐藏） |
| 弹窗层级 | `.scrim` / `.layer--dialog` | `.npcbar`（全宽对话条）自带 `z-index: var(--z-dialog)`，否则会被 HUD 层盖住 |
| 滚动 | `.is-scroll` + `.panel-body.scroll` | 只让正文滚，头/foot 固定；长列表配 `.scroll--fade` 底部渐隐 |

## 表单与操作

- `.field/.input(.input--sm)`、`.check-line`、`.btn`（primary/gold/ghost/danger + `--xs/--sm`、`.btn-plus` 26×22 加点钮）
- `.tabs/.tab(.is-on)` + `.badge`、`.pgn` 分页
- **按钮顺序铁律**：确认（主操作）在左、关闭/取消在右；单按钮无取消时居中
- **删除类操作必须二次确认**：真弹窗（scrim + 小 panel + 危险按钮），不用「再点一次」按钮态

## 列表与内容

- `.row`（`--active/--jade/--me`）+ `.row-main/.row-name/.row-sub/.row-meta/.row-actions`（name/sub 自带省略）
- `.card(.card--ov/--dim/--on)` + `.card-name/.card-meta`（内置省略）；`.list`
- `.kv`（dt/dd）+ `dd.txt`（长文本值走 UI 字体，不上 Cinzel 大写）+ `dd.up` 绿字
- `.sec-t` / `.section-title(.meta)` / `.notice-bar` / `.notice-row(--warn)` / `.divider`
- `.tag` 六变体 / `.badge` 六色 + `--muted`；`.diff(--up/--down/--flat)` 较生效档 ±N
- `.meta-line`（左右两端小字行）、`.tip` 详情气泡、`.toast`、`.empty`

## 格子与物品

- `.slot` 品质 `--q1…q6` + `--empty` + `.slot-num`（数量角标，>999 显示 ×999+，内置省略）
- `.slot--sm` 48px 档（11 列网格用）；`.slot--dragging`（拖起半透明）/ `.slot--target`（落点金框）——拖拽设键/拖拽丢弃的唯一画法
- `.ibox(.ibox--sm)` 行内图标 + `.ipop` 悬停物品速览（nm/tp/at/tip 四段）；`.ipop` 贴边裁切：边缘列 nth-child 翻转方向
- `.keycap(--on/--empty)` 键帽：`--on` 顶部金三角，与 `.slot--target` 落点态区分
- `.balance` 余额条、`.plate` 名牌、`.emblem(--sm)` 圆徽记（称号/元神/成长线预览）

## 地图与世界

- `.map-canvas`（`.grid/.zone/.lbl/.road/.hint/.pt/.pt--mob/.pt--me/.vign`）+ `.legend(.lg-*)`
- `.domcard(--on)` 世界地图区域卡；`.bubble` 头顶气泡；`.cmsg` 四频道消息行（world/guild/private/sys）；`.chat-chip`、`.mini-btn` 24×24
- `.npcbar(-head/-body/-foot)` 全宽底部对话条（1920 贴底，head 92/body 自适应/foot 72）
- `.gbody` 三栏容器 150/minmax(0,1fr)/168（转生式布局）

## 场景页专用

- `.onote` 操作说明注卡：舞台左下（`left/bottom 20`，guide 层 pointer-events:none），每页必挂；位置被占时页内覆写 left/top（如 04-hud 挪到任务追踪下方）
- `.avt(.avt--sm/.avt--lg)` 头像；`.orb` 血蓝球；`.bar(.bar--jade/--exp)` 进度条

## 组件入库规则（第一设计准则）

1. 页面内**禁止手搓组件级样式**（颜色/圆角/边框/阴影/字号/字体），页面 style 只留定位布局（grid/flex/gap/尺寸/省略兜底）
2. 发现缺组件：**不要并发改 ui.css**（多代理会冲突）→ 上报主会话/统一入库 → 页面回填消费
3. 新组件类名避开 `.auto/.grid/.cap/.sw` 这类通用名（易撞车）；命名跟语义（`.notice-bar` 公告条 ≠ `.notice-row` 提示行）
4. 每个新组件入库后同步登记 `index.html` 组件文档（demo + spec 表），色板类 `.sw→.swt` 避让开关
5. 兜底写进组件而不是页面：省略号（`.plate`、`.card-name`、`.slot-num` 都已内置）、长文本 `.kv dd.txt`
