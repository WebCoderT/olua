#!/usr/bin/env node
/**
 * 登录界面 prefab 化生成器（#1815）
 *
 * 产出两份：
 * - `ui/prefabs/scenes/LoginView.prefab`：登录界面**全部静态件**（遮罩 / 顶栏 / 左侧文案区 /
 *   右侧登录面板 / 底部条），Login 组件挂根，节点引用在组件上接线。编辑器打开 Login.scene
 *   就能看到一枚 LoginView 实例；双击进 prefab 可完全可视化修改，改一处全场景生效。
 * - `assets/scenes/Login.scene`：保留场景骨架（Scene / Canvas / Camera / SceneGlobals），
 *   Canvas 下摆 hero-bg 背景普通节点 + 一枚 LoginView 实例（场景挂 prefab 实例的序列化形态
 *   照抄 Cocos 3.8.7 编辑器自己写出的样本：占位节点 + PrefabInfo.asset 指向 prefab +
 *   Scene._prefab.nestedPrefabInstanceRoots 登记）。
 *
 * 与 #1810 的关系：登录界面此前整版在 `ui/Login.ts` 运行时手拼（new Node / create*），
 * 本生成器把它搬进 prefab —— 几何 / 配色 / 文案 key 全部来自 `configs/layout/scenes.ts`
 * 的 `loginLayout` 与 `configs/texts.ts`（用 tsc 现编 + cc 垫片，同 test-map-teleports 的做法），
 * 本脚本不抄任何数值。`Login.ts` 重构为纯逻辑视图组件（禁 new Node / create*，
 * `tools/audit-ui-prefab-only.cjs` 守着）。
 *
 * 结构口径（编辑器可见 = 运行时所得）：
 * - 每块静态件 = **普通容器节点**（纯 UITransform，承载摆位）+ `lib/` 基础件**实例**：
 *   底板 Scrim / Panel(VectorPlate) / Divider / GlassPanel（@executeInEditMode，编辑器现画）、
 *   文字 TextLabel 实例（字体烘在本体）、图标 SpriteSlot 实例（`_spriteFrame` override 现读
 *   `.meta` uuid —— 编辑器里图标直接可见）、主按钮 ToneButton 实例（primary 档）。
 *   实例占位节点没有 `_children`，所以「底板 + 内容」一律是「容器 + 底板实例」双层，不往实例里挂节点。
 * - 职业标签的两态（#1788 模式）：容器下摆**两枚** GlassPanel 实例（未选中 / 选中底）切
 *   active —— 运行时零重画，改配色进 prefab 本体改。
 * - 输入框 = GlassPanel 底 + `cc.EditBox` 节点（EditBox 是引擎交互组件，textLabel /
 *   placeholderLabel 由引擎运行时自建，无可实例化的 lib 基础件 —— 这 2 个节点登记在
 *   `tools/audit-prefab-composition.cjs` 的 DRAWN 白名单，重开条件：抽 lib/InputField.prefab）。
 * - 弹窗（公告提醒 / 选服）**不在本 prefab**：动态开关的东西归 ts `instantiate(prefab)`（用户口径）。
 *
 * 用法：node client/tools/gen-login-scene.cjs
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
  prefabFileIds,
} = require("./lib/prefab-builder.cjs");
const {
  addScrim,
  addPanel,
  addDivider,
  addGlassPanel,
  addSpriteSlot,
} = require("./lib/lib-parts.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const SCENE_PATH = path.join(ASSETS, "scenes/Login.scene");
const PREFAB_REL = "ui/prefabs/scenes/LoginView.prefab";

//#region 编译 scenes.ts + texts.ts（cc 垫片；同 test-map-teleports 的做法）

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

/** 编译 `configs/layout/scenes.ts` 与 `configs/texts.ts`，返回 CommonJS 产物目录 */
function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-gen-login-scene");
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
          path.join(ASSETS, "configs/layout/scenes.ts"),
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
const { loginLayout } = require(path.join(outDir, "configs/layout/scenes.js"));
const { getText } = require(path.join(outDir, "configs/texts.js"));

