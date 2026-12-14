#!/usr/bin/env node
/**
 * 顶部飘字合并守点（#2162）
 *
 * 用真实 configs/texts + 真实 tip-fx 逻辑（cc 桩）验证：
 * · 同一时间窗内的普通飘字合并成一条，不重复建节点
 * · 同文案重复累加数值参数；多条货币入账只说一次合计
 * · 拾取成功（pickup_tip）不提示；错误飘字仍然单独走老路径
 *
 * 用法：node client/tools/test-top-tip-merge.cjs
 */
const fs = require("fs");
const path = require("path");
const Module = require("module");
const ts = require(path.join(__dirname, "..", "..", "server", "node_modules", "typescript"));

const root = path.join(__dirname, "..");
const tipFxFile = path.join(root, "assets/ui/helpers/parts/tip-fx.ts");
const textsFile = path.join(root, "assets/configs/texts.ts");

let passed = 0;
const failures = [];
function check(ok, label, extra) {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}`);
    return;
  }
  const message = extra === undefined ? label : `${label}（实际：${extra}）`;
  failures.push(message);
  console.log(`  [!!] ${message}`);
}

function compile(file) {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;
}

function loadModule(file, source, externals = {}) {
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  const originLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(externals, request)) return externals[request];
    return originLoad.call(this, request, parent, isMain);
  };
  try {
    mod._compile(source, file);
  } finally {
    Module._load = originLoad;
  }
  return mod.exports;
}

// —— 真实文案模块（type-only import，转译后无运行时依赖）——
const texts = loadModule(textsFile, compile(textsFile));

// —— cc 桩：只覆盖 tip-fx 用到的接口 ——
class ColorStub {
  constructor(r = 0, g = 0, b = 0, a = 255) {
    Object.assign(this, { r, g, b, a });
  }
}
ColorStub.GREEN = new ColorStub(0, 255, 0);
ColorStub.RED = new ColorStub(255, 0, 0);
ColorStub.WHITE = new ColorStub(255, 255, 255);
class LabelStub {
  static Overflow = { CLAMP: 0, SHRINK: 2 };
}
class UIOpacityStub {}
class SizeStub {
  constructor(width, height) {
    Object.assign(this, { width, height });
  }
}
class Vec2Stub {
  constructor(x, y) {
    Object.assign(this, { x, y });
  }
}
class Vec3Stub {
  constructor(x, y, z) {
    Object.assign(this, { x, y, z });
  }
}
const tweenChained = {
  to() {
    return this;
  },
  call() {
    return this;
  },
  start() {
    return this;
  },
};
const cc = {
  Animation: class {},
  Canvas: class {},
  Color: ColorStub,
  director: { getScene: () => null },
  isValid: (node) => !!node && !node.destroyed,
  Label: LabelStub,
  Node: class {},
  Size: SizeStub,
  Sprite: { SizeMode: { RAW: 0 } },
  tween: () => tweenChained,
  Tween: { stopAllByTarget() {} },
  UIOpacity: UIOpacityStub,
  Vec2: Vec2Stub,
  Vec3: Vec3Stub,
};

const created = [];
function makeTipNode(name, text) {
  const label = { string: text, overflow: 0, enableOutline: false, outlineWidth: 0, outlineColor: null, color: null };
  const node = {
    name,
    position: new Vec3Stub(0, 0, 0),
    label,
    destroyed: false,
    setPosition(x, y, z) {
      this.position = new Vec3Stub(x, y, z);
    },
    getComponent(type) {
      if (type === LabelStub) return label;
      return type === UIOpacityStub ? this.opacityComponent ?? null : null;
    },
    addComponent(type) {
      if (type === UIOpacityStub) {
        this.opacityComponent = { opacity: 255 };
        return this.opacityComponent;
      }
      return {};
    },
    destroy() {
      this.destroyed = true;
    },
  };
  created.push(node);
  return node;
}

const externals = {
  cc,
  ".././UiHelper": { default: { createTipLabel: (name, text) => makeTipNode(name, text) } },
  "../../../configs/texts": texts,
  "../../../types/status": {},
  "../../utils/input/UiHit": { markClickThrough() {} },
  "../../core/LayerManager": { default: { addToUILayer() {}, addToEffectLayer() {} } },
  "../../../configs/hudLayout": { T: { fontSize: { f16: 16 }, surface: ["#000"], gold: ["#000"], text: ["#fff"] } },
  "../../../configs/theme": { uiTheme: { floatingText: {} } },
  "./dialog-builder": { createGlassPlate() {} },
  "./role-parts": { createVectorDot() {} },
};

const tipFx = (() => {
  const file = tipFxFile;
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  const originLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(externals, request)) return externals[request];
    return originLoad.call(this, request, parent, isMain);
  };
  try {
    mod._compile(compile(file), file);
  } finally {
    Module._load = originLoad;
  }
  return mod.exports;
})();

console.log("— 普通飘字合并 —");
tipFx.createTip("auto_use_scan_tip", { count: 5 });
check(created.length === 1, "第一条提示只建一个飘字节点");
tipFx.createTip("money_use_success_tip", { name: "元宝(100)", amount: 100, currency: "绑定元宝", balance: 600 });
tipFx.createTip("money_use_success_tip", { name: "元宝(1000)", amount: 1000, currency: "绑定元宝", balance: 1600 });
check(created.length === 1, "窗口内后续提示复用同一条（不再各建节点）", created.length);
const label = created[0].label.string;
check(label.includes("自动使用 5 件物品"), "自动使用提示保留", label);
check(label.includes("共获得 1100 绑定元宝"), "多条元宝入账合并成一句合计", label);
check(!label.includes("当前"), "合并后不再重复带余额", label);
check(created[0].label.overflow === LabelStub.Overflow.CLAMP, "短合并文本保持原字号");
tipFx.createTipText("这是一条刻意写得很长很长的顶部提示，用来验证合并后自动缩字号不会被裁掉");
check(created[0].label.overflow === LabelStub.Overflow.SHRINK, "合并后的长文本开启缩字号，避免被裁掉");

console.log("— 拾取与错误提示 —");
const originWarn = console.warn;
console.warn = () => {};
tipFx.createTip("pickup_tip", { names: "金创药(小) x3" });
console.warn = originWarn;
check(created.length === 1 && !created[0].label.string.includes("拾取"), "拾取成功不提示（防御性拦截）");
tipFx.createErrorTipText("掉线了");
check(created.length === 2 && created[1].label.string === "掉线了", "错误飘字单独成条，不并入普通提示");

console.log("");
if (failures.length === 0) {
  console.log(`PASS：顶部飘字合并守点（共 ${passed} 条断言）`);
  process.exit(0);
}
console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
process.exit(1);
