#!/usr/bin/env node
/**
 * 选角界面场景化单测（选角版 gen-role-selector-scene / 纯逻辑化 RoleSelector 同款守点）
 *
 * 背景：选角主界面从「RoleSelector.ts 运行时拼装」搬到「静态件直接建进
 * RoleSelector.scene」（登录页 #1815/#1819 同款做法）：打开场景即所见即所得，
 * 几何 / 配色 / 文案全部来自 configs（生成器现编，不抄数值）。这条链路哪里断了
 * 都表现为「选角页空白 / 组件引用悬空 / 卡片网格不排布 / 空状态首帧闪现」，结构要盯死。
 *
 * 盯的不变量（只校验结构与字段名，**不锁**颜色 / 字号 / 位置精确值：外观归场景，编辑器里随便改）：
 * · RoleSelector.scene：Canvas 下 = 相机 + role_selector_bg（贴选角底图，cover 尺寸盖满屏幕）
 *   + role_selector_ui 树；RoleSelector 组件挂树根，全部引用字段接线且落点是真节点；
 *   文字引用落点带 cc.Label、按钮引用落点是 ToneButton 实例；空状态与脚下名牌序列化为隐藏
 *   （首帧不闪）；滚动区是 lib/ScrollArea 实例且网格 Layout 口径（GRID / CONTAINER /
 *   横向起始轴 / padding / 间距）烘在实例 override 里。
 * · RoleSelector.ts：@property 字段与场景接线一一对应；运行时拼装方法（createMainView /
 *   buildTopbar / buildFooter / buildHero / buildStageChar / buildRoster）必须已删 ——
 *   静态几何只归场景；滚动几何（createScrollView / Layout.Type.GRID）不许回流；
 *   confirmDialogPrefab 注入链路在位（删角色确认不能不出来）。
 * · 场景全部 PrefabInstance 的 override 引用都指向 CCPropertyOverrideInfo（守搬树引用基
 *   -1 的坑）；Scene._prefab 登记实例根；场景无孤儿对象。
 * · 反证：对改坏的场景副本跑同一份断言，必须红 —— 断言真有牙齿。
 *
 * 用法：node client/tools/test-role-selector-scene.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 组件脚本在场景里存的是压缩 uuid（Cocos scriptType 序列化形态） */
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

/** 读 asset meta 的 uuid（文字落点断言要用） */
const readJsonMeta = (rel) => readJson(rel).uuid;

/** RoleSelector 组件引用字段（生成器 b.custom 的键；少一个 = 运行时那个功能悄悄断线） */
const ROLE_REF_FIELDS = [
  "whoLabelNode",
  "logoutButtonNode",
  "heroNameNode",
  "heroSubNode",
  "chipsNode",
  "beginGameButtonNode",
  "backToLoginButtonNode",
  "stageCharNode",
  "stagePlateNode",
  "stagePlateNameNode",
  "stagePlateLevelNode",
  "rosterCountNode",
  "manageButtonNode",
  "roleScrollViewNode",
  "createRoleButtonNode",
  "rosterEmptyNode",
  "emptyCreateButtonNode",
];

/** 这些引用落点必须是「节点上挂 cc.Label」——文案回填的载体 */
const LABEL_FIELDS = ["whoLabelNode", "heroNameNode", "heroSubNode", "rosterCountNode", "stagePlateNameNode", "stagePlateLevelNode"];

/** 这些引用落点必须是 ToneButton 实例（外观归 lib，跑偏 = 手拼按钮回流） */
const TONE_BUTTON_FIELDS = ["logoutButtonNode", "backToLoginButtonNode", "beginGameButtonNode", "manageButtonNode", "createRoleButtonNode", "emptyCreateButtonNode"];

/** 实例占位节点的 PrefabInfo（节点 → PrefabInfo → PrefabInstance） */
function instanceInfoOf(objs, node) {
  if (!node?._prefab) return null;
  const info = objs[node._prefab.__id__];
  if (!info?.instance) return null;
  return { info, inst: objs[info.instance.__id__] };
}

