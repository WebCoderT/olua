/**
 * 图集分页与缩略图取景的单测（#1664）
 *
 * 跑法：`node --experimental-strip-types tools/test-atlas-paging.ts`
 *
 * 两段，对应两个**会安静出错**的地方：
 *
 * 1. **分页候选**（`admin/src/components/atlasPages.ts`）：客户端 `AnimationHelper.atlasPagePaths`
 *    把 `1102` 与 `1102@0` 视为同一族、按页号拼成一整条。管理端若只认单页，运营通过选择器
 *    选出来的基名会直接「无图」—— 页面上看起来像素材丢了，其实是路径没拼。
 * 2. **缩略图取景**（`admin/src/components/effectFrameGeometry.ts` 的 `contentBounds`）：
 *    特效图集是「大画布 + 小内容」，按原画布缩进格子后内容不足 1px，播起来也是空框。
 *    算错的症状同样是**画面上看不出对错**，所以这里把真实字段值当输入断言。
 */

import assert from "node:assert/strict";

import { MAX_ATLAS_PAGES, atlasCandidates } from "../admin/src/components/atlasPages.ts";
import { contentBounds, frameGeometry } from "../admin/src/components/effectFrameGeometry.ts";

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log("atlasCandidates · 分页族");

ok("基名与「基名@0」得到同一组分页（客户端两种写法等价，管理端必须一致）", () => {
  const fromBase = atlasCandidates("effect/skill/1102");
  const fromPage = atlasCandidates("effect/skill/1102@0");
  assert.deepEqual(fromBase.pages, fromPage.pages);
});

ok("分页从 @0 起、页号连续、上限 MAX_ATLAS_PAGES（盲探不能无限试）", () => {
  const { pages } = atlasCandidates("effect/skill/1102");
  assert.equal(pages.length, MAX_ATLAS_PAGES);
  assert.equal(pages[0], "effect/skill/1102@0");
  assert.equal(pages[1], "effect/skill/1102@1");
  assert.equal(pages[pages.length - 1], `effect/skill/1102@${MAX_ATLAS_PAGES - 1}`);
});

ok("两页图集的第二页也在候选里（1102 实测有 @0 / @1）", () => {
  const { pages } = atlasCandidates("effect/skill/1102");
  assert.ok(pages.includes("effect/skill/1102@1"));
});

ok("带页码的输入不会把 @1 丢掉（库里存量存的是 effect/skill/1002@0）", () => {
  const { pages } = atlasCandidates("effect/skill/1002@0");
  assert.equal(pages[0], "effect/skill/1002@0");
  assert.equal(pages[1], "effect/skill/1002@1");
});

console.log("atlasCandidates · 不带页码的兜底");

ok("Cocos 图集目录约定：title/13009 → 先试 title/13009，再试 title/13009/13009", () => {
  const { plain } = atlasCandidates("title/13009");
  assert.deepEqual(plain, ["title/13009", "title/13009/13009"]);
});

ok("路径即基名（equipment/clothes/in/001）也留了同名兜底", () => {
  const { plain } = atlasCandidates("equipment/clothes/in/001");
  assert.deepEqual(plain, ["equipment/clothes/in/001", "equipment/clothes/in/001/001"]);
});

ok("首尾斜杠不影响结果（库里手填的值常带斜杠）", () => {
  assert.deepEqual(atlasCandidates("/effect/skill/1102/"), atlasCandidates("effect/skill/1102"));
});

ok("没有斜杠的裸名字也能拆（拿到 @0 与自身两种形态）", () => {
  const { pages, plain } = atlasCandidates("1102");
  assert.equal(pages[0], "1102@0");
  assert.deepEqual(plain, ["1102", "1102/1102"]);
});

ok("空串不产出任何候选（不能拼出 `@0` / `/` 这种路径去请求）", () => {
  const empty = atlasCandidates("");
  assert.deepEqual(empty.pages, []);
  assert.deepEqual(empty.plain, []);
});

