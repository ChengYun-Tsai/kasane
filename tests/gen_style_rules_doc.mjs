// Generates docs/STYLE_RULES.md from js/engine/rules.js (the rules data is the single source of truth).
// Usage: node tests/gen_style_rules_doc.mjs docs/STYLE_RULES.md
import { writeFileSync } from 'node:fs';
import * as R from '../js/engine/rules.js';
import { CATEGORIES, subLabel } from '../js/models.js';

const L = [];
const lab = (cat, sub) => subLabel(cat, sub) || sub;
const catName = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));
const fmtMap = (cat, m) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${lab(cat, k)} ${v}`).join('、');
const lvl = ['居家', '運動', '休閒', '輕正式', '正式'];

L.push('# KASANE. — STYLE_RULES', '');
L.push(`規則版本：\`${R.RULE_VERSION}\`（由 \`node tests/gen_style_rules_doc.mjs docs/STYLE_RULES.md\` 從 \`js/engine/rules.js\` 產生，數字與程式完全一致）。`, '');
L.push('> 所有權重、門檻與親和度都是**初版提案**，用來讓結果可解釋、可校準，不是客觀的審美標準。規則中性、不區分性別，也不推測身形。', '');

L.push('## 1. 評分架構', '');
L.push('| 維度 | 權重 | 說明 |', '|---|---|---|');
L.push(`| 風格 | ${R.WEIGHTS.style} | 各單品對該風格的親和度加權平均，再加上組合規則 |`);
L.push(`| 色彩 | ${R.WEIGHTS.color} | 中性色、同色系、鄰近色、明暗對比、彩度平衡、大地色、多色／印花；不會只因顏色不同就判定不合 |`);
L.push(`| 版型與比例 | ${R.WEIGHTS.fit} | 合身／寬鬆、短上長下、寬鬆上衣配各種下身、外套層次、裙裝與洋裝 |`);
L.push(`| 季節 | ${R.WEIGHTS.season} | 單品共同適穿季節；厚薄差異過大扣分 |`);
L.push(`| 場合 | ${R.WEIGHTS.occasion} | 正式程度是否一致、是否符合所選場合 |`);
L.push('');
L.push(`- **有效穿搭**：總分 ≥ ${R.THRESHOLD}，且該風格分數 ≥ ${R.STYLE_FIT_MIN}，且資料涵蓋（已知維度權重）≥ ${R.MIN_COVERAGE}。`);
L.push('- **整體有效數**＝六種風格有效集合的**聯集**（同一組合在多種風格都成立只算一次）；各風格數量可能重疊，加總會大於整體。');
L.push('- **待確認**：資料不足（涵蓋不足、風格無法判斷、選了季節／場合卻缺該資料），但以已知維度換算的分數達門檻。不計入有效。');
L.push('- **不完整**：缺少必要位置（例如沒有鞋子）。永遠不算有效。');
L.push('- **理論組合**：範圍內可參與單品依模板排列的數量（上衣×下身×鞋子＋連身×鞋子），尚未評分。');
L.push('- **延伸**：外套、配件加在有效穿搭上的可搭配數，另外計算，不計入基本有效數。');
L.push('- 去重：模板＋排序後的單品 ID；相似單品（同類別、子類別、色系、版型、圖案）在推薦中摺疊，總覽另列「相似合併後」數量。', '');

L.push('## 2. 硬性規則（任一不符即不成立）', '');
L.push('1. 同一衣櫥（profileId）的單品；2. 類別符合模板位置；3. 單品為使用中、參與穿搭分析、類別未隱藏、在所選範圍（膠囊）內；4. 貼身衣物、居家服預設排除（即使手動開啟也不能填入穿搭位置）；5. 季節**明確**衝突（已填季節但沒有交集）；6. 場合**明確**衝突（正式程度落差 ≥ 3，或與所選場合差距 ≥ 2）；7. 同一單品不重複；8. 必要位置齊全（無鞋＝不完整）。', '');
L.push('未填寫的資料**不推定**：例如沒有填季節，就不會被當成四季皆可；季節維度只會變成「未知」。', '');

L.push('## 3. 最低資料涵蓋（MIN_COVERAGE）', '');
L.push(`色彩永遠已知（主要顏色為必填，${R.WEIGHTS.color}）。要達 ${R.MIN_COVERAGE}，還需要風格可判斷（${R.WEIGHTS.style}），再加上版型（${R.WEIGHTS.fit}）或季節（${R.WEIGHTS.season}）其中之一；場合（${R.WEIGHTS.occasion}）可由子類別推得正式程度。`, '');
L.push(`單品的風格資料要「足夠」，需要親和度證據 ≥ ${R.ITEM_STYLE_COVERAGE}：子類別（${R.ITEM_FACTORS.sub}）＋主要顏色（${R.ITEM_FACTORS.color}）即可達到；只有顏色時不足。風格標籤提供額外 ${R.TAG_COVERAGE} 證據與 +${R.TAG_BONUS} 加分，但只是依據之一。`, '');
L.push('分析頁「補資料」會列出影響最多待確認組合的單品與缺少的欄位。', '');

