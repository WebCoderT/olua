#!/usr/bin/env node
/**
 * 登录界面场景化单测（#1815 / #1819）
 *
 * 背景：登录界面从「Login.ts 运行时拼装」到「LoginView.prefab + 场景挂实例」（#1815），
 * 再到「直接建进 Login.scene + 输入框抽 lib/InputField.prefab」（#1819 用户口径：
 * 打开场景即所见即所得，能拆的都拆）。这条链路哪里断了都表现为「登录页空白 /
 * 组件引用悬空 / 输入框显示 Label / 输入框丢掩码」，所以结构要盯死。
 *
 * 盯的不变量（只校验结构与字段名，**不锁**颜色 / 字号 / 位置精确值：外观归场景 / prefab，
 * 编辑器里随便改）：
 * · lib/InputField.prefab：根挂 cc.EditBox，_textLabel / _placeholderLabel 指向引擎约定
 *   名字的 TEXT_LABEL / PLACEHOLDER_LABEL 子节点（引擎 _updateTextLabel 按
 *   getChildByName 复用 —— 名字错一个字母就回退成懒建默认 "Label"，#1819 用户实测）；
 *   占位文案与 label 的 _string 序列化在位；plate 是 GlassPanel 嵌套实例。
 * · Login.scene：Canvas 下 = 相机 + hero-bg（贴登录底图）+ login_ui 树；Login 组件挂
 *   login_ui 树根，23 个引用字段全接线且引用落点都是真节点；树内恰 2 枚 InputField
 *   实例（账号 / 密码），掩码差异走实例 override；场景里全部 PrefabInstance 的
 *   override 引用都指向 CCPropertyOverrideInfo（守搬树引用基 -1 的坑）；Scene._prefab
 *   登记实例根；场景无孤儿对象。
 * · Login.ts 纯逻辑：没有 new Node / UiHelper.create* / addComponent(Graphics)，
 *   Web 端编辑期 Label 常显双保险显式接线（不接 = 打字看不见）。
 * · 反证：对改坏的场景 / prefab 副本跑同一份断言，必须红 —— 断言真有牙齿。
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
  "bottombarLinkNodes",
];

/**
 * Login 组件接线断言本体（返回问题列表）。单独抽出来是为了反证 ——
 * 对改坏的场景副本跑同一份断言，必须能报出错。
 */
function loginCompFailures(objs, compId) {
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
  return problems;
}

