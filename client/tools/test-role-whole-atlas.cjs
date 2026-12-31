#!/usr/bin/env node
/**
 * 新整表角色外观（男 / 女裸模 + 新套装衣服 / 武器）守点
 *
 * 新素材不再按动作拆目录（`role/boy/stand/stand.plist`…），而是一套一目录 + 一张
 * `out.png` / `out.plist`（416 个非空帧，11 段动作 × 8 方向，girl 整体帧号 +600）。
 * 客户端 `AnimationHelper.prepareActionAtlas` 必须优先走整表并按帧号区间切片段，
 * 未穿衣服时按性别取 `role/boy` / `role/girl`，否则画面直接空白。
 *
 * 用法：node client/tools/test-role-whole-atlas.cjs
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
let pass = 0;
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

function stripComments(source) {
  return source.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function findTsc() {
  const candidates = [process.env.TSC, path.join(ROOT, "client/node_modules/typescript/bin/tsc")];
  for (const root of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(root)) continue;
    for (const version of fs.readdirSync(root)) {
      const base = path.join(root, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

const OUT = path.join(os.tmpdir(), "olua-role-whole-atlas");
const COMPILED = path.join(OUT, "compiled/configs/animation.js");

/** 真编译 configs/animation.ts（纯函数行为） */
function compileAnimation(animSource) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const dir of ["configs", "types"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, "configs/animation.ts"), animSource);
  fs.writeFileSync(path.join(OUT, "types/animation.ts"), read("client/assets/types/animation.ts"));
  fs.writeFileSync(
    path.join(OUT, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        outDir: "compiled",
        rootDir: ".",
        types: [],
      },
      include: ["configs/**/*.ts", "types/**/*.ts"],
    }),
  );
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc（用 TSC=/path/to/tsc 指定）");
  const res = spawnSync(process.execPath, [tsc, "-p", path.join(OUT, "tsconfig.json")], { encoding: "utf8" });
  if (!fs.existsSync(COMPILED)) throw new Error(`编译失败：${res.stdout}\n${res.stderr}`);
  delete require.cache[require.resolve(COMPILED)];
  return require(COMPILED);
}

const animSource = read("client/assets/configs/animation.ts");
const anim = compileAnimation(animSource);
const helperSource = stripComments(read("client/assets/ui/helpers/AnimationHelper.ts"));
const roleSource = stripComments(read("client/assets/configs/role.ts"));
const catalog = JSON.parse(read("admin/src/data/equip-align.catalog.json"));

/** 从 plist 的 frames 表读帧名（不依赖 plistlib / DOMParser） */
const frameNames = (rel) => {
  const text = read(rel);
  return new Set([...text.matchAll(/<key>(\d{5}\.png)<\/key>\s*<dict>/g)].map((match) => Number(match[1].slice(0, 5))));
};

const boyFrames = frameNames("client/assets/resources/role/boy/out.plist");
const girlFrames = frameNames("client/assets/resources/role/girl/out.plist");
const clothFrames = frameNames("client/assets/resources/equipment/clothes/0000002/out.plist");
const femaleClothFrames = frameNames("client/assets/resources/equipment/clothes/0000345/out.plist");
const maleClothFrames = frameNames("client/assets/resources/equipment/clothes/0000346/out.plist");
const oddNumberedMaleClothFrames = frameNames("client/assets/resources/equipment/clothes/0000381/out.plist");
const sameSet = (a, b) => a.size === b.size && [...a].every((v) => b.has(v));

check(boyFrames.size === 416, "男裸模整表 416 个非空帧", `实际 ${boyFrames.size}`);
check(
  sameSet(girlFrames, new Set([...boyFrames].map((v) => v + 600))),
  "女裸模整表帧号 = 男裸模 + 600",
);
check(sameSet(clothFrames, boyFrames), "新衣服整表与裸模共用同一帧号布局");

const animated = new Set();
let duplicates = 0;
anim.roleWholeAnimation.forEach((indexes) => {
  for (const index of indexes) {
    if (animated.has(index)) duplicates += 1;
    animated.add(index);
  }
});
check(anim.roleWholeAnimation.size === 88, "11 段动作 × 8 方向 = 88 个片段", `实际 ${anim.roleWholeAnimation.size}`);
check(duplicates === 0, "动作帧号零重叠", `重叠 ${duplicates} 个`);
check(sameSet(animated, boyFrames), "roleWholeAnimation 恰好覆盖裸模 / 新衣服的全部 416 帧");
check(anim.getAnimationFrameBase("role/girl") === 600, "女裸模帧号基准为 600");
check(anim.getAnimationFrameBase("role/boy") === 0, "男裸模帧号基准为 0");

