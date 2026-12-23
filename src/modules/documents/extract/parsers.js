import { addDays, addMonths, daysInMonth, diffDays, isDateKey } from '../../../shared/dates.js';

/** Small parsers for things people write in documents. Each returns matches with their position in the text. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const pad = (n) => String(n).padStart(2, '0');
const fullYear = (y) => (y.length === 2 ? `20${y}` : y);
const all = (text, re) => [...text.matchAll(re)];

/** With no year, picks the year that puts the date closest to today, preferring the future for things still to come. */
function guessYear(m, d, today, future) {
  const y = Number(today.slice(0, 4));
  const options = [y - 1, y, y + 1].map((x) => `${x}-${pad(m)}-${pad(d)}`).filter(isDateKey);
  const ok = options.filter((k) => (future ? k >= today : k <= addDays(today, 1)));
  return (ok.length ? ok : options).sort((a, b) => Math.abs(diffDays(a, today)) - Math.abs(diffDays(b, today)))[0];
}
/** Numeric dates are read day first, as in India, unless only month first is possible. */
export function findDates(text, { today, future = false } = {}) {
  const out = [];
  const add = (match, y, m, d, confidence) => {
    const value = y ? `${fullYear(y)}-${pad(m)}-${pad(d)}` : guessYear(m, d, today, future);
    if (value && isDateKey(value) && Math.abs(diffDays(value, today)) < 3700) out.push({ value, index: match.index, end: match.index + match[0].length, confidence });
  };
  const mon = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  for (const m of all(text, /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) add(m, m[1], +m[2], +m[3], 0.95);
  for (const m of all(text, new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s\\-,/.]{0,3}${MONTH}\\b[\\s\\-,/.']{0,3}(20\\d{2}|\\d{2}(?![\\d:.]))?`, 'gi'))) add(m, m[3], mon(m[2]), +m[1], m[3] ? 0.95 : 0.75);
  for (const m of all(text, new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*:)(?:,?\\s*(20\\d{2}))?`, 'gi'))) if (!out.some((o) => m.index < o.end && m.index >= o.index)) add(m, m[3], mon(m[1]), +m[2], m[3] ? 0.95 : 0.7);
  for (const m of all(text, /(?<![\d/.-])(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})(?![\d/-])/g)) {
    const [a, b] = [+m[1], +m[2]];
    if (b > 12 && a <= 12) add(m, m[3], a, b, 0.75); else add(m, m[3], b, a, a <= 12 && b <= 12 && a !== b ? 0.85 : 0.92);
  }
  return out.sort((a, b) => a.index - b.index);
}
export function findTimes(text) {
  const out = [];
  for (const m of all(text, /\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b\.?/gi)) {
    const h = +m[1]; const min = +(m[2] ?? 0);
    if (h >= 1 && h <= 12 && min < 60) out.push({ value: `${pad((h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0))}:${pad(min)}`, index: m.index, end: m.index + m[0].length, confidence: 0.95 });
  }
  for (const m of all(text, /(?<![\d:.])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?!\s*[ap]\.?\s?m\b|[\d:])/gi)) out.push({ value: `${pad(+m[1])}:${m[2]}`, index: m.index, end: m.index + m[0].length, confidence: 0.8, plain: true });
  out.sort((a, b) => a.index - b.index);
  // "2:00 - 3:00 PM": the first time borrows the second one's half of the day.
  for (let i = 0; i < out.length - 1; i++) {
    const [a, b] = [out[i], out[i + 1]];
    if (!a.plain || b.plain || !/^\s*(-|–|—|to|till|until)\s*$/i.test(text.slice(a.end, b.index)) || b.value < '12:00') continue;
    const shifted = `${pad(+a.value.slice(0, 2) + 12)}${a.value.slice(2)}`;
    if (a.value < '12:00' && shifted < b.value) a.value = shifted;
  }
  return out;
}
export const isRange = (text, a, b) => !!b && /^\s*(-|–|—|to|till|until)\s*$/i.test(text.slice(a.end, b.index));

const NUM = '(\\d{1,3}(?:,\\d{2,3})+|\\d{1,9})(?:\\.(\\d{1,2}))?';
const paise = (whole, dec) => Number(whole.replace(/,/g, '')) * 100 + Number((dec ?? '').padEnd(2, '0') || 0);
/** Amounts in paise. Plain numbers count only when `loose` is set, for lines already known to hold a price. */
export function findAmounts(text, { loose = false } = {}) {
  const out = [];
  const add = (m, w, d, confidence) => { const value = paise(w, d); if (value > 0 && value < 1e12 && !out.some((o) => m.index < o.end && m.index + m[0].length > o.index)) out.push({ value, index: m.index, end: m.index + m[0].length, confidence }); };
  for (const m of all(text, new RegExp(`(?:₹|\\brs\\.?|\\binr\\b)\\s*:?\\s*${NUM}(?!\\d)`, 'gi'))) add(m, m[1], m[2], 0.92);
  for (const m of all(text, new RegExp(`(?<![\\d.,])${NUM}\\s*(?:/-|\\binr\\b|\\brupees\\b)`, 'gi'))) add(m, m[1], m[2], 0.9);
  if (loose) for (const m of all(text, new RegExp(`(?<![\\d.,/:-])${NUM}(?![\\d/:%-])`, 'g'))) add(m, m[1], m[2], m[2] ? 0.85 : 0.6);
  return out.sort((a, b) => a.index - b.index);
}
export const findLinks = (text) => all(text, /\bhttps?:\/\/[^\s<>"')\]]+/gi).map((m) => m[0].replace(/[.,;:]+$/, ''));
export const findEmails = (text) => all(text, /\b[\w.+-]+@([\w-]+(?:\.[\w-]+)+)\b/g).map((m) => ({ email: m[0], domain: m[1].toLowerCase() }));

const clean = (s) => s.replace(/^[\s:;,.|•*–—-]+|[\s:;,|•*–—-]+$/g, '').replace(/\s+/g, ' ');
/** The value after "Label:", on the same line or, if the label stands alone, on the next one. */
export function labelled(lines, labels, { max = 150 } = {}) {
  const re = new RegExp(`^\\W*(?:${labels})\\s*(?:[:\\-–=|]+\\s*(.*)|)$`, 'i');
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    const value = clean(m[1] ?? '') || clean(lines[i + 1] ?? '');
    if (value && value.length <= max && !/^[\w ]{2,25}:/.test(value)) return { value, confidence: m[1] ? 0.92 : 0.75, line: i };
  }
  return null;
}
/** Expiry dates are often just a month: "EXP 12/2027" means the last day of that month. */
export function findExpiry(text, { today }) {
  const label = '(?:exp(?:iry|ires|\\.)?(?:\\s*date)?|use\\s*(?:by|before)|best\\s*before)\\s*[:.\\-]?\\s*';
  const end = (y, m) => { const k = `${fullYear(y)}-${pad(m)}-01`; return isDateKey(k) ? `${k.slice(0, 8)}${daysInMonth(k)}` : null; };
  const full = new RegExp(`${label}([\\s\\S]{0,20})`, 'i').exec(text);
  const d = full && findDates(full[1], { today, future: true }).find((x) => x.index < 3 && x.confidence > 0.76);
  if (d) return { value: d.value, confidence: 0.9 };
  const num = new RegExp(`${label}(\\d{1,2})[/.\\-](20\\d{2}|\\d{2})\\b`, 'i').exec(text);
  if (num && +num[1] <= 12 && end(num[2], +num[1])) return { value: end(num[2], +num[1]), confidence: 0.88 };
  const word = new RegExp(`${label}${MONTH}[\\s.,'/-]*(20\\d{2}|\\d{2})\\b`, 'i').exec(text);
  if (word) return { value: end(word[2], MONTHS.indexOf(word[1].slice(0, 3).toLowerCase()) + 1), confidence: 0.88 };
  const span = /best\s*before\s*(\d{1,2})\s*months/i.exec(text);
  const made = /(?:mfg|mfd|manufactur\w*|pkd|packed)(?:\s*(?:date|on))?\s*[:.-]?\s*(\d{1,2})[/.-](20\d{2}|\d{2})\b/i.exec(text);
  if (span && made && +made[1] <= 12) { const [y, m] = addMonths(`${fullYear(made[2])}-${pad(made[1])}`, +span[1]).split('-'); return { value: end(y, +m), confidence: 0.65 }; }
  return null;
}
const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.33, '⅔': 0.67 };
const UNIT = 'kg|g|gm|gms|grams?|mg|ml|l|litres?|liters?|tsp|teaspoons?|tbsp|tablespoons?|cups?|cloves?|pinch(?:es)?|pieces?|pcs|slices?|bunch(?:es)?|sprigs?|inch(?:es)?|cans?|packets?|packs?';
const UNIT_NAME = { gm: 'g', gms: 'g', gram: 'g', grams: 'g', litre: 'l', litres: 'l', liter: 'l', liters: 'l', teaspoon: 'tsp', teaspoons: 'tsp', tablespoon: 'tbsp', tablespoons: 'tbsp', pcs: 'pieces' };
/** "1 1/2 cups rice" or "Lentils - 200 g" becomes { name, quantity, unit }. */
export function parseIngredient(line) {
  const s = clean(line).replace(/[½¼¾⅓⅔]/g, (f) => ` ${FRACTIONS[f]}`).trim();
  const number = (a, b, c) => { const v = b ? (a ? +a : 0) + +b / +c : +a; return Number.isFinite(v) ? Math.round(v * 100) / 100 : null; };
  const Q = '(?:(\\d+)\\s+)?(\\d+)\\s*/\\s*(\\d+)|(\\d+(?:\\.\\d+)?)(?:\\s+(0?\\.\\d+))?';
  const read = (m) => (m[2] ? number(m[1], m[2], m[3]) : Math.round((+m[4] + +(m[5] ?? 0)) * 100) / 100);
  const lead = new RegExp(`^(?:${Q})\\s*(?:(${UNIT})\\b\\.?)?\\s*(?:of\\s+)?(.+)$`, 'i').exec(s);
  if (lead) { const u = lead[6]?.toLowerCase() ?? ''; return { name: clean(lead[7]).slice(0, 100), quantity: read(lead), unit: UNIT_NAME[u] ?? u }; }
  const tail = new RegExp(`^(.+?)[\\s:–-]+(?:${Q})\\s*(${UNIT})?\\.?$`, 'i').exec(s);
  if (tail) { const m = [null, ...tail.slice(2, 7)]; const u = tail[7]?.toLowerCase() ?? ''; return { name: clean(tail[1]).slice(0, 100), quantity: read(m), unit: UNIT_NAME[u] ?? u }; }
  return { name: s.slice(0, 100), quantity: null, unit: '' };
}
const luhn = (d) => [...d].reverse().reduce((sum, c, i) => { const n = +c * (i % 2 ? 2 : 1); return sum + (n > 9 ? n - 9 : n); }, 0) % 10 === 0;
/** Removes full card numbers, CVVs, PINs, passwords and one-time codes before any text is stored. */
export function maskSecrets(text) {
  return text
    .replace(/\d(?:[ -]?\d){12,18}/g, (m) => { const d = m.replace(/\D/g, ''); return luhn(d) ? `[card ending ${d.slice(-4)}]` : m; })
    .replace(/\b(cvv2?|cvc|upi\s*pin|m-?pin|atm\s*pin|otp|passwords?|passcode)\b([^\S\n]*(?:is|no\.?|number|:|=|-)?[^\S\n]*)(\S*\d\S{2,})/gi, '$1$2[removed]');
}
export { clean };
