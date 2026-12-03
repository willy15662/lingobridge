# 測試結果

更新日期：2026-12-03。

## 單元與邊界測試（`npm run check`）

`npm run check` 完成 TypeScript strict 檢查、七個入口的 esbuild 打包、119 項單元／邊界測試、Manifest V3 與產物資源檢查。

| 測試檔 | 通過數 | 實際驗證內容 |
| --- | ---: | --- |
| backend.test.mjs | 16 | schema、網站規則、端點驗證、三 Provider fixture、回應格式、快取／重啟 engine、未翻譯英文不進快取防呆、角色 Prompt 組合與快取隔離、重試與限速、優先佇列 |
| content.test.mjs | 10 | Unicode 分段、行內程式碼反引號保留、原文字節點還原、框架改寫保護、已移除節點、大批次上限、停止後不再發出批次、RTL、廣告容器排除 |
| documents-pdf.test.mjs | 4 | 匹配版本與授權、文字行分組、安全匯出、實際 PDF.js adapter 擷取有效雙頁 PDF 與錯誤型別 |
| documents.test.mjs | 12 | ZIP、CRC、DEFLATE、拒絕不合法壓縮檔、字幕、TXT／Markdown（含程式碼註解翻譯與還原）、URL 過濾、批次上限 |
| image-style.test.mjs | 2 | 圖片背景取色、透明像素備援、對比字色與中英文換行量測 |
| pdf-entry.test.mjs | 4 | 本機／遠端 PDF 路由、MIME 探測、下載安全設定（省略 Cookie／禁 Redirect）、非法網址與非 PDF 回應 |
| reading-tools.test.mjs | 6 | 側邊欄分批、取消、輸入與結果驗證、九種樣式、遮罩鍵盤入口、訊息錯誤傳遞 |
| roles.test.mjs | 5 | 角色 schema、8 個預設角色、Prompt 組合、自訂 ID 生成、多語言註解擷取與雙語／僅譯文回填 |
| subtitles.test.mjs | 11 | 舊 session 隔離、fallback 不累積請求、時間軸播放／快轉與停止、首批預讀與廣告影片忽略 |
| caption-timeline.test.mjs | 6 | JSON3、時間窗上限、同源 URL／影片 ID、下載與錯誤邊界 |
| ui.test.mjs | 11 | 匯出移除 Key、同 origin 匯入保留 Key、跨 origin 清 Key、角色設定匯出／匯入驗證、端點與協定驗證、網站規則更新 |
| worker.test.mjs | 14 | storage 存取層級、來源驗證、秘密隔離、非法訊息、API 網域權限、公開設定廣播、角色與查詞 Prompt 隔離、Alt+S 開啟、YouTube 字幕 metadata 邊界、PDF 導流 |
| vocabulary.test.mjs | 4 | 查詞回應格式、並行收藏去重、重新建立 store 保留進度、複習排程、清除邊界、無效結果不進快取 |
| images.test.mjs | 4 | 圖片設定遷移、payload／座標邊界、兩種 vision 請求、來源授權／MIME／大小、結構快取與 Token 統計 |

Provider 測試使用模擬 HTTP 回應，worker 測試使用 Chrome API 邊界模擬。測試過程不使用任何真實服務金鑰，亦不向外發送網路請求。

## 瀏覽器端對端測試（Playwright Chromium E2E）

四組瀏覽器自動化測試腳本皆已於支援載入 MV3 擴充套件的 Chromium 環境執行通過：