//#endregion

//#region 色板与图标（全部现读，不抄值）

/** 登录页色板 = loginLayout.palette 的 token 镜像（生成器里补 tokens 没有的两枚 overlay 档） */
const P = {
  gold: TOKENS.gold[3],
  goldLight: TOKENS.gold[4],
  goldDark: TOKENS.gold[2],
  line: TOKENS.line[2],
  lineFaint: TOKENS.line[1],
  ink: TOKENS.text[1],
  inkSoft: TOKENS.text[2],
  muted: TOKENS.text[3],
  faint: TOKENS.text[4],
  accent: TOKENS.ember[2],
  accentText: TOKENS.ember[4],
  pillFill: TOKENS.surface.sunken,
  fieldFill: TOKENS.surface.input,
  noticeFill: TOKENS.surface.sunken,
  tabActiveFill: TOKENS.surface[3],
  tabScrim: TOKENS.surface.scrim,
  transparent: color(0, 0, 0, 0), // T.overlay.transparent
  heroScrim: color(0, 0, 0, 180), // T.overlay.heroScrim
};

/** 登录图标 spriteFrame 引用（`<png uuid>@f9941`，uuid 现读 .meta —— 手抄迟早漂） */
const spriteFrameOf = (imageRel) => {
  // uiLogin 配置不带扩展名；实际文件按 .jpg / .png 现探测（hero-bg 是 jpg，图标全是 png）
  const ext = fs.existsSync(path.join(ASSETS, `resources/${imageRel}.jpg.meta`)) ? "jpg" : "png";
  const uuid = metaOf(`resources/${imageRel}.${ext}.meta`).uuid;
  if (!uuid) throw new Error(`resources/${imageRel}.${ext}.meta 里没有 uuid`);
  return { __uuid__: `${uuid}@f9941`, __expectedType__: "cc.SpriteFrame" };
};

const L = loginLayout;
const loginImages = {
  background: spriteFrameOf(L.background),
  account: spriteFrameOf(L.panel.account.icon),
  password: spriteFrameOf(L.panel.password.icon),
  eye: spriteFrameOf(L.panel.eye.icon),
  globe: spriteFrameOf(L.panel.server.globeIcon),
  caret: spriteFrameOf(L.panel.server.caretIcon),
  speaker: spriteFrameOf(L.topbar.music.icon),
  checkbox: spriteFrameOf(L.panel.remember.checkbox.icon),
  notice: spriteFrameOf(L.hero.notice.icon.image),
  classes: Object.fromEntries(L.hero.classTabs.classes.map((cls) => [cls.key, spriteFrameOf(cls.icon)])),
};

//#endregion

//#region 生成 LoginView.prefab

fs.mkdirSync(path.join(ASSETS, "ui/prefabs/scenes"), { recursive: true });
const b = new PrefabBuilder("LoginView");

/** 根节点 = 1920×1080 舞台（挂 Login 组件；登录页坐标全在它下面，原点 = 屏幕中心） */
const root = b.node("LoginView", null);
b.ui(root, L.stageSize.width, L.stageSize.height);
addScrim(b, root, { name: "login_background_scrim", color: P.heroScrim });

/** 「容器 + 底板实例」双层：容器承载摆位（纯 UITransform），底板是 lib 实例（编辑器现画） */
function plate(group, opt) {
  return addGlassPanel(b, group, { name: `${opt.name ?? "plate"}`, w: opt.w, h: opt.h, fill: opt.fill, border: opt.border, radius: opt.radius, active: opt.active });
}

//#region 顶栏：版本胶囊 + 背景音开关

const pill = b.group(L.topbar.version.name, root, {
  x: L.topbar.version.position.x,
  y: L.topbar.version.position.y,
  w: L.topbar.version.size.width,
  h: L.topbar.version.size.height,
});
plate(pill, { name: `${L.topbar.version.name}_plate`, w: L.topbar.version.size.width, h: L.topbar.version.size.height, fill: P.pillFill, border: P.line, radius: L.topbar.version.size.height / 2 });
const versionLabel = b.text(`${L.topbar.version.name}_label`, pill, {
  text: getText(L.topbar.version.textKey, { version: getText("login_version_unavailable") }),
  fontSize: L.topbar.version.fontSize,
  w: L.topbar.version.size.width,
  h: L.topbar.version.size.height,
  color: P.muted,
});

