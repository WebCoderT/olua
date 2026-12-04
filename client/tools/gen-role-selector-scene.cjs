#!/usr/bin/env node
/**
 * 选角界面场景化生成器（选角版 #1815/#1819 同款做法）
 *
 * 产出 `assets/scenes/RoleSelector.scene`：选角主界面**全部静态件**直接建进场景 ——
 * 打开场景即所见即所得（登录页同口径）。保留场景骨架（Scene / Canvas / Camera /
 * SceneGlobals），Canvas 下 = 背景普通节点（cover 等比铺满）+ `role_selector_ui` 界面树
 * （普通容器节点 + lib 基础件实例，RoleSelector 组件挂树根接线节点引用）。
 *
 * 几何 / 配色 / 文案 key 全部来自 `configs/scenes.ts`（#1901 自 layout/ 迁入） 的 `roleSelectorLayout`
 * 与 `configs/texts.ts`（tsc 现编 + cc 垫片，同 gen-login-scene 的做法），本脚本不抄任何数值。
 * `RoleSelector.ts` 重构为纯逻辑视图组件（动态件除外：角色卡 / chips / 立绘 / 创建弹窗 /
 * 管理模式节点 —— 数据驱动的运行时内容，见组件注释）。
 *
 * 结构口径（与 gen-login-scene 一致）：
 * - 每块静态件 = **普通容器节点**（纯 UITransform）+ `lib/` 基础件实例：
 *   Scrim（压暗遮罩）/ GlassPanel（胶囊与描边圈）/ Panel（右侧角色面板底板）/
 *   Divider（分隔线）/ TextLabel（文字）/ Circle（底光同心圆）/ ToneButton（按钮）/
 *   ScrollArea（角色卡滚动区，网格 Layout 口径走实例 override）。
 * - 底光渐变 = N 枚 Circle 实例同色半透明叠加（与运行时一枚 Graphics 叠 N 圈的
 *   alpha 合成数学一致，编辑器里也能所见即所得）；脚下环 = 两枚透明底 GlassPanel
 *   胶囊描边（近似椭圆：胶囊直段在中段，装饰件肉眼可辨差异极小）。
 * - 动态件**不进场景**：角色卡 / 左栏 chips / 中间立绘（帧动画）/ 空状态内容替换 /
 *   创建角色弹窗 / 管理模式提示与删除按钮 —— 数据驱动或开关式的内容归 ts。
 *   静态容器（chips 容器 / 立绘容器 / 空状态壳）在场景里，ts 只往里填动态内容。
 *
 * 场景嵌入形态：同 gen-login-scene —— 树内普通节点 `_prefab: null`、lib 实例的
 * PrefabInfo 原样保留（PrefabInstance.prefabRootNode 改 null）、Scene._prefab 的
 * nestedPrefabInstanceRoots 登记全部实例占位节点、搬树引用基 = treeOffset - 1。
 *
 * 用法：node client/tools/gen-role-selector-scene.cjs
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const {
  PrefabBuilder,
  scriptType,
  TOKENS,
  color,
  size,
  vec3,
  vec2,
  metaOf,
} = require("./lib/prefab-builder.cjs");
const {
  SCREEN,
  addScrim,
  addPanel,
  addDivider,
  addGlassPanel,
  addCircle,
  addScrollArea,
} = require("./lib/lib-parts.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const SCENE_PATH = path.join(ASSETS, "scenes/RoleSelector.scene");

//#region 编译 scenes.ts + texts.ts（cc 垫片；同 gen-login-scene）

const CC_SHIM = `/** cc 垫片：configs 只用这几个类做数据构造 */
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
  clone() { return new Color(this.r, this.g, this.b, this.a); }
}
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
module.exports = { Vec2, Vec3, Size, Color };
`;

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(creatorRoot, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译 `configs/scenes.ts`（#1901 自 layout/ 迁入） 与 `configs/texts.ts`，返回 CommonJS 产物目录 */
function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-gen-role-selector-scene");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }, null, 2));
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2019",
          module: "CommonJS",
          moduleResolution: "node",
          strict: false,
          skipLibCheck: true,
          esModuleInterop: true,
          experimentalDecorators: true,
          noEmitOnError: false,
          rootDir: ASSETS,
          outDir,
          baseUrl: PROJECT_ROOT,
          paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
          types: [],
        },
        files: [
          path.join(ASSETS, "configs/scenes.ts"),
          path.join(ASSETS, "configs/texts.ts"),
        ],
      },
      null,
      2,
    ),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`configs 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  return outDir;
}

