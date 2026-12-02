# KASANE. — Smart Capsule Wardrobe

**Phase 5.1** ｜ Own less. Wear more. ｜ 少一點衣服，多一點穿搭。

這是一個靜態 PWA（HTML／CSS／JavaScript 模組），完全在瀏覽器本機運作：沒有帳號、伺服器、付費 API 或雲端同步。照片只在你的裝置上處理與儲存（包括 AI 去背）。

目前功能：
- **Phase 2**：多使用者衣櫥、衣物登錄（八大類別）、本機圖片處理、分類／搜尋／篩選／排序、主題膠囊衣櫥、IndexedDB 資料庫、ZIP 備份與還原、PWA 基礎架構。
- **Phase 3**：手動自由搭配（兩種模板，外套與多個配件為選填）、平面穿搭預覽、穿搭收藏（含編輯、複製、收藏切換、重複偵測）、穿搭日曆（實際穿著紀錄，可附照片與備註）、刪除衣物時保護引用資料、備份延伸至穿搭與日曆。

- **Phase 4**：智慧膠囊衣櫥引擎（純 JavaScript、在 Web Worker 中計算）——有效穿搭計數、六種風格的核心特徵完成度、自動搭配（可指定風格／季節／場合／範圍／鎖定單品）、缺少單品分析、購物試算、願望清單（可購入到衣櫥）。規則與權重見 `docs/STYLE_RULES.md`，演算法驗證見 `docs/ENGINE_VALIDATION.md`。

- **Phase 5**：
  - 本機自動去背（U²-Netp，選用的照片編輯工具）：在 Web Worker 中以 ONNX Runtime Web 執行，第一次使用需同意下載模型。
  - 商品網址匯入：網站允許時才讀取；不允許時保留網址、上傳截圖或貼上圖片。
  - 穿搭靈感比對：框選參考照片中的衣物，從你的衣櫥找相似單品。
  - 天氣（Open-Meteo）與今日穿搭。
  - 驗證結果見 `docs/AI_VALIDATION.md`。
  - v0.2：修正天氣手動更新與跨日判斷、防水否定詞、早晚低溫提醒與異常天氣資料（見 `docs/CHANGELOG.md`）。
- **Phase 5.1（使用體驗與智慧衣物管理）**：
  - 衣櫥依八大類別 → 子類別分組，同子類別集中。
  - 新增衣物不再有智慧類別辨識；顏色欄位移到基本資料，並可「從照片吸取顏色」（本機 Canvas，支援手指點按）。
  - 衣物適合的風格由 KASANE. 依衣物特徵自動推估（規則推算，不是照片辨識），不必自己選。
  - 自動去背改為選用工具，原圖永久保留，可日後重新編輯或還原。
  - 天氣城市內建臺灣 22 縣市，國外城市名稱轉為臺灣繁體中文。

真人虛擬試穿（Phase 6）與雲端同步仍未開放，不提供任何示意數字或假結果。

---

## 1. Mac 本機測試（約 2 分鐘）

> ES 模組與 Service Worker 不能用 `file://` 直接開啟 `index.html`，請用以下任一方式啟動本機伺服器。

1. 解壓縮 `KASANE_Phase5.1.zip`，得到 `KASANE_Phase5.1` 資料夾。
2. 打開「終端機」，輸入（把路徑換成你的資料夾位置，可直接把資料夾拖進終端機）：

   ```bash
   cd ~/Downloads/KASANE_Phase5.1
   python3 -m http.server 8000
   ```

   macOS 內建 `python3`；若系統提示安裝「命令列開發者工具」，請依指示安裝後再執行一次。
3. 用 Safari 或 Chrome 開啟 <http://localhost:8000/>。
4. 測試完畢回到終端機按 `Control + C` 停止伺服器。

**建議的試用流程**