/** InputField.prefab 结构断言本体（返回问题列表；反证同款复用） */
function inputFieldFailures(objs) {
  const problems = [];
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) return ["InputField.prefab 找不到无父根节点"];
  if (objs[rootIdx]._name !== "InputField") problems.push(`根节点名应为 InputField，实际 ${objs[rootIdx]._name}`);
  // #1826 结构：EditBox 挂 edit 子节点（图标槽让位 = 缩 edit 区），InputField.ts 组件挂根
  const children = (objs[rootIdx]._children ?? []).map((r) => ({ id: r.__id__, node: objs[r.__id__] }));
  const editNode = children.find((c) => c.node?._name === "edit");
  if (!editNode) return ["InputField 缺 edit 子节点（EditBox 必须挂它，引擎按它尺寸摆 label）"];
  const compRef = (editNode.node._components ?? []).find((r) => objs[r.__id__]?.__type__ === "cc.EditBox");
  if (!compRef) return ["edit 子节点没挂 cc.EditBox"];
  const editBox = objs[compRef.__id__];
  // 引擎约定：_textLabel / _placeholderLabel 必须指向 TEXT_LABEL / PLACEHOLDER_LABEL
  // 名字的子节点上的 Label —— 名字错 = 引擎懒建默认 "Label"（#1819 用户实测）
  for (const [field, nodeName] of [
    ["_textLabel", "TEXT_LABEL"],
    ["_placeholderLabel", "PLACEHOLDER_LABEL"],
  ]) {
    const labelRef = editBox[field];
    const label = labelRef ? objs[labelRef.__id__] : null;
    if (!label || label.__type__ !== "cc.Label") {
      problems.push(`EditBox.${field} 没指向 cc.Label`);
      continue;
    }
    const host = objs[label.node.__id__];
    if (host?._name !== nodeName) {
      problems.push(`${field} 的宿主节点名应为 ${nodeName}（引擎按名字复用），实际 ${host?._name}`);
    }
    // anchor 必须 (0,1) 左上：运行时 _updateLabelPosition 把节点摆到盒子左上角靠左上锚点
    // 铺开；(0.5,0.5) 会让文字中心落到字段左缘外（#1819 二次实测错位）
    const utRef = (host._components ?? []).find((r) => objs[r.__id__]?.__type__ === "cc.UITransform");
    const anchor = utRef ? objs[utRef.__id__]._anchorPoint : null;
    if (!anchor || anchor.x !== 0 || anchor.y !== 1) {
      problems.push(`${nodeName} 的 anchor 不是 (0,1) 左上 —— 运行时 _updateLabelPosition 按左上锚点摆位，anchor 错 = 文字错位`);
    }
  }
  // maxLength 不能是 0：引擎 set string 里 `_maxLength >= 0` 就截断，0 = 最多 0 个字符 =
  // 任何输入被清空（#1819 二次实测）；不限制要用 -1
  if (editBox._maxLength === 0) {
    problems.push("EditBox._maxLength 是 0 —— 引擎语义是「最多 0 个字符」，输入即清空；不限制要 -1");
  }
  // 占位文案与字号序列化在位（编辑器所见 = 运行时所得）
  if (typeof editBox._placeholder !== "string" || editBox._placeholder.length === 0) {
    problems.push("EditBox._placeholder 没有序列化占位文案");
  }
  if (editBox._inputMode !== 6) problems.push(`EditBox._inputMode 不是 SINGLE_LINE(6)，实际 ${editBox._inputMode}`);
  const phRef = editBox._placeholderLabel;
  const phLabel = phRef ? objs[phRef.__id__] : null;
  if (phLabel && phLabel._string !== editBox._placeholder) {
    problems.push("PLACEHOLDER_LABEL._string 与 EditBox._placeholder 不一致 —— 编辑器显示与运行时占位会分叉");
  }
  // 字体：烘焙 TTFFont（不是系统字体回退）
  const textRef = editBox._textLabel;
  const textLabel = textRef ? objs[textRef.__id__] : null;
  if (textLabel?._isSystemFontUsed !== false || !textLabel?._font?.__uuid__) {
    problems.push("TEXT_LABEL 没有烘项目字体（_isSystemFontUsed=false + _font uuid）");
  }
  // plate 是**内联**的 GlassPanel 组件载体（不是 GlassPanel 实例）
  //
  // 曾经做成嵌套实例，结果宿主对它的尺寸 override 落在「实例里套实例」的内部组件上：
  // 引擎展开本件时 GlassPanel 还没展开、targetMap 里查不到它的 UITransform，override 被
  // 静默跳过 —— 输入框改成非缺省尺寸就成「框里还有一层框」（13 页 460×32 踩的坑）。
  const plateNode = objs[rootIdx]._children?.map((r) => objs[r.__id__]).find((n) => n?._name === "plate");
  if (!plateNode) problems.push("缺 plate 子节点");
  else {
    if (plateNode._prefab && objs[plateNode._prefab.__id__]?.instance) {
      problems.push("plate 又变回实例了 —— 底板必须内联（实例内部组件的 override 命中不了）");
    }
    if (!(plateNode._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.Graphics")) {
      problems.push("plate 没挂 cc.Graphics（GlassPanel 组件的绘制载体）");
    }
  }
  // #1826：prefix/suffix 图标槽（内联 cc.Sprite，缺省隐藏）+ InputField.ts 组件挂根接线
  for (const slotName of ["prefix_icon", "suffix_icon"]) {
    const slot = children.find((c) => c.node?._name === slotName);
    if (!slot) {
      problems.push(`缺 ${slotName} 图标槽（Web UI 库式封装，图标是组件内置槽位）`);
      continue;
    }
    if (slot.node._active !== false) problems.push(`${slotName} 缺省应为隐藏（_active=false），图标由消费方 override/运行时给`);
    const spriteRef = (slot.node._components ?? []).find((r) => objs[r.__id__]?.__type__ === "cc.Sprite");
    if (!spriteRef) problems.push(`${slotName} 没挂 cc.Sprite`);
    else if (objs[spriteRef.__id__]._sizeMode !== 0) problems.push(`${slotName} 的 Sprite _sizeMode 不是 CUSTOM(0) —— AUTO 会跟随 frame 尺寸撑变形`);
  }
  // InputField.ts 组件挂根：editNode / prefixIconNode / suffixIconNode 引用有效
  const scriptTypeOf = objs[rootIdx]._components ?? [];
  const fieldComp = scriptTypeOf.map((r) => objs[r.__id__]).find((c) => c && c.editNode !== undefined);
  if (!fieldComp) problems.push("根节点没挂 InputField.ts 组件（editNode/prefixIconNode/suffixIconNode 引用载体）");
  else {
    const editTarget = objs[fieldComp.editNode?.__id__];
    if (editTarget?._name !== "edit") problems.push("InputField 组件 editNode 没指向 edit 子节点");
    for (const [k, name] of [["prefixIconNode", "prefix_icon"], ["suffixIconNode", "suffix_icon"]]) {
      const t = objs[fieldComp[k]?.__id__];
      if (t?._name !== name) problems.push(`InputField 组件 ${k} 没指向 ${name} 槽节点`);
    }
    if (fieldComp.prefixWidth !== 40 || fieldComp.suffixWidth !== 40) {
      problems.push("InputField 组件让位宽 prefixWidth/suffixWidth 应为 40（与场景 override 的 edit 让位口径一致）");
    }
  }
  return problems;
}

