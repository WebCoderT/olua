#!/usr/bin/env node
/**
 * Loading 失败面板 prefab 化的逻辑守点（#2213 / #2142）
 *
 * 只校验源码接线，不读场景 / prefab 的外观数据：
 * 底板 / 标题 / 明细 / 重试按钮全部烘进 Loading.scene 并默认隐藏，
 * Loading.ts 只切 active、写动态明细、绑一次重试；缺件直接抛错，不手拼兜底。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 守点基于剥注释后的源码，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const loading = code(read("assets/ui/Loading.ts"));
  const generator = read("tools/gen-loading-scene.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 运行时零手拼 UI / 零静态几何写入 / 零节点销毁
  const uiBuild = /GameUiHelper|UiHelper|createDialogPanel|createToneButton|createText\(|createLabel\(|createScrollView|createGlassPlate|paintRoundedPanel|new Node\(|addComponent\(|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=|\.destroy\(\)/;
  check(!uiBuild.test(loading), "Loading.ts 不再手拼 UI / 静态几何 / 销毁节点");
  check(!/from "\.\.\/configs\/scenes"|from "\.\.\/configs\/hudLayout"/.test(loading), "Loading.ts 不再读布局配置（几何归生成器）");

  // 2. 三个 @property + isComplete 缺件 fail-fast
  check(/failurePanelNode: Node \| null/.test(loading) && /failureDetailNode: Node \| null/.test(loading) && /failureRetryNode: Node \| null/.test(loading), "失败面板三件 @property 齐全");
  check(/private isComplete\(\): boolean \{[\s\S]{0,700}failureRetryNode\?\.getComponent\(ToneButton\)/.test(loading), "isComplete 校验节点与组件完整性");
  check(/if \(!this\.isComplete\(\)\) \{[\s\S]{0,220}throw new Error\(/.test(loading), "缺件直接 throw，无手拼兜底");
  check(!/console\.warn\([\s\S]{0,160}退回/.test(loading), "没有退回手拼的 warn 分支");

  // 3. 显示只切 active / 写 string / 绑一次；隐藏只切 active=false
  const show = loading.match(/private showConfigFailure\(result: GameConfigLoadResult\): void \{([\s\S]*?)\n  \}/);
  check(!!show, "showConfigFailure 存在");
  if (show) {
    const body = show[1];
    check(/panel\.active = true/.test(body), "失败面板只切 active = true");
    check(/detail\.string = truncate\(result\.message \?\? "", 200\)/.test(body), "明细只写动态 string");
    check(/if \(!this\.retryBound\) \{[\s\S]{0,180}retry\.onTap\(\(\) => this\.retryIfFailed\(\), this\)[\s\S]{0,80}this\.retryBound = true/.test(body), "重试事件只绑一次");
    check(!/addChild|setPosition|setContentSize|Label\.Overflow|new\b/.test(body), "showConfigFailure 内零建节点 / 零几何写入");
  }
  const hide = loading.match(/private destroyFailureDetail\(\): void \{([\s\S]*?)\n  \}/);
  check(!!hide && /if \(this\.failurePanelNode\) this\.failurePanelNode\.active = false;/.test(hide ? hide[1] : ""), "destroyFailureDetail 只切 active=false");

  // 4. 保留加载链路与失败文案逻辑
  check(/installNetwork\(\)/.test(loading) && /loadGameConfig\(\)/.test(loading) && /PreloadManager\.preloadGame\(/.test(loading), "网络 / 配置快照 / 预载链路不变");
  check(/getText\("progress_config_failed"\)/.test(loading) && /result\.reason === "contract"/.test(loading), "失败文案与契约分类不变");
  check(/function truncate\(/.test(loading), "明细截断逻辑保留");

  // 5. 生成器是唯一来源：烘隐藏面板 + 三件接线 + 稳定 id（二次幂等）
  check(/const failure = L\.failure/.test(generator), "生成器读 loadingLayout.failure");
  check(/b\.vectorPlate\(failure\.panel\.name, root, \{[\s\S]{0,320}active: false/.test(generator), "底板隐藏烘进 loading_ui");
  check(/getText\(failure\.title\.textKey\)/.test(generator), "静态标题烘进场景");
  check(/getText\("progress_config_retry"\)/.test(generator), "重试静态字烘进场景");
  check(/b\.toneButton\([\s\S]{0,320}\)\.node/.test(generator), "重试走 PrimaryButton 实例");
  check(/failurePanelNode: \{ __id__: failurePanel \}[\s\S]{0,320}failureDetailNode[\s\S]{0,240}failureRetryNode/.test(generator), "组件三件引用写进生成器");
  check(/createHash\("sha256"\)/.test(generator) && /sceneId\(builderKey\(i\)\)/.test(generator), "_id 按稳定键派生（生成器幂等）");
  check(!/Loading|loading_failure/.test(staticPreviews), "静态预览生成器无 Loading 旧样例");

  if (failures === 0) {
    console.log("PASS：Loading 失败面板 prefab 化逻辑守点（隐藏烘场景 / 只切 active / 写 string / 绑一次 / fail-fast / 幂等生成器）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