const music = b.group(L.topbar.music.name, root, {
  x: L.topbar.music.position.x,
  y: L.topbar.music.position.y,
  w: L.topbar.music.size.width,
  h: L.topbar.music.size.height,
});
plate(music, { name: `${L.topbar.music.name}_plate`, w: L.topbar.music.size.width, h: L.topbar.music.size.height, fill: P.pillFill, border: P.line, radius: 4 }); // T.radius.r2
const musicIcon = addSpriteSlot(b, music, {
  name: `${L.topbar.music.name}_icon`,
  w: L.topbar.music.iconSize.width,
  h: L.topbar.music.iconSize.height,
  frame: loginImages.speaker,
});

//#endregion

//#region 首屏左列：眉题 / 主标 / 简介 / 职业标签 / 说明 / 公告栏

addDivider(b, root, {
  name: L.hero.eyebrow.line.name,
  x: L.hero.eyebrow.line.position.x,
  y: L.hero.eyebrow.line.position.y,
  w: L.hero.eyebrow.line.size.width,
  h: L.hero.eyebrow.line.size.height,
  color: P.gold,
});
b.text("login_eyebrow_label", root, {
  text: getText(L.hero.eyebrow.label.textKey),
  x: L.hero.eyebrow.label.position.x,
  y: L.hero.eyebrow.label.position.y,
  w: L.hero.eyebrow.label.size.width,
  h: L.hero.eyebrow.label.size.height,
  fontSize: L.hero.eyebrow.label.fontSize,
  color: P.gold,
  hAlign: 0,
});
b.text(L.hero.logo.name, root, {
  text: getText(L.hero.logo.textKey),
  x: L.hero.logo.position.x,
  y: L.hero.logo.position.y,
  w: L.hero.logo.size.width,
  h: L.hero.logo.size.height,
  fontSize: L.hero.logo.fontSize,
  color: P.goldLight,
});
b.text("login_tagline_label", root, {
  text: getText(L.hero.tagline.textKey),
  x: L.hero.tagline.position.x,
  y: L.hero.tagline.position.y,
  w: L.hero.tagline.width,
  h: L.hero.tagline.lineHeight * 2, // 两行内：行高 × 2
  fontSize: L.hero.tagline.fontSize,
  lineHeight: L.hero.tagline.lineHeight,
  color: P.inkSoft,
  hAlign: 0,
  overflow: 3, // RESIZE_HEIGHT：宽度固定按内容换行
  wrap: true,
});

// 职业预览标签：容器 + 两枚底板实例（未选中 / 选中，运行时切 active）+ 图标 + 文字
const tabSize = L.hero.classTabs.size;
const tabIconSize = L.hero.classTabs.iconSize;
const iconX = -tabSize.width / 2 + L.hero.classTabs.iconInset + tabIconSize.width / 2;
const labelShift = (tabIconSize.width + L.hero.classTabs.iconGap) / 2;
const classTabNodes = L.hero.classTabs.classes.map((cls, index) => {
  const leftEdge = L.hero.classTabs.firstLeftEdgeX + index * (tabSize.width + L.hero.classTabs.gap);
  const tab = b.group(`login_class_tab_${cls.key}`, root, {
    x: leftEdge + tabSize.width / 2,
    y: L.hero.classTabs.positionY,
    w: tabSize.width,
    h: tabSize.height,
  });
  plate(tab, { name: "plate_idle", w: tabSize.width, h: tabSize.height, fill: P.transparent, border: P.line, radius: tabSize.height / 2 });
  // 选中底板：active:false 走实例 override（addGlassPanel 的 geometryOverrides 支持）
  plate(tab, { name: "plate_active", w: tabSize.width, h: tabSize.height, fill: P.tabActiveFill, border: P.gold, radius: tabSize.height / 2, active: false });
  addSpriteSlot(b, tab, {
    name: `login_class_tab_${cls.key}_icon`,
    x: iconX,
    w: tabIconSize.width,
    h: tabIconSize.height,
    frame: loginImages.classes[cls.key],
    color: P.muted, // 烘的是全亮骨白，未选中 tint 到 58%（与文字同一套两态）
  });
  b.text(`login_class_tab_${cls.key}_label`, tab, {
    x: labelShift,
    w: tabSize.width - L.hero.classTabs.iconInset - tabIconSize.width - L.hero.classTabs.iconGap,
    h: tabSize.height,
    text: getText(cls.labelKey),
    fontSize: L.hero.classTabs.fontSize,
    color: P.muted,
  });
  return { id: tab, key: cls.key };
});

