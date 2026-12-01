#!/usr/bin/env node
/**
 * 悬停详情弹窗摆位的守点（#1746）
 *
 * 现场：左上角状态图标的那个悬停提示，文字整体比底板低了半个面板高 —— 面板 80 高，文字往下跑 40。
 *
 * 根因是 `HoverTipDialog.placeByAnchor` 拿**根节点锚点**当「往上长 / 往下长」的开关：
 * 摆下方时 `setAnchorPoint(0.5, 1)`、摆上方时 `(0.5, 0)`。但这个弹窗的两块口径都写死了 0.5/0.5：
 *
 * - 底板 `VectorPlate` 按 `left = -w/2` / `bottom = -h/2` 画，也就是**永远以节点原点为中心**；
 * - 根上的纵向 `Layout`（`ResizeMode.CONTAINER`）按**锚点**算排版框：锚点 Y=1 → `[-h, 0]`。
 *
 * 改锚点只挪了排版框（文字），没挪底板 → 只差半个高度，而且不报任何错。摆在下方以外的分支
 * （底部快捷栏的技能图标走上方的 `(0.5, 0)`）同样偏 50%，只是方向相反。
 *
 * 守三件事：
 * 1. 运行时不许改这个弹窗的锚点 —— 要「长高」就补 `± 高度/2` 到位置里，两侧都要补；
 * 2. 首帧按估算高度摆、Layout 撑开后按真实高度复摆（描述是 RESIZE_HEIGHT，下一帧才定尺）；
 * 3. prefab 根锚点是 0.5/0.5 且底板按中心画 —— 这两条一起构成「锚点必须 0.5」的理由，
 *    哪天底板改成按锚点画，这里会红，提醒重新想一遍。
 *
 * 只守形状与关系，不锁具体像素（图标坐标换一个，断言照样过）。
 * 用法：node client/tools/test-hover-tip-placement.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) {
    failures += 1;
    console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
  }
};

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** meta 里的 uuid → prefab 里脚本组件的 `__type__`（Cocos 的压缩写法） */
function compressUuid(uuid) {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16);
    const b = parseInt(s[i + 1], 16);
    const c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
}
/** 脚本组件在 prefab 里的 `__type__`（从 .meta 的 uuid 反推，别手抄压缩串） */
const scriptType = (metaRel) => compressUuid(JSON.parse(read(`${metaRel}.meta`)).uuid);

/** 按大括号配对切方法体（注释里的同名字样不算） */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  const open = source.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return "";
}

/** 抠出方法体里所有 `y = ...` 赋值（去掉行尾注释，避免注释里的 `height / 2` 蒙混过关） */
function yAssignments(body) {
  return body
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => /^y\s*=/.test(line));
}

/** 摆位里「没补半高」的 y 赋值（非空 = 有问题；抽出来是为了反证能造一份坏源码喂进来） */
function yAssignmentsWithoutHalfHeight(body) {
  return yAssignments(body).filter((line) => !/height\s*\/\s*2/.test(line));
}