const outDir = compileConfigs();
const { roleSelectorLayout } = require(path.join(outDir, "configs/scenes.js"));
const { getText } = require(path.join(outDir, "configs/texts.js"));

//#endregion

//#region 色板与背景图（全部现读，不抄值）

/** 色板 = tokens 镜像（prefab-builder 的 TOKENS，与 configs/layout/tokens.ts 同源同值） */
const P = {
  gold: TOKENS.gold[3],
  goldDark: TOKENS.gold[2],
  goldLight: TOKENS.gold[4],
  line: TOKENS.line[2],
  lineFaint: TOKENS.line[1],
  lineStrong: TOKENS.line[3],
  ink: TOKENS.text[1],
  inkSoft: TOKENS.text[2],
  muted: TOKENS.text[3],
  faint: TOKENS.text[4],
  plateFill: TOKENS.surface[3],
  transparent: color(0, 0, 0, 0), // T.overlay.transparent
  heroScrim: color(0, 0, 0, 180), // T.overlay.heroScrim
};

/** 背景图 spriteFrame 引用（`<uuid>@f9941`，uuid 现读 .meta —— 手抄迟早漂） */
function spriteFrameOf(imageRel) {
  const ext = fs.existsSync(path.join(ASSETS, `resources/${imageRel}.jpg.meta`)) ? "jpg" : "png";
  const uuid = metaOf(`resources/${imageRel}.${ext}.meta`).uuid;
  if (!uuid) throw new Error(`resources/${imageRel}.${ext}.meta 里没有 uuid`);
  return { __uuid__: `${uuid}@f9941`, __expectedType__: "cc.SpriteFrame" };
}

/** JPEG 像素尺寸（扫 SOFn 段；背景 cover 尺寸要用，不抄像素值） */
function jpegSize(file) {
  const buf = fs.readFileSync(file);
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) { offset += 1; continue; }
    const marker = buf[offset + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
    }
    offset += 2 + buf.readUInt16BE(offset + 2);
  }
  throw new Error(`${file}：JPEG 里扫不到 SOF 段`);
}

const L = roleSelectorLayout;
const backgroundFrame = spriteFrameOf(L.background);
const backgroundFile = path.join(ASSETS, "resources", `${L.background}.jpg`);
const bgTexture = jpegSize(backgroundFile);

//#endregion

//#region 生成选角界面树（不落 prefab —— finish 前的对象数组直接搬进场景）

const b = new PrefabBuilder("RoleSelectorUI");

/** 根节点 = 1920×1080 舞台（挂 RoleSelector 组件；选角页坐标全在它下面，原点 = 屏幕中心） */
const root = b.node("role_selector_ui", null);
b.ui(root, L.stageSize.width, L.stageSize.height);
addScrim(b, root, { name: L.scrim.name, color: P.heroScrim });

/** 「容器 + 底板实例」双层：容器承载摆位（纯 UITransform），底板是 lib 实例（编辑器现画） */

//#region 顶栏：「区服 · 账号」胶囊（运行时按 ZoneStore / Session 回填）+ 退出登录

const whoLabel = b.text(L.topbar.who.name, root, {
  text: "",
  x: L.topbar.who.position.x,
  y: L.topbar.who.position.y,
  w: L.topbar.who.size.width,
  h: L.topbar.who.size.height,
  fontSize: L.topbar.who.fontSize,
  color: P.muted,
});
const logoutButton = b.toneButton(L.topbar.logoutButton.name, root, {
  x: L.topbar.logoutButton.position.x,
  y: L.topbar.logoutButton.position.y,
  w: L.topbar.logoutButton.size.width,
  h: L.topbar.logoutButton.size.height,
  fontSize: L.topbar.logoutButton.fontSize,
  text: getText(L.topbar.logoutButton.textKey),
  tone: "ghost",
});

