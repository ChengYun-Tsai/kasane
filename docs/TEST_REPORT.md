# 測試報告 — KASANE Phase 5.1

- 日期：2026-12-02
- 環境：**Chromium（Google Chrome headless）via Playwright on Linux；單元測試為 Node v22.23.5** — 不是 iPhone Safari、不是 macOS Safari、不是 iPhone 主畫面 PWA
- **修改前（Phase 5 v0.2 原始專案）：271 / 271 通過**（9 組既有測試，在未改動的專案上執行）
- **修改後（Phase 5.1）：296 / 296 通過**（既有 9 組全部重跑 + 新增 2 組）；原始碼中文檢查 39 個檔案、2904 段中文，簡體字／大陸用語 0 項
- 未重新執行：40 張照片的 AI 模型影像驗證（`tests/ai_validation.py`）。本版沒有改動模型、去背或分類程式，`docs/AI_VALIDATION.md` 沿用 v0.1 的結果；去背功能仍在 e2e_p5 與 e2e_p51 中用真實模型測試。
- 瀏覽器 console 錯誤：Phase 5.1 0、v0.2 天氣 0、Phase 5 0、Phase 4 介面／資料 0、Phase 3 v0.2 一致性 0、Phase 3 0、Phase 2 原有 0、Phase 2 v0.2 備份安全 0
- 原始結果：`docs/test-results-*.json`、`docs/test-results-baseline-v0.2.json`（修改前）、`docs/zh-audit.json`；截圖：`docs/screenshots/phase5.1/`（before／after 對照與測試截圖）

> ⚠️ 以上是 Chromium 與 Node 的自動化結果，**不代表已通過 iPhone Safari、iPhone 主畫面 PWA 或 Mac Safari 實機測試**。吸管取色在 Chromium 觸控模擬（iPhone User-Agent、點按事件）下測試，**iPhone Safari 實機尚未驗證**。
> ⚠️ **Open-Meteo 在此環境無法連線**：城市搜尋與天氣測試（標示 [MOCK]）以 Playwright 攔截請求並回傳文件格式的回應（城市搜尋模擬 `language=zh` 的簡體回傳）；正式 API 需由使用者實際驗證。
> ⚠️ **網址匯入沒有測試任何真實購物網站**（此環境無對外網路）。

## 修改前後對照

| 測試組 | 修改前（v0.2） | 修改後（5.1） |
|---|---|---|
| 演算法（engine_test） | 43 / 43 | 43 / 43 |
| Phase 5 單元（ai_unit_test） | 17 / 17 | 17 / 17 |
| Phase 5.1 單元（p51_unit_test，新增） | —（新增） | 9 / 9 |
| Phase 2 原有（e2e_test） | 26 / 26 | 26 / 26 |
| Phase 2 v0.2 備份安全（e2e_v02_test） | 47 / 47 | 47 / 47 |
| Phase 3（e2e_p3_test） | 47 / 47 | 47 / 47 |
| Phase 3 v0.2 一致性（e2e_p32_test） | 17 / 17 | 17 / 17 |
| Phase 4 介面／資料（e2e_p4_test） | 20 / 20 | 20 / 20 |
| Phase 5 介面（e2e_p5_test） | 41 / 41 | 41 / 41 |
| Phase 5 v0.2 天氣（e2e_p52_test） | 13 / 13 | 13 / 13 |
| Phase 5.1 介面（e2e_p51_test，新增） | —（新增） | 16 / 16 |
| **合計** | **271 / 271** | **296 / 296** |

## Phase 5.1 介面測試（16 / 16）

`tests/e2e_p51_test.py`：去背使用真實 U²-Netp；吸管測試以已知顏色的四色 PNG 驗證座標；G09 在同一份測試衣櫥上比較 5.1 與未改動的 v0.2 發行檔；G16 以 v0.2 發行檔建立資料與模型快取後升級。

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| G01 | 衣櫥依八大類別順序、再依子類別分組；相同子類別集中；子類別內依新增時間排序（最新／最舊一致） | PASS | 類別順序 ['top', 'bottom', 'outer', 'intimate', 'lounge', 'shoes', 'accessory']；上衣子類別 ['top:tshirt', 'top:shirt', 'top:']；最新優先 ['T恤B', 'T恤A', '襯衫B', '襯衫A']；最舊優先 ['T恤A', 'T恤B', '襯衫A', '襯衫B'] |
| G02 | 搜尋、類別篩選、膠囊範圍與膠囊挑選視窗都維持分類排序 | PASS | 搜尋「襯衫」[['C', 'top'], ['S', 'top:shirt'], ['G', '襯衫B'], ['G', '襯衫A']]；膠囊 ['top', 'top:tshirt', 'top:shirt', 'bottom', 'bottom:jeans', 'shoes', 'shoes:loafers']；挑選視窗前 4 件 ['T恤B', 'T恤A', '襯衫B', '襯衫A'] |
| G03 | 隱藏類別只隱藏顯示、不刪資料；切換使用者後各自分組正確 | PASS | 隱藏居家服後類別 ['top', 'bottom', 'outer', 'intimate', 'shoes', 'accessory']，資料庫仍有睡衣；阿哲 ['阿哲T恤', '阿哲襯衫'] |
| G04 | 新增衣物沒有智慧辨識；類別→子類別階層清楚（換類別清空子類別）；顏色在基本資料內；新增、編輯、刪除正常 | PASS | 辨識元素不存在=True；選類別前子類別欄位 0；換類別後子類別「」；欄位順序 ['g-cat', 'g-sub-wrap', 'g-pcolor', 'g-scolor', 'g-name', 'g-est', 'fsec more']；顏色不在進階資料=True |
| G05 | 常用色票、自訂顏色名稱與 HEX 色碼輸入正常，主要與次要顏色正確存入 IndexedDB | PASS | 主要 {'name': '煙燻藍', 'hex': '#5A6E8C', 'custom': True, 'multi': False}；次要 ['白色'] |
| G06 | 吸管取色（Chromium 觸控模擬，點按）：顯示尺寸與解析度不同、旋轉 90° 與 1:1 裁切後座標都正確；顯示 HEX 與最接近的中文名稱 | PASS | 畫布 480×320 px，顯示 240×160；原圖 ['#DC1E1E', '#1EA03C', '#1E3CC8', '#F0D228']；右轉後 ['#1E3CC8', '#DC1E1E', '#F0D228', '#1EA03C']；1:1 上／下 #1E3CC8/#1EA03C；套用後主要顏色「綠色」；最接近的顏色：綠色（#5E7D5A）。名稱與色碼都可以修改。 |
| G07 | 吸管不取透明區域：點透明處提示改點衣物，點衣物處正常取色 | PASS | 透明處「這個位置是透明背景，請點選衣物本身。」；衣物處 #DC1E1E |
| G08 | 新增時不需選風格：資料不足顯示「待確認」與缺少項目；資料足夠時推估多種風格並說明理由；可選擇標示不適合（另存，不影響評分） | PASS | 資料不足「待確認 資料還不足以推估風格。  補上 子類別、版型、材質、圖案、正式程度 後會自動重新推估。  KASANE. 依衣物」；完整後 6 種風格「日系極簡 適合 · 98 標示為不適合  子類別「襯衫」符合、顏色「黑色」符合、版型「寬鬆」符合  Smart Casual 適合 · 93 標示為不適合  子」；標示不適合：日系極簡 → styleRejected=['minimal']；手動標籤預設收合=True |
| G09 | 風格推估與 Phase 4 單品風格分數完全一致；測試衣櫥的有效穿搭與各風格結果和 Phase 5 v0.2 相同；舊風格標籤保留 | PASS | 一致=True；待確認 0/0；理論 18/18；標籤一致=True；舊各風格 [['otona', 16, 0], ['cityboy', 18, 0], ['minimal', 18, 0], ['oldmoney', 12, 0], ['outdoor', 0, 0], ['smart', 15, 0]]；有效穿搭 v0.2=18 / 5.1=18；各風格 [['otona', 16, 0], ['cityboy', 18, 0], ['minimal', 18, 0], ['oldmoney', 12, 0], ['outdoor', 0, 0], ['smart', 15, 0]]； |
| G10 | 上傳不會自動去背；未去背也保留原圖；日後可從編輯頁去背（沿用裁切）、接受後透明圖與原圖並存、可還原原圖 | PASS | 自動執行 0；按鈕「自動去背（選用）」；原圖 garment-original；去背後 cutout=garment-cutout、顯示圖 image/webp、裁切沿用 ['100%', '75.01%']；還原後 cutout=None、原圖不變=True、舊去背圖已回收=True |
| G11 | 舊衣物（沒有保存原圖）編輯照片時，原本的圖片改存為原圖而不是被覆蓋；風格標籤保留 | PASS | 原圖＝舊顯示圖 True（garment-main）；標籤 ['日系大人系'] |
| G12 | [MOCK] 天氣城市：內建臺灣 22 縣市（不需搜尋）；國外城市搜尋結果與舊資料皆轉為臺灣繁體中文與慣用譯名 | PASS | 縣市按鈕 22 個；「台中」本機結果、請求 0 次；搜尋結果 {'Tokyo': '東京都 東京都、日本', 'Sydney': '雪梨 新南威爾士州、澳洲', 'New York': '紐約 紐約州、美國', 'Taipei': '臺北市 臺灣 臺北港 新北市、臺灣'}；簡體字 []；舊資料顯示「WEATHER · 東京都 21°C 大致晴朗 今日 18–」 |
| G13 | 五大頁面、穿搭／分析分頁與主要對話視窗（設定、新增衣物、網址匯入、篩選、衣物詳細、手動天氣）的畫面文字沒有簡體字 | PASS | 檢查 19 個畫面、12654 字；含簡體字的畫面 {} |
| G14 | 備份格式 v5：原圖、去背圖、自訂顏色、風格修正都完整備份與還原（合併與另存新衣櫥）；v1–v4 舊備份仍可匯入 | PASS | formatVersion=5；圖片類型 ['garment-cutout', 'garment-main', 'garment-original', 'garment-thumb']；['原圖長褲×2', '自訂色長褲×2', '推估襯衫×2']；舊備份 [('p3v0.1_backup_all.zip', True), ('p3v0.2_backup_all.zip', True), ('p5v0.2_backup_all.zip', True), ('v0.1_backup_all.zip', True), ('v0.2_backup_all.zip', True)] |
| G15 | 360／390／1280：分組衣櫥、顏色吸管、風格推估、城市選擇無水平溢出 | PASS | [(360, 0, 0, 0, 0), (390, 0, 0, 0, 0), (1280, 0, 0, 0, 0)] |
| G16 | Phase 5 v0.2 → 5.1 本機升級：IndexedDB 逐筆一致（不需 migration）、AI 模型快取保留，舊衣物立即顯示分組與風格推估 | PASS | IndexedDB v1→v1，逐筆一致=True（衣物 28、圖片 57）；模型快取 ['/models/u2netp.onnx', '/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm']；「KASANE. / PHASE 5.1 · 本機資料」 |

## Phase 5.1 單元測試（9 / 9）