/** RoleSelector 组件接线断言本体（返回问题列表；反证同款复用） */
function roleCompFailures(objs, compId, toneButtonUuids, scrollAreaUuid) {
  const problems = [];
  const comp = objs[compId];
  // 引用字段全在且非空
  for (const key of ROLE_REF_FIELDS) {
    if (comp[key] === undefined || comp[key] === null) problems.push(`RoleSelector 组件缺字段 ${key}`);
  }
  // 节点引用必须真指向 cc.Node（指错对象编辑器会 Type Error）
  for (const key of ROLE_REF_FIELDS) {
    const value = comp[key];
    if (!value || Array.isArray(value)) continue;
    const target = objs[value.__id__];
    if (!target || target.__type__ !== "cc.Node") problems.push(`RoleSelector 组件 ${key} 没指向 cc.Node`);
  }
  // confirmDialogPrefab 走 uuid 引用（overlay 测试还盯它 == ConfirmDialog.prefab.meta）
  if (!comp.confirmDialogPrefab?.__uuid__) problems.push("RoleSelector 组件缺 confirmDialogPrefab prefab 引用");
  // 文字引用落点带 cc.Label（直挂）或为 TextLabel 实例（Label 烘在实例本体里，占位节点上没有组件）
  const textLabelUuid = readJsonMeta("assets/ui/prefabs/lib/TextLabel.prefab.meta");
  for (const key of LABEL_FIELDS) {
    const node = comp[key] ? objs[comp[key].__id__] : null;
    const direct = node && (node._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.Label");
    const inst = instanceInfoOf(objs, node);
    const viaLib = inst && inst.info.asset?.__uuid__ === textLabelUuid;
    if (!direct && !viaLib) problems.push(`RoleSelector 组件 ${key} 落点既没有 cc.Label 也不是 TextLabel 实例`);
  }
  // 按钮引用落点是 ToneButton 实例
  for (const key of TONE_BUTTON_FIELDS) {
    const node = comp[key] ? objs[comp[key].__id__] : null;
    const inst = instanceInfoOf(objs, node);
    if (!inst) {
      problems.push(`RoleSelector 组件 ${key} 不是 lib 基础件实例（没有 PrefabInstance）`);
      continue;
    }
    if (!toneButtonUuids.has(inst.info.asset?.__uuid__)) problems.push(`RoleSelector 组件 ${key} 没指向档位按钮 prefab`);
  }
  // 滚动区 = lib/ScrollArea 实例 + 网格 Layout 口径烘在 override 里
  const scrollNode = comp.roleScrollViewNode ? objs[comp.roleScrollViewNode.__id__] : null;
  const scrollInst = instanceInfoOf(objs, scrollNode);
  if (!scrollInst) {
    problems.push("roleScrollViewNode 不是 lib/ScrollArea 实例");
  } else {
    if (scrollInst.info.asset?.__uuid__ !== scrollAreaUuid) problems.push("roleScrollViewNode 没指向 ScrollArea.prefab");
    const layoutValues = {};
    for (const ref of scrollInst.inst.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      const path = ov?.propertyPath;
      if (Array.isArray(path) && typeof path[0] === "string" && path[0].startsWith("_")) {
        layoutValues[path[0]] = ov.value;
      }
    }
    // 网格排布口径（引擎枚举现查：GRID=3 / CONTAINER=1 / HORIZONTAL=0 / TOP_TO_BOTTOM=1 / LEFT_TO_RIGHT=0）；
    // 缺任何一条 = 卡片不排两列 / 上下不滚 / 首行边框压裁剪线
    for (const [key, value] of [
      ["_layoutType", 3],
      ["_resizeMode", 1],
      ["_startAxis", 0],
      ["_verticalDirection", 1],
      ["_horizontalDirection", 0],
    ]) {
      if (layoutValues[key] !== value) problems.push(`ScrollArea 网格 override 缺 ${key}=${value}（实际 ${layoutValues[key]}）`);
    }
    for (const key of ["_paddingLeft", "_paddingRight", "_paddingTop", "_paddingBottom", "_spacingX", "_spacingY"]) {
      if (layoutValues[key] === undefined) problems.push(`ScrollArea 网格 override 缺 ${key}（padding 0 = 首行边框被裁剪线整条裁掉）`);
    }
  }
  // 开关件缺省隐藏（首帧不闪）
  for (const key of ["rosterEmptyNode", "stagePlateNode"]) {
    const node = comp[key] ? objs[comp[key].__id__] : null;
    if (node && node._active !== false) problems.push(`${key} 缺省应为隐藏（_active=false）—— 运行时首帧会闪`);
  }
  // chips / 立绘容器存在（动态内容的静态容器）
  for (const key of ["chipsNode", "stageCharNode"]) {
    const node = comp[key] ? objs[comp[key].__id__] : null;
    if (!node) problems.push(`RoleSelector 组件缺 ${key} 容器`);
  }
  return problems;
}

try {
  const roleScriptMeta = readJson("assets/ui/RoleSelector.ts.meta");
  const ROLE_TYPE = compressUuid(roleScriptMeta.uuid);
  const toneButtonUuids = new Set([readJson("assets/ui/prefabs/lib/PrimaryButton.prefab.meta").uuid]);
  const scrollAreaUuid = readJson("assets/ui/prefabs/lib/ScrollArea.prefab.meta").uuid;
  const confirmUuid = readJson("assets/ui/prefabs/dialogs/ConfirmDialog.prefab.meta").uuid;

  console.log("== A. RoleSelector.scene 结构 ==");
  const sceneObjs = readJson("assets/scenes/RoleSelector.scene");
  const canvas = sceneObjs.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
  check("场景有 Canvas", !!canvas);
  // 背景：普通节点带 Sprite，贴选角底图（uuid 现读 meta，不抄第二份），cover 尺寸盖满屏幕
  const bgRef = (canvas?._children ?? []).find((ref) => sceneObjs[ref.__id__]?._name === "role_selector_bg");
  check("Canvas 下有 role_selector_bg", bgRef !== undefined);
  if (bgRef !== undefined) {
    const bgSprite = (sceneObjs[bgRef.__id__]._components ?? []).map((r) => sceneObjs[r.__id__]).find((c) => c?.__type__ === "cc.Sprite");
    check("role_selector_bg 挂 Sprite", !!bgSprite);
    const bgMeta = fs.existsSync(path.join(PROJECT_ROOT, "assets/resources/ui/login/hero-bg.jpg.meta"))
      ? readJson("assets/resources/ui/login/hero-bg.jpg.meta")
      : readJson("assets/resources/ui/login/hero-bg.png.meta");
    check("role_selector_bg 贴选角底图", bgSprite?._spriteFrame?.__uuid__ === `${bgMeta.uuid}@f9941`, bgSprite?._spriteFrame?.__uuid__);
    const bgUt = (sceneObjs[bgRef.__id__]._components ?? []).map((r) => sceneObjs[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
    check("背景 cover 尺寸盖满屏幕（不锁精确值）", !!bgUt && bgUt._contentSize.width >= 1920 && bgUt._contentSize.height >= 1080, JSON.stringify(bgUt?._contentSize));
  }
  // 树根：挂 RoleSelector 组件
  const treeRootRef = (canvas?._children ?? []).find((ref) => sceneObjs[ref.__id__]?._name === "role_selector_ui");
  check("Canvas 下有 role_selector_ui 树", treeRootRef !== undefined);
  let compIdx;
  if (treeRootRef !== undefined) {
    const treeRoot = sceneObjs[treeRootRef.__id__];
    const compRef = (treeRoot._components ?? []).find((r) => sceneObjs[r.__id__]?.__type__ === ROLE_TYPE);
    compIdx = compRef ? compRef.__id__ : undefined;
    check("role_selector_ui 树根挂 RoleSelector 组件", compIdx !== undefined, "树根组件里没有压缩 uuid 匹配的 RoleSelector 脚本");
    const canvasRole = (canvas._components ?? []).some((r) => sceneObjs[r.__id__]?.__type__ === ROLE_TYPE);
    check("Canvas 不挂 RoleSelector 组件（逻辑归树根一份）", !canvasRole);
    // 组件的 confirmDialogPrefab 与通用确认框 prefab 同源
    if (compIdx !== undefined) {
      check("confirmDialogPrefab 绑通用确认框", sceneObjs[compIdx].confirmDialogPrefab?.__uuid__ === confirmUuid);
    }
  }
  if (compIdx !== undefined) {
    console.log("== B. RoleSelector 组件接线 ==");
    for (const problem of roleCompFailures(sceneObjs, compIdx, toneButtonUuids, scrollAreaUuid)) check("RoleSelector 接线", false, problem);
  }
  // 场景全部 PrefabInstance 的 override 引用都指向 CCPropertyOverrideInfo
  //（守搬树引用基 -1：偏移错 1 时 override 会指到 TargetInfo / 邻居节点，编辑器静默忽略）
  console.log("== C. 场景完整性 ==");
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
  // Scene._prefab 登记实例根；场景无孤儿（全部对象都在 Scene root 子树闭包里）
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

  console.log("== D. RoleSelector.ts 纯逻辑 ==");
  const roleTs = read("assets/ui/RoleSelector.ts");
  for (const key of ROLE_REF_FIELDS) {
    check(`RoleSelector.ts 声明 @property ${key}`, roleTs.includes(key), "场景接了线但代码没这个字段 = 编辑器里丢引用");
  }
  // confirmDialogPrefab 注入链路（overlay 测试也盯，这里守格式别被顺手改掉）
  check("confirmDialogPrefab @property（Prefab 类型）", /@property\(\{ type: Prefab \}\)\s*\n\s*confirmDialogPrefab/.test(roleTs));
  check("start 注入 ConfirmDialogBody", /ConfirmDialogBody\.setPrefab\(this\.confirmDialogPrefab\)/.test(roleTs));
  // 运行时拼装方法必须已删：静态几何只归场景
  for (const method of ["createMainView", "buildTopbar", "buildFooter", "buildHero", "buildStageChar", "buildRoster", "createStage"]) {
    check(`RoleSelector.ts 不再有 ${method}`, !new RegExp(`${method}\\s*\\(`).test(roleTs), "静态件拼装回流 = 场景与代码两份来源");
  }
  // 滚动几何不许回流（网格口径烘在场景实例 override 里）
  check("RoleSelector.ts 不再 createScrollView", !/createScrollView/.test(roleTs));
  check("RoleSelector.ts 不再改 Layout.Type.GRID", !/Layout\.Type\.GRID|Layout\.ResizeMode\.CONTAINER/.test(roleTs));
  check("RoleSelector.ts 接线入口 bindStaticView 在位", /bindStaticView\s*\(/.test(roleTs));

  console.log("== E. 反证 ==");
  if (compIdx !== undefined) {
    const tampered = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
    delete tampered[compIdx].whoLabelNode;
    check("反证：删掉 whoLabelNode 必须报错", roleCompFailures(tampered, compIdx, toneButtonUuids, scrollAreaUuid).some((p) => p.includes("whoLabelNode")), "断言没抓住 = 接线断言失效");
    const gridTampered = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
    for (const inst of gridTampered) {
      if (inst?.__type__ !== "cc.PrefabInstance") continue;
      for (const ref of inst.propertyOverrides ?? []) {
        const ov = gridTampered[ref.__id__];
        if (Array.isArray(ov?.propertyPath) && ov.propertyPath[0] === "_layoutType") ov.value = 0;
      }
    }
    check("反证：网格 _layoutType 改坏必须报错", roleCompFailures(gridTampered, compIdx, toneButtonUuids, scrollAreaUuid).some((p) => p.includes("_layoutType")), "断言没抓住 = 网格断言失效");
    const activeTampered = JSON.parse(JSON.stringify(sceneObjs.map((o) => (o ? { ...o } : o))));
    const emptyNode = activeTampered.find((o) => o?.__type__ === "cc.Node" && o._name === "role_roster_empty");
    if (emptyNode) {
      emptyNode._active = true;
      check("反证：空状态改成显示必须报错", roleCompFailures(activeTampered, compIdx, toneButtonUuids, scrollAreaUuid).some((p) => p.includes("rosterEmptyNode")), "断言没抓住 = 首帧闪现断言失效");
    }
  }

  if (failures > 0) {
    console.error(`\n[test-role-selector-scene] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\n选角界面场景化：场景结构 / 组件接线 / 纯逻辑 / 反证 全部通过");
} catch (error) {
  console.error("[test-role-selector-scene] 用例执行失败：", error.message);
  process.exit(1);
}
