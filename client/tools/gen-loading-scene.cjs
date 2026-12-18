#!/usr/bin/env node
/**
 * Loading 场景静态化生成器（#2142）
 *
 * 产出 `assets/scenes/Loading.scene`：加载界面**全部常驻元素**直接建进场景（用户口径：
 * 打开场景即所见即所得）。保留场景骨架（Scene / Canvas / Camera / SceneGlobals），
 * Canvas 下 = loading_background 背景图 + `loading_ui` 界面树（普通容器节点 + lib 基础件
 * 实例 + 绘制载体节点，Loading / LoadingProgressView 组件挂树根接线节点引用）。
 *
 * 与 #2142 规则的关系：Loading 此前整版在 `ui/Loading.ts` 运行时手拼（new Node /
 * UiHelper.create* / addComponent(Graphics)，27 处），违反「TS 只允许逻辑和数据、不参与
 * UI 样式绘制」。本生成器把它搬进场景 —— 几何 / 配色 / 文案 key 全部来自
 * `configs/scenes.ts` 的 `loadingLayout` 与 `configs/texts.ts`（tsc 现编 + cc 垫片，同
 * gen-login-scene），本脚本不抄任何数值。`Loading.ts` 重构为纯逻辑（只写文本 / 切
 * active / 绑事件 / 调 view.setProgress），`tools/audit-ui-prefab-only.cjs` 守着。
 *
 * 常驻元素清单（vs 运行时）：
 * - 背景图、中央环的百分比与单位、阶段标题/明细、底部进度条底轨、四阶段文字与圆点
 *   → 全烘进场景（TextLabel 实例 / FillRect 实例 / Graphics 空载体）；
 * - 随进度连续变化的绘制（进度弧 / 条填充 / 亮点 / 三态色 / 刻度慢转）→ 收进
 *   `ui/components/common/LoadingProgressView.ts`（#2303 起归入 common/ 绘制载体目录，
 *   挂在本体节点上按 @property 绘制，`Loading.ts` 只调 setProgress 数据接口；无白名单）；
 * - 失败面板（#2213 配置拉取失败才显示）→ 底板 + 标题 + 明细 TextLabel + PrimaryButton 重试
 *   全部烘进 loading_ui 并默认隐藏；Loading.ts 只切 active / 写明细 string / 绑一次事件。
 *
 * 场景嵌入形态照 gen-login-scene：builder pre-finish 对象数组整体平移并入场景，
 * 普通节点按稳定路径补 _id（同输入重跑逐字幂等）、PrefabInstance.prefabRootNode 置 null、
 * Scene._prefab 登记实例根。
 *
 * 用法：node client/tools/gen-loading-scene.cjs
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
const { addScrim, addDivider } = require("./lib/lib-parts.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const SCENE_PATH = path.join(ASSETS, "scenes/Loading.scene");

//#region 编译 scenes.ts + texts.ts（cc 垫片；同 gen-login-scene）

const CC_SHIM = `/** cc 垫片：configs 只用这几个类做数据构造 */
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } clone() { return new Vec2(this.x, this.y); } set(x = 0, y = 0) { this.x = x; this.y = y; return this; } }
Vec2.ZERO = new Vec2(0, 0);
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } clone() { return new Vec3(this.x, this.y, this.z); } set(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; return this; } }
Vec3.ZERO = new Vec3(0, 0, 0);
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } clone() { return new Size(this.width, this.height); } set(width = 0, height = 0) { this.width = width; this.height = height; return this; } }
Size.ZERO = new Size(0, 0);
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
  clone() { return new Color(this.r, this.g, this.b, this.a); }
  set(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; return this; }
  setFromString(hex) { this.hex = hex; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return this; }
}
Color.fromHEX = (out, hex) => out.setFromString(hex);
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

function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-gen-loading-scene");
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
        files: [path.join(ASSETS, "configs/scenes.ts"), path.join(ASSETS, "configs/texts.ts")],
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
const { loadingLayout } = require(path.join(outDir, "configs/scenes.js"));
const { getText } = require(path.join(outDir, "configs/texts.js"));

//#endregion

const L = loadingLayout;
const T = TOKENS;

/** 背景图 spriteFrame（现读 .meta uuid —— 手抄迟早漂） */
const bgFrame = (() => {
  const ext = fs.existsSync(path.join(ASSETS, `resources/${L.background}.jpg.meta`)) ? "jpg" : "png";
  const uuid = metaOf(`resources/${L.background}.${ext}.meta`).uuid;
  if (!uuid) throw new Error(`resources/${L.background}.${ext}.meta 里没有 uuid`);
  return { __uuid__: `${uuid}@f9941`, __expectedType__: "cc.SpriteFrame" };
})();