| ID | 項目 | 結果 |
|---|---|---|
| N01 | Simplified place names → Taiwan Traditional, Taiwan usual names | PASS |
| N02 | built-in Taiwan list: 22 counties/cities, Traditional, inside Taiwan | PASS |
| N03 | city search: Taiwan in Chinese answered locally; outside results converted; Taiwan duplicates folded | PASS |
| N04 | wardrobe grouping order: eight categories, then sub-categories, 未指定 last | PASS |
| N05 | style estimate: several styles at once, reasons, exclusions | PASS |
| N06 | style estimate: too little data → 待確認 with the missing fields; nothing assumed | PASS |
| N07 | estimate = Phase 4 item affinity without user tags; user tags still count in the engine (unchanged) | PASS |
| N08 | garment fields: legacy records still valid; new fields normalised; tags kept | PASS |
| N09 | backup format v5 | PASS |

### Phase 5.1 驗收對照

| 項目 | 結果 | 對應測試 |
|---|---|---|
| 八大類別與子類別分組正確、相同子類別不分散 | ✅ | G01、N04 |
| 不同使用者切換後分類正確 | ✅ | G03 |
| 搜尋、篩選、膠囊不破壞排序 | ✅ | G02 |
| 不再出現 AI 智慧類別辨識 | ✅ | G04、R07、R09 |
| 手動類別及子類別、新增／編輯／刪除 | ✅ | G04 |
| 手動色票與 HEX 色碼輸入 | ✅ | G05 |
| 吸管取色（觸控模擬）、裁切與旋轉後座標正確 | ✅ | G06 |
| 透明區域不取色 | ✅ | G07 |
| 顏色儲存、備份與還原 | ✅ | G05、G14 |
| 不強制選風格、可推估多種風格、資料不足顯示待確認、理由 | ✅ | G08、N05、N06 |
| 既有衣物資料與標籤不遺失 | ✅ | G09、G11、N08 |
| 六種風格評分不受影響（與 v0.2 相同） | ✅ | G09、N07、引擎 43 項 |
| 上傳不自動去背、主動點擊才執行 | ✅ | G10 |
| 原圖不被覆蓋、取消與還原 | ✅ | G10、G11、R05、R10 |
| 透明圖儲存與備份 | ✅ | G10、G14、R07 |
| 畫面與對話視窗沒有簡體字 | ✅ | G13、原始碼檢查 |
| 臺灣縣市與國外城市名稱 | ✅ | G12、N01–N03 |
| 舊版備份相容（v1–v4） | ✅ | G14、R36 |
| v0.2 → 5.1 升級不清除資料、模型快取保留 | ✅ | G16 |
| 360／390／1280 版面 | ✅ | G15、R38 |

### 因 Phase 5.1 行為改變而更新的既有測試預期

- e2e_test **T06**：衣櫥一律依類別→子類別分組，價格排序只在同一子類別內，所以由「全衣櫥最貴的在第一個」改為檢查每個子類別內價格由高到低。
- e2e_test **T12b**、e2e_v02 **N11b**：「孤立圖片」的判斷納入衣物的原圖／去背圖引用。
- e2e_v02 **N11a／N11b**：測試自製的「ID 衝突」備份，在改寫圖片 ID 時一併改寫 `originalAssetId`（否則備份本身就不一致，會被正確拒絕）。
- e2e_test 衣物輔助函式：手動風格標籤移到「手動修正（選填）」，點選前先展開。
- e2e_p5 **R07／R09／R10**：新增衣物表單不再有智慧辨識。改為測試：去背後以透明格式儲存且原圖與去背版本都保留；上傳不自動填入類別或顏色；去背與還原不改動已填欄位。（R30 靈感分析仍測試辨識。）
- e2e_p52 **W13**：升級後的版本號改為讀取目前的 Service Worker 版本與頁尾，不再寫死 v0.2。
- 新增 `tests/compat/p5v0.2_backup_all.zip`（Phase 5 v0.2 匯出的 v4 備份），e2e_p5 R36 與 e2e_p51 G14 都會匯入。

---

# Phase 5 v0.2 以前的測試內容

## Phase 5 v0.2 摘要

- Phase 5 單元 17 / 17；v0.2 天氣介面 13 / 13；Phase 5 介面／資料 41 / 41；既有回歸 200 / 200
- 真實模型影像測試（v0.1 執行）：40 張 CC0 照片，結果見 `docs/AI_VALIDATION.md`（類別建議 11/11 正確、覆蓋 11/40；高可信度顏色 5/6）

## 測試方法（Phase 5）

- `tests/ai_unit_test.mjs`：模型檔 SHA-256、遮罩轉透明、前景顏色、分類政策、Open-Meteo 解析、天氣→條件層、網址驗證、資料正規化。
- `tests/e2e_p5_test.py`：所有 AI 測試都在頁面中載入**真實模型**執行（沒有模擬的模型輸出）。下載失敗／中斷以攔截請求製造；完整性失敗以「大小正確但內容被竄改」的檔案測試。
- `tests/ai_validation.py`：40 張照片逐張跑去背、分類與顏色，和人工標註比對（見 AI_VALIDATION.md）。
- 既有 200 項以原腳本重跑；因 Phase 5 開放天氣而更新的預期列在本文最後。

## Phase 5 v0.2 天氣修正（13 / 13）

