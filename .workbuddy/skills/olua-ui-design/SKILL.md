---
name: olua-ui-design
description: olua 项目「design/olua-ui 全站 38 页设计系统」的重绘/新增/验收工作法沉淀。核心口径：第一设计准则——所有元素必须来自 ui.css 组件库，缺组件先入库再用（页面 style 只留定位布局，禁手搓组件样式）；用户定过的硬性铁律——全局可见文案禁英文（Ctrl/ESC 键名例外）、设计冗余兜底（长名省略/大数万缩写/×999+/空态/删除必须二次确认弹窗）、弹窗按钮确认在左取消在右、每页挂 .onote 操作说明注卡、过场页（登录/选角/加载）左上角无 logo 文字、技能快捷键=拖拽图标（无快捷键弹窗）、一个弹窗一页（禁止把第二个弹窗藏进 #state）、HUD 常驻件不套弹窗壳也不加铆钉、面板高度按内容收（不撑基准高）、页级按钮进 panel-foot 不随正文滚。涵盖：弹窗页标准骨架（stage-bg--blur+scrim+layer--dialog.center+panel 四段）与常驻 HUD 页骨架、尺寸口径（宽按内容加宽并登记 index；高按内容收）、详情弹窗两形态（只读悬停 vs 单击带操作，统一叫「详情弹窗」）、组件速查与入库规则（并发会话禁改 ui.css、类名避通用名、兜底写进组件）、三重验证工作法（标签配对+精确溢出审计+英文扫描+截图，脚本 scripts/verify.mjs）及其坑（#state 变体必须全新加载、入场动画期间截图假报溢出、滚动区内部裁切不算溢出、多代理分工与缺组件上报流）。触发场景：用户说"重绘/新增设计页""改 olua-ui 设计稿""按组件库画""缺组件""设计验收/检查溢出""清英文""加操作说明""删除要确认""按钮顺序""这弹窗太高/太窄""这不该是弹窗"或任何涉及 design/olua-ui/ 目录的 UI 设计任务。
agent_created: true
---

# olua 客户端 UI 设计工作法（design/olua-ui）

全站 38 页（`screens/` 38 个 html，编号 01–39，**22 号是空号**；其中 01–04 是场景页、14 聊天是常驻 HUD 页，其余为弹窗页）组件化重绘的完整沉淀。设计系统位于 `design/olua-ui/`：`tokens.css`（设计变量）→ `ui.css`（组件库，唯一来源）→ `screens/*.html`（38 页界面）→ `index.html`（组件文档，每个组件有 demo + spec 表，§19 是页面索引）→ `assets/`（立绘/背景，三职业×男女 6 张角色图）。

## 一、硬性口径（用户逐条定过，违反即返工）

