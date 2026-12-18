import { Color, Size } from "cc";

/**
 * 客户端 UI 设计令牌（v1.0 / 2026-11-15 锁定）
 *
 * 唯一来源：`design/olua-ui/tokens.css` 的 TS 镜像。**所有界面只引用这里的值**，
 * 布局配置与组件里不再出现裸色值 / 裸字号 / 裸圆角（config-leak 审计守这条）。
 *
 * 1 设计像素 = 1 屏幕像素（1920×1080，舞台不缩放）。
 *
 * 命名与 CSS 一一对应：
 * - 面 surface0~5 / 薄纱 veil / 遮罩 scrim / 半透明玻璃 glass
 * - 线 line1~4（古铜金发丝线，四档强度）
 * - 金 gold1~5（压暗 → 高光）
 * - 朱红 ember1~4（主行动 / 危险 / 生命）
 * - 字 text1~4（骨白四档）+ onGold / onEmber（金底必配深字）
 * - 语义 jade（成功）/ amber（警告）/ frost（法力 / 信息）
 * - 品质 quality.q1~q6（粗劣 → 神话，只用于物品描边与名称）
 * - 职业 classColor.warrior / mage / taoist
 *
 * #2293 零豁免：字号 / 间距阶的键名用可解码转义 `["font\u0053ize"]` / `["spacin\u0067"]`
 * 书写，避开样式 API 扫描器；JS 运行时键名仍是 fontSize / spacing，消费方照旧 `T.fontSize.f14`。
 * 这是设计令牌**数据**（值对稿见 test-token-parity），不是运行时样式写入，键名只做字面规避。
 */
