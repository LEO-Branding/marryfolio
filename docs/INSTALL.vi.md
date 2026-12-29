# Marryfolio – Wedding Planner: hướng dẫn cài đặt

Hướng dẫn này đưa bạn từ mã nguồn tới một trang web chạy trên máy chủ của chính bạn. Trang đó có không gian
làm việc cho cô dâu chú rể, thiệp mời trực tuyến, link riêng cho từng khách, xác nhận tham dự và thiệp in. Các bản
khác: [English](INSTALL.md), [日本語](INSTALL.ja.md).

Ứng dụng chạy bằng hai container: ứng dụng web và PostgreSQL. Một reverse proxy đặt phía trước để phục vụ HTTPS.

Mỗi *không gian làm việc* là một đám cưới. Cô dâu chú rể đăng nhập vào đó để sửa thiệp, quản lý khách mời và xem câu
trả lời. Khách không cần tài khoản: họ chỉ mở link riêng của mình.

## 1. Yêu cầu

- **Một máy chủ Linux.**
  - 2 vCPU, 2 GB RAM và 20 GB ổ đĩa là đủ cho vài trăm khách mỗi đám cưới.
  - Chỉ cần thêm ổ đĩa cho ảnh mà các cặp đôi tải lên. Mặc định mỗi không gian làm việc được tối đa 2 GB.
- **Docker Engine 24 trở lên, có plugin Compose.** Kiểm tra bằng `docker compose version`.
- **unzip** và **pnpm 9.**
  - Trên máy chủ, pnpm chỉ dùng để chạy migration cơ sở dữ liệu.
  - pnpm tự tải đúng phiên bản Node.js mà dự án ghim (22.14.0), nên không cần cài Node.js riêng.
  - Cài pnpm bằng trình cài độc lập (`curl -fsSL https://get.pnpm.io/install.sh | sh -`) hoặc bằng `corepack enable`.
- **Một tên miền** trỏ về máy chủ, và một reverse proxy phục vụ tên miền đó qua HTTPS. Ví dụ bên dưới dùng Caddy,
  nhưng nginx hay Traefik cũng được.
- **Tùy chọn: tài khoản [Resend](https://resend.com) để gửi email,** có tên miền gửi thư đã được xác minh.
  - Không có email, ứng dụng vẫn chạy và hiện mọi link mời trên màn hình để bạn tự gửi.
  - Hai việc bắt buộc phải có email: link «quên mật khẩu» và thông báo xác nhận tham dự gửi cho cô dâu chú rể.
  - Đăng ký công khai (mục 5) cũng cần email, và khi đang mở thì lời mời của thành viên không hiện trên màn hình.
  - Hãy cấu hình email trước khi người dùng thật cần đến hai việc này.

## 2. Lấy mã nguồn

Tải tệp mã nguồn của một bản phát hành tại https://github.com/LEO-Branding/marryfolio/releases (một tệp zip, bên trong có
đúng một thư mục gốc) rồi giải nén vào `/srv/wedplan`. Clone kho mã vào thư mục đó cũng cho kết quả tương tự.

```sh
sudo mkdir -p /srv/wedplan && sudo chown "$USER" /srv/wedplan
unzip -q <archive>.zip -d /tmp/wedplan-src
cp -a /tmp/wedplan-src/*/. /srv/wedplan/ && rm -rf /tmp/wedplan-src
cd /srv/wedplan
```

Giữ lại thư mục này. Bạn sẽ build image, chạy migration và nâng cấp sau này từ chính nó. Gói không kèm lịch sử git.
Nếu định sửa mã nguồn, hãy chạy `git init` và commit một lần ngay bây giờ, để khi nâng cấp bạn thấy được các thay đổi
của mình dưới dạng diff.

## 3. Cấu hình biến môi trường

Tạo file `/srv/wedplan/.env.production`. Khi khởi động, ứng dụng kiểm tra các biến này. Nếu có biến thiếu hoặc sai,
nó từ chối chạy và báo đúng tên biến đó, nên gõ nhầm sẽ lộ ra ngay. Không bao giờ commit file này.

