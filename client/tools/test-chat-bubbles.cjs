/**
 * 聊天气泡接线守点（#1857）
 *
 * #395 设计了「聊天窗关着时新消息在左上角冒气泡」，ChatBubbles 实现完整、
 * 但 show() 长期零调用（组合根漏订阅）。本守点盯住三件事：
 *  A. ChatStore 有 onMessage(entry) 专用通道，且只推「非自己」的消息；
 *  B. Game 组合根订阅了它并接 ChatBubbles.show，离场先退订；
 *  C. ChatDialog 开合仍挂起/恢复气泡（抑制语义不丢）。
 *
 * 反证：把 B 的订阅行改坏，同一判定必须红——证明守点抓得住回归。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

/** 判定 B 的纯函数（真实源码与反证副本共用，保证反证有效） */
const wired = (game) =>
  /ChatStore\.onMessage\(\(entry\) => ChatBubbles\.show\(entry\)\)/.test(game) &&
  /this\.offChatBubble = ChatStore\.onMessage/.test(game) &&
  /this\.offChatBubble\?\.\(\)/.test(game);

try {
  const store = read("assets/ui/core/ChatStore.ts");
  const game = read("assets/ui/Game.ts");
  const dialog = read("assets/ui/components/dialogs/ChatDialog.ts");
  const bubbles = read("assets/ui/core/ChatBubbles.ts");

  console.log("— A. ChatStore.onMessage 通道 —");
  check("ChatStore 有 onMessage(listener)", /static onMessage\(listener: \(entry: ChatEntry\) => void\)/.test(store));
  check("messageListeners 在 reset 里清空", /this\.messageListeners = \[\]/.test(store));
  const applyAt = store.indexOf("static applyEntry(entry: ChatEntry)");
  const apply = applyAt >= 0 ? store.slice(applyAt, store.indexOf("\n  }", applyAt)) : "";
  check("applyEntry 里对非自己的消息推给 messageListeners", /entry\.from\.accountId !== this\.selfAccountId/.test(apply) && /for \(const listener of this\.messageListeners\) listener\(entry\)/.test(apply));

  console.log("— B. Game 组合根接线 —");
  check("Game 接了 ChatStore.onMessage → ChatBubbles.show", wired(game), "订阅行缺失或退订缺失");

  console.log("— C. 弹窗抑制语义 —");
  check("ChatDialog 打开时挂起气泡", /ChatBubbles\.setSuppressed\(true\)/.test(dialog));
  check("ChatDialog 关闭时恢复气泡", /ChatBubbles\.setSuppressed\(false\)/.test(dialog));
  check("ChatBubbles.show 内部认 suppressed", /if \(this\.suppressed\) return/.test(bubbles));
  check("Game 退场清气泡节点", /ChatBubbles\.reset\(\)/.test(game));

  console.log("— D. 反证 —");
  const broken = game.replace("this.offChatBubble = ChatStore.onMessage((entry) => ChatBubbles.show(entry));", "");
  check("反证：订阅行删掉后 wired 判定必须红", broken !== game && !wired(broken));
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ 聊天气泡守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 聊天气泡守点：onMessage 通道 / Game 订阅与退订 / 弹窗抑制 / 反证均通过（#1857）");