// 接线：整表优先 + 按性别取裸模
check(
  /const wholeAtlas = dirSrc\.endsWith\(\"\/out\"\) \? dirSrc : `\$\{dirSrc\}\/out`;/.test(helperSource) &&
    /resources\.getInfoWithPath\(wholeAtlas, SpriteAtlas\)/.test(helperSource) &&
    /const map = kind === \"role\" \? roleWholeAnimation : monsterAnimation;/.test(helperSource) &&
    /getAnimationFrameBase\(dirSrc, frameNumbers\)/.test(helperSource),
  "AnimationHelper.prepareActionAtlas 优先加载 out 整表并按帧号基准切片段",
);

// 女款衣服整表 +600 基准按实际帧号推断（显式表只登记 role/girl，不能按目录编号奇偶猜）
check(
  anim.getAnimationFrameBase("equipment/clothes/0000345/out", femaleClothFrames) === 600 &&
    [...femaleClothFrames].every((index) => animated.has(index - 600)) &&
    [...femaleClothFrames].every((index) => !animated.has(index)),
  "女款衣服 0000345 按推断基准 600 切帧，416 帧全部命中动作表（减 0 为 0 命中）",
);
check(
  anim.getAnimationFrameBase("equipment/clothes/0000346/out", maleClothFrames) === 0 &&
    [...maleClothFrames].every((index) => animated.has(index)),
  "男款衣服 0000346 基准 0，416 帧全部命中动作表",
);
check(
  anim.getAnimationFrameBase("equipment/clothes/0000381/out", oddNumberedMaleClothFrames) === 0 &&
    [...oddNumberedMaleClothFrames].every((index) => animated.has(index)),
  "奇数编号的男款衣服 0000381 仍按实际帧号推得基准 0（不按编号奇偶判断）",
);
check(
  anim.getAnimationFrameBase("equipment/clothes/0000345/out", [601, 602, 603]) === 600 &&
    anim.getAnimationFrameBase("equipment/clothes/0000345/out") === 0,
  "推断基准按 600 向下取整：缺 00600 首帧时仍为 600；不传帧号保持默认 0",
);
check(
  /roleDefaultCloths\.set\(SEX\.BOY,\s*\{\s*out: \"role\/boy\"/.test(roleSource) &&
    /roleDefaultCloths\.set\(SEX\.GRIL,\s*\{\s*out: \"role\/girl\"/.test(roleSource) &&
    /getRoleDefaultCloth\(source\.sex\)/.test(read("client/assets/ui/features/role/RoleAppearance.ts")),
  "按性别分别加载男 / 女裸模",
);

// 出厂贴地坐标与两端共享清单一致
function readRolePositions(source, sex) {
  const anchor = source.indexOf(`roleDefaultCloths.set(SEX.${sex}`);
  const call = source.indexOf("roleGroundPositions([", anchor);
  const close = source.indexOf("])", call);
  return [...stripComments(source.slice(call, close)).matchAll(/\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
}
for (const [sex, id] of [["BOY", "1"], ["GRIL", "2"]]) {
  const clientPoints = readRolePositions(roleSource, sex);
  const adminPoints = (catalog.role.find((row) => String(row.id) === id)?.outPositions ?? []).map((p) => [
    Number(p[0]),
    Number(p[1]),
  ]);
  check(
    clientPoints.length === 8 && JSON.stringify(clientPoints) === JSON.stringify(adminPoints),
    `${sex} 出厂贴地坐标与 equip-align.catalog.json 一致`,
  );
}

// 外观层沿用原 cloth / weapon 两节点（不需要额外传裸模节点）
const displaySource = stripComments(read("client/assets/ui/features/role/RoleDisplay.ts"));
const appearanceSource = stripComments(read("client/assets/ui/features/role/RoleAppearance.ts"));
const otherSource = stripComments(read("client/assets/ui/core/OtherPlayerManager.ts"));
const snapshotSource = stripComments(read("client/assets/configs/apply-snapshot.ts"));
check(
  !/bodyNode/.test(displaySource) &&
    !/bodyNode/.test(otherSource) &&
    /constructor\(cloth: Node, weapon: Node/.test(appearanceSource) &&
    /getRoleDefaultCloth\(source\.sex\)/.test(appearanceSource),
  "外观层保持 cloth / weapon 两节点，未穿衣服仍由 cloth 节点按性别回退默认身体",
);

// 裸模静态内观与 role:1 / role:2 内观对齐覆写
for (const [sex, id, inside] of [
  ["BOY", "1", "role/boy/in"],
  ["GRIL", "2", "role/girl/in"],
]) {
  const anchor = roleSource.indexOf(`roleDefaultInShows.set(SEX.${sex}`);
  const bodyBlock = anchor >= 0 ? roleSource.slice(anchor, anchor + 240) : "";
  const adminRow = catalog.role.find((row) => String(row.id) === id);
  check(
    bodyBlock.includes(`in: "${inside}"`) &&
      bodyBlock.includes(`inPosition: Vec2.ZERO.clone().set(${adminRow.inPosition[0]}, ${adminRow.inPosition[1]})`),
    `${sex} 裸模静态内观路径与出厂几何与 equip-align.catalog.json 一致`,
  );
}
check(
  /if \(row\.id === "role:1" \|\| row\.id === "role:2"\)/.test(snapshotSource) &&
    /roleDefaultInShows\.get\(row\.id === "role:2" \? SEX\.GRIL : SEX\.BOY\)/.test(snapshotSource) &&
    /applyInGeometry\(body, row\)/.test(snapshotSource),
  "apply-snapshot 把 role:1 / role:2 的内观对齐覆写到裸模静态内观",
);
const inShowSource = stripComments(read("client/assets/ui/features/role/RoleInShowView.ts"));
check(
  /updateBody\(role: RoleInShowSubject\)/.test(inShowSource) &&
    /this\.placeShow\(this\.bodyInShow, body\)/.test(inShowSource) &&
    /scaleTo\(node, source\.inScaleX \?\? 1, source\.inScaleY \?\? 1, 1\)/.test(inShowSource) &&
    /placeAt\(node, source\.inPosition\.x, source\.inPosition\.y, 0\)/.test(inShowSource),
  "角色弹窗裸模内观节点按后台 inScaleX / inScaleY / inPosition 更新尺寸与位置",
);
const fashionBodySource = stripComments(read("client/assets/ui/features/growth-wardrobe/FashionBody.ts"));
const fashionDialogSource = stripComments(read("client/assets/ui/features/growth-wardrobe/FashionDialog.ts"));
check(
  /setClothPreview\(src: string \| null \| undefined, align\?: ClothPreviewAlign \| null\)/.test(fashionBodySource) &&
    /scaleTo\(node, sx, sy, 1\)/.test(fashionBodySource) &&
    /placeAt\(node, pos\?\.x \?\? 0, pos\?\.y \?\? 0, 0\)/.test(fashionBodySource) &&
    /setClothPreview\(wornEntry\?\.in \|\| null, wornEntry\)/.test(fashionDialogSource) &&
    /refreshInAlign\(\)/.test(fashionDialogSource),
  "时装弹窗穿戴预览使用后台下发的内观对齐数据，并在开弹窗时重拉",
);
check(
  /@property\(\{ type: Node \}\)\s*public closeButtonNode/.test(fashionBodySource) &&
    /this\.closeButtonNode\?\.getComponent\(Button\)/.test(fashionBodySource) &&
    /this\.closeButton &&/.test(fashionBodySource) &&
    /this\.openStaticRoot\(\(\) => this\.build\(\), \(\) => this\.refresh\(\)\)/.test(fashionDialogSource) &&
    /bindRootCloseButton\(view\.closeButton, node\)/.test(fashionDialogSource) &&
    /return view\.node/.test(fashionDialogSource),
  "时装弹窗走根即整窗静态壳：关闭键由 @property 绑定并接管 DIALOG_CLOSE_EVENT",
);

console.log("— 反证（判据必须判红）—");
{
  const mutated = compileAnimation(animSource.replace("export const FEMALE_FRAME_OFFSET = 600;", "export const FEMALE_FRAME_OFFSET = 0;"));
  check(mutated.getAnimationFrameBase("role/girl") === 0, "反向：女裸模基准改成 0 → 判红", "居然仍为 600");
}
{
  const wholeAtlasDetected = (source) =>
    /const wholeAtlas = dirSrc\.endsWith\("\/out"\)/.test(source) &&
    /resources\.getInfoWithPath\(wholeAtlas, SpriteAtlas\)/.test(source);
  const mutated = helperSource.replace('const wholeAtlas = dirSrc.endsWith("/out") ? dirSrc : `${dirSrc}/out`;', "");
  check(wholeAtlasDetected(helperSource) && !wholeAtlasDetected(mutated), "反向：去掉整表探测 → 判红");
}
{
  const inferred = (source) => /getAnimationFrameBase\(dirSrc, frameNumbers\)/.test(source);
  const mutated = helperSource.replace("getAnimationFrameBase(dirSrc, frameNumbers)", "getAnimationFrameBase(dirSrc)");
  check(inferred(helperSource) && !inferred(mutated), "反向：整表不传实际帧号（女款退回基准 0）→ 判红");
}
{
  const rootShell = (source) => /this\.openStaticRoot\(/.test(source) && /bindRootCloseButton\(view\.closeButton, node\)/.test(source);
  const mutated = fashionDialogSource.replace("this.openStaticRoot(() => this.build(), () => this.refresh())", "this.openFrame(layout, (dialog) => this.build(dialog))");
  check(rootShell(fashionDialogSource) && !rootShell(mutated), "反向：时装弹窗退回内嵌壳 openFrame → 判红");
}

console.log("");
if (fail === 0) console.log(`新整表角色外观：全部通过（${pass} 项）`);
else {
  console.log(`新整表角色外观：${fail} 项不通过`);
  process.exitCode = 1;
}