L.push('## 4. 由子類別推得的屬性（只在使用者未填時使用）', '');
L.push('**正式程度**（0 居家、1 運動、2 休閒、3 輕正式、4 正式）：', '');
for (const [cat, m] of Object.entries(R.IMPLIED_FORMALITY)) L.push(`- ${catName[cat]}：${Object.entries(m).map(([k, v]) => `${lab(cat, k)} ${lvl[v]}`).join('、')}`);
L.push('', '**版型**（只有子類別本身就定義輪廓時）：', '');
for (const [cat, m] of Object.entries(R.IMPLIED_FIT)) L.push(`- ${catName[cat]}：${Object.entries(m).map(([k, v]) => `${lab(cat, k)}＝${v}`).join('、')}`);
L.push('', '**衣長**：', '');
for (const [cat, m] of Object.entries(R.IMPLIED_LENGTH)) L.push(`- ${catName[cat]}：${Object.entries(m).map(([k, v]) => `${lab(cat, k)}＝${v}`).join('、')}`);
L.push('', '**場合 → 可接受的正式程度範圍**：' + Object.entries(R.OCCASION_RANGE).map(([k, [a, b]]) => `${k} ${lvl[a]}–${lvl[b]}`).join('、'), '');

L.push('## 5. 色彩規則', '');
L.push('- 中性色：白、米白、象牙、淺灰、灰、炭灰、黑、銀，或低彩度（S < 0.14）、極亮／極暗。大地色：卡其、駝、棕、深棕、軍綠、橄欖、裸膚，或色相 18–55° 的中低彩度色。丹寧獨立一類。');
L.push('- 0–1 個彩色：88 分基礎。2 個以上彩色：同色系（<25°）86、鄰近色（<65°）79、互補色（≥150°）以明度或彩度拉開時 74、否則 64、其他色相 68。');
L.push('- 沒有中性色緩衝 −6；兩件以上高彩度 −8；明暗差 ≥ 0.35 +4；全中性且明度接近 −3；兩件以上印花／多色 −12。');
L.push('- 互補色不一定衝突；顏色不同不會被直接否決。', '');

L.push('## 6. 版型與比例規則', '');
L.push('- 合身上衣＋寬鬆下身 92；寬鬆上衣＋合身下身 90；都合身 82；都寬鬆 78；上下皆 Oversized 66（提醒紮衣）。');
L.push('- 短版上衣＋長下身 +5；長版上衣＋寬長下身 −6（提醒前紮）；寬鬆上衣＋短裙 +2；Oversized 上衣＋長裙／中長裙／百褶裙 −4。');
L.push('- 連身：版型已知 86。外套層次：外套比內搭合身且內搭寬鬆 −18（層次卡住）；外套份量足夠 +2。');
L.push('- 不使用任何身體尺寸推測身形。', '');

L.push('## 7. 風格定義', '');
L.push(`單品親和度＝子類別 ${R.ITEM_FACTORS.sub}、色彩 ${R.ITEM_FACTORS.color}、版型 ${R.ITEM_FACTORS.fit}、材質 ${R.ITEM_FACTORS.material}、圖案 ${R.ITEM_FACTORS.pattern}、正式程度 ${R.ITEM_FACTORS.formality} 的加權平均（未知項目不計入分母）。觸發「避免」條件時親和度 ×${R.EXCLUSION_FACTOR}。`, '');
L.push(`組合風格分＝100 ×（角色加權平均 − ${R.STYLE_FLOOR}）÷ ${R.STYLE_SPAN}，限制在 0–100；沒有任何代表單品（子類別親和度 ≥ ${R.SIGNATURE_MIN} 或有該風格標籤）−${R.NO_SIGNATURE_PENALTY}；最低單品親和度低於 ${R.CLASH_BELOW} 時扣（${R.CLASH_BELOW} − 最低值）× ${R.CLASH_FACTOR}；再加上各風格組合規則。角色權重：上衣 .35、下身 .35、鞋 .30；連身 .65、鞋 .35；外套 .20。`, '');
L.push('核心特徵用來計算**衣櫥層級**的完成度（已具備權重 ÷ 總權重）：每項回傳 具備／缺少／資料不足；資料不足時不會當成具備。', '');
for (const st of R.STYLES) {
  L.push(`### ${st.label}（${st.en}）`, '', st.summary, '');
  L.push('| 核心特徵 | 權重 | 條件 |', '|---|---|---|');
  for (const f of st.core) L.push(`| ${f.label} | ${f.weight} | ${f.count ? `至少 ${f.count} 件` : f.ratio ? `比例 ≥ ${Math.round(f.ratio * 100)}%（需 ≥ 3 件已知）` : '至少 1 件'} |`);
  L.push('');
  for (const cat of ['top', 'bottom', 'onepiece', 'shoes', 'outer']) L.push(`- **${catName[cat]}子類別親和度**：${fmtMap(cat, st.subs[cat])}`);
  L.push(`- **色彩**：中性 ${st.colors.neutral}、大地 ${st.colors.earth}、丹寧 ${st.colors.denim}、低彩度彩色 ${st.colors.chromaticLow}、高彩度彩色 ${st.colors.chromaticHigh}、多色 ${st.colors.multi}${st.colors.blueBonus ? '；藍色系（190–245°）視為 1' : ''}`);
  L.push(`- **輪廓**：${Object.entries(st.fits).map(([k, v]) => `${k} ${v}`).join('、')}`);
  L.push(`- **材質**：${Object.entries(st.materials).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('、')}`);
  L.push(`- **圖案**：${Object.entries(st.patterns).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('、')}`);
  L.push(`- **正式程度**：${Object.entries(st.formality).map(([k, v]) => `${lvl[k]} ${v}`).join('、')}`);
  L.push(`- **季節**：${st.seasons}　**場合**：${st.occasions}`);
  L.push(`- **避免**：${st.exclude.map((e) => e.label).join('、')}`);
  L.push(`- **組合規則**：${st.comboRules.map((c) => `${c.label}（${c.delta > 0 ? '+' : ''}${c.delta}）`).join('、')}`);
  L.push('- **替代品**：子類別親和度表即替代關係，例如分數接近的子類別可互相替代；缺口分析會先找已擁有但未參與（封存、隱藏、不參與分析、不在膠囊）或資料不足的單品，再建議購買。', '');
}