//#endregion

//#region 底栏：两段小字（左标识 / 右合规）

const footerLeft = b.text(`${L.footer.left.textKey}_label`, root, {
  text: getText(L.footer.left.textKey),
  x: L.footer.left.position.x,
  y: L.footer.left.position.y,
  w: L.footer.left.size.width,
  h: L.footer.left.size.height,
  fontSize: L.footer.left.fontSize,
  color: P.faint,
});
const footerRight = b.text(`${L.footer.right.textKey}_label`, root, {
  text: getText(L.footer.right.textKey),
  x: L.footer.right.position.x,
  y: L.footer.right.position.y,
  w: L.footer.right.size.width,
  h: L.footer.right.size.height,
  fontSize: L.footer.right.fontSize,
  color: P.faint,
});

//#endregion

//#region 左栏：眉题 / 角色名 / 说明 / chips 容器 / 进游戏 + 返回登录

const capLabel = b.text(`${L.hero.cap.textKey}_label`, root, {
  text: getText(L.hero.cap.textKey),
  x: L.hero.cap.position.x,
  y: L.hero.cap.position.y,
  w: L.hero.cap.size.width,
  h: L.hero.cap.size.height,
  fontSize: L.hero.cap.fontSize,
  color: P.gold,
  hAlign: 0,
});
const heroName = b.text(L.hero.name.name, root, {
  // 占位文案烘进场景（ts 在选中角色时覆盖）；编辑器里能直接看到设计稿形态
  text: L.hero.name.placeholder,
  x: L.hero.name.position.x,
  y: L.hero.name.position.y,
  w: L.hero.name.size.width,
  h: L.hero.name.size.height,
  fontSize: L.hero.name.fontSize,
  color: P.ink,
  hAlign: 0,
});
const heroSub = b.text("role_hero_sub", root, {
  // 配置里 y 是文字块上边缘（顶对齐 + 自动撑高的 wrapped label，见 roleSelectorLayout.hero.sub）
  text: getText(L.hero.sub.placeholderKey),
  x: L.hero.sub.position.x,
  y: L.hero.sub.position.y,
  w: L.hero.sub.width,
  h: L.hero.sub.lineHeight * 2,
  fontSize: L.hero.sub.fontSize,
  lineHeight: L.hero.sub.lineHeight,
  color: P.muted,
  hAlign: 0,
  overflow: 3, // RESIZE_HEIGHT：宽度固定按内容换行
  wrap: true,
  anchor: [0.5, 1],
});
// 属性 chips 容器（内容随选中角色重建，归 ts —— 容器与摆位在场景里）
const chipsNode = b.group("role_hero_chips", root, {
  x: L.hero.leftEdgeX + L.hero.width / 2,
  y: L.hero.chips.positionY,
  w: L.hero.width,
  h: L.hero.chips.height,
});
const beginGameButton = b.toneButton(L.hero.cta.enter.name, root, {
  x: L.hero.cta.enter.position.x,
  y: L.hero.cta.enter.position.y,
  w: L.hero.cta.enter.size.width,
  h: L.hero.cta.enter.size.height,
  fontSize: L.hero.cta.enter.fontSize,
  text: getText(L.hero.cta.enter.textKey),
  tone: "primary",
});
const backToLoginButton = b.toneButton(L.hero.cta.back.name, root, {
  x: L.hero.cta.back.position.x,
  y: L.hero.cta.back.position.y,
  w: L.hero.cta.back.size.width,
  h: L.hero.cta.back.size.height,
  fontSize: L.hero.cta.back.fontSize,
  text: getText(L.hero.cta.back.textKey),
  tone: "ghost",
});
// 返回按钮上的左向箭头：ts 现画（没有直线 / 折线 lib 零件，唯一豁免的运行时自绘）