`tests/e2e_p52_test.py`：以 Playwright clock 控制時間（不需要等待），Open-Meteo 回應為模擬 [MOCK]。W13 以真正的 Phase 5 v0.1 發行檔建立資料與模型快取，再透過 Service Worker 更新到 v0.2。

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| W01 | [MOCK] 2 分鐘內手動更新不重複請求；15 分鐘後手動更新確實發出請求 | PASS | 請求 1→1→2；提示「剛更新過，61 秒後可再更新」「天氣已更新」；卡片取得時間 ['取得時間 11/27 09:15 '] |
| W02 | [MOCK] 切換頁面不請求；App 從背景恢復或重新進入首頁時，快取過期才重新取得（無背景輪詢） | PASS | 請求：切頁 2→2；過期後恢復 3；再恢復 3；再過期後回首頁 4 |
| W03 | [MOCK] 沒有新資料時依目前時間重新計算過期狀態（3 小時後標示「可能已過期」） | PASS | 20 分鐘後「WEATHER · 臺北市 21°C 局部多雲 今日 17–24°C（溫差 6.」；3 小時後「WEATHER · 臺北市 可能已過期 21°C 局部多雲 今日 17–24°C（溫差 6.6°C） 降雨機率 20% 體感 17°C  資料來源：Open-Meteo（CC BY」 |
| W04 | [MOCK] 跨日後前一天的天氣不當成今日天氣；不推薦穿搭；更新後恢復 | PASS | 跨日卡片「WEATHER · 臺北市 不是今日資料  目前只有 11/27 的天氣資料（17–24°C），不是今天的天氣。  資料來源：Open-Meteo（CC BY 」；推薦卡 0；更新後「WEATHER · 臺北市 16°C 局部多雲 今日 12–19°C（溫差 7°C） 降雨機率 20」 |
| W05 | [MOCK] 更新失敗後 2 分鐘內不反覆請求（手動或恢復），保留上次資料並說明 | PASS | 請求 7→8→8→8；提示「更新失敗：天氣服務回應錯誤（HTTP 503）」「上次更新失敗（天氣服務回應錯誤（HTTP 503）），81 秒後再試」；卡片「WEATHER · 臺北市 16°C 局部多雲 今日 12–19°C（溫差 7°C） 降雨機率 20% 體感 12°C  資料來源：Open」 |
| W06 | [MOCK] 清除天氣暫存同步清除記憶體狀態（含失敗退避），首頁立即重新取得 | PASS | 請求 8→9；取得時間 1795797300058→1795798890177；卡片「WEATHER · 臺北市 16°C 局部多雲 今日 12–19°C（溫差 7°C） 降雨機率 20」 |
| W07 | [MOCK] 最高溫低於最低溫的資料被拒絕，不顯示任何溫度 | PASS | 卡片「WEATHER  無法取得天氣：天氣資料異常（最高溫低於最低溫）  沒有可用的天氣資料。可以稍後重試，或手動設定今日氣溫；衣櫥其他功能不受影」 |
| W08 | 手動天氣跨日後提醒重新確認，確認前不推薦；按「今天沿用」後恢復 | PASS | 設定當天推薦 3 套；隔天卡片「WEATHER · 手動 需要重新確認  這是 11/28 手動設定的天氣（18–24°C），不一定符合今天。  請確認」推薦 0；沿用後 3 套 |
| W09 | 22°C／5°C：顯示早晚偏冷與保暖提醒，不因早晚低溫排除白天適合的穿搭 | PASS | 頁面「依今日 5–22°C（早晚偏冷） 篩選「秋」季單品 · 12 套可選」，3 套；引擎 12 套 → 保留 12、排除 0 |
| W10 | 雨天：鞋子備註「不防水，雨天不可穿」不被當成防水，並顯示提醒 | PASS | 推薦卡含提醒=True；誤判為防水=False |
| W11 | [MOCK] 離線且沒有今日資料時明確說明，手動設定氣溫仍可推薦今日穿搭 | PASS | 離線卡片「WEATHER  無法取得天氣：無法連線到天氣服務（可能離線）  沒有可用的天氣資料。可以稍後重試，或手動設定今日氣溫；」；手動後推薦 3 套 |
| W12 | [MOCK] 多使用者隔離：各衣櫥的城市與天氣分開；切換衣櫥時進行中的請求不顯示在其他衣櫥 | PASS | 小雅「WEATHER · 臺北市 24°C 局部多雲 今日 21–27°C（溫差 6°」；測試衣櫥「WEATHER  選擇城市後，今日穿搭會參考當地天氣（資料來」；異常資料（同城市，共用天氣暫存）「WEATHER · 臺北市 24°C 局部多雲 今日 21–」；城市設定 {'小雅': '臺北市', '異常資料': '臺北市', '測試衣櫥': None} |
| W13 | Phase 5 v0.1 本機資料升級至目前版本：IndexedDB 逐筆一致、AI 模型快取與城市設定保留 | PASS | IndexedDB 一致=True；模型快取 ['/models/u2netp.onnx', '/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm']→['/models/u2netp.onnx', '/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm']；外殼快取 ['kasane-wardrobe-shell-0.5.0']→['kasane-wardrobe-shell-0.5. |

### v0.2 驗收對照

| 項目 | 結果 | 對應測試 |
|---|---|---|
| 2 分鐘內手動更新不重複請求 | ✅ | U11、W01 |
| 15 分鐘後手動更新確實發出請求 | ✅ | U11、W01 |
| 一般自動更新沿用 30 分鐘快取 | ✅ | U11、W02 |
| 更新失敗時避免短時間反覆請求 | ✅ | U12、W05 |
| 快取過期與過期狀態依目前時間重算 | ✅ | U13、W03 |
| App 恢復與重新進入首頁 | ✅ | W02 |
| 跨日：前一天資料不當作今日 | ✅ | U13、W04 |
| 手動天氣跨日提醒重新確認 | ✅ | W08 |
| 清除天氣暫存後重新取得（含記憶體狀態） | ✅ | U14、W06 |
| 防水肯定與否定詞 | ✅ | U15、W10 |
| 22°C／5°C 高溫差 | ✅ | U16、W09 |
| 不合法的最高／最低溫 | ✅ | U17、W07 |
| 天氣請求失敗與離線替代 | ✅ | U12、W05、W11、R23、R37 |
| 多使用者資料隔離 | ✅ | W12、R34 |
| v0.1 → v0.2 升級（IndexedDB、模型快取） | ✅ | W13 |

## Phase 5 介面／資料（41 / 41）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| R01 | 第一次使用前顯示下載同意與檔案大小；拒絕時不下載任何模型 | PASS | 對話框含大小：['15.1 MB', '10.7 MB', '4.4 MB']；模型請求 0；快取 []；表單仍可裁切=True |
| R02 | 下載中斷：顯示錯誤與重試，未完成的模型不寫入快取，表單照常可用 | PASS | 訊息「無法下載模型：網路中斷或離線。已下載的部分不會被使用，可以稍後再試，或改用手動方式。」；按鈕「重試」；快取 ['/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm'] |
| R03 | 完整性檢查：SHA-256 不符的模型被拒絕且不快取 | PASS | 訊息「模型完整性驗證失敗（SHA-256 不符），未使用此檔案。已下載的部分不會被使用，可以稍後再試，或改用手動方式。」；快取 ['/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm'] |
| R04 | 同意後下載（SHA-256 驗證）並在本機完成去背，顯示去背前後比較 | PASS | 快取 ['/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm', '/models/u2netp.onnx']；推論 1557 ms；含下載共 2.4s |
| R05 | 套用後可還原原圖；在比較畫面取消則維持原圖（原圖從不被覆蓋） | PASS | 套用後 還原鈕=True；還原後=False；取消後=False； |
| R06 | 處理中可取消，圖片不變；取消後可再次使用 | PASS | 取消後忙碌框=0、比較框=0、仍為原圖=True；再次執行=True |
| R07 | [5.1 更新] 新增衣物不再有智慧辨識、不自動填類別；去背圖以透明格式儲存，原圖與去背版本都保留 | PASS | 智慧辨識按鈕不存在=True；上傳後類別=None；儲存 mime=image/webp；原圖 garment-original image/jpeg；去背 garment-cutout |
| R08 | 未去背的照片仍以 JPEG 儲存（透明與一般圖片分開處理） | PASS | mime=image/jpeg |
| R09 | [5.1 更新] 上傳照片後不會出現智慧辨識，類別與顏色維持空白由使用者選擇 | PASS | 辨識元素 0；類別=None 顏色=None |
| R10 | [5.1 更新] 去背與還原原圖都不會改動已手動填寫的欄位 | PASS | 欄位仍為 類別=top 顏色=紅色 |
| R11 | 不同背景（複雜地毯、木地板、花紋地磚、門上衣架、床單、淺色布面）都產生非空、非全滿的前景遮罩 | PASS | p04_dress.jpg(咖啡色地毯（複雜）) 前景 41% 1347ms；p16_outwear.jpg(木地板（複雜）) 前景 46% 1345ms；p26_shoes.jpg(花紋地磚（複雜）) 前景 27% 1348ms；p14_outwear.jpg(掛在門上衣架) 前景 61% 1341ms；p05_hat.jpg(床單) 前景 19% 1332ms；p37_t-shirt.jpg(淺色布面) 前景 48% 1353ms |
| R12 | 沒有 WebGPU 時以 WASM 正常去背；不支援 WASM 時明確說明並可手動完成 | PASS | 無 WebGPU 去背完成；無 WASM 訊息「此裝置無法使用  自動去背需要 WebAssembly、Web Worker 與快取儲存。這個瀏覽器」；手動儲存 1 件 |
| R13 | 允許 CORS 的商品頁：讀取 JSON-LD 名稱、品牌、價格與圖片，確認後帶入並可儲存（不送 Cookie） | PASS | 預覽「名稱：亞麻襯衫 品牌：Linen Lab 價格：1280 TWD 資料來源：JSON-LD Product  確認後會帶入衣物表單，只填入空白的欄位，你仍可修改」；表單 名稱=亞麻襯衫 品牌=Linen Lab 價格=1280；請求 [(8771, '/product.html'), (8771, '/img/shirt.jpg')]；Cookie 標頭=[] |
| R14 | Open Graph 頁面：外幣價格不自動填入、已填名稱不被覆蓋、商品圖片帶入 | PASS | 預覽「名稱：Wool Trousers 品牌：North 價格：59.9 USD（非新台幣，不自動填入） 資料來源：Open Graph  確認後會帶入衣物表單，只填入空白的欄位，你仍可」；名稱=我自己取的名字；價格='' |
| R15 | 直接圖片網址：圖片經一般解碼檢查後載入裁切 | PASS | {'ok': True, 'kind': 'image', 'data': {}, 'img': 18141, 'notes': []}；表單網址=http://127.0.0.1:8771/img/pants.jpg |
| R16 | CORS 被阻擋：說明限制、提供截圖／下載後上傳／貼上，並可保留網址；跨站重新導向同樣不讀取 | PASS | 錯誤「這個網站不允許瀏覽器直接讀取（跨來源限制），或目前無法連線」；保留網址=http://127.0.0.1:8772/product.html；導向={'ok': False, 'code': 'cors', 'msg': '這個網站不允許瀏覽器直接讀取（跨來源限制），或目前無法連線'} |
| R17 | 惡意或不支援的網址（javascript:、data:、file:、帳密網址、ftp:）一律拒絕且不送出請求 | PASS | [('javascript:alert(1)', '只支援 http／https 網址'), ('data:text/html,<script', '只支援 http／https 網址'), ('file:///etc/passwd', '只支援 http／https 網址'), ('http://user:pw@127.0.0', '網址不可包含帳號密碼'), ('ftp://example.com/x', '只支援 http／https 網址')]；新增請求 0 |
| R18 | 不安全的網頁內容：不執行腳本、不載入其中的圖片／iframe、HTML 只當文字顯示 | PASS | window.__pwned=None；beacon 請求=[]；alert=[]；顯示文字「名稱：Evil 品牌：（沒有找到） 價格：（沒有找到） 資料來源：JSON-LD Product、Open Graph 網頁中沒有找到商品圖片  確認後會帶入衣物表單，只填入空白的」 |
| R19 | 限制：網頁 > 2 MB、HTTP 錯誤、非網頁格式、12 秒逾時都安全失敗 | PASS | 大檔=size；404=http；JSON=type；逾時=timeout（12.0s） |
| R20 | 願望清單也可從商品網址匯入（只填空白欄位） | PASS | 名稱=亞麻襯衫；網址=http://127.0.0.1:8771/product.html；圖片元素=1 |
| R41 | 截圖替代方案：在衣物表單貼上圖片（⌘V／Ctrl+V）即可載入裁切 | PASS | 貼上後裁切框=True |
| R21 | [MOCK] 選擇城市後取得天氣：顯示氣溫、高低溫、降雨機率、體感、來源與取得時間；城市存在此衣櫥，座標只取兩位小數 | PASS | 卡片「WEATHER · 臺北市 21°C 局部多雲 今日 17–24°C（溫差 6.6°C） 降雨機率 20% 體感 17°C  資料來源：Open-Meteo（CC BY 4.0）· 取得時間 12/2 09:51 · 資料時間 2026-1」；城市=臺北市（25.04, 121.56）；請求=https://api.open-meteo.com/v1/forecast?latitude=25.04&longitude=121.56&current=temperature_2m%2Capparent_tempe |
| R22 | [MOCK] 快取：切換頁面與重新載入不重複請求、手動更新 2 分鐘內不重送；過期資料在離線時標示「可能已過期」 | PASS | 請求次數 1/1/1/1；過期卡片「WEATHER · 臺北市 可能已過期 21°C 局部多雲 今日 17–24°C（溫差 6.6°C） 降雨機率 20% 體感 17°C  資料來源：Open-Meteo（CC BY 4.0）· 取得時間 12/2 05:51 · 資料時間 2026-12-02 19:00 · 最」 |
| R23 | [MOCK] 天氣服務失敗：明確顯示無法取得、不捏造溫度、其他功能照常 | PASS | 卡片「WEATHER  無法取得天氣：無法連線到天氣服務（可能離線）  沒有可用的天氣資料。可以稍後重試，或手動設定今日氣溫；衣櫥其他功能不受影響。  重新整理 更換城市 手動設定」；溫度數字=[] |
| R24 | 手動氣溫：驗證輸入，套用後標示「手動」而非天氣服務資料 | PASS | 錯誤「最低溫不可高於最高溫」「請輸入 -30 到 50 之間的溫度」；卡片「WEATHER · 手動 19–26°C 不下雨  手動設定（不是天氣服務的資料），只適用於 12/2。  重新整理 更」 |
| R25 | 今日推薦依氣溫改變：炎熱排除厚重單品、寒冷要求外套或提醒；核心評分沿用 Phase 4 | PASS | 32/26°C：6 套→保留 6、排除 0，頁面「依今日 26–32°C 篩選「夏」季單品 · 6 套可選」；9/1°C：8 套→保留 8，頁面「依今日 1–9°C 篩選「冬」季單品 · 8 套可選」 |
| R26 | 下雨時只依明確標示判斷防水並提醒；可依場合篩選；可查看推薦原因 | PASS | 雨天 12 套皆有防水說明=True；原因框含「天氣」；通勤場合 12 套 |
| R27 | 重新推薦、更換單品、收藏、載入自由搭配都可使用 | PASS | 重新推薦 top-bott→top-bott；更換單品=True；收藏後穿搭 0→1；載入後在穿搭頁=True |
| R28 | 穿著紀錄只在使用者於表單按儲存後建立，不會自動記錄 | PASS | 取消確認：紀錄 0、穿搭 1；表單開啟 0；關閉表單 0；儲存 1 |
| R29 | 沒有可用穿搭時說明原因並提供放寬條件、自由搭配等選項 | PASS | 今天沒有完全符合條件的穿搭。  目前範圍內沒有可組成穿搭的單品。請先新增上衣、下身或連身，以及鞋子。 調整氣溫 自由搭配 QUICK STYLING 快速穿搭 前往穿搭 ↗ LOOK / — Start styling. 手動搭配  從衣櫥 |
| R30 | 靈感：自動分析與手動框選區分標示、找出衣櫥相似單品、以 Phase 4 引擎組成可穿穿搭；預設不存參考圖 | PASS | 區域1「區域 1 · 自動分析（整張圖） 下身 · 短褲 類別 上衣 下身 連身 外套 鞋子 配件 子類別 未指定 長褲 牛仔褲」；區域2「區域 2 · 手動框選 下身 · 短褲 類別 上衣 下身 連」；可穿 3 套；收藏未勾選參考圖 → referenceAssetId=None，資產數不變=True |
| R31 | 勾選才儲存參考圖（asset kind=outfit）；找不到相似單品時提供缺口分析與願望清單（不產生購物清單） | PASS | 參考圖 asset kind=outfit；缺少提示「區域 1（下身・紫色） 衣櫥中沒有相似單品（最接近：深藍丹寧褲 38%） 查看缺少單品 加入願望清單」；願望清單預填類別=bottom；前往分析=True |
| R32 | 清除模型只刪除模型快取，衣物、照片與紀錄完全不變 | PASS | 模型快取 3→0 檔；資料筆數不變=True；狀態「ONNX Runtime Web 1.20.1（WebAssembly 執行環境） · 10.7 MB · MIT · 」 |
| R33 | 不下載模型也能用手動輔助模式完成靈感比對（明確標示未使用模型） | PASS | 區域「區域 1 · 手動框選 請選擇類別 類別 上衣 下身 連身 外套 鞋子 配件 顏色 版型 不指定 修身 合身 寬鬆 Oversized 圖案」；模型快取 [] |
| R34 | 城市設定分衣櫥保存；切換衣櫥時進行中的天氣請求不會顯示在另一個衣櫥 | PASS | 小雅城市=臺北市；測試衣櫥城市=None；測試衣櫥卡片「WEATHER  選擇城市後，今日穿搭會參考當地天氣（資料來源：Open-Meteo，免費、不需帳號」；小雅卡片「WEATHER · 臺北市 28°C 局部多雲 今日 25–30°C（溫差 5°」 |
| R35 | 備份格式 v4（5.1 起為 v5）：含靈感參考圖與城市設定，不含模型；匯入後 ID 重新對應、參考圖完整 | PASS | formatVersion=5；ZIP 含模型=False；合併匯入「衣櫥 4 個 寫入衣物 16 件 寫入膠囊 1 個 寫入穿搭 4 套 寫入穿著紀」；另存新衣櫥「衣櫥 4 個 寫入衣物 16 件 寫入膠囊 1 個 寫入穿搭」；參考圖完整=True；城市設定 4 個衣櫥；ID 重新對應=True |
| R36 | 舊版備份（v0.1、v0.2、Phase 3 v0.1、v0.2）仍可匯入 | PASS | [('p3v0.1_backup_all.zip', 'preview'), ('p3v0.2_backup_all.zip', 'preview'), ('p5v0.2_backup_all.zip', 'preview'), ('v0.1_backup_all.zip', 'preview'), ('v0.2_backup_all.zip', 'preview')]；衣物 83 件 |
| R37 | 離線：App 可開啟、手動新增衣物與自由搭配可用，天氣顯示快取資料 | PASS | 天氣卡「WEATHER · 臺北市 28°C 局部多雲 今日 25–30°C（溫差 5°C） 降雨機率 20% 體感 25°C 」；離線新增衣物=True |
| R38 | 360／390／1280 寬度：首頁天氣與今日穿搭、靈感、AI 工具、網址匯入無水平溢出 | PASS | [(360, 0, 0, 0, 0), (390, 0, 0, 0, 0), (1280, 0, 0, 0, 0)] |
| R39 | GitHub Pages 子目錄（/KASANE/）：Service Worker 範圍正確、模型與 WASM 從子目錄載入、去背可用 | PASS | scope=http://127.0.0.1:8773/KASANE/；子目錄外請求=[]；模型快取=['/KASANE/vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.wasm', '/KASANE/models/u2netp.onnx'] |
| R40 | Phase 4 v0.2 本機資料升級至 Phase 5：Service Worker 更新不清除 IndexedDB、逐筆一致 | PASS | IndexedDB v1→v1；逐筆一致=True；「KASANE. / PHASE 4 · v0.2 · 本機資料」→「KASANE. / PHASE 5.1 · 本機資料」 |

## Phase 5 單元測試（17 / 17）

| ID | 項目 | 結果 |
|---|---|---|
| U01 | model files match the pinned SHA-256 and sizes | PASS |
| U02 | mask → alpha: threshold, soft edge, resize | PASS |
| U03 | dominant colours ignore background pixels (mask weights) and are deterministic | PASS |
| U04 | multi-colour and low-confidence colours are not presented as certain | PASS |
| U05 | classification policy: only verified categories, otherwise pending / unsupported | PASS |
| U06 | Open-Meteo response parsing (documented format) and request URL | PASS |
| U07 | weather → conditions (season, swing, rain) | PASS |
| U08 | today layer: removes clearly unsuitable looks, never assumes waterproofing or warmth | PASS |
| U09 | URL validation: only http(s), no credentials, no script URLs | PASS |
| U10 | per-profile weather setting & outfit reference field normalisation | PASS |
| U11 | manual refresh: 2-minute minimum only; automatic: 30-minute cache | PASS |
| U12 | failures back off for 2 minutes (no request loop); last good data kept and marked | PASS |
| U13 | freshness recomputed from the clock; yesterday’s forecast is never today’s | PASS |
| U14 | clearing the weather cache clears memory state and the next call fetches again | PASS |
| U15 | rain wording: negations, conflicts and unknown never count as rain-ready | PASS |
| U16 | 22°C / 5°C: daytime is not cold, mornings/evenings are — advice, not blanket removal | PASS |
| U17 | invalid forecasts are rejected (date, max < min, impossible values) | PASS |

## Phase 5 驗收對照

| 驗收項目 | 結果 | 對應測試 |
|---|---|---|
| 模型載入成功 | ✅ | R04、R39 |
| 模型下載失敗與網路中斷 | ✅ | R02 |
| 完整性驗證 | ✅ | R03、U01 |
| 沒有 WebGPU 時的處理 | ✅ | R12 |
| 取消圖片處理 | ✅ | R06 |
| 去背前後比較與還原 | ✅ | R04、R05 |
| 不同背景 | ✅ | R11 |
| 透明與一般圖片儲存 | ✅ | R07、R08 |
| 低可信度不填入虛假資料 | ✅ | R09、U04、U05 |
| 不覆蓋手動欄位 | ✅ | R10 |
| 網址匯入成功 | ✅ | R13、R14、R15、R20 |
| CORS 阻擋時的替代流程 | ✅ | R16 |
| 惡意網址與不安全網頁資料 | ✅ | R17、R18、R19、U09 |
| 靈感比對與缺少單品提示 | ✅ | R30、R31、R33 |
| 天氣成功與失敗 | ✅ | R21、R23 |
| 天氣快取與過期標示 | ✅ | R22 |
| 手動溫度 | ✅ | R24 |
| 不同溫度與場合的今日推薦 | ✅ | R25、R26、R27、R29、U07、U08 |
| WearLog 只在確認後建立 | ✅ | R28 |
| 多衣櫥與非同步隔離 | ✅ | R34 |
| 新資料備份還原 | ✅ | R35、U10 |
| 舊備份與本機升級相容 | ✅ | R36、R40 |
| 離線手動衣櫥與穿搭 | ✅ | R37 |
| 手機與桌面版面 | ✅ | R38 |
| GitHub Pages 子目錄部署 | ✅ | R39 |
| Service Worker 更新不清除資料 | ✅ | R40 |
| 清除模型不影響衣櫥 | ✅ | R32 |
| 重跑既有 200 項 | ✅ | 回歸 |

---

# 既有測試（Phase 4 v0.2 之前）

## 測試方法（Phase 4）

- `tests/engine_test.mjs`：直接匯入引擎模組，以固定的測試衣櫥（30 件，含 3×2×2 核心組、連身、外套、配件、貼身衣物、居家服、封存、不參與分析、資料不足的單品）驗證計數、集合運算與規則。Δ 的正確性以**獨立的暴力重算**（列舉全部組合、比較加入前後的有效集合）核對，而不是用同一個函式自我驗證。
- 三組手寫案例（A 日系大人系＋日系極簡、B City Boy＋Smart Casual、C 裙裝與洋裝）的預期在執行前寫在 `HAND` 物件中，結果與差異寫入 `docs/ENGINE_VALIDATION.md`。
- `tests/e2e_p4_test.py`：透過 UI 建立衣櫥、願望清單、購入、備份與匯入；畫面上的數字一律和「在頁面中直接讀 IndexedDB 再跑一次引擎」的結果比對。效能以 Worker 冷啟動、不使用快取量測。升級測試用真正的 Phase 3 v0.2 發行檔建立資料，再透過 Service Worker 更新到 Phase 4。
- 既有 137 項以原腳本重跑。

## 驗收對照

| 驗收項目 | 結果 | 對應測試 |
|---|---|---|
| 30 件測試衣櫥；3×2×2＝12 | ✅ | E01 |
| Δ 等於差集 |B∖A| | ✅ | E02、HA/HB/HC、Q09 |
| 多件候選合併計算 | ✅ | E03 |
| 風格重疊以聯集計算 | ✅ | E04 |
| 連身模板計數 | ✅ | E05、HC |
| 沒有鞋子＝不完整 | ✅ | E06、Q16 |
| 外套／配件不計入基本數 | ✅ | E07 |
| 指定／鎖定單品 | ✅ | E08、Q06 |
| 膠囊範圍隔離 | ✅ | E09 |
| 貼身衣物、居家服排除 | ✅ | E10 |
| 隱藏類別／不參與分析後重算 | ✅ | E11、Q07 |
| 資料不足標示待確認 | ✅ | E12、Q07 |
| 空衣櫥 | ✅ | E13 |
| 衣櫥隔離 | ✅ | E14、Q15 |
| 編輯／刪除後同步 | ✅ | E15、Q16 |
| 結果可重現 | ✅ | E16、Q04 |
| 不強迫購買 | ✅ | E17 |
| 先找替代品 | ✅ | E18 |
| 相似候選不重複 | ✅ | E19 |
| 願望清單不算庫存 | ✅ | E20、Q08 |
| 購入不重複 | ✅ | Q10 |
| 備份含願望清單 | ✅ | Q12 |
| 舊版備份相容 | ✅ | Q13 |
| 100／200 件效能 | ✅ | E28、Q14 |
| 介面不卡頓（Worker） | ✅ | Q14 |
| 切換衣櫥競態 | ✅ | Q15 |
| 版面 | ✅ | Q17 |
| 離線 | ✅ | Q18 |
| 本機資料升級 | ✅ | Q19 |
| 重跑既有 137 項 | ✅ | 回歸 |
| 三組手寫案例 | ✅ | HA、HB、HC |
| 季節／場合硬性規則 | ✅ | E21、E22、E25 |
| 色彩不只因不同而否決 | ✅ | E26 |
| 收藏結果：不完整／需調整／配件衝突不算有效 | ✅ | E27 |
| 重新推薦只略過看過的 | ✅ | E23、Q04 |
| 每套成本不出現 NaN／Infinity | ✅ | E24、Q09 |
| 五大頁面與分析截圖 | ✅ | Q01–Q17（docs/screenshots/phase4） |
| （v0.2）重複試算與目標增量顯示 | ✅ | Q20 |

## Phase 4 v0.2 新增案例對照

各案例的預期與實際數字見 `docs/ENGINE_VALIDATION.md`「Phase 4 v0.2 新增測試：預期與實際」。

| 案例 | 結果 | 對應測試 |
|---|---|---|
| 1. 指定日系大人系時不推薦只增加其他風格的灰色慢跑鞋 | ✅ 實際通過 | F01 |
| 2. 指定風格的推薦範例符合目標風格 | ✅ 實際通過 | F02 |
| 3. 不指定風格時仍做整體最佳化 | ✅ 實際通過 | F03 |
| 4. 目標風格有效穿搭增量正確 | ✅ 實際通過 | F04 |
| 5. 外套補足核心特徵與基礎穿搭增量分開顯示 | ✅ 實際通過 | F05、Q20 |
| 6. 隱藏上衣或鞋子後，試算＝實際加入 | ✅ 實際通過 | F06 |
| 7. 膠囊、季節、場合下試算＝實際加入 | ✅ 實際通過 | F07 |
| 8. 冬季衣物不阻止夏季合理建議 | ✅ 實際通過 | F08 |
| 9. 已封存且適合的單品優先建議重新啟用 | ✅ 實際通過 | F09、E18 |
| 10. 同一缺口候選經兩個入口加入不重複計算 | ✅ 實際通過 | F10、Q20 |
| 11. 兩件不同的相似衣物仍可共同試算 | ✅ 實際通過 | F11 |
| 12. noPurchaseNeeded、message、suggestions 一致 | ✅ 實際通過 | F12 |
| 13. 三組人工案例重新驗證 | ✅ 實際通過 | HA、HB、HC |
| 14. 重新執行全部既有測試 | ✅ 實際通過 | 回歸 |

**尚未驗證**：以上全部在 Node 與 Linux Chromium 自動執行；iPhone Safari、主畫面 PWA、Mac Safari 實機尚未測試（見 KNOWN_ISSUES）。

## 效能

| 衣物數 | 理論組合 | 有效 | Node analyze | Node recommend | Node gaps | 瀏覽器 Worker 分析 | 推薦 | 缺口 | 主執行緒計時延遲 |
|---|---|---|---|---|---|---|---|---|---|
| 100 | 11370 | 9897 | 87 ms | 63 ms | 266 ms | 0.1 s | 0.09 s | 0.36 s | 4.2 ms |
| 200 | 90480 | 74339 | 582 ms | 413 ms | 935 ms | 0.44 s | 0.38 s | 0.8 s | 8.9 ms |

目標「100 件 2 秒內」在此環境達成。數字因裝置而異；iPhone 上的實際時間尚未量測（見 KNOWN_ISSUES）。

## 演算法測試（Node）

| ID | 項目 | 結果 | 備註 |
|---|---|---|---|
| E01 | 3×2×2 = 12 theoretical combinations | PASS | valid 12 / pending 0 / rejected 0 |
| E02 | Δ of one new item equals |B \ A| (independent recount) | PASS | /A/=112 /B/=130 Δ=18 |
| E03 | multiple candidates are recomputed jointly | PASS | Δ joint 83, Σ individual 68, cross 15 |
| E04 | overall valid = union over styles (never a sum) | PASS |  |
| E05 | one-piece template counting | PASS |  |
| E06 | no shoes → incomplete, never valid | PASS |  |
| E07 | outer & accessories are extensions, not base counts | PASS |  |
| E08 | specified / locked items | PASS |  |
| E09 | capsule scope isolation | PASS |  |
| E10 | intimates & loungewear are excluded by default | PASS |  |
| E11 | hidden categories / opt-out / archive recompute | PASS |  |
| E12 | missing data → pending (待確認), never assumed | PASS |  |
| E13 | empty wardrobe | PASS |  |
| E14 | profile isolation | PASS |  |
| E15 | edit / delete re-evaluates | PASS |  |
| E16 | determinism (repeat + shuffled input) | PASS |  |
| E17 | no forced purchase | PASS |  |
| E18 | existing substitutes come before purchases | PASS |  |
| E19 | candidates: no duplicates, not similar to owned | PASS |  |
| E20 | wishlist never counts as inventory; inputs not mutated | PASS |  |
| E21 | season filter | PASS |  |
| E22 | occasion filter | PASS |  |
| E23 | re-recommend: excludes seen, deterministic paging | PASS |  |
| E24 | cost per new outfit never NaN / Infinity | PASS |  |
| E25 | hard rules: season & occasion conflicts | PASS |  |
| E26 | colour rules never reject only because colours differ | PASS |  |
| E27 | saved outfits: incomplete / needs-adjust / accessory conflict are not valid | PASS |  |
| E28 | performance: 100 / 200 garments | PASS | 100 garments: analyze 87 ms, recommend 63 ms, gaps 266 ms (theoretical 11370, valid 9897)；200 garments: analyze 582 ms, recommend 413 ms, gaps 935 ms (theoretical 90480, valid 74339) |
| F01 | focus 日系大人系: no candidate that only helps other styles (grey running shoes) | PASS |  |
| F02 | focus mode examples are valid in the target style | PASS |  |
| F03 | no focus: whole-wardrobe optimisation still works | PASS |  |
| F04 | target-style Δ equals an independent recount | PASS |  |
| F05 | outer: core-feature improvement and base Δ are reported separately | PASS |  |
| F06 | hidden top / shoes: simulation = real addition | PASS |  |
| F07 | capsule + season + occasion: simulation = real addition (candidate assumed added to the capsule) | PASS |  |
| F08 | a winter-only item does not block reasonable summer suggestions | PASS |  |
| F09 | an archived but suitable item is suggested for reactivation first | PASS |  |
| F10 | the same gap item via wishlist and gap entry is counted once | PASS |  |
| F11 | two genuinely different similar items are simulated together | PASS |  |
| F12 | noPurchaseNeeded, message and suggestions are always consistent | PASS |  |
| HA | hand case A: 日系大人系 + 日系極簡 | PASS |  |
| HB | hand case B: City Boy + Smart Casual | PASS |  |
| HC | hand case C: 裙裝、洋裝與女裝單品 | PASS |  |

## Phase 4 介面／資料（20 / 20）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| Q01 | 首頁顯示真實有效穿搭數與分析摘要（未設定城市時不顯示任何溫度） | PASS | 首頁 18 套 / 引擎 18 套（理論 18）；統計=['衣物總數', '有效穿搭', '已存穿搭'] |
| Q02 | 分析頁五項功能可用，總覽數字與引擎一致 | PASS | 畫面 有效/理論/待確認=18/18/0；引擎=18/18/0；分頁=[('style', True), ('gaps', True), ('sim', True), ('wish', True)] |
| Q03 | 風格適配：六種風格完成度、有效數、特徵狀態，可點擊查看穿搭 | PASS | 卡片 6 張；點擊後進入自動搭配且風格=日系大人系 |
| Q04 | 自動搭配：真實圖片與理由、結果固定、重新推薦只略過看過的組合 | PASS | 第一頁 6 套、圖片 18 張、理由 18 條；重新進入相同=True；重新推薦 6 套無重複 |
| Q05 | 收藏自動結果（含 ruleVersion 與分析摘要、不重複）並可載入自由搭配 | PASS | 收藏後 1 套（原 0）；ruleVersion=kasane-rules-2026.11-r2；再次點擊仍 1 套；載入後 4 個位置；評估「有效穿搭 96 分 · 最接近 日系極簡  4 件單品具備日」 |
| Q06 | 衣櫥單品顯示有效穿搭數，可指定單品自動搭配 | PASS | 單品資訊「OUTFIT POTENTIAL 搭配潛力 6 套有效穿搭使用這件單品。 以此單品自動搭配」；結果 6 套全部包含此單品=True |
| Q07 | 資料不足標示待確認；隱藏類別後重新計算 | PASS | 小雅：有效 0、待確認 4（另有 4 套待確認）；隱藏鞋子後理論 0、有效 0 |
| Q08 | 願望清單新增／編輯（含圖片、價格、網址），不計入衣櫥與有效穿搭 | PASS | 價格 3280、網址 https://shop.example.com/boots、圖片 ['wishlist', 'wishlist-thumb']；衣物 12 件、有效 18 套不變 |
| Q09 | 缺口建議可加入願望清單；購物試算 Δ = 獨立重算的差集，價格與每套成本無 NaN | PASS | 建議 6 張；缺口→願望清單 1 筆；畫面 加入後 27/Δ +9；獨立計算 {'before': 18, 'after': 27, 'delta': 9} |
| Q20 | （v0.2）同一缺口項目從缺口入口與願望清單加入只試算一次；指定風格時分開顯示目標與整體增量 | PASS | 缺口入口可點=True；Δ +0（只用願望清單 0）；註記「1 件候選」；缺口卡「Analysis 了解衣櫥能組成多少穿搭，以及真正缺少什麼。 總覽 風格適配 缺少單品 購物試算 願望清單 範圍 全部衣物 示範膠囊 · 6」 |
| Q10 | 願望清單購入：沿用表單預填、寫入成功才標示已購入、不會重複新增 | PASS | 預填 名稱=深棕短靴 價格=3280；衣物 12→13；狀態 purchased；重複購入=AlreadyPurchased |
| Q11 | 刪除願望清單只回收其圖片；已購入衣物與圖片保留 | PASS | 願望圖片已回收=True；衣物圖片保留=True |
| Q12 | 備份格式 v3 含願望清單與圖片；另存匯入時 ID、圖片與購入連結重新對應 | PASS | manifest v5 wishlist=3；匯入 3 筆、新 ID=True、圖片=True、連結=True |
| Q13 | 舊版備份（Phase 2 v0.1/v0.2、Phase 3 v0.1/v0.2）仍可匯入 | PASS | [('v0.1_backup_all.zip', 'ok'), ('v0.2_backup_all.zip', 'ok'), ('p3v0.1_backup_all.zip', 'ok'), ('p3v0.2_backup_all.zip', 'ok')] |
| Q14 | 效能：100 件 < 2 秒、200 件可完成；Web Worker 計算、主執行緒不卡頓 | PASS | 100 件（Worker 冷啟動、不使用快取）：分析 0.10s、推薦 0.09s、缺口 0.36s（理論 11370、有效 9897）；真實進度回報=True；200 件（Worker 冷啟動、不使用快取）：分析 0.44s、推薦 0.38s、缺口 0.80s（理論 90480、有效 74339）；真實進度回報=True |
| Q15 | 切換衣櫥時中止計算，不顯示其他衣櫥的結果 | PASS | 目前=目前衣櫥：小雅，切換或管理衣櫥；有效 0（小雅引擎 0）；衣物 6 |
| Q16 | 刪除衣物後有效穿搭立即重算；沒有鞋子時只算不完整 | PASS | 刪除一雙鞋：27 → 18（引擎 18）；小雅刪除唯一鞋款後提示不完整=True |
| Q17 | 手機與桌面版面無橫向溢出 | PASS | 360／390／1280 × 分析五分頁＋自動搭配＋首頁／衣櫥／收藏；問題=[] |
| Q18 | 離線可開啟分析與自動搭配（引擎與 Worker 已快取） | PASS | 快取含 worker=True；離線有效 27 套、推薦 6 套 |
| Q19 | Phase 3 v0.2 本機資料升級至 Phase 4：IndexedDB 不清除、逐筆一致、分析可用 | PASS | IndexedDB v1→v1；逐筆一致=True；「KASANE. / PHASE 3 · v0.2 · 本機資料」→「KASANE. / PHASE 5.1 · 本機資料」；有效穿搭 0 |

## Phase 3 v0.2 一致性（17 / 17）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| R01 | 已收藏上衣改為外套：儲存前顯示受影響穿搭並可取消 | PASS | 提示「「藍襯衫」在 2 套收藏穿搭中擔任「上衣」。改成「外套」後不再符合該位置：  受影響穿搭 「週末」、「通勤」 處理方式 只移除此單品並標示「需要調整」  穿搭本身、其他單品、穿著紀錄與圖片都會保留；之後可在穿搭頁重新搭配…」 |
| R03 | 同一衣物被多套穿搭引用時修改類別 | PASS | 通勤與週末的上衣已移除、其他單品保留=True；未引用的「約會」不變=True；類別一致性問題=[] |
| R05 | 修改類別後鎖定狀態、signature、updatedAt 正確更新 | PASS | locked=[]、signature 正確=True、移除摘要={'role': 'top', 'name': '藍襯衫', 'category': 'outer', 'reason': 'category-changed'} |
| R06 | 歷史穿著紀錄及圖片保持完整 | PASS | 穿著紀錄逐筆不變=True、衣物圖片保留=True、實拍照片保留=True |
| R07 | 修改後的穿搭正確顯示需要調整 | PASS | 標示={'通勤': '未完成 · 缺少上衣 ／ 需要調整 · 1 件因類別變更移除', '週末': '未完成 · 缺少上衣 ／ 需要調整 · 1 件因類別變更移除', '約會': '完整穿搭'}；詳情含「類別已變更」、預覽缺位 1；篩選「未完成／需調整」=['週末', '通勤'] |
| R04 | 取消類別修改時原始資料保持不變 | PASS | 提示「「卡其褲」在 2 套收藏穿搭中擔任「下身」。改成「連身」後不再符合該位置：  受影響穿搭 「通勤」、「約會」 處理方式 只移除此單品並標示「…」；取消後表單仍開啟=True；資料庫一致=True |
| R02 | 已收藏下身改為其他類別（配件） | PASS | 提示「「卡其褲」在 2 套收藏穿搭中擔任「下身」。改成「配件」後不再符合該位置：  受影響穿搭 「通勤」、「約會」 處理方式 …」；通勤／約會的下身已移除，其他單品保留；不會被自動放進配件 |
| R04b | 子類別修改造成同類配件衝突時提示並標示 | PASS | 提示「修改子類別後，「通勤」會出現兩件同類配件，穿搭會標示「需要調整」（不會自動移除）。  選擇「取消修改」不會儲存任何變更。」；配件保留 2 件；標示「未完成 · 缺少上衣、下身 ／ 需要調整 · 2 件因類別變更移除 ／ 需要調整 · 配件類型重複」 |
| R10 | 儲存位置與衣物類別不符的穿搭時正確拒絕；暫存搭配同步更新 | PASS | saveOutfit 結果「InvalidOutfit:穿搭位置與衣物類別不符」；資料庫未變更=True；工作室暫存的上衣已移出=True |
| R11a | 隱藏類別或關閉參與穿搭不會刪改既有穿搭 | PASS | 既有穿搭逐筆不變=True；週末標示「未完成 · 缺少上衣 ／ 需要調整 · 1 件因類別變更移除」（只反映實際缺少的上衣） |
| R08 | 修改類別後匯出的備份可以正常還原 | PASS | 完整驗證=True、警告=[]；衣櫥 2 個 寫入衣物 11 件 寫入膠囊 0 個 寫入穿搭 4 套 寫入穿著紀錄 2 筆 寫入願望清單 0 筆 寫入圖片 35 張  已另存為新衣櫥，可從右上角切換。 |
| R09 | 合併新舊備份時衣物類別與穿搭引用不會衝突 | PASS | (a) 匯入較新穿搭但保留本機較新衣物→已修復=True；(b) 匯入較新衣物改類別→本機穿搭已修復=True；(c) 合併後再匯出可完整驗證=True；紀錄 0 筆 寫入願望清單 0 筆 類別不一致而標示需要調整的穿搭 1 套 寫入圖片 0 張 保留本機較新資料 18 筆 |
| R11 | 不同使用者之間的資料不受影響 | PASS | 阿明的衣物、穿搭、穿著紀錄、圖片、膠囊逐筆與開始時一致 |
| R12 | Phase 3 v0.1 正常備份仍可匯入（完整驗證、無修復） | PASS | 衣櫥 2 個 寫入衣物 15 件 寫入膠囊 1 個 寫入穿搭 3 套 寫入穿著紀錄 2 筆 寫入願望清單 0 筆 寫入圖片 33 張  已另存為新衣櫥，可從右上角切換。 |
| R13 | Phase 3 v0.1 既有類別不一致資料：升級不改動、提示並可非破壞性修復 | PASS | v0.1 重現問題=True；升級時不自動改資料=True；提示「1 套穿搭的單品類別與位置不符 修復只會從這些位置移除不符合的單品並保留紀錄；穿…」；修復後只移除不符位置=True；衣物／圖片／穿著紀錄保留=True |
| R13b | 含類別不一致的 v0.1 備份可還原：明確警告並修復 | PASS | 警告=['有 1 套穿搭的單品類別與位置不符：匯入時只會移除不符合的位置並標示「需要調整」，其他資料保留']；匯入後一致性問題=[] |
| R13c | 修復後匯出的備份可完整驗證、無警告 | PASS | 結果=preview |

## Phase 3（47 / 47）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| P03 | 上衣＋下身＋鞋子模板正常 | PASS | 狀態「完整穿搭 平面預覽 · 非真人試穿」 |
| P05 | 加入及移除外套與配件正常（同類配件不可重複） | PASS | 配件 2 件、同類「包包」被拒絕=True |
| P07 | 穿搭預覽圖片比例正確、不裁切、不跑版 | PASS | {"inside": true, "overlap": 0, "fit": true, "ratio": true, "n": 6, "ar": 0.8} |
| P05b | 移除外套與配件後預覽同步更新 | PASS | 儲存=ok、剩配件 1、外套已移除=True |
| P06 | 單品替換、左右切換、鎖定與清空正常 | PASS | 切換 卡其褲→牛仔褲；替換上衣=透明背景T；鎖定後切換提示「此單品已鎖定，請先解除鎖定」；清空保留鎖定 1 件；解除後清空剩 0 |
| P04 | 洋裝／連身模板正常 | PASS | 連身選擇器=['粉洋裝']；狀態「完整穿搭 平面預覽 · 非真人試穿」 |
| P04b | 貼身衣物、居家服、不參與分析的單品不出現在選擇器 | PASS | 上衣選擇器=['透明背景T', '藍襯衫'] |
| P04c | 衣物詳情「加入穿搭」帶入 Styling（貼身衣物不提供） | PASS | 內衣無入口=True、牛仔褲帶入下身=True |
| P02 | 全部衣櫥與膠囊範圍切換正確 | PASS | 膠囊範圍上衣=['藍襯衫']、鞋子=「目前膠囊範圍沒有鞋子，可切換為「全部衣物」。」；全部範圍上衣=['透明背景T', '藍襯衫'] |
| P10 | 未完成穿搭正確標示 | PASS | 儲存提示含「未完成」；未完成篩選=['缺鞋穿搭']；標示「未完成 · 缺少鞋子」 |
| P09 | 重複穿搭正確識別並提示 | PASS | 結果=dup；提示「相同模板與相同單品的組合已經儲存為「粉色洋裝日」，為避免重複收藏，這次不會另外儲存。  可以開啟既有穿搭，或替換其中一件」；穿搭數 3→3 |
| P08 | 收藏穿搭的編輯、複製、收藏切換與刪除正常 | PASS | 編輯沿用同一 ID、複製產生新 ID、原穿搭未被改動、收藏切換=True、刪除後原穿搭仍在 |
| P01 | 不同使用者手動搭配資料不混用 | PASS | 切換後搭配已清空=True；阿明選擇器=['明的白T']；阿明收藏=['阿明的日常']；小雅收藏=['軍綠層次（改）', '缺鞋穿搭', '粉色洋裝日']；跨衣櫥引用=[] |
| P11 | 穿搭日曆月份切換與返回今天正常 | PASS | 2026 年 12 月 → 2027 年 1 月 → 2026 年 11 月 → 今天 2026 年 12 月；今日已選取=True |
| P12 | 同一天可記錄多套穿搭 | PASS | 11/20 顯示 2 筆、日曆標示「● 2 套」 |
| P13 | 實際穿搭照片及備註正常儲存，可修改 | PASS | 照片資產=['wearlog-thumb', 'wearlog-photo']、詳情顯示照片=True、衣物摘要 6 件（穿搭共 6 件）、修改日期與備註後照片保留 |
| P13b | 收藏與實際穿著紀錄區分（收藏不產生紀錄） | PASS | 收藏 1 套；穿著紀錄 2 筆皆由手動記錄產生 |
| P11b | 日期以使用者本地日期 YYYY-MM-DD 儲存（不受 UTC 影響） | PASS | UTC 日期 2026-11-30、時區 Asia/Taipei、預設日期 2026-12-01、儲存 2026-12-01 |
| P14 | 刪除被穿搭引用的衣物不會造成資料損毀 | PASS | 刪除前提示「「粉洋裝」將從衣櫥中永久刪除。  膠囊衣櫥 無 收藏穿搭 1 套會標示「缺少單品」 穿著紀錄 1 筆保留當時摘要  收藏穿搭不會被刪除，之後可以在穿搭頁替換成其他單品。  此衣物仍…」；穿搭保留並標示缺少=True；歷史摘要不變、縮圖保留=True、主圖清除=True；可重新替換且不再標示缺少=True |
| P15 | 刪除收藏後歷史穿著紀錄仍保留 | PASS | 紀錄 1→1 筆、outfitId 已清除、照片保留=True、詳情顯示「原穿搭已刪除」 |
| P16a | 重新整理後穿搭、日曆、照片保留 | PASS | 穿搭 3 套、紀錄 2 筆 |
| P17 | 完整備份與還原穿搭、日曆及照片 | PASS | 格式 v5；各衣櫥衣物／穿搭／紀錄／膠囊／圖片數量一致=True；衣櫥 2 個 寫入衣物 15 件 寫入膠囊 1 個 寫入穿搭 3 套 寫入穿著紀錄 2 筆 寫入願望清單 0 筆 寫入圖片 48 張  已另存為新衣櫥，可從右上角切換。 |
| P18 | 新衣櫥匯入時所有相關 ID 正確重映射 | PASS | 新 ID 與原 ID 交集 0；引用檢查=True [] |
| P17b | 合併匯入相同備份不會產生重複穿搭 | PASS | 穿搭 6→6；衣櫥 2 個 寫入衣物 0 件 寫入膠囊 0 個 寫入穿搭 0 套 寫入穿著紀錄 0 筆 寫入願望清單 0 筆 寫入圖片 0 張 保留本機較新資料 23 筆 |
| X1 | 穿搭引用其他衣櫥的衣物（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿搭「粉色洋裝日（已替換）」引用了其他衣櫥的衣物（1 筆） 穿著紀錄 2026-11-20 引用了不存在的穿搭  現有資料沒有任何變更。 |
| X2 | 穿搭引用不存在的衣物（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿搭「粉色洋裝日（已替換）」引用了不存在的衣物（1 筆） 穿著紀錄 2026-11-20 引用了不存在的穿搭  現有資料沒有任何變更。 |
| X3 | 穿搭衣物類別與位置不符（v0.2 起：匯入時修復並明確警告） | PASS | REPAIR-WARNING 有 1 套穿搭的單品類別與位置不符：匯入時只會移除不符合的位置並標示「需要調整」，其他資料保留 |
| X4 | 穿著紀錄引用其他衣櫥的穿搭（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄 2026-11-21 引用了其他衣櫥的穿搭  現有資料沒有任何變更。 |
| X5 | 穿著紀錄引用不存在的穿搭（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄 2026-11-21 引用了不存在的穿搭  現有資料沒有任何變更。 |
| X6 | 摘要縮圖屬於其他衣櫥（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄 2026-11-21 的摘要縮圖遺失或屬於其他衣櫥  現有資料沒有任何變更。 |
| X7 | 摘要引用其他衣櫥的衣物（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄 2026-11-21 的摘要引用了其他衣櫥的衣物  現有資料沒有任何變更。 |
| X8 | 照片屬於其他衣櫥（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄 2026-11-21 的照片遺失或屬於其他衣櫥  現有資料沒有任何變更。 |
| X9 | 穿著紀錄日期無效（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄資料無效：2026-02-30（日期無效）  現有資料沒有任何變更。 |
| X10 | 穿搭模板無效（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿搭資料無效：粉色洋裝日（已替換）（模板無效） 穿著紀錄 2026-11-20 引用了不存在的穿搭  現有資料沒有任何變更。 |
| X11 | manifest 缺少穿搭數量（格式 v2）（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.profiles 缺少穿搭或穿著紀錄數量  現有資料沒有任何變更。 |
| X12 | manifest 穿著紀錄數量不符（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  「小雅」的穿搭／穿著紀錄數量與 manifest 不符（穿搭 2/2、紀錄 2/3）  現有資料沒有任何變更。 |
| X13 | 跨衣櫥相同穿搭 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿搭（預留）：不同衣櫥使用相同 ID（ac86ce20…），匯入會互相覆蓋 穿著紀錄 2026-11-20 引用了其他衣櫥的穿搭  現有資料沒有任何變更。 |
| X14 | 跨衣櫥相同穿著紀錄 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿著紀錄（預留）：不同衣櫥使用相同 ID（14560962…），匯入會互相覆蓋 「阿明」的穿搭／穿著紀錄數量與 manifest 不符（穿搭 1/1、紀錄 1/0）  |
| P19 | 異常跨衣櫥引用備份在寫入前遭拒絕（類別不符改為修復並警告），資料庫不變 | PASS | 14 個異常備份（13 個拒絕、1 個需確認修復未匯入）；資料庫一致=True |
| P20a | Phase 2 v0.1／v0.2 舊版備份仍可匯入（完整驗證） | PASS | {"0.1": [true, "衣櫥 2 個 寫入衣物 26 件 寫入膠囊 1 個 寫入穿搭 0 套 寫入穿著紀錄 0 筆 寫入願望清單 0 筆 寫入圖片 52 張  已另"], "0.2": [true, "衣櫥 2 個 寫入衣物 4 件 寫入膠囊 2 個 寫入穿搭 0 套 寫入穿著紀錄 0 筆 寫入願望清單 0 筆 寫入圖片 9 張  已另存為"]} |
| P21 | 手機及桌面版無跑版 | PASS | 360／390／1280 × 五大頁面＋日曆＋工作室＋選擇器；問題=[] |
| P24 | 正式模式不顯示虛構分析數字 | PASS | 首頁統計=['衣物總數', '有效穿搭', '已存穿搭']；有效穿搭數字=['0', '0']；示意字串=[] |
| P22 | 離線操作正常（穿搭與日曆） | PASS | SW 控制=True；離線儲存穿搭=ok；離線記錄日曆=OK |
| P16b | 關閉重開後穿搭、日曆、照片保留 | PASS | 穿搭 7、紀錄 5、圖片 157 |
| P20b | Phase 2 v0.2 本機資料無損升級並可使用穿搭 | PASS | IndexedDB v1→v1；衣物／圖片／膠囊逐筆一致=True；「KASANE. / PHASE 2 · v0.2 · 本機資料」→「KASANE. / PHASE 5.1 · 本機資料」；升級後儲存穿搭=ok |
| P23 | Service Worker 更新不清除使用者資料 | PASS | 快取=['kasane-wardrobe-shell-0.5.2'] |
| P25 | v0.4 正式設計母版 CSS 未變更（另以截圖人工比對） | PASS | sha256=159410fa0071c23d |

## Phase 2 原有（26 / 26）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| T01 | 新增兩個獨立使用者 | PASS | profiles=['Alice 衣櫥', 'Ben 的衣櫥'], 目前=目前衣櫥：Ben 的衣櫥，切換或管理衣櫥 |
| T02 | 建立至少 20 件測試衣物 | PASS | Alice 14 件 + Ben 6 件 = 20 |
| T02b | 八大類別／胸罩尺寸欄位／分析參與預設值 | PASS | bra sizes={'underband': '75', 'cup': 'B'} analysis={'includeInOutfits': False, 'includeInTryOn': False, 'overridden': False}; 居家服={'includeInOutfits': False, 'includeInTryOn': True, 'overridden': False} |
| T02c | 未填名稱依類別與顏色產生，未知欄位不填假資料 | PASS | name='' 顯示含「棕色配件」=True |
| T03 | 不同使用者資料無混用 | PASS | Ben 顯示 6 件、Alice 顯示 14 件、交叉洩漏 0、圖片擁有者不符 0、切換後搜尋已清除=True |
| T04 | 衣物新增、編輯、刪除正常 | PASS | 編輯成功=True、刪除衣物=True、孤立圖片已清除=True、剩 13 件 |
| T05 | 圖片裁切、旋轉、壓縮及儲存正常 | PASS | 全部通過：大圖壓縮至 1600×1200、大圖縮圖長邊 480、大圖檔案縮小、小圖不放大 300×400、透明 PNG 存為 WebP/PNG、EXIF 方向 6 轉正為直式、右轉 90° 後 1200×1600、1:1 裁切為正方形、WebP 可讀取、自由裁切變小、透明背景保留（角落 alpha=0）、方向正確（EXIF 6：原右緣紅條轉至下方） |
| T05b | 錯誤格式、損毀及過大圖片處理 | PASS | {"corrupt.jpg": "圖片已損毀或無法讀取 / 拒絕儲存=True", "fake.jpg": "不支援的檔案格式，請選擇 JPEG、PNG、WebP 或 HEIC 圖片 / 拒絕儲存=True", "huge.jpg": "圖片超過 40 MB，請先縮小或改用截圖 / 拒絕儲存=True"} |
| T06 | 搜尋、篩選及排序正常 | PASS | 品牌=['霧藍牛津襯衫'] 類別=['海軍藍外套', '深藍休閒西裝', '軍綠短版外套'] 名稱=['深藍丹寧褲'] 冬季=['深藍丹寧褲', '深藍休閒西裝'] 冬季+CityBoy=['深藍丹寧褲'] 海軍藍=['海軍藍外套', '深藍休閒西裝'] 價格高→低（子類別內）=True |
| T07 | 同一件衣物可加入多個膠囊（只存 ID 引用） | PASS | 襯衫所屬膠囊=['日常通勤', '東京旅行']；範圍選單顯示「全部衣物 · 21 件 / 日常通勤 · 3 件 / 東京旅行 · 2 件」 |
| T08 | 刪除膠囊不會刪除原始衣物 | PASS | 衣物 27→27、圖片 81→81、剩餘膠囊=['日常通勤'] |
| T08b | 刪除衣物同步移除膠囊引用 | PASS | 日常通勤剩 2 件引用 |
| T09c | 各使用者獨立設定顯示／隱藏類別，不刪資料 | PASS | 隱藏前 20 件 → 隱藏後 19 件 → 恢復 20 件；資料庫 26→26；Ben 不受影響=True |
| T10 | 重新整理後資料保留 | PASS | 衣物 26 件、目前衣櫥=目前衣櫥：Alice 衣櫥，切換或管理衣櫥、縮圖全部載入=True |
| T11 | 單一使用者及全部資料備份正常 | PASS | 單一：1 衣櫥 / 60 張圖；全部：2 衣櫥 / 26 件 / 78 張圖；含格式版本 v5 與日期 2026-12-02；lastBackupAt 已記錄 |
| T12 | 匯入後圖片及衣物資料完整（另存新衣櫥） | PASS | 新衣櫥 2 個、衣物 26/26 件名稱一致=True、圖片資料完整=True、畫面縮圖 20 張全部載入=True、膠囊保留=True |
| T12b | 覆蓋匯入（安全交易） | PASS | Alice 還原為備份內容（20 件）、其他衣櫥不受影響=True、孤立圖片 0 |
| T12c | 合併匯入：保留較新資料並補回缺少項目 | PASS | 較新編輯保留=True、刪除項目補回=True、件數 20 |
| T13 | 損毀備份不會破壞原有資料 | PASS | {"truncated.zip": "ZIP 檔案已損毀或不完整，無法讀取", "random.zip": "ZIP 檔案已損毀或不完整，無法讀取", "notzip.zip": "這不是 ZIP 備份檔", "tampered.zip": "data.json 大小與 manifest 不符，備份可能已損毀", "missing_image.zip": "備份完整性檢查未通過，已停止匯入，現有資料未變更。", "future_vers |
| T14 | 特殊字元、空值、異常輸入及不安全網址 | PASS | 必填錯誤=['請加入衣物圖片', '請選擇衣物類別', '請選擇主要顏色']；不安全網址訊息="只接受 http:// 或 https:// 開頭的網址 / 只接受 http:// 或 https:// 開頭的網址 / 只接受 http:// 或 http…"；價格錯誤="價格請輸入數字（最多兩位小數）"；1,290→1290；空白品牌→""；網址補全→https://shop.example.com/item?id=1&q=%3Cb% |
| T01b | 刪除使用者：顯示資料、備份入口、二次確認 | PASS | 刪除前清單「衣物 1 件 圖片（含縮圖、頭像與實拍照片） 3 張 · 33 KB 膠囊衣櫥 0 個 收藏穿搭 0 套 穿著紀錄（含實拍照片） 0 筆 願望清單 0 筆」；勾選前按鈕停用=True；備份入口=True；殘留紀錄 0；其他衣櫥不受影響=True |
| T17 | 正式模式未出現虛構分析數據 | PASS | 找到的示意字串=[] |
| T15 | 手機與桌面版面無溢出、遮擋或跑版 | PASS | 檢查 360/390/1280 寬度 × 五大頁面 + 表單/詳情/膠囊/篩選對話框；問題=[] |
| T18 | 離線操作與更新後的資料保留 | PASS | SW 控制=True、scope=http://127.0.0.1:8765/、快取=['kasane-wardrobe-shell-0.5.2']→['kasane-wardrobe-shell-0.5.2-qa-update']、離線可開啟並新增（54 件）、更新後仍 54 件 |
| T10b | 關閉瀏覽器重開後資料保留並記住最後衣櫥 | PASS | 關閉前 54 件 → 重開 54 件，開啟衣櫥=目前衣櫥：Alice 衣櫥，切換或管理衣櫥 |
| T17b | 測試模式為獨立測試衣櫥並明確標示 | PASS | 測試衣櫥 12 件、正式衣櫥混入 0 件、頁首顯示 TEST MODE |

## Phase 2 v0.2 備份安全（47 / 47）

| ID | 項目 | 結果 | 細節 |
|---|---|---|---|
| V00 | 目前版本備份格式（含 checksums 欄位） | PASS | formatVersion=5 checksums=sha256 appVersion=0.5.2 |
| N01 | 不同衣櫥使用相同膠囊 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  膠囊衣櫥：不同衣櫥使用相同 ID（24bb35dd…），匯入會互相覆蓋  現有資料沒有任何變更。 |
| N02 | 同一衣櫥重複膠囊 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  膠囊衣櫥：同一衣櫥內 ID 重複（24bb35dd…）  現有資料沒有任何變更。 |
| N03a | 預留資料表（outfits）同衣櫥重複 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  穿搭（預留）：同一衣櫥內 ID 重複（b467ce27…） 穿搭資料無效：未命名穿搭（模板無效、缺少 slots） 「Alice」的穿搭／穿著紀錄數量與 manifest 不符（穿搭 2/0、紀錄 0/0）  現有資料沒有任何 |
| N03b | 預留資料表（wishlist）跨衣櫥重複 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  願望清單：不同衣櫥使用相同 ID（b467ce27…），匯入會互相覆蓋 願望清單資料無效：b467ce27（請選擇類別） 「Alice」的願望清單數量與 manifest 不符（1/0） 「Ben」的願望清單數量與 manif |
| N03c | 預留資料指向不存在的衣櫥（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  風格規則（預留）：資料不屬於備份中的衣櫥  現有資料沒有任何變更。 |
| N03d | 不同衣櫥使用相同衣物 ID（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  衣物：不同衣櫥使用相同 ID（2f4ee7ef…），匯入會互相覆蓋 膠囊衣櫥「B 膠囊」引用了不存在或其他衣櫥的衣物（1 筆）  現有資料沒有任何變更。 |
| N04 | manifest 缺少 data（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.data 缺少或不完整（需含 path 與 bytes）  現有資料沒有任何變更。 |
| N04 | manifest 缺少 files（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.files 缺少  現有資料沒有任何變更。 |
| N04 | manifest 缺少 exportedAt（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.exportedAt 缺少或日期無效  現有資料沒有任何變更。 |
| N04 | manifest 缺少 profiles（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.profiles 缺少或為空  現有資料沒有任何變更。 |
| N04 | manifest 缺少 schemaVersion（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.schemaVersion 缺少或無效  現有資料沒有任何變更。 |
| N04 | manifest 缺少 app（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.app 缺少或不正確  現有資料沒有任何變更。 |
| N04 | manifest 缺少 scope（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.scope 缺少或無效  現有資料沒有任何變更。 |
| N04 | manifest 缺少 formatVersion（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.formatVersion 缺少或無效  現有資料沒有任何變更。 |
| N04 | manifest 缺少 appVersion（應拒絕） | PASS | manifest.json 缺少必要欄位或內容無效，已拒絕匯入  manifest.appVersion 缺少  現有資料沒有任何變更。 |
| N05a | 缺少 data.json 檢查碼（應拒絕） | PASS | 備份缺少部分檢查碼，無法確認完整性，已拒絕匯入  現有資料沒有任何變更。 |
| N05b | 缺少單張圖片檢查碼（應拒絕） | PASS | 備份缺少部分檢查碼，無法確認完整性，已拒絕匯入  現有資料沒有任何變更。 |
| N05c | 圖片檢查碼不符（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  圖片檢查碼不符：images/3072cccc-c85a-4f25-9eda-62cf32d212a3/0eb73e4e-a44d-4a01-a465-161ddc4e53c6.jpg 「Alice」的頭像圖片遺失或屬於其他衣 |
| N05d | data.json 檢查碼不符（應拒絕） | PASS | data.json 檢查碼不符，備份可能已損毀或遭修改  現有資料沒有任何變更。 |
| N05e | 檢查碼格式無效（應拒絕） | PASS | 備份的檢查碼格式無效，已拒絕匯入  現有資料沒有任何變更。 |
| N06 | 圖片標頭正確但無法解碼（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  圖片無法解碼（檔頭正確但內容損毀）：images/3072cccc-c85a-4f25-9eda-62cf32d212a3/0eb73e4e-a44d-4a01-a465-161ddc4e53c6.jpg 「Alice」的頭像 |
| N07a | manifest 衣物數量與資料不符（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  「Alice」的數量與 manifest 不符（衣物 2/3、膠囊 1/1、圖片 7/7）  現有資料沒有任何變更。 |
| N07b | manifest 圖片清單多出不存在的檔案（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  manifest 列出的圖片檔不存在：images/3072cccc-c85a-4f25-9eda-62cf32d212a3/01b46367-51fc-439d-ab5c-8b75efda3fc4.jpg 圖片數量不一致：d |
| N07c | ZIP 內有未列於 manifest 的圖片（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  圖片檔未列於 manifest：images/3072cccc-c85a-4f25-9eda-62cf32d212a3/d335dca2-2127-48c3-a314-11444d5642cb.jpg  現有資料沒有任何變更。 |
| N07d | manifest 衣櫥清單與 data.json 不一致（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  manifest 列出的衣櫥與 data.json 不一致  現有資料沒有任何變更。 |
| N08a | 膠囊引用不存在的衣物（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  膠囊衣櫥「A 膠囊」引用了不存在或其他衣櫥的衣物（1 筆）  現有資料沒有任何變更。 |
| N08b | 膠囊引用其他衣櫥的衣物（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  膠囊衣櫥「A 膠囊」引用了不存在或其他衣櫥的衣物（1 筆）  現有資料沒有任何變更。 |
| N08c | 頭像引用不存在的圖片（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  「Alice」的頭像圖片遺失或屬於其他衣櫥  現有資料沒有任何變更。 |
| N08d | 兩件衣物共用同一張圖片（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  同一張圖片被多筆資料引用：7a1cc0c9…  現有資料沒有任何變更。 |
| N08e | 圖片尺寸與資料不符（應拒絕） | PASS | 備份完整性檢查未通過，已停止匯入，現有資料未變更。  圖片尺寸與資料不符：images/3072cccc-c85a-4f25-9eda-62cf32d212a3/0eb73e4e-a44d-4a01-a465-161ddc4e53c6.jpg 「Alice」的頭像圖片遺失或屬於其 |
| N08f | data.json 缺少資料表（應拒絕） | PASS | data.json 缺少必要的資料表  缺少：wearLogs（穿著紀錄（預留））  現有資料沒有任何變更。 |
| N09 | 異常壓縮比（壓縮炸彈）（應拒絕） | PASS | 檔案 README.txt 宣告的大小超過上限  現有資料沒有任何變更。 |
| N09b | ZIP 內重複檔名（應拒絕） | PASS | 備份內有重複的檔案名稱：data.json  現有資料沒有任何變更。 |
| N09c | ZIP 宣告的解壓大小造假（應拒絕） | PASS | data.json 大小與 manifest 不符，備份可能已損毀  現有資料沒有任何變更。 |
| N10 | 所有異常匯入前後資料庫內容完全一致 | PASS | 34 個異常備份逐一比對 IndexedDB 全部資料表 |
| N11a | 匯入與本機 ID 衝突（合併）：自動改用新 ID，不覆蓋其他衣櫥 | PASS | Ben 資料不變=True；外來衣櫥 2 件、ID 全部重新產生=True、膠囊與圖片引用正確=True、縮圖載入=[2, True]；完成畫面：衣櫥 1 個 寫入衣物 2 件 寫入膠囊 1 個 寫入穿搭 0 套 寫入穿著紀錄 0 筆 寫入願望清單 0 筆 寫入圖片 7 張 重新產生 ID（避免覆蓋其他衣櫥） 10 筆 |
| N11b | 匯入與本機 ID 衝突（覆蓋）：只取代目標衣櫥 | PASS | Ben 不變=True、Alice 不變=True、外來衣櫥 2 件、孤立圖片 0 |
| N12 | v0.1 正常備份仍可匯入（含完整驗證） | PASS | v0.1 備份（App 0.1.0）預覽顯示「完整性檢查已通過」=True；匯入 2 個衣櫥、26 件衣物 |
| N13a | 覆蓋前備份分享失敗：不宣稱成功、不可繼續覆蓋 | PASS | 未保存前「繼續覆蓋」停用=True；只勾確認仍停用=True；分享失敗訊息「分享失敗：模擬分享失敗。請改用「下載 ZIP」。」後仍停用=True；取消後資料庫不變=True |
| N13b | 覆蓋前備份無法建立：暫停覆蓋並明確提示 | PASS | 訊息「覆蓋前的安全備份沒有成功建立，覆蓋已暫停，現有資料未變更。  原因：模擬儲存空間不足  建議先取消，確認儲存空間後再試一次。」；取消後資料庫不變=True |
| N13c | 覆蓋前備份可確實取得、確認後才覆蓋 | PASS | 下載後未勾確認仍停用=True；下載檔 KASANE-before-import-Alice-20261202-0946.zip 為有效備份且含覆蓋前資料=True；覆蓋後已還原=True |
| N14a | 非 HTTPS 無法計算 SHA-256：明確顯示限制、需同意才匯入 | PASS | isSecureContext/crypto.subtle=[False, False]；提示「僅完成部分驗證 此連線不是 HTTPS 或 localhost，瀏覽器無法計算 SHA-256 檢查碼。已完成結構、數量、大小、引用與圖片解碼檢查，但無法確認檔…」；未宣稱完整驗證=True；未勾同意不匯入=True；同意後匯入 26 件 |
| N14b | 非 HTTPS 下竄改仍可由大小檢查擋下；匯出標示未記錄檢查碼 | PASS | 竄改備份=error；非 HTTPS 匯出 checksums=none |
| N14c | 未記錄檢查碼的備份在 HTTPS 環境：標示僅部分驗證 | PASS | 僅完成部分驗證 此備份建立時沒有記錄 SHA-256 檢查碼（可能是在非 HTTPS 環境匯出）。已完成結構、數量、大小、引用與圖片解碼檢查，但無法確認檔案內容未被更動。 我了解此備份未經 SHA-2 |
| N15 | v0.1 本機衣櫥升級至目前版本（Phase 5.1）：資料完整保留 | PASS | IndexedDB 版本 1→1（未重建）；衣櫥／衣物／圖片／膠囊逐筆一致=True；頁尾「KASANE. / PHASE 2 · v0.1 · 本機資料」→「KASANE. / PHASE 5.1 · 本機資料」；快取=['kasane-wardrobe-shell-0.5.2']；縮圖 [1, True]；升級後可新增；貼身衣物／居家服分析預設保留 |
| N15b | 升級後匯入 v0.1 現場產生的備份（合併） | PASS | 完整驗證=True；合併後件數不變=True；衣櫥 2 個 寫入衣物 0 件 寫入膠囊 0 個 寫入穿搭 0 套 寫入穿著紀錄 0 筆 寫入願望清單 0 筆 寫入圖片 0 張 保留本機較新資料 7 筆 |

## 回歸測試預期的更新

### Phase 5 開放天氣與今日穿搭所致

- e2e_p4 **Q01**：首頁原本檢查「天氣 · 尚未開放」；現在改為檢查未設定城市時顯示「選擇城市」且頁面上沒有任何溫度。
- e2e_p4 **Q12**：備份格式由「等於 v3」改為「≥ v3」（Phase 5 匯出 v4，願望清單內容檢查不變）。
- e2e_p4 **Q19**、e2e_p3 **P20b**：版本標籤接受 PHASE 5。
- e2e_test **T17**：不再要求頁面出現「尚未開放」（天氣占位已被真實天氣卡取代）；示意字串檢查不變。

### Phase 4 開放真實數字所致（沿用）

- e2e_p3 **P17**：備份格式由「等於 v2」改為「≥ v2」。
- e2e_p3 **P24**：首頁顯示真實的「有效穿搭」；改為檢查各處數字一致且沒有示意字串。
- e2e_test **T17**：移除「14 套」「18 套」等數字型示意字串（現在可能是真實計數）。

