# 客户端资源目录（`client/assets/resources/`）

> **素材不入库**（当前本地 **737 个文件 / 305 MB**，不含 `.meta`）。原先「清单 + GitHub Release 分卷」的分发渠道已下线
> （#1293），资源包由维护者自行保管。仓库根的 `resources.manifest.json` 与
> `client/tools/resources_sync.py`（`manifest` / `verify` / `pack` / `extract`）保留，仅用于本地核对与打包：
>
> ```bash
> python3 client/tools/resources_sync.py verify
> ```
>
> 清单按**完整素材包**出的（历史口径约 2.4 GB / 11 651 个文件），本地若只有部分素材
> （例如 `equipment/`、`monster/` 为空），`verify` 会报差异，属预期。
>
> 「资源路径」在代码里分两处出现：客户端 `configs/`（取图函数 + 具名表）、服务端库表
> （19 个路径列 + `equipment_appearance` 的 6 个 JSON 列 key）。改名要两处一起动，靠
> `node tools/audit-resource-refs.cjs` 兜底（它会逐条核对磁盘上真有这个文件）。

## 一、顶层只分「域」，界面零件全收在 `ui/`

一眼能看清的代价是**同一层不许混两类东西**：界面零件（按钮、底图、图标）全部进 `ui/`，
实体与特效按域平铺。17 个顶层项 = 15 个目录 + 两份清单（`image-manifest.json` / `audio-manifest.json`）。

下表「当前体积」列为本地实测（737 文件 / 305 MB）；`equipment/` 与 `monster/` 当前为空目录，
是本地素材未同步，不是目录被废弃。