//#region 生成 loading_ui 树（不落 prefab —— finish 前的对象数组直接搬进场景）

const b = new PrefabBuilder("LoadingUI");

/** 根节点 = 1920×1080 舞台（原点在屏幕中心；Loading 组件挂这里） */
const root = b.node("loading_ui", null);
b.ui(root, 1920, 1080);

// 半透明压暗层（背景压暗让文字可读；颜色用令牌的 heroScrim 近似值）
addScrim(b, root, { name: "loading_background_scrim", color: color(0, 0, 0, 180) });

//#region 中央进度环：ticks / arc 空 Graphics 载体 + 百分比 + 单位

const ring = b.group("loading_ring", root, {
  x: L.ring.center.x,
  y: L.ring.center.y,
  w: L.ring.radius * 2,
  h: L.ring.radius * 2,
});

// 外圈刻度 Graphics 空载体（绘制在 LoadingProgressView.paintTicks；executeInEditMode 编辑器可见）
const ringTicks = b.group("loading_ring_ticks", ring, { w: L.ring.ticks.outer * 2, h: L.ring.ticks.outer * 2 });
b.graphics(ringTicks);
// 进度弧 Graphics 空载体（底轨 + 弧在 LoadingProgressView.paintRing 重画）
const ringArc = b.group("loading_ring_arc", ring, { w: L.ring.radius * 2, h: L.ring.radius * 2 });
b.graphics(ringArc);
// 百分比（大数字）+ 单位（%）：TextLabel 实例，运行时写 string
const percent = b.text("loading_percent", ring, {
  x: L.percent.position.x,
  y: L.percent.position.y,
  w: 200,
  h: 70,
  text: "0",
  fontSize: L.percent.fontSize,
  color: L.percent.color,
});
b.text("loading_percent_unit", ring, {
  x: L.percent.position.x + 62,
  y: L.percent.position.y - 14,
  w: 40,
  h: 30,
  text: L.percent.unitText,
  fontSize: L.percent.unitSize,
  color: L.percent.unitColor,
});

//#endregion

//#region 阶段名 + 明细行（TextLabel 实例，运行时写 string）

const phaseTitle = b.text("loading_phase_title", root, {
  x: L.phase.title.position.x,
  y: L.phase.title.position.y,
  w: L.phase.title.size.width,
  h: L.phase.title.size.height,
  text: getText("progress_config"),
  fontSize: L.phase.title.fontSize,
  color: L.phase.title.color,
});
const phaseDetail = b.text("loading_phase_detail", root, {
  x: L.phase.detail.position.x,
  y: L.phase.detail.position.y,
  w: L.phase.detail.size.width,
  h: L.phase.detail.size.height,
  text: "",
  fontSize: L.phase.detail.fontSize,
  color: L.phase.detail.color,
});

//#endregion

//#region 底部进度条：底轨 FillRect 实例 + 填充 Graphics 空载体 + 四阶段文字/圆点

const bar = L.bar;
// 底轨：满宽 FillRect 实例（FillRect 组件按尺寸画矩形，编辑器可见）
const barTrack = b.fillRect(`${bar.name}_track`, root, {
  x: bar.position.x,
  y: bar.position.y,
  w: bar.width,
  h: bar.height,
  fill: bar.trackColor,
});
// 填充 + 亮点 Graphics 空载体（节点 anchor 左中、原点在条左端；绘制在 LoadingProgressView.paintBar）
const barFill = b.group(`${bar.name}_fill`, root, { x: -bar.width / 2, y: bar.position.y, w: bar.width, h: bar.height });
b.graphics(barFill);
// Node anchor 左中（0, 0.5）：builder 默认 0.5/0.5，这里覆写（fill 从原点向右长）
b.objs[barFill]._components; // keep — anchor 通过自定义 UITransform override 见下方
{
  const utRef = b.objs[barFill]._components.find((r) => b.objs[r.__id__]?.__type__ === "cc.UITransform");
  if (utRef) b.objs[utRef.__id__]._anchorPoint = vec2(0, 0.5);
}

