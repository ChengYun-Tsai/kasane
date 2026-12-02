// KASANE. — Taiwan Traditional Chinese for third-party text (city search results).
// Simplified → Traditional characters (OpenCC data, Apache-2.0, js/vendor/opencc-data), Taiwan variants and
// phrases, plus a small dictionary of Taiwan-usual place names. Used only for names returned by outside
// services; the App's own text is written in Taiwan Traditional Chinese directly.
import ST from './vendor/opencc-data/STCharacters.js';
import TWV from './vendor/opencc-data/TWVariants.js';
import TWP from './vendor/opencc-data/TWPhrases.js';

function parse(src) {
  const m = new Map();
  for (const entry of src.split('|')) {
    const parts = entry.split(' ');
    if (parts.length >= 2) m.set(parts[0], parts.slice(1));
  }
  return m;
}
let CHAR = null; let VAR = null; let PHRASE = null; let PHRASE_MAX = 1;

// Taiwan-usual names for places whose usual Taiwan name differs from a character-by-character conversion.
// Keys are Traditional (after character conversion).
export const PLACE_TW = {
  悉尼: '雪梨', 澳大利亞: '澳洲', 新西蘭: '紐西蘭', 意大利: '義大利', 迪拜: '杜拜', 阿布扎比: '阿布達比', 休斯敦: '休士頓',
  蒙特利爾: '蒙特婁', 珀斯: '伯斯', 布里斯班: '布里斯本', 堪培拉: '坎培拉', 惠靈頓: '威靈頓', 巴塞羅那: '巴塞隆納',
  佛羅倫薩: '佛羅倫斯', 那不勒斯: '拿坡里', 伊斯坦布爾: '伊斯坦堡', 聖地亞哥: '聖地牙哥', 宿務: '宿霧', 萬象: '永珍',
  老撾: '寮國', 朝鮮: '北韓', 印度尼西亞: '印尼', 文萊: '汶萊', 阿聯酋: '阿拉伯聯合大公國', 阿拉伯聯合酋長國: '阿拉伯聯合大公國',
  沙特阿拉伯: '沙烏地阿拉伯', 約翰內斯堡: '約翰尼斯堡', 內羅畢: '奈洛比', 馬爾代夫: '馬爾地夫', 扎幌: '札幌', 新澤西: '紐澤西',
  奧克蘭市: '奧克蘭', 舊金山市: '舊金山', 加利福尼亞: '加州', 加利福尼亞州: '加州', 夏威夷州: '夏威夷州', 基輔: '基輔',
  中華人民共和國: '中國', 大韓民國: '韓國', 朝鮮民主主義人民共和國: '北韓', 中華民國: '臺灣', 台灣: '臺灣', 台灣省: '臺灣省', 台北: '臺北', 台中: '臺中', 台南: '臺南', 台東: '臺東',
  德班: '德班', 墨西哥城: '墨西哥市', 肯尼亞: '肯亞', 坦桑尼亞: '坦尚尼亞', 尼日利亞: '奈及利亞', 加納: '迦納', 津巴布韋: '辛巴威',
  斯里蘭卡: '斯里蘭卡', 也門: '葉門', 卡塔爾: '卡達', 科威特: '科威特', 塞浦路斯: '賽普勒斯', 格魯吉亞: '喬治亞', 黑山: '蒙特內哥羅',
  克羅地亞: '克羅埃西亞', 斯洛文尼亞: '斯洛維尼亞', 波黑: '波士尼亞與赫塞哥維納', 危地馬拉: '瓜地馬拉', 哥斯達黎加: '哥斯大黎加',
  洪都拉斯: '宏都拉斯', 巴拿馬城: '巴拿馬市', 委內瑞拉: '委內瑞拉', 厄瓜多爾: '厄瓜多', 圭亞那: '蓋亞那', 毛里求斯: '模里西斯',
  索馬里: '索馬利亞', 盧旺達: '盧安達', 贊比亞: '尚比亞', 博茨瓦納: '波札那', 莫桑比克: '莫三比克', 馬達加斯加: '馬達加斯加',
  多米尼加: '多明尼加', 牙買加: '牙買加', 巴巴多斯: '巴貝多', 斐濟: '斐濟', 瑙魯: '諾魯', 圖瓦盧: '吐瓦魯', 基里巴斯: '吉里巴斯',
};

function ensure() {
  if (CHAR) return;
  CHAR = parse(ST); VAR = parse(TWV); PHRASE = parse(TWP);
  for (const [k, v] of Object.entries(PLACE_TW)) PHRASE.set(k, [v]);
  for (const k of PHRASE.keys()) PHRASE_MAX = Math.max(PHRASE_MAX, [...k].length);
}