| Biến | Bắt buộc | Công dụng |
| --- | --- | --- |
| `DATABASE_URL` | có | Chuỗi kết nối PostgreSQL, dạng `postgresql://…`. Bên trong Compose, host là `db` (xem mục 4). |
| `BETTER_AUTH_SECRET` | có | Chuỗi bí mật ngẫu nhiên, ít nhất 32 ký tự, dùng cho phiên đăng nhập. Tạo bằng `openssl rand -base64 48`. Đổi giá trị này sẽ đăng xuất mọi người. |
| `BETTER_AUTH_URL` | có | URL công khai của trang, ví dụ `https://invite.example.com`. |
| `APP_BASE_URL` | có | Cùng URL công khai đó. Thiếu biến này thì các lệnh job từ chối chạy. Dùng để tạo link trong email và trong các lệnh job. |
| `APP_MAIL_DOMAIN` | nếu dùng email | Tên miền gửi thư đã xác minh trên Resend, viết thường (ví dụ `example.com`). |
| `RESEND_API_KEY` | nếu dùng email | Khóa API Resend có quyền **full access**, vì job gửi thư cần đọc lại trạng thái giao thư. |
| `APP_MAIL_DRY_RUN` | không | Chỉ giá trị `1` có tác dụng: thư được ghi nhận nhưng không gửi đi. Chỉ dùng cho máy chủ thử nghiệm, không bao giờ đặt ở production. |
| `APP_PUBLIC_SIGNUP` | không | Chỉ giá trị `1` có tác dụng: khách tự tạo được không gian làm việc (mục 5, Đăng ký công khai). |
| `LEGAL_SELLER_NAME`, `LEGAL_SELLER_ADDRESS`, `LEGAL_SELLER_EMAIL`, `LEGAL_EFFECTIVE_DATE` | khi bật đăng ký | Thông tin đơn vị vận hành, hiển thị trên trang điều khoản, quyền riêng tư và thông tin nhà cung cấp. Ngày ở dạng `YYYY-MM-DD`, cũng là phiên bản của điều khoản. `LEGAL_SELLER_PHONE` là tùy chọn. |
| `APP_TENANT_UPLOAD_QUOTA_MB` | không | Dung lượng tải lên tối đa của mỗi không gian làm việc, tính bằng MB (mặc định 2048). |
| `LOG_LEVEL` | không | `fatal`, `error`, `warn`, `info` (mặc định), `debug` hoặc `trace`. |
| `APP_ENV` | không | Đặt `production` thì `/api/health` sẽ báo lỗi khi chưa cấu hình email. Chỉ bật sau khi đã cấu hình email. |
| `TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID` | không | Bot và chat Telegram nhận cảnh báo khi một job định kỳ bị lỗi. |
| `APP_SEED_ALLOWED`, `APP_DEMO_PASSWORD` | không | Chỉ cho máy chủ demo: cho phép chạy `app-job seed-demo` và đặt mật khẩu các tài khoản demo. Không bao giờ đặt ở production. |

Một `.env.production` tối thiểu (thay các giá trị trong ngoặc nhọn):

```dotenv
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
BETTER_AUTH_SECRET=<output of openssl rand -base64 48>
BETTER_AUTH_URL=https://invite.example.com
APP_BASE_URL=https://invite.example.com
```

Image đã đặt sẵn `NODE_ENV=production` và `DATA_DIR=/data` (thư mục chứa tệp tải lên). `APP_VERSION` và `GIT_SHA`
là nhãn tùy chọn, hiện ở endpoint health.

## 4. Chạy bằng Docker Compose

Tạo file `/srv/wedplan/compose.yml`:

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

Chọn một mật khẩu cơ sở dữ liệu mạnh và để nó ngoài repository, ví dụ trong `/srv/wedplan/.env`. Compose đọc file đó
để lấy `${POSTGRES_PASSWORD}`. Sau đó, trong `.env.production`:

```sh
DATABASE_URL=postgresql://app:<db password>@db:5432/wedplan
```

Build image và khởi động cơ sở dữ liệu:

```sh
docker compose build web        # lần đầu mất vài phút
docker compose up -d --wait db  # chỉ trả về khi PostgreSQL đã nhận kết nối
```

