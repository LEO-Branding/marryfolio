# Marryfolio – Wedding Planner：インストールガイド

このガイドでは、ソースコードを、お手持ちのサーバー上で動くサイトにするまでの手順をご説明します。サイトでは、おふたりのワークスペース、オンライン招待状、ゲストごとの個別リンク、出欠の回答、印刷用の招待状を扱えます。他の言語：[English](INSTALL.md)、[Tiếng Việt](INSTALL.vi.md)。

アプリは Web アプリと PostgreSQL の 2 つのコンテナで動きます。その手前にリバースプロキシを置き、HTTPS で配信します。

*ワークスペース* 1 つが結婚式 1 件にあたります。おふたりはワークスペースにログインし、招待状の編集、ゲストの管理、回答の確認を行います。ゲストはアカウント不要で、自分専用のリンクを開くだけです。

## 1. 必要なもの

- **Linux サーバー**
  - 1 件の結婚式につきゲスト数百名程度なら、2 vCPU・メモリ 2 GB・ディスク 20 GB で足ります。
  - 追加のディスクが必要になるのは、おふたりがアップロードする写真の分だけです（標準ではワークスペースごとに上限 2 GB）。
- **Docker Engine 24 以上と Compose プラグイン**（`docker compose version` で確認できます）
- **unzip** と **pnpm 9**
  - サーバー上では、pnpm はデータベースのマイグレーションにだけ使います。
  - プロジェクトが固定している Node.js（22.14.0）は pnpm が自動でダウンロードするため、Node.js を別途インストールする必要はありません。
  - pnpm はスタンドアロンインストーラー（`curl -fsSL https://get.pnpm.io/install.sh | sh -`）か `corepack enable` で導入してください。
