# olua-ui 组件速查（design/olua-ui/ui.css）

用组件前先到 `design/olua-ui/index.html` 看演示与参数表（每个组件都有可视化 demo + spec 表）。此处只列**语义与坑**，样式细节以 ui.css 为准。

## 基础骨架

| 组件 | 类名 | 说明与坑 |
|---|---|---|
| 舞台 | `.stage > .stage-inner` | 1920×1080；弹窗页骨架 = stage-inner > (.stage-bg--blur + .stage-scrim) + .layer.layer--dialog.center |
| 面板 | `.panel` + `--rivet`（铆钉款）/ `--veil`（HUD 常驻无头款） | **弹窗层**用 rivet；**HUD 常驻窗（聊天/消息记录/小地图）一律裸 `.panel`，四角不许有金点** |
| 头/体/脚 | `.panel-head`（title + close）/ `.panel-body.scroll` / `.panel-foot` | foot 可拆卸：没有真操作就不渲染（`:empty` 自动隐藏）；**页级按钮（加好友 / 退出帮会 / 一键回收 / 转生）必须进 foot，不进滚动正文**，行内操作（通过/拒绝/踢出）才随行 |
| 弹窗层级 | `.scrim` / `.layer--dialog` | `.npcbar`（全宽对话条）自带 `z-index: var(--z-dialog)`，否则会被 HUD 层盖住 |
| 滚动 | `.is-scroll` + `.panel-body.scroll` | 只让正文滚，头/foot 固定（`.panel.is-scroll > .panel-head/.panel-foot/.tabs{flex:0 0 auto}`）；长列表配 `.scroll--fade` 底部渐隐 |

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
- `.meta-line`（左右两端小字行）、`.toast`、`.empty`
- **详情弹窗两形态（名字都叫「详情弹窗」）**：`.ipop` = 格子/图标上的纯 CSS 悬停速览（nm/tp/at/tip 四段，`:hover` 出、贴格、指针穿透），`.tip(.tip-head/.tip-line/.tip-desc)` = 独立详情卡（240 宽，悬停即开即收，装备的属性/Ctrl 对比都在这层）；需要按钮的（技能 07 / 任务 11）走真弹窗骨架。只读信息**永远不套 scrim + layer--dialog**。

## 格子与物品

- **通用右键菜单** `.ctx-menu`（176 宽）+ `.ctx-head`（物品名 + 数量）/ `.ctx-item`（`--danger` 朱红危险项 / `--disabled` 置灰）/ `.ctx-sep` / `.ctx-hint`：全局一套，背包 / 仓库 / 技能等复用；**只渲染可用项**（不适用与未上线项不出现，不是置灰），行式透明行 + 悬停染金 + 左侧单字图标，高度随行数收；可叠加消耗品多一行「批量使用」（整格用完，不弹确认）、卖出按价签出现；不再按场景换样式；丢弃 / 卖出走真确认弹窗（38 号）。菜单必须放在 `.layer--dialog` 里，否则被 `.stage-scrim` 压暗。
- `.slot` 品质 `--q1…q6` + `--empty` + `.slot-num`（数量角标，>999 显示 ×999+，内置省略）
- `.slot--sm` 48px 档（11 列网格用）；`.slot--lg` 96px 档（大奖陈列 / 单件特写）；`.slot--dragging`（拖起半透明）/ `.slot--target`（落点金框）——拖拽设键/拖拽丢弃的唯一画法
- `.slot-corner`（绿点「换」）/ `.slot-corner--gold`（金点「奖」，抽奖大奖格）；品质字形色 `.slot--qN .glyph` 自动取色，页面不写内联 color
- `.lot-cell(.lot-cell--grand)` + `.lot-nm` / `.lot-ch`：抽奖奖品格（48 格 + 单行名 + 概率行），一行 5 格 / 20 格一页，行高锁死保证 4 行排满；结果页 37 复用同组件、只留件数行
- `.ibox(.ibox--sm)` 行内图标 + `.ipop` 悬停物品速览（nm/tp/at/tip 四段）；`.ipop` 贴边裁切：边缘列 nth-child 翻转方向
- `.keycap(--on/--empty)` 键帽：`--on` 顶部金三角，与 `.slot--target` 落点态区分
- `.balance` 余额条、`.plate` 名牌、`.emblem(--sm)` 圆徽记（称号/元神/成长线预览）

## 地图与世界