1. 首頁輸入衣櫥名稱 → 建立衣櫥。
2. 衣櫥 → ＋ 新增衣物 → 電腦上傳一張照片 → 旋轉／裁切 → 選類別、子類別 → 主要顏色（可按「從照片吸取顏色」點照片取色）→ 看「適合的風格」自動推估 → 儲存至衣櫥。衣櫥會依類別與子類別分組顯示。
3. 右上角頭像 → ＋ 新增衣櫥，建立第二位使用者並切換，確認資料彼此獨立。
4. 衣櫥 → ＋ 膠囊，建立膠囊並勾選衣物。
5. 穿搭 → 自由搭配：點選預覽上的位置挑選上衣、下身、鞋子（或切換「連身＋鞋子」），可再加外套與配件；用 ‹ › 切換同類單品、鎖頭鎖定、× 移除 → 儲存穿搭。
6. 收藏 → 穿搭收藏：查看、收藏 ♥、編輯（回到穿搭頁）、複製、刪除；穿搭日曆：選日期 → 記錄穿搭（可附照片與備註）。
7. 設定與備份 → 匯出此衣櫥／匯出全部衣櫥 → 再以「匯入備份」測試還原。
8. 分析：總覽（理論組合、有效穿搭、待確認、最常搭配的單品、補資料）→ 風格適配 → 缺少單品 → 購物試算 → 願望清單（新增、加入試算、購入到衣櫥）。
9. 穿搭 → 自動搭配：選風格／季節／場合或指定單品 → 看推薦理由與分數說明 → 收藏或載入自由搭配；「重新推薦」會略過已看過的組合。
10. 首頁 › 天氣：選擇城市（臺灣 22 縣市可直接點選；國外城市用搜尋，名稱會顯示為臺灣繁體中文），或手動設定氣溫 → 今日穿搭會依氣溫推薦；「今天穿這套」在紀錄表單按儲存後才寫入日曆。
11. 衣櫥 › 點一件衣物 › 編輯資料 → 「自動去背（選用）」（第一次需同意下載 15.1 MB 模型）→ 比較後套用 → 儲存；之後可再按「還原原圖」。新增時也可在選擇照片時按「商品網址」。
12. 穿搭 › 靈感：上傳參考照片 → 框選衣物 → 從衣櫥尋找相似單品（「自動分析整張圖片」第一次需另外下載 13.3 MB 模型）。
13. 想先看看有資料的畫面：設定與備份 › 測試模式 › 建立測試衣櫥（獨立、標示 TEST MODE 的衣櫥，可整個刪除）。

**清除本機測試資料**：Safari › 設定 › 隱私權 › 管理網站資料 › 搜尋 `localhost` › 移除；Chrome › 開發者工具 › Application › Storage › Clear site data。

### 用 iPhone 在區域網路內試看（選用）

Mac 與 iPhone 連同一個 Wi-Fi，改用 `python3 -m http.server 8000 --bind 0.0.0.0`，在 iPhone Safari 開 `http://<Mac 的 IP>:8000/`。
注意：這是 **非 HTTPS** 連線，瀏覽器不會啟用 Service Worker（無離線功能），也無法計算備份的 SHA-256 檢查碼。匯入時會明確標示「僅完成部分驗證」，需勾選同意才會匯入；在此環境匯出的備份會標記「未記錄檢查碼」。完整的 iPhone 主畫面 PWA 驗證請待 GitHub Pages（HTTPS）部署後進行。

---

## 2. 專案結構

