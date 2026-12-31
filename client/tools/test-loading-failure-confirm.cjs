#!/usr/bin/env node
/**
 * 加载场景异常提示守点（#2424）
 *
 * Loading 的失败 / 异常提示复用通用确认框 `ui/features/shell/ConfirmDialog.prefab`：
 * 旧的专用失败面板引用（failurePanelNode / failureDetailNode / failureRetryNode）已移除，
 * 改为 `confirmDialogPrefab` 注入 + `new ConfirmDialog({...})` 弹提示（确定重试 / 取消返回登录）。
 * 只校验 TS 源码里的逻辑接线，不读 prefab / 场景。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const loading = code(read("assets/ui/Loading.ts"));
  const texts = read("assets/configs/texts.ts");

  // 1. 旧失败面板引用全部移除，不留死属性
  check(!/failurePanelNode|failureDetailNode|failureRetryNode/.test(loading), "Loading.ts 已移除旧失败面板三件引用");
  check(!/loading_failure_panel/.test(loading), "Loading.ts 不按节点名找旧失败面板");

  // 2. ConfirmDialog.prefab 接线：@property + 注入 + isComplete 校验
  check(/@property\(\{ type: Prefab \}\)\s*\n\s*public confirmDialogPrefab: Prefab \| null = null;/.test(loading), "confirmDialogPrefab 为 @property Prefab");
  check(/ConfirmDialogBody\.setPrefab\(this\.confirmDialogPrefab\)/.test(loading), "start 注入 ConfirmDialogBody.setPrefab");
  const isComplete = /private isComplete\(\): boolean \{([\s\S]*?)\n  \}/.exec(loading);
  check(!!isComplete && /this\.confirmDialogPrefab/.test(isComplete[1]), "isComplete 校验 confirmDialogPrefab");

  // 3. 失败 / 异常统一走 ConfirmDialog：标题、明细、确定=重试、取消=返回登录
  check(/new ConfirmDialog\(\{/.test(loading), "Loading.ts 用 new ConfirmDialog 弹异常提示");
  check(/title: getText\("progress_failed_title"\)/.test(loading), "标题用 progress_failed_title（加载失败）");
  check(/message: truncate\(message, 200\)/.test(loading), "正文写失败明细并截断");
  check(/confirmText: getText\("progress_config_retry"\)/.test(loading), "确定键文案 = 重试");
  check(/cancelText: getText\("progress_back_login"\)/.test(loading), "取消键文案 = 返回登录");
  check(/onConfirm:[\s\S]{0,80}retryIfFailed\(\)/.test(loading), "确定回调走 retryIfFailed");
  check(/onCancel:[\s\S]{0,80}backToLogin\(\)/.test(loading), "取消回调走 backToLogin");
  check(/private backToLogin\(\): void \{[\s\S]{0,160}returnToLogin\(\)/.test(loading), "返回登录走 returnToLogin（清会话 + 回登录）");

  // 4. 两条失败路径都弹框：配置拉取失败 + 资源加载 catch
  const configFailure = /private showConfigFailure\(result: GameConfigLoadResult\): void \{([\s\S]*?)\n  \}/.exec(loading);
  check(!!configFailure && /this\.showFailureDialog\(/.test(configFailure[1]), "配置失败走 showFailureDialog");
  check(/catch \(error\) \{[\s\S]{0,260}this\.showFailureDialog\(/.test(loading), "资源加载异常（catch）也弹确认框");

  // 5. 零手拼：Loading.ts 不自己建节点 / 组件 / 改样式
  check(!/new Node\(|addComponent\(|setContentSize\(|setPosition\(/.test(loading), "Loading.ts 无手拼 UI（全在 prefab / 场景）");

  // 6. 文案键在册
  check(/progress_back_login:\s*"返回登录"/.test(texts), "texts 登记 progress_back_login");
  check(/progress_failed_title:\s*"加载失败"/.test(texts), "texts 登记 progress_failed_title");
  check(/progress_config_retry:\s*"重试"/.test(texts), "texts 登记 progress_config_retry");

  if (failures === 0) {
    console.log("PASS：加载场景异常提示改用 ConfirmDialog.prefab（旧失败面板引用清零 / 接线 / 两条失败路径 / 零手拼 / 文案键）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