| 目录 | 体积 / 文件 | 装什么 | 代码入口 |
| --- | --- | --- | --- |
| `audio/` | 6.6M / 14 | 14 个音效 / 音乐（`wav` / `mp3`，**文件路径入库**，运营在管理端挑） | 库表 `audio_settings.file_path` → `ui/core/SoundManager` |
| `effect/` | 101.6M / 316 | 特效图集，按用途八分：`background`（62.3M）/ `skill`（25.7M）/ `border`（5.1M）/ `light`（4.4M）/ `aura`（氛围光环）/ `upgrade` / `status` / `select`。`select/` 收**两种地面光标**：`player@0`（选角界面选中角色）与 `monster@0`（地图上点中怪），同类放一起 | `configs/images.effectImage`（#1907 迁入）、`effectSelectImage`、`configs/{border,background,light}`、库表 `equipment_appearance.borders`（30 个 key）、`ui_effects` |
| `equipment/` | **0** | 装备，**一个部位一个目录**（目录名用复数）：`clothes/`、`weapons/` 各三套（`icon` 图标 / `in` 内观 / `out` 外观）；`belts/`、`helmets/`、`necklaces/`、`rings/`、`shoes/`、`wristbands/` 只有扁平图标（这批素材没给内外观）。图标一律 `<编号>.png`，编号即装备 id 的数字部分。**当前本地为空目录，素材未同步** | 库表 `equipments.{icon,in_atlas,out_atlas}`、`fashions.{icon,in_res,out_res}`（57 个字段全指向这里） |
| `font/` | 2.6M / 1 | `global.ttf`（**固定名**，名字就是「全局字体」这个角色，#1641 起**随仓库入库**，是 resources 里唯一进版本库的素材）。当前内容 = 荆南麦圆体（内部名 `Kingnam Maiyuan Beta`，7143 个汉字），已并入 7 个界面会用到的符号（`×→…±▾▴©`）。换字体**只替换这一个文件、名字不动**，但要重做缺字补齐 | `uiImages.defaultFont`（`configs/layout/images`，恒为 `font/global`）→ `UiHelper.applyDefaultFont` / `watchDefaultFont` |
| `item/` | 131K / 34 | 物品图标，按**大类**分层：`consumable/drugs/`（11 张药品，`drug-hp-1` 这类语义名）、`currency/`（16 张货币道具：`gold-*` 8 张在用、`silver-*` 8 张未引用，见「六」）、`scroll/`（7 张升级卷轴，见「七」）。装备图标不放这里 —— 那是 `equipment/<部位>/` 的事（#777 迁走） | 库表 `drugs.icon` / `money_items.icon` / `level_scrolls.icon` / `items.icon` |
| `map/` | 16.0M / 26 | **资源目录不是地图 id**：`00000/`、`1/`、`40/` 三个，每目录 `<目录名>.tmx` + 图块 `*.tsx` / `*.jpg` + `preview.jpg`。8 张地图经库表 `maps.src_map_id` 多对一映射到这三个目录（`00001 → 40`，`00002~00007 → 1`） | `images.mapPreviewImage`；`map/` **不参与改名**（Tiled 工程内部互相引用） |
| `monster/` | **0** | `icon/` 头像 + `out/` 地图上的八方向动作。**当前本地为空目录，且库表 `monster_presentation` 0 行** | 库表 `monster_presentation.{icon,out}` |
| `npc/` | 1.9M / 18 | NPC 外观图集（`2108.plist` 平铺） | 库表 `npcs.src`（14 行；其中 5 行指向 `npc/00040`，本地缺这份素材） |
| `role/` | 1.9M / 44 | 主角本体：`boy/` / `girl/` 各 11 个动作目录 | `configs/role`、`configs/animation` |
| `skill/` | 886K / 33 | 技能图标（33 个文件平铺，编号 = 技能 id；#1702 起**没有 `icon/` 子目录**） | 库表 `skills.icon` / `statuses.icon`（状态图标选的是同一批图） |
| `soul/` | 82.8M / 74 | 战魂动画图集（`13001.plist` 平铺） | 库表 `souls.animation`（37 行，全覆盖） |
| `teleport/` | 1019K / 6 | 传送点图标（`00001.plist` 平铺图集） | 库表 `teleports.src`（3 行，全覆盖） |
| `title/` | 12.6M / 68 | 称号动画图集（`13009.plist` 平铺） | 库表 `titles.animation`（34 行，全覆盖） |
| `ui/` | 39.1M / 65 | **全部界面零件**，见下表 | `configs/images.ts` 的取图函数（#1907 迁入） |
| `wing/` | 36.0M / 36 | 翅膀外观图集（`wing_100004@1` 这种多段） | **当前没有任何引用**：代码无字面量、库表也无字段指向（`fashions` 的 57 个字段全在 `equipment/clothes`） |

> `logo.png` 已经不存在（2026-11-27 那版素材就没有），`ui/Login.ts` 顶部注释里「主标与顶栏品牌共用
> `resources/logo.png`」是一句过期说明，代码并不加载它。各端图标现在直接用 `admin/` 与官网的资源。


`ui/` 之下（每个子目录对应 `images.ts` 里一个取图函数，**代码里不许再出现裸路径字符串**）：

| 子目录 | 体积 / 文件 | 取图函数 | 内容 |
| --- | --- | --- | --- |
| `ui/avatar/` | 70K / 6 | `avatarImage(职业, 性别)` | 角色头像 `1-1` ~ `3-2` |
| `ui/create-role/` | 29.3M / 24 | `uiCreateRole` | 选角 / 建角；`preview/` 下 6 组 `<职业>-<性别>-{stand,show}@0` 图集 |
| `ui/hud/` | 49K / 2 | `uiHud` | 摇杆底座与手柄 |
| `ui/login/` | 9.6M / 20 | `uiLogin` | 登录界面（`hero-bg.jpg` + 图标 + 输入框底） |
| `ui/money/` | 3K / 1 | `uiMoney` | 货币图标（`bind-gold`） |
| `ui/slot/` | 22K / 12 | —（路径入库） | 各部位底图（`cloth` / `belt` / `accessories` …），由库表 `equipment_slots.image_src` 下发（该表当前 0 行） |