//#endregion

//#region 中间：底光（同心圆叠加）+ 脚下环（胶囊描边）+ 立绘容器 + 脚下名牌

const glow = L.stageChar.glow;
const glowNode = b.group("role_stage_glow", root, {
  x: glow.position.x,
  y: glow.position.y,
  w: glow.radius * 2,
  h: glow.radius * 2,
});
// 底光：N 枚同色半透明 Circle 实例叠加（外圈先画内圈后画）——alpha 合成与运行时
// 一枚 Graphics 叠 N 圈完全同数学（同色同 alpha 的叠加与顺序无关）
for (let i = glow.rings; i >= 1; i--) {
  const radius = (glow.radius * i) / glow.rings;
  addCircle(b, glowNode, {
    name: `ring_${i}`,
    w: radius * 2,
    h: radius * 2,
    fill: { r: glow.color.r, g: glow.color.g, b: glow.color.b, a: glow.alpha },
  });
}

// 脚下环：两圈细线（外 T.line[3] / 内 T.line[1]）—— 椭圆近似为胶囊描边
// （透明底 GlassPanel：fill 透明只留 1px 描边；直段在胶囊中段，装饰件肉眼差异极小）
const ring = L.stageChar.ring;
const ringNode = b.group("role_stage_ring", root, {
  x: ring.position.x,
  y: ring.position.y,
  w: ring.radius * 2,
  h: ring.radius * 0.56,
});
addGlassPanel(b, ringNode, { name: "ring_outer", w: ring.radius * 2, h: ring.radius * 0.56, fill: P.transparent, border: P.lineStrong, radius: ring.radius * 0.28 });
addGlassPanel(b, ringNode, { name: "ring_inner", w: ring.radius * 2 * 0.82, h: ring.radius * 0.56 * 0.82, fill: P.transparent, border: P.lineFaint, radius: ring.radius * 0.28 * 0.82 });

// 立绘容器（选中角色时往里塞帧动画，归 ts —— 容器与摆位在场景里）
const stageCharNode = b.group(L.stageChar.name, root, {
  x: L.stageChar.position.x,
  y: L.stageChar.position.y,
  w: L.stageChar.size.width,
  h: L.stageChar.size.height,
});

// 脚下名牌：金边胶囊 + 名字 + 等级（选中角色时显隐与回填，归 ts；缺省隐藏）
const plate = L.stageChar.plate;
const stagePlateNode = b.group(plate.name, root, {
  x: plate.position.x,
  y: plate.position.y,
  w: plate.size.width,
  h: plate.size.height,
  active: false,
});
addGlassPanel(b, stagePlateNode, { name: `${plate.name}_plate`, w: plate.size.width, h: plate.size.height, fill: P.plateFill, border: P.goldDark, radius: plate.size.height / 2 });
const stagePlateName = b.text("role_stage_plate_name", stagePlateNode, {
  text: "",
  x: -plate.gap,
  w: plate.size.width / 2,
  h: plate.size.height,
  fontSize: plate.fontSize,
  color: P.ink,
});
const stagePlateLevel = b.text("role_stage_plate_level", stagePlateNode, {
  text: "",
  x: plate.gap + 10,
  w: plate.size.width / 2 - 20,
  h: plate.size.height,
  fontSize: plate.levelFontSize,
  color: P.goldLight,
});

//#endregion

//#region 右侧角色面板：Panel 底板 + 头部（标题 / 数量 / 管理 / 分隔线）