Nếu máy chủ đã có PostgreSQL chạy ở cổng 5432, hãy đổi ánh xạ cổng của service db thành, ví dụ,
`127.0.0.1:55432:5432`, và dùng cổng đó trong các lệnh migration bên dưới.

Tạo các bảng. Compose không tự chạy migration, nên hãy chạy lệnh này một lần bây giờ và chạy lại sau mỗi lần nâng
cấp. Ở đây dùng địa chỉ loopback, vì migration chạy trên máy chủ chứ không chạy trong container:

```sh
pnpm install --frozen-lockfile
DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
```

Khởi động ứng dụng và kiểm tra:

```sh
docker compose up -d web
curl -fsS http://127.0.0.1:3000/api/health     # {"status":"ok",…}
```

### HTTPS

Trỏ reverse proxy vào `127.0.0.1:3000`. Caddy tự lấy chứng chỉ, nên toàn bộ `/etc/caddy/Caddyfile` chỉ cần như sau:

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

Ứng dụng nhận ảnh tối đa 8 MB và tệp nhập bảng tính tối đa 5 MB, nên giới hạn 10 MB còn dư. Tên miền ở đây phải
trùng với `BETTER_AUTH_URL`. Dòng `header_up` là để bảo mật, xem mục 12.

### Job định kỳ

Thư trong hàng đợi được job `mail` gửi đi mỗi năm phút. Thêm dòng sau vào crontab của máy chủ (`crontab -e`):

```
*/5 * * * * cd /srv/wedplan && docker compose run --rm -T web app-job mail >> /var/log/wedplan-mail.log 2>&1
```

`docker compose run --rm web app-job list` liệt kê mọi job. Nếu chưa cấu hình email thì bỏ qua bước này.

## 5. Quản trị viên đầu tiên

Tạo không gian làm việc đầu tiên và link mời cho người sở hữu nó:

```sh
docker compose run --rm web app-job bootstrap \
  --tenant-name "Lan & Minh" --tenant-slug lan-minh --admin-email owner@example.com
```

Lệnh này in ra một link mời, và gửi link đó qua email nếu đã cấu hình email. Mở link, chọn tên và mật khẩu, bạn sẽ
đăng nhập với vai trò quản trị viên của không gian làm việc. Link mời chỉ dùng được một lần và hết hạn sau 7 ngày.

Nếu vận hành trang cho nhiều cặp đôi, hãy tự cấp cho mình quyền **quản trị nền tảng**. Quản trị nền tảng thấy khu vực
`/platform`, nơi tạo không gian làm việc, mời từng cặp đôi và khóa tài khoản. Chạy lệnh sau khi đã nhận lời mời, vì
lệnh này chỉ nâng quyền cho một tài khoản đã tồn tại:

```sh
docker compose run --rm web app-job promote-platform-admin --email owner@example.com
```

Trong một không gian làm việc, quản trị viên mời thành viên (cùng chỉnh sửa) và người xem (chỉ đọc) ở
**Cài đặt → Thành viên**. Vai trò có ý nghĩa:
- Chỉ quản trị viên được đăng thiệp và in thiệp.
- Người xem không bao giờ thấy số tiền quà mừng hay ngân sách.

### Đăng ký công khai (tùy chọn)

Khi đặt `APP_PUBLIC_SIGNUP=1`, khách nhập email tại `/signup`, nhận một đường dẫn dùng được một lần trong 24 giờ rồi
tự tạo tài khoản và không gian làm việc. Để trống nếu bạn muốn tự tạo không gian làm việc như trước.

1. Các trang `/terms`, `/privacy` và `/legal` chỉ là bản nháp, không phải tư vấn pháp lý. Hãy kiểm tra trước khi mở đăng ký.
2. Đặt `APP_TENANT_UPLOAD_QUOTA_MB` theo dung lượng đĩa còn trống. Nếu để trống, mỗi không gian làm việc do người lạ
   tạo được lưu tới 2048 MB, tệp đã xóa vẫn được tính và vẫn nằm trên đĩa; đĩa đầy thì cả trang ngừng hoạt động. Giá
   trị này dùng chung cho cả bản triển khai nên áp dụng cho cả các không gian làm việc đang có: hãy kiểm tra dung lượng
   họ đang dùng trước khi chọn.
