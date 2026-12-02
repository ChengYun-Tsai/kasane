# 第三方元件授權

## fflate 0.8.2

- 用途：瀏覽器本機 ZIP 壓縮與解壓縮（備份／還原）
- 版本：0.8.2（固定版本，檔案 `js/vendor/fflate-0.8.2.esm.js`，取自 npm 套件 `fflate@0.8.2` 的 `esm/browser.js`，未修改）
- 來源：https://github.com/101arrowz/fflate
- 授權：MIT License（全文見 `js/vendor/fflate-0.8.2.LICENSE`）

```
MIT License

Copyright (c) 2023 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ONNX Runtime Web 1.20.1（Phase 5）

- 用途：在瀏覽器本機（Web Worker、WebAssembly）執行去背與分類模型
- 檔案：`vendor/onnxruntime-web-1.20.1/`（`ort.wasm.min.mjs`、`ort-wasm-simd-threaded.mjs`、`ort-wasm-simd-threaded.wasm`），取自 npm `onnxruntime-web@1.20.1` 的 `dist/`，未修改；npm integrity 見同資料夾 `SOURCE.txt`
- 來源：https://github.com/microsoft/onnxruntime
- 授權：MIT License（全文見 `vendor/onnxruntime-web-1.20.1/LICENSE`），Copyright (c) Microsoft Corporation

## U²-Netp 去背模型（Phase 5）

- 檔案：`models/u2netp.onnx`（4,574,861 B，SHA-256 `309c8469…c76f4ddd8`）
- 來源：U-2-Net（Xuebin Qin、Zichen Zhang、Chenyang Huang、Masood Dehghan、Osmar R. Zaiane、Martin Jagersand），https://github.com/xuebinqin/U-2-Net；ONNX 檔取自 rembg `v0.0.0` release（https://github.com/danielgatis/rembg）
- 授權：Apache License 2.0（全文見 `models/LICENSE-U2Net-Apache-2.0.txt`）

## MobileNetV2（ONNX Model Zoo，Phase 5）

- 檔案：`models/mobilenetv2-12.onnx`（13,964,571 B，SHA-256 `c0c3f76d…de0432ad5`）
- 來源：https://github.com/onnx/models（validated/vision/classification/mobilenet）
- 授權：Apache License 2.0（全文見 `models/LICENSE-onnx-models-Apache-2.0.txt`）

## OpenCC 字詞資料（Phase 5.1）

- 用途：把城市搜尋服務回傳的簡體中文地名轉為臺灣繁體中文（`js/zhtw.js`）；App 本身的文字不經轉換
- 檔案：`js/vendor/opencc-data/`（`STCharacters.js`、`TWVariants.js`、`TWPhrases.js`），取自 npm `opencc-js@1.4.2` 的 `dist/esm-lib/dict/`，未修改；來源說明見同資料夾 `SOURCE.txt`
- 來源：https://github.com/nk2028/opencc-js 、資料 https://github.com/nk2028/opencc-data （源自 OpenCC https://github.com/BYVoid/OpenCC）
- 授權：Apache License 2.0（全文見 `js/vendor/opencc-data/LICENSE-Apache-2.0.txt`）

## Open-Meteo 天氣資料（Phase 5，外部服務）

- 用途：使用者選擇城市後，查詢今日天氣與城市名稱（`api.open-meteo.com`、`geocoding-api.open-meteo.com`）
- 條件：免費、非商業使用、不需 API 金鑰；每日少於 10,000 次請求（App 以 30 分鐘快取、手動更新至少間隔 2 分鐘）
- 資料授權：CC BY 4.0，畫面顯示「資料來源：Open-Meteo」；https://open-meteo.com/en/terms
- 只送出城市名稱或四捨五入到小數兩位的座標；不送 Cookie、帳號或照片

## 測試照片（不隨 App 執行）

- `tests/ai_images/`：40 張取自 alexeygrigorev/clothing-dataset-small，CC0 1.0（`tests/ai_images/LICENSE-CC0.txt`）；只用於自動化測試

App 執行時只從自己的網站載入程式碼、字型與模型；唯一的外部連線是使用者主動使用的天氣查詢與商品網址匯入。
