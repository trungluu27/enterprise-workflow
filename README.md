# Lượt – quản lý quy trình cho doanh nghiệp nhỏ

Web để công ty tự vẽ quy trình, gửi phiếu, duyệt trên điện thoại và thấy ngay việc đang tắc ở đâu. "Lượt" là tên tạm, đổi ở `apps/web/src/ui/brand.ts`.

- Thiết kế: [docs/superpowers/specs/2026-12-12-workflow-mvp-design.md](docs/superpowers/specs/2026-12-12-workflow-mvp-design.md)
- Kế hoạch: [docs/superpowers/plans/2026-12-12-workflow-mvp.md](docs/superpowers/plans/2026-12-12-workflow-mvp.md)

## Chạy trên máy phát triển

Cần Node 22 trở lên và Docker Desktop đang chạy. Nếu máy chưa có `pnpm`, thay `pnpm` bằng `corepack pnpm` trong các lệnh dưới.

```bash
pnpm install
pnpm setup-env   # tạo .env với mật khẩu ngẫu nhiên
pnpm infra       # PostgreSQL, Redis, kho tệp
pnpm migrate     # tạo cấu trúc dữ liệu
pnpm dev         # mở http://localhost:4000
```

Lần đầu, vào `/dang-ky` để tạo công ty, mời người ở trang **Công ty**, rồi tạo quy trình từ mẫu ở trang **Quy trình**.

## Kiểm thử

```bash
pnpm typecheck
pnpm test        # engine, kiểm tra sơ đồ, thao tác vẽ
pnpm test:int    # các service với PostgreSQL, Redis, kho tệp thật (cần pnpm infra)
pnpm test:e2e    # trình duyệt Chrome, cỡ máy tính và điện thoại (cần pnpm dev)
```

## Cấu trúc

| Thư mục | Việc |
|---|---|
| `packages/engine` | Engine quy trình, kiểm tra sơ đồ, giờ làm việc, mẫu có sẵn. Hàm thuần, dùng chung cho máy chủ và trình duyệt |
| `packages/contracts` | Kiểu dữ liệu sự kiện giữa các service |
| `packages/platform` | Cơ sở dữ liệu và cách ly công ty, outbox, hàng đợi, đăng nhập |
| `services/identity` | Công ty, người dùng, phòng ban, đăng nhập |
| `services/workflow` | Quy trình, phiếu, tệp, nhắc hạn, báo cáo, sao lưu |
| `services/worker` | Thông báo; nơi thêm email và Zalo sau này |
| `apps/web` | Giao diện và cửa duy nhất tới các service |

## Đưa lên máy chủ

Cần một máy chủ Linux có Docker (gợi ý 2 CPU, 4 GB RAM trở lên), một tên miền đã trỏ về máy chủ, cổng 80 và 443 mở.

```bash
git clone <kho mã> luot && cd luot
docker run --rm -v "$PWD:/w" -w /w node:24-alpine node scripts/make-env.mjs --domain app.congty.vn
docker compose --env-file .env.prod -f infra/compose.prod.yml up -d --build
```

Chứng chỉ HTTPS được xin tự động. **Cất một bản `.env.prod` ở nơi khác**: mất file này thì không mở lại được dữ liệu cũ.

Cập nhật phiên bản: sao lưu, `git pull`, rồi chạy lại lệnh `up -d --build`. Cấu trúc dữ liệu tự cập nhật trước khi các service khởi động.

## Vận hành

Đặt `C="docker compose --env-file .env.prod -f infra/compose.prod.yml"` và `B="node_modules/.bin/tsx services/workflow/src/backup.ts"`.

| Việc | Lệnh |
|---|---|
| Xem tình trạng, nhật ký | `$C ps`, `$C logs -f workflow` |
| Sao lưu ngay | `$C exec backup $B once` |
| Quản trị duy nhất quên mật khẩu | `$C exec identity node_modules/.bin/tsx scripts/ops.ts reset-link <email>` |
| Chạy lại sự kiện lỗi | `$C exec identity node_modules/.bin/tsx scripts/ops.ts retry` |
| Danh bạ bên quy trình bị lệch | `$C exec identity node_modules/.bin/tsx scripts/ops.ts resync` |

Bản sao lưu đầu tiên chạy ngay khi khởi động, sau đó vào 2 giờ sáng hằng ngày, giữ 14 ngày trong `backups/` (đổi bằng `BACKUP_DIR` trong `.env.prod`). Thư mục này nằm cùng máy chủ, nên **cần chép định kỳ sang nơi khác**.

Khôi phục:

```bash
$C stop identity workflow worker web backup
$C run --rm migrate
$C run --rm backup $B restore /backups/<tệp .dump>
$C up -d
```

`$C ps` hiện `backup` là `unhealthy` khi hơn 26 giờ chưa sao lưu được. Hãy xem tình trạng này định kỳ.

## Chưa có trong bản này

Email, Zalo, chữ ký số (mới có ảnh chữ ký trên bản in), API cho ứng dụng khác, việc lặp, các nhánh chạy song song độc lập, ứng dụng di động riêng. Email đăng ký chưa được xác minh.