const classDesc = b.text(L.hero.classDesc.name, root, {
  text: getText(L.hero.classTabs.classes[0].descKey),
  x: L.hero.classDesc.position.x,
  y: L.hero.classDesc.position.y,
  w: L.hero.classDesc.size.width,
  h: L.hero.classDesc.size.height,
  fontSize: L.hero.classDesc.fontSize,
  color: P.inkSoft,
  hAlign: 0,
});

// 公告栏：容器 + 底板 + 朱红左缘 + 图标 + 「公告」标签 + 滚动行（数据 loadNoticeLines 回填）
const notice = L.hero.notice;
const bar = b.group(notice.name, root, {
  x: notice.position.x,
  y: notice.position.y,
  w: notice.size.width,
  h: notice.size.height,
});
plate(bar, { name: `${notice.name}_plate`, w: notice.size.width, h: notice.size.height, fill: P.noticeFill, border: P.line, radius: 4 });
addDivider(b, bar, {
  name: `${notice.name}_edge`,
  x: -notice.size.width / 2 + notice.edgeWidth / 2,
  w: notice.edgeWidth,
  h: notice.size.height,
  color: P.accent,
});
addSpriteSlot(b, bar, {
  name: notice.icon.name,
  x: notice.icon.offsetX,
  w: notice.icon.size.width,
  h: notice.icon.size.height,
  frame: loginImages.notice,
});
b.text(`${notice.name}_label`, bar, {
  text: getText(notice.label.textKey),
  x: notice.label.offsetX,
  w: notice.label.size.width,
  h: notice.label.size.height,
  fontSize: notice.label.fontSize,
  color: P.gold,
});
const noticeLine = b.text(`${notice.name}_line`, bar, {
  x: notice.row.offsetX,
  w: notice.row.size.width,
  h: notice.row.size.height,
  text: "",
  fontSize: notice.row.fontSize,
  color: P.inkSoft,
  hAlign: 0,
});

//#endregion

//#region 右侧登录面板：容器 + Panel 底板实例 + 全部子件

const panel = b.group(L.panel.name, root, {
  x: L.panel.position.x,
  y: L.panel.position.y,
  w: L.panel.size.width,
  h: L.panel.size.height,
});
addPanel(b, panel, { name: `${L.panel.name}_plate`, w: L.panel.size.width, h: L.panel.size.height });

/** 输入框：容器 + GlassPanel 底 + 图标 + EditBox 节点（EditBox 见文件头 DRAWN 说明） */
function inputField(config, iconFrame, inputFlag) {
  const field = b.group(config.name, panel, {
    x: config.position.x,
    y: config.position.y,
    w: config.size.width,
    h: config.size.height,
  });
  plate(field, { name: `${config.name}_plate`, w: config.size.width, h: config.size.height, fill: P.fieldFill, border: P.line, radius: 4 });
  addSpriteSlot(b, field, {
    name: `${config.name}_icon`,
    x: -config.size.width / 2 + 22,
    w: 20,
    h: 20,
    frame: iconFrame,
  });
  const input = b.group(`${config.name}_input`, field, {
    w: config.size.width - config.inputInset,
    h: config.inputHeight,
  });
  b.component("cc.EditBox", input, {
    editingDidBegan: [],
    textChanged: [],
    editingDidEnded: [],
    editingReturn: [],
    _returnType: 0,
    _useOriginalSize: true,
    _string: "",
    _tabIndex: 0,
    _backgroundImage: null,
    _inputFlag: inputFlag,
    _inputMode: 6, // SINGLE_LINE（Cocos 3.8 枚举；运行时 Login.ts 仍显式设置，双保险）
    _fontSize: config.inputFontSize,
    _lineHeight: config.inputHeight,
    _maxLength: 0,
    _fontColor: P.ink,
    _placeholder: config.placeholder,
    _placeholderFontSize: config.inputFontSize,
    _placeholderFontColor: P.faint, // uiTheme.inputPlaceholderColor = T.text[4]
    _stayOnTop: false,
  });
  return input;
}