/**
 * Convert one character. When a Simplified character maps to several Traditional ones and the character itself
 * is among them (e.g. 里, 后, 干, 台), it is kept: in proper nouns the original is usually right (里斯本, 台場).
 */
// Place names: these characters keep / take the form used in names (里斯本, 沖繩, 台場…).
const NAME_CHAR = { 里: '里', 冲: '沖', 于: '于', 范: '范', 庄: '莊', 岳: '岳', 姜: '姜', 郁: '郁', 后: '后', 台: '台', 干: '干', 板: '板' };
function convChar(ch) {
  if (NAME_CHAR[ch]) return NAME_CHAR[ch];
  const t = CHAR.get(ch);
  let out = ch;
  if (t && !t.includes(ch)) out = t[0];
  const v = VAR.get(out);
  return v ? v[0] : out;
}

/** Simplified or mixed Chinese → Taiwan Traditional Chinese (names from outside services). */
export function toTW(text) {
  if (typeof text !== 'string' || !text) return text || '';
  ensure();
  const chars = [...text].map(convChar);
  let out = '';
  for (let i = 0; i < chars.length;) {
    let hit = false;
    for (let n = Math.min(PHRASE_MAX, chars.length - i); n >= 2; n -= 1) {
      const key = chars.slice(i, i + n).join('');
      const v = PHRASE.get(key);
      if (v) { out += v[0]; i += n; hit = true; break; }
    }
    if (!hit) { out += chars[i]; i += 1; }
  }
  return out;
}

/** True when the text contains a character that only exists in Simplified Chinese. */
export function hasSimplified(text) {
  if (typeof text !== 'string') return false;
  ensure();
  for (const ch of text) { const t = CHAR.get(ch); if (t && !t.includes(ch)) return true; }
  return false;
}
/** The Simplified-only characters in a text (for checks and tests). */
export function simplifiedChars(text) {
  ensure();
  const out = new Set();
  for (const ch of String(text || '')) { const t = CHAR.get(ch); if (t && !t.includes(ch)) out.add(ch); }
  return [...out];
}

/* ------------------------------------------------------------------ */
/* Taiwan's 22 counties and cities (built in: no city search needed)    */
/* Coordinates: approximate county/city government seat, 2 decimals.     */
/* ------------------------------------------------------------------ */
export const TAIWAN_CITIES = [
  ['臺北市', 'Taipei', 25.04, 121.56], ['新北市', 'New Taipei', 25.01, 121.46], ['桃園市', 'Taoyuan', 24.99, 121.30],
  ['臺中市', 'Taichung', 24.16, 120.65], ['臺南市', 'Tainan', 23.00, 120.23], ['高雄市', 'Kaohsiung', 22.62, 120.31],
  ['基隆市', 'Keelung', 25.13, 121.74], ['新竹市', 'Hsinchu City', 24.80, 120.97], ['嘉義市', 'Chiayi City', 23.48, 120.45],
  ['新竹縣', 'Hsinchu County', 24.83, 121.01], ['苗栗縣', 'Miaoli', 24.56, 120.82], ['彰化縣', 'Changhua', 24.08, 120.54],
  ['南投縣', 'Nantou', 23.91, 120.68], ['雲林縣', 'Yunlin', 23.71, 120.54], ['嘉義縣', 'Chiayi County', 23.46, 120.33],
  ['屏東縣', 'Pingtung', 22.67, 120.49], ['宜蘭縣', 'Yilan', 24.75, 121.75], ['花蓮縣', 'Hualien', 23.99, 121.61],
  ['臺東縣', 'Taitung', 22.76, 121.14], ['澎湖縣', 'Penghu', 23.57, 119.58], ['金門縣', 'Kinmen', 24.43, 118.32],
  ['連江縣', 'Lienchiang (Matsu)', 26.16, 119.95],
].map(([name, en, latitude, longitude]) => ({ name, en, admin1: '', country: '臺灣', latitude, longitude, timezone: 'Asia/Taipei', builtin: true }));

const norm = (s) => String(s || '').trim().toLowerCase().replace(/台/g, '臺').replace(/\s+/g, ' ');
/** Built-in Taiwan cities matching a query (Chinese with 台/臺, with or without 市/縣, or English). */
export function matchTaiwanCities(q) {
  const s = norm(toTW(q));
  if (!s) return [];
  return TAIWAN_CITIES.filter((c) => {
    const n = norm(c.name); const base = n.replace(/[市縣]$/, '');
    return n.startsWith(s) || (s.length >= 2 && base.startsWith(s.replace(/[市縣]$/, ''))) || norm(c.en).startsWith(s);
  });
}
