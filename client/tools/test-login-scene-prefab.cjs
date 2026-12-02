#!/usr/bin/env node
/**
 * 登录页整版静态化单测（#1815）
 *
 * 背景：登录界面从「Login.ts 运行时拼装」改为「LoginView.prefab + 场景挂实例」——
 * 编辑器打开 Login 场景直接可见可改，代码只留逻辑。这条链路哪里断了都表现为
 * 「登录页空白 / 组件引用悬空 / 输入框丢掩码」，所以结构要盯死。
 *
 * 盯的不变量（只校验结构与字段名，**不锁**颜色 / 字号 / 位置精确值：外观归 prefab，
 * 编辑器里随便改）：
 * · LoginView.prefab：根节点挂 Login 组件，23 个引用字段全接线（2 枚弹窗 prefab +
 *   21 组节点引用，跨 prefab 组件按节点引）；职业标签三颗、每颗带两态底板
 *   （plate_idle / plate_active，选中板序列化为隐藏）；输入框两颗 EditBox 掩码 /
 *   单行模式序列化在位；全 prefab 零 Graphics（视觉全走 lib 实例）。
 * · Login.scene：Canvas 下 = 相机 + hero-bg 背景（贴登录底图）+ LoginView 实例；
 *   Canvas 不再挂 Login 组件（界面归 prefab）；Scene._prefab 登记嵌套实例根。
 * · Login.ts 纯逻辑：没有 new Node / UiHelper.create* / addComponent(Graphics)，
 *   @property 字段与 prefab 接线一一对应。
 * · 反证：字段接线断言对「删掉一个字段的 prefab」必须红 —— 断言真有牙齿。
 *
 * 用法：node client/tools/test-login-scene-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { overrideValue } = require("./lib/prefab-instance-assert.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 组件脚本在 prefab 里存的是压缩 uuid（Cocos scriptType 序列化形态） */
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 组件上 23 个引用字段（生成器 b.custom 的键；少一个 = 运行时那个功能悄悄断线） */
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
  "eyeIconNode",
  "bottombarLinkNodes",
];

/**
 * 结构断言本体（返回问题列表）：prefab 的原始对象数组 + Login 组件 id。
 * 单独抽出来是为了反证 —— 对改坏的 prefab 跑同一份断言，必须能报出错。
 */