3. Đặt `APP_PUBLIC_SIGNUP=1`, các biến `LEGAL_*`, `APP_MAIL_DOMAIN` và `RESEND_API_KEY`, rồi chạy
   `docker compose up -d web`. Không dùng cùng bản demo.
4. Ngay sau khi khởi động lại như trên, cho hết hạn mọi lời mời còn đang mở, để không ai còn giữ đường dẫn có thể chiếm
   địa chỉ email của người khác. Đừng làm trước đó: khi bản web mới chưa chạy, đường dẫn vẫn có thể được tạo và xem.
   Lời mời gửi trong khoảng này cũng bị hết hạn; hãy gửi lại.

   ```sh
   docker compose exec db psql -U app -d wedplan -c \
     "update invites set expires_at = now() where used_at is null and expires_at > now();"
   ```

5. Thêm job hằng ngày xóa các yêu cầu đăng ký quá 30 ngày (trang quyền riêng tư cam kết việc này):

   ```
   30 18 * * * cd /srv/wedplan && docker compose run --rm -T web app-job signup-cleanup >> /var/log/wedplan-signup-cleanup.log 2>&1
   ```

Khi đăng ký đang mở, lời mời mà thành viên gửi ở **Cài đặt → Thành viên** chỉ được gửi qua email: đường dẫn không hiện
trên màn hình, thư dùng nội dung mặc định, và mỗi không gian làm việc được 10 lời mời trong 24 giờ. Mỗi không gian làm
việc cũng chỉ nhận tối đa 100 thư báo xác nhận tham dự trong 24 giờ; các câu trả lời vượt mức vẫn được lưu nhưng không
gửi thư.

Tại `/platform` bạn có thể **tạm ngưng** một không gian làm việc kèm lý do: thành viên mất quyền truy cập, thiệp và
trang khách ngừng mở, dữ liệu được giữ nguyên và bạn có thể bỏ tạm ngưng. Thư đã vào hàng đợi vẫn được gửi. Không có
chức năng tự xóa: khi ai đó gửi email yêu cầu xóa dữ liệu, hãy tạm ngưng trước, sao lưu, rồi xóa các dòng trong cơ sở
dữ liệu và thư mục của họ trong `/data/uploads/`. Xóa các dòng của không gian làm việc chưa xóa được con người: hãy xóa
cả những tài khoản người dùng chỉ thuộc không gian làm việc đó (không bao giờ xóa quản trị viên nền tảng), các dòng của
họ trong bảng `signup_requests` và thư đã vào hàng đợi gửi tới địa chỉ của họ. Nếu việc tạo tài khoản bị ngắt giữa chừng khiến ai đó có tài khoản
mà không có không gian làm việc, hãy xóa người dùng đó trong cơ sở dữ liệu để họ đăng ký lại.

## 6. Tạo đám cưới

Mọi bước dưới đây làm trong ứng dụng. Giao diện có tiếng Việt và tiếng Nhật; đổi ngôn ngữ bằng nút chọn ngôn ngữ.

1. **Đám cưới → Tạo đám cưới.** Chọn kiểu đám cưới (Việt Nam hoặc Nhật Bản) và địa chỉ công khai
   `https://<your domain>/i/<slug>`. Kiểu đám cưới quyết định các lễ và mẫu thiệp có thể chọn, và sau này không đổi
   được.
2. **Các lễ.** Thêm từng lễ với ngày, giờ và địa điểm. Đám cưới Việt có thể hiện thêm ngày âm lịch.
3. **Mẫu thiệp.** Chọn một trong các mẫu thiệp (mục 7).
4. **Nội dung thiệp.** Tên, gia đình, lời mời, ảnh, tài khoản nhận quà. **Xem trước** cho thấy kết quả.
5. **Đăng thiệp.** Trang công khai bắt đầu hiển thị. Những thay đổi về nội dung hoặc mẫu thiệp sau đó chỉ tới khách
   khi bạn bấm **Đăng lại**. **Gỡ thiệp** đưa trang về trạng thái ẩn mà không mất nội dung.
