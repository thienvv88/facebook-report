# 📘 Facebook Post Report Pro (v2.6.3 Final Edition)

Công cụ quét và phân tích chỉ số **Facebook Post công khai** (Reactions + 7 loại cảm xúc, Comments, Shares, View Post, View Video/Reel), **Tab thu thập toàn bộ Bình luận & Ảnh đính kèm** (hỗ trợ cả bài viết thường, Group, Reels và **Livestream / Video**), và **Tab 🏆 Fanpage Analytics (Fanpage Karma Style)** quét 10–200 bài gần nhất (hoặc lọc theo 1–12 tháng gần nhất) + **Nhập trực tiếp CSV từ Meta Business Suite** — gồm 1 file Web App tĩnh (`index.html`) sẵn sàng đưa lên **GitHub Pages** và 1 **Chrome Extension (`v2.6.3`)**.

---

## 1. Các loại bài & chỉ số Facebook quét được

Hỗ trợ đầy đủ 4 nhóm link phổ biến trên `facebook.com` / `web.facebook.com` / `m.facebook.com` / `fb.watch`:
- **Bài Fanpage (Ảnh đơn, Multi-photo, Chữ, Link, Video)**
- **Bài Group công khai** (cả dạng `/groups/<slug>/posts/<id>` lẫn `?multi_permalinks=...`)
- **Facebook Reels** (`/reel/<id>`) — tự động lấy `View Video` từ Relay JSON hoặc thẻ `<meta>` (`og:title` / `twitter:title`)

| Chỉ số | Khả năng quét công khai | Ghi chú kỹ thuật |
| :--- | :--- | :--- |
| **Reactions (Tổng + 7 loại)** | ✅ Luôn lấy được | Gộp tất cả Relay JSON fragment theo ID bài viết và đối chiếu tổng cạnh `role="toolbar"`; loại trừ cảm xúc của bình luận. |
| **Comments** | ✅ Luôn lấy được | Hỗ trợ cả dạng chữ (`275 comments`), dạng icon-only (`341 [💬]`) trong Group và đối chiếu `total_comment_count`. |
| **Shares** | ✅ Luôn lấy được | Hỗ trợ cả dạng chữ (`116 shares`) và icon-only (`68 [↪]`) trong Group / trang đã đăng nhập. |
| **View Video / Reels** | ✅ Lấy được nếu công khai | Tự động lấy từ `play_count` / `video_view_count` / `<meta property="og:title">` và tự truy vấn fallback trang công khai nếu phiên đăng nhập Facebook ẩn bộ đếm. |
| **View Post (bài chữ / ảnh)** | ⚠️ Có điều kiện | Facebook **không công khai** lượt xem bài chữ/ảnh cho khách ngoài. Chỉ lấy được khi bài bật hiển thị *Views* công khai hoặc quét qua **Meta Graph API** của Fanpage bạn quản lý (`post_impressions`). Bạn cũng có thể bấm trực tiếp vào ô `View Post` trong bảng để bổ sung từ Meta Business Suite. |
| **Thu thập Bình luận (Tab 4)** | ✅ Đầy đủ + Ảnh + Livestream | Hỗ trợ cả bài viết thường, Group, Reels và **Livestream / Video** (tự nhận diện cột bình luận bên phải ngoài `[role="main"]` / `[role="complementary"]`, tự chuyển *"Phù hợp nhất" / "Bình luận trực tiếp" → "Tất cả bình luận"*), thu song song **DOM + GraphQL Tap (có flush buffer) + SSR JSON**, lấy **cả hình ảnh đính kèm**, chuẩn hoá **100% thời gian `YYYY-MM-DD HH:mm`**, sắp xếp **Cũ → Mới** và gom **Reply ngay dưới bình luận gốc** tới **10.000 bình luận**. |
| **Fanpage Analytics (Tab 5)** | ✅ 10–200 bài / 1–12 tháng / CSV Business Suite | Quét 10–200 bài mới nhất hoặc lọc theo 1–12 tháng qua **SSR + GraphQL Feed Tap (loại bài ảo `attached_story`) + DOM (`set=pcb.` Multi-Photo + tự mở `Xem thêm`) + tự động bổ sung View Video & bài 0 tương tác**; hỗ trợ nhập thẳng **CSV Meta Business Suite**; 7 biểu đồ trực quan (Creative Mix/Perf, Chủ đề Mix/Perf, Độ dài Caption, Timeline Xu hướng, Khung giờ vàng), Heatmap Thứ × Khung giờ, 10 Content Pillars có trọng số, Từ khoá nổi bật, Top 5 Winners/Losers, Báo cáo đề xuất 30 ngày & Xuất Excel đầy đủ. |

---

## 2. Cài đặt / Cập nhật Chrome Extension (`v2.6.3`)

1. Mở Chrome và truy cập `chrome://extensions`.
2. Bật **Developer mode** (góc trên bên phải).
3. Nếu cài mới: bấm **Load unpacked** và chọn thư mục `extension/` trong dự án này. Nếu đã cài bản cũ: bấm biểu tượng **🔄 Reload** trên thẻ **Facebook Post Report Pro — Scanner**.
4. *(Nếu mở `index.html` trực tiếp từ ổ đĩa bằng `file:///...`)*: bấm **Details** ở thẻ Extension → bật **Allow access to file URLs**.
5. Mở `index.html` (trên GitHub Pages, `localhost` hoặc trực tiếp file), góc trên sẽ hiển thị `🟢 Extension v2.6.3: Sẵn sàng`.

---

## 3. Đưa lên GitHub Pages

1. Tạo repository mới trên GitHub (ví dụ: `facebook-report`).
2. Upload toàn bộ file (`index.html`, `README.md`, `facebook-report-extension-v2.6.3.zip`, thư mục `extension/`, `.gitignore`) lên nhánh `main`.
3. Vào **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main` / `/root`)**.
4. Truy cập `https://<username>.github.io/facebook-report/` — Chrome Extension đã cấp quyền sẵn `https://*.github.io/*`, và người dùng mở trang web có thể bấm thẳng nút **⬇️ Tải gói Extension v2.6.3 (.ZIP)** trong popup hướng dẫn.

---

## 4. Các Engine quét hỗ trợ trong Web App

1. **🧩 Chrome Extension (Khuyên dùng - Miễn phí):** Quét tuần tự trên 1 tab nền duy nhất (đã fix đồng bộ listener `navigateTabAndWait` cho batch nhiều link liên tiếp).
2. **☁️ Apify Cloud API:** Dán `Apify API Token` ($5/tháng miễn phí), hỗ trợ `facebook-posts-scraper`, `facebook-reels-scraper` và `facebook-comments-scraper`.
3. **🔑 Meta Graph API (Fanpage chính chủ):** Dán `Page Access Token` để lấy đủ `post_impressions` (View Post), `post_video_views`, Reactions 7 loại, Comments và Shares.
4. **⚡ RapidAPI / Custom Proxy & Nhập JSON/CSV:** Kết nối bất kỳ endpoint JSON nào hoặc nhập trực tiếp file `.JSON` / `.CSV`.