const accountInput = inputField(L.panel.account, loginImages.account, 5); // 5 = InputFlag.DEFAULT
const passwordInput = inputField(L.panel.password, loginImages.password, 0); // 0 = InputFlag.PASSWORD

// 密码显隐：30×30 定位框（纯容器）+ 眼睛图标（点击目标 = 图标本身）
const eye = b.group(L.panel.eye.name, panel, {
  x: L.panel.eye.offsetX,
  y: L.panel.eye.offsetY,
  w: L.panel.eye.size.width,
  h: L.panel.eye.size.height,
});
const eyeIcon = addSpriteSlot(b, eye, {
  name: `${L.panel.eye.name}_icon`,
  w: L.panel.eye.iconSize.width,
  h: L.panel.eye.iconSize.height,
  frame: loginImages.eye,
});

// 选服按钮：容器 + 底板 + 地球 + 区名 / 状态字 + 箭头（区名状态 loadZones 回填）
const server = b.group(L.panel.server.name, panel, {
  x: L.panel.server.position.x,
  y: L.panel.server.position.y,
  w: L.panel.server.size.width,
  h: L.panel.server.size.height,
});
plate(server, { name: `${L.panel.server.name}_plate`, w: L.panel.server.size.width, h: L.panel.server.size.height, fill: P.fieldFill, border: P.line, radius: 4 });
addSpriteSlot(b, server, {
  name: `${L.panel.server.name}_globe`,
  x: L.panel.server.globeX,
  w: L.panel.server.globeSize.width,
  h: L.panel.server.globeSize.height,
  frame: loginImages.globe,
});
const serverName = b.text(`${L.panel.server.name}_name`, server, {
  text: getText("login_zone_unknown"),
  x: L.panel.server.nameX,
  w: L.panel.server.nameSize.width,
  h: L.panel.server.nameSize.height,
  fontSize: L.panel.server.fontSize,
  color: P.ink,
  hAlign: 0,
});
const serverStatus = b.text(`${L.panel.server.name}_status`, server, {
  text: "",
  x: L.panel.server.statusX,
  w: L.panel.server.statusSize.width,
  h: L.panel.server.statusSize.height,
  fontSize: L.panel.server.statusFontSize,
  color: P.accentText,
});
addSpriteSlot(b, server, {
  name: `${L.panel.server.name}_caret`,
  x: L.panel.server.caretX,
  w: L.panel.server.caretSize.width,
  h: L.panel.server.caretSize.height,
  frame: loginImages.caret,
});

// 记住账号行：勾选框（两态换图）+ 文案 / 忘记密码
const remember = L.panel.remember;
const checkbox = addSpriteSlot(b, panel, {
  name: remember.checkbox.name,
  x: remember.checkbox.offsetX,
  y: remember.positionY,
  w: remember.checkbox.size.width,
  h: remember.checkbox.size.height,
  frame: loginImages.checkbox,
});
const rememberLabel = b.text(`${remember.label.textKey}_label`, panel, {
  text: getText(remember.label.textKey),
  x: remember.label.offsetX,
  y: remember.positionY,
  w: remember.label.size.width,
  h: remember.label.size.height,
  fontSize: remember.label.fontSize,
  color: P.muted,
});
const forgot = b.text(`${remember.forgot.textKey}_label`, panel, {
  text: getText(remember.forgot.textKey),
  x: remember.forgot.offsetX,
  y: remember.positionY,
  w: remember.forgot.size.width,
  h: remember.forgot.size.height,
  fontSize: remember.forgot.fontSize,
  color: P.muted,
});