- **サーバーを指すドメイン名**と、そのドメインを HTTPS で配信するリバースプロキシ。以下の例では Caddy を使いますが、nginx や Traefik でもかまいません。
- **任意：メール送信用の [Resend](https://resend.com) アカウント**と、認証済みの送信ドメイン
  - メールがなくてもアプリは動きます。招待リンクはすべて画面に表示されるので、ご自身でお送りください。
  - 「パスワードをお忘れの方」のリンクと、おふたりへの出欠通知には、メールが欠かせません。
  - 公開の新規登録（5 章）にもメールが必要です。公開している間、メンバーからの招待リンクは画面に表示されません。
  - 実際の利用者がこの 2 つを必要とする前に、メールを設定してください。

## 2. コードの取得

リリースのソースアーカイブを https://github.com/LEO-Branding/marryfolio/releases からダウンロードし（zip が 1 つ、中にはトップレベルのフォルダが 1 つだけあります）、`/srv/wedplan` に展開します。同じディレクトリにリポジトリをクローンしても構いません。

```sh
sudo mkdir -p /srv/wedplan && sudo chown "$USER" /srv/wedplan
unzip -q <archive>.zip -d /tmp/wedplan-src
cp -a /tmp/wedplan-src/*/. /srv/wedplan/ && rm -rf /tmp/wedplan-src
cd /srv/wedplan
```

このディレクトリは残しておいてください。イメージのビルド、マイグレーションの実行、今後のアップグレードはすべてここから行います。アーカイブに git の履歴は含まれていません。コードを変更する予定があれば、今すぐ `git init` して一度コミットしておくと、アップグレード時に自分の変更を差分として確認できます。

## 3. 環境変数の設定

`/srv/wedplan/.env.production` を作成します。アプリは起動時に変数をチェックします。足りない変数や不正な値があれば、その変数名を示して起動を止めるので、入力ミスはすぐに分かります。このファイルは決してコミットしないでください。

| 変数 | 必須 | 用途 |
| --- | --- | --- |
| `DATABASE_URL` | はい | PostgreSQL の接続文字列（`postgresql://…`）。Compose 内ではホスト名は `db` です（4 章参照）。 |
| `BETTER_AUTH_SECRET` | はい | セッション用のランダムな秘密文字列（32 文字以上）。`openssl rand -base64 48` で生成できます。変更すると全員がログアウトされます。 |
| `BETTER_AUTH_URL` | はい | サイトの公開 URL（例：`https://invite.example.com`）。 |
| `APP_BASE_URL` | はい | 同じ公開 URL。これがないとコマンドラインのジョブは起動しません。メールやジョブが作るリンクに使われます。 |
| `APP_MAIL_DOMAIN` | メール利用時 | Resend で認証済みの送信ドメイン（小文字、例：`example.com`）。 |
| `RESEND_API_KEY` | メール利用時 | **フルアクセス**権限の Resend API キー。メールジョブが配信状況を読み取るため必要です。 |
| `APP_MAIL_DRY_RUN` | いいえ | 値 `1` のときだけ有効で、メールは記録されるだけで送信されません。テスト用サーバー専用です。本番では設定しないでください。 |
| `APP_PUBLIC_SIGNUP` | いいえ | 値が `1` のときだけ有効です。訪問者が自分でワークスペースを作成できます（5 章「公開の新規登録」）。 |
| `LEGAL_SELLER_NAME`、`LEGAL_SELLER_ADDRESS`、`LEGAL_SELLER_EMAIL`、`LEGAL_EFFECTIVE_DATE` | 新規登録を使う場合 | 利用規約・プライバシー・事業者情報のページに表示する運営者の情報です。日付は `YYYY-MM-DD` 形式で、規約のバージョンにもなります。`LEGAL_SELLER_PHONE` は任意です。 |
| `APP_TENANT_UPLOAD_QUOTA_MB` | いいえ | ワークスペースごとのアップロード上限（MB、標準 2048）。 |
| `LOG_LEVEL` | いいえ | `fatal`、`error`、`warn`、`info`（標準）、`debug`、`trace` のいずれか。 |
| `APP_ENV` | いいえ | `production` にすると、メール未設定の間 `/api/health` が異常を返します。メールを設定してから有効にしてください。 |
| `TELEGRAM_BOT_TOKEN`、`OPS_TELEGRAM_CHAT_ID` | いいえ | 定期ジョブが失敗したときに通知を受け取る Telegram ボットとチャット。 |
| `APP_SEED_ALLOWED`、`APP_DEMO_PASSWORD` | いいえ | デモ用サーバー専用。`app-job seed-demo` の実行を許可し、デモアカウントのパスワードを設定します。本番では設定しないでください。 |

最小限の `.env.production`（山かっこ内の値を置き換えてください）：

```dotenv
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
BETTER_AUTH_SECRET=<output of openssl rand -base64 48>
BETTER_AUTH_URL=https://invite.example.com
APP_BASE_URL=https://invite.example.com
```

イメージには `NODE_ENV=production` と `DATA_DIR=/data`（アップロードファイルの保存先）があらかじめ設定されています。`APP_VERSION` と `GIT_SHA` は任意のラベルで、ヘルスチェックの応答に表示されます。

## 4. Docker Compose での起動

`/srv/wedplan/compose.yml` を作成します：

```yaml
name: wedplan
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
      POSTGRES_DB: wedplan
    # Published on the loopback interface only, so migrations can run from the server itself.
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d wedplan"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped
  web:
    build:
      context: .
      dockerfile: infra/docker/Dockerfile
    image: wedplan-web:latest
    env_file: .env.production
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - uploads:/data/uploads
    depends_on:
      db:
        condition: service_healthy
    restart: unless-stopped
volumes:
  pgdata:
  uploads:
```

データベースには強力なパスワードを決め、リポジトリの外（例：`/srv/wedplan/.env`）に保存してください。Compose はこのファイルから `${POSTGRES_PASSWORD}` を読み込みます。続けて `.env.production` に次の行を書きます：

```sh
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
```

イメージをビルドし、データベースを起動します：

```sh
docker compose build web        # 初回は数分かかります
docker compose up -d --wait db  # PostgreSQL が接続を受け付けるまで待ちます
```

サーバーですでに PostgreSQL がポート 5432 を使っている場合は、db サービスのポート設定を `127.0.0.1:55432:5432` などに変え、以下のマイグレーションのコマンドでもそのポートを使ってください。

テーブルを作成します。Compose は自動ではマイグレーションしないため、今回 1 回実行し、以後もアップグレードのたびに実行してください。マイグレーションはコンテナ内ではなくサーバー上で動くので、ここではループバックアドレスを使います：

```sh
pnpm install --frozen-lockfile
DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
```

アプリを起動して確認します：

```sh
docker compose up -d web
curl -fsS http://127.0.0.1:3000/api/health     # {"status":"ok",…}
```

### HTTPS

リバースプロキシの転送先を `127.0.0.1:3000` にします。Caddy なら証明書を自動で取得するので、`/etc/caddy/Caddyfile` は次の内容だけで済みます：

```
invite.example.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up -Cf-Connecting-Ip
	}
	request_body {
		max_size 10MB
	}
}
```

アプリが受け付けるのは写真が最大 8 MB、表計算ファイルの取り込みが最大 5 MB なので、10 MB あれば余裕があります。ドメインは `BETTER_AUTH_URL` と同じにしてください。`header_up` の行はセキュリティのためのものです（12 章）。

### 定期ジョブ

送信待ちのメールは、`mail` ジョブが 5 分ごとに送ります。サーバーの crontab（`crontab -e`）に次の行を追加してください：

```
*/5 * * * * cd /srv/wedplan && docker compose run --rm -T web app-job mail >> /var/log/wedplan-mail.log 2>&1
```

`docker compose run --rm web app-job list` ですべてのジョブを確認できます。メールを設定していない場合、この手順は不要です。

## 5. 最初の管理者

最初のワークスペースと、その所有者向けの招待リンクを作成します：

```sh
docker compose run --rm web app-job bootstrap \
  --tenant-name "Lan & Minh" --tenant-slug lan-minh --admin-email owner@example.com
```

コマンドは招待リンクを出力し、メール設定済みならそのリンクをメールでも送ります。リンクを開いて名前とパスワードを設定すると、ワークスペースの管理者としてログインした状態になります。招待リンクは 1 回限り有効で、7 日後に期限切れになります。

複数のカップルのためにサイトを運営する場合は、ご自身を**プラットフォーム管理者**にしてください。プラットフォーム管理者は `/platform` 画面で、ワークスペースの作成、各カップルの招待、アカウントのロックができます。このコマンドは既存のアカウントを昇格させるだけなので、招待を承諾した後に実行してください：

```sh
docker compose run --rm web app-job promote-platform-admin --email owner@example.com
```

ワークスペース内では、管理者が **設定 → メンバー** からメンバー（共同編集）と閲覧者（閲覧のみ）を招待します。役割によってできることが変わります：
- 招待状の公開と印刷ができるのは管理者だけです。
- 閲覧者にはご祝儀の金額と予算が表示されません。

### 公開の新規登録（任意）

`APP_PUBLIC_SIGNUP=1` を設定すると、訪問者は `/signup` にメールアドレスを入力し、24 時間有効で 1 回限りのリンクを受け取って、ご自身のアカウントとワークスペースを作成できます。未設定なら、これまでどおりワークスペースは運営者が作成します。

1. `/terms`、`/privacy`、`/legal` のページは下書きであり、法的助言ではありません。公開前に内容をご確認ください。
2. ディスクの空き容量に合わせて `APP_TENANT_UPLOAD_QUOTA_MB` を設定します。未設定の場合、第三者が作成した各ワークスペースは 2048 MB まで保存でき、削除したファイルも容量に数えられ、ディスクに残ります。ディスクがいっぱいになるとサイト全体が停止します。この値はデプロイ全体で 1 つのため、既存のワークスペースにも適用されます。設定する前に、現在の使用量を確認してください。
3. `APP_PUBLIC_SIGNUP=1`、`LEGAL_*`、`APP_MAIL_DOMAIN`、`RESEND_API_KEY` を設定し、`docker compose up -d web` を実行します。デモ環境とは併用できません。
4. 再起動の直後に、他人のメールアドレスを使えるリンクが残らないよう、未使用の招待を期限切れにします。再起動より前には実行しないでください。新しいアプリが動き出すまでは、リンクを作成して閲覧できるためです。その間に送った招待も期限切れになるので、もう一度送ってください。

   ```sh
   docker compose exec db psql -U app -d wedplan -c \
     "update invites set expires_at = now() where used_at is null and expires_at > now();"
   ```

5. 30 日を過ぎた登録リクエストを削除する毎日のジョブを追加します（プライバシーのページに記載している内容です）：

   ```
   30 18 * * * cd /srv/wedplan && docker compose run --rm -T web app-job signup-cleanup >> /var/log/wedplan-signup-cleanup.log 2>&1
   ```

新規登録を公開している間、**設定 → メンバー** から送る招待はメールでのみ届きます。リンクは画面に表示されず、本文は標準の文面になり、招待は 1 ワークスペースあたり 24 時間で 10 件までです。出欠の通知メールも、1 ワークスペースあたり 24 時間で 100 通までです。上限を超えた回答も保存されますが、メールは送られません。

`/platform` では、理由を入力してワークスペースを**一時停止**できます。メンバーはアクセスできなくなり、招待状とゲスト向けページは開かなくなりますが、データは保持され、解除もできます。送信待ちのメールは送られます。利用者自身による削除機能はありません。メールでデータ削除の依頼があった場合は、まず一時停止し、バックアップを取ってから、データベースの該当行と `/data/uploads/` 内のフォルダーを削除してください。ワークスペースの行を削除しても利用者は削除されません。そのワークスペースだけに所属していたユーザーアカウント（プラットフォーム管理者は除く）、そのユーザーの `signup_requests` の行、そのアドレス宛ての送信待ちメールも削除してください。アカウント作成が途中で中断し、ワークスペースのないアカウントが残った場合は、そのユーザーをデータベースから削除すると再登録できます。

## 6. 結婚式の作成

以下はすべてアプリ上で行います。画面はベトナム語と日本語に対応しており、言語切り替えから選べます。

1. **結婚式 → 作成する**：結婚式の種類（ベトナム式または日本式）と公開アドレス `https://<your domain>/i/<slug>` を決めます。種類によって選べる式とテンプレートが決まり、後から変更することはできません。
2. **式・パーティー**：各式の日付、時刻、会場を登録します。ベトナム式では旧暦の日付も表示できます。
3. **テンプレート**：テンプレートから 1 つを選びます（7 章）。
4. **招待状の内容**：お名前、ご家族、ごあいさつ文、写真、ご祝儀の振込先を入力し、**プレビュー**で仕上がりを確認します。
5. **招待状を公開**：公開ページが表示されるようになります。公開後に内容やテンプレートを変更しても、**再公開**を押すまでゲストには反映されません。**公開を停止**すると、内容を残したまま非公開に戻せます。
6. **ゲスト**：ゲストを 1 人ずつ登録するか、**ゲスト → ファイルから取り込む**で表計算ファイルから取り込みます。
   - ゲストごとに専用リンク `/g/<token>` が発行され、そのゲスト専用の招待状と出欠フォームが開きます。
   - リンクが漏れた場合は、無効にするか再発行してください。
7. **出欠のご回答**：回答は **出欠のご回答** に届き、CSV または Excel で書き出せます。メールを設定していれば、おふたりにもメールで通知されます。
8. **印刷**：**ゲスト → 招待状を印刷** で印刷用の招待状を作成します（8 章）。

当日のスケジュール、予算、ご祝儀の記録も同じサイドバーにあり、おふたりが準備を進めながら入力していきます。

## 7. 招待状テンプレート

`packages/invitation-templates/templates/<id>/` に 3 種類のテンプレートが同梱されています：

| ID | 名前 | 結婚式の種類 |
| --- | --- | --- |
| `vn-lich-son` | リッチ・ソン（朱の暦） | ベトナム式 |
| `vn-sen-hong` | セン・ホン（蓮） | ベトナム式 |
| `jp-yui` | 結 | 日本式 |

どのテンプレートにも Web 招待状と印刷用招待状があります。印刷サイズは A5・A6・A5 二つ折りの 3 種類、塗り足しは 3 mm です。

**同梱コンテンツについて**
- 文面はおふたりの編集画面から変更します。しきたりに関わる表現をテンプレートに直接書き込むことはありません。
- サンプルのカップル、住所、銀行口座はすべて架空のもので、銀行名も実在しません。
- サンプルのギャラリー写真は AI で生成したもので、写っている人物は実在しません。おふたりご自身の写真に差し替え、実在の人物として扱わないでください。

**テンプレートの追加・変更**：テンプレートは HTML、CSS、フォント、`meta.json` をまとめた独立したフォルダーです。データの仕様（コントラクト）は `packages/invitation-schema` の JSON Schema と、各テンプレートの `content.schema.json` で定義されています。追加の手順：

1. フォルダーを `packages/invitation-templates/templates/<id>/` にコピーします。`LICENSES.md` と `assets/fonts/OFL-*.txt` はすべて残してください。
2. `pnpm --filter @app/invitation-templates gen` でテンプレート一覧を再生成します。仕様に合わないテンプレートがあると、このコマンドはエラーで止まります。
3. 再ビルドして再起動します：`docker compose build web && docker compose up -d web`

テンプレートは、内容を無害化するレンダラーで描画されます：
- テンプレートがゲストのページでスクリプトを実行することはできません。
- おふたりが入力する内容から HTML を差し込むこともできません。

## 8. 印刷用招待状

**ゲスト → 招待状を印刷**（管理者のみ）で、ゲスト 1 人ずつ、または絞り込んだグループ分の招待状を作成します：
- 各招待状には、ゲストの招待コードと、そのゲスト専用の招待状につながる QR コードが入ります。
- おふたりが銀行口座を登録している場合は、ご祝儀用の QR コード（VietQR）も入ります。振込メモに招待コードが入るので、ご祝儀と照合できます。
- ご祝儀は手渡しが一般的なため、日本式のテンプレートでは通常この QR 欄は空欄です。

招待状はブラウザー上で作成します。**印刷 / PDF保存** を押してから、次のように設定してください：
- 送信先は **PDF に保存** を選びます。
- 余白は **なし** にし、**背景のグラフィック** をオンにします。
- 倍率は 100 % のままにします。

PDF の 1 ページが用紙の片面 1 面にあたります。両面印刷し、二つ折りの招待状は短辺とじで印刷してください。

- **ご家庭やオフィスのプリンター**：塗り足しなしのサイズを選びます。ほとんどのプリンターは用紙の端まで印刷できないため、細い白フチが出ます。
- **印刷所**：**印刷所に入稿（塗り足し3 mm）** を選びます。
  - 四辺にそれぞれ 3 mm 足すため、PDF のページは仕上がりより 6 mm 大きくなります。
  - トンボは付きません。仕上がりサイズ（A5、A6、二つ折りなら A4）と塗り足し 3 mm を印刷所にお伝えください。
  - 推奨用紙は、平判なら 250〜300 gsm のマット紙、二つ折りなら筋入れした 200〜250 gsm の用紙です。
- **ゲストが多い場合**は、200 枚ずつに分けて作成されます。

**VietQR**：ご祝儀用 QR が銀行アプリで開けない場合は、振込先に銀行の 6 桁の BIN を明示的に入力してください。空欄の場合は銀行名から BIN を調べます。この QR は通常の振込用コードで、アプリが決済を処理することはありません。

## 9. バックアップ

バックアップが必要なのは、データベースとアップロードされたファイルの 2 つです。スクリプトとダンプは `/srv/wedplan` の外にある専用のディレクトリに置いてください。アップグレード（10 章）ではそのディレクトリが入れ替わり、イメージのビルドはその中身をすべて読み込みます。

```sh
sudo mkdir -p /srv/wedplan-backups && sudo chown "$USER" /srv/wedplan-backups
chmod 700 /srv/wedplan-backups   # the dumps hold guests' personal data
```

ほとんどのサイトでは、毎日 1 回の cron ジョブで十分です：

```sh
#!/bin/sh
# /srv/wedplan-backups/backup.sh: run from cron, e.g. 30 2 * * * /srv/wedplan-backups/backup.sh
set -eu
dest=/srv/wedplan-backups
cd /srv/wedplan
stamp=$(date +%Y%m%d-%H%M)
docker compose exec -T db pg_dump -U app -d wedplan -Fc > "$dest/db-$stamp.dump"
docker run --rm -v wedplan_uploads:/data:ro -v "$dest":/backup alpine \
  tar czf "/backup/uploads-$stamp.tgz" -C /data .
find "$dest" -type f \( -name 'db-*.dump' -o -name 'uploads-*.tgz' \) -mtime +14 -delete
```

`/srv/wedplan-backups` は別のマシンかオブジェクトストレージにコピーしてください。同じディスクにしかないバックアップは、そのディスクが壊れれば一緒に失われます。

**復元**はアプリを停止してから行います。復元が終わるまで、`mail` の cron 行はコメントアウトしておいてください：

```sh
docker compose stop web
docker compose exec -T db pg_restore -U app -d wedplan --clean --if-exists < /srv/wedplan-backups/db-<stamp>.dump
docker run --rm -v wedplan_uploads:/data -v /srv/wedplan-backups:/backup alpine \
  sh -c "find /data -mindepth 1 -delete && tar xzf /backup/uploads-<stamp>.tgz -C /data"
docker compose up -d web
```

一度はテスト用サーバーで復元を試してください。バックアップが本当に使えるかを確かめる方法は、それしかありません。

## 10. アップグレード

アップグレードは、同じ製品のより古いリリースからのみ行ってください。データベースのマイグレーションは 1 本の連続した履歴になっています。

1. 新しいアーカイブの `CHANGELOG.md` と `packages/db/migrations/MIGRATION_NOTES.md` を確認します。
2. バックアップを取ります（9 章）。
3. 新しいアーカイブを古いディレクトリの隣に展開し、設定ファイル 3 つをコピーしてから、ディレクトリを入れ替えます。古いディレクトリに上書き展開すると、新しいバージョンで削除されたファイルが残ってしまいます。リポジトリをクローンした場合は、この手順の代わりにそのディレクトリで `git pull` を実行してください。

   ```sh
   unzip -q <new archive>.zip -d /tmp/wedplan-new
   cp /srv/wedplan/.env.production /srv/wedplan/.env /srv/wedplan/compose.yml /tmp/wedplan-new/*/
   old=/srv/wedplan-old-$(date +%Y%m%d-%H%M)
   mv /srv/wedplan "$old" && mv /tmp/wedplan-new/* /srv/wedplan && rmdir /tmp/wedplan-new
   cd /srv/wedplan
   ```

   古いコードは、元に戻すときのために `/srv/wedplan-old-<日付>` に残ります。新しいバージョンがしばらく問題なく動いたら削除してください。

   1.x からアップグレードする場合は、使用中のテンプレートのうち 7 章の一覧にないもののフォルダーも `packages/invitation-templates/templates/` にコピーし、手順 4 のインストール後、ビルド前に `pnpm --filter @app/invitation-templates gen` を実行してください。これを行わないと、そのテンプレートで公開した招待状が開けなくなります。

   コードを変更している場合は、ここで変更を移してください（2 章のとおり git を使っていれば `git diff` で確認できます）。
4. インストール、再ビルド、マイグレーションを実行します：

   ```sh
   pnpm install --frozen-lockfile
   docker compose build web
   DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
   docker compose up -d web
   curl -fsS http://127.0.0.1:3000/api/health
   ```

マイグレーション実行後のリリースを元に戻すときは、まず手順 2 のバックアップを復元し（9 章）、それから古いコード（手順 3 の `/srv/wedplan-old-<日付>`）に戻して再ビルドしてください。マイグレーション済みのデータベースで古いコードを動かさないでください。各マイグレーションを手動で戻す方法は `MIGRATION_NOTES.md` に記載していますが、その多くはマイグレーション以降に追加されたデータが失われます。

## 11. ライセンス

- **本ソフトウェア**：GNU Affero General Public License バージョン 3 です。リポジトリのルートにある [`LICENSE`](../LICENSE) を参照してください。改変したバージョンをネットワーク経由で他の人に提供する場合、第 13 条により、その利用者にソースコードを提供する必要があります。第三者による部分にはそれぞれのライセンスが適用されます。各テンプレートの `LICENSES.md` を参照してください。
- **フォント**：テンプレートに同梱しているフォントはすべて SIL Open Font License 1.1 で、Reserved Font Name はありません。
  - フォントをご自身のサーバーから配信することも、フォントを使ったサイトを販売・公開することもできます。
  - フォントファイルだけを単体で販売することはできません。
  - 公開・譲渡するすべてのコピーで、各フォントの `OFL-*.txt` をフォントの隣に、各テンプレートの `LICENSES.md` を元の場所に残してください。
  - 印刷した招待状や PDF は文書であり、フォントの配布にはあたらないため、フォントのライセンス条件は適用されません。
- **アップデートとサポート**：リリースは https://github.com/LEO-Branding/marryfolio/releases で公開します。サポートは同リポジトリの Issue で、コミュニティがベストエフォートで対応します。インストール代行はありません。
- **オープンソースの依存パッケージ**：アプリは、それぞれのライセンス（主に MIT、Apache 2.0、ISC）に基づくオープンソースのパッケージを使っています。`pnpm licenses list --prod` で一覧を確認できます。
- **サンプルコンテンツ**：テンプレートのサンプルにある写真、名前、住所、銀行情報は架空のデモ用コンテンツです（7 章）。

## 12. セキュリティ上の注意

- **レート制限**：ログインとパスワード再設定の制限はデータベースで接続元アドレスごとに数えるため、再起動してもリセットされません。そのアドレスはデータベースに保存されます。アカウントごとの制限はありません。
- **web コンテナは 1 つだけ動かしてください。** 出欠回答の送信制限とデモ環境の制限は、コンテナごとにメモリ上で数えています。コンテナを 2 つにすると、それぞれが上限いっぱいまで許可してしまいます。
- **プロキシの背後でのクライアント IP。** レート制限はクライアントのアドレスごとに数え、まず `CF-Connecting-IP`、次に `X-Forwarded-For` の先頭の値を読みます。
  - Cloudflare を前段に置かない場合、プロキシはクライアントが送った `CF-Connecting-IP` を削除する必要があります。削除しないと、クライアントが自分の制限枠を選べてしまいます。4 章の Caddy の例では `header_up -Cf-Connecting-Ip` でこれを行っています。
  - Cloudflare を前段に置く場合は、このヘッダーを残し、その行を削除してください。ただし、サーバーが Cloudflare からの Web トラフィックしか受け付けない場合（Cloudflare Tunnel、または Cloudflare のアドレス範囲だけを許可するファイアウォール）に限ります。そうでなければ、クライアントは Cloudflare を経由せずにサーバーへ直接アクセスし、自分で `CF-Connecting-IP` を送れてしまいます。
  - nginx では `proxy_set_header X-Forwarded-For $remote_addr;`（`$proxy_add_x_forwarded_for` はクライアント自身の値を先頭に残すため使わない）と `proxy_set_header CF-Connecting-IP "";` を設定してください。
- **データベースは非公開に。** Compose ファイルは PostgreSQL を `127.0.0.1` にのみ公開しています。公開アドレスに変更しないでください。
- **シークレットはコードの外に。** シークレットはすべて `.env.production` と `.env` に置きます。この 2 つは git にも、他人に渡すコードのコピーにも含めないでください。イメージのビルドはこれらを読みません。
- **ヘルスチェックは公開されています。** `/api/health` はアプリの `version` と `sha` のラベルを誰にでも表示します。気になる場合は `APP_VERSION` と `GIT_SHA` を設定しないか、外部からのアクセスをプロキシで遮断してください。
- **アップロードファイルは常にダウンロード扱いです。** 保存ファイルは `Content-Disposition: attachment` と `X-Content-Type-Options: nosniff` 付きで送られるため、ブラウザ上でページとして実行されることはありません。
- **パスワード再設定でアカウントの有無は分かりません。** 再設定フォームは登録済みかどうかに関係なく同じ応答を返します。再設定が完了すると、そのユーザーはすべての端末でログアウトされます。

## 13. トラブルシューティング

| 症状 | 確認すること |
| --- | --- |
| Web コンテナが再起動を繰り返し、ログに `Invalid environment variables` と出る | ログに問題の変数名が出ています。`.env.production` を直し、`docker compose up -d web` を実行してください。 |
| `/api/health` が 503 を返す | データベースに接続できていない（`DATABASE_URL` と `docker compose ps db` を確認）か、メール未設定のまま `APP_ENV=production` を設定しています。 |
| アップグレード後にページがエラーになる | マイグレーションが実行されていません。`pnpm db:migrate` を実行してください（10 章）。 |
| 招待メールやパスワード再設定メールが届かない | `mail` の cron ジョブとそのログ、`RESEND_API_KEY` にフルアクセス権限があるか、`APP_MAIL_DOMAIN` が Resend で認証済みかを確認してください。それまでは画面に表示される招待リンクをコピーしてお使いください。 |
| ログインしてもログイン画面に戻る、または Cookie が拒否される | `BETTER_AUTH_URL` は、ブラウザーが実際に使う公開 `https://` アドレスと完全に一致している必要があります。 |
| ゲストのリンクで「見つかりません」と表示される | リンクが無効化・再発行されたか、招待状がまだ公開されていません。 |
