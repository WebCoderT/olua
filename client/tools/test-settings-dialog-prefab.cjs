#!/usr/bin/env node
/**
 * SettingsDialog 手拼兜底清除的逻辑守点（#2213 子项，根即整窗形态）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 底板 / 两行 / 右上角 DialogCloseButton 全烘进 `SettingsDialog.prefab`，
 * Dialog 只 mountPrefab 写文案 + 绑语义 + 绑关闭键；缺 prefab / 缺件 fail-fast。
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
  const dialog = code(read("assets/ui/features/settings/SettingsDialog.ts"));
  const bodySrc = code(read("assets/ui/features/settings/SettingsDialogBody.ts"));

  // 1. 零手拼 UI：禁用的构造器与通用 UI 改写一律不许出现
  const uiBuild = /createActionRow|createNode\(|createLabel\(|createToneButton\(|createGlassPlate\(|paintRoundedPanel\(|addComponent\((Graphics|UITransform|Label|Button)|setContentSize\(|setPosition\(|setAnchor|fontSize\s*=|\.color\s*=|openFrame\(|const layout = \{/;
  check(!uiBuild.test(dialog), "SettingsDialog 无手拼 UI / openFrame / layout 几何常量");
  check(!/from "cc"[^\n]*\b(Label|Vec2|Size)\b|configs\/tokens|helpers\/UiHelper|helpers\/GameUiHelper|ToneKey/.test(dialog), "手拼专用 import 已清除");

  // 2. open() 只挂本体 prefab 根，没有「挂载失败 → 手拼」的兜底分支
  check(/open\(\) \{[\s\S]{0,120}this\.openStaticRoot\(\(\) => this\.mountPrefab\(\)\);/.test(dialog), "openStaticRoot 回调只调 mountPrefab");
  check(!/if \(this\.mountPrefab\(.*?\)\) return/.test(dialog), "无 if (mountPrefab) return 兜底分支");
  check(!/console\.warn\([\s\S]{0,200}退回/.test(dialog), "无退回手拼的 warn");

  // 3. mountPrefab 返回根节点 + fail-fast，且不写 UI 几何 / 不套壳
  check(/private mountPrefab\(\): Node \{/.test(dialog), "mountPrefab 返回 Node");
  const mount = /private mountPrefab\(\): Node \{([\s\S]*?)\n  \}/.exec(dialog);
  check(!!mount, "能定位 mountPrefab 方法体");
  if (mount) {
    const src = mount[1];
    check(!/return (true|false)/.test(src) && !/console\.warn/.test(src), "mountPrefab 无成功/失败返回值与 warn");
    check(/throw new Error\("\[settings-dialog\] SettingsDialogBody\.prefab 未注入/.test(src), "本体 prefab 未注入直接抛错");
    check(/if \(!view \|\| !view\.isComplete\(\)[\s\S]{0,240}throw new Error\("\[settings-dialog\] SettingsDialogBody @property 引用不全/.test(src), "Body 缺件直接抛错");
    check(/(?:instantiate|mountPrefab)\(prefab\)/.test(src) && /getComponent\(SettingsDialogBody\)/.test(src), "实例化本体并取 Body 组件");
    check(/bindRootCloseButton\(view\.closeButton, node\)/.test(src), "右上角关闭键走统一关闭广播");
    check(/view\.setTexts\(/.test(src), "只通过 Body.setTexts 写文案");
    check(/view\.selectButton\?\.onTap\(/.test(src) && /view\.logoutButton\?\.onTap\(/.test(src), "两行按钮语义各绑一次");
    check(!/new Size\(|\.addChild\(/.test(src), "mountPrefab 不写几何、不套外层壳");
    check(/return node;/.test(src), "mountPrefab 返回本体根");
  }

  // 4. Body 契约齐全：两行六件 + 右上角关闭键
  check(/selectNameNode|selectDescNode|selectButtonNode|logoutNameNode|logoutDescNode|logoutButtonNode/.test(bodySrc), "Body 声明两行六件 @property");
  check(/closeButtonNode:\s*Node\s*\|\s*null/.test(bodySrc) && /get closeButton\(\):\s*Button\s*\|\s*null/.test(bodySrc), "Body 声明右上角关闭键 @property");
  check(/return !!\(([\s\S]*?)\);/.test(bodySrc) && /this\.closeButton\b/.test(bodySrc), "Body.isComplete 覆盖七件齐全");
  check(!/createActionRow/.test(bodySrc), "Body 无手拼工厂残留（注释已剥离）");

  if (failures === 0) {
    console.log("PASS：SettingsDialog 手拼兜底清除逻辑守点（零手拼构造 / 无兜底分支 / 缺件 fail-fast / 根即整窗 / Body 契约）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
