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
 */
const TOKEN = 'ここを書きかえる';
const FOLDER_NAME = 'レーザータグ2026-写真';
const MAX_LIST = 200;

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