console.log("contentBounds · 缩略图取景");

ok("单帧居中：内容占满原画布时并集就是原画布（像素素材与旧口径一致）", () => {
  const bounds = contentBounds([{ w: 150, h: 132, cx: 0, cy: 0 }]);
  assert.deepEqual(bounds, { left: -75, right: 75, bottom: -66, top: 66 });
});

ok("特效首帧这种「大画布 + 小内容」：并集只包住内容（不是 800×700 的原画布）", () => {
  // effect/skill/1002@0：原画布 800×700，首帧内容 3×3、内容中心相对画布中心 (-398.5, +348.5)
  const bounds = contentBounds([{ w: 3, h: 3, cx: -398.5, cy: 348.5 }]);
  assert.deepEqual(bounds, { left: -400, right: -397, bottom: 347, top: 350 });
});

ok("多帧取并集：内容飘到哪儿就包到哪儿（帧间相对位置因此不丢）", () => {
  const bounds = contentBounds([
    { w: 10, h: 10, cx: 0, cy: 0 },
    { w: 10, h: 10, cx: 100, cy: 50 },
  ]);
  assert.deepEqual(bounds, { left: -5, right: 105, bottom: -5, top: 55 });
});

ok("y 向上：top 恒大于 bottom（与 plist 的 spriteOffset / offset 同向）", () => {
  const bounds = contentBounds([{ w: 4, h: 8, cx: 10, cy: -20 }]);
  assert.ok(bounds && bounds.top > bounds.bottom);
  assert.equal(bounds.top, -16);
  assert.equal(bounds.bottom, -24);
});

ok("尺寸非正的帧跳过；全都被跳过时返回 null（不画负宽高）", () => {
  assert.equal(contentBounds([]), null);
  assert.equal(contentBounds([{ w: 0, h: 10, cx: 0, cy: 0 }]), null);
  assert.deepEqual(contentBounds([
    { w: 0, h: 10, cx: 0, cy: 0 },
    { w: 10, h: 10, cx: 0, cy: 0 },
  ]), { left: -5, right: 5, bottom: -5, top: 5 });
});

console.log("contentBounds × frameGeometry · 真实方言");

ok("format 3（特效）：offset 反解出的内容中心能落进并集（trim 偏移没被吃掉）", () => {
  // Cocos format 3：frame(取样矩形) + sourceColorRect(内容在原画布里的位置) + offset(内容中心 − 画布中心)
  const geometry = frameGeometry({
    w: 3,
    h: 3,
    colorRect: [1, 1, 3, 3],
    offset: [-398.5, 348.5],
  });
  assert.ok(geometry);
  // 反解原画布：W = 2×(1 + 1.5 − (−398.5)) = 802、H = 2×(348.5 + 1 + 1.5) = 702
  assert.equal(geometry.ow, 802);
  assert.equal(geometry.oh, 702);
  // 内容中心 − 画布中心 = (1 + 1.5 − 401, 351 − (1 + 1.5)) = (-398.5, 348.5)
  assert.equal(geometry.cx, -398.5);
  assert.equal(geometry.cy, 348.5);
  const bounds = contentBounds([{ w: 3, h: 3, ...geometry }]);
  assert.deepEqual(bounds, { left: -400, right: -397, bottom: 347, top: 350 });
});

ok("format 2（边框 / 背景）：spriteSourceSize 的偏移进并集，画布仍是 sourceSize", () => {
  const geometry = frameGeometry({ w: 40, h: 20, sourceSize: [100, 60], sourceRect: [30, 20, 40, 20] });
  assert.ok(geometry);
  assert.equal(geometry.ow, 100);
  assert.equal(geometry.oh, 60);
  // 内容中心 (50, 30) − 原画布中心 (50, 30) = (0, 0)
  assert.equal(geometry.cx, 0);
  assert.equal(geometry.cy, 0);
});

console.log(`\n${passed} 条全部通过`);
