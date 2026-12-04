#!/usr/bin/env node
/**
 * `dialogs/RoleCard.prefab` 生成器 —— 选角页角色卡（滚动网格单元格）的 Web UI 库式封装
 *
 * 此前角色卡是 RoleSelector.ts 运行时拼装（`new Node` + Graphics 两态重画 + UiHelper
 * 逐枚 label），违反「壳归 prefab、ts 只喂数据」的既定口径。现在壳与两态全部烘进 prefab：
 *
 * - 底板两态 = 两枚 GlassPanel 实例叠放（未选中：surface[2] 底 + line[2] 描边；选中：
 *   line[1] 淡金罩底 + gold[3] 金边），`setSelected` 切 active —— 运行时不再清 Graphics
 *   重画（Graphics 的绘制指令不进 prefab，两态画法没法序列化，叠实例是 prefab 里的
 *   唯一表达）；上半亮带 = 一枚 GlassPanel（surface[3]）压在 normal 之上、selected 之下
 *   （选中态整块罩住，与旧 paintCard 的绘制顺序一致）。
 * - 职业色点 = Circle.prefab 实例（FillCircle 组件，颜色按职业运行时覆盖）。
 * - 文字一律 TextLabel 实例（audit-text-label 盯着）；删除按钮 = ToneButton 实例（缺省隐藏，
 *   管理模式只切 active，不再运行时 GameUiHelper.createToneButton）。
 * - 「已选择」角标 = GlassPanel 金底胶囊 + TextLabel（缺省隐藏，随选中态点亮）。
 * - 立绘缩略槽 `preview` 是空容器：帧动画是数据驱动内容，RoleSelector 运行时挂进来。
 *
 * 结构 / 几何 / 配色 / 文案 key 全部来自 `configs/scenes.ts`（#1901 自 layout/ 迁入） 的
 * `roleSelectorLayout.roster.card` 与 tokens / texts（tsc 现编 + cc 垫片，本脚本不抄数值；tokens 于 #1909 迁 configs/tokens.ts）。
 * RoleCard.ts 组件挂根当数据接口（@property(Node) 引用全部子件）。
 *
 * 生成器写 `.prefab` + `.meta`（meta 只在缺失时写，uuid 固定 —— 引用方从 meta 现读）。
 *
 * 用法：node client/tools/gen-role-card-prefab.cjs
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { PrefabBuilder, scriptType } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addCircle } = require("./lib/lib-parts.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const REL = "ui/prefabs/dialogs/RoleCard.prefab";

//#region 编译 configs（同 gen-role-selector-scene 的做法：tsc 现编 + cc 垫片）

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

function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-gen-role-card-prefab");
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
const { T } = require(path.join(outDir, "configs/tokens.js"));
const { roleSelectorLayout } = require(path.join(outDir, "configs/scenes.js"));
const { getText } = require(path.join(outDir, "configs/texts.js"));

//#endregion

/** 组件脚本 meta 先在位（uuid 被 prefab 引用；只写缺失） */
const SCRIPT_REL = "ui/components/common/RoleCard.ts";
const scriptMetaPath = path.join(ASSETS, `${SCRIPT_REL}.meta`);
if (!fs.existsSync(scriptMetaPath)) {
  fs.writeFileSync(
    scriptMetaPath,
    JSON.stringify({ ver: "4.0.24", importer: "typescript", imported: true, uuid: crypto.randomUUID(), files: [], subMetas: {}, userData: {} }, null, 2) + "\n",
  );
  console.log(`写入 ${scriptMetaPath}`);
}

