import { addDays } from '../../../shared/dates.js';
import { clean, findAmounts, findDates, findEmails, findExpiry, findLinks, findTimes, isRange, labelled } from './parsers.js';

const field = (value, confidence) => (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length) ? null : { value, confidence });
const found = (m) => (m ? field(m.value, m.confidence) : null);
const NAME = "[A-Z][\\w&.'-]*(?:[ ]+(?:[A-Z&][\\w&.'-]*|of|and)){0,5}";
const FREE_MAIL = /^(gmail|yahoo|outlook|hotmail|icloud|proton|rediff|live)\b/;

// ---- Career
function company(doc) {
  const known = doc.apps.find((a) => a.companyKey.length > 2 && ` ${doc.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${a.companyKey} `));
  if (known) return field(known.company, 0.95);
  const label = labelled(doc.lines, 'company(?: name)?|organi[sz]ation|employer|hiring company');
  if (label) return found(label);
  const legal = new RegExp(`\\b(${NAME}[ ]+(?:Pvt\\.?[ ]+Ltd|Private Limited|Limited|Ltd|LLP|Inc|Technologies|Solutions|Labs|Software|Systems|Consulting))\\b`).exec(doc.text);
  if (legal) return field(clean(legal[1].replace(/^(?:The|At|With|From|For)\s+/, '')), 0.75);
  const phrase = new RegExp(`\\b(?:interview (?:with|at)|(?:role|position|opening|opportunity) (?:at|with)|application (?:to|at|with)|interest in(?: joining)?|joining|on behalf of|here at|behalf of|team at|welcome to)[ ]+(${NAME})`).exec(doc.text);
  if (phrase) return field(clean(phrase[1]).replace(/\.$/, ''), 0.7);
  const team = new RegExp(`^(${NAME}) (?:Recruitment|Recruiting|Talent Acquisition|Talent|HR|Hiring|Careers)(?: Team)?\\W*$`, 'm').exec(doc.text);
  if (team) return field(clean(team[1]), 0.65);
  const mail = findEmails(doc.text).find((e) => !FREE_MAIL.test(e.domain));
  if (mail) { const n = mail.domain.split('.').at(-2); return field(n.length <= 3 && mail.domain.split('.').length > 2 ? mail.domain.split('.').at(-3) : n[0].toUpperCase() + n.slice(1), 0.45); }
  return null;
}
function jobTitle(doc) {
  const label = labelled(doc.lines, 'job title|position(?: applied for)?|role|designation|title|job role|profile|opening|post');
  if (label) return found(label);
  const m = /\b(?:for|as|hiring|seeking)[ ]+(?:the |an? )?(?:position|role|post|job)?[ ]*(?:of |as )?(?:an? |the )?([A-Z][\w+#./&-]*(?:[ ]+[A-Z(][\w+#./&)-]*){0,5})[ ]*(?:position|role|opening|at|with|\.|,|$)/m.exec(doc.text)
    ?? /\b((?:Senior |Junior |Lead |Staff |Principal |Associate )?[A-Z][\w+#.]*(?:[ ]+[A-Z][\w+#.]*){0,3}[ ]+(?:Developer|Engineer|Designer|Manager|Analyst|Intern|Executive|Consultant|Architect|Tester|Administrator|Specialist|Officer|Associate|Writer|Accountant))\b/.exec(doc.text);
  return m ? field(clean(m[1]).replace(/\.$/, ''), 0.65) : null;
}
const near = (doc, hits, re) => hits.find((h) => re.test(doc.text.slice(Math.max(0, h.index - 45), h.index)));
/** Picks the date a label points at, then the first upcoming one, then the first of any. */
function pickDate(doc, re, { future = true } = {}) {
  const dates = findDates(doc.text, { today: doc.today, future });
  const hit = (future && near(doc, dates.filter((d) => d.value >= doc.today), re)) || near(doc, dates, re);
  if (hit) return hit;
  const other = (future && dates.find((d) => d.value >= doc.today)) || dates[0];
  return other ? { ...other, confidence: other.confidence * (dates.length === 1 ? 0.9 : 0.65) } : null;
}
function pickTimes(doc, re) {
  const times = findTimes(doc.text);
  const i = Math.max(0, times.indexOf(near(doc, times, re)));
  const start = times[i];
  if (!start) return {};
  return { start: field(start.value, start.confidence * (times.length === 1 || near(doc, times, re) ? 1 : 0.8)), end: isRange(doc.text, start, times[i + 1]) ? field(times[i + 1].value, times[i + 1].confidence) : null };
}
const meetingLink = (doc) => { const l = findLinks(doc.text); return field(l.find((x) => /meet\.google|zoom\.|teams\.|webex/i.test(x)) ?? l[0], 0.85); };
const place = (doc) => found(labelled(doc.lines, 'location|venue|address|place', { max: 300 }));
const contactFields = (doc) => ({ contactEmail: field(findEmails(doc.text)[0]?.email, 0.8), contactName: found(labelled(doc.lines, 'contact(?: person| name)?|recruiter|hr(?: name)?', { max: 60 })) });

function interview(doc) {
  const t = pickTimes(doc, /\b(time|at|timing|slot|scheduled)\b[^\n]{0,15}$/i);
  const online = /\b(google meet|zoom|teams|video|virtual|online|webex)\b/i.test(doc.text);
  const phone = /\b(telephonic|phone (interview|call|screen)|over (the )?phone)\b/i.test(doc.text);
  const onsite = /\b(in[- ]person|face to face|f2f|walk-?in|venue|at our office)\b/i.test(doc.text);
  const mode = phone ? 'phone' : online ? 'video' : onsite ? 'in_person' : null;
  const date = pickDate(doc, /\b(date|on|scheduled|interview)\b[^\n]{0,25}$/i);
  const round = labelled(doc.lines, '(?:interview )?round|interview type|stage') ?? (/\b((?:first|second|third|final|technical|hr|managerial|screening|coding|design)(?: technical)? (?:round|interview))\b/i.exec(doc.text) ?? [])[1];
  return {
    company: company(doc), position: jobTitle(doc), round: typeof round === 'string' ? field(clean(round), 0.75) : found(round), date: found(date), startTime: t.start, endTime: t.end,
    mode: field(mode, 0.8), url: meetingLink(doc), location: place(doc), interviewer: found(labelled(doc.lines, 'interviewers?|panel|interview(?:er)? name|with')),
  };
}
function assessment(doc) {
  const deadline = pickDate(doc, /\b(deadline|due|before|by|until|till|expires?|last date|complete[^\n]{0,20})\b[^\n]{0,20}$/i);
  const t = pickTimes(doc, /\b(by|before|deadline|due|until|till)\b[^\n]{0,40}$/i);
  const kind = /\b(coding|aptitude|technical|psychometric|take-?home|online)\b/i.exec(doc.text)?.[1];
  return {
    company: company(doc), name: found(labelled(doc.lines, '(?:assessment|test)(?: name)?')) ?? field(kind ? `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} assessment` : 'Online assessment', 0.6),
    type: field(kind?.toLowerCase(), 0.6), deadline: found(deadline), deadlineTime: t.end ?? t.start, url: field(findLinks(doc.text)[0], 0.85),
  };
}
function job(doc) {
  const pay = labelled(doc.lines, 'salary|ctc|compensation|package|stipend|pay')?.value ?? /((?:₹|rs\.?|inr)?\s?\d+(?:\.\d+)?\s*(?:-|to|–)\s*(?:₹|rs\.?|inr)?\s?\d+(?:\.\d+)?\s*(?:lpa|lakhs?(?: per annum)?|k(?: per month)?))/i.exec(doc.text)?.[1] ?? /(\d+(?:\.\d+)?\s*lpa)/i.exec(doc.text)?.[1];
  const type = [[/full[- ]?time/i, 'full_time'], [/part[- ]?time/i, 'part_time'], [/intern(ship)?\b/i, 'internship'], [/contract/i, 'contract'], [/freelance/i, 'freelance']].find(([re]) => re.test(doc.text))?.[1];
  return { company: company(doc), title: jobTitle(doc), location: place(doc), salary: field(pay && clean(pay), 0.8), employmentType: field(type, 0.75), url: field(findLinks(doc.text)[0], 0.75), ...contactFields(doc), description: field(doc.text.slice(0, 10_000), 0.7) };
}

// ---- Money
const EXPENSE_WORDS = [
  ['groceries', /\b(grocer\w*|supermarket|kirana|bigbasket|blinkit|zepto|dmart|d-mart|reliance fresh|more retail|vegetables?|atta|dal|rice|milk|instamart)\b/i], ['food', /\b(swiggy|zomato|restaurant|cafe|café|coffee|pizza|biryani|dine|eatery|bakery|table no)\b/i],
  ['fuel', /\b(petrol|diesel|fuel|hpcl|bpcl|indian ?oil|bharat petroleum)\b/i], ['transport', /\b(uber|ola|rapido|metro|irctc|railway|bus|cab|taxi|parking|toll|fastag|flight|airlines?)\b/i],
  ['healthcare', /\b(pharmacy|medical|medicines?|apollo|hospital|clinic|chemist|1mg|pharmeasy|diagnostics?)\b/i], ['beauty', /\b(nykaa|salon|spa|cosmetics?|serum|moisturi[sz]er|sunscreen|purplle)\b/i],
  ['clothing', /\b(myntra|ajio|zara|h&m|shirts?|jeans|trousers|kurta|apparel|fashion|footwear|shoes|westside|zudio)\b/i], ['subscriptions', /\b(netflix|spotify|prime video|hotstar|subscription|membership)\b/i],
  ['bills', /\b(electricity|recharge|broadband|water bill|gas bill|airtel|jio|vodafone|postpaid|prepaid|rent)\b/i], ['entertainment', /\b(bookmyshow|cinema|pvr|inox|movie|concert)\b/i], ['career', /\b(udemy|coursera|course fee|tuition|exam fee|books?)\b/i], ['shopping', /\b(amazon|flipkart|meesho|mart|store|retail)\b/i],
];
const paymentMethod = (text) => field([[/\b(upi|gpay|google pay|phonepe|paytm|bhim)\b/i, 'upi'], [/\bcredit card\b/i, 'credit_card'], [/\bdebit card\b/i, 'debit_card'], [/\b(net ?banking|neft|imps|rtgs)\b/i, 'net_banking'], [/\bche(que|ck)\b/i, 'cheque'], [/\bcash\b(?! memo)/i, 'cash']].find(([re]) => re.test(text))?.[1], 0.75);
function reference(doc) {
  const m = /\b(?:upi\s*(?:ref(?:erence)?|transaction)|utr|txn|transaction|trans|ref(?:erence)?|invoice|bill|receipt|order)\s*(?:id|no|number|num|ref)?\s*(?:id|no|number)?\s*[.:#-]*\s*([A-Z0-9][A-Z0-9/-]{4,40})\b/gi;
  for (const x of doc.text.matchAll(m)) if (/\d{3}/.test(x[1]) && !findDates(x[1], { today: doc.today }).length) return field(x[1], 0.85);
  return null;
}
const categoryFor = (doc, text) => { const key = EXPENSE_WORDS.find(([, re]) => re.test(text))?.[0]; return field(doc.categories.find((c) => c.kind === 'expense' && c.key === (key ?? 'other'))?.id, key ? 0.7 : 0.3); };
function account(doc) {
  const open = doc.accounts.filter((a) => a.status === 'active');
  const lower = doc.text.toLowerCase();
  const named = open.find((a) => [a.name, a.institution].some((n) => n && n.length > 3 && lower.includes(n.toLowerCase())));
  if (named) return field(named.id, 0.75);
  return open.length === 1 ? field(open[0].id, 0.6) : null;
}
function total(doc) {
  const order = [/\b(grand\s*total|amount\s*paid|total\s*paid|net\s*(amount|payable|total)|amount\s*payable|total\s*(amount|payable|due)|bill\s*(amount|total)|order\s*total|you\s*paid)\b/i, /^\W*total\b(?!\s*(items?|qty|quantity|savings?|discount|tax|gst|mrp))/i];
  for (const [i, re] of order.entries()) {
    for (let n = doc.lines.length - 1; n >= 0; n--) {
      const line = doc.lines[n];
      if (!re.test(line) || /\b(sub\s?-?total|saved|savings)\b/i.test(line)) continue;
      const here = findAmounts(line.replace(/\(.*?\)/g, ''), { loose: true }).at(-1) ?? findAmounts(/^\W*[₹\d]/.test(doc.lines[n + 1] ?? '') ? doc.lines[n + 1] : '', { loose: true })[0];
      if (here) return field(here.value, Math.min(0.93, here.confidence + 0.05) - i * 0.05);
    }
  }
  const all = findAmounts(doc.text);
  const max = all.sort((a, b) => b.value - a.value)[0];
  return max ? field(max.value, all.length === 1 ? 0.75 : 0.4) : null;
}
function receipt(doc) {
  const label = labelled(doc.lines, 'merchant|store(?: name)?|sold by|seller|vendor|restaurant');
  const skip = /(invoice|receipt|cash memo|\bbill\b|gst|phone|tel\b|www|http|@|\d{4,}|^\W*(date|time|order|table|original|duplicate|welcome)\b)/i;
  const first = doc.lines.slice(0, 6).find((l) => /\p{L}{3,}/u.test(l) && !skip.test(l) && l.length < 60);
  const merchant = found(label) ?? field(first && clean(first), 0.7);
  const date = pickDate(doc, /\b(date|dated|on|time)\b[^\n]{0,15}$/i, { future: false });
  return {
    amount: total(doc), date: found(date) ?? field(doc.today, 0.3), title: merchant && field(merchant.value.slice(0, 150), merchant.confidence), merchant, expenseCategoryId: categoryFor(doc, doc.text), accountId: account(doc), paymentMethod: paymentMethod(doc.text), reference: reference(doc),
  };
}
function bank(doc) {
  const income = /\b(credited|received from|money received|you received|refund(ed)?|deposited)\b/i.test(doc.text) && !/\bdebited\b/i.test(doc.text);
  // Skip the balance: it is an amount too, but not the one that moved.
  const amounts = findAmounts(doc.text).filter((a) => !/\b(bal(ance)?|limit)\b[^\n]{0,20}$/i.test(doc.text.slice(Math.max(0, a.index - 30), a.index)));
  const a = near(doc, amounts, /\b(paid|sent|amount|debited|credited|received)\b[^\n]{0,20}$/i) ?? amounts[0];
  const who = found(labelled(doc.lines, 'paid to|to|received from|from|beneficiary|payee|merchant', { max: 80 })) ?? (() => { const m = new RegExp(`\\b(?:paid to|sent to|transfer(?:red)? to|received from|at|to|from)[ ]+(${NAME}|[A-Z][A-Z .&]{2,40})`).exec(doc.text); return m && !/^(A\/c|Account|Your|HDFC|SBI|ICICI|Axis)\b/i.test(m[1]) ? field(clean(m[1]), 0.65) : null; })();
  const date = pickDate(doc, /\b(on|date|dated)\b[^\n]{0,15}$/i, { future: false });
  return {
    type: field(income ? 'income' : 'expense', /\b(debited|credited|paid to|received from|sent)\b/i.test(doc.text) ? 0.9 : 0.6), amount: field(a?.value, a?.confidence), date: found(date) ?? field(doc.today, 0.3), title: who && field(who.value.slice(0, 150), who.confidence),
    merchant: income ? null : who, expenseCategoryId: income ? null : categoryFor(doc, doc.text), incomeCategoryId: income ? field(doc.categories.find((c) => c.kind === 'income' && c.key === (/\bsalary\b/i.test(doc.text) ? 'salary' : 'other_income'))?.id, /\bsalary\b/i.test(doc.text) ? 0.85 : 0.4) : null,
    accountId: account(doc), paymentMethod: paymentMethod(doc.text), reference: reference(doc),
  };
}

// ---- Home
const BULLET = /^\s*(?:\[[ xX]?\]|[-•*☐□◻▢●○]|\d{1,2}[.)]|[oO0](?=\s+[A-Z]))\s+/;
function recipe(doc) {
  const at = (re) => doc.lines.findIndex((l) => re.test(l) && l.length < 40);
  const start = at(/^\W*ingredients\b/i); const steps = at(/^\W*(method|instructions?|directions|preparation|steps|how to (make|cook))\b/i);
  const between = (a, b) => (a < 0 ? [] : doc.lines.slice(a + 1, b > a ? b : undefined).map((l) => clean(l.replace(BULLET, ''))).filter((l) => l.length > 1));
  const title = doc.lines.find((l) => /\p{L}{3,}/u.test(l) && !/^\W*(ingredients|recipe|serves|servings|prep|cook)\b/i.test(l) && l.length < 80);
  const serves = /\b(?:serves|servings?|for)\s*:?\s*(\d{1,2})\b/i.exec(doc.text) ?? /\b(\d{1,2})\s+(?:servings|people|persons)\b/i.exec(doc.text);
  const mins = /\b(?:cook(?:ing)?|total|prep(?:aration)?)\s*time\s*:?\s*(?:(\d+)\s*h(?:ou)?rs?)?\s*(\d+)?/i.exec(doc.text);
  const minutes = mins ? +(mins[1] ?? 0) * 60 + +(mins[2] ?? 0) : null;
  return { name: field(title && clean(title.replace(/\brecipe\b\W*$/i, '')), 0.75), servings: field(serves && +serves[1], 0.85), cookMinutes: field(minutes || null, 0.8), ingredients: field(between(start, steps > start ? steps : -1), 0.8), steps: field(between(steps, start > steps ? start : -1), 0.75) };
}
function skincare(doc) {
  const KIND = [['Sunscreen', /\b(sunscreen|spf)\b/i], ['Serum', /\bserum\b/i], ['Moisturiser', /\b(moisturi[sz]er|lotion)\b/i], ['Cleanser', /\b(cleanser|face ?wash)\b/i], ['Toner', /\btoner\b/i], ['Haircare', /\b(shampoo|conditioner|hair oil|hair mask)\b/i]];
  const kind = KIND.find(([, re]) => re.test(doc.text));
  const line = kind && doc.lines.find((l) => kind[1].test(l) && l.length < 80);
  const price = /\b(mrp|price)\b[^\n]*/i.exec(doc.text);
  return {
    name: found(labelled(doc.lines, 'product(?: name)?')) ?? field(line && clean(line), 0.65), brand: found(labelled(doc.lines, 'brand|by')) ?? field(doc.lines[0] !== line && doc.lines[0]?.length < 30 ? clean(doc.lines[0]) : null, 0.4), category: field(kind?.[0] ?? 'Skincare', 0.7),
    expiryDate: found(findExpiry(doc.text, doc)), price: field(price && findAmounts(price[0], { loose: true })[0]?.value, 0.75), usage: found(labelled(doc.lines, 'how to use|directions(?: for use)?|usage', { max: 1000 })),
  };
}
function appointment(doc) {
  const t = pickTimes(doc, /\b(time|at|timing|slot)\b[^\n]{0,12}$/i);
  const who = labelled(doc.lines, 'doctor|with|provider|stylist|consultant')?.value ?? /\b(Dr\.?[ ]+[A-Z][\w.]*(?:[ ]+[A-Z][\w.]*){0,2})/.exec(doc.text)?.[1];
  const kind = /\b(dental|dentist|doctor|eye|skin|hair|salon|spa|vaccination|check-?up|consultation|service|visa|passport)\b/i.exec(doc.text)?.[1];
  const at = place(doc) ?? field(/^.*\b(clinic|hospital|salon|centre|center)\b.*$/im.exec(doc.text)?.[0]?.trim().slice(0, 150), 0.55);
  return { title: field(who ? `Appointment with ${clean(who)}` : kind ? `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} appointment` : 'Appointment', who ? 0.8 : 0.55), date: found(pickDate(doc, /\b(date|on|for|scheduled)\b[^\n]{0,25}$/i)), startTime: t.start, endTime: t.end, location: at };
}
function todo(doc) {
  const bullets = doc.lines.filter((l) => BULLET.test(l));
  const rows = (bullets.length >= 2 ? bullets : doc.lines.filter((l) => !/\b(to-?\s?do|task list|checklist|tasks|things to do)\b/i.test(l))).map((l) => clean(l.replace(BULLET, ''))).filter((l) => /\p{L}{2,}/u.test(l));
  const date = findDates(doc.text, { today: doc.today, future: true })[0];
  return { items: field(rows.slice(0, 40).map((r) => r.slice(0, 200)), bullets.length >= 2 ? 0.8 : 0.55), date: date ? found(date) : field(/\btomorrow\b/i.test(doc.text) ? addDays(doc.today, 1) : doc.today, 0.5) };
}
const EXTRACTORS = {
  interview, assessment, job, receipt, bank, recipe, skincare, appointment, todo,
  rejection: (doc) => ({ company: company(doc), title: jobTitle(doc) }),
  outfit: () => ({ occasion: field('everyday', 0.2) }),
};
/** Reads one category's fields. `doc` = { text, today, apps, accounts, categories }. Confidence is lowered when the scan was poor. */
export function extractFields(type, doc, scan = 1) {
  const lines = doc.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const raw = EXTRACTORS[type]?.({ ...doc, lines }) ?? {};
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v).map(([k, v]) => [k, { value: v.value, confidence: Math.round(v.confidence * Math.min(1, scan + 0.05) * 100) / 100 }]));
}