```
index.html                 App 外殼（v0.4 頁首、側邊／底部導覽）
manifest.webmanifest       PWA 設定（相對路徑，可部署於子目錄）
service-worker.js          離線快取；scope 為本資料夾，快取名稱前綴 kasane-wardrobe-shell-
css/v04-master.css         v0.4 正式設計母版 CSS（逐字取自原型，不修改）
css/app.css                Phase 2 新增元件，沿用母版色彩、字體、圓角與線條
js/app.js                  畫面與流程：五大頁面、使用者、膠囊、設定、備份介面
js/garment.js              衣物登錄／編輯表單與詳情（含「加入穿搭」）
js/outfits.js              Phase 3 穿搭工作室、平面預覽、穿搭詳情
js/archive.js              Phase 3 穿搭收藏與穿搭日曆、穿著紀錄
js/engine/                 Phase 4 純演算法模組（無 DOM、無 IndexedDB，可在 Node 測試）
  color.js                 色彩特徵與色彩協調規則
  rules.js                 有版本號的規則庫：權重、門檻、六種風格、通用單品特徵庫
  engine.js                範圍篩選、組合列舉、評分、計數、推薦（多樣性）、單套評估
  gaps.js                  風格完成度、缺口分析、購物試算（Δ = |B∖A|）
  worker.js / client.js    Web Worker 執行、可中止、真實進度、結果快取
js/insights.js             引擎與畫面的銜接（輸入、非同步工作、首頁摘要、衣物搭配潛力）
js/autostyle.js            穿搭 › 自動搭配
js/analysis.js             分析頁五項功能（含願望清單）
js/editor.js               裁切、旋轉、比例調整
js/image.js                解碼、EXIF 方向、壓縮（主圖 ≤1600px、縮圖 ≤480px）、透明度
js/db.js                   IndexedDB（kasane-wardrobe）、遷移、交易
js/models.js               資料模型、八大類別、子類別、尺寸欄位、驗證
js/backup.js               ZIP 備份、嚴格完整性檢查、ID 衝突處理、合併／另存／覆蓋
js/state.js / ui.js / util.js / demo.js
js/vendor/fflate-0.8.2.esm.js   ZIP 函式庫（MIT，固定版本，內建不從網路載入）
js/ai/                     Phase 5 本機 AI：manifest（固定版本與 SHA-256）、store（同意後下載、驗證、獨立快取）、
                           worker（ONNX Runtime 推論）、client、vision（遮罩／顏色／分類政策，純函式）、imagenet-map
js/smartimg.js             去背比較、下載同意與進度對話框（辨識建議只用於穿搭靈感）
js/styleestimate.js        Phase 5.1 衣物風格推估（沿用 Phase 4 單品風格規則，純函式）
js/zhtw.js                 Phase 5.1 第三方地名轉臺灣繁體中文、內建臺灣 22 縣市
js/vendor/opencc-data/     OpenCC 字詞資料（Apache-2.0，只用於地名轉換）
js/urlimport.js            商品網址匯入（CORS 限定、無代理、不執行網頁程式）
js/inspire.js              穿搭 › 靈感
js/weather/                Open-Meteo 查詢與快取（weather.js）、天氣→穿搭條件層（today.js，純函式）
js/today.js / aisettings.js  首頁天氣與今日穿搭／設定中的 AI 模型與天氣暫存
vendor/onnxruntime-web-1.20.1/  ONNX Runtime Web（MIT，固定版本）
models/                    u2netp.onnx、mobilenetv2-12.onnx（Apache-2.0）與授權全文
assets/icons/              Logo、App Icon（SVG／PNG 180、192、512）
assets/demo-garments.json  測試模式用 v0.4 佔位插畫
tests/                     自動化測試腳本、測試圖片產生器、v0.1 相容性備份（tests/compat）
docs/                      CHANGELOG、測試報告、已知問題、截圖、授權
```

## 3. 資料與隱私

