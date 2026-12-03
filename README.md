> **V2.1.0 – Stability Fix:** Đọc [báo cáo bàn giao và cấu hình](docs/V2.1-TEST-REPORT.md) trước khi deploy. CI dùng `bun install --frozen-lockfile`, sau đó `npm run build`. Google Drive và bộ cài WinGet fallback cần cấu hình thật.

# HACHIHI PC Setup V1

Website chọn phần mềm Windows + PowerShell Runner. Frontend tĩnh, danh mục JSON, deploy trên Vercel; không cần database, backend hay tài khoản người dùng.

## Chức năng V1

- Danh mục phần mềm theo nhóm, tìm kiếm, chọn từng app / chọn mặc định.
- Yêu thích được lưu trong localStorage của trình duyệt.
- Admin sửa JSON, kiểm tra cấu trúc, tải JSON, đọc và commit `public/catalog/apps.json` lên GitHub bằng GitHub Contents API.
- Xuất `selection.json` và tải PowerShell Runner.
- Runner cài tuần tự qua WinGet, bỏ qua ứng dụng đã cài (dựa trên kết quả `winget list`), cài font TTF/OTF/TTC hoặc ZIP font, kiểm tra SHA256 tùy chọn.
- Nhật ký website và log cài đặt chi tiết + summary JSON lưu cục bộ trên laptop.

## 1. Chạy thử trên máy phát triển

Cần Node.js LTS (18+ khuyến nghị) và npm.

```bash
npm install
npm run dev
```

Mở URL Vite hiển thị trong terminal (thường là `http://localhost:5173`).

Build kiểm tra:

```bash
npm run build
npm run preview
```

## 2. Deploy GitHub + Vercel

1. Tạo repository GitHub mới, ví dụ `hachihi-pc-setup`.
2. Giải nén source code, mở terminal tại thư mục dự án.
3. Commit và push toàn bộ source lên nhánh `main`:

```bash
git init
git add .
git commit -m "Initial HACHIHI PC Setup V1"
git branch -M main
git remote add origin https://github.com/<GITHUB_USER>/hachihi-pc-setup.git
git push -u origin main
```

4. Đăng nhập Vercel → Add New → Project → Import repository vừa tạo.
5. Framework Preset: Vite. Build Command: `npm run build`. Output Directory: `dist`. Install Command: `npm install`.
6. Deploy. Mỗi lần push code hoặc catalog lên `main`, Vercel tự build/deploy.

Không cần Environment Variables cho bản V1.

## 3. Dùng trên laptop Windows mới

Điều kiện:
- Windows 10/11 x64; WinGet được cung cấp thông qua Microsoft App Installer.
- Có kết nối Internet để tải WinGet packages / font.
- Tài khoản Windows thông thường. Runner cài font theo tài khoản hiện tại; một số installer WinGet có thể tự yêu cầu UAC nếu cần cài ở phạm vi toàn máy.

Các bước:
1. Mở website Vercel đã deploy.
2. Tích chọn các ứng dụng muốn cài.
3. Nhấn **Tải bộ cài**.
4. Tải cả hai file: `Install-HachihiApps.ps1` và `selection.json`.
5. Đặt hai file trong cùng một thư mục, ví dụ `C:\HACHIHI-Setup`.
6. Mở PowerShell tại thư mục đó và chạy:

```powershell
powershell -ExecutionPolicy Bypass -File .\Install-HachihiApps.ps1
```

7. Chấp thuận hộp thoại UAC nếu installer chính thức yêu cầu. Runner không tự nâng quyền toàn bộ tiến trình, tránh cài ứng dụng per-user vào nhầm hồ sơ Administrator. Runner cài font vào hồ sơ người dùng hiện tại và ghi log vào thư mục `logs` cạnh Runner.

Nếu Windows báo thiếu WinGet: mở Microsoft Store → Library → Get updates, cập nhật **App Installer**, sau đó chạy lại.

## 4. Quản trị catalog

Mở nút **Quản trị** trên website. Tạo Fine-grained Personal Access Token tại GitHub với:
- Resource owner: tài khoản/organization sở hữu repo.
- Repository access: chỉ chọn repository HACHIHI PC Setup.
- Repository permissions: **Contents: Read and write**.
- Không cấp Administration, Actions, Secrets hay quyền không cần thiết.

Nhập owner, repo, branch và token; chọn **Tải JSON hiện tại**; sửa JSON; chọn **Kiểm tra JSON**; cuối cùng **Lưu lên GitHub**. Token chỉ nằm trong bộ nhớ trang đang mở, không được ghi vào localStorage hoặc gửi đến Vercel. Đóng/tải lại tab để xóa token khỏi bộ nhớ trang. Chỉ dùng trên website HTTPS do bạn kiểm soát.

