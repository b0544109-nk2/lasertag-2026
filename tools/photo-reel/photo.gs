/**
 * 写真スライドショー用 Apps Script（レーザータグ2026）
 *
 * やくわり
 *   - PCの photo-sync.js から写真を受け取って、ドライブのフォルダに保存する（doPost）
 *   - サイトに、フォルダの写真の一覧を渡す（doGet）
 *
 * 使い方（1回だけ）
 *   1. https://script.google.com/ で「新しいプロジェクト」→ このファイルを全部貼る
 *   2. 下の TOKEN を、Claudeから伝えられた合言葉に書きかえる（PC側の config.local.json の token と同じにする）
 *   3. 関数 setupPhotos を選んで「実行」→ 許可 → ログにフォルダのURLが出る
 *   4. 右上「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *        実行するユーザー: 自分 ／ アクセスできるユーザー: 全員
 *      → 出てきた「ウェブアプリのURL」（…/exec）を Claude に伝える
 *   ※ コードを直したときは「デプロイを管理」から新しいバージョンにする
 *
 * 2026/12/13 追加: 参加者のXアイコンのキャッシュ（?action=icons / ?action=icondata）
 *   アイコンは unavatar.io から1人1回だけ取り、ドライブの「レーザータグ2026-アイコン」に保存して使い回す
 */
const TOKEN = 'ここを書きかえる';
const FOLDER_NAME = 'レーザータグ2026-写真';
const MAX_LIST = 200;
const ICON_FOLDER_NAME = 'レーザータグ2026-アイコン';
const ICON_FETCH_PER_CALL = 6;   // 1回の呼び出しで新しく取りに行く人数（unavatar の回数制限に配慮）

function setupPhotos() {
  const f = DriveApp.createFolder(FOLDER_NAME);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  PropertiesService.getScriptProperties().setProperty('FOLDER_ID', f.getId());
  Logger.log('✅ フォルダを作りました（リンクを知っている全員が閲覧可）: ' + f.getUrl());
}

function folder_() {
  const id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  if (!id) throw new Error('先に setupPhotos を実行してください');
  return DriveApp.getFolderById(id);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* サイトが読む: ?action=list → {files:[{id,name,t}]}（新しい順） */
function doGet(e) {
  const act = e && e.parameter && e.parameter.action;
  if (act === 'icons') return icons_(e);
  if (act === 'icondata') return iconData_(e);
  try {
    const cache = CacheService.getScriptCache();
    const hit = cache.get('list');
    if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
    const files = [];
    const it = folder_().getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (String(f.getMimeType()).indexOf('image/') !== 0) continue;
      files.push({ id: f.getId(), name: f.getName(), t: f.getDateCreated().getTime() });
    }
    files.sort(function (a, b) { return b.t - a.t; });
    const out = JSON.stringify({ ok: true, files: files.slice(0, MAX_LIST), n: files.length });
    cache.put('list', out, 15);
    return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/* PCが送る: {token, name, mime, data(base64)}。同じ name はスキップ */
function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.token !== TOKEN) return json_({ ok: false, error: 'token' });
    if (b.action === 'ping') return json_({ ok: true, pong: true });
    if (!b.name || !b.data) return json_({ ok: false, error: 'bad request' });
    const f = folder_();
    if (f.getFilesByName(b.name).hasNext()) return json_({ ok: true, skipped: true });
    const blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'image/jpeg', b.name);
    const file = f.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    CacheService.getScriptCache().remove('list');
    return json_({ ok: true, id: file.getId() });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/* ---------- 参加者のXアイコン（1人1回だけ取って、ドライブに保存） ---------- */
function iconFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ICON_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) {} }
  const f = DriveApp.createFolder(ICON_FOLDER_NAME);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  props.setProperty('ICON_FOLDER_ID', f.getId());
  return f;
}
function handles_(e, max) {
  return String((e.parameter && e.parameter.h) || '').split(',')
    .map(function (x) { return x.trim(); })
    .filter(function (x) { return /^[A-Za-z0-9_]{1,15}$/.test(x); })
    .slice(0, max);
}
/* ?action=icons&h=a,b,c → {icons:{handle:fileId}, pending:まだ取れていない人数} */
function icons_(e) {
  try {
    const hs = handles_(e, 40), folder = iconFolder_(), cache = CacheService.getScriptCache();
    const map = {}, missing = [];
    hs.forEach(function (h) { const it = folder.getFilesByName(h + '.jpg'); if (it.hasNext()) map[h] = it.next().getId(); else missing.push(h); });
    let pending = missing.length;
    if (missing.length && !cache.get('rl')) {
      const lock = LockService.getScriptLock();
      if (lock.tryLock(3000)) {
        try {
          let n = 0;
          for (let i = 0; i < missing.length && n < ICON_FETCH_PER_CALL; i++) {
            const h = missing[i];
            if (cache.get('no:' + h)) { pending--; continue; }
            if (folder.getFilesByName(h + '.jpg').hasNext()) { map[h] = folder.getFilesByName(h + '.jpg').next().getId(); pending--; continue; }
            n++;
            const res = UrlFetchApp.fetch('https://unavatar.io/x/' + h + '?fallback=false', { muteHttpExceptions: true, followRedirects: true });
            const code = res.getResponseCode(), ct = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '');
            if (code === 200 && ct.indexOf('image/') === 0) {
              const file = folder.createFile(res.getBlob().setName(h + '.jpg'));
              file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
              map[h] = file.getId(); pending--;
            } else if (code === 429) { cache.put('rl', '1', 600); break; }      // 回数制限: 10分待つ
            else { cache.put('no:' + h, '1', 21600); pending--; }               // アイコンなし: 6時間は聞かない
            Utilities.sleep(400);
          }
        } finally { lock.releaseLock(); }
      }
    }
    return json_({ ok: true, icons: map, pending: pending });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}
/* ?action=icondata&h=a,b → {data:{handle:"data:image/jpeg;base64,…"}}（成績カードの画像づくり用） */
function iconData_(e) {
  try {
    const hs = handles_(e, 8), folder = iconFolder_(), out = {};
    hs.forEach(function (h) {
      const it = folder.getFilesByName(h + '.jpg'); if (!it.hasNext()) return;
      const b = it.next().getBlob();
      out[h] = 'data:' + (b.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(b.getBytes());
    });
    return json_({ ok: true, data: out });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}
