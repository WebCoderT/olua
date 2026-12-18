#!/usr/bin/env node
/**
 * 生成聊天气泡 prefab：ChatBubble.prefab + ChatBubbleStack.prefab（#2229 / #2213）
 *
 * 改前 `ChatBubbles.createNode()` 运行时 `new Node` + `Graphics.roundRect` + `Label` 手拼，
 * 还写 `fontSize` / `lineHeight` / `setPosition`；编辑器里看不到气泡。
 * 现在：
 * - `ChatBubble.prefab`：世界 / 私聊两态圆角底板（含边框）、正文 TextLabel 实例、
 *   SHRINK 截断口径全部烘死；组件 `apply()` 只写 `.string`。
 * - `ChatBubbleStack.prefab`：Game 层的 Vertical Layout 容器，位置 / 间距 / 三枚静态
 *   样例槽位烘死；运行时 `hideStaticPreview` 藏样例，新气泡交给 Layout 排布。
 *
 * 顺带幂等 patch `Game.scene` 的两个 prefab 字段（Game.start 注入 ChatBubbles）。
 * 用法：node client/tools/gen-chat-bubble-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, size, vec3 } = require("./lib/prefab-builder.cjs");
const { addGlassPanel } = require("./lib/lib-parts.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta、prefab 组件字段与场景引用三处同源 */
const BUBBLE_UUID = "ac1c251d-f32f-4e5a-9acf-42bf3e3aba5d";
const STACK_UUID = "2feea68f-6dfc-4443-bf69-03635abb705d";
const BUBBLE_REL = "ui/prefabs/hud/ChatBubble.prefab";
const STACK_REL = "ui/prefabs/hud/ChatBubbleStack.prefab";
const SCENE = "scenes/Game.scene";
const BUBBLE_COMP = scriptType("ui/components/hud/ChatBubble.ts.meta");

/** 几何快照 = 改造前的 ChatBubbles.layout.bubbles（.cjs 读不了 TS，改版面同步这里） */
const BUBBLE = { w: 430, h: 30, fontSize: T.fontSize.f12, radius: 6, lineHeight: 22 };
const STACK = { x: -660, y: 290, w: BUBBLE.w, h: BUBBLE.h * 3 + 4 * 2, spacing: 4, slots: 3 };
const SAMPLE_TEXT = "［行会］张三：世界频道的一条聊天气泡示例文字，超出宽度由 prefab 的 SHRINK 口径截断……";

function ensureMeta(rel, uuid, rootName) {
  const file = path.join(ASSETS, `${rel}.meta`);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({
      ver: "1.1.50", importer: "prefab", imported: true, uuid,
      files: [".json"], subMetas: {}, userData: { syncNodeName: rootName },
    }, null, 2) + "\n");
  }
}

function buildBubblePrefab() {
  const b = new PrefabBuilder("ChatBubble");
  // 左上锚点：与旧气泡一致（Layout 从容器顶边往下排）
  const root = b.group("ChatBubble", null, { w: BUBBLE.w, h: BUBBLE.h, anchor: [0, 1] });

  // 两态底板各自烘一份，边框与圆角走 lib/GlassPanel 的实例 override；运行时只切 active
  const bgWorld = addGlassPanel(b, root, {
    name: "chat_bubble_bg_world", w: BUBBLE.w, h: BUBBLE.h,
    radius: BUBBLE.radius, fill: T.surface[1], border: T.surface[3],
  });
  const bgPrivate = addGlassPanel(b, root, {
    name: "chat_bubble_bg_private", w: BUBBLE.w, h: BUBBLE.h,
    radius: BUBBLE.radius, fill: T.surface[1], border: T.line[3], active: false,
  });

  // 正文：overflow SHRINK（prefab 烘死截断口径），样例文案直接可见
  const text = b.text("chat_bubble_text", root, {
    x: 8, y: -BUBBLE.h / 2, w: BUBBLE.w - 16, h: BUBBLE.lineHeight,
    fontSize: BUBBLE.fontSize, lineHeight: BUBBLE.lineHeight,
    color: T.text[2], hAlign: 0, vAlign: 1, overflow: 2,
    text: SAMPLE_TEXT,
    index: 2, // 文字盖在两态底板之上
  });

  b.custom(BUBBLE_COMP, root, {
    bgWorldNode: { __id__: bgWorld },
    bgPrivateNode: { __id__: bgPrivate },
    textNode: { __id__: text },
  });

  const out = b.finish("ui/prefabs/hud");
  ensureMeta(BUBBLE_REL, BUBBLE_UUID, "ChatBubble");
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

function buildStackPrefab() {
  const b = new PrefabBuilder("ChatBubbleStack");
  const root = b.group("ChatBubbleStack", null, {
    x: STACK.x, y: STACK.y, w: STACK.w, h: STACK.h, anchor: [0, 1],
  });
  b.layout(root, { type: "vertical", resizeMode: 0, spacingY: STACK.spacing, align: true });

  // 三枚实例 = 编辑器里可见的满栈样式 + 运行时槽位上限（hideStaticPreview 只切 active）
  for (let i = 0; i < STACK.slots; i += 1) {
    b.instance(root, {
      rel: BUBBLE_REL,
      name: `chat_bubble_static_sample_${i + 1}`,
      overrides: [
        { node: "ChatBubble", path: ["_lpos"], value: vec3(0, 0) },
        { comp: "ChatBubble|cc.UITransform", path: ["_contentSize"], value: size(BUBBLE.w, BUBBLE.h) },
      ],
    });
  }

  const out = b.finish("ui/prefabs/hud");
  ensureMeta(STACK_REL, STACK_UUID, "ChatBubbleStack");
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 幂等 patch Game.scene：在 chatPickRowPrefab 后面补两个 prefab 字段，不改其他格式 */
function patchGameScene() {
  const file = path.join(ASSETS, SCENE);
  let src = fs.readFileSync(file, "utf8");
  if (/"chatBubbleStackPrefab"|"chatBubblePrefab"/.test(src)) {
    console.log(`patch ${SCENE} 已注入（幂等）`);
    return;
  }
  const anchor = /("chatPickRowPrefab": \{\s*"__uuid__": "[^"]+",\s*"__expectedType__": "cc\.Prefab"\s*\})/;
  const found = src.match(anchor);
  if (!found) throw new Error(`${SCENE}: 找不到 chatPickRowPrefab 字段`);
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const addition = [
    ",", eol,
    "    \"chatBubbleStackPrefab\": {", eol,
    `      "__uuid__": "${STACK_UUID}",`, eol,
    "      \"__expectedType__\": \"cc.Prefab\"", eol,
    "    },", eol,
    "    \"chatBubblePrefab\": {", eol,
    `      "__uuid__": "${BUBBLE_UUID}",`, eol,
    "      \"__expectedType__\": \"cc.Prefab\"", eol,
    "    }",
  ].join("");
  src = src.replace(anchor, `${found[1]}${addition}`);
  fs.writeFileSync(file, src);
  console.log(`patch ${SCENE} 注入两个 prefab 引用`);
}

buildBubblePrefab();
buildStackPrefab();
patchGameScene();