try {
  const loginScriptMeta = readJson("assets/ui/Login.ts.meta");
  const LOGIN_TYPE = compressUuid(loginScriptMeta.uuid);
  const inputFieldMeta = readJson("assets/ui/prefabs/lib/InputField.prefab.meta");

  console.log("== A. lib/InputField.prefab 结构 ==");
  const inputFieldObjs = flattenText(read("assets/ui/prefabs/lib/InputField.prefab"));
  const inputFieldProblems = inputFieldFailures(inputFieldObjs);
  for (const problem of inputFieldProblems) check("InputField 结构", false, problem);

  console.log("== B. Login.scene ==");
  const sceneObjs = readJson("assets/scenes/Login.scene");
  const canvas = sceneObjs.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
  check("场景有 Canvas", !!canvas);
  // hero-bg：背景普通节点带 Sprite，贴图 = 登录底图（uuid 现读 meta，不抄第二份）
  const heroBgRef = (canvas._children ?? []).find((ref) => sceneObjs[ref.__id__]?._name === "hero-bg");
  check("Canvas 下有 hero-bg", heroBgRef !== undefined);
  if (heroBgRef !== undefined) {
    const heroSprite = (sceneObjs[heroBgRef.__id__]._components ?? []).map((r) => sceneObjs[r.__id__]).find((c) => c?.__type__ === "cc.Sprite");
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
  // login_ui 树根：挂 Login 组件
  const treeRootRef = (canvas._children ?? []).find((ref) => sceneObjs[ref.__id__]?._name === "login_ui");
  check("Canvas 下有 login_ui 树", treeRootRef !== undefined);
  let compIdx;
  if (treeRootRef !== undefined) {
    const root = sceneObjs[treeRootRef.__id__];
    const compRef = (root._components ?? []).find((r) => sceneObjs[r.__id__]?.__type__ === LOGIN_TYPE);
    compIdx = compRef ? compRef.__id__ : undefined;
    check("login_ui 树根挂 Login 组件", compIdx !== undefined, "树根组件里没有压缩 uuid 匹配的 Login 脚本");
    const canvasLogin = (canvas._components ?? []).some((r) => sceneObjs[r.__id__]?.__type__ === LOGIN_TYPE);
    check("Canvas 不挂 Login 组件（逻辑归树根一份）", !canvasLogin);
  }
  if (compIdx !== undefined) {
    for (const problem of loginCompFailures(sceneObjs, compIdx)) check("Login 接线", false, problem);
  }
  // 输入框 = InputField 实例：accountInputNode / passwordInputNode 是指向 InputField.prefab
  // 的嵌套实例占位节点，掩码差异走实例 override（_inputFlag 账号 5 / 密码 0）
  if (compIdx !== undefined) {
    const loginComp = sceneObjs[compIdx];
    const expect = [
      ["accountInputNode", 5],
      ["passwordInputNode", 0],
    ];
    for (const [key, flag] of expect) {
      const stubRef = loginComp[key];
      const stub = stubRef ? sceneObjs[stubRef.__id__] : null;
      const info = stub?._prefab ? sceneObjs[stub._prefab.__id__] : null;
      const inst = info?.instance ? sceneObjs[info.instance.__id__] : null;
      if (!inst) {
        check(`${key} 是 InputField 实例`, false, "节点没有挂 PrefabInstance —— 输入框不再是 lib 基础件实例");
        continue;
      }
      check(`${key} 指向 InputField.prefab`, info.asset?.__uuid__ === inputFieldMeta.uuid, info.asset?.__uuid__);
      // override：掩码序列化在位 + 占位文案与 label 显示同源（编辑器所见 = 运行时所得）
      const overrides = (inst.propertyOverrides ?? []).map((r) => sceneObjs[r.__id__]);
      const flagOv = overrides.find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_inputFlag"]));
      check(`${key} 有 _inputFlag override`, !!flagOv);
      check(`${key} 掩码 = ${flag}`, flagOv?.value === flag, `实际 ${flagOv?.value}`);
      const phOv = overrides.find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_placeholder"]));
      const labelOv = overrides.find((o) => Array.isArray(o.propertyPath) && o.propertyPath[0] === "_string");
      check(`${key} 占位文案 override 与 PLACEHOLDER_LABEL._string 同源`, !!phOv && !!labelOv && phOv.value === labelOv.value);
    }
  }
  // 场景全部 PrefabInstance 的 override 引用都指向 CCPropertyOverrideInfo
  //（守搬树引用基 -1：偏移错 1 时 override 会指到 TargetInfo / 邻居节点，编辑器静默忽略）
  {
    let bad = 0;
    for (const inst of sceneObjs) {
      if (inst?.__type__ !== "cc.PrefabInstance") continue;
      for (const ref of inst.propertyOverrides ?? []) {
        if (sceneObjs[ref.__id__]?.__type__ !== "CCPropertyOverrideInfo") bad += 1;
      }
    }
    check("场景 override 引用全部有效", bad === 0, `${bad} 条 override 没指向 CCPropertyOverrideInfo（搬树引用基错了）`);
  }
  // Scene._prefab 登记实例根；场景无孤儿（全部对象都在 Canvas 子树闭包里）
  {
    const sceneRoot = sceneObjs[1];
    const info = sceneRoot?._prefab ? sceneObjs[sceneRoot._prefab.__id__] : null;
    const roots = (info?.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__);
    check("Scene._prefab 登记实例根", roots.length > 0);
    for (const id of roots) {
      const node = sceneObjs[id];
      const nodeInfo = node?._prefab ? sceneObjs[node._prefab.__id__] : null;
      check(`实例根 #${id} 有 PrefabInfo.instance`, !!nodeInfo?.instance);
    }
    // 闭包可达性：从 Scene root 出发能走到所有对象（孤儿 = 编辑器里看不见的对象）
    const reachable = new Set();
    const collect = (startId) => {
      const queue = [startId];
      while (queue.length) {
        const id = queue.pop();
        if (reachable.has(id) || !sceneObjs[id]) continue;
        reachable.add(id);
        const walk = (v) => {
          if (Array.isArray(v)) return v.forEach(walk);
          if (v && typeof v === "object") {
            if (Number.isInteger(v.__id__)) queue.push(v.__id__);
            else for (const [k, val] of Object.entries(v)) if (k !== "_parent") walk(val);
          }
        };
        for (const [k, val] of Object.entries(sceneObjs[id])) if (k !== "_parent") walk(val);
      }
    };
    collect(1); // Scene root：children = Canvas + SceneGlobals，引用闭包覆盖场景全部合法对象
    const orphans = [];
    sceneObjs.forEach((o, i) => {
      if (o && i > 1 && !reachable.has(i)) orphans.push(i);
    });
    check("场景无孤儿对象", orphans.length === 0, `孤儿 id：${orphans.slice(0, 6).join(",")}`);
  }

  console.log("== C. Login.ts 纯逻辑 ==");
  const loginTs = read("assets/ui/Login.ts");
  for (const key of LOGIN_REF_FIELDS) {
    check(`Login.ts 声明 @property ${key}`, loginTs.includes(key), "场景接了线但代码没这个字段 = 编辑器里丢引用");
  }
  const forbidden = [
    [/new\s+Node\s*\(/, "new Node"],
    [/(?<![A-Za-z])UiHelper\.create/, "UiHelper.create*"],
    [/addComponent\(\s*Graphics\s*\)/, "addComponent(Graphics)"],
  ];
  for (const [pattern, label] of forbidden) {
    check(`Login.ts 不含 ${label}`, !pattern.test(loginTs));
  }
  // Web 端编辑期 Label 常显双保险（不接 = 打字看不见，#1819 用户实测「无法输入」）
  check("Login.ts 接了 keepLabelVisibleWhileEditing 双保险", /keepLabelVisibleWhileEditing\s*\(/.test(loginTs));

  console.log("== D. 反证 ==");
  // 对改坏的副本跑同一份断言，必须红 —— 断言不是摆设
  {
    const tamperedInput = JSON.parse(JSON.stringify(inputFieldObjs.map((o) => (o ? { ...o } : o))));
    const rootIdx = tamperedInput.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const editNode = (tamperedInput[rootIdx]._children ?? []).map((r) => tamperedInput[r.__id__]).find((n) => n?._name === "edit");
    const compRef = (editNode?._components ?? []).find((r) => tamperedInput[r.__id__]?.__type__ === "cc.EditBox");
    delete tamperedInput[compRef.__id__]._textLabel;
    check("反证：InputField 丢 _textLabel 必须报错", inputFieldFailures(tamperedInput).some((p) => p.includes("_textLabel")), "断言没抓住 = InputField 结构断言失效");
    const renamed = JSON.parse(JSON.stringify(inputFieldObjs.map((o) => (o ? { ...o } : o))));
    const renamedText = renamed.find((o) => o?.__type__ === "cc.Node" && o._name === "TEXT_LABEL");
    renamedText._name = "TextLabel";
    check("反证：TEXT_LABEL 改名必须报错（引擎按名复用）", inputFieldFailures(renamed).some((p) => p.includes("TEXT_LABEL")), "断言没抓住 = 名字约定断言失效");
  }
  if (compIdx !== undefined) {
    const tampered = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
    delete tampered[compIdx].registerNode;
    check("反证：删掉 registerNode 必须报错", loginCompFailures(tampered, compIdx).some((p) => p.includes("registerNode")), "断言没抓住 = 接线断言失效");
  }

  if (failures > 0) {
    console.error(`\n[test-login-scene-prefab] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\n登录界面场景化：InputField / 场景结构 / 纯逻辑 / 反证 全部通过");
} catch (error) {
  console.error("[test-login-scene-prefab] 用例执行失败：", error.message);
  process.exit(1);
}