> 「界面零件一律矢量」（#1059）之后，`ui/button/`、`ui/common/`、`ui/dialog/`、`ui/loading/`、`ui/mall/`、
> `ui/minimap/`、`ui/nav/`、`ui/tips/` 八个目录连同 `uiButton` / `uiCommon` / `uiDialog` / `uiLoading` /
> `uiMall` / `uiMinimap` / `uiNav` / `uiTips` 八个取图函数**已经全部删除**；弹窗框、按钮、血条、格子、
> 圆点改由 `Graphics` 现画。现在 `images.ts` 只剩 10 个取图函数 + 一张 `uiImages` 具名表。


## 二、命名规范

改名的目标只有一个：**看名字能猜出它在哪、是谁**。规矩如下（2026-11 统一，共 863 次改名）。

| 规则 | 例子 | 说明 |
| --- | --- | --- |
| 目录与文件名**全小写 + 连字符** | `create-role` / `auto-fight-close` | 不用下划线、不用大写、不用拼音缩写 |
| 图集 **`.plist` 与 `.png` 同名成对** | `border-30135.plist` + `border-30135.png` | 帧名在 plist 内部是 `<基名>_0000` |
| 一套画多张表时加 `@<序号>` | `wing_100004@0` / `@1`、`monster@0` | 序号是**表**的序号，不是帧号 |
| 语义前缀代替原始编号 | `border-30135` / `bg-16000` / `light-1` | 原来是 `sfx_30123_0`（`sfx` = sound effect，被错用在图上）；现在前缀说清用途，编号（美术资产号）保留 |
| 光柱六档 | `light-1` … `light-6` | key 同时是 `ui_effects` 的行键与素材名，**不含斜杠**（会拼进节点名） |
| 纯数字名保留 | `title/13009`、`soul/13001`、`npc/2108`、`equipment/rings/2010210`、`monster/1`、`skill/1001`、`map/1` | 这些编号是配置里的 id（装备的编号就是 id 的数字部分），改名等于改数据；只把它们**收进有意义的目录** |
| 禁止出现的东西 | `sfx_` 前缀、非 ASCII、空格 | 审计会拦 |

## 三、图集在磁盘上有两种形态

代码只调一个入口 `AnimationHelper.loadLoopFrames(src)`，两种形态都吃 —— 因为它先
`resources.getInfoWithPath(candidate, SpriteAtlas)` 探一遍 `[src, src/<基名>]`，
命中就按图集加载，否则回退「目录里的散帧」。

1. **平铺**：`effect/border/border-30135.plist`（同目录一堆平级的图集）
   用于 `effect/{border,background,light}`、`title`、`soul`、`npc`、`wing`。
2. **目录内同名**：`role/boy/stand/stand.plist`、`equipment/clothes/out/005/stand/stand.plist`、
   `ui/create-role/preview/1-1-stand@0.plist`
   用于「一个动作一个目录」的成套动画。

> 平铺图集曾经是踩过坑的地方：老代码只看 `getDirWithPath(src, SpriteAtlas)`，
> 平铺目录里没有同名图集，于是把标题 / 战魂 / NPC / 边框 / 背景全当「没图集」回退散帧目录，
> 一律加载失败。新增平铺目录时务必确认走的是上面的两形态入口。

## 四、`.meta` 是 uuid 载体

- **改名必须连 `.meta` 一起改**（`x.png` → `x.png.meta`）；目录改名同步目录级 `.meta`。
- 孤立 `.meta`（对应文件已不存在）与空目录要清掉，否则编辑器里留一堆空节点。
- 不要手写 uuid；缺 `.meta` 的目录交给编辑器在导入时生成即可。

## 五、改名 / 搬家的固定动作

1. **磁盘**：`tools/oneoff-migrate-resources.cjs` 是这次搬迁的规则表（声明式 `LAYOUT`，
   最长前缀命中，带干跑与冲突检测）。一次性脚本，留作记录，不挂 CI。
2. **plist 自引用**：`realTextureFileName` / `textureFileName` 与每帧 key 都带图集基名。
   只改文件名不改 plist ⇒ 运行时「图集在、贴图找不到」。按 `oldBase → newBase` 全文替换。
