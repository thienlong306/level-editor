# Level Editor

Tool web để dựng màn chơi 2D và 3D cho game tìm đồ vật: kéo thả đồ vật, chỉnh vùng chạm, đường đi, thứ tự trước sau, và làm màn cùng Gemini.

*A browser editor for the scenes of hidden object games (2D and 3D). The interface is in Vietnamese. AI assistants: read [`GEMINI.md`](GEMINI.md).*

## Dùng ngay trên web

Mở trang GitHub Pages của repo này trên máy tính. Không cần cài gì, trang mở sẵn một màn mẫu để thử.

1. **⬆ Tải màn lên**: chọn thư mục của một màn (có `scene.json` bên trong), cả thư mục `scenes` của game, hoặc file ZIP. Kéo thả vào trang cũng được.
2. Sửa rồi **Lưu**. Bài được giữ trong trình duyệt, đóng trang mở lại vẫn còn.
3. **⬇ Xuất ZIP**: lấy về một màn, hoặc cả thư mục `scenes` nếu lúc đầu bạn tải lên cả thư mục. Cấu trúc bên trong giữ nguyên; giải nén, xoá thư mục cũ của màn trong `assets/scenes` rồi chép thư mục mới vào (chỉ chép đè thì file của vật đã xoá còn sót lại).

**File không gửi lên mạng**, tất cả nằm trong trình duyệt của bạn. Xoá dữ liệu trình duyệt thì mất bài, nên hãy xuất ZIP khi làm xong. Màn tạo mới trên trang có kèm file `THEM-VAO-scenes.json.txt` chỉ cách thêm màn vào danh sách của game.

Nếu không muốn qua ZIP: trong cửa sổ **Tải màn lên**, mục *Sửa thẳng thư mục trên máy* (Chrome, Edge) cho tool ghi trực tiếp vào thư mục dự án.

## Chạy trên máy

Có thêm hai nút **Chạy test** và **Mở game**. Cần Node.js 22.18 trở lên.

```
npm install
npm run dev
```

Mở http://127.0.0.1:5178. Để tool biết game nằm ở đâu, tạo file `local.json` cạnh `package.json` (git bỏ qua file này):

```json
{ "scenes": "D:/duong/dan/toi/game/assets/scenes" }
```

## Dùng

**Làm màn mới**
1. **+ Màn mới**: chọn 2D hoặc 3D, đặt tên. Id không đổi được sau khi phát hành, vì game lưu tiến trình theo id.
2. Ở bảng bên phải (khi chưa chọn vật nào): chọn ảnh nền (2D, nên là 2048 × 2048) hoặc ảnh sàn và tường (3D), số gợi ý, góc nhìn lúc mở màn. Nhạc nằm ở nút **🎵 Nhạc và cài đặt màn** (chỉ nhận `.mp3`).
3. **+ Thêm vật**: ít nhất hai vật cần tìm. Icon được làm tự động từ ảnh hoặc model.
4. **Chụp ảnh thu nhỏ từ màn này**, rồi **Lưu**. Màn đứng cuối `scenes.json` và mở khoá khi chơi xong màn trước nó.
5. **Chạy test**, rồi **Mở game** (hai nút này chỉ có khi chạy trên máy).

**Sửa vật**: bấm để chọn, **rồi** mới kéo.
- **Kích thước và vùng chạm** (2D): kéo ô vuông cam để đổi cỡ (Shift: kéo tự do), kéo chấm xanh lá để đổi vùng chạm. Vùng chạm có thể là hình tròn, chữ nhật hoặc đa giác.
- **Xoay và tỉ lệ** (3D): góc xoay, tỉ lệ, treo trên tường. Giữ **Shift** khi kéo vật để nâng lên, hạ xuống. **Bám bề mặt** đặt vật lên mặt đang chỉ vào; **Thả xuống mặt bên dưới** hạ vật xuống mặt gần nhất.
- **Tên và file**: tên hai ngôn ngữ, ảnh, model, icon, âm thanh, sprite sheet. Tool tự đặt tên file và đổi JPG, WebP sang PNG. Số cột và hàng của sheet được đoán từ cỡ ảnh tĩnh.
- **Trước và sau** (2D): **Trước**, **Sau** hoặc **Tự động** (theo số lớp) với từng trang trí. Trong màn 3D, vật gần camera hơn thì che vật kia.
- **Di chuyển**: kéo các chấm xanh có số, chỉnh tốc độ, thời gian nghỉ, kiểu đi. **Chạy thử** cho vật đi và sprite sheet chạy như trong game.
- **Nhân đôi** (**Ctrl+D**): đồ cần tìm có thêm một chỗ cần tìm (`copies`), dùng chung ảnh. Trang trí thành một vật mới có file riêng.
- **Xoá** (**Delete**). **Ctrl+Z** hoàn tác, **Ctrl+Y** làm lại, **Ctrl+S** lưu, **Esc** bỏ chọn.

**Khung** cho xem phần màn mà điện thoại hoặc desktop thấy khi mở màn. Danh sách **điều cần xem** ở cuối bảng bên phải báo sớm các lỗi thường gặp; bấm vào để chọn đúng vật. Game và test của nó vẫn là nơi quyết định.