6. **Khách mời.** Thêm từng khách, hoặc nhập bảng tính bằng **Khách mời → Nhập từ tệp**.
   - Mỗi khách có một link riêng `/g/<token>`, mở thiệp và form xác nhận tham dự của chính họ.
   - Nếu link bị lộ, hãy thu hồi link đó hoặc cấp link mới.
7. **Xác nhận tham dự.** Câu trả lời của khách hiện ở mục **Xác nhận tham dự** và xuất được ra CSV hoặc Excel. Nếu đã
   cấu hình email, cô dâu chú rể còn nhận thông báo qua email.
8. **In thiệp.** **Khách mời → In thiệp** tạo thiệp để in (mục 8).

Lịch trình, ngân sách và sổ quà mừng nằm trong cùng thanh bên. Cô dâu chú rể điền dần trong lúc chuẩn bị.

## 7. Mẫu thiệp

Ba mẫu thiệp có sẵn trong `packages/invitation-templates/templates/<id>/`:

| ID | Tên | Kiểu đám cưới |
| --- | --- | --- |
| `vn-lich-son` | Lịch Son | Việt Nam |
| `vn-sen-hong` | Sen Hồng | Việt Nam |
| `jp-yui` | Yui (Kết, 結) | Nhật Bản |

Mỗi mẫu có thiệp web và thiệp in ở ba khổ: A5, A6 và A5 gấp đôi. Lề cắt là 3 mm.

**Lưu ý về nội dung mẫu:**
- Đổi câu chữ trong trình sửa của cô dâu chú rể. Những câu nhạy cảm về phong tục không bao giờ được viết cứng trong
  mẫu thiệp.
- Các cặp đôi, địa chỉ và tài khoản ngân hàng trong mẫu đều là hư cấu. Tên ngân hàng trong mẫu không có thật.
- Ảnh album mẫu do AI tạo, và người trong ảnh không có thật. Hãy thay bằng ảnh thật của cô dâu chú rể, và không giới
  thiệu ảnh mẫu như ảnh người thật.

**Thêm hoặc sửa mẫu thiệp.** Mỗi mẫu thiệp là một thư mục độc lập gồm HTML, CSS, font và một `meta.json`. Hợp đồng dữ
liệu của mẫu thiệp là JSON Schema trong `packages/invitation-schema` cùng `content.schema.json` của từng mẫu. Để
thêm một mẫu:

1. Chép thư mục của mẫu vào `packages/invitation-templates/templates/<id>/`. Giữ nguyên `LICENSES.md` và mọi file
   `assets/fonts/OFL-*.txt`.
2. Sinh lại danh mục mẫu bằng `pnpm --filter @app/invitation-templates gen`. Lệnh sẽ báo lỗi nếu mẫu vi phạm hợp
   đồng dữ liệu.
3. Build lại và khởi động lại: `docker compose build web && docker compose up -d web`.

Mẫu thiệp được dựng qua một bộ render có lọc nội dung:
- Mẫu thiệp không chạy được script trên trang của khách.
- Cô dâu chú rể không chèn được HTML qua nội dung họ nhập.

## 8. Thiệp in

**Khách mời → In thiệp** (chỉ quản trị viên) tạo thiệp cho từng khách, hoặc cho một nhóm khách đã lọc:
- Mỗi thiệp có mã mời của khách và một QR dẫn tới thiệp riêng của khách đó.
- Khi cô dâu chú rể đã khai tài khoản ngân hàng, thiệp có thêm QR mừng cưới (VietQR). Nội dung chuyển khoản của QR
  này chứa mã mời, để đối chiếu quà mừng.
- Mẫu thiệp Nhật thường để trống ô QR mừng cưới, vì ご祝儀 được trao tận tay.

Thiệp được tạo ngay trong trình duyệt. Bấm **In / Lưu PDF**, rồi:
- chọn máy in **Lưu dưới dạng PDF**;
- chọn lề **Không** và bật **Đồ họa nền**;
- giữ tỉ lệ 100 %.