const gap = bar.steps.length > 1 ? bar.width / (bar.steps.length - 1) : 0;
const stepDots = [];
const stepLabels = [];
bar.steps.forEach((step, index) => {
  const x = -bar.width / 2 + gap * index;
  // 圆点 Graphics 空载体（三态色在 LoadingProgressView.paintBar 重画）
  const dot = b.group(`${bar.name}_step_dot_${index}`, root, {
    x,
    y: bar.stepsPositionY,
    w: bar.stepDot,
    h: bar.stepDot,
  });
  b.graphics(dot);
  stepDots.push(dot);
  // 阶段文字 TextLabel 实例（三态色运行时写 color）
  const label = b.text(`${bar.name}_step_${index}`, root, {
    x: x + 40,
    y: bar.stepsPositionY,
    w: 120,
    h: 18,
    text: getText(step.textKey),
    fontSize: bar.stepFontSize,
    color: bar.stepIdleColor,
  });
  stepLabels.push(label);
});

//#endregion

//#region 配置失败面板（#2213：隐藏烘进场景，TS 只切 active / 写 string / 绑一次事件）

const failure = L.failure;
// 底板 = 旧 createDialogPanel 同款 VectorPlate（配色走组件缺省，几何取 loadingLayout.failure）
const failurePanel = b.vectorPlate(failure.panel.name, root, {
  x: failure.panel.position.x,
  y: failure.panel.position.y,
  w: failure.panel.size.width,
  h: failure.panel.size.height,
  active: false,
});
// 标题是静态文案，烘死在场景里；明细是动态位，留一段同口径样例给编辑器可见
b.text(`${failure.panel.name}_title`, failurePanel, {
  x: failure.title.position.x,
  y: failure.title.position.y,
  w: failure.title.size.width,
  h: failure.title.size.height,
  text: getText(failure.title.textKey),
  fontSize: failure.title.fontSize,
  color: failure.title.color,
});
const failureDetail = b.text(`${failure.panel.name}_detail`, failurePanel, {
  x: failure.detailPosition.x,
  y: failure.detailPosition.y,
  w: failure.detailWidth,
  h: failure.detailFontSize * 3,
  text: getText("progress_config_failed"),
  fontSize: failure.detailFontSize,
  color: failure.detailColor,
  overflow: 3, // RESIZE_HEIGHT（旧运行时 overflow 口径）
  wrap: true,
});
// 重试按钮走 lib/PrimaryButton.prefab 实例（静态文案烘进实例 override，组件只绑 onTap）
const failureRetry = b.toneButton(`${failure.panel.name}_retry`, failurePanel, {
  x: failure.retryPosition.x,
  y: failure.retryPosition.y,
  w: failure.retrySize.width,
  h: failure.retrySize.height,
  text: getText("progress_config_retry"),
  fontSize: T.fontSize.f16,
}).node;

//#endregion

//#region 组件接线：Loading（纯逻辑）+ LoadingProgressView（绘制载体）挂根节点

const LOADING_COMP = scriptType("ui/Loading.ts.meta");
const PROGRESS_VIEW_COMP = scriptType("ui/components/common/LoadingProgressView.ts.meta");

// 绘制载体组件：只接动态绘制需要的节点（弧 / ticks / 填充 / 圆点 / 文字）
b.custom(PROGRESS_VIEW_COMP, root, {
  ringTicksNode: { __id__: ringTicks },
  ringArcNode: { __id__: ringArc },
  barFillNode: { __id__: barFill },
  stepDotNodes: stepDots.map((id) => ({ __id__: id })),
  stepLabelNodes: stepLabels.map((id) => ({ __id__: id })),
});

// Loading 逻辑组件：静态文字节点 + view 节点 + 烘进场景的失败面板三件引用
b.custom(LOADING_COMP, root, {
  percentLabelNode: { __id__: percent },
  phaseTitleNode: { __id__: phaseTitle },
  phaseDetailNode: { __id__: phaseDetail },
  progressViewNode: { __id__: root },
  failurePanelNode: { __id__: failurePanel },
  failureDetailNode: { __id__: failureDetail },
  failureRetryNode: { __id__: failureRetry },
});

//#endregion

//#region 合并进场景（保留骨架 + 背景图 + 界面树直接进场景）

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/**
 * #2213：_id 必须按「节点路径 / 组件键」稳定派生 —— 旧版 randomInt 每跑一次就刷掉近千行
 * diff，看不出这次到底改了什么；同一份输入重跑生成器要逐字一致（幂等守点）。
 */
const sceneId = (key) => {
  const digest = crypto.createHash("sha256").update(key).digest();
  let id = "";
  for (let i = 0; i < 22; i++) id += B64[digest[i] & 63];
  return id;
};
/** builder 对象 id → 稳定键（节点用层级路径，组件用 compSlots 的键） */
const builderKey = (id) => b.nodePaths.get(id) ?? b.compSlots.find((slot) => slot.id === id)?.key ?? `obj:${id}`;

const scene = JSON.parse(fs.readFileSync(SCENE_PATH, "utf8"));