| 測試腳本 | 狀態 | 驗證範圍 |
| --- | :---: | --- |
| `npm run test:e2e` (`tests/e2e.mjs`) | PASS | 實際載入 MV3 Service Worker、Options 儲存設定、網頁雙語翻譯、動態新增段落、原文還原、文字翻譯側邊欄、遮罩樣式、遠端 PDF 下載／翻譯／匯出 HTML，並確認頁面 DOM 不洩漏 API Key |
| `npm run test:content:e2e` (`tests/content.e2e.mjs`) | PASS | 真實 Chromium DOM 段落擷取（排除 code/contenteditable/hidden/translate=no）、保留連結點擊事件、自身 DOM 寫入不觸發重複請求、MutationObserver 動態更新、遲到回覆丟棄、惡意 HTML 字串安全插入（防禦 XSS） |
| `node tests/documents.e2e.mjs` | PASS | 真實 DOMParser 與文件頁 CSP 阻擋外部資源請求、HTML 匯出移除危險標籤與事件屬性、EPUB spine 順序與 XHTML 雙語／僅譯文匯出 |
| `node tests/documents-pdf.e2e.mjs` | PASS | 實際擴充套件文件頁透過本機 PDF.js module worker 解析雙頁 PDF 文字，以及損壞 PDF 檔案的錯誤處理與按鈕狀態 |

## 0.2.4 查詞與單字本驗證

本次執行 `npm run check`、`npm run test:e2e`、`npm run test:content:e2e` 與 `npm run test:lookup:e2e`。

- MV3 E2E 使用實際擴充套件與本機 API fixture，驗證按住 Ctrl 停留查單字、反白後點按鈕查片語、詞意／例句呈現、收藏、重載後持久化、搜尋、翻面、熟悉／不熟悉排程及移除。
- Lookup E2E 驗證預設關閉、關閉後延遲結果丟棄、查詢重試、HTML 字串安全插入、儲存失敗重試、小螢幕邊界與網站黑名單。
- Content DOM E2E 增加短導覽標籤同行、正文分段、檔案樹／識別碼排除，以及網站移除譯文後不反覆插入的回歸驗證。
- 畫面：`evidence/lookup-card.png`、`evidence/vocabulary-review.png`。未使用真實服務金鑰，未驗證線上模型輸出品質或瀏覽器語音的可用聲音。

## 0.2.5 導覽列與側欄回歸驗證

`npm run test:layout:e2e` 使用會依文字寬度切換隱藏狀態的分頁列，以及帶有 icon、區塊 label wrapper 的元件側欄。舊版會往分頁列插入譯文而失敗；新版保留分頁原始寬度，驗證無反覆收合、側欄原文與譯文位於同一行、連結事件保留、正文連結仍由段落翻譯、切回原文完整還原。畫面：`evidence/navigation-sidebar.png`。

## 0.2.6 翻譯觸發方式

移除舊的 Ctrl 放開後整段翻譯。查詞僅在按住 Ctrl 並停留 700ms 後開始，提前放開會取消；滑鼠已停好再按 Ctrl 也可使用。反白只顯示小按鈕，點擊才發出查詞或翻譯請求。選取範圍變更、取消反白、捲動、Esc、失焦、切換模式與頁面卸載會清除按鈕。

`npm run test:lookup:e2e` 與 `npm run test:selection:e2e` 驗證一般滑過零請求、提前放開取消、停住後按 Ctrl 觸發、反白未點擊時零請求、確認時保留原 Range、切換／取消反白清除按鈕、Esc 與可編輯區域排除。`npm run test:e2e` 驗證實際擴充套件的完整查詞與收藏流程。

## 0.2.7 分離查詞與反白翻譯

此版取代 0.2.6 的反白按鈕。Ctrl 停留只顯示 28×28 查詞圖標，點擊才發出詞典請求；短片語可先反白，再 Ctrl 停留於反白範圍內查詞。反白文字則透過 Alt+Q 命令走一般翻譯，即使只有一個單字也不查詞。

Lookup E2E 驗證圖標尺寸、點擊前零請求與提前放開取消。Selection E2E 驗證反白單字／片語／段落都不自動顯示圖標或請求，執行選取命令後一律呼叫一般翻譯。MV3 E2E 驗證實際擴充套件的兩條服務流程及查詞收藏。

## 0.3.0 獨立媒體翻譯

