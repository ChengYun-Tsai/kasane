// KASANE. Phase 5.1 — Taiwan Traditional Chinese audit of user-visible text in the App's source.
// 1) Simplified-only characters (OpenCC STCharacters data);  2) Mainland-usage terms (curated list, with the
// Taiwan term). Scans js/**/*.js (not vendor), index.html, manifest.webmanifest. Comments are skipped.
// Usage: node tests/zh_audit.mjs [--json out.json]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simplifiedChars } from '../js/zhtw.js';
const ROOT = new URL('..', import.meta.url).pathname;
export const MAINLAND = [
  ['默認', '預設'], ['用戶', '使用者'], ['信息', '資訊'], ['網絡', '網路'], ['屏幕', '螢幕'], ['設置', '設定'], ['視頻', '影片'], ['軟件', '軟體'],
  ['硬件', '硬體'], ['數據', '資料'], ['鼠標', '滑鼠'], ['質量', '品質'], ['菜單', '選單'], ['搜索', '搜尋'], ['加載', '載入'], ['緩存', '快取'],
  ['運行', '執行'], ['程序', '程式'], ['服務器', '伺服器'], ['字體', '字型'], ['圖標', '圖示'], ['界面', '介面'], ['窗口', '視窗'], ['剪貼板', '剪貼簿'],
  ['鏈接', '連結'], ['帳戶', '帳號'], ['賬', '帳'], ['導入', '匯入'], ['導出', '匯出'], ['批量', '批次'], ['激活', '啟用'], ['刷新', '重新整理'],
  ['兼容', '相容'], ['卸載', '解除安裝'], ['文件夾', '資料夾'], ['獲取', '取得'], ['點擊', '點選'], ['創建', '建立'],
  ['衛衣', '大學 T／帽 T'], ['打底褲', '內搭褲'], ['文胸', '胸罩'], ['優化', '最佳化'], ['質感好', '質感'], ['手機號', '手機號碼'], ['在線', '線上'],
  ['離線緩存', '離線快取'], ['本地', '本機'], ['視圖', '檢視'], ['預覽圖', '預覽'], ['截屏', '截圖'], ['調試', '除錯'], ['反饋', '回饋'], ['支持', '支援'],
  ['移動端', '行動裝置'], ['寬帶', '寬頻'], ['攝像頭', '相機'], ['相冊', '相簿'], ['視頻', '影片'], ['隨機', '隨機'], ['渲染', '繪製'],
].filter(([a, b]) => a !== b);
// allowed: 支持 inside 「支援」? no. Some terms are fine in Taiwan in specific phrases; listed here when reviewed.
// Reviewed by hand and kept: 保存（妥善保存、持久保存）and 登錄（登錄衣物 = register）are normal in Taiwan; they are
// not in the list. 數據用量 is the Taiwan iPhone wording for mobile data.
const ALLOW = [/數據用量/];
// Characters OpenCC lists as Simplified but that are standard in Taiwan text (新台幣, 公里, 皇后…).
const TW_OK_CHARS = new Set(['台', '里', '后', '干', '于', '范', '岳', '郁']);
// Deliberate exceptions, reviewed by hand: the converter's own name table, and the rain-wording patterns that also
// recognise notes typed in Simplified Chinese (没有防水, 并非防水, 防泼水) — never shown on screen.
const EXEMPT = [{ file: 'js/zhtw.js' }, { file: 'js/weather/today.js', chars: '没并泼' }];
function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (n === 'vendor' || n === 'node_modules') continue;
    if (statSync(p).isDirectory()) files(p, out); else if (/\.(js|html|webmanifest)$/.test(n)) out.push(p);
  }
  return out;
}
function stripComments(src, isHtml) {
  if (isHtml) return src.replace(/<!--[\s\S]*?-->/g, '');
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}
const targets = [...files(join(ROOT, 'js')), join(ROOT, 'index.html'), join(ROOT, 'manifest.webmanifest')];
const findings = [];
let strings = 0;
for (const f of targets) {
  const src = stripComments(readFileSync(f, 'utf8'), f.endsWith('.html'));
  const runs = src.match(/[　-〿㐀-鿿＀-￯][^'"`<>\n]*/g) || [];
  strings += runs.length;
  runs.forEach((r) => {
    const rel = f.replace(ROOT, '');
    if (EXEMPT.some((e) => e.file === rel && !e.chars)) return;
    const ex = EXEMPT.find((e) => e.file === rel && e.chars);
    const sc = simplifiedChars(r).filter((c) => !TW_OK_CHARS.has(c) && !(ex && ex.chars.includes(c)));
    if (sc.length) findings.push({ file: f.replace(ROOT, ''), kind: 'simplified', chars: sc.join(''), text: r.slice(0, 80) });
    for (const [cn, tw] of MAINLAND) if (r.includes(cn) && !ALLOW.some((re) => re.test(r))) findings.push({ file: f.replace(ROOT, ''), kind: 'mainland', term: cn, use: tw, text: r.slice(0, 80) });
  });
}
for (const x of findings) console.log(`${x.kind === 'simplified' ? 'SIMPLIFIED' : 'MAINLAND  '} ${x.file}: ${x.kind === 'simplified' ? x.chars : `${x.term} → ${x.use}`} | ${x.text}`);
console.log(`\n${targets.length} files, ${strings} Chinese text runs scanned, ${findings.length} findings`);
const i = process.argv.indexOf('--json'); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ files: targets.length, runs: strings, findings }, null, 2));
process.exit(findings.length ? 1 : 0);