function structureFailures(objs, compId) {
  const problems = [];
  const loginComp = objs[compId];
  // 23 个引用字段全在且非空（数组字段还要有元素）
  for (const key of LOGIN_REF_FIELDS) {
    const value = loginComp[key];
    if (value === undefined || value === null) problems.push(`Login 组件缺字段 ${key}`);
    else if (Array.isArray(value) && value.length === 0) problems.push(`Login 组件字段 ${key} 是空数组`);
  }
  // 节点引用必须真指向 cc.Node（指错对象编辑器会 Type Error）
  for (const key of LOGIN_REF_FIELDS) {
    const value = loginComp[key];
    if (!value || Array.isArray(value)) continue;
    if (value.__uuid__) continue; // prefab 引用走 uuid，合法
    const target = objs[value.__id__];
    if (!target || target.__type__ !== "cc.Node") problems.push(`Login 组件 ${key} 没指向 cc.Node`);
  }
  if (!Array.isArray(loginComp.classTabNodes) || loginComp.classTabNodes.length !== 3) {
    problems.push(`classTabNodes 应为 3 颗职业标签，实际 ${loginComp.classTabNodes?.length}`);
  }
  if (!Array.isArray(loginComp.bottombarLinkNodes) || loginComp.bottombarLinkNodes.length !== 3) {
    problems.push(`bottombarLinkNodes 应为 3 个协议入口，实际 ${loginComp.bottombarLinkNodes?.length}`);
  }
  // 职业标签两态：每颗容器**自己的子节点**里有 plate_idle / plate_active 两枚底板实例，
  // 选中板序列化为隐藏（限定子节点查，三颗标签互不串台）
  for (const ref of loginComp.classTabNodes) {
    const tab = objs[ref.__id__];
    const childIds = (tab?._children ?? []).map((r) => r.__id__);
    const idle = childIds.find((id) => objs[id]?._name === "plate_idle");
    const active = childIds.find((id) => objs[id]?._name === "plate_active");
    if (idle === undefined || active === undefined) {
      problems.push(`职业标签 ${tab?._name} 缺两态底板 plate_idle / plate_active`);
      continue;
    }
    if (overrideValue(objs, active, ["_active"]) !== false) {
      problems.push("plate_active 底板没有序列化为隐藏（_active=false）—— 运行时首帧会闪选中态");
    }
  }
  // 输入框：两颗 EditBox，掩码 / 单行模式序列化在位（prefab 是第一真相，运行时只双保险）
  const byName = {};
  objs.forEach((o, i) => {
    if (o && o.__type__ === "cc.Node" && o._name) byName[o._name] = i;
  });
  const editBoxExpect = [
    ["login_field_account_input", 5], // InputFlag.DEFAULT
    ["login_field_password_input", 0], // InputFlag.PASSWORD
  ];
  for (const [nodeName, flag] of editBoxExpect) {
    const nodeId = byName[nodeName];
    if (nodeId === undefined) {
      problems.push(`缺输入框节点 ${nodeName}`);
      continue;
    }
    const compRef = (objs[nodeId]._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === "cc.EditBox");
    if (!compRef) {
      problems.push(`输入框节点 ${nodeName} 没挂 cc.EditBox`);
      continue;
    }
    if (compRef._inputMode !== 6) problems.push(`${nodeName} 的 _inputMode 不是 SINGLE_LINE(6)`);
    if (compRef._inputFlag !== flag) problems.push(`${nodeName} 的 _inputFlag 不是 ${flag}`);
  }
  // 全 prefab 零 Graphics：视觉全走 lib 实例（GlassPanel / Divider / SpriteSlot…）
  const graphics = objs.filter((o) => o?.__type__ === "cc.Graphics");
  if (graphics.length > 0) problems.push(`prefab 里有 ${graphics.length} 个 cc.Graphics —— 视觉应全走 lib 实例`);
  return problems;
}