// 主按钮（ToneButton 实例，primary；点击接线运行时做）
const loginButton = b.toneButton(L.panel.loginButton.name, panel, {
  x: L.panel.loginButton.position.x,
  y: L.panel.loginButton.position.y,
  w: L.panel.loginButton.size.width,
  h: L.panel.loginButton.size.height,
  fontSize: L.panel.loginButton.fontSize,
  text: getText(L.panel.loginButton.textKey),
  tone: "primary",
});

// 次要入口行：注册新账号 / 游戏修复
const altRow = L.panel.altRow;
const register = b.text(`${altRow.register.textKey}_label`, panel, {
  text: getText(altRow.register.textKey),
  x: altRow.register.offsetX,
  y: altRow.positionY,
  w: altRow.register.size.width,
  h: altRow.register.size.height,
  fontSize: altRow.register.fontSize,
  color: P.muted,
});
const repair = b.text(`${altRow.repair.textKey}_label`, panel, {
  text: getText(altRow.repair.textKey),
  x: altRow.repair.offsetX,
  y: altRow.positionY,
  w: altRow.repair.size.width,
  h: altRow.repair.size.height,
  fontSize: altRow.repair.fontSize,
  color: P.muted,
});

// 脚注：分隔线 + 合规文案
addDivider(b, panel, {
  name: L.panel.foot.line.name,
  x: L.panel.foot.line.position.x,
  y: L.panel.foot.line.position.y,
  w: L.panel.foot.line.size.width,
  h: L.panel.foot.line.size.height,
  color: P.lineFaint,
});
b.text(`${L.panel.name}_foot`, panel, {
  text: getText(L.panel.foot.text.textKey),
  x: L.panel.foot.text.position.x,
  y: L.panel.foot.text.position.y,
  w: L.panel.foot.text.size.width,
  h: L.panel.foot.text.size.height,
  fontSize: L.panel.foot.text.fontSize,
  color: P.muted,
});

//#endregion

//#region 底部条：版权 / 协议入口

b.text(`${L.bottombar.copyright.textKey}_label`, root, {
  text: getText(L.bottombar.copyright.textKey),
  x: L.bottombar.copyright.position.x,
  y: L.bottombar.copyright.position.y,
  w: L.bottombar.copyright.size.width,
  h: L.bottombar.copyright.size.height,
  fontSize: L.bottombar.copyright.fontSize,
  color: P.muted,
});
const linkNodes = L.bottombar.links.map((link) =>
  b.text(`${link.textKey}_label`, root, {
    text: getText(link.textKey),
    x: link.position.x,
    y: link.position.y,
    w: link.size.width,
    h: link.size.height,
    fontSize: link.fontSize,
    color: P.muted,
  }),
);

//#endregion

//#region Login 组件（挂在根节点上，节点引用接线）

b.custom(scriptType("ui/Login.ts.meta"), root, {
  announcementNoticePrefab: { __uuid__: metaOf("ui/prefabs/dialogs/AnnouncementNoticeDialog.prefab.meta").uuid, __expectedType__: "cc.Prefab" },
  zoneSelectDialogPrefab: { __uuid__: metaOf("ui/prefabs/dialogs/ZoneSelectDialog.prefab.meta").uuid, __expectedType__: "cc.Prefab" },
  accountInputNode: { __id__: accountInput },
  passwordInputNode: { __id__: passwordInput },
  versionPillNode: { __id__: pill },
  versionLabelNode: { __id__: versionLabel },
  musicButtonNode: { __id__: music },
  musicIconNode: { __id__: musicIcon },
  classTabNodes: classTabNodes.map((t) => ({ __id__: t.id })),
  classDescNode: { __id__: classDesc },
  noticeBarNode: { __id__: bar },
  noticeLineNode: { __id__: noticeLine },
  serverButtonNode: { __id__: server },
  serverNameNode: { __id__: serverName },
  serverStatusNode: { __id__: serverStatus },
  rememberCheckboxNode: { __id__: checkbox },
  rememberLabelNode: { __id__: rememberLabel },
  forgotNode: { __id__: forgot },
  loginButtonNode: { __id__: loginButton.node },
  registerNode: { __id__: register },
  repairNode: { __id__: repair },
  eyeIconNode: { __id__: eyeIcon },
  bottombarLinkNodes: linkNodes.map((id) => ({ __id__: id })),
});

