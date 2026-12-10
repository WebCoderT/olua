#!/usr/bin/env node
/**
 * 装备外观空帧守点（#2095 建）
 *
 * 背景：装备素材的占位空槽位会以极小图块进图集，尺寸随批次不同——老的武器 / 衣服是 1×1（002 是 2×2），
 * 2026-12-10 入库的那 4 套（武器 015/016、衣服 027/028：龙鳞破军、龙鳞帝尊、圣光审判）是 **8×8**。
 * 判据原来只有 4px²，8×8（64px²）正好漏过 → 站立一轮 8 帧里夹 4 个 8×8 小点，
 * 武器每轮「消失一半时间」（用户报的「龙鳞破军兵刃缺帧 / 空帧」）。
 *
 * 五段断言：
 * 1. 判据行为：真编译 `configs/animation.ts` 跑 `isBlankFrame` —— 8×8 在装备阈值下算空、
 *    真帧最小面积（34×30）不算空；特效的 3×3 / 4×4 在默认阈值下仍是真图；
 * 2. 分工：角色 / 装备外观走 EQUIP 阈值，特效 / 称号（loadLoopFrames）走默认阈值；
 * 3. 管理端预览：FrameAnimation 的两档阈值必须与客户端一致；
 * 4. 素材普查：equipment 的 in/out 图集里，边长 ≤8 的帧必须全被判空、其余帧必须全留
 *    （素材不在本地时跳过并说明 —— 这批素材还没入库）；
 * 5. 反证：把 EQUIP 改回 4 重编译必判红；把角色分支改回默认阈值，分工断言必判红。
 *
 * 用法：node client/tools/test-equip-blank-frame.cjs
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const ASSETS = path.join(ROOT, "client/assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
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

//#region 1. 真编译 configs/animation.ts（只依赖 types/animation，两者都用真文件，不抄第二份枚举）
const SANDBOX = path.join(os.tmpdir(), "olua-equip-blank-frame");
const OUT = path.join(SANDBOX, "out");
const COMPILED = path.join(OUT, "compiled/configs/animation.js");

function stage(configSource) {
  fs.mkdirSync(path.join(OUT, "configs"), { recursive: true });
  fs.mkdirSync(path.join(OUT, "types"), { recursive: true });
  fs.writeFileSync(path.join(OUT, "configs/animation.ts"), configSource);
  fs.writeFileSync(path.join(OUT, "types/animation.ts"), fs.readFileSync(path.join(ASSETS, "types/animation.ts"), "utf8"));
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
        experimentalDecorators: true,
        noEmitOnError: false,
        outDir: "compiled",
        rootDir: ".",
        types: [],
      },
      include: ["configs/**/*.ts", "types/**/*.ts"],
    }),
  );
}

function compile(configSource) {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc（用 TSC=/path/to/tsc 指定）");
  fs.rmSync(SANDBOX, { recursive: true, force: true });
  stage(configSource);
  const res = spawnSync(process.execPath, [tsc, "-p", path.join(OUT, "tsconfig.json")], { encoding: "utf8" });
  if (!fs.existsSync(COMPILED)) throw new Error(`编译失败：${res.stdout}\n${res.stderr}`);
  return COMPILED;
}

const cfgSrc = read("client/assets/configs/animation.ts");
const load = (compiled) => {
  delete require.cache[require.resolve(compiled)];
  return require(compiled);
};
const anim = load(compile(cfgSrc));
const { BLANK_FRAME_MAX_AREA, EQUIP_BLANK_FRAME_MAX_AREA, isBlankFrame } = anim;