`npm run test:media:e2e` 使用真實 Chromium captureStream 影片與原生 TextTrack，驗證播放即自動翻譯、原生字幕關閉時 hidden 載入與停止後還原、暫停／恢復、頁面原文模式不停止字幕、影片頁不處理縮圖、獨立手動頁面翻譯。圖片部分使用真實 canvas 像素生成長圖，驗證可見 tile 才送出、下方圖片不送出、原圖切換、捲動後 tile 重用與關閉清除。

`npm run test:e2e` 增加實際 MV3 自動注入、image RPC、視覺 API fixture、結構結果與圖片疊層，並確認沒有產生頁面文字譯文。`images.test.mjs` 的 Provider 回應為 fixture，沒有驗證線上模型的 OCR 或定位準確度。圖片畫面：`evidence/media-image-overlay.png`。

## 建置與發行套件驗證

`python3 scripts/package.py` 由驗證後的 `dist/` 產生 `local-bilingual-reading.zip`：
- 確認 ZIP 壓縮檔 CRC 完整無損。
- 確認 `manifest.json` 與 `background/worker.js` 等所有必要入口存在。
- 排除 `.map` source map 檔案與本機開發測試紀錄，確保發行包乾淨且不含敏感資訊。

## 0.3.1 播放器字幕設定

啟動影片翻譯後，YouTube 右下方工具列提供「譯」按鈕。可調整字幕開關、雙語／僅譯文／僅原文、上下位置、文字與背景顏色、不透明度、原文與譯文的字型／大小／粗細。設定目前保留於該頁控制器，重新載入後恢復預設。譯文附加於可用的 YouTube 字幕框；沒有字幕框時使用獨立疊層。

快轉遇到未快取字幕時，允許一筆額外的當前句請求，不必先等整批預讀完成。已送出 API 仍不會被中斷，未快取字幕無法保證一秒內完成。

TypeScript、Build 與 95 項測試通過。新增 tests/subtitle-ui.e2e.mjs 驗證工具列、字幕框、模式與清理；代理環境 Chromium 啟動受限，尚待使用者執行及實際 YouTube 驗收。未包含下載或語音辨識功能。

### 媒體顯示修正

- 字幕停止與僅原文模式會阻止延遲結果重新顯示。字幕內容、位置及樣式未變時不重寫 DOM。
- 設定面板加入滑桿數值、焦點提示、Escape、Tab 焦點循環及點擊外部關閉。
- `node tests/subtitle-ui.e2e.mjs` 已嘗試執行，Chromium 因 `sandbox_host_linux.cc: shutdown: Operation not permitted` 無法啟動；需要在一般終端機執行驗證。

- 最終 `npm run check` 成功：TypeScript、Build、95 項測試、215 個建置檔案驗證。
- 圖片背景取色、透明像素備援與中英文換行量測有新增單測；Media E2E 加入深色背景文字對比檢查，尚待一般終端機執行。
- 已重建 `local-bilingual-reading.zip` 並通過 CRC 檢查。圖片仍使用既有視覺模型，不代表線上 OCR 準確度或 API 延遲已驗證。

## 0.3.2 字幕啟動、字級與 YouTube 滾動字幕修正

- 新增延遲回覆重現測試：修正前首批只有當前句，測試失敗；修正後首批包含後續字幕，回覆時能依目前播放時間顯示。
- 首批與跳轉窗口最多 8 句，遵守使用者 batchSize，排除處理中字幕。字幕面板顯示載入／服務等待／無對白待命／CC 狀態。
- 移除原字幕 100% 字級覆蓋；保留原生字級，譯文字級依原字幕計算。僅譯文模式不再把量測字級設為 0。
- 修正 YouTube 滾動字幕框（`.caption-window`）因固定高度與 `overflow: hidden` 裁切譯文的問題。
- 修正 YouTube `/api/timedtext` 因缺少 `pot` 簽章回傳空內容的問題：透過 MAIN world 攔截與 `player.setOption('captions', 'reload', true)` 觸發重載，穩定取得完整 JSON3 時間軸，並自動合併 ASR 短碎片為完整句子。
- `node tests/subtitle-ui.e2e.mjs` 與真實 YouTube 英文自動字幕（ASR Roll-up）影片瀏覽器端對端驗證通過。
- `npm run check` 通過：97 項測試、TypeScript、Build、215 個產物檢查。
- 字幕 UI E2E 新增 28px 原生字幕回歸檢查，但 Chromium 在此環境仍因 Operation not permitted 無法啟動。真實 YouTube 及線上模型延遲尚待驗證。

