---
name: olua-ui-design
description: olua 项目「design/olua-ui 全站 31 页设计系统」的重绘/新增/验收工作法沉淀。核心口径：第一设计准则——所有元素必须来自 ui.css 组件库，缺组件先入库再用（页面 style 只留定位布局，禁手搓组件样式）；用户定过的硬性铁律——全局可见文案禁英文（Ctrl/ESC 键名例外）、设计冗余兜底（长名省略/大数万缩写/×999+/空态/删除必须二次确认弹窗）、弹窗按钮确认在左取消在右、每页挂 .onote 操作说明注卡、过场页（登录/选角/加载）左上角无 logo 文字、技能快捷键=拖拽图标（无快捷键弹窗）。涵盖：弹窗页标准骨架（stage-bg--blur+scrim+layer--dialog.center+panel--rivet 四段）、尺寸档位（600×460 基准/480·520 高档需注明）、组件速查与入库规则（并发会话禁改 ui.css、类名避通用名、兜底写进组件）、三重验证工作法（标签配对+精确溢出审计+英文扫描+截图，脚本 scripts/verify.mjs）及其坑（#state 变体必须全新加载、入场动画期间截图假报溢出、滚动区内部裁切不算溢出、多代理分工与缺组件上报流）。触发场景：用户说"重绘/新增设计页""改 olua-ui 设计稿""按组件库画""缺组件""设计验收/检查溢出""清英文""加操作说明""删除要确认""按钮顺序"或任何涉及 design/olua-ui/ 目录的 UI 设计任务。
agent_created: true
---

# olua 客户端 UI 设计工作法（design/olua-ui）

全站 31 页（4 场景页 + 27 弹窗页）组件化重绘的完整沉淀。设计系统位于 `design/olua-ui/`：`tokens.css`（设计变量）→ `ui.css`（组件库，唯一来源）→ `screens/*.html`（31 页界面）→ `index.html`（组件文档，每个组件有 demo + spec 表）→ `assets/`（立绘/背景，三职业×男女 6 张角色图）。

## 一、硬性口径（用户逐条定过，违反即返工）

1. **第一设计准则**：所有元素必须来自组件库，缺组件就新增，不允许手搓。页面 `<style>` 只留定位布局（grid/flex/gap/尺寸/长文兜底），出现任何组件级属性（color/border/border-radius/box-shadow/font-size/font-family/letter-spacing/opacity）即违规。
2. **全局禁英文**：可见文案零英文——eyebrow 角标（`BAG · B` 之类）整段删；`BUILD/VER/Lv./PING` 中文化；`Lv.42` → `42 级`。例外：`Ctrl`/`ESC` 等键名、`<title>`。
3. **设计冗余**：每个可变文本位都要有兜底——长名省略号（优先用组件内置）、大数万缩写（≥1 万 → `1.2万`）、数量 `×999+`、空态、删除两步确认。验收前做长文本压力测试（注入 26 字名 + 128.4万 重跑溢出）。
4. **删除类操作必须二次确认**：真弹窗（scrim + 小 panel，正文写清后果「永久清除，无法恢复」+ 确认/取消），不用「再点一次」按钮态。适用：删角色/邮件/好友、踢人、解散、丢弃。
5. **弹窗按钮顺序**：确认（主操作）在左、关闭/取消在右；单按钮无取消居中；多操作 foot 主操作最左、破坏性最右。
6. **每页挂 `.onote` 操作说明注卡**：打开（从哪个入口）/ 关闭 / 怎么触发（穿戴/回收/拖拽设键…）/ 兜底，逐条写实。位置默认舞台左下，被占时页内覆写定位。
7. **过场页（01 登录/02 选角/03 加载）左上角不放 logo 和文字**。
8. **游戏不分线**：不存在「几线/线路/选线」设计（产品事实，2026-12 用户定）。地图页只有地图预览 + 大陆传送官；小地图无「线路」按钮；加载页无「N 线」。
9. **交互口径**：技能快捷键 = 按住技能图标拖到快捷栏槽位（`.ibox--dragging` 源 + `.slot--target` 落点同屏演示），无快捷键设置弹窗；单击图标出详情。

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

- 尺寸档位：**600×460 基准**；内容多可上 480/520 高档（报告注明）；600 宽是硬上限。特例：角色信息 600×500（13 槽位）、世界地图 960×600、24 人物对话 = 全宽 `.npcbar` 贴底、20 = 多 panel 陈列页。
- `panel--veil`（无头款）只给 HUD 常驻件（快捷栏）。
- 多面板页（07 技能）：面板底边对齐同一水平线，窗间留空。

## 三、工作流

**新画 / 重绘一页：**
1. 先读 `index.html` 组件文档选组件（速查见 `references/components.md`）；数一下要几行几列、内容高度，选尺寸档位。
2. 页面只写定位布局 + markup；发现组件缺口 → **入 ui.css（先 grep 类名不撞车）** → 再回填页面 → 同步登记 index 文档。
3. 加 `.onote`；可变文本位逐个过兜底口径（铁律 3/4/5）。
4. 跑 `scripts/verify.mjs`（见下）→ 截图目检 → 修到全绿。

**多代理并行重绘**（一页一批最有效）：
- 分工时按页划分，**只有主会话能改 ui.css / index.html / tokens.css**，代理缺组件 → 上报 → 主会话入库 → 通知回填；这样避免并发写冲突与类名撞车。
- 每批交付物固定格式：骨架/组件/兜底/尺寸注明/三重验证结果/截图路径/缺组件清单。
- 版本裁定：同页被两人改过，以后写且验证过的为准；验证者不重写只补验。

## 四、验证工作法（scripts/verify.mjs）

```bash
node <skill>/scripts/verify.mjs screens/02-role-select.html --state=create,manage,empty --shots /tmp/ui-shots
node <skill>/scripts/verify.mjs screens/*.html --wait 3000          # 01 登录有 2.4s 入场动画
node <skill>/scripts/verify.mjs screens/07-skill.html --allow ESC,Ctrl,attack_near
```

判据固定（勿放宽）：1920×1080 溢出排除 `.stage-bg` 刻意出血、**排除被 overflow:auto/scroll 祖先裁切的元素**（滚动区内部裁切 = 设计内滚动）；英文扫描走 body.innerText；每变体全新加载。

四个已知坑：
- **`#state` 变体必须全新加载**：同文档以 fragment 二次 goto 属同文档导航，内联脚本不重跑，会拍到脏状态。
- **入场动画期间截图/测溢出会假报**（01 登录 hero 2.4s charIn）——等动画播完再测。
- **同文档二次 goto 拍到双面板错位**：每个状态都新开 page。
- 面板内 overflow 与页面级越界要分开报：滚动容器内裁切不算异常。

## 五、验收清单（逐项过）

- [ ] 标签配对 0 错（脚本）
- [ ] 精确溢出 0（脚本；滚动内裁切除外）
- [ ] 可见英文 0（脚本；键名白名单）
- [ ] 页面 style 无组件级属性（grep `color\|border\|shadow\|font-size\|opacity`）
- [ ] 每个可变文本位有兜底；删除类有二次确认弹窗；按钮顺序「确认左取消右」
- [ ] `.onote` 恰好 1 个且不与面板/场景件重叠
- [ ] 所有 `#state` 变体截图目检通过