1. **第一设计准则**：所有元素必须来自组件库，缺组件就新增，不允许手搓。页面 `<style>` 只留定位布局（grid/flex/gap/尺寸/长文兜底），出现任何组件级属性（color/border/border-radius/box-shadow/font-size/font-family/letter-spacing/opacity）即违规。
2. **全局禁英文**：可见文案零英文——eyebrow 角标（`BAG · B` 之类）整段删；`BUILD/VER/Lv./PING` 中文化；`Lv.42` → `42 级`。例外：`Ctrl`/`ESC` 等键名、`<title>`、游戏名 `Olua`（品牌名）。
3. **设计冗余**：每个可变文本位都要有兜底——长名省略号（优先用组件内置）、大数万缩写（≥1 万 → `1.2万`）、数量 `×999+`、空态、删除两步确认。验收前做长文本压力测试（注入 26 字名 + 128.4万 重跑溢出）。
4. **删除类操作必须二次确认**：真弹窗（scrim + 小 panel，正文写清后果「永久清除，无法恢复」+ 确认/取消），不用「再点一次」按钮态。适用：删角色/邮件/好友、踢人、解散、丢弃。
5. **弹窗按钮顺序**：确认（主操作）在左、关闭/取消在右；单按钮无取消居中；多操作 foot 主操作最左、破坏性最右。
6. **每页挂 `.onote` 操作说明注卡**：打开（从哪个入口）/ 关闭 / 怎么触发（穿戴/回收/拖拽设键…）/ 兜底，逐条写实。位置默认舞台左下，被占时页内覆写定位。
7. **过场页（01 登录/02 选角/03 加载）左上角不放 logo 和文字**。
8. **游戏不分线**：不存在「几线/线路/选线」设计（产品事实，2026-12 用户定）。地图页只有地图预览 + 大陆传送官；小地图无「线路」按钮；加载页无「N 线」。
9. **交互口径**：技能快捷键 = 按住技能图标拖到快捷栏槽位（`.ibox--dragging` 源 + `.slot--target` 落点同屏演示），无快捷键设置弹窗；单击图标出详情。物品操作走**通用右键菜单**（38 号，全局一套 `.ctx-menu`）：任意物品格右键弹菜单，只列这件物品能做的事（消耗品 = 使用/丢弃，可叠加时多一行批量使用；装备 = 穿戴/卖出/丢弃；卖出按价签出现），不适用与未上线项不出现、菜单高度随行数收；不再有「装备右键直接穿」的双行为；**丢弃有菜单项**，点了直接弹真确认框，按住物品拖出面板松手到地图仍是另一条入口。
10. **一个弹窗一页**：一个面板里只放一个弹窗的内容。把第二个弹窗藏在 `#state=xxx` 且默认 `display:none`，等于浏览时看不见 = 没设计（33 自动使用就是这么从 32 里拆出来的）。功能相关可以共享骨架/组件，但页面分开、index 各占一行。
11. **物品/对象详情：形态分两类，名字统一叫「详情弹窗」**（2026-12 用户定，避免开发误会）：
    - **只读 → 悬停详情弹窗**：指针进即出、移开即收、贴格子/贴鼠标摆位，无操作按钮，永远不做成带 scrim 的居中弹窗（物品详情：`createGoodDetailDialog + bindGoodHoverDetail`）。
    - **带操作 → 单击弹窗**：需要升级 / 前往 / 穿戴 / 确认等按钮，走标准 `layer--dialog + panel` 骨架（技能详情 07、任务详情 11）。
    - 两套形态**不混用**，`onote` 里写明「哪个是单击、哪个是悬停」。装备完整版以 23 号为基准，普通物品简版只在 23 号归档，其他页不引用。
12. **HUD 常驻件不是弹窗**：聊天、消息记录、小地图、活动条不套 `.scrim/.layer--dialog`，也不加 `.panel--rivet` 铆钉（三扇 HUD 窗统一无金点，弹窗层仍保留铆钉）。位置/尺寸/底色入 ui.css 作唯一来源（`.chat` 由 04 与 14 共用），页面只留定位。
13. **尺寸按内容定，不按「好看一样大」定**：
    - 高度**随内容收**，两行内容不要撑 460（21 设置 520×460 → 520×250）；内容多了再加高。
    - 宽度不够就**加宽面板**，不要把内容挤窄（06 600→760、17/25/26/29 →800、27 960）。宽度没有 600 硬上限了，但**每页尺寸必须登记到 index 对应行**（`800×460` 这类写法）。
    - 改尺寸后必须实测 `scrollWidth/scrollHeight == clientWidth/clientHeight`，防止内容漏出面板（06 曾因高度不够让甲槽漏到面板外）。
14. **页级按钮固定在 `panel-foot`**（不随正文滚动），`panel.is-scroll` 保证 head/foot 固定；只有绑定某一行的行内操作（通过/拒绝/踢出/私聊）才留在行内。空 foot 不渲染（`:empty`）。

## 二、弹窗页标准骨架

```html
<div class="stage"><div class="stage-inner">
  <div class="stage-bg stage-bg--blur"></div>          <!-- 或 .stage-bg > img -->
  <div class="stage-scrim"></div>
  <div class="layer layer--dialog center">
    <div class="panel panel--rivet is-scroll" style="width:600px;height:460px">
      <div class="panel-head"><h2 class="panel-title">标题</h2>
        <button class="panel-close" aria-label="关闭">×</button></div>
      <div class="panel-body scroll">…</div>           <!-- 只有真滚动内容才挂 -->
      <div class="panel-foot">…</div>                  <!-- 没有真操作就不渲染 -->
    </div>
  </div>
  <div class="onote">…</div>
</div></div>
```

**常驻 HUD 页骨架**（04 主界面 / 14 聊天这类不成窗的）：

```html
<div class="stage"><div class="stage-inner">
  <div class="stage-bg"><img src="../assets/bg-xxx.png" alt=""></div>
  <div class="chat"><div class="panel">…</div></div>    <!-- 无 scrim、无 layer、无铆钉 -->
  <div class="onote">…</div>                            <!-- 位置被占就页内覆写，别和常驻窗压盖 -->
</div></div>
```