const roster = L.roster;
const rosterPanel = b.group(roster.name, root, {
  x: roster.position.x,
  y: roster.position.y,
  w: roster.size.width,
  h: roster.size.height,
});
addPanel(b, rosterPanel, { name: `${roster.name}_plate`, w: roster.size.width, h: roster.size.height });
const rosterTitle = b.text(`${roster.name}_title`, rosterPanel, {
  text: getText(roster.head.title.textKey),
  x: roster.head.title.position.x,
  y: roster.head.title.position.y,
  w: roster.head.title.size.width,
  h: roster.head.title.size.height,
  fontSize: roster.head.title.fontSize,
  color: P.ink,
  hAlign: 0,
});
const rosterCount = b.text(`${roster.name}_count`, rosterPanel, {
  text: "", // 运行时按服务端角色数回填（共 {count} 位）
  x: roster.head.count.position.x,
  y: roster.head.count.position.y,
  w: roster.head.count.size.width,
  h: roster.head.count.size.height,
  fontSize: roster.head.count.fontSize,
  color: P.goldDark,
  hAlign: 0,
});
const manageButton = b.toneButton(roster.head.manageButton.name, rosterPanel, {
  x: roster.head.manageButton.position.x,
  y: roster.head.manageButton.position.y,
  w: roster.head.manageButton.size.width,
  h: roster.head.manageButton.size.height,
  fontSize: roster.head.manageButton.fontSize,
  text: getText("role_select_manage"),
  tone: "ghost",
});
addDivider(b, rosterPanel, {
  name: `${roster.name}_divider`,
  x: roster.head.divider.position.x,
  y: roster.head.divider.position.y,
  w: roster.head.divider.size.width,
  h: roster.head.divider.size.height,
  color: P.lineFaint,
});

//#endregion

//#region 角色卡滚动区（网格 Layout 口径全部烘进实例 override）+ 固定「创建角色」按钮

// 网格值（引擎枚举现查：GRID=3 / CONTAINER=1 / HORIZONTAL=0 / TOP_TO_BOTTOM=1 / LEFT_TO_RIGHT=0），
// 排布数字（padding / 间距 / 卡片尺寸）全来自 roleSelectorLayout —— 一排两张 = 474−3×2 = 228×2+12
const scroll = addScrollArea(b, root, {
  name: roster.scroll.name,
  x: roster.scroll.position.x,
  y: roster.scroll.position.y,
  w: roster.scroll.viewSize.width,
  h: roster.scroll.viewSize.height,
  layout: {
    _layoutType: 3,
    _resizeMode: 1,
    _startAxis: 0,
    _paddingLeft: roster.scroll.paddingX,
    _paddingRight: roster.scroll.paddingX,
    _paddingTop: roster.scroll.paddingY,
    _paddingBottom: roster.scroll.paddingY,
    _spacingX: roster.card.spacingX,
    _spacingY: roster.card.spacingY,
    _verticalDirection: 1,
    _horizontalDirection: 0,
  },
});
const createRoleButton = b.toneButton(roster.createButton.name, root, {
  x: roster.createButton.position.x,
  y: roster.createButton.position.y,
  w: roster.createButton.size.width,
  h: roster.createButton.size.height,
  fontSize: roster.createButton.fontSize,
  text: getText("role_select_new_card"),
  tone: "gold",
});

//#endregion

//#region 空状态（没有角色时替掉卡片网格：标题 + 说明 + 建号按钮；缺省隐藏，ts 切 active）

const empty = L.empty;
const rosterEmptyNode = b.group(empty.name, root, {
  w: L.stageSize.width,
  h: L.stageSize.height,
  active: false,
});
const emptyTitle = b.text(`${empty.name}_title`, rosterEmptyNode, {
  text: getText(empty.titleTextKey),
  x: empty.titlePosition.x,
  y: empty.titlePosition.y,
  w: empty.titleSize.width,
  h: empty.titleSize.height,
  fontSize: empty.titleFontSize,
  color: P.inkSoft,
});
const emptySub = b.text(`${empty.name}_sub`, rosterEmptyNode, {
  text: getText(empty.subTextKey),
  x: empty.subPosition.x,
  y: empty.subPosition.y,
  w: empty.subWidth,
  h: empty.subLineHeight * 2,
  fontSize: empty.subFontSize,
  lineHeight: empty.subLineHeight,
  color: P.faint,
  hAlign: 1,
  overflow: 3,
  wrap: true,
  anchor: [0.5, 1],
});
const emptyCreateButton = b.toneButton(`${empty.name}_button`, rosterEmptyNode, {
  x: empty.buttonPosition.x,
  y: empty.buttonPosition.y,
  w: empty.buttonSize.width,
  h: empty.buttonSize.height,
  fontSize: empty.buttonFontSize,
  text: getText(empty.buttonTextKey),
  tone: "gold",
});

