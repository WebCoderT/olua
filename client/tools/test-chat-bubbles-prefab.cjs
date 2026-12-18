#!/usr/bin/env node
/**
 * 聊天气泡 prefab 化的逻辑守点（#2229 / #2213）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 气泡由 prefab 实例化，运行时只写动态文案、切 prefab 两态 active；
 * 堆叠交给 Layout，计数上限读 stack prefab 的静态样例槽位，缺注入 fail-fast。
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
  const bubbles = code(read("assets/ui/core/ChatBubbles.ts"));
  const bubble = code(read("assets/ui/components/hud/ChatBubble.ts"));
  const game = code(read("assets/ui/Game.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = read("tools/lib/prefab-content.cjs");
  const generator = read("tools/gen-chat-bubble-prefabs.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 运行时零手拼 UI / 零静态几何 / 零 TS 截断
  const uiBuild = /UiHelper\.createNode|UiHelper\.createLabel|addComponent\(|setContentSize\(|setPosition\(|setAnchor(?:Point)?\(|fontSize\s*=|\.color\s*=|\.slice\(|textMaxLength|Graphics/;
  check(!uiBuild.test(bubbles), "ChatBubbles 无手拼 UI / 几何写入 / TS 截断");
  check(!/createNode\(|restack\(/.test(bubbles), "createNode / restack 已删除");
  check(!/new Node\(/.test(bubbles), "不再 new Node");

  // 2. 组合根注入 + prefab 实例化 + fail-fast
  check(/static setPrefab\(stackPrefab: Prefab \| null, bubblePrefab: Prefab \| null\)/.test(bubbles), "setPrefab 收两份 prefab");
  check(/throw new Error\("\[chat-bubbles\] ChatBubbleStack \/ ChatBubble prefab 未注入"\)/.test(bubbles), "缺注入直接抛错");
  check(/const stack = instantiate\(stackPrefab\)/.test(bubbles), "容器由 stackPrefab 实例化");
  check(/const node = instantiate\(this\.bubblePrefab\)/.test(bubbles), "气泡由 bubblePrefab 实例化");
  check(/hideStaticPreview\(stack\)/.test(bubbles), "静态样例只切 active");
  check(/stack\.children\.filter\(\(child\) => child\.name\.includes\("_static_"\)\)\.length/.test(bubbles), "最大数量读 prefab 静态槽位");
  check(/LayerManager\.addToGameLayer\(stack\)/.test(bubbles), "容器挂在 Game 层");
  check(/throw new Error\("\[chat-bubbles\] ChatBubble @property 引用不全"\)/.test(bubbles), "气泡缺件 fail-fast");

  // 3. 文案与生命周期口径
  check(/bubble\.apply\(this\.caption\(entry\)\)/.test(bubbles), "实例化后只写动态文案");
  check(/bubble\.setPrivate\(entry\.channel === "private"\)/.test(bubbles), "世界 / 私聊只切 prefab 两态 active");
  check(/guildPrefix\.split\("\{guild\}"\)/.test(bubbles) && /privateTo\.split\("\{name\}"\)/.test(bubbles), "帮会前缀 / 私聊箭头口径不变");
  check(/setTimeout\(\(\) => this\.remove\(node\), LIFETIME_MS\)/.test(bubbles), "每条气泡保留独立自毁计时器");
  check(/static setSuppressed\(value: boolean\)/.test(bubbles) && /static reset\(\): void/.test(bubbles), "setSuppressed / reset 保留");
  check(/this\.stack\.destroy\(\)/.test(bubbles), "reset 销毁容器，不留旧 Layout");

  // 4. ChatBubble 组件：apply 只写文本，setPrivate 只切 active
  const applyBody = bubble.match(/public apply\(caption: string\): void \{([\s\S]*?)\n  \}/);
  check(!!applyBody && /label\.string = caption/.test(applyBody[1]), "apply 只写 Label.string");
  check(!!applyBody && !/(setPosition|setContentSize|fontSize|\.color\s*=|addComponent)/.test(applyBody[1]), "apply 不碰几何 / 字号 / 颜色");
  check(/this\.bgWorldNode\.active = !isPrivate/.test(bubble) && /this\.bgPrivateNode\.active = isPrivate/.test(bubble), "setPrivate 只切两态 active");
  check(/isComplete\(\): boolean/.test(bubble), "组件提供 isComplete 供调用方 fail-fast");

  // 5. Game 组合根注入
  check(/chatBubbleStackPrefab: Prefab \| null = null/.test(game) && /chatBubblePrefab: Prefab \| null = null/.test(game), "Game 声明两份 prefab 引用");
  check(/ChatBubbles\.setPrefab\(this\.chatBubbleStackPrefab, this\.chatBubblePrefab\)/.test(game), "Game.start 注入 ChatBubbles");
  check(/ChatStore[\s\S]{0,200}ChatBubbles\.show/.test(game), "ChatStore 消息出口接线保留");

  // 6. 登记 / 生成器 / 静态预览
  check(/ChatBubble: "system"/.test(catalog) && /ChatBubbleStack: "system"/.test(catalog), "prefab 分类登记");
  check(/"hud\/ChatBubble\.prefab": 0/.test(baseline) && /"hud\/ChatBubbleStack\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/prefab: "ChatBubbleStack\.prefab"[\s\S]{0,240}sample: "chat_bubble_static_sample"/.test(content), "prefab-content 槽位登记");
  check(/buildBubblePrefab\(\)/.test(generator) && /buildStackPrefab\(\)/.test(generator) && /patchGameScene\(\)/.test(generator), "生成器烘两份 prefab 并 patch 场景");
  check(!/sample:\s*"chat_bubble_static_sample"/.test(staticPreviews), "静态预览生成器没有旧气泡内联样例");

  if (failures === 0) {
    console.log("PASS：聊天气泡 prefab 化逻辑守点（注入 / 实例化 / Layout / active / fail-fast / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