File bị thay hoặc bị xoá được cất vào thùng rác khi lưu (`.trash/` của tool khi chạy trên máy, `.level-editor-trash/` khi sửa thẳng thư mục trên máy), không mất hẳn. Hoàn tác không lấy lại ảnh cũ của một file đã thay; muốn vậy thì bấm **Bỏ thay đổi** trước khi lưu.

Game lưu tiến trình theo số thứ tự của bản sao, nên với màn đã phát hành đừng xoá bản sao ở giữa.

## Làm màn cùng Gemini trên web

Bấm **✦ Gemini**. Với màn hoàn toàn mới, tạo màn bằng **+ Màn mới** trước.

1. Viết bạn muốn gì.
2. **Chép câu lệnh** và dán vào gemini.google.com, rồi **Chép ảnh màn** và dán vào cùng tin nhắn đó. Câu lệnh đã có luật chơi, cách trả lời và những gì đang có trong màn.
3. Chép nguyên câu trả lời, dán vào ô, bấm **Áp dụng**. Nếu câu trả lời sai, màn giữ nguyên và có nút **Chép lỗi để gửi lại Gemini**. **Ctrl+Z** bỏ cả lượt.
4. Vật mới hiện là ô màu cho tới khi có ảnh. Ở mục **Vẽ ảnh**: **Chép câu lệnh vẽ**, dán vào Gemini, chép ảnh Gemini vẽ rồi bấm **Dán ảnh** (hoặc tải về và **Chọn file**). Tối đa 9 vật được vẽ chung một ảnh: tool tách từng vật, bạn xem lại tên rồi bấm **Dùng các ảnh này**. Cần nét hơn thì vẽ riêng từng vật. Nền hồng (#FF00FF) được tách và cắt gọn tự động, icon cũng tự có.
5. **Chép lời nhờ xem lại** và **Chép ảnh mới** để Gemini tự sửa tiếp. Vừa ý thì **Lưu**.

Ảnh có nền trơn màu khác: chọn vật, vào **Tên và file**, bấm **Tách nền trơn**. Gemini không làm được model `.glb`, nên trong màn 3D nó chỉ sắp xếp model có sẵn.

## Để một agent chạy trên máy làm màn (Gemini CLI, Antigravity)

Agent không dùng trang web mà dùng dòng lệnh `cli/level.ts`: xem màn (`show`), chụp ảnh có lưới toạ độ (`look`), làm một danh sách lệnh trong file JSON (`apply`), kiểm tra (`check`, `test`). Hướng dẫn cho Gemini nằm ở `GEMINI.md` trong thư mục này; `GEMINI.md` ở thư mục gốc dẫn tới nó.

Cần Chrome hoặc Edge trên máy (dòng lệnh chạy ngầm trang này để vẽ ảnh); đặt `LEVEL_EDITOR_BROWSER` nếu trình duyệt ở chỗ khác. Bạn vẫn mở được trang web cùng lúc. Nếu Gemini vừa lưu đúng màn bạn đang mở, hãy tải lại màn đó trước khi sửa tiếp.

## Thiết kế

- **Dữ liệu** (`src/scene.ts`): nguồn duy nhất là văn bản của `scene.json`. Mỗi thay đổi chỉ thay đúng con số đó, nên `git diff` ngắn và field tool chưa biết vẫn còn nguyên.
- **Đọc và lưu** (`src/store.ts`): một bộ luật cho mọi nơi. `src/disk.ts` là thư mục riêng của trình duyệt, thư mục trên máy mở bằng trình duyệt, hoặc bộ nhớ, `server/` là thư mục trên máy khi chạy `npm run dev`. Không ghi đè khi màn đã bị sửa ở nơi khác.
- **Tải lên và xuất ra** (`src/transfer.ts`): tìm màn trong những gì được đưa vào, và gói lại thành ZIP.
- **Khung nhìn** (`src/view2d.ts` dùng Konva, `src/view3d.ts` dùng Three.js): chỉ hiển thị và báo thao tác.
- **Dòng lệnh** (`cli/`, `src/ops.ts`, `src/ops-schema.ts`): dùng chung mọi phép sửa với trang web.
- **`game-config/`**: giới hạn tốc độ, camera, sprite sheet, chép từ config của game. Game đổi thì chép lại ba file này.
- Thứ tự vẽ, vùng chạm, đường đi và góc nhìn được viết lại theo code của game. Game đổi luật thì sửa cả ở đây.

Khác với game: ánh sáng 3D không giống hẳn, không có bóng, khói, nước chuyển động và kim đồng hồ.

Mỗi lần đẩy lên nhánh `main`, GitHub Actions chạy test rồi đăng trang web (`.github/workflows/pages.yml`). Kèm theo trang có `guide.md` và `ops.schema.json` cho trợ lý AI, được tạo từ code.

## Chưa làm

- Khói, nước, kim đồng hồ và `placeholder.shape`: sửa tay trong `scene.json`. Tool giữ nguyên các field này.
- Đổi thứ tự màn và luật mở khoá: sửa tay trong `scenes.json`.
- Đổi id của màn hoặc của vật.

Kiểm tra code của tool: `npm run check` và `npm test`.