//#endregion

//#region RoleSelector 组件（挂在根节点上，节点引用接线）

b.custom(scriptType("ui/RoleSelector.ts.meta"), root, {
  confirmDialogPrefab: { __uuid__: metaOf("ui/prefabs/dialogs/ConfirmDialog.prefab.meta").uuid, __expectedType__: "cc.Prefab" },
  // 角色卡 prefab（gen-role-card-prefab.cjs 生成）：壳与两态在 prefab，运行时实例化喂数据
  roleCardPrefab: { __uuid__: metaOf("ui/prefabs/dialogs/RoleCard.prefab.meta").uuid, __expectedType__: "cc.Prefab" },
  whoLabelNode: { __id__: whoLabel },
  logoutButtonNode: { __id__: logoutButton.node },
  heroNameNode: { __id__: heroName },
  heroSubNode: { __id__: heroSub },
  chipsNode: { __id__: chipsNode },
  beginGameButtonNode: { __id__: beginGameButton.node },
  backToLoginButtonNode: { __id__: backToLoginButton.node },
  stageCharNode: { __id__: stageCharNode },
  stagePlateNode: { __id__: stagePlateNode },
  stagePlateNameNode: { __id__: stagePlateName },
  stagePlateLevelNode: { __id__: stagePlateLevel },
  rosterCountNode: { __id__: rosterCount },
  manageButtonNode: { __id__: manageButton.node },
  roleScrollViewNode: { __id__: scroll },
  createRoleButtonNode: { __id__: createRoleButton.node },
  rosterEmptyNode: { __id__: rosterEmptyNode },
  emptyCreateButtonNode: { __id__: emptyCreateButton.node },
});

//#endregion

//#region 生成场景（保留骨架 + 背景 cover 节点 + 界面树直接进场景；同 gen-login-scene）

/** 随机 22 位 base64 id（场景节点 _id / 编辑器 fileId 同款格式） */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const sceneId = () => Array.from({ length: 22 }, () => B64[crypto.randomInt(64)]).join("");

const scene = JSON.parse(fs.readFileSync(SCENE_PATH, "utf8"));

// --- 1. 幂等清理：Canvas 下除 Camera 外整棵删掉（背景 / 旧树都重建），重跑不叠加 ---
const ROLE_COMP_TYPE = scriptType("ui/RoleSelector.ts.meta");
const removedObjs = new Set();
scene.forEach((obj, i) => {
  if (obj && obj.__type__ === ROLE_COMP_TYPE) removedObjs.add(i); // 更老形态：Canvas 上挂的 RoleSelector 组件
});
const sceneCanvas0 = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
const cameraChildId = (sceneCanvas0._children ?? []).find((ref) => scene[ref.__id__]?._name === "Camera")?.__id__;

/** 从起点对象出发收集整个引用闭包（_children / _components / _prefab / instance / overrides / @property refs 全在 {__id__} 里；_parent 向上指不收） */
const collectTree = (startId, into) => {
  const queue = [startId];
  while (queue.length) {
    const id = queue.pop();
    if (into.has(id) || !scene[id]) continue;
    into.add(id);
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v && typeof v === "object") {
        if (Number.isInteger(v.__id__)) queue.push(v.__id__);
        else for (const [k, val] of Object.entries(v)) if (k !== "_parent") walk(val);
      }
    };
    for (const [k, val] of Object.entries(scene[id])) if (k !== "_parent") walk(val);
  }
};
for (const childRef of sceneCanvas0._children ?? []) {
  if (childRef.__id__ === cameraChildId) continue;
  collectTree(childRef.__id__, removedObjs); // 起点也在闭包里（collectTree 自己 add，别预 add）
}
sceneCanvas0._children = (sceneCanvas0._children ?? []).filter((ref) => !removedObjs.has(ref.__id__));
sceneCanvas0._components = (sceneCanvas0._components ?? []).filter((ref) => !removedObjs.has(ref.__id__));
// Scene._prefab：登记表清空后整个 PrefabInfo 也删（重建时重新挂）
const sceneNode0 = scene[1];
if (sceneNode0._prefab) removedObjs.add(sceneNode0._prefab.__id__);
sceneNode0._prefab = null;