//#endregion

const result = b.finish("ui/prefabs/scenes");
console.log(`LoginView.prefab：${result.nodes} 节点 / ${result.components} 组件 / ${result.objects} 对象`);

/** prefab 落盘必须连 .meta 一起写（uuid 随机生成；没有 meta 场景引用不到它，CI 拉下来也缺资源） */
const prefabMetaPath = path.join(ASSETS, PREFAB_REL + ".meta");
if (!fs.existsSync(prefabMetaPath)) {
  fs.writeFileSync(
    prefabMetaPath,
    JSON.stringify(
      {
        ver: "1.1.50",
        importer: "prefab",
        imported: true,
        uuid: crypto.randomUUID(),
        files: [".json"],
        subMetas: {},
        userData: { syncNodeName: "LoginView" },
      },
      null,
      2,
    ) + "\n",
  );
}

//#endregion

//#region 生成场景（保留骨架 + hero-bg + LoginView 实例）

// 场景挂 prefab 实例的序列化形态照抄 Cocos 3.8.7 编辑器样本（#1815 用户实测拖入）：
// 占位节点（无 _name/_children/_components/_lpos）+ PrefabInfo(root=自己, asset=prefab uuid,
// fileId=prefab 根 fileId) + PrefabInstance(prefabRootNode=null, propertyOverrides)；
// Scene._prefab 的 PrefabInfo.nestedPrefabInstanceRoots 登记占位节点。

/** 随机 22 位 base64 id（场景节点 _id / 编辑器 fileId 同款格式） */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const sceneId = () => Array.from({ length: 22 }, () => B64[crypto.randomInt(64)]).join("");

const scene = JSON.parse(fs.readFileSync(SCENE_PATH, "utf8"));

// --- 1. 幂等清理：上一次生成的 Login 组件 / hero-bg / LoginView 实例（重跑直接覆盖，不叠加） ---
const LOGIN_COMP_TYPE = scriptType("ui/Login.ts.meta");
const removedObjs = new Set();
scene.forEach((obj, i) => {
  if (obj && obj.__type__ === LOGIN_COMP_TYPE) removedObjs.add(i); // Canvas 上旧的 Login 组件
});
const sceneCanvas0 = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
const prefabUuidOld = fs.existsSync(path.join(ASSETS, PREFAB_REL + ".meta"))
  ? metaOf(`${PREFAB_REL}.meta`).uuid
  : null;
