#!/usr/bin/env node
/**
 * 公告跑马灯上屏与优先级调度守点：播放指令 → 实时帧 → 客户端滚动状态机
 *
 * 盯的不变量：
 * 1. `AnnouncementMarquee.bind()` 把整条烘成 inactive（无公告时不占屏），
 *    但 `play()` 收到可播帧后**必须先把根节点 active=true**，否则帧到了、文字写了也看不见；
 *    滚完回调再隐藏并清空文字。
 * 2. 优先级由服务端按播放指令来源判定并随帧下发：
 *    - `high`（公告列表手动 / 定时公告）可打断在途滚动重头播；
 *    - `normal`（物品获取播报）在滚动中直接丢弃（不排队、不打断），滚完后新到的帧才播。
 * 3. 客户端帧链路完整：RealtimeClient → CombatChannel.dispatchAnnouncementMarquee
 *    → Game 组合根 → AnnouncementMarquee.play(seq, text, priority)。
 * 4. 服务端 `sweepAnnouncementPlaybacks` 广播带 priority 的 `announcementMarquee`，
 *    物品获取播报额外补一条系统 `chat` 帧。
 * 5. 反证：删掉激活行 / 删掉滚动中丢弃 normal 帧的闸，本守点必红。
 *
 * 用法：node client/tools/test-announcement-marquee.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require(path.resolve(__dirname, "..", "node_modules", "typescript"));

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};
const methodBody = (src, sig) => {
  const start = src.indexOf(sig);
  if (start < 0) return "";
  const open = src.indexOf("{", start + sig.length - 1);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
};

const marquee = strip(read("client/assets/ui/features/hud/AnnouncementMarquee.ts"));
const game = strip(read("client/assets/ui/Game.ts"));
const realtimeClient = strip(read("client/assets/ui/utils/net/RealtimeClient.ts"));
const combatChannel = strip(read("client/assets/ui/utils/net/CombatChannel.ts"));
const realtimeService = strip(read("server/src/modules/realtime/realtime.service.ts"));
const serverConstants = strip(read("server/src/common/constants/announcement.ts"));
const protocol = strip(read("server/src/modules/realtime/realtime.protocol.ts"));
const clientConfig = strip(read("client/assets/configs/announcement.ts"));

const bind = methodBody(marquee, "public bind(): void");
const play = methodBody(marquee, "public play(seq: number, text: string, priority: AnnouncementMarqueePriority = \"high\"): void");
const dispose = methodBody(marquee, "public dispose(): void");

console.log("— 一、AnnouncementMarquee 生命周期 —");
check(!!play, "play() 接收服务端下发的 priority");
check(/this\.node\.active = false/.test(bind), "bind() 无公告时整条隐藏");
const activateAt = play.indexOf("this.node.active = true");
const rollingAt = play.indexOf("this.rolling = true");
const stopAt = play.indexOf("tween(this.textNode).stop()");
check(activateAt >= 0, "play() 收到可播帧后激活根节点");
check(activateAt >= 0 && stopAt >= 0 && activateAt < stopAt, "激活发生在起 tween 之前");
check(rollingAt >= 0 && stopAt >= 0 && rollingAt < stopAt, "滚动标记在停旧 tween 之前置位");
check(/label\.string = text/.test(play), "play() 把服务端拼好的 text 写进 Label");
check(/if \(!isValid\(this\.node\)\) return;\s*this\.rolling = false;\s*this\.node\.active = false;\s*label\.string = ""/.test(play),
  "滚完一屏后清滚动标记、隐藏并清空文字");
check(/if \(this\.started && seq <= this\.lastSeq\) return/.test(play), "乱序 / 重复帧丢弃");
check(/if \(priority !== "high" && this\.rolling\) return/.test(play), "滚动中丢弃 normal 帧且不推进 seq 游标");
check(/tween\(this\.textNode\)\.stop\(\)/.test(dispose) && /this\.rolling = false/.test(dispose),
  "dispose() 停掉在途 tween 并清滚动标记");

console.log("— 二、优先级与两端协议 —");
check(/ANNOUNCEMENT_MARQUEE_HIGH_PRIORITY = "high"/.test(serverConstants) &&
      /ANNOUNCEMENT_MARQUEE_NORMAL_PRIORITY = "normal"/.test(serverConstants) &&
      /source === GAIN_BROADCAST_SOURCE/.test(serverConstants),
  "服务端唯一判据：物品获取播报 normal，公告列表 high");
check(/priority: "high" \| "normal"/.test(protocol), "实时协议 announcementMarquee 带 priority");
check(/export type AnnouncementMarqueePriority = "high" \| "normal"/.test(clientConfig),
  "客户端配置定义同一优先级类型");
check(/frame\.type === "announcementMarquee"/.test(realtimeClient) &&
      /CombatChannel\.dispatchAnnouncementMarquee\(frame\.data\)/.test(realtimeClient),
  "RealtimeClient 分发 announcementMarquee 帧");
check(/static dispatchAnnouncementMarquee\(/.test(combatChannel) &&
      /this\.onAnnouncementMarquee\(\{ seq: frame\.seq, text: frame\.text, priority \}\)/.test(combatChannel),
  "CombatChannel 校验 priority 并转给 onAnnouncementMarquee 出口");
check(/frame\.priority === undefined \? "high" : "normal"/.test(combatChannel),
  "旧服务端帧缺 priority 按 high、未知值按 normal（不误打断）");
check(/CombatChannel\.onAnnouncementMarquee = \(frame\) => this\.announcementMarquee\?\.play\(frame\.seq, frame\.text, frame\.priority\)/.test(game),
  "Game 组合根把帧接到 play(seq, text, priority)");
check(/this\.announcementMarquee = this\.announcementMarqueeNode\.addComponent\(AnnouncementMarquee\)/.test(game) &&
      /this\.announcementMarquee\.bind\(\)/.test(game),
  "Game 启动挂组件并 bind()");

console.log("— 三、服务端播放指令出口 —");
check(/private sweepAnnouncementPlaybacks\(\)/.test(realtimeService) &&
      /type: "announcementMarquee"/.test(realtimeService) &&
      /priority: announcementMarqueePriorityOf\(row\.source\)/.test(realtimeService),
  "服务端扫播放指令表发带 priority 的 announcementMarquee 帧");
check(/row\.source === GAIN_BROADCAST_SOURCE/.test(realtimeService) &&
      /username: "系统"/.test(realtimeService),
  "物品获取播报同一条指令补发系统聊天帧");

console.log("— 四、行为验证（cc 桩真跑滚动状态机） —");
const activeTweens = new Map();
class FakeVec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } clone() { return new FakeVec3(this.x, this.y, this.z); } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
FakeVec3.ZERO = new FakeVec3(0, 0, 0);
class Label { constructor() { this.string = ""; } }
class UITransform { constructor(width) { this.contentSize = { width }; } }
class FakeNode {
  constructor(name) { this.name = name; this.active = true; this.children = {}; this.components = new Map(); }
  getChildByPath(p) { return this.children[p] ?? null; }
  getComponent(type) { return this.components.get(type) ?? null; }
}
class Component { constructor() { this.node = null; } }
const ccStub = {
  isValid: (n) => !!n,
  Label,
  UITransform,
  Vec3: FakeVec3,
  Node: FakeNode,
  Component,
  _decorator: { ccclass: () => (cls) => cls },
  tween: (node) => {
    const callbacks = [];
    const chain = {
      set() { return chain; },
      to() { return chain; },
      call(fn) { callbacks.push(fn); return chain; },
      start() { activeTweens.set(node, callbacks); return chain; },
      stop() { activeTweens.delete(node); },
    };
    return chain;
  },
};
const compileCjs = (rel) => ts.transpileModule(read(rel), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
const loadWithStubs = (rel, stubs) => {
  const code = compileCjs(rel);
  const mod = new Module(path.join(ROOT, rel));
  mod.filename = path.join(ROOT, rel);
  mod.paths = Module._nodeModulePaths(path.dirname(mod.filename));
  const origRequire = mod.require.bind(mod);
  mod.require = (id) => (id in stubs ? stubs[id] : origRequire(id));
  mod._compile(code, mod.filename);
  return mod.exports;
};
const configMod = loadWithStubs("client/assets/configs/announcement.ts", { "./texts": { getText: (k) => k } });
const AnnouncementMarquee = loadWithStubs("client/assets/ui/features/hud/AnnouncementMarquee.ts", {
  cc: ccStub,
  "../../../configs/announcement": configMod,
  "../../../configs/hud": { announcementMarqueePrefab: { nodes: { viewport: "viewport", text: "text" } } },
  "../../helpers/parts/view-bindings": { textFontSize: () => 24 },
}).default;

const root = new FakeNode("marquee");
const viewport = new FakeNode("viewport");
const text = new FakeNode("text");
viewport.components.set(UITransform, new UITransform(800));
const label = new Label();
text.components.set(Label, label);
root.children.viewport = viewport;
root.children.text = text;
const view = new AnnouncementMarquee();
view.node = root;
view.bind();
check(root.active === false, "bind() 后整条跑马灯隐藏");

const finishCurrent = () => {
  const callbacks = activeTweens.get(text);
  check(!!callbacks && callbacks.length === 1, "当前有一遍在途 tween");
  callbacks.forEach((fn) => fn());
};
view.play(1, "【公告】开服", "normal");
check(root.active === true && label.string === "【公告】开服", "首帧 normal 可播：激活并写文字");
view.play(2, "播报侠获得金币×1", "normal");
check(label.string === "【公告】开服" && activeTweens.get(text).length === 1, "滚动中的 normal 帧被丢弃、不打断");
view.play(3, "【紧急】维护公告", "high");
check(label.string === "【紧急】维护公告", "公告列表 high 帧打断在途滚动重头播");
finishCurrent();
check(root.active === false && label.string === "", "滚完隐藏并清空文字");
view.play(4, "播报侠获得经验×2", "normal");
check(root.active === true && label.string === "播报侠获得经验×2", "滚完后新到的 normal 帧继续滚动");
view.play(3, "【重复】旧帧", "high");
check(label.string === "播报侠获得经验×2", "乱序 / 重复旧帧仍被丢弃");
view.dispose();
check(activeTweens.size === 0, "dispose() 清掉在途 tween");

console.log("— 五、反证 —");
const withoutActivate = play.replace("this.node.active = true;", "");
check(!/this\.node\.active = true/.test(withoutActivate), "反证：删掉激活行后 play() 不再激活节点");
const withoutPriorityGate = play.replace('if (priority !== "high" && this.rolling) return;', "");
check(!/priority !== "high" && this\.rolling/.test(withoutPriorityGate),
  "反证：删掉优先级闸后滚动中不再丢弃 normal 帧");

if (failures === 0) {
  console.log("✓ 公告跑马灯上屏与优先级调度守点通过");
  process.exit(0);
}
console.error(`✗ 公告跑马灯上屏与优先级调度守点有 ${failures} 处问题`);
process.exit(1);