// --- 2. 重映射旧对象（删掉的 id 挖掉，其余平移；objs[0] 的 SceneAsset 最后重写，旧的不搬） ---
const keepOld = scene.map((obj, i) => (obj && i > 0 && !removedObjs.has(i) ? i : -1)).filter((i) => i >= 0);
const old2new = new Map(keepOld.map((old, i) => [old, i + 1])); // 新 objs[0] 留给 SceneAsset
const remapRefs = (value) => {
  if (Array.isArray(value)) return value.map(remapRefs);
  if (value && typeof value === "object") {
    if ("__id__" in value && Number.isInteger(value.__id__)) return { __id__: old2new.get(value.__id__) };
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = remapRefs(v);
    return out;
  }
  return value;
};
const objs = [null]; // 占位，最后写 SceneAsset
for (const old of keepOld) objs.push(remapRefs(scene[old]));
const newId = { sceneRoot: old2new.get(1), canvas: old2new.get(2), cameraNode: old2new.get(3) };

// --- 3. 背景普通节点（cover 等比铺满 1920×1080：短边刚好铺满、长边溢出屏外，与
//     UiHelper.fitCoverNode 同一算法 —— 尺寸从素材像素现算，不抄值） ---
const bgScale = Math.max(SCREEN.width / bgTexture.width, SCREEN.height / bgTexture.height);
const heroBg = {
  __type__: "cc.Node",
  _name: "role_selector_bg",
  _objFlags: 0,
  __editorExtras__: {},
  _parent: { __id__: newId.canvas },
  _children: [],
  _active: true,
  _components: [],
  _prefab: null,
  _lpos: vec3(0, 0),
  _lrot: { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 },
  _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
  _mobility: 0,
  _layer: 33554432,
  _euler: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 },
  _id: sceneId(),
};
const heroBgId = objs.push(heroBg) - 1;
const heroBgUtId = objs.push({
  __type__: "cc.UITransform",
  _name: "",
  _objFlags: 0,
  __editorExtras__: {},
  node: { __id__: heroBgId },
  _enabled: true,
  __prefab: null,
  _contentSize: size(bgTexture.width * bgScale, bgTexture.height * bgScale),
  _anchorPoint: vec2(0.5, 0.5),
  _id: sceneId(),
}) - 1;
const heroBgSpriteId = objs.push({
  __type__: "cc.Sprite",
  _name: "",
  _objFlags: 0,
  __editorExtras__: {},
  node: { __id__: heroBgId },
  _enabled: true,
  __prefab: null,
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: color(255, 255, 255),
  _spriteFrame: backgroundFrame,
  _type: 0,
  _fillType: 0,
  _sizeMode: 0, // CUSTOM：尺寸就是上面 cover 算出来的
  _fillCenter: vec2(0, 0),
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: true,
  _useGrayscale: false,
  _atlas: null,
  _id: sceneId(),
}) - 1;
heroBg._components.push({ __id__: heroBgUtId }, { __id__: heroBgSpriteId });
objs[newId.canvas]._children.push({ __id__: heroBgId });