- 資料庫名稱 `kasane-wardrobe`，與同網域其他 App 隔離。衣物資料與圖片分開存放，以 `assetId` 引用。
- 所有紀錄具 `id`（UUID）、`profileId`、`createdAt`、`updatedAt`、`schemaVersion`。
- 穿搭（outfits）只存衣物 ID（依位置分 slots），不複製圖片；預覽每次從衣物縮圖重建。穿著紀錄（wearLogs）以本地日期 `YYYY-MM-DD` 儲存，並保存當時的衣物摘要與縮圖引用，刪除衣物或穿搭不會讓歷史消失。
- 願望清單（wishlist）是獨立資料表，**不會計入衣櫥、有效穿搭或分析**；購物試算只在記憶體中計算。購入時沿用新增衣物表單，衣物寫入成功的同一個交易才把願望標為已購入，同一項目不會重複新增。
- 有效穿搭不會被儲存；只有收藏的自動搭配會記錄當時的 `ruleVersion` 與分析摘要。分析結果依衣櫥、資料版本、範圍、條件與規則版本快取，資料變更或切換衣櫥時自動失效。
- 「收藏」只代表喜歡，不會自動產生穿著紀錄或使用次數。
- **AI 模型**存放在瀏覽器的獨立快取（`kasane-ai-models-v1`），不在衣櫥資料庫、不會進備份；清除模型不會刪除任何衣物。照片不會上傳到任何 AI 服務。
- **天氣**：只把城市名稱或四捨五入到小數兩位的座標送到 Open-Meteo；城市存在各衣櫥的設定中（會隨備份匯出），天氣資料只暫存在這台瀏覽器。
- **商品網址匯入**：瀏覽器直接向該網站請求，不送 Cookie，也不經過任何代理伺服器；大多數購物網站不允許這種讀取，這時請改用截圖。
- 穿搭中的每件衣物都必須符合位置（上衣位只能放上衣類別，以此類推）。修改已用於穿搭的衣物類別時，會先列出受影響的穿搭；確認後只移出不符合的位置並標示「需要調整」，不會刪除穿搭、衣物、圖片或穿著紀錄。若舊資料已有類別不一致，「收藏」頁與「設定與備份 › 穿搭資料檢查」會提供非破壞性的修復。
- 多使用者是**同一瀏覽器內的資料區隔**，不是帳號、密碼或加密隔離，也**不支援雲端同步**。
- 瀏覽器資料可能被清除（清除網站資料、空間不足、Safari 長期未使用網站等），請定期使用 ZIP 備份。Safari 與「加入主畫面」的 App 資料可能不互通，建議安裝到主畫面後再開始登錄。

## 4. 部署到 GitHub Pages

把本資料夾內容放進 repo（例如 `username.github.io/kasane/`），在 repo 設定啟用 Pages 即可。所有路徑皆為相對路徑，支援專案子目錄（已用 `/KASANE/` 子目錄測試 Service Worker 範圍與模型下載）。

- `models/` 與 `vendor/` 共約 28.7 MB，單檔都低於 GitHub 的 100 MB 限制，一般 `git push` 即可，不需要 Git LFS。
- GitHub Pages 無法設定 COOP/COEP 標頭，因此 AI 以單執行緒 WebAssembly 執行，這已納入設計與測試。
- **請勿把個人衣物照片或備份 ZIP 提交到 repo。** 本版尚未進行正式部署與 iPhone／Mac Safari 實機驗證。

### 從 Phase 5 v0.2 更新到 5.1（已部署過的 repo）

1. **先備份**：在目前的線上 App（iPhone 與 Mac 各自）開「設定與備份 › 匯出全部衣櫥」，把 ZIP 存好。更新不會清除資料，但備份是唯一的保險。
2. 在 Mac 解壓縮 `KASANE_Phase5.1.zip`，把裡面的**所有檔案**複製到 repo 資料夾，覆蓋同名檔案（包含 `service-worker.js`、`js/`、`css/`、`index.html`、新的 `js/vendor/opencc-data/`）。`models/` 與 `vendor/onnxruntime-web-1.20.1/` 內容沒變，覆蓋或保留皆可。
3. 推送：
   ```bash
   cd ~/路徑/你的-repo
   git add -A
   git commit -m "KASANE Phase 5.1"
   git push
   ```
4. 等 GitHub Pages 重新部署（repo › Actions 或 Settings › Pages 顯示完成，約 1–3 分鐘）。
5. 打開線上 App：畫面下方會出現「有新版本」提示，按下即可更新；若沒出現，關閉所有 KASANE 分頁（iPhone 主畫面 App 請從多工畫面滑掉）再開一次。頁尾顯示「PHASE 5.1」即完成。
6. 確認衣物、膠囊、收藏、日曆、願望清單都在，並試新增一件衣物。已下載的 AI 模型會保留，不需重新下載。