try {
  const loginScriptMeta = readJson("assets/ui/Login.ts.meta");
  const LOGIN_TYPE = compressUuid(loginScriptMeta.uuid);
  const prefabObjs = flattenText(read("assets/ui/prefabs/scenes/LoginView.prefab"));
  const prefabMeta = readJson("assets/ui/prefabs/scenes/LoginView.prefab.meta");

  console.log("== A. LoginView.prefab 结构 ==");
  // 根节点（无父）挂 Login 组件
  const rootIdx = prefabObjs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check("prefab 有无父根节点", rootIdx >= 0);
  check("根节点名 LoginView", prefabObjs[rootIdx]?._name === "LoginView", prefabObjs[rootIdx]?._name);
  const rootCompRefs = (prefabObjs[rootIdx]._components ?? []).map((r) => prefabObjs[r.__id__]);
  const compRef = (prefabObjs[rootIdx]._components ?? []).find((r) => prefabObjs[r.__id__]?.__type__ === LOGIN_TYPE);
  const compIdx = compRef ? compRef.__id__ : undefined;
  check("根节点挂 Login 组件", compIdx !== undefined, "根节点组件里没有压缩 uuid 匹配的 Login 脚本");
  if (compIdx !== undefined) {
    for (const problem of structureFailures(prefabObjs, compIdx)) check("LoginView 接线", false, problem);
  }

  console.log("== B. Login.scene ==");
  const sceneObjs = readJson("assets/scenes/Login.scene");
  const canvas = sceneObjs.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
  check("场景有 Canvas", !!canvas);
  // hero-bg：背景普通节点带 Sprite，贴图 = 登录底图（uuid 现读 meta，不抄第二份）
  const heroBgId = (canvas._children ?? []).find((ref) => sceneObjs[ref.__id__]?._name === "hero-bg");
  check("Canvas 下有 hero-bg", heroBgId !== undefined);
  if (heroBgId !== undefined) {
    const heroSprite = (sceneObjs[heroBgId.__id__]._components ?? []).map((r) => sceneObjs[r.__id__]).find((c) => c?.__type__ === "cc.Sprite");
    check("hero-bg 挂 Sprite", !!heroSprite);
    const bgMeta = fs.existsSync(path.join(PROJECT_ROOT, "assets/resources/ui/login/hero-bg.jpg.meta"))
      ? readJson("assets/resources/ui/login/hero-bg.jpg.meta")
      : readJson("assets/resources/ui/login/hero-bg.png.meta");
    check(
      "hero-bg 贴登录底图",
      heroSprite?._spriteFrame?.__uuid__ === `${bgMeta.uuid}@f9941`,
      heroSprite?._spriteFrame?.__uuid__,
    );
  }
  // LoginView 实例：占位节点 PrefabInfo.asset 指向 prefab meta uuid
  const stubRef = (canvas._children ?? []).find((ref) => {
    const node = sceneObjs[ref.__id__];
    return node?._prefab && sceneObjs[node._prefab.__id__]?.instance;
  });
  check("Canvas 下有 LoginView 实例", stubRef !== undefined);
  if (stubRef !== undefined) {
    const stub = sceneObjs[stubRef.__id__];
    const info = sceneObjs[stub._prefab.__id__];
    check("实例指向 LoginView.prefab", info.asset?.__uuid__ === prefabMeta.uuid, info.asset?.__uuid__);
    // Canvas 上不再挂 Login 组件（界面归 prefab，代码只剩 prefab 根上那一份）
    const canvasLogin = (canvas._components ?? []).some((r) => sceneObjs[r.__id__]?.__type__ === LOGIN_TYPE);
    check("Canvas 不再挂 Login 组件", !canvasLogin, "Login 组件还留在场景 Canvas 上 = 代码拼装回潮");
  }

  console.log("== C. Login.ts 纯逻辑 ==");
  const loginTs = read("assets/ui/Login.ts");
  for (const key of LOGIN_REF_FIELDS) {
    check(`Login.ts 声明 @property ${key}`, loginTs.includes(key), "prefab 接了线但代码没这个字段 = 编辑器里丢引用");
  }
  const forbidden = [
    [/new\s+Node\s*\(/, "new Node"],
    [/(?<![A-Za-z])UiHelper\.create/, "UiHelper.create*"],
    [/addComponent\(\s*Graphics\s*\)/, "addComponent(Graphics)"],
  ];
  for (const [pattern, label] of forbidden) {
    check(`Login.ts 不含 ${label}`, !pattern.test(loginTs));
  }

  console.log("== D. 反证 ==");
  // 对「删掉一个字段的 prefab」跑同一份断言，必须红 —— 断言不是摆设
  if (compIdx !== undefined) {
    const tampered = JSON.parse(JSON.stringify(prefabObjs.map((o) => (o ? { ...o } : o))));
    delete tampered[compIdx].eyeIconNode;
    const problems = structureFailures(tampered, compIdx);
    check("反证：删掉 eyeIconNode 必须报错", problems.some((p) => p.includes("eyeIconNode")), "断言没抓住 = 结构断言失效");
    const tamperedFlag = JSON.parse(JSON.stringify(prefabObjs.map((o) => (o ? { ...o } : o))));
    // 密码框掩码被编辑器改掉也必须抓到（丢掩码 = 密码明文）
    const pwdId = prefabObjs.findIndex((o) => o?.__type__ === "cc.Node" && o._name === "login_field_password_input");
    const pwdComp = (tamperedFlag[pwdId]._components ?? []).map((r) => tamperedFlag[r.__id__]).find((c) => c?.__type__ === "cc.EditBox");
    pwdComp._inputFlag = 5;
    const problemsFlag = structureFailures(tamperedFlag, compIdx);
    check("反证：密码框丢掩码必须报错", problemsFlag.some((p) => p.includes("_inputFlag")), "断言没抓住 = 掩码断言失效");
  }

  if (failures > 0) {
    console.error(`\n[test-login-scene-prefab] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\n登录页整版静态化：结构 / 场景实例 / 纯逻辑 / 反证 全部通过");
} catch (error) {
  console.error("[test-login-scene-prefab] 用例执行失败：", error.message);
  process.exit(1);
}
