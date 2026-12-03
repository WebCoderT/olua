#!/usr/bin/env node
/**
 * olua-ui 设计稿三重验证：标签配对 + 溢出审计 + 可见英文扫描 + 截图
 *
 * 用法：
 *   node verify.mjs screens/04-hud.html                    # 默认态
 *   node verify.mjs screens/02-role-select.html --state=create,manage,empty
 *   node verify.mjs screens/*.html --shots /tmp/ui-shots   # 批量 + 截图目录
 *
 * 判据（照 olua 终审口径，勿改）：
 * - 配对：栈配对，void 元素不入栈，script/style 内容跳过
 * - 溢出：1920×1080，排除 .stage-bg（刻意出血 scale 1.02），
 *         排除被 overflow:auto/scroll 祖先裁切的元素（设计内滚动）
 * - 英文：body 可见文本中的 ASCII 单词（≥2 字母），键名 Ctrl/ESC 等走 --allow 白名单
 * - 每个 #state 变体必须全新加载验证（同文档二次导航不重跑内联脚本）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

/* ── playwright 定位：PW env 优先，其次本机已知路径 ── */
function loadPW() {
  try { return require('playwright-core'); } catch {}
  const candidates = [
    process.env.PW_DIR && path.join(process.env.PW_DIR, 'node_modules', 'playwright-core'),
    '/private/tmp/pw/node_modules/playwright-core',
  ].filter(Boolean);
  for (const c of candidates) { try { return require(c); } catch {} }
  throw new Error('找不到 playwright-core，设 PW_DIR=<安装目录> 重试');
}
function findChromium() {
  const cache = process.env.HOME + '/Library/Caches/ms-playwright';
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell')).sort().reverse();
    for (const d of dirs) {
      const p = path.join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell');
      if (fs.existsSync(p)) return p;
    }
  }
  return undefined; // 让 playwright 自己找
}

/* ── 1. 标签配对 ── */
const VOID = new Set(['img','br','hr','input','meta','link','source','area','base','col','embed','track','wbr']);
function checkTags(html) {
  const errs = []; const stack = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|<!--([\s\S]*?)-->/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[3] !== undefined) continue;              // 注释
    const tag = m[1].toLowerCase();
    if (tag === 'script' || tag === 'style') {
      // 跳过内容体，避免 <> 误判
      const close = html.indexOf('</' + tag, re.lastIndex);
      if (close === -1) { errs.push(tag + ' 未闭合'); break; }
      re.lastIndex = html.indexOf('>', close) + 1;
      continue;
    }
    if (m[0].startsWith('</')) {
      if (VOID.has(tag)) continue;
      if (stack.length && stack[stack.length - 1] === tag) stack.pop();
      else errs.push(tag);
    } else {
      if (!m[0].endsWith('/>') && !VOID.has(tag)) stack.push(tag);
    }
  }
  return { errs, unclosed: stack };
}

/* ── 2. 溢出审计（在浏览器里跑） ── */
const OVERFLOW_JS = () => {
  const out = [];
  for (const el of document.querySelectorAll('.stage-inner *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (el.closest('.stage-bg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 1922 && r.bottom <= 1082) continue;
    let clipped = false, a = el.parentElement;
    while (a && !a.classList.contains('stage-inner')) {
      const acs = getComputedStyle(a);
      if (/(auto|scroll)/.test(acs.overflowY) || /(auto|scroll)/.test(acs.overflowX)) {
        const ar = a.getBoundingClientRect();
        if (r.bottom > ar.bottom + 1 || r.right > ar.right + 1) { clipped = true; break; }
      }
      a = a.parentElement;
    }
    if (!clipped) out.push(((el.className && el.className.toString()) || el.tagName).slice(0, 40)
      + ' r=' + Math.round(r.right) + ',b=' + Math.round(r.bottom));
    if (out.length >= 6) break;
  }
  return out;
};

/* ── 3. 可见英文扫描 ── */
const LATIN_JS = allow => {
  const text = document.body.innerText || '';
  const words = text.match(/[A-Za-z]{2,}/g) || [];
  return [...new Set(words)].filter(w => !allow.includes(w));
};

/* ── 主流程 ── */
async function main() {
  const OPTS = ['state', 'shots', 'allow', 'wait'];
  const args = process.argv.slice(2);
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--') && OPTS.includes(args[i].slice(2))) i++;  // 跳过选项值
    else if (!args[i].startsWith('--')) files.push(args[i]);
  }
  const get = (k, d) => {
    const eq = args.find(a => a.startsWith('--' + k + '='));
    if (eq) return eq.slice(k.length + 3);
    const i = args.indexOf('--' + k);
    return i >= 0 ? args[i + 1] : d;
  };
  const states = get('state', '').split(',').filter(Boolean);
  const shots = get('shots', null);
  // 白名单：键名 + 游戏名 Olua（品牌名，中文界面里唯一保留的拉丁词）
  const allow = get('allow', 'ESC,Ctrl,Esc,Shift,Olua,HUD,BAG,KB,GM,Boss,BOSS').split(',').map(s => s.trim());
  const WAIT = parseInt(get('wait', '700'), 10);   // 有入场动画的页加大，如 01-login 用 3000

  const pw = loadPW();
  const b = await pw.chromium.launch({ executablePath: findChromium() });
  let bad = 0;

  for (const file of files) {
    const variants = states.length ? states : [''];
    for (const st of variants) {
      const url = 'file://' + path.resolve(file) + (st ? '#state=' + st : '');
      const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
      const jsErrs = [];
      p.on('pageerror', e => jsErrs.push(e.message));
      await p.goto(url);                       // 每个变体全新加载
      await p.waitForTimeout(WAIT);

      const label = path.basename(file) + (st ? '#state=' + st : '');
      const over = await p.evaluate(OVERFLOW_JS);
      const latin = await p.evaluate(LATIN_JS, allow);
      const problems = [];
      if (over.length) problems.push('溢出: ' + over.join(' | '));
      if (latin.length) problems.push('英文: ' + latin.join(','));
      if (jsErrs.length) problems.push('jsErr: ' + jsErrs[0]);

      if (shots) {
        fs.mkdirSync(shots, { recursive: true });
        const tag = path.basename(file, '.html') + (st ? '-' + st : '');
        await p.screenshot({ path: path.join(shots, tag + '.png') });
      }
      if (problems.length) { bad++; console.log('✗ ' + label + '\n    ' + problems.join('\n    ')); }
      else console.log('✓ ' + label);
      await p.close();
    }
    // 标签配对（文件级，一次即可）
    const { errs, unclosed } = checkTags(fs.readFileSync(file, 'utf8'));
    if (errs.length || unclosed.length) { bad++; console.log('✗ ' + file + ' 配对错误: ' + errs.slice(0, 4) + ' 未闭合: ' + unclosed.slice(0, 4)); }
    else console.log('✓ ' + file + ' 标签配对');
  }
  await b.close();
  console.log(bad ? '=== ' + bad + ' 项异常 ===' : '=== 全部通过 ===');
  process.exit(bad ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