// --- 1. 幂等清理：Canvas 下除 Camera 外整棵删掉 + Canvas 直属的旧逻辑组件 ---
const removedObjs = new Set();
// 老形态：Loading 组件曾直接挂 Canvas（#2142 前），实例根重建时把它一并删掉，避免双份组件
const OLD_COMP_TYPES = [scriptType("ui/Loading.ts.meta"), scriptType("ui/components/common/LoadingProgressView.ts.meta")];
scene.forEach((obj, i) => {
  if (obj && OLD_COMP_TYPES.includes(obj.__type__)) removedObjs.add(i);
});
const sceneCanvas0 = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
const cameraChildId = (sceneCanvas0._children ?? []).find((ref) => scene[ref.__id__]?._name === "Camera")?.__id__;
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
  collectTree(childRef.__id__, removedObjs);
}
sceneCanvas0._children = (sceneCanvas0._children ?? []).filter((ref) => !removedObjs.has(ref.__id__));
sceneCanvas0._components = (sceneCanvas0._components ?? []).filter((ref) => !removedObjs.has(ref.__id__));
const sceneNode0 = scene[1];
if (sceneNode0._prefab) removedObjs.add(sceneNode0._prefab.__id__);
sceneNode0._prefab = null;

// --- 2. 重映射旧对象 ---
const keepOld = scene.map((obj, i) => (obj && i > 0 && !removedObjs.has(i) ? i : -1)).filter((i) => i >= 0);
const old2new = new Map(keepOld.map((old, i) => [old, i + 1]));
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
const objs = [null];
for (const old of keepOld) objs.push(remapRefs(scene[old]));
const newId = { sceneRoot: old2new.get(1), canvas: old2new.get(2), cameraNode: old2new.get(3) };

// --- 3. 背景图节点（铺满屏幕，同 login hero-bg 的实现） ---
const bgNode = {
  __type__: "cc.Node",
  _name: "loading_background",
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
  _id: sceneId("loading_background"),
};
const bgId = objs.push(bgNode) - 1;
const bgUtId = objs.push({
  __type__: "cc.UITransform",
  _name: "",
  _objFlags: 0,
  __editorExtras__: {},
  node: { __id__: bgId },
  _enabled: true,
  __prefab: null,
  _contentSize: size(3025.104, 1285.6691999999998),
  _anchorPoint: vec2(0.5, 0.5),
  _id: sceneId("loading_background|UITransform"),
}) - 1;
const bgSpriteId = objs.push({
  __type__: "cc.Sprite",
  _name: "",
  _objFlags: 0,
  __editorExtras__: {},
  node: { __id__: bgId },
  _enabled: true,
  __prefab: null,
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: color(255, 255, 255),
  _spriteFrame: bgFrame,
  _type: 0,
  _fillType: 0,
  _sizeMode: 0,
  _fillCenter: vec2(0, 0),
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: true,
  _useGrayscale: false,
  _atlas: null,
  _id: sceneId("loading_background|cc.Sprite"),
}) - 1;
bgNode._components.push({ __id__: bgUtId }, { __id__: bgSpriteId });
objs[newId.canvas]._children.push({ __id__: bgId });

// --- 4. 界面树直接进场景 ---
const treeOffset = objs.length;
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
    if (!o._prefab) copy._id = sceneId(builderKey(i));
    if (o._parent === null) {
      copy._parent = { __id__: newId.canvas };
      treeRootId = objs.length;
    }
  } else if (o.node && o.__prefab === null) {
    copy._id = sceneId(builderKey(i));
  }
  if (o.__type__ === "cc.PrefabInstance") copy.prefabRootNode = null;
  objs.push(copy);
}
if (treeRootId < 0) throw new Error("loading_ui 树没找到根节点");
objs[newId.canvas]._children.push({ __id__: treeRootId });

// --- 5. Scene._prefab：登记全部实例根 ---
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

// --- 6. 收尾 ---
objs[0] = {
  __type__: "cc.SceneAsset",
  _name: "Loading",
  _objFlags: 0,
  __editorExtras__: {},
  _native: "",
  scene: { __id__: newId.sceneRoot },
};
objs[newId.canvas]._children = [
  { __id__: newId.cameraNode },
  { __id__: bgId },
  { __id__: treeRootId },
];

fs.writeFileSync(SCENE_PATH, JSON.stringify(objs, null, 2) + "\n");
console.log(`Loading.scene：${objs.filter(Boolean).length} 对象（Canvas 下 = Camera + loading_background + loading_ui 树，实例根 ${instanceStubIds.length} 枚）`);

//#endregion