for (const childRef of sceneCanvas0._children ?? []) {
  const node = scene[childRef.__id__];
  if (!node) continue;
  if (node._name === "hero-bg") {
    // 背景普通节点：删节点 + 组件
    removedObjs.add(childRef.__id__);
    for (const c of node._components ?? []) removedObjs.add(c.__id__);
  } else if (node._prefab) {
    const info = scene[node._prefab.__id__];
    const inst = info?.instance && scene[info.instance.__id__];
    if (inst && prefabUuidOld && info.asset?.__uuid__ === prefabUuidOld) {
      // LoginView 实例：删 stub + PrefabInfo + PrefabInstance + overrides + TargetInfo
      removedObjs.add(childRef.__id__);
      removedObjs.add(node._prefab.__id__);
      removedObjs.add(info.instance.__id__);
      for (const ov of inst.propertyOverrides ?? []) {
        removedObjs.add(ov.__id__);
        const ti = scene[scene[ov.__id__].targetInfo.__id__];
        if (ti) removedObjs.add(scene[ov.__id__].targetInfo.__id__);
      }
    }
  }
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

// --- 3. hero-bg 背景普通节点（复刻用户拖入的样本：同图同尺寸铺满） ---
const heroBg = {
  __type__: "cc.Node",
  _name: "hero-bg",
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
  // 用户实测：hero-bg 1600×900 等比放大铺满 1920×1080（3025.104×1285.669）——
  // 不裁切不变形，几何抄场景里用户拖好的那份
  _contentSize: size(3025.104, 1285.6691999999998),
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
  _spriteFrame: loginImages.background,
  _type: 0,
  _fillType: 0,
  _sizeMode: 0,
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

// --- 4. LoginView 实例（占位节点 + PrefabInfo + PrefabInstance + overrides） ---
const target = prefabFileIds(PREFAB_REL);
const stubId = objs.push({
  __type__: "cc.Node",
  _objFlags: 0,
  _parent: { __id__: newId.canvas },
  _prefab: null, // 下面补
  __editorExtras__: {},
}) - 1;
const prefabUuid = metaOf(`${PREFAB_REL}.meta`).uuid;
const rootFileId = target.nodes.LoginView;
if (!rootFileId) throw new Error("LoginView.prefab 里找不到根节点 fileId");
const instId = objs.push({
  __type__: "cc.PrefabInstance",
  fileId: rootFileId,
  prefabRootNode: null, // 场景里是 null（与 prefab 内嵌套实例不同，编辑器样本如此）
  mountedChildren: [],
  mountedComponents: [],
  propertyOverrides: [],
  removedComponents: [],
}) - 1;
const stubInfoId = objs.push({
  __type__: "cc.PrefabInfo",
  root: { __id__: stubId },
  asset: { __uuid__: prefabUuid, __expectedType__: "cc.Prefab" },
  fileId: rootFileId,
  instance: { __id__: instId },
  targetOverrides: null,
  nestedPrefabInstanceRoots: null,
}) - 1;
objs[stubId]._prefab = { __id__: stubInfoId };
const stubTarget = objs.push({ __type__: "cc.TargetInfo", localID: [rootFileId] }) - 1;
for (const [prop, value] of [
  ["_lpos", vec3(0, 0)],
  ["_name", "LoginView"],
  ["_lrot", { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 }],
  ["_euler", { __type__: "cc.Vec3", x: 0, y: 0, z: 0 }],
]) {
  const oi = objs.push({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: stubTarget }, propertyPath: [prop], value }) - 1;
  objs[instId].propertyOverrides.push({ __id__: oi });
}
objs[newId.canvas]._children.push({ __id__: stubId });

// --- 5. Scene._prefab：嵌套实例根登记（编辑器保存就是这个形态） ---
const sceneNode = objs[newId.sceneRoot];
sceneNode._prefab = {
  __id__: objs.push({
    __type__: "cc.PrefabInfo",
    root: null,
    asset: null,
    fileId: sceneNode._id,
    instance: null,
    targetOverrides: null,
    nestedPrefabInstanceRoots: [{ __id__: stubId }],
  }) - 1,
};

// --- 6. 收尾：SceneAsset 回填 objs[0]，渲染顺序 = hero-bg 下、LoginView 上 ---
objs[0] = {
  __type__: "cc.SceneAsset",
  _name: "Login",
  _objFlags: 0,
  __editorExtras__: {},
  _native: "",
  scene: { __id__: newId.sceneRoot },
};
// _children 顺序 [Camera, hero-bg, LoginView]：背景垫底、界面盖在上（渲染按 children 顺序）
objs[newId.canvas]._children = [
  { __id__: newId.cameraNode },
  { __id__: heroBgId },
  { __id__: stubId },
];

fs.writeFileSync(SCENE_PATH, JSON.stringify(objs, null, 2) + "\n");
console.log(`Login.scene：${objs.filter(Boolean).length} 对象（Canvas 下 = Camera + hero-bg + LoginView 实例）`);

//#endregion
