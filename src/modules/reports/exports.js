import { todayKey } from '../../shared/dates.js';
import * as career from '../career/index.js';
import * as finance from '../finance/index.js';
import * as food from '../food/index.js';
import * as habits from '../habits/index.js';
import { taskReport } from './service.js';

/** Quotes a cell. A leading = + - @ would run as a formula in a spreadsheet, so text cells starting that way get an apostrophe. */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
const csv = (rows) => `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
const rupees = (n) => n / 100;
async function allTransactions(user, from, to) {
  const out = [];
  for (let page = 1, pages = 1; page <= pages; page++) { const r = await finance.listTransactions(user.id, { from, to, page, limit: 100 }); out.push(...r.items); pages = r.pages; }
  return out.reverse();
}
const EXPORTS = {
  async tasks(user, from, to) { const { daily } = await taskReport(user, from, to); return [['Date', 'Tasks', 'Completed', 'Skipped', 'Completion %'], ...daily.map((d) => [d.date, d.total, d.completed, d.skipped, d.percent])]; },
  async habits(user, from, to) { return [['Habit', 'Days done', 'Days due', 'Consistency %'], ...(await habits.reportData(user, from, to)).map((h) => [h.name, h.done, h.due, h.percent])]; },
  async career(user, from, to) {
    const [apps, events] = await Promise.all([career.applications.list(user.id), career.interviews.list(user.id)]);
    const day = (a) => a.appliedDate ?? todayKey(user.timezone, a.createdAt);
    const within = (d) => d >= from && d <= to;
    return [['Kind', 'Date', 'Company', 'Position', 'Status or result'], ...apps.filter((a) => within(day(a))).map((a) => ['Application', day(a), a.company, a.title, a.status]), ...events.filter((i) => within(i.date)).map((i) => ['Interview', i.date, i.company, i.position, i.result])];
  },
  async food(user, from, to) { return [['Date', 'Meal', 'Dish', 'People'], ...(await food.mealsBetween(user.id, from, to)).map((m) => [m.date, m.meal, m.title, m.servings])]; },
  async finance(user, from, to) {
    const [rows, names] = await Promise.all([allTransactions(user, from, to), finance.names(user.id)]);
    return [['Date', 'Type', 'Title', 'Amount', 'Account', 'To account', 'Category', 'Merchant', 'Payment method', 'Reference', 'Notes'], ...rows.map((t) => [t.date, t.type, t.title, rupees(t.amount), names.get(String(t.accountId)), names.get(String(t.toAccountId)), names.get(String(t.categoryId)), t.merchant, t.paymentMethod, t.reference, t.notes])];
  },
};
export const SECTIONS = Object.keys(EXPORTS);
export const exportCsv = async (user, section, from, to) => csv(await EXPORTS[section](user, from, to));