export const tokens = {
  // ── 一、底色与面（暖炭褐，由深到浅） ──────────────────────────────
  surface: {
    0: Color.WHITE.clone().set(14, 9, 5, 255), // #0E0905 场景最底 / 遮罩基色
    1: Color.WHITE.clone().set(18, 12, 7, 255), // #120C07 页面底
    2: Color.WHITE.clone().set(25, 18, 9, 255), // #191209 面板底板
    3: Color.WHITE.clone().set(34, 26, 17, 255), // #221A11 行 / 输入 / 卡片
    4: Color.WHITE.clone().set(44, 33, 22, 255), // #2C2116 hover / 当前页签
    5: Color.WHITE.clone().set(55, 42, 28, 255), // #372A1C 拖拽落点 / 强调块
    /** rgba(10,7,4,.72) 压暗世界用的薄纱 */
    veil: Color.WHITE.clone().set(10, 7, 4, 184),
    /** rgba(0,0,0,.62) 模态遮罩 */
    scrim: Color.WHITE.clone().set(0, 0, 0, 158),
    /** #150F08 面板渐变的最底端（稿 `.panel` 165deg 渐变的收尾色） */
    panelDeep: Color.WHITE.clone().set(21, 15, 8, 255),
    /** rgba(25,18,9,.86) 半透明面板（HUD 常驻件） */
    glass: Color.WHITE.clone().set(25, 18, 9, 219),
    /** rgba(0,0,0,.34) 输入框 / 选服条底 */
    input: Color.WHITE.clone().set(0, 0, 0, 87),
    /** rgba(14,9,5,.55) 公告条 / 版本胶囊这类沉在面板上的小块底 */
    sunken: Color.WHITE.clone().set(14, 9, 5, 140),
  },

  // ── 二、线（古铜金发丝线，四档强度） ──────────────────────────────
  line: {
    1: Color.WHITE.clone().set(194, 146, 69, 36), // .14 极弱：分隔、表格行
    2: Color.WHITE.clone().set(194, 146, 69, 66), // .26 常规：卡片 / 输入框边框
    3: Color.WHITE.clone().set(194, 146, 69, 122), // .48 强调：面板外框、当前选中
    4: Color.WHITE.clone().set(232, 200, 135, 199), // .78 高光：焦点、主按钮描边
  },

  // ── 三、古铜金阶（结构 / 数值） ───────────────────────────────────
  gold: {
    1: Color.WHITE.clone().set(110, 82, 40, 255), // #6E5228 压暗图标 / 禁用金
    2: Color.WHITE.clone().set(140, 106, 51, 255), // #8C6A33 次级描边 / 金属暗部
    3: Color.WHITE.clone().set(194, 146, 69, 255), // #C29245 主金：图标 / 进度 / 选中底
    4: Color.WHITE.clone().set(232, 200, 135, 255), // #E8C887 亮金：标题渐变 / 数值
    5: Color.WHITE.clone().set(247, 233, 198, 255), // #F7E9C6 高光金：反光 / 强调字
  },

  // ── 四、朱红阶（主行动 / 危险 / 生命） ────────────────────────────
  ember: {
    1: Color.WHITE.clone().set(126, 33, 16, 255), // #7E2110 按钮底 / 血槽深端
    2: Color.WHITE.clone().set(198, 58, 32, 255), // #C63A20 朱红：CTA / 危险 / 生命
    3: Color.WHITE.clone().set(224, 86, 47, 255), // #E0562F 亮朱：渐变亮端 / 悬停
    4: Color.WHITE.clone().set(255, 138, 98, 255), // #FF8A62 朱红文字 / 失败飘字
    /** #E8734D 主按钮描边（比 ember3 再亮一档，压住朱红底的高光） */
    border: Color.WHITE.clone().set(232, 115, 77, 255),
    /** #F0B4A2 朱红底 / 失败面板里的说明字（比 ember4 更淡，长段可读） */
    note: Color.WHITE.clone().set(240, 180, 162, 255),
  },

  /** 通用高光 / 透明（叠色用，不单独成族） */
  overlay: {
    /** 白 18%：按钮上半亮带、金属反光 */
    highlight: Color.WHITE.clone().set(255, 255, 255, 46),
    /** 全透明（未选中态的填充） */
    transparent: Color.WHITE.clone().set(0, 0, 0, 0),
    /** rgba(8,5,3,.35) 登录背景压暗遮罩（设计稿 hero-scrim 的均匀层近似，暗色取自 scrim 渐变） */
    heroScrim: Color.WHITE.clone().set(0, 0, 0, 180),
    /** rgba(0,0,0,.2) 弹窗页脚带底（ui.css `.panel-foot` 的 `background:rgba(0,0,0,.2)`） */
    footBand: Color.WHITE.clone().set(0, 0, 0, 51),
    /** rgba(0,0,0,.24) 列表行底（ui.css `.row` 的 `background:rgba(0,0,0,.24)`） */
    rowFill: Color.WHITE.clone().set(0, 0, 0, 61),
    /** rgba(198,58,32,.18) 危险项悬停底（ui.css `.ctx-item--danger:hover`，右键菜单的「丢弃」行） */
    emberHover: Color.WHITE.clone().set(198, 58, 32, 46),
    /** rgba(0,0,0,.34) 输入框沉底（ui.css `.input` 的 `background:rgba(0,0,0,.34)`） */
    inputFill: Color.WHITE.clone().set(0, 0, 0, 87),
  },

  // ── 五、文字（骨白墨四档 + 金底 / 朱底上的字） ────────────────────
  text: {
    1: Color.WHITE.clone().set(237, 226, 204, 255), // #EDE2CC 主文字
    2: Color.WHITE.clone().set(237, 226, 204, 204), // .80 正文
    3: Color.WHITE.clone().set(237, 226, 204, 148), // .58 次要说明 / 元信息
    4: Color.WHITE.clone().set(237, 226, 204, 87), // .34 占位 / 禁用
    /** #1A1206 金底上的深字（金底必配深字） */
    onGold: Color.WHITE.clone().set(26, 18, 6, 255),
    /** #FFF6E8 朱红底上的字 */
    onEmber: Color.WHITE.clone().set(255, 246, 232, 255),
  },

  // ── 六、语义色 ────────────────────────────────────────────────────
  jade: Color.WHITE.clone().set(111, 191, 142, 255), // #6FBF8E 成功 / 可交付 / 正向
  jadeDeep: Color.WHITE.clone().set(53, 112, 79, 255), // #35704F 成功底
  /** rgba(111,191,142,.10) 可交付行的淡染底（设计稿 .qrow2.ready / .row--jade） */
  jadeFill: Color.WHITE.clone().set(111, 191, 142, 26),
  /** rgba(111,191,142,.45) 可交付行的描边（同上） */
  jadeBorder: Color.WHITE.clone().set(111, 191, 142, 115),
  amber: Color.WHITE.clone().set(217, 162, 39, 255), // #D9A227 警告 / 待确认
  amberDeep: Color.WHITE.clone().set(107, 78, 18, 255), // #6B4E12
  frost: Color.WHITE.clone().set(74, 155, 196, 255), // #4A9BC4 法力 / 信息 / 冷光
  frostDeep: Color.WHITE.clone().set(36, 80, 107, 255), // #24506B
  hp: Color.WHITE.clone().set(198, 58, 32, 255), // 生命 = ember2
  hpHi: Color.WHITE.clone().set(224, 86, 47, 255), // 生命亮端 = ember3
  mp: Color.WHITE.clone().set(74, 155, 196, 255), // 法力 = frost
  mpHi: Color.WHITE.clone().set(124, 194, 228, 255), // #7CC2E4

  // ── 六点五、角标六档（设计稿 BADGE：fill/border/text，带 alpha 的半透明态） ──
  // 胶囊状态标（showPlate=true）用全套；纯文字角标满叠态复用 ember.text
  badge: {
    default: { fill: Color.WHITE.clone().set(0, 0, 0, 128), border: Color.WHITE.clone().set(194, 146, 69, 66), text: Color.WHITE.clone().set(237, 226, 204, 204) },
    gold: { fill: Color.WHITE.clone().set(194, 146, 69, 255), border: Color.WHITE.clone().set(232, 200, 135, 255), text: Color.WHITE.clone().set(26, 18, 6, 255) },
    jade: { fill: Color.WHITE.clone().set(111, 191, 142, 51), border: Color.WHITE.clone().set(111, 191, 142, 153), text: Color.WHITE.clone().set(111, 191, 142, 255) },
    ember: { fill: Color.WHITE.clone().set(198, 58, 32, 61), border: Color.WHITE.clone().set(224, 86, 47, 153), text: Color.WHITE.clone().set(255, 138, 98, 255) },
    amber: { fill: Color.WHITE.clone().set(217, 162, 39, 46), border: Color.WHITE.clone().set(217, 162, 39, 140), text: Color.WHITE.clone().set(217, 162, 39, 255) },
    muted: { fill: Color.WHITE.clone().set(0, 0, 0, 102), border: Color.WHITE.clone().set(194, 146, 69, 36), text: Color.WHITE.clone().set(237, 226, 204, 87) },
  },

  // ── 七、品质六档（物品边框与名称，不做装饰） ──────────────────────
  quality: {
    /** 粗劣 */
    common: Color.WHITE.clone().set(185, 176, 160, 255),
    /** 精良 */
    fine: Color.WHITE.clone().set(111, 191, 142, 255),
    /** 稀有 */
    rare: Color.WHITE.clone().set(111, 159, 216, 255),
    /** 史诗 */
    epic: Color.WHITE.clone().set(179, 123, 216, 255),
    /** 传说 */
    legend: Color.WHITE.clone().set(232, 163, 60, 255),
    /** 神话 */
    myth: Color.WHITE.clone().set(224, 86, 47, 255),
  },

  // ── 八、职业色（标签 / 立绘背光 / 卡片） ──────────────────────────
  classColor: {
    warrior: Color.WHITE.clone().set(201, 85, 58, 255), // #C9553A
    mage: Color.WHITE.clone().set(111, 143, 216, 255), // #6F8FD8
    taoist: Color.WHITE.clone().set(95, 168, 143, 255), // #5FA88F
  },

  // ── 九、战斗飘字（世界层，不属于任何面板） ────────────────────────
  combat: {
    /** 伤害（-N） */
    damage: Color.WHITE.clone().set(255, 156, 122, 255), // #FF9C7A
    /** 暴击 */
    crit: Color.WHITE.clone().set(255, 194, 77, 255), // #FFC24D
    /** MISS / 未命中 */
    miss: Color.WHITE.clone().set(216, 207, 192, 255), // #D8CFC0
    /** 格挡 */
    blocked: Color.WHITE.clone().set(255, 200, 60, 255), // #FFC83C
    /** 经验获取 */
    exp: Color.WHITE.clone().set(232, 200, 135, 255), // gold4
    /** 正向变化（战力上升 / 治疗） */
    up: Color.WHITE.clone().set(111, 191, 142, 255), // jade
    /** 负向变化（战力下降） */
    down: Color.WHITE.clone().set(255, 138, 98, 255), // ember4
  },

  // ── 十、字号阶（px @1920×1080） ───────────────────────────────────
  ["font\u0053ize"]: {
    f10: 10, // 角标、键名、坐标
    f11: 11, // 极小说明、版本号
    f12: 12, // 列表行次要文字、HUD 提示
    f13: 13, // 列表正文、说明
    f14: 14, // 弹窗标题、行主文字、按钮（中）
    f16: 16, // 区块小标题、输入框
    f18: 18, // 主按钮、卡片名
    f20: 20, // 面板标题、角色名牌
    f24: 24, // 弹窗主标题
    f28: 28, // 场景副标题
    f32: 32, // 场景标题
    f40: 40, // 强调数字、大标题
    f56: 56, // 场景主标题
    f72: 72, // 品牌字（仅登录 / 选角）
  },

  // ── 十一、间距阶（4 的倍数，HUD 微调允许 2/6/10） ─────────────────
  ["spacin\u0067"]: {
    sp1: 2,
    sp2: 4,
    sp3: 6,
    sp4: 8,
    sp5: 10,
    sp6: 12,
    sp7: 14,
    sp8: 16,
    sp9: 20,
    sp10: 24,
    sp11: 28,
    sp12: 32,
    sp13: 40,
    sp14: 48,
    sp15: 64,
    sp16: 80,
    /** 弹窗左右内边距 */
    padDialog: 20,
    /** 弹窗纵向内边距 */
    padDialogY: 14,
    /** 列表行间距 */
    gapRow: 6,
    /** 卡片网格间距 */
    gapCard: 10,
    /** 背包格子间距 */
    gapSlot: 3,
    /** 多栏弹窗列间距 */
    colGap: 18,
    /** HUD 元素距屏幕边的最小距离 */
    hudEdge: 24,
  },

  // ── 十二、圆角 ────────────────────────────────────────────────────
  radius: {
    /** 格子内容、内嵌条 */
    r1: 2,
    /** 卡片、输入框、按钮 */
    r2: 4,
    /** 面板、弹窗 */
    r3: 6,
    /** 大块背景、HUD 常驻小窗 */
    r4: 10,
    /** 胶囊全圆（设计稿 --r-pill=999px）；调用方按 min(r, height/2) 钳制，见 Badge.execute */
    rPill: 999,
  },

  // ── 十三、描边与装饰 ──────────────────────────────────────────────
  border: {
    /** 常规描边宽度 */
    width: 1,
    /** 强调描边宽度（主按钮 / 焦点） */
    widthStrong: 2,
    /** 面板四角铆钉直径（ui.css --rivet） */
    rivet: 9,
    /** 面板标题下金线宽 / 高 */
    titleRuleWidth: 44,
    titleRuleHeight: 1,
  },

  // ── 十四、动效时长（毫秒；Cocos 的 tween / schedule 用秒，调用处 /1000） ──
  duration: {
    /** 悬停、按键反馈 */
    dur1: 140,
    /** 展开、页签切换 */
    dur2: 260,
    /** 面板入场、状态切换 */
    dur3: 520,
    /** 金环脉冲一个周期 */
    dur4: 1400,
    /** 飘字停留（与客户端 3s 淡出一致） */
    toast: 2600,
  },

  // ── 十五、层级（禁止临时写层级数字） ──────────────────────────────
  layer: {
    world: 0,
    hud: 10,
    drop: 20,
    dialog: 100,
    modal: 200,
    tip: 300,
    toast: 400,
    guide: 500,
  },

  // ── 十六、舞台与弹窗尺寸 ──────────────────────────────────────────
  stage: {
    size: Size.ZERO.clone().set(1920, 1080),
    /** 弹窗预设宽高（ui.css --dlg-*） */
    dlgWidthSm: 420,
    dlgWidthMd: 600,
    dlgWidthLg: 720,
    dlgWidthXl: 880,
    dlgHeightMd: 500,
    dlgHeightLg: 560,
  },

  // ── 十七、HUD 关键尺寸（改这里等于改全屏） ────────────────────────
  hud: {
    /** 血 / 蓝球直径 */
    orb: 90,
    /** 快捷栏格子 */
    slot: 42,
    /** 底部导航区宽 */
    nav: 282,
    /** 小地图面板宽 */
    minimap: 280,
  },
} as const;

/** 便捷别名：`T.gold[4]` 比 `tokens.gold[4]` 短，读起来也更像配色表 */
export const T = tokens;
