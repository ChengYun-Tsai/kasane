// ImageNet-1k class → KASANE category / sub-category (a-priori semantic mapping, written before evaluation).
// Index numbers refer to the ONNX Model Zoo synset.txt order used by mobilenetv2-12.onnx.
// [index, ImageNet label, category, subcategory|null]
export const IMAGENET_MAP = [
  [610, 'jersey', 'top', "tshirt"],
  [841, 'sweatshirt', 'top', "sweat"],
  [474, 'cardigan', 'outer', "cardigan"],
  [869, 'trench coat', 'outer', "trench"],
  [568, 'fur coat', 'outer', "coat"],
  [617, 'lab coat', 'outer', "coat"],
  [834, 'suit', 'outer', "blazer"],
  [501, 'cloak', 'outer', null],
  [735, 'poncho', 'outer', null],
  [608, 'jean', 'bottom', "jeans"],
  [655, 'miniskirt', 'bottom', "miniskirt"],
  [689, 'overskirt', 'bottom', "skirt"],
  [601, 'hoopskirt', 'bottom', "skirt"],
  [775, 'sarong', 'bottom', "skirt"],
  [842, 'swimming trunks', 'bottom', "shorts"],
  [578, 'gown', 'onepiece', "dress"],
  [399, 'abaya', 'onepiece', "maxidress"],
  [614, 'kimono', 'onepiece', null],
  [774, 'sandal', 'shoes', "sandals"],
  [630, 'Loafer', 'shoes', "loafers"],
  [502, 'clog', 'shoes', "mules"],
  [770, 'running shoe', 'shoes', "running"],
  [514, 'cowboy boot', 'shoes', "boots"],
  [515, 'cowboy hat', 'accessory', "hat"],
  [808, 'sombrero', 'accessory', "hat"],
  [452, 'bonnet', 'accessory', "hat"],
  [837, 'sunglasses', 'accessory', "glasses"],
  [836, 'sunglass', 'accessory', "glasses"],
  [679, 'necklace', 'accessory', "jewelry"],
  [457, 'bow tie', 'accessory', "tie"],
  [906, 'Windsor tie', 'accessory', "tie"],
  [451, 'bolo tie', 'accessory', "tie"],
  [748, 'purse', 'accessory', "bag"],
  [414, 'backpack', 'accessory', "bag"],
  [636, 'mailbag', 'accessory', "bag"],
  [893, 'wallet', 'accessory', null],
  [464, 'buckle', 'accessory', "belt"],
  [824, 'stole', 'accessory', "scarf"],
  [658, 'mitten', 'accessory', "gloves"],
  [531, 'digital watch', 'accessory', "watch"],
  [697, 'pajama', 'lounge', "pajamas"],
  [459, 'brassiere', 'intimate', "bra"],
  [806, 'sock', 'intimate', "socks"],
];
// Categories for which suggestions are allowed. Chosen on a separate calibration set (70 CC0 photos from the
// dataset's train split): top 11/11, bottom 13/15, shoes 3/3 correct; outer 2/3, accessory 0/1, lounge 0/1.
// Every other category is never suggested automatically (shown as 「模型不支援，請手動選擇」).
export const SUGGEST_CATEGORIES = ['top', 'bottom', 'shoes'];
export const CAT_MIN_PROB = 0.5;   // summed probability of the category's classes
export const CAT_MARGIN = 2;       // must be ≥ 2× the runner-up category
export const SUB_MIN_PROB = 0.5;   // a single class must reach this to suggest a sub-category
