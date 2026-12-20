#!/usr/bin/env node
/**
 * 零生成器守点（#2315）
 *
 * 用户强制规则：prefab / scene 静态 UI 必须手动在 Cocos 编辑器编辑；
 * 不允许使用生成器，不允许保留生成器代码，临时脚本用过即删。
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

const files = fs.readdirSync(ROOT);
const generators = files.filter((f) => /^gen-.*\.cjs$/.test(f));
check(generators.length === 0, `仓库不得保留 gen-*.cjs（实际 ${generators.join(", ") || "无"}）`);

const tests = files.filter((f) => /^test-.*\.cjs$/.test(f) && f !== "test-no-generators.cjs");
for (const name of tests) {
  const src = fs.readFileSync(path.join(ROOT, name), "utf8");
  check(!/gen-[A-Za-z0-9_-]+\.cjs/.test(src), `${name} 不得引用生成器`);
}

if (failures === 0) console.log("PASS：零生成器守点（无 gen-*.cjs、测试无生成器引用）。");
else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
