// KASANE. Phase 5 — Settings sections: AI models (status, clear cache) and weather data.
// Clearing models removes only the separate model cache; wardrobe data and photos are untouched.
import { esc, toast } from './util.js';
import { ASSETS, FEATURES, fmtMB } from './ai/manifest.js';
import { cachedKeys, clearModels, aiSupport } from './ai/store.js';
import { clearWeatherCache } from './weather/weather.js';
import { S } from './state.js';
import { toTW } from './zhtw.js';

export function aiSettingsHtml() {
  const sup = aiSupport();
  const loc = S.profile && S.profile.settings.weather && S.profile.settings.weather.location;
  return `<section class="sset" id="set-ai"><span class="eyebrow">AI models</span><h3>本機 AI 模型</h3>
      <p class="muted">自動去背（衣物照片編輯）與靈感照片分析在這台裝置執行，照片不會上傳。模型只在第一次使用時經你同意後下載，存放在獨立快取，不包含在衣櫥備份中。</p>
      <ul class="plain" id="ai-status">${Object.entries(ASSETS).map(([k, a]) => `<li data-asset-key="${k}">${esc(a.name)} · ${fmtMB(a.bytes)} · ${esc(a.license)} · <span class="muted">檢查中…</span></li>`).join('')}</ul>
      <p class="hint">執行環境：WebAssembly ${sup.wasm ? '可用' : '不可用'} · Web Worker ${sup.worker ? '可用' : '不可用'} · WebGPU ${sup.webgpu ? '瀏覽器有提供，但本版不使用（固定使用 WASM）' : '未提供（不需要）'}</p>
      <button type="button" class="danger-outline" data-act="aiclear">清除已下載的模型</button></section>
    <section class="sset"><span class="eyebrow">Weather</span><h3>天氣資料</h3>
      <p class="muted">${loc ? `目前城市：${esc(toTW(loc.name))}（${loc.latitude}, ${loc.longitude}）` : '尚未設定城市'} · 資料來源 Open-Meteo（免費非商業使用，資料採 CC BY 4.0）。天氣暫存只在這台瀏覽器，不在衣櫥資料庫中。</p>
      <button type="button" data-act="wxclear">清除天氣暫存</button></section>`;
}
export async function bindAiSettings(root) {
  const el = root.querySelector('#ai-status'); if (!el) return;
  let have = new Set();
  try { have = await cachedKeys(); } catch (_) { /* no cache support */ }
  for (const li of el.querySelectorAll('li')) { const s = li.querySelector('.muted'); if (s) s.textContent = have.has(li.dataset.assetKey) ? '已下載' : '未下載'; }
}
export const aiSettingsActions = {
  aiclear: async (t, e, h) => { await clearModels(); toast('已清除模型快取；衣物與照片不受影響'); bindAiSettings(h.el); },
  wxclear: () => { clearWeatherCache(); toast('已清除天氣暫存'); },
};
void FEATURES;
