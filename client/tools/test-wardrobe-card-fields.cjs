#!/usr/bin/env node
/**
 * WardrobeCard 字段口径守点
 *
 * 历史坑：组件持有 6 枚 bakedNodes（两态底板 + 四枚阶徽），prefab 里这些静态件被删后
 * 数组仍有 null 槽，`node.active` 直接抛 `Cannot set properties of null`。
 * 本守点锁住代码：静态底板不再参与，选中态只按布尔 true 判定，缺节点只跳过写入。
 *
 * 用法：node client/tools/test-wardrobe-card-fields.cjs
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "assets/ui/components/common/WardrobeCard.ts"), "utf8");
let fail = 0;
const check = (cond, label) => {
  if (cond) return;
  fail += 1;
  console.error(`  [!!] ${label}`);
};

check(!/bakedNodes/.test(src), "代码无 bakedNodes");
check(!/fail-fast/.test(src), "代码无 fail-fast 文案");
check(!/isComplete\(\)/.test(src), "代码无 isComplete 校验");
check(/const sel = this\.selected === true/.test(src), "选中态只认布尔 true");
check(/if \(this\.stepLabel\)/.test(src), "step 文本缺件时跳过");
check(/if \(this\.nameLabel\)/.test(src), "名称文本缺件时跳过");
check(/if \(this\.wearPillNode\)/.test(src), "佩戴徽标缺件时跳过");
check(/if \(this\.effectivePillNode\)/.test(src), "生效徽标缺件时跳过");
check(/if \(this\.dotNode\)/.test(src), "圆点徽标缺件时跳过");

// 反证：把布尔判据改回裸 truthy，必须判红。
const broken = src.replace("const sel = this.selected === true", "const sel = this.selected");
check(!/const sel = this\.selected === true/.test(broken), "反证：裸 truthy 判据判红");

if (fail > 0) {
  console.error(`WardrobeCard 字段口径守点：${fail} 项未过`);
  process.exit(1);
}
console.log("WardrobeCard 字段口径守点：全部通过");
