# 写真スライドショー（共有アルバム → ドライブ → サイトの「📸 写真」タブ）

```
Googleフォト共有アルバム ─(PCの photo-sync.js)→ Apps Script（photo.gs）─→ ドライブのフォルダ
                                                                    └─ サイトの「📸 写真」タブが30秒ごとに読む
```

※ 共有アルバムのページを読む方法は、Google公式のAPIではありません。ページの作りが変わると動かなくなります。
　 動かないときの保険は、いちばん下の「手動で入れる」。

## A. ドライブ側（1回だけ・ブラウザ）
1. https://script.google.com/ で新しいプロジェクト → `photo.gs` を全部貼る
2. 先頭の `TOKEN` を、合言葉（Claudeから伝えられたもの）に書きかえる
3. 関数 `setupPhotos` を選んで実行 → 許可 → ログにフォルダのURLが出る
4. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」→ 実行するユーザー「自分」／アクセスできるユーザー「全員」
5. 出てきた `…/exec` のURLをClaudeに伝える（サイトの `config.js` に入れます）

## B. パソコン側（Windows）
1. Node.js（18以上）を入れる: PowerShellで `winget install OpenJS.NodeJS.LTS` → 開き直す
2. このフォルダ（photo-reel）をパソコンに置き、同じ場所に `config.local.json` を作る:
   ```json
   { "albumUrl": "共有アルバムのURL", "webAppUrl": "Aの5で出たURL（…/exec）", "token": "合言葉", "width": 1600 }
   ```
3. 試す: `node photo-sync.js --status`（✅ と出ればドライブ側につながっています）→ `node photo-sync.js`
4. 本番: `node photo-sync.js --loop 120`（120秒ごと。止めるのは Ctrl+C）
5. 写真が少ししか取れないとき（アルバムが大きい）: `npm i playwright-core` のあと `node photo-sync.js --browser --loop 180`（Chromeが入っていること）

## C. 当日の注意
- パソコンは電源を入れたまま、スリープさせない: 設定 →「電源とバッテリー」→ スリープを「なし」
- 写真が出るまで、撮影から数分かかる（アルバムに入る → 取り込み → サイトが読む）
- 取り込みずみの写真は `synced.json` に記録される。やり直すときはこのファイルを消す

## D. 手動で入れる（保険）
アルバムを「すべてダウンロード（zip）」→ 解凍 → ドライブの「レーザータグ2026-写真」フォルダにドラッグ。
サイトは、そのフォルダの画像を、新しい順に最大80枚流す（共有設定がフォルダと同じなので、そのまま見える）。

## E. Claude Code から動かす（任意）
`CLAUDE-CODE-PROMPT.md` を、パソコンのClaude Codeに貼る。