說明：
- 更新只替換 App 外殼快取（`kasane-wardrobe-shell-0.5.2`），IndexedDB 不清除、不重建，也不需要資料庫 migration（新欄位都是選填，舊衣物照常運作）。
- 5.1 匯出的備份是格式 v5，**只能匯入 5.1 以後的版本**；舊版 App 會拒絕並說明原因。5.1 可匯入 v1–v4 的舊備份。

## 5. 自動化測試

```bash
pip install playwright && python3 -m playwright install chromium
python3 -m http.server 8765 --bind 127.0.0.1 &          # 在專案資料夾執行
python3 tests/make_fixtures.py /tmp/kasane-fixtures
python3 tests/e2e_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa          # 原有 26 項
python3 tests/e2e_v02_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-v02 --v01 <Phase 2 v0.1 解壓資料夾>   # 備份安全 47 項（含 v0.1 升級）
python3 tests/e2e_p3_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p3 --v02 <Phase 2 v0.2 解壓資料夾>    # Phase 3 共 47 項（含 v0.2 升級）
python3 tests/e2e_p32_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p32 --p31 <Phase 3 v0.1 解壓資料夾>  # Phase 3 v0.2 類別／穿搭一致性 17 項
python3 tests/e2e_p4_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p4 --p32 <Phase 3 v0.2 解壓資料夾>    # Phase 4 介面／資料／效能／升級 20 項
python3 tests/e2e_p5_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p5 --p42 <Phase 4 v0.2 解壓資料夾>    # Phase 5 AI／網址匯入／靈感／天氣／今日穿搭 41 項
node tests/ai_unit_test.mjs --json docs/test-results-ai-unit.json                                                # Phase 5 單元 17 項
python3 tests/e2e_p52_test.py --out /tmp/kasane-qa-p52 --p51 <Phase 5 v0.1 解壓資料夾>                            # v0.2 天氣修正 13 項（模擬時鐘與天氣回應）
python3 tests/e2e_p51_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p51 --base <Phase 5 v0.2 解壓資料夾>  # Phase 5.1 分組／表單／吸管／風格推估／去背／中文化／備份 v5／升級 16 項
node tests/p51_unit_test.mjs --json docs/test-results-p51-unit.json                                              # Phase 5.1 單元 9 項
node tests/zh_audit.mjs --json docs/zh-audit.json                                                                # 原始碼簡體字與大陸用語檢查
python3 tests/capture_before_after.py --url http://127.0.0.1:8765/ --out docs/screenshots/phase5.1/after       # 修改前後截圖（各版本各跑一次）
python3 tests/ai_validation.py --out docs/ai-results.json --sheet docs/screenshots/phase5/ai_cutouts.jpg          # 40 張真實照片的模型驗證
python3 tests/gen_test_report.py                                                                                 # 產生 docs/TEST_REPORT.md
node tests/engine_test.mjs --json docs/test-results-engine.json --validation docs/ENGINE_VALIDATION.md          # 演算法 43 項（含 v0.2 F01–F12）+ 三組手寫案例
node tests/gen_style_rules_doc.mjs docs/STYLE_RULES.md                                                          # 由規則檔重新產生規則文件
# 可加 --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" 改用已安裝的 Chrome
```

結果見 `docs/TEST_REPORT.md`。

## 6. 授權

第三方元件、模型與資料來源見 `docs/THIRD_PARTY_LICENSES.md`（fflate MIT、ONNX Runtime Web MIT、U²-Net Apache-2.0、MobileNetV2 Apache-2.0、OpenCC 字詞資料 Apache-2.0、Open-Meteo 資料 CC BY 4.0、測試照片 CC0）。品牌名稱與 Logo 尚未進行商標查核。