- `.map-canvas`（`.grid/.zone/.lbl/.road/.hint/.pt/.pt--mob/.pt--me/.vign`）+ `.legend(.lg-*)`
- `.domcard(--on)` 世界地图区域卡；`.bubble` 头顶气泡；`.cmsg` 四频道消息行（world/guild/private/sys）；`.chat-chip`、`.mini-btn` 24×24
- `.act-strip` / `.act-strip-t` / `.act-tile(--hot/--lock)` HUD 活动条：平铺一行、无面板壳，标签 + 图标 + 名称横排，两端与小地图对齐（**不要用 `.acts`**——那是 09-mail 的 `.mail-bar .acts` 工具组）
- `.map-rail` 小地图下方功能按钮条：一行 5 颗 58×24、字号 10（304 宽排得下），红点 7px 贴右上内侧
- `.npcbar(-head/-body/-foot)` 全宽底部对话条（1920 贴底，head 92/body 自适应/foot 72）
- `.achint` / `.acsec` / `.acgrid`（内含 `.check-line`）自动辅助勾选清单：说明行 + 分节标题 + 一行三列勾选格（自动回收 32 / 自动使用 33 共用）
- **成长线弹窗骨架** `.grow`（800×460）+ `.gbody`（154 / minmax(0,1fr) / 176）+ `.gleft`（页签 + `.glist` 内滚动）+ `.gcenter`（用 `.card` 配，中栏预览 404）+ `.gside` / `.gcost`（`.kv` 紧凑 2px、底块贴栏底）+ 脚部动作（`.grow .panel-foot .btn` min-width 220）——军衔 17 / 称号 25 / 元神 26 / 转生 29 共用，改骨架只改 ui.css，页面只填数据

## 场景页专用

- `.chat` / `.chat .panel` + `.chat-head` / `.cmsg` / 输入行常驻聊天窗（左下 356×302，位置尺寸底色**唯一来源在 ui.css**，04-HUD 与 14-聊天共用，页面只写定位）；同类常驻件还有 `.mlog`（消息记录，在 ui.css）、`.map`（小地图容器，04 页级定位）+ `.map-head`（标题条，**只写图名不带下拉箭头**，点面板本体 / M 键开世界地图）
- `.onote` 操作说明注卡：舞台左下（`left/bottom 20`，guide 层 pointer-events:none），每页必挂；位置被占时页内覆写 left/top/right（04-hud 挪到任务追踪下方、14-chat 挪到右下避让世界气泡），覆写后**必须量矩形确认不压常驻窗**
- `.info` 左上身份条三行（**04-hud 页级样式，不在 ui.css**）：名字 + 「1转100级」（转生与等级合并，0 转只写级别）+ 绑定元宝 + 贵族 N（默认 0 弱化色，>0 换 `--q-epic`）
- `.avt(.avt--sm/.avt--lg)` 头像；`.orb` 血蓝球；`.bar(.bar--jade/--exp)` 进度条
- 06 角色信息弹窗版式（760×570，页级 flex 三栏）：内观立绘 320 左 / 装备两列（左5+右5，`.eslot` 67 高对齐）居中 + 其下 3 槽（甲居中）/ 基础属性**单列** 10 行（物/魔/道攻 + 物/魔/道防 + 生命/魔法上限 + 暴击率 + 战斗力）+ 属性加点贴底（`margin-top:auto`）；左右列 `.ipop` 要贴边翻转，首行改向下弹免顶出面板

## 尺寸口径

不按「好看一样大」定，按内容定（详见 SKILL.md 铁律 13）：高随内容收（21 设置 520×250）；宽不够就加宽并登记 index（06 760 / 17·25·26·29 800 / 27 960）；改完实测 `scroll* == client*`，防内容漏出面板。

## 组件入库规则（第一设计准则）

1. 页面内**禁止手搓组件级样式**（颜色/圆角/边框/阴影/字号/字体），页面 style 只留定位布局（grid/flex/gap/尺寸/省略兜底）
2. 发现缺组件：**不要并发改 ui.css**（多代理会冲突）→ 上报主会话/统一入库 → 页面回填消费
3. 新组件类名避开 `.auto/.grid/.cap/.sw` 这类通用名（易撞车）；命名跟语义（`.notice-bar` 公告条 ≠ `.notice-row` 提示行）
4. 每个新组件入库后同步登记 `index.html` 组件文档（demo + spec 表），色板类 `.sw→.swt` 避让开关
5. 兜底写进组件而不是页面：省略号（`.plate`、`.card-name`、`.slot-num` 都已内置）、长文本 `.kv dd.txt`
