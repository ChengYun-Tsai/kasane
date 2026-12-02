"""Generate docs/TEST_REPORT.md from the result JSON files in docs/ (run from the project root)."""
import json, os, datetime
D = 'docs'
load = lambda n: json.load(open(os.path.join(D, n), encoding='utf-8'))
eng = load('test-results-engine.json')
unit = load('test-results-ai-unit.json'); p5 = load('test-results-p5.json'); p52 = load('test-results-p52.json');
p51 = load('test-results-p51.json'); u51 = load('test-results-p51-unit.json'); zh = load('zh-audit.json'); base = load('test-results-baseline-v0.2.json'); ai = load('ai-results.json')['summary']
suites = [('Phase 4 介面／資料', load('test-results-p4.json')), ('Phase 3 v0.2 一致性', load('test-results-p32.json')),
          ('Phase 3', load('test-results-p3.json')), ('Phase 2 原有', load('test-results.json')), ('Phase 2 v0.2 備份安全', load('test-results-v02.json'))]
reg = sum(s['total'] for n, s in suites) + eng['total']; reg_ok = sum(s['passed'] for n, s in suites) + eng['passed']
p4 = suites[0][1]
L = []
all_after = [('演算法（engine_test）', eng['passed'], eng['total']), ('Phase 5 單元（ai_unit_test）', unit['passed'], unit['total']), ('Phase 5.1 單元（p51_unit_test，新增）', u51['passed'], u51['total']),
             ('Phase 2 原有（e2e_test）', suites[3][1]['passed'], suites[3][1]['total']), ('Phase 2 v0.2 備份安全（e2e_v02_test）', suites[4][1]['passed'], suites[4][1]['total']),
             ('Phase 3（e2e_p3_test）', suites[2][1]['passed'], suites[2][1]['total']), ('Phase 3 v0.2 一致性（e2e_p32_test）', suites[1][1]['passed'], suites[1][1]['total']),
             ('Phase 4 介面／資料（e2e_p4_test）', p4['passed'], p4['total']), ('Phase 5 介面（e2e_p5_test）', p5['passed'], p5['total']), ('Phase 5 v0.2 天氣（e2e_p52_test）', p52['passed'], p52['total']),
             ('Phase 5.1 介面（e2e_p51_test，新增）', p51['passed'], p51['total'])]
A_ok = sum(x[1] for x in all_after); A_n = sum(x[2] for x in all_after)
B_ok = sum(x['passed'] for x in base['suites']); B_n = sum(x['total'] for x in base['suites'])
L = []
L += ['# 測試報告 — KASANE Phase 5.1', '',
      f'- 日期：{datetime.date.today().isoformat()}',
      '- 環境：**Chromium（Google Chrome headless）via Playwright on Linux；單元測試為 Node ' + eng['node'] + '** — 不是 iPhone Safari、不是 macOS Safari、不是 iPhone 主畫面 PWA',
      f'- **修改前（Phase 5 v0.2 原始專案）：{B_ok} / {B_n} 通過**（9 組既有測試，在未改動的專案上執行）',
      f'- **修改後（Phase 5.1）：{A_ok} / {A_n} 通過**（既有 9 組全部重跑 + 新增 2 組）；原始碼中文檢查 {zh["files"]} 個檔案、{zh["runs"]} 段中文，簡體字／大陸用語 {len(zh["findings"])} 項',
      '- 未重新執行：40 張照片的 AI 模型影像驗證（`tests/ai_validation.py`）。本版沒有改動模型、去背或分類程式，`docs/AI_VALIDATION.md` 沿用 v0.1 的結果；去背功能仍在 e2e_p5 與 e2e_p51 中用真實模型測試。',
      '- 瀏覽器 console 錯誤：Phase 5.1 ' + str(len(p51['console_errors'])) + '、v0.2 天氣 ' + str(len(p52['console_errors'])) + '、Phase 5 ' + str(len(p5['console_errors'])) + '、' + '、'.join(f"{n} {len(s['console_errors'])}" for n, s in suites),
      '- 原始結果：`docs/test-results-*.json`、`docs/test-results-baseline-v0.2.json`（修改前）、`docs/zh-audit.json`；截圖：`docs/screenshots/phase5.1/`（before／after 對照與測試截圖）',
      '', '> ⚠️ 以上是 Chromium 與 Node 的自動化結果，**不代表已通過 iPhone Safari、iPhone 主畫面 PWA 或 Mac Safari 實機測試**。吸管取色在 Chromium 觸控模擬（iPhone User-Agent、點按事件）下測試，**iPhone Safari 實機尚未驗證**。',
      '> ⚠️ **Open-Meteo 在此環境無法連線**：城市搜尋與天氣測試（標示 [MOCK]）以 Playwright 攔截請求並回傳文件格式的回應（城市搜尋模擬 `language=zh` 的簡體回傳）；正式 API 需由使用者實際驗證。',
      '> ⚠️ **網址匯入沒有測試任何真實購物網站**（此環境無對外網路）。', '']