function build() {
  const cardLayout = roleSelectorLayout.roster.card;
  const W = cardLayout.size.width;
  const H = cardLayout.size.height;
  const bw = T.border.width; // 未选中边框厚（亮带内缩口径，与旧 paintCard 同款）

  const b = new PrefabBuilder("RoleCard");
  const root = b.node("RoleCard", null);
  b.ui(root, W, H);

  // 底板两态 + 上半亮带（叠放顺序 = 旧 paintCard 的绘制顺序：normal 底 → 亮带 → selected 罩）
  addGlassPanel(b, root, { name: "plate_normal", w: W, h: H, fill: T.surface[2], border: T.line[2], radius: T.radius.r2 });
  addGlassPanel(b, root, { name: "shine", w: W - bw * 2, h: H * 0.55 - bw, x: 0, y: H * 0.225 + bw / 2, fill: T.surface[3], radius: T.radius.r2 - bw });
  addGlassPanel(b, root, { name: "plate_selected", w: W, h: H, fill: T.line[1], border: T.gold[3], radius: T.radius.r2, active: false });

  // 立绘缩略槽（帧动画运行时挂这里，prefab 只留容器）
  const previewSlot = b.group("preview", root, {
    x: 0,
    y: cardLayout.preview.offsetY,
    w: cardLayout.preview.size.width,
    h: cardLayout.preview.size.height,
  });

  // 底部信息区：名字（左）/ 职业色点 + 职业名 / 等级（右）
  const name = cardLayout.name;
  const nameLabel = b.text("name_label", root, {
    text: "",
    x: name.offsetX,
    y: name.offsetY,
    w: name.size.width,
    h: name.size.height,
    fontSize: name.fontSize,
    color: T.text[1],
    hAlign: 0,
  });
  const meta = cardLayout.meta;
  addCircle(b, root, {
    name: "class_dot",
    x: meta.offsetX - meta.size.width / 2 + meta.dot / 2,
    y: meta.offsetY,
    w: meta.dot,
    h: meta.dot,
    fill: T.classColor.warrior, // 缺省战士色；运行时 setDotColor 按职业覆盖
  });
  const classLabel = b.text("class_label", root, {
    text: "",
    x: meta.offsetX + meta.dot + T.spacing.sp3,
    y: meta.offsetY,
    w: meta.size.width,
    h: meta.size.height,
    fontSize: meta.fontSize,
    color: T.text[3],
    hAlign: 0,
  });
  const level = cardLayout.level;
  const levelLabel = b.text("level_label", root, {
    text: "",
    x: level.offsetX,
    y: level.offsetY,
    w: level.size.width,
    h: level.size.height,
    fontSize: level.fontSize,
    color: T.gold[4],
    hAlign: 2, // RIGHT
  });

  // 「已选择」角标（金底胶囊 + 深字；缺省隐藏，随选中态点亮）
  const badgeLayout = cardLayout.badge;
  const badge = b.group("badge", root, {
    x: badgeLayout.offset.x,
    y: badgeLayout.offset.y,
    w: badgeLayout.size.width,
    h: badgeLayout.size.height,
    active: false,
  });
  addGlassPanel(b, badge, { name: "badge_plate", w: badgeLayout.size.width, h: badgeLayout.size.height, fill: T.gold[3], radius: badgeLayout.size.height / 2 });
  b.text("badge_label", badge, {
    text: getText(badgeLayout.textKey),
    w: badgeLayout.size.width,
    h: badgeLayout.size.height,
    fontSize: badgeLayout.font,
    color: T.text.onGold,
  });

  // 管理模式的删除按钮（ToneButton 实例；缺省隐藏，模式开关只切 active）
  const deleteLayout = cardLayout.deleteButton;
  const deleteButton = b.toneButton("delete_button", root, {
    x: deleteLayout.offset.x,
    y: deleteLayout.offset.y,
    w: deleteLayout.size.width,
    h: deleteLayout.size.height,
    fontSize: deleteLayout.fontSize,
    text: getText("label_role_delete"),
    tone: "primary",
    active: false,
  });

  // addGlassPanel / addCircle 不返回节点 id：按名字从 builder objs 反查（重名即 fail-fast）
  const findId = (nodeName) => {
    const found = b.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === nodeName);
    if (found < 0) throw new Error(`RoleCard：builder 里找不到节点 ${nodeName}`);
    return found;
  };

  // RoleCard.ts 数据接口挂根（@property(Node) 引用全部子件）
  b.custom(scriptType(`${SCRIPT_REL}.meta`), root, {
    previewSlotNode: { __id__: previewSlot },
    plateNormalNode: { __id__: findId("plate_normal") },
    plateSelectedNode: { __id__: findId("plate_selected") },
    nameLabelNode: { __id__: nameLabel },
    classDotNode: { __id__: findId("class_dot") },
    classLabelNode: { __id__: classLabel },
    levelLabelNode: { __id__: levelLabel },
    badgeNode: { __id__: badge },
    deleteButtonNode: { __id__: deleteButton.node },
  });

  const out = b.finish("ui/prefabs/dialogs");
  console.log(`RoleCard.prefab：${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
  return { nodes: out.nodes, components: out.components };
}

const info = build();

// prefab meta 只在缺失时写（uuid 固定不漂；场景生成器与消费方都从 meta 现读）
const metaPath = path.join(ASSETS, `${REL}.meta`);
if (!fs.existsSync(metaPath)) {
  const meta = {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: crypto.randomUUID(),
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "RoleCard" },
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
  console.log(`写入 ${metaPath}（uuid ${meta.uuid}）`);
}

if (process.env.CI_CHECK) {
  const again = build();
  if (again.nodes !== info.nodes || again.components !== info.components) throw new Error("两次生成不一致");
  console.log("幂等 ✓");
}