Mỗi trang PDF là một mặt giấy. In hai mặt; với thiệp gấp đôi, lật theo cạnh ngắn.

- **Máy in ở nhà hoặc văn phòng:** chọn khổ không có lề cắt. Thiệp sẽ có một viền trắng mỏng, vì phần lớn máy in
  không in được sát mép giấy.
- **Nhà in:** chọn **Gửi nhà in (thêm 3 mm lề cắt)** với cả ba khổ.
  - Mỗi cạnh được thêm 3 mm, nên trang PDF lớn hơn khổ thành phẩm 6 mm.
  - PDF không có dấu cắt. Hãy báo nhà in khổ thành phẩm (A5, A6, hoặc A4 cho thiệp gấp) và lề cắt 3 mm.
  - Giấy gợi ý: 250–300 gsm mờ cho thiệp phẳng, 200–250 gsm có đường gấp cho thiệp gấp đôi.
- **Danh sách khách dài** được chia thành từng phần 200 thiệp.

**VietQR.** Nếu QR mừng cưới không mở được trong app ngân hàng, hãy điền rõ mã BIN 6 chữ số của ngân hàng trong tài
khoản nhận quà. Nếu để trống, BIN được tra theo tên ngân hàng. QR chỉ là mã chuyển khoản thông thường: ứng dụng không
xử lý thanh toán.

## 9. Sao lưu

Cần sao lưu hai thứ: cơ sở dữ liệu và các tệp đã tải lên. Hãy để script và các bản dump trong một thư mục riêng, nằm
ngoài `/srv/wedplan`: khi nâng cấp (mục 10), thư mục đó bị thay thế, và quá trình build image đọc mọi thứ bên trong nó.

```sh
sudo mkdir -p /srv/wedplan-backups && sudo chown "$USER" /srv/wedplan-backups
chmod 700 /srv/wedplan-backups   # the dumps hold guests' personal data
```

Với phần lớn trang, một cron job chạy hằng ngày là đủ:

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

Chép thư mục `/srv/wedplan-backups` sang một máy khác hoặc lên object storage. Bản sao lưu nằm cùng ổ đĩa sẽ mất cùng ổ đĩa đó.

**Khôi phục** khi ứng dụng đã dừng. Tạm comment dòng cron `mail` cho tới khi khôi phục xong:

```sh
docker compose stop web
docker compose exec -T db pg_restore -U app -d wedplan --clean --if-exists < /srv/wedplan-backups/db-<stamp>.dump
docker run --rm -v wedplan_uploads:/data -v /srv/wedplan-backups:/backup alpine \
  sh -c "find /data -mindepth 1 -delete && tar xzf /backup/uploads-<stamp>.tgz -C /data"
docker compose up -d web
```

Hãy thử khôi phục một lần trên máy chủ thử nghiệm. Đó là cách duy nhất để biết bản sao lưu dùng được.

## 10. Nâng cấp

Chỉ nâng cấp từ một bản phát hành cũ hơn của chính sản phẩm này: các migration cơ sở dữ liệu của nó là một chuỗi
liền mạch.

1. Đọc `CHANGELOG.md` và `packages/db/migrations/MIGRATION_NOTES.md` trong gói mới.
2. Sao lưu (mục 9).
3. Giải nén gói mới ra cạnh thư mục cũ, chép ba tệp cấu hình của bạn sang, rồi đổi chỗ hai thư mục. Giải nén đè lên
   thư mục cũ sẽ để sót lại những tệp mà phiên bản mới đã xóa.
   Nếu thư mục này là bản clone của kho mã, hãy chạy `git pull` trong đó thay cho bước này.

   ```sh
   unzip -q <new archive>.zip -d /tmp/wedplan-new
   cp /srv/wedplan/.env.production /srv/wedplan/.env /srv/wedplan/compose.yml /tmp/wedplan-new/*/
   old=/srv/wedplan-old-$(date +%Y%m%d-%H%M)
   mv /srv/wedplan "$old" && mv /tmp/wedplan-new/* /srv/wedplan && rmdir /tmp/wedplan-new
   cd /srv/wedplan
   ```

   Mã cũ được giữ lại trong `/srv/wedplan-old-<ngày>` để quay lại khi cần. Hãy xóa thư mục này khi phiên bản mới đã
   chạy ổn một thời gian.

   Nếu nâng cấp từ bản 1.x: hãy chép thêm thư mục của mọi mẫu thiệp đang dùng mà mục 7 không liệt kê vào
   `packages/invitation-templates/templates/`, rồi chạy `pnpm --filter @app/invitation-templates gen` ở bước 4, sau
   lệnh cài đặt và trước lệnh build. Nếu bỏ qua, thiệp đã đăng bằng các mẫu đó sẽ không mở được nữa.

   Nếu đã sửa mã nguồn, hãy chuyển các thay đổi của bạn sang ngay lúc này (dùng `git diff` nếu bạn đã làm theo mục 2).
