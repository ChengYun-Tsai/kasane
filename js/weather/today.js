// KASANE. Phase 5 — weather → outfit conditions, and a filter/ranking layer on top of the Phase 4 engine.
// The engine's scoring, weights and thresholds are untouched: this layer only chooses the season option,
// removes clearly unsuitable results and adds reasons / cautions. Pure functions (tested in Node).

// Negative / limiting statements are removed first, so「不防水」never counts as「防水」.
const RAIN_NEG = [
  /(?:不|非|無|沒有|没有|未|不能|不可|不會|並非|并非|不具|不具備|不太|不怎麼)\s*(?:防水|防潑水|防泼水|潑水|泼水|耐水|抗水)/gi,
  /(?:防水|防潑水|潑水)\s*(?:性)?\s*(?:差|不佳|不好|有限|很弱|失效|已失效|功能已失效)/gi,
  /(?:雨天|下雨|雨中|淋雨|雨季)\s*(?:時)?\s*(?:不可|不能|不宜|不適合|不建議|避免|勿|別|不要|禁止)\s*(?:穿|著|穿著|使用|淋|碰水)?/gi,
  /(?:不可|不能|不宜|勿|避免|不要|別)\s*(?:淋雨|碰水|沾水|泡水|雨天穿|在雨天|雨中穿)/gi,
  /(?:怕水|遇水|碰水會|沾水會|易吸水)/gi,
  /\b(?:not|non|isn'?t|is\s+not|never)[\s-]*(?:water[\s-]*proof|water[\s-]*resistant|water[\s-]*repellent|rain[\s-]*proof)\b/gi,
  /\b(?:no|without)\s+(?:water[\s-]*proofing|water[\s-]*proof|water[\s-]*resistance)\b/gi,
  /\b(?:avoid|do\s+not\s+wear\s+in|not\s+for)\s+(?:the\s+)?rain\b/gi,
];
const RAIN_POS = /防水|防潑水|防泼水|潑水|泼水|雨靴|雨鞋|雨衣|雨天(?:可|適合|適用|也能|也可|用)|適合雨天|適用雨天|晴雨兩用|gore[\s-]*tex|water[\s-]*proof|water[\s-]*resistant|water[\s-]*repellent|rain[\s-]*proof|rain\s*boots?/i;
/**
 * Rain information written by the user (material, name, notes, style tags) → 'yes' | 'no' | 'conflict' | 'unknown'.
 * Only an explicit, uncontradicted positive statement is 'yes'; nothing is inferred from appearance.
 */
export function rainInfo(g) {
  if (!g) return 'unknown';
  let pos = false; let neg = false;
  for (const v of [g.material, g.name, g.notes, ...(g.styleTags || [])]) {
    if (typeof v !== 'string' || !v) continue;
    let rest = v;
    for (const re of RAIN_NEG) { re.lastIndex = 0; if (re.test(rest)) { neg = true; re.lastIndex = 0; rest = rest.replace(re, ' '); } }
    if (RAIN_POS.test(rest)) pos = true;
  }
  return pos && neg ? 'conflict' : pos ? 'yes' : neg ? 'no' : 'unknown';
}
/** Only explicit, uncontradicted information counts as rain-ready. */
export function rainReady(g) { return rainInfo(g) === 'yes'; }

/**
 * w: { tmax, tmin, precipProb, rainCode } (from Open-Meteo or set by hand). month: 0–11.
 * Season choice by the daytime high first; mild days use the calendar half of the year (春 Feb–Jul, 秋 Aug–Jan).
 * Daytime cold (cold) and cold mornings/evenings (coolEdges / coldEdges, from the low) are separate:
 * a 22°C / 5°C day is not a cold day, but needs something warm for the early and late hours.
 */
export function conditionsFromWeather(w, month) {
  const { tmax, tmin } = w;
  let season;
  if (tmax >= 27) season = '夏';
  else if (tmax <= 15) season = '冬';
  else season = month >= 1 && month <= 6 ? '春' : '秋';
  const swing = Math.round((tmax - tmin) * 10) / 10;
  const rain = (w.precipProb !== null && w.precipProb !== undefined && w.precipProb >= 50) || !!w.rainCode;
  const cold = tmax <= 14;
  return { season, tmax, tmin, swing, rain, hot: tmax >= 28, cold, coolEdges: !cold && tmin <= 12, coldEdges: !cold && tmin <= 8, bigSwing: swing >= 8 };
}

/**
 * Filter + annotate engine recommendations. items: materialised engine results (slots + reasons…).
 * gm: Map id → garment. Returns { items, removed, notes } — items keep the engine's order, with weather
 * reasons/cautions appended; rain-ready shoes move up when it rains.
 */
export function applyWeather(items, gm, cond) {
  const out = []; const removed = []; const notes = [];
  const base = (x) => [x.slots.top, x.slots.bottom, x.slots.onepiece, x.slots.shoes].filter(Boolean).map((id) => gm.get(id)).filter(Boolean);
  let anyRainShoes = false;
  for (const g of gm.values()) if (g.category === 'shoes' && g.status === 'active' && rainReady(g)) anyRainShoes = true;
  for (const x of items) {
    const pieces = base(x);
    const reasons = []; const cautions = [];
    const thick = pieces.filter((g) => g.thickness === '厚');
    const thin = pieces.filter((g) => g.thickness === '輕薄');
    const unknownThick = pieces.filter((g) => g.category !== 'shoes' && !g.thickness);
    if (cond.hot && thick.length) { removed.push({ sig: x.sig, reason: `氣溫 ${cond.tmax}°C，含厚重單品` }); continue; }
    if (cond.cold && thin.length && !x.suggestOuter && !x.slots.outer) { removed.push({ sig: x.sig, reason: `最高 ${cond.tmax}°C，含輕薄單品且沒有可搭配的外套` }); continue; }
    reasons.push(`依今日 ${cond.tmin}–${cond.tmax}°C 選擇「${cond.season}」季單品`);
    if (cond.bigSwing) {
      const o = x.slots.outer || x.suggestOuter;
      if (o) reasons.push(`早晚溫差 ${cond.swing}°C，建議帶上「${(gm.get(o) || {}).name || '外套'}」方便穿脫`);
      else cautions.push(`早晚溫差 ${cond.swing}°C，但衣櫥中沒有和這套相容的外套`);
    }
    if (cond.cold && (x.slots.outer || x.suggestOuter)) reasons.push('天冷，建議加上外套');
    let warmBoost = 0;
    if (cond.coolEdges) {
      // cold mornings/evenings: never removes a look that suits the daytime — only advice, based on known data
      const o = x.slots.outer || x.suggestOuter;
      const knownWarm = pieces.some((g) => g.thickness === '厚');
      if (o) { if (!cond.bigSwing) reasons.push(`早晚約 ${cond.tmin}°C，建議帶上「${(gm.get(o) || {}).name || '外套'}」`); else if (cond.coldEdges) reasons.push(`早晚只有 ${cond.tmin}°C，出門早或晚歸請穿上外套`); warmBoost = 1; }
      else if (knownWarm) reasons.push(`早晚約 ${cond.tmin}°C，這套有標示為厚的單品`);
      else cautions.push(cond.coldEdges ? `早晚只有 ${cond.tmin}°C，這套沒有可搭配的外套；若早出晚歸請另外準備保暖衣物` : `早晚約 ${cond.tmin}°C 偏涼，這套沒有可搭配的外套`);
    }
    let rainBoost = 0;
    if (cond.rain) {
      const sh = gm.get(x.slots.shoes);
      const info = rainInfo(sh);
      if (info === 'yes') { reasons.push(`下雨機率高，「${sh.name || '鞋子'}」有標示防水／雨天資訊`); rainBoost = 1; }
      else if (info === 'no') cautions.push(`下雨機率高，「${(sh && sh.name) || '鞋子'}」標示為不防水或不適合雨天`);
      else if (info === 'conflict') cautions.push(`下雨機率高，「${(sh && sh.name) || '鞋子'}」的防水資訊互相矛盾，請自行確認`);
      else cautions.push(anyRainShoes ? '下雨機率高，這套的鞋子沒有標示防水' : '下雨機率高；衣櫥中沒有標示防水的鞋子，請自行判斷（不從外觀推測防水性）');
    }
    if (unknownThick.length) cautions.push(`${unknownThick.length} 件單品未填厚薄，保暖程度無法判斷`);
    out.push({ ...x, weatherReasons: reasons, weatherCautions: cautions, rainBoost, warmBoost });
  }
  out.sort((a, b) => b.rainBoost - a.rainBoost || b.warmBoost - a.warmBoost); // stable: keeps engine order otherwise
  if (!out.length && items.length) notes.push('引擎推薦的穿搭都不適合今天的氣溫（例如太厚或太薄）');
  return { items: out, removed, notes };
}