- 尺寸：**600×460 是常规弹窗起点**，不是上限。宽 760（06 角色信息，内观 320）/ 800（成长线骨架 17/25/26/29）/ 960（27 世界地图）；高按内容算，两行内容 250 就够。
- `panel--veil`（无头款）只给 HUD 常驻件。
- 三栏同构页一律用成长线骨架 `.grow + .gbody(154 / 1fr / 176) + .gleft/.glist + .gcenter + .gside/.gcost`，不要每页各写一份三栏网格。
- 多面板陈列页（07 技能）：面板底边对齐同一水平线，窗间留空。

## 三、工作流

**新画 / 重绘一页：**
1. **先定形态**（比选组件更早）：这是弹窗、常驻 HUD 件、还是悬停详情？带操作才做弹窗；只读信息用悬停卡；常驻件不套壳。一页只放一个弹窗，第二个拆页。
2. 先读 `index.html` 组件文档选组件（速查见 `references/components.md`）；数一下要几行几列、内容高度，按内容定尺寸（高按内容收、宽不够就加宽），别直接套 600×460。
3. 页面只写定位布局 + markup；发现组件缺口 → **入 ui.css（先 grep 类名不撞车）** → 再回填页面 → 同步登记 index 文档。
4. 加 `.onote`；可变文本位逐个过兜底口径（铁律 3/4/5/11）。
5. 跑 `scripts/verify.mjs`（见下）→ 实测宽高无溢出 → 截图目检 → 修到全绿 → index 该行写清尺寸与形态。

**多代理并行重绘**（一页一批最有效）：
- 分工时按页划分，**只有主会话能改 ui.css / index.html / tokens.css**，代理缺组件 → 上报 → 主会话入库 → 通知回填；这样避免并发写冲突与类名撞车。
- 每批交付物固定格式：骨架/组件/兜底/尺寸注明/三重验证结果/截图路径/缺组件清单。
- 版本裁定：同页被两人改过，以后写且验证过的为准；验证者不重写只补验。

## 四、验证工作法（scripts/verify.mjs）

```bash
node <skill>/scripts/verify.mjs screens/02-role-select.html --state=create,manage,empty --shots /tmp/ui-shots
node <skill>/scripts/verify.mjs screens/*.html --wait 3000          # 01 登录有 2.4s 入场动画
node <skill>/scripts/verify.mjs screens/07-skill.html --allow ESC,Ctrl,attack_melee
```

判据固定（勿放宽）：1920×1080 溢出排除 `.stage-bg` 刻意出血、**排除被 overflow:auto/scroll 祖先裁切的元素**（滚动区内部裁切 = 设计内滚动）；英文扫描走 body.innerText（默认白名单 `ESC,Ctrl,Esc,Shift,Olua,HUD,BAG,KB,GM`，再按页追加）；每变体全新加载。

脚本自带三件：标签配对、精确溢出、英文扫描。**尺寸与遮挡另用 playwright 量**（脚本不查）：`scrollWidth/scrollHeight` vs `client*`、面板与常驻窗矩形是否相交（`.onote` 撑高后压聊天窗这类回归就是量出来的）。

四个已知坑：
- **`#state` 变体必须全新加载**：同文档以 fragment 二次 goto 属同文档导航，内联脚本不重跑，会拍到脏状态。
- **入场动画期间截图/测溢出会假报**（01 登录 hero 2.4s charIn）——等动画播完再测。
- **同文档二次 goto 拍到双面板错位**：每个状态都新开 page。
- 面板内 overflow 与页面级越界要分开报：滚动容器内裁切不算异常。

## 五、验收清单（逐项过）

- [ ] 标签配对 0 错（脚本）
- [ ] 精确溢出 0（脚本；滚动内裁切除外）+ 实测 `scroll* == client*`
- [ ] 可见英文 0（脚本；键名白名单）
- [ ] 页面 style 无组件级属性（grep `color\|border\|shadow\|font-size\|opacity`）
- [ ] 每个可变文本位有兜底；删除类有二次确认弹窗；按钮顺序「确认左取消右」
- [ ] 形态正确：一页一弹窗；常驻 HUD 件无 scrim/layer/铆钉；只读详情没做成居中弹窗
- [ ] 尺寸与内容匹配：高的没撑满、宽的不挤；尺寸已写进 index 该行
- [ ] 页级按钮在 `panel-foot`（滚动正文里没有页级按钮）
- [ ] `.onote` 恰好 1 个且不与面板/常驻窗/场景件重叠（矩形实测）
- [ ] 新增/拆页后 `index.html` 同步：列表加行、页数计数（现 32 = 4 场景 + 28 弹窗）、§19 标题、§18 组件表
- [ ] 所有 `#state` 变体截图目检通过