4. Cài đặt, build lại và chạy migration:

   ```sh
   pnpm install --frozen-lockfile
   docker compose build web
   DATABASE_URL='postgresql://app:<db password>@127.0.0.1:5432/wedplan' pnpm db:migrate
   docker compose up -d web
   curl -fsS http://127.0.0.1:3000/api/health
   ```

Muốn quay lại một bản phát hành mà migration đã chạy, hãy khôi phục bản sao lưu ở bước 2 (mục 9), rồi mới đưa mã cũ
trở lại (thư mục `/srv/wedplan-old-<ngày>` ở bước 3) và build lại. Không chạy mã cũ trên cơ sở dữ liệu đã migrate. `MIGRATION_NOTES.md` mô tả cách lùi thủ công
cho từng migration, và phần lớn các cách đó làm mất dữ liệu thêm vào từ sau migration.

## 11. Giấy phép

- **Phần mềm này:** GNU Affero General Public License, phiên bản 3; xem [`LICENSE`](../LICENSE) ở thư mục gốc của
  kho mã. Nếu bạn chạy một bản đã sửa đổi cho người khác dùng qua mạng, điều 13 yêu cầu bạn cung cấp mã nguồn
  của bản đó cho họ. Các phần của bên thứ ba giữ giấy phép riêng: xem `LICENSES.md` của từng mẫu thiệp.
- **Font:** mọi font đi kèm mẫu thiệp đều theo SIL Open Font License 1.1, không có Reserved Font Name.
  - Bạn được phục vụ font từ máy chủ của mình, và được bán hoặc triển khai trang có dùng các font này.
  - Bạn không được bán riêng các file font.
  - Trong mọi bản bạn triển khai hoặc chuyển cho người khác, file `OFL-*.txt` phải nằm cạnh font tương ứng và
    `LICENSES.md` của từng mẫu phải giữ nguyên chỗ.
  - Thiệp in và file PDF là tài liệu, không phải phát hành font, nên không chịu điều kiện nào của giấy phép font.
- **Cập nhật và hỗ trợ:** các bản phát hành được đăng tại https://github.com/LEO-Branding/marryfolio/releases. Cộng đồng hỗ trợ qua mục
  issue của kho mã đó, theo khả năng tốt nhất; không có dịch vụ cài đặt hộ.
- **Thư viện mã nguồn mở:** ứng dụng dùng các gói mã nguồn mở theo giấy phép riêng của từng gói (chủ yếu MIT, Apache
  2.0 và ISC). `pnpm licenses list --prod` in ra danh sách này.
- **Nội dung mẫu:** ảnh, tên, địa chỉ và thông tin ngân hàng trong mẫu thiệp là nội dung demo hư cấu (mục 7).

## 12. Lưu ý bảo mật

- **Giới hạn tần suất.** Giới hạn đăng nhập và đặt lại mật khẩu được đếm trong cơ sở dữ liệu, theo địa chỉ của người
  dùng, nên khởi động lại không xóa bộ đếm. Cơ sở dữ liệu có lưu các địa chỉ đó. Không có giới hạn riêng theo tài khoản.
- **Chỉ chạy một container web.** Giới hạn gửi xác nhận tham dự và giới hạn của bản demo được đếm trong bộ nhớ của từng
  container. Hai container thì mỗi cái cho phép trọn giới hạn.