function main() {
  //#region 一、运行时：HoverTipDialog 的摆位
  console.log("— 一、运行时摆位（assets/ui/components/dialogs/HoverTipDialog.ts）—");
  const dialog = read("assets/ui/components/dialogs/HoverTipDialog.ts");
  const place = methodBody(dialog, "placeByAnchor(anchor: Node)");
  const apply = methodBody(dialog, "applyPlacement(height: number)");
  const reflow = methodBody(dialog, "reflow()");

  check("placeByAnchor / applyPlacement 都还在（本断言读不到就说明方法被改名了）", !!place && !!apply);

  check(
    "整个文件不再改锚点（底板按中心画、Layout 按锚点排版，动锚点 = 文字偏半个面板高）",
    !/setAnchorPoint/.test(dialog),
    (dialog.match(/.*setAnchorPoint.*/g) || []).join(" | "),
  );

  const yLines = yAssignments(apply);
  check("applyPlacement 有「上方 / 下方 / 都放不下」三条位置分支", yLines.length === 3, String(yLines.length));
  check(
    "每条分支都补了 ±高度/2（少一处就贴边贴错半个面板高）",
    yAssignmentsWithoutHalfHeight(apply).length === 0,
    yAssignmentsWithoutHalfHeight(apply).join(" | "),
  );
  check(
    "「摆下方」是减半高（面板顶边贴图标下沿），不是加",
    yLines.some((line) => /- anchorHalfHeight - anchorGap - height\s*\/\s*2/.test(line)),
    yLines.join(" | "),
  );
  check(
    "「摆上方」是加半高（面板底边贴图标上沿）",
    yLines.some((line) => /\+ anchorHalfHeight \+ anchorGap \+ height\s*\/\s*2/.test(line)),
    yLines.join(" | "),
  );

  check(
    "首帧用估算高度摆（此时 Layout 还没量过，contentSize 仍是 prefab 的占位值）",
    /applyPlacement\(this\.estimatedHeight\)/.test(place),
    place.slice(0, 200),
  );
  check(
    "Layout 撑开后按真实高度复摆（描述是 RESIZE_HEIGHT，下一帧才定尺）",
    /Node\.EventType\.SIZE_CHANGED/.test(place) && /this\.reflow/.test(place),
    place.slice(-220),
  );
  check(
    "复摆读的是根节点真实高度、且真的重新摆了一次",
    /contentSize\.height/.test(reflow) && /applyPlacement\(height\)/.test(reflow),
    reflow,
  );
  //#endregion

  //#region 二、prefab：根锚点 0.5/0.5 + 纵向自适应 Layout
  console.log("— 二、prefab 根节点（assets/ui/prefabs/dialogs/HoverTipDialog.prefab）—");
  const objs = JSON.parse(read("assets/ui/prefabs/dialogs/HoverTipDialog.prefab"));
  const root = objs[objs[0].data.__id__];
  const components = (root._components || []).map((ref) => objs[ref.__id__]).filter(Boolean);
  const transform = components.find((comp) => comp.__type__ === "cc.UITransform");
  const layout = components.find((comp) => comp.__type__ === "cc.Layout");
  // 底板的 @property 全是类默认值、不入 prefab，只能按脚本 uuid 认
  const plateType = scriptType("assets/ui/components/common/VectorPlate.ts");
  const bodyType = scriptType("assets/ui/components/dialogs/HoverTipBody.ts");
  const plate = components.find((comp) => comp.__type__ === plateType);

  check("根上有 UITransform", !!transform);
  check(
    "根锚点是作者值 0.5/0.5（运行时再改就是 #1746 那个 bug）",
    !!transform && transform._anchorPoint.x === 0.5 && transform._anchorPoint.y === 0.5,
    JSON.stringify(transform && transform._anchorPoint),
  );
  check(
    "根上是纵向 + CONTAINER 的 Layout（排版框跟着锚点走，所以锚点不能动）",
    !!layout && layout._layoutType === 2 && layout._resizeMode === 1,
    layout && `type=${layout._layoutType} resize=${layout._resizeMode}`,
  );
  check(
    "根上有 VectorPlate（底板）+ Graphics（它自己画板）+ HoverTipBody（内容层）",
    !!plate && components.some((c) => c.__type__ === "cc.Graphics") && components.some((c) => c.__type__ === bodyType),
    components.map((c) => c.__type__).join(","),
  );
  //#endregion

  //#region 三、底板：以节点原点为中心画（= 锚点必须 0.5）
  console.log("— 三、底板绘制口径（assets/ui/components/common/VectorPlate.ts）—");
  const plateSource = read("assets/ui/components/common/VectorPlate.ts");
  check(
    "VectorPlate 以节点原点为中心画（left = -w/2、bottom = -h/2）",
    /left\s*=\s*-width\s*\/\s*2/.test(plateSource) && /bottom\s*=\s*-height\s*\/\s*2/.test(plateSource),
  );
  //#endregion

  //#region 四、反证：守点真的会红
  console.log("— 四、反证 —");
  const brokenHalf = apply.replace(/\+ height\s*\/\s*2/, "+ 0");
  check("反证：去掉一处 ±高度/2 会被判红", yAssignmentsWithoutHalfHeight(brokenHalf).length === 1, brokenHalf.slice(0, 120));
  check("反证：拿掉复摆监听会被判红", !/Node\.EventType\.SIZE_CHANGED/.test(place.replace(/Node\.EventType\.SIZE_CHANGED/g, "")));
  check(
    "反证：把锚点改回去会被判红",
    /setAnchorPoint/.test(dialog.replace("private reflow()", 'private reflow() {\n    this.node.setAnchorPoint(0.5, 1);')),
  );
  //#endregion

  if (failures === 0) {
    console.log("\nPASS：悬停详情弹窗摆位（锚点 / 半高补偿 / 复摆 / 底板口径 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
