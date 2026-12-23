/** Weighted clues for each kind of document. Strong phrases decide on their own; weak words only add up. */
const RULES = {
  interview: [[/\binterview\b/i, 3], [/\b(invit(e|ation|ing)|scheduled?|shortlisted)\b/i, 2], [/\b(round|panel|interviewer|hiring manager|recruit(er|ment))\b/i, 1.5], [/\b(google meet|zoom|microsoft teams|meet\.google|teams\.microsoft)\b/i, 1.5], [/\b(position|role|candidate)\b/i, 1]],
  assessment: [[/\b(online |coding |technical |aptitude )?(assessment|coding test|coding challenge|aptitude test|take-?home)\b/i, 5], [/\b(hackerrank|codility|hackerearth|mettl|testgorilla|hirevue)\b/i, 3], [/\b(deadline|complete (it|the|this)|due (by|date)|expires?)\b/i, 1.5], [/\b(test|duration|questions)\b/i, 1]],
  rejection: [[/\b(regret to inform|not (be )?(moving|proceeding) forward|not (been )?(selected|shortlisted)|other candidates|unable to offer|decided not to (move|proceed)|will not be (moving|progressing|proceeding))\b/i, 7], [/\bunfortunately\b/i, 3], [/\b(application|position|role|candidate)\b/i, 1]],
  job: [[/\b(we are hiring|we'?re hiring|now hiring|job (description|opening|vacancy|type)|vacanc(y|ies)|walk-?in)\b/i, 5], [/\b(responsibilities|requirements|qualifications|key skills|experience required)\b/i, 2], [/\b(apply (now|by|at|here)|send (your )?(cv|resume))\b/i, 2], [/\b(ctc|lpa|salary|stipend)\b/i, 1.5], [/\b(full[- ]time|part[- ]time|remote|hybrid|internship)\b/i, 1], [/\b\d\+?\s*(-\s*\d+\s*)?years?\b/i, 1]],
  receipt: [[/\b(tax invoice|cash memo|receipt|invoice|bill (no|number|date))\b/i, 3.5], [/\b(grand total|sub\s?-?total|total amount|amount (paid|payable|due)|net amount)\b/i, 3], [/\b(gstin?|cgst|sgst|igst|vat)\b/i, 2.5], [/\b(qty|quantity|mrp|rate|price|items?)\b/i, 1.5], [/\btotal\b/i, 1.5], [/(₹|\brs\.?\s*\d|\binr\b)/i, 1], [/\b(order (id|no|number)|cashier|thank you for (shopping|your (order|purchase)|visiting))\b/i, 1.5]],
  bank: [[/\b(debited|credited)\b/i, 5], [/\b(upi ref|utr|transaction (id|successful)|txn|payment (successful|completed)|paid to|received from|money sent)\b/i, 4], [/\b(a\/c|account|avl\.? bal|available balance|neft|imps|rtgs)\b/i, 2], [/\b(gpay|google pay|phonepe|paytm|bhim)\b/i, 2], [/(₹|\brs\.?\s*\d|\binr\b)/i, 1]],
  skincare: [[/\b(serum|moisturi[sz]er|sunscreen|cleanser|face ?wash|toner|exfoliat\w*|niacinamide|hyaluronic|retinol|salicylic|spf\s?\d+)\b/i, 4], [/\b(skin|hair|shampoo|conditioner|lotion|cream|dermatolog\w*)\b/i, 1.5], [/\b(apply|massage|gently)\b/i, 1], [/\b(mfg|exp(iry)?|net (wt|vol|content)|batch)\b/i, 1]],
  recipe: [[/\bingredients\b/i, 3], [/\b(method|instructions|directions|preparation|steps)\b/i, 1.5], [/\b(tsp|tbsp|teaspoons?|tablespoons?|cups?)\b/i, 2.5], [/\b(cook|simmer|boil|bake|fry|saut[eé]|stir|chop(ped)?|preheat|marinate)\b/i, 2], [/\b(serves|servings|prep time|cook(ing)? time|recipe)\b/i, 2.5]],
  appointment: [[/\b(appointment|booking|reservation)\b/i, 4], [/\b(confirmed|confirmation|scheduled|booked)\b/i, 1.5], [/\b(dr\.?|doctor|clinic|hospital|salon|dentist|check-?up|consultation)\b/i, 2], [/\b(please arrive|reschedule|cancel)\b/i, 1]],
  todo: [[/\b(to-?\s?do|task list|checklist|things to do|tasks (for )?(today|tomorrow))\b/i, 6], [/^\s*(\[[ x]?\]|☐|□|◻)\s*\S/im, 3], [/(^\s*([-•*]|\d{1,2}[.)])\s+\S.*$[\s\S]*){3}/m, 1.5]],
};
const NEED = 6; // a score this high counts as full evidence

/** Returns the best category with a confidence, plus runners-up. */
export function classify(text, { isImage = false, hint = null } = {}) {
  const words = text.match(/[\p{L}]{3,}/gu)?.length ?? 0;
  const scores = Object.entries(RULES).map(([type, rules]) => ({ type, score: rules.reduce((s, [re, w]) => s + (re.test(text) ? w : 0), 0) + (hint === type ? 4 : 0) })).sort((a, b) => b.score - a.score);
  const [top, second] = scores;
  if (top.score < 3) return isImage && words < 12 ? { type: 'outfit', confidence: 0.3, others: [] } : { type: 'other', confidence: 0.2, others: [] };
  const confidence = Math.min(1, top.score / NEED) * (top.score / (top.score + second.score * 0.5));
  return { type: top.type, confidence: Math.round(Math.min(0.97, confidence) * 100) / 100, others: scores.slice(1).filter((s) => s.score >= 3).slice(0, 3).map((s) => s.type) };
}
