/**
 * 共有アルバムの写真を、ドライブ（photo.gs 経由）へ送る。Node.js 18以上。
 *
 *   node photo-sync.js                1回だけ取り込む
 *   node photo-sync.js --loop 120     120秒ごとにくりかえす（止めるのは Ctrl+C）
 *   node photo-sync.js --browser      Chromeでアルバムを開いてスクロールして集める（写真が多いとき）
 *   node photo-sync.js --status       つながり確認（ドライブ側にping）
 *
 * 設定: 同じフォルダの config.local.json（このファイルはGitHubに上げない）
 *   { "albumUrl": "https://photos.app.goo.gl/...", "webAppUrl": "https://script.google.com/macros/s/.../exec",
 *     "token": "photo.gs の TOKEN と同じ", "width": 1600 }
 *
 * 注意: 共有アルバムのページを読むやり方は、Google公式のAPIではありません。ページの作りが変わると動かなくなります。
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const STATE = path.join(__dirname, 'synced.json');

function loadCfg() {
  const p = path.join(__dirname, 'config.local.json');
  if (!fs.existsSync(p)) throw new Error('config.local.json がありません（README の手順2）');
  const c = JSON.parse(fs.readFileSync(p, 'utf8'));
  for (const k of ['albumUrl', 'webAppUrl', 'token']) if (!c[k]) throw new Error('config.local.json に ' + k + ' がありません');
  c.width = c.width || 1600;
  return c;
}
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return {}; } };
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleTimeString('ja-JP'), ...a);

/* アルバムのページ（HTML）から、写真の元URL（サイズ指定を除いた部分）を取り出す */
function extractUrls(html) {
  const text = String(html).replace(/\\u003d/g, '=').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');
  const found = new Set();
  const re = /https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_\-]{40,}/g;
  let m;
  while ((m = re.exec(text))) found.add(m[0]);
  return [...found];
}

async function albumHtml(url) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' } });
  if (!res.ok) throw new Error('アルバムを開けません HTTP ' + res.status);
  return res.text();
}

/* ブラウザ版: Chromeで開いて下までスクロールし、そのつど見つかったURLを集める */
async function albumUrlsBrowser(url) {
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ userAgent: UA, viewport: { width: 1280, height: 900 } });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
    const all = new Set();
    let stable = 0;
    for (let i = 0; i < 60 && stable < 4; i++) {
      const before = all.size;
      extractUrls(await page.content()).forEach((u) => all.add(u));
      await page.mouse.wheel(0, 1800);
      await page.waitForTimeout(900);
      stable = all.size === before ? stable + 1 : 0;
    }
    return [...all];
  } finally { await browser.close(); }
}

async function upload(cfg, name, mime, buf) {
  const res = await fetch(cfg.webAppUrl, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // プリフライトを避ける
    body: JSON.stringify({ token: cfg.token, name, mime, data: buf.toString('base64') }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error('アップロード失敗: ' + (j.error || res.status));
  return j;
}

async function syncOnce(cfg, opt) {
  const urls = opt.browser ? await albumUrlsBrowser(cfg.albumUrl) : extractUrls(await albumHtml(cfg.albumUrl));
  const state = readState();
  let sent = 0, skipped = 0, failed = 0;
  log('アルバムの写真', urls.length, '枚を確認');
  for (const base of urls) {
    const key = crypto.createHash('sha1').update(base).digest('hex').slice(0, 16);
    if (state[key]) { skipped++; continue; }
    try {
      const img = await fetch(base + '=w' + cfg.width, { headers: { 'User-Agent': UA } });
      const mime = (img.headers.get('content-type') || '').split(';')[0];
      if (!img.ok || mime.indexOf('image/') !== 0) throw new Error('画像を取れません HTTP ' + img.status + ' ' + mime);
      const buf = Buffer.from(await img.arrayBuffer());
      if (buf.length < 3000) throw new Error('画像が小さすぎます（' + buf.length + 'バイト）');
      await upload(cfg, key + '.jpg', mime || 'image/jpeg', buf);
      state[key] = Date.now(); writeState(state); sent++;
      log('送信', key, Math.round(buf.length / 1024) + 'KB');
      await sleep(400);
    } catch (e) { failed++; log('失敗', key, String(e.message || e)); }
  }
  log('おわり: 新しく', sent, '枚 ／ 取り込みずみ', skipped, '枚 ／ 失敗', failed, '枚');
  return { sent, skipped, failed, found: urls.length };
}

async function main() {
  const args = process.argv.slice(2), cfg = loadCfg();
  const opt = { browser: args.includes('--browser') };
  if (args.includes('--status')) {
    const res = await fetch(cfg.webAppUrl, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: cfg.token, action: 'ping' }) });
    const j = await res.json().catch(() => ({}));
    log(j.ok ? '✅ ドライブ側につながっています' : '❌ つながりません: ' + (j.error || res.status));
    const st = readState(); log('取り込みずみ', Object.keys(st).length, '枚');
    return;
  }
  const li = args.indexOf('--loop');
  if (li < 0) { await syncOnce(cfg, opt); return; }
  const sec = Math.max(30, Number(args[li + 1]) || 120);
  log('くりかえし開始:', sec, '秒ごと（止めるときは Ctrl+C）');
  for (;;) { try { await syncOnce(cfg, opt); } catch (e) { log('エラー（次の回に再挑戦）:', String(e.message || e)); } await sleep(sec * 1000); }
}
if (require.main === module) main().catch((e) => { console.error('エラー:', e.message || e); process.exit(1); });
module.exports = { extractUrls, syncOnce };
