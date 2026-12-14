#!/usr/bin/env node
/**
 * 登录界面逻辑守点（只验逻辑，UI 由编辑器保证）
 *
 * 只检查 Login.ts 的源码逻辑：
 * · @property 引用字段声明齐全（少一个 = 运行时那个功能悄悄断线）；
 * · 不在代码里拼装 UI（new Node / UiHelper.create* / addComponent(Graphics)）；
 * · Web 端编辑期 Label 常显双保险 keepLabelVisibleWhileEditing 显式接线。
 * 反证：改坏上述源码，断言必须判红 —— 断言真有牙齿。
 *
 * prefab / scene 的节点结构、几何、组件类型、override、uuid、占位文案等 UI / 数据
 * 一律不检查：这些由编辑器保证，不在测试里复刻。
 *
 * 用法：node client/tools/test-login-scene-prefab.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) { failures += 1; console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`); }
  else console.log(`  [ok] ${name}`);
};

/** Login 组件向场景声明的引用字段（少一个 = 运行时那个功能悄悄断线） */
const LOGIN_REF_FIELDS = [
  "announcementNoticePrefab",
  "zoneSelectDialogPrefab",
  "accountInputNode",
  "passwordInputNode",
  "versionPillNode",
  "versionLabelNode",
  "musicButtonNode",
  "musicIconNode",
  "classTabNodes",
  "classDescNode",
  "noticeBarNode",
  "noticeLineNode",
  "serverButtonNode",
  "serverNameNode",
  "serverStatusNode",
  "rememberCheckboxNode",
  "rememberLabelNode",
  "forgotNode",
  "loginButtonNode",
  "registerNode",
  "repairNode",
  "bottombarLinkNodes",
];

/** 禁止 Login.ts 在运行时拼装 UI 的写法 */
const FORBIDDEN = [
  [/new\s+Node\s*\(/, "new Node"],
  [/(?<![A-Za-z])UiHelper\.create/, "UiHelper.create*"],
  [/addComponent\(\s*Graphics\s*\)/, "addComponent(Graphics)"],
];

/** 对给定 Login.ts 源码跑 C 段断言；report(name, ok, detail) 收集结果（反证复用） */
function assertLoginLogic(src, report) {
  for (const key of LOGIN_REF_FIELDS) {
    const declared = new RegExp(`@property\\([^\\n]*\\)\\s*\\n\\s*${key}\\s*[:?!=]`).test(src);
    report(`Login.ts 声明 @property ${key}`, declared, "源码没这个字段声明 = 编辑器里丢引用");
  }
  for (const [pattern, label] of FORBIDDEN) {
    report(`Login.ts 不含 ${label}`, !pattern.test(src));
  }
  // Web 端编辑期 Label 常显双保险（不接 = 打字看不见）
  report("Login.ts 接了 keepLabelVisibleWhileEditing 双保险", /keepLabelVisibleWhileEditing\s*\(/.test(src));
}

try {
  const loginTs = read("assets/ui/Login.ts");

  console.log("== C. Login.ts 纯逻辑 ==");
  assertLoginLogic(loginTs, check);

  console.log("== D. 反证（改坏源码必须判红）==");
  const brokenNames = (src) => {
    const names = [];
    assertLoginLogic(src, (name) => names.push(name));
    return names;
  };
  check(
    "反证：删掉 registerNode 声明必须报错",
    brokenNames(loginTs.replace("registerNode:", "registerNodeRemoved:")).includes("Login.ts 声明 @property registerNode"),
    "断言没抓住 = 源码字段声明断言失效",
  );
  check(
    "反证：拆掉 keepLabelVisibleWhileEditing 接线必须报错",
    brokenNames(loginTs.replace(/UiHelper\.keepLabelVisibleWhileEditing\s*\(/g, "UiHelper.noopKeepLabel(")).includes("Login.ts 接了 keepLabelVisibleWhileEditing 双保险"),
    "断言没抓住 = 双保险断言失效",
  );
  check(
    "反证：源码塞进 new Node() 必须报错",
    brokenNames(loginTs.replace("start() {", "start() { const node = new Node();")).includes("Login.ts 不含 new Node"),
    "断言没抓住 = 拼装 UI 断言失效",
  );

  if (failures > 0) {
    console.error(`\n[test-login-scene-prefab] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\n登录界面：源码逻辑 / 反证 全部通过");
} catch (error) {
  console.error("[test-login-scene-prefab] 用例执行失败：", error.message);
  process.exit(1);
}
