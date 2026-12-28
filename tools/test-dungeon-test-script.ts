/**
 * 副本配置列表「测试脚本」列（#2398）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-dungeon-test-script.ts`（`make admin-test` 会带上）
 *
 * 这一列的价值是「点一下就能复制一条可直接发到游戏聊天框的测试指令」，
 * 最容易 quietly 坏掉的是三处：
 * 1. 前缀与服务端匹配侧脱钩（服务端改了 `#test_dungeon:`、页面还写死旧值 → 复制出去不生效）；
 * 2. 脚本没带行 id（所有行复制出同一条，或者手填旧编号）；
 * 3. 复制按钮被写权限挡住（只读管理员看不到复制口），或复制实现各自为政。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

const page = read("admin/src/pages/DungeonsPage.tsx");
const clipboard = read("admin/src/store/clipboard.ts");
const resetDialog = read("admin/src/components/ResetPasswordDialog.tsx");
const chatCommands = read("server/src/common/constants/chat-commands.ts");

// 一、列表列与行脚本
check((page.match(/>测试脚本<\/th>/g) ?? []).length === 1, "表头有且只有一列「测试脚本」");
check(page.includes("testScriptOf(item.id)"), "每行按行 id 生成测试脚本");
check(page.includes("`${testCommandPrefix}${dungeonId}`"), "脚本 = 指令前缀 + 当前行 id");

// 二、前缀与服务端同源（不写死到与匹配侧脱钩）
check(chatCommands.includes('TEST_DUNGEON: "test_dungeon"'), "服务端指令 key 是 test_dungeon");
check(chatCommands.includes('prefix: "#test_dungeon:"'), "服务端指令前缀是 #test_dungeon:");
check(page.includes('const TEST_DUNGEON_COMMAND_KEY = "test_dungeon"'), "管理端按服务端 key 取前缀");
check(page.includes("chatCommandsApi"), "管理端从只读指令接口读权威前缀");
check(page.includes("result.list.find((entry) => entry.key === TEST_DUNGEON_COMMAND_KEY)"), "按 key 定位测试进本指令");
check(page.includes("setTestCommandPrefix(command.prefix)"), "用服务端 prefix 生成脚本");
check(page.includes('const DEFAULT_TEST_DUNGEON_PREFIX = "#test_dungeon:"'), "接口不可用时的兜底前缀与服务端一致");

// 三、一键复制：共用剪贴板入口，只读也能复制
const copyCell = page.slice(page.indexOf(">测试脚本</th>"));
check(copyCell.includes("copyText(testScriptOf(item.id)"), "复制按钮复制该行的测试脚本");
const copyButtonMatch = copyCell.match(/<Button[\s\S]*?>\s*复制\s*<\/Button>/);
check(copyButtonMatch !== null, "行内有「复制」按钮");
check(copyButtonMatch !== null && !copyButtonMatch[0].includes("disabled={!canWrite}"), "复制不受写权限限制");
check(clipboard.includes("await navigator.clipboard.writeText(text)"), "统一入口写系统剪贴板");
check(clipboard.includes("toastSuccess(successMessage)"), "复制成功给页面提示");
check(clipboard.includes('toastError("复制失败，请手动选中复制")'), "复制失败提示手动复制");
check(resetDialog.includes('import { copyText } from "../store/clipboard"'), "重置口令弹窗复用同一份实现");
check(!resetDialog.includes("navigator.clipboard"), "重置口令弹窗不再自带一份复制实现");

// 四、使用说明
check(page.includes("测试模式不扣每日次数"), "列表说明写清测试模式不扣每日次数");

console.log(`PASS ${passed} checks`);