check(typeof isBlankFrame === "function", "configs/animation 导出 isBlankFrame（判据唯一出口）");
check(EQUIP_BLANK_FRAME_MAX_AREA > BLANK_FRAME_MAX_AREA, "装备阈值必须大于特效阈值（不能合并成一个）");
check(EQUIP_BLANK_FRAME_MAX_AREA >= 8 * 8, "装备阈值吃得下 8×8 占位块（#2095 的根因）", String(EQUIP_BLANK_FRAME_MAX_AREA));
// 装备外观：占位（1×1 / 2×2 / 8×8 / 8×9）判空
for (const [w, h, label] of [[1, 1, "1×1"], [2, 2, "2×2"], [8, 8, "8×8"], [8, 9, "8×9"]]) {
  check(isBlankFrame(w, h, EQUIP_BLANK_FRAME_MAX_AREA) === true, `装备阈值判 ${label} 为空帧`);
}
// 装备外观：真帧不误伤（普查到的最小真帧是 34×30，另有 20×72 这类薄武器帧）
for (const [w, h, label] of [[34, 30, "34×30"], [20, 72, "20×72"], [2, 174, "2×174 薄武器帧"]]) {
  check(isBlankFrame(w, h, EQUIP_BLANK_FRAME_MAX_AREA) === false, `装备阈值不误伤 ${label}`);
}
// 特效 / 称号：3×3、4×4 是真实小图，默认阈值必须放过
check(isBlankFrame(1, 1, BLANK_FRAME_MAX_AREA) === true, "默认阈值判 1×1 为空帧");
check(isBlankFrame(2, 2, BLANK_FRAME_MAX_AREA) === true, "默认阈值判 2×2 为空帧");
check(isBlankFrame(3, 3, BLANK_FRAME_MAX_AREA) === false, "默认阈值不误伤特效 3×3 真实小图");
check(isBlankFrame(4, 4, BLANK_FRAME_MAX_AREA) === false, "默认阈值不误伤特效 4×4 真实小图");
//#endregion

//#region 2. 分工：谁用哪一档阈值
const helperSrc = read("client/assets/ui/helpers/AnimationHelper.ts");
const itemSrc = read("client/assets/ui/helpers/parts/item-parts.ts");
const helperRule = (s) => s.includes('return kind === "role" ? EQUIP_BLANK_FRAME_MAX_AREA : BLANK_FRAME_MAX_AREA;');
check(helperRule(helperSrc), "角色 / 装备外观（kind=role）用装备阈值");
check(/private static isSolidFrame\(frame: SpriteFrame, maxArea: number = BLANK_FRAME_MAX_AREA\)/.test(helperSrc), "isSolidFrame 带阈值参数（默认仍是特效口径）");
check(helperSrc.includes("return !isBlankFrame(rect.width, rect.height, maxArea);"), "isSolidFrame 走 isBlankFrame（单一判据）");
check(
  /const valid = spriteFrames\.filter\(\(frame\) => this\.isSolidFrame\(frame, EQUIP_BLANK_FRAME_MAX_AREA\)\);/.test(helperSrc),
  "内观（playLoopAtlasWithDuration）用装备阈值",
);
check(
  /const frames = \(await this\.loadFramesFromAtlas\(candidate\)\)\.filter\(\(frame\) => this\.isSolidFrame\(frame\)\);/.test(helperSrc),
  "特效 / 称号（loadLoopFrames）仍用默认阈值（3×3 / 4×4 是小图，不能一起放宽）",
);
check(/this\.buildClips\(animationMap, frames, this\.clipKey\(dirSrc, kind, speedRate\), speedRate, getAnimationFrameBase\(dirSrc\), this\.blankMaxAreaOf\(kind\)\)/.test(helperSrc), "散帧回退（buildClips）按 kind 取阈值");
check(itemSrc.includes("isBlankFrame(rect.width, rect.height, EQUIP_BLANK_FRAME_MAX_AREA)"), "静态预览（item-parts.spriteContentBox）与切片同口径");
check(!/(?<!EQUIP_)BLANK_FRAME_MAX_AREA/.test(itemSrc), "item-parts 不再直接引用旧常量（避免两份判据）");
//#endregion

//#region 3. 管理端预览与客户端同口径（它自己存了一份常量，不能两边各写一个数）
const adminSrc = read("admin/src/components/FrameAnimation.tsx");
const adminEquipRule = (s) => {
  const m = /const EQUIP_BLANK_FRAME_MAX_AREA = (\d+);/.exec(s);
  return !!m && Number(m[1]) === EQUIP_BLANK_FRAME_MAX_AREA;
};
const adminBlank = /const BLANK_FRAME_MAX_AREA = (\d+);/.exec(adminSrc);
check(adminEquipRule(adminSrc), "管理端装备阈值 = 客户端 EQUIP 阈值");
check(!!adminBlank && Number(adminBlank[1]) === BLANK_FRAME_MAX_AREA, "管理端特效阈值 = 客户端默认阈值", adminBlank ? adminBlank[1] : "缺常量");
check(adminSrc.includes('atlasPath.includes("equipment/") ? EQUIP_BLANK_FRAME_MAX_AREA : BLANK_FRAME_MAX_AREA'), "管理端按素材域分档（装备 / 其余）");
//#endregion