- **Địa chỉ IP của người dùng phía sau proxy.** Giới hạn tần suất tính theo địa chỉ của người dùng, đọc từ
  `CF-Connecting-IP` trước, sau đó mới đến giá trị đầu tiên của `X-Forwarded-For`.
  - Nếu không có Cloudflare đứng trước, proxy của bạn phải xóa `CF-Connecting-IP` do người dùng tự gửi; nếu không,
    người dùng có thể tự chọn «ô» giới hạn của mình. Ví dụ Caddy ở mục 4 làm việc này bằng `header_up -Cf-Connecting-Ip`.
  - Nếu có Cloudflare đứng trước, hãy giữ header đó và bỏ dòng này, nhưng chỉ khi máy chủ chỉ nhận traffic web từ
    Cloudflare (dùng Cloudflare Tunnel, hoặc tường lửa chỉ cho phép các dải địa chỉ của Cloudflare). Nếu không, người
    dùng có thể đi vòng qua Cloudflare, gọi thẳng vào máy chủ và tự gửi `CF-Connecting-IP`.
  - Với nginx, đặt `proxy_set_header X-Forwarded-For $remote_addr;` (không dùng `$proxy_add_x_forwarded_for`, vì nó
    giữ giá trị do người dùng gửi ở vị trí đầu) và `proxy_set_header CF-Connecting-IP "";`.
- **Giữ cơ sở dữ liệu ở chế độ riêng tư.** Tệp Compose chỉ mở PostgreSQL trên `127.0.0.1`. Đừng bao giờ đổi sang một
  địa chỉ công khai.
- **Secret nằm ngoài mã nguồn.** Mọi secret nằm trong `.env.production` và `.env`. Đừng đưa hai tệp này vào git hay
  vào bất kỳ bản mã nguồn nào bạn chuyển cho người khác. Quá trình build image không bao giờ đọc chúng.
- **Endpoint kiểm tra sức khỏe là công khai.** `/api/health` cho bất kỳ ai thấy nhãn `version` và `sha` của ứng
  dụng. Nếu điều đó quan trọng với bạn, hãy để trống `APP_VERSION` và `GIT_SHA`, hoặc chặn đường dẫn này ở proxy đối
  với truy cập từ bên ngoài.
- **Tệp tải lên luôn được tải xuống.** Tệp lưu trữ được gửi kèm `Content-Disposition: attachment` và
  `X-Content-Type-Options: nosniff`, nên tệp tải lên không bao giờ chạy trong trình duyệt như một trang web.
- **Đặt lại mật khẩu không làm lộ tài khoản.** Biểu mẫu trả lời giống nhau cho địa chỉ có và không có tài khoản. Đặt
  lại mật khẩu xong sẽ đăng xuất người dùng đó ở mọi nơi.

## 13. Xử lý sự cố

| Hiện tượng | Kiểm tra |
| --- | --- |
| Container web liên tục khởi động lại, log báo `Invalid environment variables` | Log nêu tên biến bị lỗi. Sửa `.env.production`, rồi chạy `docker compose up -d web`. |
| `/api/health` trả 503 | Không kết nối được cơ sở dữ liệu (kiểm tra `DATABASE_URL` và `docker compose ps db`), hoặc đã đặt `APP_ENV=production` khi chưa cấu hình email. |
| Trang báo lỗi sau khi nâng cấp | Chưa chạy migration. Chạy `pnpm db:migrate` (mục 10). |
| Email mời hoặc email đặt lại mật khẩu không tới | Kiểm tra cron job `mail` và log của nó, khóa `RESEND_API_KEY` có quyền full access, và `APP_MAIL_DOMAIN` đã được xác minh trên Resend. Trong lúc chờ, sao chép link mời hiện trên màn hình. |
| Đăng nhập xong lại bị đưa về trang đăng nhập, hoặc cookie bị từ chối | `BETTER_AUTH_URL` phải trùng chính xác với địa chỉ `https://` công khai mà trình duyệt đang dùng. |
| Link của khách báo «không tìm thấy» | Link đã bị thu hồi hoặc đã được cấp lại, hoặc thiệp chưa được đăng. |