// --- 4. 界面树直接进场景（搬树 + 引用基 treeOffset-1，见 gen-login-scene 的完整注释） ---
const treeOffset = objs.length;
// 引用基 = treeOffset - 1：builder objs[0] 是 null 占位（引用从 1 起），搬树 push 第 i 个
// 对象落在 treeOffset + i - 1 —— 引用映射必须同步 -1，否则整棵树引用偏 +1
const refBase = treeOffset - 1;
const shiftIds = (value) => {
  if (Array.isArray(value)) return value.map(shiftIds);
  if (value && typeof value === "object") {
    if (Number.isInteger(value.__id__)) return { __id__: value.__id__ + refBase };
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = shiftIds(v);
    return out;
  }
  return value;
};
let treeRootId = -1;
for (let i = 1; i < b.objs.length; i++) {
  const o = b.objs[i];
  if (!o) continue;
  const copy = shiftIds(JSON.parse(JSON.stringify(o)));
  if (o.__type__ === "cc.Node") {
    if (!o._prefab) copy._id = sceneId(); // 普通节点补场景 id；实例占位节点保持无 _id（编辑器样本形态）
    if (o._parent === null) {
      copy._parent = { __id__: newId.canvas }; // 树根挂 Canvas
      treeRootId = objs.length;
    }
  } else if (o.node && o.__prefab === null) {
    copy._id = sceneId(); // 组件补 _id（builder pre-finish 是空串）
  }
  if (o.__type__ === "cc.PrefabInstance") copy.prefabRootNode = null;
  objs.push(copy);
}
if (treeRootId < 0) throw new Error("选角界面树没找到根节点（b.node(…, null) 没建？）");
objs[newId.canvas]._children.push({ __id__: treeRootId });

// 自检：builder 与场景类型逐对象对齐 + 引用有效性（偏 +1 时类型对齐也看不出，只看引用越界）
{
  const mismatches = [];
  for (let i = 1; i < b.objs.length; i++) {
    const bt = b.objs[i]?.__type__;
    const st = objs[refBase + i]?.__type__;
    if (bt !== st) mismatches.push(`#${i}: builder=${bt} scene@${refBase + i}=${st}`);
  }
  const shift = (v) => {
    if (Array.isArray(v)) return v.some(shift);
    if (v && typeof v === "object") {
      if (Number.isInteger(v.__id__)) return v.__id__ + refBase >= objs.length;
      return Object.values(v).some(shift);
    }
    return false;
  };
  for (let i = 1; i < b.objs.length; i++) {
    if (shift(b.objs[i])) mismatches.push(`#${i}: 引用越界`);
  }
  if (mismatches.length) throw new Error(`树搬引自检失败：\n${mismatches.slice(0, 10).join("\n")}`);
}

// --- 5. Scene._prefab：场景里全部 prefab 实例根登记（编辑器保存就是这个形态） ---
const instanceStubIds = [];
objs.forEach((o) => {
  if (o && o.__type__ === "cc.PrefabInfo" && o.instance && Number.isInteger(o.root?.__id__)) {
    instanceStubIds.push(o.root.__id__);
  }
});
const sceneNode = objs[newId.sceneRoot];
sceneNode._prefab = {
  __id__: objs.push({
    __type__: "cc.PrefabInfo",
    root: null,
    asset: null,
    fileId: sceneNode._id,
    instance: null,
    targetOverrides: null,
    nestedPrefabInstanceRoots: instanceStubIds.map((id) => ({ __id__: id })),
  }) - 1,
};

// --- 6. 收尾：SceneAsset 回填 objs[0]，渲染顺序 = 背景下、界面上 ---
objs[0] = {
  __type__: "cc.SceneAsset",
  _name: "RoleSelector",
  _objFlags: 0,
  __editorExtras__: {},
  _native: "",
  scene: { __id__: newId.sceneRoot },
};
// _children 顺序 [Camera, role_selector_bg, role_selector_ui]：背景垫底、界面盖在上
objs[newId.canvas]._children = [
  { __id__: newId.cameraNode },
  { __id__: heroBgId },
  { __id__: treeRootId },
];

fs.writeFileSync(SCENE_PATH, JSON.stringify(objs, null, 2) + "\n");
console.log(`RoleSelector.scene：${objs.filter(Boolean).length} 对象（Canvas 下 = Camera + role_selector_bg + role_selector_ui 树，实例根 ${instanceStubIds.length} 枚）`);

//#endregion
