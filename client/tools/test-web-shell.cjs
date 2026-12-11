#!/usr/bin/env node
/**
 * Web 页面外壳守点（#2135 建）
 *
 * 守两件事：
 * 1. 浏览器标题只显示项目名（构建模板 index.ejs 里不能再出现 `Cocos Creator` 前缀）；
 * 2. 启动遮罩 #oluaBoot 用自有 logo + 名称盖住引擎默认 splash，且展示时长盖过引擎
 *    splashScreen.totalTime（构建产物 src/settings.json 里是 2000ms）—— 否则淡出时
 *    会露出半秒 Cocos logo。
 *
 * 这是页面层（构建模板）而非 Cocos 场景 UI：引擎设置文件会被编辑器回写覆盖，
 * 所以只在 index.ejs / style.css 加遮罩，不动 client/assets。
 *
 * 反证：标题回退 / 启动层删掉 / logo 路径改错，audit() 都必须判红。
 *
 * 用法：node client/tools/test-web-shell.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const TPL = path.join(ROOT, "client/build-templates/web-desktop");
const INDEX = path.join(TPL, "index.ejs");
const CSS = path.join(TPL, "style.css");
const LOGO = path.join(TPL, "logo-256.png");

let pass = 0;
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去 HTML / CSS 注释，避免把说明文字里的 "Cocos Creator" 当成真标题 */
const stripComments = (src) => src.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

const indexSrc = fs.readFileSync(INDEX, "utf8");
const cssSrc = fs.readFileSync(CSS, "utf8");

function audit(indexRaw, cssRaw) {
  const out = [];
  const index = stripComments(indexRaw);
  const css = stripComments(cssRaw);

  // ① 标题
  if (!/<title>\s*<%=\s*projectName\s*%>\s*<\/title>/.test(index)) {
    out.push("标题不是 `<%= projectName %>`（构建时应该正好是 olua）");
  }
  if (/Cocos\s*Creator/i.test(index)) {
    out.push("index.ejs 仍带 Cocos Creator 字样（浏览器标题会带引擎前缀）");
  }

  // ② 启动层
  if (!/id="oluaBoot"/.test(index)) out.push("启动遮罩 #oluaBoot 不存在");
  if (!/<img[^>]*class="oluaBoot__logo"[^>]*src="logo-256\.png"/.test(index)) {
    out.push("启动遮罩没用自有 logo（logo-256.png）");
  }
  if (!/<div class="oluaBoot__name">\s*olua\s*<\/div>/.test(index)) {
    out.push("启动遮罩没显示名称 olua");
  }
  if (!/#oluaBoot\s*\{[\s\S]*?opacity:\s*1/.test(css) || !/#oluaBoot\.is-hidden\s*\{\s*opacity:\s*0/.test(css)) {
    out.push("启动遮罩缺少淡出样式（#oluaBoot / .is-hidden）");
  }

  // ③ 展示时长必须盖过引擎 splash（totalTime = 2000ms）
  // 贪婪取到「最后一个」延时（2200）—— 非贪婪会先撞上内层移除节点的 600ms
  const hide = /setTimeout\(function \(\) \{\s*if \(!boot[\s\S]*boot\.classList\.add\("is-hidden"\)[\s\S]*\},\s*(\d+)\)/.exec(index);
  if (!hide) {
    out.push("找不到启动遮罩的淡出定时器");
  } else if (Number(hide[1]) <= 2000) {
    out.push(`淡出延时 ${hide[1]}ms 没有盖过引擎 splash 的 2000ms（会露出 Cocos logo）`);
  }
  return out;
}

// 主断言
const problems = audit(indexSrc, cssSrc);
for (const p of problems) check(false, p);
check(problems.length === 0, "网页外壳：标题与启动遮罩全部就位");
check(fs.existsSync(LOGO), "自有 logo 文件存在（logo-256.png）");

// 反证：必须基于同一份「去注释后」的文本做替换，否则替换点可能落在注释里
{
  const raw = stripComments(indexSrc);
  const broken = raw.replace("<title><%= projectName %></title>", "<title>Cocos Creator | <%= projectName %></title>");
  check(broken !== raw, "反证 A 替换点存在（标题）");
  const p = audit(broken, cssSrc);
  check(p.some((x) => x.includes("标题不是")), "反证 A：标题回退到 Cocos Creator → 判红", p.join("；") || "居然全绿");
}
{
  const raw = stripComments(indexSrc);
  const broken = raw.replace('id="oluaBoot"', 'id="bootGone"');
  check(broken !== raw, "反证 B 替换点存在（启动层）");
  const p = audit(broken, cssSrc);
  check(p.some((x) => x.includes("启动遮罩 #oluaBoot 不存在")), "反证 B：删掉启动遮罩 → 判红", p.join("；") || "居然全绿");
}
{
  const raw = stripComments(indexSrc);
  const broken = raw.replace('src="logo-256.png"', 'src="cocos-logo.png"');
  check(broken !== raw, "反证 C 替换点存在（logo 路径）");
  const p = audit(broken, cssSrc);
  check(p.some((x) => x.includes("没用自有 logo")), "反证 C：logo 路径改错 → 判红", p.join("；") || "居然全绿");
}

console.log(`\n${fail === 0 ? "✓" : "✗"} Web 页面外壳：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