//#region 4. 素材普查（素材未入库时跳过并说明）
const equipRoot = path.join(ASSETS, "resources/equipment");
function collectAtlases() {
  const hits = [];
  for (const slot of ["weapons", "clothes"]) {
    for (const kind of ["in", "out"]) {
      const base = path.join(equipRoot, slot, kind);
      if (!fs.existsSync(base)) continue;
      walk(base, hits);
    }
  }
  return hits;
}
function walk(dir, hits) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      walk(full, hits);
    } else if (name.endsWith(".plist")) {
      hits.push(full);
    }
  }
}
const atlases = collectAtlases();
if (!atlases.length) {
  console.log("  [--] equipment 素材不在本地（尚未入库），跳过素材普查");
} else {
  const RECT = /<key>textureRect<\/key>\s*<string>\{\{[-?\d.]+,[-?\d.]+\},\{([-?\d.]+),([-?\d.]+)\}\}<\/string>/g;
  let stubInAtlases = 0;
  let stubNotFiltered = [];
  let realFiltered = [];
  let realCount = 0;
  for (const file of atlases) {
    const text = fs.readFileSync(file, "utf8");
    let m;
    while ((m = RECT.exec(text)) !== null) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      // 占位块按「小方块」认（与阈值无关，否则断言就成了自证）：1×1 / 2×2 / 8×8 / 8×9 长边都 ≤12，
      // 真帧长边最短 30（34×30），不会落进这个框
      const stub = Math.max(w, h) <= 12;
      if (stub) {
        stubInAtlases += 1;
        if (!isBlankFrame(w, h, EQUIP_BLANK_FRAME_MAX_AREA)) stubNotFiltered.push(`${path.relative(ROOT, file)} ${w}×${h}`);
      } else {
        realCount += 1;
        if (isBlankFrame(w, h, EQUIP_BLANK_FRAME_MAX_AREA)) realFiltered.push(`${path.relative(ROOT, file)} ${w}×${h}`);
      }
    }
  }
  check(stubInAtlases > 0, "普查到占位块（素材在图集里确有占位帧）", String(stubInAtlases));
  check(stubNotFiltered.length === 0, "所有占位块都被装备阈值判空（8×8 不再漏过）", stubNotFiltered.slice(0, 5).join(" / "));
  check(realFiltered.length === 0, "真帧一个都没被误滤", realFiltered.slice(0, 5).join(" / "));
  check(realCount > stubInAtlases, "真帧数量多于占位帧（素材整体是完整的）", `${realCount} / ${stubInAtlases}`);
}
//#endregion

//#region 5. 反证（把关键片段改坏 → 上面的断言必须判红）
const brokenCfg = cfgSrc.replace(/export const EQUIP_BLANK_FRAME_MAX_AREA = \d+;/, "export const EQUIP_BLANK_FRAME_MAX_AREA = 4;");
check(brokenCfg !== cfgSrc, "反证：能改坏 EQUIP 阈值（源里的写法没变）");
const brokenAnim = load(compile(brokenCfg));
check(brokenAnim.isBlankFrame(8, 8, brokenAnim.EQUIP_BLANK_FRAME_MAX_AREA) === false, "反证：阈值改回 4 后 8×8 不再算空帧（守点会红）");
// 恢复真源码，避免后面的反证读到坏文件
load(compile(cfgSrc));
const brokenRole = helperSrc.replace('return kind === "role" ? EQUIP_BLANK_FRAME_MAX_AREA : BLANK_FRAME_MAX_AREA;', "return BLANK_FRAME_MAX_AREA;");
check(helperRule(brokenRole) === false, "反证：角色分支改回默认阈值后分工断言失效");
const brokenInner = helperSrc.replace("this.isSolidFrame(frame, EQUIP_BLANK_FRAME_MAX_AREA)", "this.isSolidFrame(frame)");
check(
  /const valid = spriteFrames\.filter\(\(frame\) => this\.isSolidFrame\(frame, EQUIP_BLANK_FRAME_MAX_AREA\)\);/.test(brokenInner) === false,
  "反证：内观改回默认阈值后断言失效",
);
check(
  adminEquipRule(adminSrc.replace("const EQUIP_BLANK_FRAME_MAX_AREA = 144;", "const EQUIP_BLANK_FRAME_MAX_AREA = 4;")) === false,
  "反证：管理端阈值改回 4 后同口径断言失效",
);
//#endregion

console.log(`装备外观空帧守点：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