### Thêm ứng dụng WinGet

Thêm một object trong `apps`:

```json
{
  "id": "my-app",
  "name": "Tên ứng dụng",
  "category": "utilities",
  "type": "winget",
  "packageId": "Publisher.PackageId",
  "description": "Mô tả ngắn",
  "publisher": "Publisher",
  "defaultSelected": false,
  "enabled": true,
  "tags": ["utility"]
}
```

Lấy Package ID từ nguồn chính thức hoặc kiểm tra bằng `winget search "Tên ứng dụng"`. Trước khi đưa vào catalog dùng thật, xác minh đúng publisher, package ID, installer behavior và điều khoản bản quyền.

### Thêm bộ font

Thêm object kiểu `font`:

```json
{
  "id": "font-family-name",
  "name": "Tên bộ font",
  "category": "fonts",
  "type": "font",
  "description": "Bộ font TTF/OTF",
  "downloadUrl": "https://example.org/trusted-font-package.zip",
  "sha256": "",
  "defaultSelected": false,
  "enabled": true,
  "tags": ["font", "vietnamese"]
}
```

`downloadUrl` phải là HTTPS và trỏ trực tiếp đến file `.zip`, `.ttf`, `.otf` hoặc `.ttc`. ZIP chỉ cài các file font có phần mở rộng TTF/OTF/TTC; các file khác bị bỏ qua. Nếu nhà phát hành cung cấp SHA256, điền vào trường `sha256` để Runner xác minh file trước khi cài. Chỉ phân phối font có giấy phép cho phép cài đặt/phân phối phù hợp. Không dùng URL từ nguồn không rõ.

## 5. Nhật ký

- Nhật ký website (tạo bộ cài / cập nhật catalog) nằm trong localStorage của trình duyệt.
- Nhật ký Runner nằm tại `logs/HACHIHI-Setup-YYYYMMDD-HHMMSS.log`.
- File tổng kết JSON cùng thư mục ghi trạng thái Success / Skipped / Failed từng ứng dụng.
- Runner không gửi log hoặc dữ liệu máy tính về server.

## 6. Cấu trúc dự án

```text
hachihi-pc-setup/
├── index.html
├── package.json
├── vercel.json
├── src/
│   ├── main.js             # UI, lựa chọn, admin, GitHub API, log
│   └── style.css           # giao diện responsive
├── public/
│   ├── catalog/apps.json   # danh mục ứng dụng
│   ├── runner/             # file Runner website cho phép tải
│   └── favicon.svg
├── runner/                 # bản source Runner để phát triển
└── docs/
```

## 7. Giới hạn / lưu ý V1

- Đây là bộ cài online, không phải kho phần mềm offline. Mỗi máy cần Internet.
- Website không thể tự cài chương trình trong trình duyệt; người dùng phải tải và chạy Runner cục bộ.
- Không có remote execution, không thu thập thông tin máy, không tự chạy nền.
- Package ID WinGet và URL tải font có thể thay đổi theo nhà phát hành; xác minh trước khi dùng trong môi trường triển khai thật.
- Một số installer có thể không hỗ trợ silent install hoặc yêu cầu thao tác bổ sung / khởi động lại. WinGet sẽ trả mã lỗi và Runner ghi lại.
- V1 bỏ qua app đã cài dựa trên kết quả `winget list`; nếu đầu ra WinGet theo ngôn ngữ hoặc định dạng khác, hãy kiểm tra log và cập nhật logic kiểm tra theo môi trường.
- V1 cài font theo người dùng vào `%LOCALAPPDATA%\Microsoft\Windows\Fonts` và đăng ký trong HKCU, không cần quyền Administrator. Có thể cần đóng/mở lại ứng dụng để font mới xuất hiện.
- Admin dùng token GitHub trong trình duyệt. Chỉ cấp Fine-grained PAT cho đúng repo và quyền Contents tối thiểu; không dùng token classic có quyền rộng.

## 8. Kiểm tra trước khi triển khai diện rộng

1. Test trên máy Windows 10 và Windows 11 sạch.
2. Test một app đã cài sẵn và một app chưa cài.
3. Test mất mạng giữa chừng và chạy lại.
4. Test một font ZIP có nhiều file font và một file SHA256 sai.
5. Test token GitHub sai quyền, branch sai và JSON sai schema.
6. Xác minh publisher, Package ID, silent install và license của từng phần mềm trong catalog.
