#!/usr/bin/env node
/**
 * 小地图弹窗 prefab 化 + 预览图比例自适应单测（#1490）
 *
 * A. 纯函数：`fitContain`（含横图/竖图/同比例/坏尺寸），跑真模块不复刻逻辑
 * B. prefab 结构：节点契约、组件在位、六个 @property 引用完整、Sprite 走 CUSTOM、
 *    data / PrefabInfo.root 指向无父节点（#1426）、每个节点组件都有 prefab 接线（#1391）
 * C. 接线：Game.ts 的 @property + setPrefab、Game.scene 的 uuid == prefab meta、
 *    MapPreviewDialog 走 prefab + applyFrame + 尺寸变了重建标记、不再用固定 size
 * D. 反证：节点名 / 组件 uuid 写错必须拿到空匹配（守点自身不能是「怎么写都绿」）
 *
 * 用法：node client/tools/test-map-preview-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { prepare } = require("./lib/configs-sandbox.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

try {
  //#region A. fitContain 纯函数

  console.log("\n— A. fitContain —");
  const outDir = prepare("olua-map-preview", ["ui/utils/layout/fit.ts"]);
  const { fitContain } = require(path.join(outDir, "ui/utils/layout/fit.js"));

  const wide = fitContain(512, 256, 680, 420); // 2:1 横图：这个框更"高"，所以是宽顶满
  check("2:1 横图宽顶满、高按比例（680×340）", wide.width === 680 && Math.abs(wide.height - 340) < 1e-9, JSON.stringify(wide));
  const ultraWide = fitContain(1000, 200, 680, 420); // 5:1：宽顶满
  check("5:1 横图宽顶满、高按比例（680×136）", ultraWide.width === 680 && Math.abs(ultraWide.height - 136) < 1e-9, JSON.stringify(ultraWide));
  const tall = fitContain(300, 600, 680, 420); // 竖图 → 高顶满
  check("竖图高度顶满、宽度按比例（210×420）", tall.height === 420 && Math.abs(tall.width - 210) < 1e-9, JSON.stringify(tall));
  const same = fitContain(680, 420, 680, 420);
  check("同比例 = 框本身", same.width === 680 && same.height === 420);
  const real = fitContain(512, 392, 680, 420); // 00000 的 preview.jpg
  check("真实预览图按高顶满（512×392 → 548.6×420）", Math.abs(real.height - 420) < 1e-9 && Math.abs(real.width - 548.57) < 0.1, JSON.stringify(real));
  check("等比：不拉伸（宽高比与源一致）", Math.abs(real.width / real.height - 512 / 392) < 1e-6);
  // #1494 用户口径：横向或竖向至少顶满一侧（图比框"矮胖"时顶满高，比框"瘦高"时顶满宽）
  check("任意图比例都至少顶满一侧",
    [real, wide, ultraWide, tall].every((fit) => Math.abs(fit.width - 680) < 1e-6 || Math.abs(fit.height - 420) < 1e-6),
    JSON.stringify([real, wide, ultraWide, tall]));
  const bad = fitContain(0, 0, 680, 420);
  check("坏源尺寸退回最大框", bad.width === 680 && bad.height === 420);
  const noBox = fitContain(512, 392, 0, 0);
  check("坏框尺寸返回 0×0", noBox.width === 0 && noBox.height === 0);

  //#endregion

  //#region B. prefab 结构

  console.log("\n— B. prefab 结构 —");
  const prefabPath = path.join(PROJECT_ROOT, "assets/ui/prefabs/dialogs/MapPreviewDialog.prefab");
  const objs = JSON.parse(fs.readFileSync(prefabPath, "utf8"));
  const meta = JSON.parse(read("assets/ui/prefabs/dialogs/MapPreviewDialog.prefab.meta"));
  const bodyType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/MapPreviewBody.ts.meta")).uuid);

  const nodeOf = (name) => objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
  const compOfNode = (nodeId, type) => {
    const node = objs[nodeId];
    if (!node) return null;
    const id = (node._components || []).map((c) => c.__id__).find((cid) => objs[cid] && objs[cid].__type__ === type);
    return id === undefined ? null : { id, comp: objs[id] };
  };
  const nameOfRef = (ref) => (ref && objs[ref.__id__] && objs[ref.__id__]._name) || "";

  const root = objs[objs[0].data.__id__];
  check("prefab data 指向根节点", !!root && root.__type__ === "cc.Node" && root._parent === null, JSON.stringify(objs[0].data));
  check("根节点名 = MapPreviewDialog", root && root._name === "MapPreviewDialog");
  // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根 —— 根排最后时它会把第一个子节点
  // （map_preview）改名成 prefab 名，每次保存都弄脏工作区。仓库其它 prefab 的根也都在首位。
  const firstNode = objs.findIndex((o) => o && o.__type__ === "cc.Node");
  check("根节点是数组里第一个 cc.Node（否则编辑器会把 map_preview 改名）",
    firstNode === objs[0].data.__id__, `首个节点 ${firstNode} / 根 ${objs[0].data.__id__}`);
  const rootUt = compOfNode(objs[0].data.__id__, "cc.UITransform");
  check("根节点 720×520（与 mapPreviewDialogLayout.size 同口径）",
    !!rootUt && rootUt.comp._contentSize.width === 720 && rootUt.comp._contentSize.height === 520,
    rootUt && JSON.stringify(rootUt.comp._contentSize));

  const bodyNodeId = objs[0].data.__id__;
  const body = (objs[bodyNodeId]._components || []).map((c) => objs[c.__id__]).find((c) => c.__type__ === bodyType);
  check("根节点挂 MapPreviewBody 组件", !!body);
  check("MapPreviewBody 声明 setPrefab/getPrefab 注入口",
    /static setPrefab\(prefab: Prefab \| null\)/.test(read("assets/ui/components/dialogs/MapPreviewBody.ts")) &&
    /static getPrefab\(\): Prefab \| null/.test(read("assets/ui/components/dialogs/MapPreviewBody.ts")));

  const names = ["map_preview", "small_map_route", "small_map_dots", "small_map_markers", "map_preview_hint"];
  check("五个契约节点齐全", names.every((n) => nodeOf(n) > 0), names.filter((n) => nodeOf(n) < 1).join(","));

  const previewUt = compOfNode(nodeOf("map_preview"), "cc.UITransform");
  check("预览图默认尺寸 = 最大框 680×420（装图后按比例覆盖）",
    !!previewUt && previewUt.comp._contentSize.width === 680 && previewUt.comp._contentSize.height === 420,
    previewUt && JSON.stringify(previewUt.comp._contentSize));
  const sprite = compOfNode(nodeOf("map_preview"), "cc.Sprite");
  check("预览图是 Sprite 且 CUSTOM 尺寸模式（铺满由我们算，不用引擎 RAW）", !!sprite && sprite.comp._sizeMode === 0);
  check("预览图初始无贴图（运行时装，缺图不挡开窗）", !!sprite && sprite.comp._spriteFrame === null);

  check("三层都挂在预览图下（坐标随图一起变）", ["small_map_route", "small_map_dots", "small_map_markers"].every(
    (n) => objs[nodeOf(n)]._parent && objs[nodeOf(n)]._parent.__id__ === nodeOf("map_preview")));
  check("路线层是 Graphics", !!compOfNode(nodeOf("small_map_route"), "cc.Graphics"));
  check("点位层是 Graphics", !!compOfNode(nodeOf("small_map_dots"), "cc.Graphics"));
  check("标记层自带 Graphics（NPC 白点画在这里，不再运行期 addComponent）", !!compOfNode(nodeOf("small_map_markers"), "cc.Graphics"));
  check("提示行是 Label", !!compOfNode(nodeOf("map_preview_hint"), "cc.Label"));

  // 六个 @property 引用必须指向对的节点/组件（改坏一个 → 运行时错位或崩）
  check("preview → map_preview", nameOfRef(body.preview) === "map_preview");
  check("previewSprite → map_preview 的 Sprite", body.previewSprite && body.previewSprite.__id__ === sprite.id);
  check("routeLayer → small_map_route 的 Graphics", body.routeLayer && body.routeLayer.__id__ === compOfNode(nodeOf("small_map_route"), "cc.Graphics").id);
  check("dotsLayer → small_map_dots 的 Graphics", body.dotsLayer && body.dotsLayer.__id__ === compOfNode(nodeOf("small_map_dots"), "cc.Graphics").id);
  check("markerLayer → small_map_markers", nameOfRef(body.markerLayer) === "small_map_markers");
  check("hintLabel → map_preview_hint 的 Label", body.hintLabel && body.hintLabel.__id__ === compOfNode(nodeOf("map_preview_hint"), "cc.Label").id);

  // 几何 @property 默认值 = configs（唯一来源）
  check("几何默认值取 configs.preview.maxSize",
    body.previewMaxWidth === 680 && body.previewMaxHeight === 420 && body.previewY === -10,
    JSON.stringify({ w: body.previewMaxWidth, h: body.previewMaxHeight, y: body.previewY }));
  check("提示行位置改「离图底边内缩」口径（hintInset，不再写死 y）",
    body.hintInset === 16 && body.hintY === undefined,
    JSON.stringify({ hintInset: body.hintInset, hintY: body.hintY }));

  // #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
  let wiringErrors = 0;
  for (const [idx, o] of objs.entries()) {
    if (!o) continue;
    if (o.__type__ === "cc.Node") {
      const info = o._prefab && objs[o._prefab.__id__];
      if ("__prefab" in o || !info || info.__type__ !== "cc.PrefabInfo" || !info.fileId || !info.root) wiringErrors += 1;
    } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)) {
      const info = o.__prefab && objs[o.__prefab.__id__];
      if (!info || info.__type__ !== "cc.CompPrefabInfo" || !info.fileId) wiringErrors += 1;
      else if (!o.node || !objs[o.node.__id__] || !(objs[o.node.__id__]._components || []).some((c) => c.__id__ === idx)) wiringErrors += 1;
    }
  }
  check("prefab 接线完整（节点 PrefabInfo / 组件 CompPrefabInfo 一一对应）", wiringErrors === 0, `异常 ${wiringErrors} 处`);

  //#endregion

  //#region C. 接线

  console.log("\n— C. 接线 —");
  const game = read("assets/ui/Game.ts");
  check("Game.ts 声明 mapPreviewDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*mapPreviewDialogPrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入给 MapPreviewBody", /MapPreviewBody\.setPrefab\(this\.mapPreviewDialogPrefab\)/.test(game));

  const sceneText = read("assets/scenes/Game.scene");
  const sceneUuid = /"mapPreviewDialogPrefab"\s*:\s*\{\s*"__uuid__"\s*:\s*"([0-9a-f-]+)"/.exec(sceneText);
  check("Game.scene 绑定 prefab uuid", !!sceneUuid, sceneUuid && sceneUuid[1]);
  check("场景 uuid == prefab meta uuid", !!sceneUuid && sceneUuid[1] === meta.uuid, sceneUuid && `scene=${sceneUuid[1]} meta=${meta.uuid}`);

  const dialog = read("assets/ui/components/dialogs/MapPreviewDialog.ts");
  check("弹窗本体走 prefab（MapPreviewBody.getPrefab + instantiate）", /MapPreviewBody\.getPrefab\(\)/.test(dialog) && /instantiate\(prefab\)/.test(dialog));
  check("装图后按图比例定尺寸", /applyFrame\(spriteFrame\)/.test(dialog));
  check("尺寸变化后重建静态标记（否则白点/名称错位）", /rebuildMarkers\(\)/.test(dialog));
  check("不再用固定 preview.size 建节点", !/preview\.size\b/.test(dialog));
  check("prefab 引用残缺时降级（不整窗崩）", /mountBodyFallback\(/.test(dialog) && !/throw new Error\("MapPreviewBody/.test(dialog));
  check("NPC 名称排版带预览图范围（#1494：名字不许顶出图外）",
    /layoutNpcLabels\(npcMarkers[\s\S]{0,900}?margin: marker\.edgeMargin/.test(dialog));
  check("同片区的名字画引线（连回各自白点）", /drawNpcLeaders\(graphics, placements\)/.test(dialog));

  const bodySource = read("assets/ui/components/dialogs/MapPreviewBody.ts");
  check("本体按「离图底边内缩」摆提示行（图高变了跟着走）",
    /placeHint\(height: number\)/.test(bodySource) && /this\.previewY - height \/ 2 \+ this\.hintInset/.test(bodySource));

  const worldLayout = read("assets/configs/layout/dialogs/world.ts");
  const previewBlock = /export const mapPreviewDialogLayout = \{[\s\S]*?\n\};/.exec(worldLayout);
  check("小地图弹窗布局块找得到", !!previewBlock);
  const previewLine = /preview: \{ name: "map_preview",[\s\S]{0,200}?\},/.exec(previewBlock ? previewBlock[0] : "");
  check("布局配置改成 maxSize 口径", !!previewLine && /maxSize: new Size\(680, 420\)/.test(previewLine[0]), previewLine && previewLine[0].slice(0, 120));
  check("布局配置不再写死 size", !!previewLine && !/\bsize: new Size/.test(previewLine[0]));
  check("预览框吃满内容区高度（头部下沿 205 → 页脚线 -236 之间 420）",
    !!previewLine && /position: new Vec2\(0, -10\)/.test(previewLine[0]), previewLine && previewLine[0].slice(0, 120));
  check("布局配置的提示行走 inset（不再写 y）",
    !!previewBlock && /hint: \{[^}]*inset: 16/.test(previewBlock[0]) && !/hint: \{[^}]*position: new Vec2/.test(previewBlock[0]));

  //#endregion

  //#region D. 反证

  console.log("\n— D. 反证 —");
  check("反证：节点名写错拿不到节点", nodeOf("map_previewX") < 1);
  const wrongType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid);
  check("反证：组件 uuid 写错与 body 类型不相等", wrongType !== bodyType);

  //#endregion
} catch (error) {
  failures += 1;
  console.log("  [!!] 单测抛异常：", error && error.stack ? error.stack.split("\n").slice(0, 3).join("\n") : error);
}

if (failures > 0) {
  console.log(`FAIL：${failures} 项`);
  process.exit(1);
}
console.log("PASS：fitContain 纯函数 / prefab 结构 / 接线全部通过");