L.push('## 8. 缺口分析的通用單品特徵庫', '');
L.push(`缺口建議只從下列 ${R.GAP_LIBRARY.length} 種**通用規格**產生（不是商品、不擷取網址）。每個候選都實際加入計算，並與正式衣物遵循**相同的參與條件**（類別顯示、貼身衣物／居家服排除、季節篩選；場合為組合層級判斷）；在膠囊範圍內假設候選會加入該膠囊。`, '');
L.push('**指定風格時**（v0.2 起）：只依該風格排序——該風格有效穿搭增量 ＋ 0.25×該風格可延伸的外套／配件數 ＋ 2×該風格核心特徵完成度提升（百分點）。不改善目標風格（目標增量為 0 且沒有補上核心特徵）的候選一律不列入；推薦範例只取目標風格的有效穿搭；畫面同時顯示目標風格增量與整體增量，外套的延伸效益另外顯示。', '');
L.push('**不指定風格時**：Δ有效（整體）＋ 0.25×Δ延伸 ＋ 2×各風格完成度提升。', '');
L.push(`**先用現有單品**：已封存、不參與分析、類別隱藏或不在膠囊的衣物，若符合缺少的核心特徵、且與目前選擇的季節／場合沒有明確衝突，會以「重新啟用」等建議列出，並以同樣規則重新評估（啟用後要能實際增加有效穿搭或延伸搭配）才視為已解決該特徵、抑制相同特徵的購買建議。因季節明確不符而未參與的衣物不是替代品。資料不足的衣物只提示補資料，不假定符合，也不抑制建議。`, '');
L.push(`與已擁有單品同類別、同子類別、同色系的候選會被排除；同類別＋子類別只保留改善最多的一個。若關注風格核心特徵皆具備且有效數 ≥ ${R.SUFFICIENT_STYLE_OUTFITS}，或沒有任何能改善的候選，顯示「目前不需要額外購買」——此時一定不會同時列出購買建議。`, '');
L.push('**購物試算**：相同 ID 的候選、或已在願望清單中的同一缺口規格（以 gapKey 對應）只計算一次，並以願望清單資料（價格等）為準；兩筆不同的願望清單項目即使相似也分別計算，只顯示相似提醒。', '');
L.push('| 規格 | 類別 | 子類別 | 顏色 | 版型 | 季節 | 正式程度 | 材質 |', '|---|---|---|---|---|---|---|---|');
for (const g of R.GAP_LIBRARY) L.push(`| ${g.name} | ${catName[g.category]} | ${lab(g.category, g.subcategory)} | ${g.color[0]} | ${g.fit || '—'} | ${g.seasons.join('')} | ${g.formality} | ${g.material} |`);
L.push('', '## 9. 版本與相容', '');
L.push('- 內建規則存在有版本號的程式檔；規則版本改變時，快取鍵包含規則版本，所有結果自動重算。');
L.push('- 收藏自動搭配時，穿搭會記錄 `ruleVersion` 與當時的分析摘要（分數、風格、狀態）；規則更新後舊收藏保留，畫面以目前規則重新評估。');
L.push('- `styleRules` 資料表保留給未來的自訂規則；本版不提供自訂規則 UI，個人設定（隱藏類別、自訂標籤）存在衣櫥設定中，彼此隔離。');
writeFileSync(process.argv[2] || 'docs/STYLE_RULES.md', L.join('\n') + '\n');
console.log('STYLE_RULES.md written');