## 0.4.0 翻譯角色、行內程式碼保留與程式碼註解翻譯

- `npm run check` 通過：TypeScript strict、`esbuild` 打包、118 項單元與邊界測試（14 組測試檔全數通過）、Manifest V3 與 215 個建置產物雜湊驗證。
- `node tests/content.e2e.mjs` 在無頭 Chromium 通過：驗證段落內 `<code>`、`<kbd>`、`<samp>` 與 `/blob/` 連結保留與安全 DOM `<code>` 渲染、獨立 `/blob/`/`/tree/` 連結維持排除，以及切換至 `code-article` 角色後 `<pre>` 與語法高亮註解節點在雙語／僅譯文／原文模式間完整切換與還原。
- `node tests/e2e.mjs`、`node tests/layout.e2e.mjs`、`node tests/documents.e2e.mjs` 在真實 Chromium 通過：驗證設定頁角色 CRUD 與重載持久化、Popup 角色切換、側邊欄與文件頁角色顯示，以及既有 MV3 全流程（使用本機模擬 HTTP fixture，未呼叫外部真實 API）。
- `python3 scripts/package.py` 重新打包 `local-bilingual-reading.zip`（版本 `0.4.0`，2,341,859 bytes，不含 `.map` 檔，通過 ZIP CRC 與 `manifest.json` 檢查）。

## 0.4.1 流程圖翻譯與術語口吻調整

- `npm run check` 通過：TypeScript strict、`esbuild` 打包、118 項單元與邊界測試、Manifest V3 與 215 個建置產物雜湊驗證。
- `node tests/content.e2e.mjs` 在無頭 Chromium 通過：新增驗證 Mermaid `<svg><foreignObject>` 節點與連線標籤原地翻譯、滑鼠懸停 `title` 保留原文、識別字節點（`poteto-mode`）不誤翻及切回原文完整還原。
- `python3 scripts/package.py` 重新打包 `local-bilingual-reading.zip`（版本 `0.4.1`，不含 `.map` 檔，通過 ZIP CRC 與 `manifest.json` 檢查）。

## 0.4.2 長頁面可視優先翻譯與程式碼框懸停查詞修正

- `npm run check` 通過：TypeScript strict、`esbuild` 打包、118 項單元與邊界測試、Manifest V3 與 215 個建置產物雜湊驗證。
- `node tests/lookup.e2e.mjs` 在無頭 Chromium 通過：新增驗證 GitHub 風格 `.notranslate` `<pre><code>` 灰色程式碼框內按住 `Ctrl` 懸停顯示查詞圖標。
- `node tests/content.e2e.mjs` 在無頭 Chromium 通過。
- `python3 scripts/package.py` 重新打包 `local-bilingual-reading.zip`（版本 `0.4.2`，不含 `.map` 檔，通過 ZIP CRC 與 `manifest.json` 檢查）。

## 0.4.3 角色 Prompt 收緊與未翻譯快取防呆

- `npm run check` 通過：TypeScript strict、`esbuild` 打包、119 項單元與邊界測試（含 `backend.test.mjs` 新增未翻譯拉丁句子不進快取防呆測試）、Manifest V3 與 215 個建置產物雜湊驗證。
- `python3 scripts/package.py` 重新打包 `local-bilingual-reading.zip`（版本 `0.4.3`，不含 `.map` 檔，通過 ZIP CRC 與 `manifest.json` 檢查）。