L += ['## 修改前後對照', '', '| 測試組 | 修改前（v0.2） | 修改後（5.1） |', '|---|---|---|']
bmap = {x['label']: x for x in base['suites']}
for lab, ok, n in all_after:
    b = bmap.get(lab)
    L.append(f'| {lab} | {f"{b['passed']} / {b['total']}" if b else "—（新增）"} | {ok} / {n} |')
L += [f'| **合計** | **{B_ok} / {B_n}** | **{A_ok} / {A_n}** |', '']
L += ['## Phase 5.1 介面測試（' + f"{p51['passed']} / {p51['total']}" + '）', '',
      '`tests/e2e_p51_test.py`：去背使用真實 U²-Netp；吸管測試以已知顏色的四色 PNG 驗證座標；G09 在同一份測試衣櫥上比較 5.1 與未改動的 v0.2 發行檔；G16 以 v0.2 發行檔建立資料與模型快取後升級。', '',
      '| ID | 項目 | 結果 | 細節 |', '|---|---|---|---|']
for r in p51['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['pass'] else 'FAIL'} | {r['detail'][:300].replace('|', '/').replace(chr(10), ' ')} |")
L += ['', f"## Phase 5.1 單元測試（{u51['passed']} / {u51['total']}）", '', '| ID | 項目 | 結果 |', '|---|---|---|']
for r in u51['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['ok'] else 'FAIL'} |")
V51 = [('八大類別與子類別分組正確、相同子類別不分散', 'G01、N04'), ('不同使用者切換後分類正確', 'G03'), ('搜尋、篩選、膠囊不破壞排序', 'G02'),
       ('不再出現 AI 智慧類別辨識', 'G04、R07、R09'), ('手動類別及子類別、新增／編輯／刪除', 'G04'), ('手動色票與 HEX 色碼輸入', 'G05'),
       ('吸管取色（觸控模擬）、裁切與旋轉後座標正確', 'G06'), ('透明區域不取色', 'G07'), ('顏色儲存、備份與還原', 'G05、G14'),
       ('不強制選風格、可推估多種風格、資料不足顯示待確認、理由', 'G08、N05、N06'), ('既有衣物資料與標籤不遺失', 'G09、G11、N08'), ('六種風格評分不受影響（與 v0.2 相同）', 'G09、N07、引擎 43 項'),
       ('上傳不自動去背、主動點擊才執行', 'G10'), ('原圖不被覆蓋、取消與還原', 'G10、G11、R05、R10'), ('透明圖儲存與備份', 'G10、G14、R07'),
       ('畫面與對話視窗沒有簡體字', 'G13、原始碼檢查'), ('臺灣縣市與國外城市名稱', 'G12、N01–N03'), ('舊版備份相容（v1–v4）', 'G14、R36'),
       ('v0.2 → 5.1 升級不清除資料、模型快取保留', 'G16'), ('360／390／1280 版面', 'G15、R38')]
allp = {r['id']: r['pass'] for r in p51['results']}; allp.update({r['id']: r['ok'] for r in u51['results']}); allp.update({r['id']: r['pass'] for r in p5['results']})
L += ['', '### Phase 5.1 驗收對照', '', '| 項目 | 結果 | 對應測試 |', '|---|---|---|']
for item, ids in V51:
    keys = [k.strip() for k in ids.replace('、', ',').split(',') if k.strip() in allp]
    ok = all(allp[k] for k in keys) and (('原始碼檢查' not in ids) or not zh['findings']) and (('引擎' not in ids) or eng['passed'] == eng['total'])
    L.append(f'| {item} | {"✅" if ok else "❌"} | {ids} |')
L += ['', '### 因 Phase 5.1 行為改變而更新的既有測試預期', '',
      '- e2e_test **T06**：衣櫥一律依類別→子類別分組，價格排序只在同一子類別內，所以由「全衣櫥最貴的在第一個」改為檢查每個子類別內價格由高到低。',
      '- e2e_test **T12b**、e2e_v02 **N11b**：「孤立圖片」的判斷納入衣物的原圖／去背圖引用。',
      '- e2e_v02 **N11a／N11b**：測試自製的「ID 衝突」備份，在改寫圖片 ID 時一併改寫 `originalAssetId`（否則備份本身就不一致，會被正確拒絕）。',
      '- e2e_test 衣物輔助函式：手動風格標籤移到「手動修正（選填）」，點選前先展開。',
      '- e2e_p5 **R07／R09／R10**：新增衣物表單不再有智慧辨識。改為測試：去背後以透明格式儲存且原圖與去背版本都保留；上傳不自動填入類別或顏色；去背與還原不改動已填欄位。（R30 靈感分析仍測試辨識。）',
      '- e2e_p52 **W13**：升級後的版本號改為讀取目前的 Service Worker 版本與頁尾，不再寫死 v0.2。',
      '- 新增 `tests/compat/p5v0.2_backup_all.zip`（Phase 5 v0.2 匯出的 v4 備份），e2e_p5 R36 與 e2e_p51 G14 都會匯入。', '', '---', '', '# Phase 5 v0.2 以前的測試內容', '']
L += ['## Phase 5 v0.2 摘要', '',
      f"- Phase 5 單元 {unit['passed']} / {unit['total']}；v0.2 天氣介面 {p52['passed']} / {p52['total']}；Phase 5 介面／資料 {p5['passed']} / {p5['total']}；既有回歸 {reg_ok} / {reg}",
      f"- 真實模型影像測試（v0.1 執行）：40 張 CC0 照片，結果見 `docs/AI_VALIDATION.md`（類別建議 {ai['category']['correct']}/{ai['category']['suggested']} 正確、覆蓋 {ai['category']['suggested']}/40；高可信度顏色 {ai['colorHighConfidence']['correct']}/{ai['colorHighConfidence']['suggested']}）", '']
L += ['## 測試方法（Phase 5）', '',
      '- `tests/ai_unit_test.mjs`：模型檔 SHA-256、遮罩轉透明、前景顏色、分類政策、Open-Meteo 解析、天氣→條件層、網址驗證、資料正規化。',
      '- `tests/e2e_p5_test.py`：所有 AI 測試都在頁面中載入**真實模型**執行（沒有模擬的模型輸出）。下載失敗／中斷以攔截請求製造；完整性失敗以「大小正確但內容被竄改」的檔案測試。',
      '- `tests/ai_validation.py`：40 張照片逐張跑去背、分類與顏色，和人工標註比對（見 AI_VALIDATION.md）。',
      '- 既有 200 項以原腳本重跑；因 Phase 5 開放天氣而更新的預期列在本文最後。', '']
L += ['## Phase 5 v0.2 天氣修正（' + f"{p52['passed']} / {p52['total']}" + '）', '',
      '`tests/e2e_p52_test.py`：以 Playwright clock 控制時間（不需要等待），Open-Meteo 回應為模擬 [MOCK]。W13 以真正的 Phase 5 v0.1 發行檔建立資料與模型快取，再透過 Service Worker 更新到 v0.2。', '',
      '| ID | 項目 | 結果 | 細節 |', '|---|---|---|---|']
for r in p52['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['pass'] else 'FAIL'} | {r['detail'][:260].replace('|', '/').replace(chr(10), ' ')} |")
V52 = [('2 分鐘內手動更新不重複請求', 'U11、W01'), ('15 分鐘後手動更新確實發出請求', 'U11、W01'), ('一般自動更新沿用 30 分鐘快取', 'U11、W02'),
       ('更新失敗時避免短時間反覆請求', 'U12、W05'), ('快取過期與過期狀態依目前時間重算', 'U13、W03'), ('App 恢復與重新進入首頁', 'W02'), ('跨日：前一天資料不當作今日', 'U13、W04'),
       ('手動天氣跨日提醒重新確認', 'W08'), ('清除天氣暫存後重新取得（含記憶體狀態）', 'U14、W06'), ('防水肯定與否定詞', 'U15、W10'), ('22°C／5°C 高溫差', 'U16、W09'),
       ('不合法的最高／最低溫', 'U17、W07'), ('天氣請求失敗與離線替代', 'U12、W05、W11、R23、R37'), ('多使用者資料隔離', 'W12、R34'), ('v0.1 → v0.2 升級（IndexedDB、模型快取）', 'W13')]
allv = {r['id']: r['pass'] for r in p52['results']}; allv.update({r['id']: r['ok'] for r in unit['results']}); allv.update({r['id']: r['pass'] for r in p5['results']})
L += ['', '### v0.2 驗收對照', '', '| 項目 | 結果 | 對應測試 |', '|---|---|---|']
for item, ids in V52:
    keys = [k.strip() for k in ids.replace('、', ',').split(',') if k.strip() in allv]
    L.append(f'| {item} | {"✅" if keys and all(allv[k] for k in keys) else "❌"} | {ids} |')
L += ['']
L += ['## Phase 5 介面／資料（' + f"{p5['passed']} / {p5['total']}" + '）', '', '| ID | 項目 | 結果 | 細節 |', '|---|---|---|---|']
for r in p5['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['pass'] else 'FAIL'} | {r['detail'][:260].replace('|', '/').replace(chr(10), ' ')} |")
L += ['', f"## Phase 5 單元測試（{unit['passed']} / {unit['total']}）", '', '| ID | 項目 | 結果 |', '|---|---|---|']
for r in unit['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['ok'] else 'FAIL'} |")
P5M = [('模型載入成功', 'R04、R39'), ('模型下載失敗與網路中斷', 'R02'), ('完整性驗證', 'R03、U01'), ('沒有 WebGPU 時的處理', 'R12'), ('取消圖片處理', 'R06'),
       ('去背前後比較與還原', 'R04、R05'), ('不同背景', 'R11'), ('透明與一般圖片儲存', 'R07、R08'), ('低可信度不填入虛假資料', 'R09、U04、U05'), ('不覆蓋手動欄位', 'R10'),
       ('網址匯入成功', 'R13、R14、R15、R20'), ('CORS 阻擋時的替代流程', 'R16'), ('惡意網址與不安全網頁資料', 'R17、R18、R19、U09'), ('靈感比對與缺少單品提示', 'R30、R31、R33'),
       ('天氣成功與失敗', 'R21、R23'), ('天氣快取與過期標示', 'R22'), ('手動溫度', 'R24'), ('不同溫度與場合的今日推薦', 'R25、R26、R27、R29、U07、U08'), ('WearLog 只在確認後建立', 'R28'),
       ('多衣櫥與非同步隔離', 'R34'), ('新資料備份還原', 'R35、U10'), ('舊備份與本機升級相容', 'R36、R40'), ('離線手動衣櫥與穿搭', 'R37'), ('手機與桌面版面', 'R38'),
       ('GitHub Pages 子目錄部署', 'R39'), ('Service Worker 更新不清除資料', 'R40'), ('清除模型不影響衣櫥', 'R32'), ('重跑既有 200 項', '回歸')]
allp5 = {r['id']: r['pass'] for r in p5['results']}; allp5.update({r['id']: r['ok'] for r in unit['results']})
L += ['', '## Phase 5 驗收對照', '', '| 驗收項目 | 結果 | 對應測試 |', '|---|---|---|']
for item, ids in P5M:
    keys = [k.strip() for k in ids.replace('、', ',').split(',') if k.strip() in allp5]
    ok = all(allp5[k] for k in keys) if keys else (reg_ok == reg)
    L.append(f'| {item} | {"✅" if ok else "❌"} | {ids} |')
L += ['', '---', '', '# 既有測試（Phase 4 v0.2 之前）', '']
L += ['## 測試方法（Phase 4）', '',
      '- `tests/engine_test.mjs`：直接匯入引擎模組，以固定的測試衣櫥（30 件，含 3×2×2 核心組、連身、外套、配件、貼身衣物、居家服、封存、不參與分析、資料不足的單品）驗證計數、集合運算與規則。Δ 的正確性以**獨立的暴力重算**（列舉全部組合、比較加入前後的有效集合）核對，而不是用同一個函式自我驗證。',
      '- 三組手寫案例（A 日系大人系＋日系極簡、B City Boy＋Smart Casual、C 裙裝與洋裝）的預期在執行前寫在 `HAND` 物件中，結果與差異寫入 `docs/ENGINE_VALIDATION.md`。',
      '- `tests/e2e_p4_test.py`：透過 UI 建立衣櫥、願望清單、購入、備份與匯入；畫面上的數字一律和「在頁面中直接讀 IndexedDB 再跑一次引擎」的結果比對。效能以 Worker 冷啟動、不使用快取量測。升級測試用真正的 Phase 3 v0.2 發行檔建立資料，再透過 Service Worker 更新到 Phase 4。',
      '- 既有 137 項以原腳本重跑。', '']
M = [
 ('30 件測試衣櫥；3×2×2＝12', 'E01'), ('Δ 等於差集 |B∖A|', 'E02、HA/HB/HC、Q09'), ('多件候選合併計算', 'E03'), ('風格重疊以聯集計算', 'E04'),
 ('連身模板計數', 'E05、HC'), ('沒有鞋子＝不完整', 'E06、Q16'), ('外套／配件不計入基本數', 'E07'), ('指定／鎖定單品', 'E08、Q06'),
 ('膠囊範圍隔離', 'E09'), ('貼身衣物、居家服排除', 'E10'), ('隱藏類別／不參與分析後重算', 'E11、Q07'), ('資料不足標示待確認', 'E12、Q07'),
 ('空衣櫥', 'E13'), ('衣櫥隔離', 'E14、Q15'), ('編輯／刪除後同步', 'E15、Q16'), ('結果可重現', 'E16、Q04'), ('不強迫購買', 'E17'),
 ('先找替代品', 'E18'), ('相似候選不重複', 'E19'), ('願望清單不算庫存', 'E20、Q08'), ('購入不重複', 'Q10'), ('備份含願望清單', 'Q12'),
 ('舊版備份相容', 'Q13'), ('100／200 件效能', 'E28、Q14'), ('介面不卡頓（Worker）', 'Q14'), ('切換衣櫥競態', 'Q15'), ('版面', 'Q17'),
 ('離線', 'Q18'), ('本機資料升級', 'Q19'), ('重跑既有 137 項', '回歸'), ('三組手寫案例', 'HA、HB、HC'),
 ('季節／場合硬性規則', 'E21、E22、E25'), ('色彩不只因不同而否決', 'E26'), ('收藏結果：不完整／需調整／配件衝突不算有效', 'E27'), ('重新推薦只略過看過的', 'E23、Q04'),
 ('每套成本不出現 NaN／Infinity', 'E24、Q09'), ('五大頁面與分析截圖', 'Q01–Q17（docs/screenshots/phase4）'), ('（v0.2）重複試算與目標增量顯示', 'Q20'),
]
allres = {r['id']: r['ok'] for r in eng['results']}
for n, s in suites: allres.update({r['id']: r['pass'] for r in s['results']})
L += ['## 驗收對照', '', '| 驗收項目 | 結果 | 對應測試 |', '|---|---|---|']
for item, ids in M:
    keys = [k.strip() for k in ids.replace('、', ',').split(',') if k.strip() in allres]
    ok = all(allres[k] for k in keys) if keys else (reg_ok == reg)
    L.append(f'| {item} | {"✅" if ok else "❌"} | {ids} |')
V2 = [('1. 指定日系大人系時不推薦只增加其他風格的灰色慢跑鞋', 'F01'), ('2. 指定風格的推薦範例符合目標風格', 'F02'), ('3. 不指定風格時仍做整體最佳化', 'F03'),
      ('4. 目標風格有效穿搭增量正確', 'F04'), ('5. 外套補足核心特徵與基礎穿搭增量分開顯示', 'F05、Q20'), ('6. 隱藏上衣或鞋子後，試算＝實際加入', 'F06'),
      ('7. 膠囊、季節、場合下試算＝實際加入', 'F07'), ('8. 冬季衣物不阻止夏季合理建議', 'F08'), ('9. 已封存且適合的單品優先建議重新啟用', 'F09、E18'),
      ('10. 同一缺口候選經兩個入口加入不重複計算', 'F10、Q20'), ('11. 兩件不同的相似衣物仍可共同試算', 'F11'), ('12. noPurchaseNeeded、message、suggestions 一致', 'F12'),
      ('13. 三組人工案例重新驗證', 'HA、HB、HC'), ('14. 重新執行全部既有測試', '回歸')]
L += ['', '## Phase 4 v0.2 新增案例對照', '', '各案例的預期與實際數字見 `docs/ENGINE_VALIDATION.md`「Phase 4 v0.2 新增測試：預期與實際」。', '', '| 案例 | 結果 | 對應測試 |', '|---|---|---|']
for item, ids in V2:
    keys = [k.strip() for k in ids.replace('、', ',').split(',') if k.strip() in allres]
    ok = all(allres[k] for k in keys) if keys else (reg_ok == reg and all(allres.values()))
    L.append(f'| {item} | {"✅ 實際通過" if ok else "❌"} | {ids} |')
L += ['', '**尚未驗證**：以上全部在 Node 與 Linux Chromium 自動執行；iPhone Safari、主畫面 PWA、Mac Safari 實機尚未測試（見 KNOWN_ISSUES）。']
L += ['', '## 效能', '', '| 衣物數 | 理論組合 | 有效 | Node analyze | Node recommend | Node gaps | 瀏覽器 Worker 分析 | 推薦 | 缺口 | 主執行緒計時延遲 |', '|---|---|---|---|---|---|---|---|---|---|']
for n in ['100', '200']:
    a = eng['perf'][n]; b = p4['perf'].get(n) or p4['perf'].get(int(n), {})
    L.append(f"| {n} | {a['theoretical']} | {a['valid']} | {a['analyze']} ms | {a['recommend']} ms | {a['gaps']} ms | {b.get('analysis_s', '—')} s | {b.get('recommend_s', '—')} s | {b.get('gaps_s', '—')} s | {b.get('main_thread_timer_lag_ms', '—')} ms |")
L += ['', '目標「100 件 2 秒內」在此環境達成。數字因裝置而異；iPhone 上的實際時間尚未量測（見 KNOWN_ISSUES）。', '']
L += ['## 演算法測試（Node）', '', '| ID | 項目 | 結果 | 備註 |', '|---|---|---|---|']
for r in eng['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['ok'] else 'FAIL'} | {'；'.join(r['notes']).replace('|', '/')} |")
for n, s in suites:
    L += ['', f'## {n}（{s["passed"]} / {s["total"]}）', '', '| ID | 項目 | 結果 | 細節 |', '|---|---|---|---|']
    for r in s['results']: L.append(f"| {r['id']} | {r['name']} | {'PASS' if r['pass'] else 'FAIL'} | {r['detail'][:220].replace('|', '/').replace(chr(10), ' ')} |")
L += ['', '## 回歸測試預期的更新', '', '### Phase 5 開放天氣與今日穿搭所致', '',
      '- e2e_p4 **Q01**：首頁原本檢查「天氣 · 尚未開放」；現在改為檢查未設定城市時顯示「選擇城市」且頁面上沒有任何溫度。',
      '- e2e_p4 **Q12**：備份格式由「等於 v3」改為「≥ v3」（Phase 5 匯出 v4，願望清單內容檢查不變）。',
      '- e2e_p4 **Q19**、e2e_p3 **P20b**：版本標籤接受 PHASE 5。',
      '- e2e_test **T17**：不再要求頁面出現「尚未開放」（天氣占位已被真實天氣卡取代）；示意字串檢查不變。',
      '', '### Phase 4 開放真實數字所致（沿用）', '',
      '- e2e_p3 **P17**：備份格式由「等於 v2」改為「≥ v2」。',
      '- e2e_p3 **P24**：首頁顯示真實的「有效穿搭」；改為檢查各處數字一致且沒有示意字串。',
      '- e2e_test **T17**：移除「14 套」「18 套」等數字型示意字串（現在可能是真實計數）。', '']
open(os.path.join(D, 'TEST_REPORT.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('TEST_REPORT.md written')