3. **库**：19 个路径列 + 6 个 JSON 列 key（`tools/oneoff-migrate-resource-paths.cjs`）。
   #1520 起库是唯一权威（`server/data/config-sync.sql` 已删），改路径直接改库，再去管理端对应页面核对一遍，
   不再有第二份投影需要同步。
4. **客户端**：`configs/images.ts` 的取图函数与具名表（#1907 迁入）、`configs/{border,background,light,role,animation}`、
   `types/*` 注释。
5. **门禁**：`node tools/audit-resource-refs.cjs`（静态字面量 + 展开型引用 + 磁盘结构自检 + 快照 key 点名）
   与 `make test-changed`。
6. **清单**：动过素材后 `resources_sync.py manifest`（不带 `--version` 沿用原版本号），保持清单与磁盘一致。

零引用素材**不删只归档**：移到 `_loose_frames_archive/orphans-<年月>/`（该目录 gitignored，
同卷移动可随时移回）。

## 六、货币道具图标（`item/currency/`，#785）

货币道具（绑定元宝）是**可使用的背包道具**，用法与药品同类：格子里的
图标 = 这张图，使用后往角色账本入账。它和 HUD 上那一排「货币数量小图标」
（`ui/money/`，那是界面零件）是两回事 —— 别放反了。

- **放哪里**：`client/assets/resources/item/currency/`（目录已建好，把图丢进去即可）
- **叫什么**：`<货币>-<面值>.png`
  - 货币：`gold`（绑定元宝，唯一在用的货币）；`silver` 那 8 张目前没有任何数据引用
  - 面值：`10` / `50` / `100` / `200` / `500` / `1000` / `5000` / `100000`
- **要几张**：1 × 8 = **8 张**（对应库表 `money_items` 的 8 行）
- **注意**：HUD 的 `ui/money/` 只有 `bind-gold.png` 一张（界面零件，不是背包道具图标）
- **格式**：`.png`，透明底，正方形（与 `item/consumable/drugs/` 那批同尺寸即可）
- 全名清单：

```
gold-10.png        gold-50.png        gold-100.png        gold-200.png
gold-500.png       gold-1000.png      gold-5000.png       gold-100000.png
```

> 路径不是写死在代码里的：库表 `money_items.icon` 存的就是上面的相对路径（不含扩展名）。
> 所以在管理端「货币道具」页新建一档面值时，图标默认按同一规则派生
> （`item/currency/<货币>-<面值>`）；也可以点「图标」的**选择**按钮从磁盘里挑，
> 或者自己填别的路径 —— 图片换名 / 换位置只影响这一列。
>
> 素材不进库：`.meta` 交给 Cocos 导入时生成；新增整批素材后要重新出清单
> （`resources_sync.py manifest`，不带 `--version` 沿用原版本号），本地 `verify` 才一致。

## 七、升级卷轴图标（`item/scroll/`，#787）

升级卷轴（硬性 +1 级、带等级区间）也是**可使用的背包道具**，格子里的图标 = 这张图。

- **放哪里**：`client/assets/resources/item/scroll/`（目录已建好）
- **叫什么**：`level-scroll-1.png` … `level-scroll-7.png` —— **一卷一张**（按卷号分文件；
  想合并成一张也行，在管理端「升级卷轴」页逐卷点图标的**选择**按钮改路径即可）
- **格式**：`.png`，透明底，正方形（与 `item/consumable/drugs/` 那批同尺寸即可）
- 路径同样**不是写死在代码里**：`level_scrolls.icon` 存相对路径（不含扩展名），
  新建一卷时缺省按卷号派生 `item/scroll/level-scroll-N`（见 `levelScrollIconOf`）。
- **待办**：现在这 7 张都是脚本画的占位图（米黄卷纸 + 金轴头 + 红系带 + 金星），美术出图后直接换同名文件即可，
  库里的路径不用改。
