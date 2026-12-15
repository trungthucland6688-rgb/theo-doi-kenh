# Theo dõi kênh Scavi & Ray

Trang theo dõi follower, video và xếp loại các kênh TikTok, Facebook.

- Danh sách kênh lấy từ bảng tính Google (sửa bảng tính là app tự nhận).
- GitHub tự chạy `collect.cjs` mỗi 30 phút (`.github/workflows/collect.yml`) và lưu số liệu vào `data/`.
- Trang web (`index.html`) đọc các tệp trong `data/`.
- Mã Facebook, nếu có, cất trong Settings > Secrets của kho: `FB_PAGE_TOKENS` hoặc `FB_TOKEN`. Không bao giờ ghi mã vào kho.
