import { badRequest, conflict } from '../../shared/errors.js';
import { escapeRegex } from '../../shared/validation.js';
import { productSchema, products } from '../beauty/index.js';
import { applicationSchema, assessmentSchema, interviewSchema } from '../career/index.js';
import * as career from '../career/index.js';
import * as finance from '../finance/index.js';
import { PAYMENT_METHODS, createTransactionSchema } from '../finance/index.js';
import { recipeSchema, recipes } from '../food/index.js';
import { createTask, taskSchema } from '../tasks/index.js';
import * as wardrobe from '../wardrobe/index.js';
import { parseIngredient } from './extract/parsers.js';

/**
 * Every kind of document: the fields to review, and how the confirmed values become a record in its module.
 * The review screen builds its form from `fields`, so a new kind only needs an entry here and rules in extract/.
 * save(user, values, doc, { allowDuplicate }) returns where the record now lives.
 */
const f = (name, label, type = 'text', extra = {}) => ({ name, label, type, ...extra });
const half = { half: true }; const required = { required: true };
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));
const isPhoto = (doc) => doc.mimeType !== 'application/pdf';
const duplicate = (message, link) => conflict('POSSIBLE_DUPLICATE', `${message} Save it again anyway?`, { link });
const APPLICATION = f('applicationId', 'Link to application', 'application', { hint: 'Leave empty to match by company name' });
const same = (s) => new RegExp(`^${escapeRegex(s.trim())}$`, 'i');

async function saveMoney(user, type, v, doc, allowDuplicate) {
  const body = createTransactionSchema.parse({
    type, title: v.title || v.merchant || doc.originalName, amount: v.amount, date: v.date, accountId: v.accountId, categoryId: type === 'income' ? v.incomeCategoryId : v.expenseCategoryId,
    ...drop({ merchant: type === 'expense' ? v.merchant : null, paymentMethod: v.paymentMethod, reference: v.reference, notes: v.notes }), attachments: [doc.id], idempotencyKey: `document:${doc.sha256}`, allowDuplicate,
  });
  let result = await finance.createTransaction(user, body);
  // The same file posted twice returns the first entry. If that entry was deleted since, this is a fresh start.
  if (!result.created && result.transaction.deletedAt) result = await finance.createTransaction(user, { ...body, idempotencyKey: `document:${doc.id}` });
  if (!result.created) throw conflict('ALREADY_SAVED', `This exact file is already recorded as “${result.transaction.title}”. It was not added again.`, { link: `/finance/transactions?open=${result.transaction.id}` });
  const t = result.transaction;
  return { module: 'finance', recordId: t.id, label: t.title, link: `/finance/transactions?open=${t.id}` };
}
const moneyFields = [f('amount', 'Amount', 'money', { ...required, ...half }), f('date', 'Date', 'date', { ...required, ...half })];
const moneyEnd = [f('accountId', 'Account', 'account', { ...required, ...half }), f('paymentMethod', 'Payment method', 'select', { ...half, options: PAYMENT_METHODS.map((m) => [m, m === 'upi' ? 'UPI' : m[0].toUpperCase() + m.slice(1).replace('_', ' ')]) }), f('reference', 'Reference or bill number', 'text', { max: 100 }), f('notes', 'Notes', 'textarea', { max: 3000 })];

export const TYPES = {
  interview: {
    label: 'Interview invitation', destination: 'Career & Interviews, calendar and planner', module: 'career',
    fields: [f('company', 'Company', 'text', { ...required, max: 150 }), APPLICATION, f('position', 'Position', 'text', half), f('round', 'Round', 'text', { ...half, max: 100 }), f('date', 'Date', 'date', required), f('startTime', 'Starts', 'time', half), f('endTime', 'Ends', 'time', half),
      f('mode', 'Mode', 'select', { options: [['video', 'Video call'], ['phone', 'Phone'], ['in_person', 'In person']] }), f('url', 'Meeting link', 'url', { max: 2000 }), f('location', 'Location', 'text', { max: 300 }), f('interviewer', 'Interviewer', 'text', { max: 300 })],
    async save(user, v, doc, { allowDuplicate }) {
      const body = interviewSchema.parse({ ...drop(v), attachments: [doc.id] });
      const twin = !allowDuplicate && (await career.interviewsOn(user.id, body.date)).find((i) => career.companyKey(i.company) === career.companyKey(body.company) && (i.startTime ?? null) === (body.startTime ?? null));
      if (twin) throw duplicate(`An interview with ${twin.company} at that time is already in your calendar.`, `/career/interviews?open=${twin.id}`);
      const r = await career.interviews.create(user.id, body);
      return { module: 'career', recordId: r.id, label: `Interview: ${r.company}`, link: `/career/interviews?open=${r.id}` };
    },
  },
  assessment: {
    label: 'Assessment invitation', destination: 'Assessments, calendar and planner', module: 'career',
    fields: [f('company', 'Company', 'text', { ...required, max: 150 }), APPLICATION, f('name', 'Assessment', 'text', required), f('type', 'Type', 'text', { max: 100 }), f('deadline', 'Deadline', 'date', { ...required, ...half }), f('deadlineTime', 'Deadline time', 'time', half), f('url', 'Link', 'url', { max: 2000 }), f('instructions', 'Instructions', 'textarea', { max: 10_000 })],
    async save(user, v, doc, { allowDuplicate }) {
      const body = assessmentSchema.parse({ ...drop(v), attachments: [doc.id] });
      const twin = !allowDuplicate && (await career.assessmentsDue(user.id, body.deadline)).find((a) => career.companyKey(a.company) === career.companyKey(body.company));
      if (twin) throw duplicate(`An assessment for ${twin.company} with that deadline is already saved.`, `/career/assessments?open=${twin.id}`);
      const r = await career.assessments.create(user.id, body);
      return { module: 'career', recordId: r.id, label: `${r.company}: ${r.name}`, link: `/career/assessments?open=${r.id}` };
    },
  },
  job: {
    label: 'Job vacancy', destination: 'Career applications', module: 'career',
    fields: [f('company', 'Company', 'text', { ...required, max: 150 }), f('title', 'Job title', 'text', required), f('location', 'Location', 'text', half), f('salary', 'Salary', 'text', { ...half, max: 100 }), f('employmentType', 'Employment type', 'select', { options: [['full_time', 'Full time'], ['part_time', 'Part time'], ['contract', 'Contract'], ['internship', 'Internship'], ['freelance', 'Freelance']] }),
      f('url', 'Job link', 'url', { max: 2000 }), f('contactName', 'Contact', 'text', { ...half, max: 100 }), f('contactEmail', 'Contact email', 'email', half), f('description', 'Description', 'textarea', { max: 20_000 })],
    async save(user, v, doc, { allowDuplicate }) {
      const body = applicationSchema.parse({ ...drop(v), attachments: [doc.id] });
      const twin = !allowDuplicate && (await career.findApplication(user.id, body.company, same(body.title)));
      if (twin) throw duplicate(`${twin.company}: ${twin.title} is already in your applications.`, `/career?open=${twin.id}`);
      const r = await career.applications.create(user.id, body);
      return { module: 'career', recordId: r.id, label: `${r.company}: ${r.title}`, link: `/career?open=${r.id}` };
    },
  },
  rejection: {
    label: 'Rejection', destination: 'Marks the application as rejected', module: 'career',
    fields: [f('company', 'Company', 'text', { ...required, max: 150 }), APPLICATION, f('title', 'Job title', 'text', required)],
    async save(user, v, doc) {
      const linked = v.applicationId ? await career.applications.get(user.id, v.applicationId) : await career.findByCompany(user.id, v.company);
      const r = linked
        ? await career.applications.update(user.id, linked.id, { status: 'rejected', attachments: [...linked.attachments.filter((a) => String(a) !== doc.id), doc.id] })
        : await career.applications.create(user.id, applicationSchema.parse({ company: v.company, title: v.title, status: 'rejected', attachments: [doc.id] }));
      return { module: 'career', recordId: r.id, label: `${r.company}: rejected`, link: `/career?open=${r.id}` };
    },
  },
  receipt: {
    label: 'Bill or receipt', destination: 'Expense & Finance', module: 'finance',
    fields: [...moneyFields, f('title', 'What was it for?', 'text', { ...required, max: 150 }), f('merchant', 'Merchant', 'text', { max: 100 }), f('expenseCategoryId', 'Category', 'expenseCategory', { ...required, ...half }), ...moneyEnd],
    save: (user, v, doc, { allowDuplicate }) => saveMoney(user, 'expense', v, doc, allowDuplicate),
  },
  bank: {
    label: 'Bank or UPI transaction', destination: 'Expense & Finance', module: 'finance',
    fields: [f('type', 'Money went', 'select', { ...required, options: [['expense', 'Out (expense)'], ['income', 'In (income)']] }), ...moneyFields, f('title', 'Paid to or received from', 'text', { ...required, max: 150 }), f('expenseCategoryId', 'Category', 'expenseCategory', { ...required, ...half, when: { type: 'expense' } }), f('incomeCategoryId', 'Category', 'incomeCategory', { ...required, ...half, when: { type: 'income' } }), ...moneyEnd],
    save(user, v, doc, { allowDuplicate }) {
      if (!['income', 'expense'].includes(v.type)) throw badRequest('Choose whether money came in or went out', [{ field: 'type', message: 'Choose one' }]);
      return saveMoney(user, v.type, v, doc, allowDuplicate);
    },
  },
  skincare: {
    label: 'Skincare or beauty product', destination: 'Beauty & Self Care', module: 'beauty',
    fields: [f('name', 'Product', 'text', required), f('brand', 'Brand', 'text', { ...half, max: 100 }), f('category', 'Category', 'text', { ...half, max: 50 }), f('price', 'Price', 'money', half), f('purchaseDate', 'Bought on', 'date', half), f('expiryDate', 'Expires on', 'date'), f('usage', 'How to use', 'textarea', { max: 2000 })],
    async save(user, v, doc, { allowDuplicate }) {
      const body = productSchema.parse({ ...drop(v), ...(isPhoto(doc) && { photoId: doc.id }) });
      const [twin] = allowDuplicate ? [] : await products.list(user.id, { name: same(body.name), finished: false });
      if (twin) throw duplicate(`${twin.name} is already in your products.`, `/beauty/products?open=${twin.id}`);
      const r = await products.create(user.id, body);
      return { module: 'beauty', recordId: r.id, label: r.name, link: `/beauty/products?open=${r.id}` };
    },
  },
  recipe: {
    label: 'Recipe', destination: 'Food & Cooking', module: 'food',
    fields: [f('name', 'Recipe', 'text', required), f('servings', 'Serves', 'number', { ...half, min: 1, max: 100 }), f('cookMinutes', 'Minutes', 'number', { ...half, max: 2880 }), f('ingredients', 'Ingredients', 'lines', { hint: 'One per line, such as 200 g lentils' }), f('steps', 'Steps', 'lines')],
    async save(user, v, doc, { allowDuplicate }) {
      const body = recipeSchema.parse({ ...drop(v), ingredients: (v.ingredients ?? []).map(parseIngredient).filter((i) => i.name), ...(isPhoto(doc) && { photoId: doc.id }) });
      const [twin] = allowDuplicate ? [] : await recipes.list(user.id, { name: same(body.name) });
      if (twin) throw duplicate(`You already have a recipe called ${twin.name}.`, `/food/recipes?open=${twin.id}`);
      const r = await recipes.create(user.id, body);
      return { module: 'food', recordId: r.id, label: r.name, link: `/food/recipes?open=${r.id}` };
    },
  },
  outfit: {
    label: 'Outfit inspiration', destination: 'Outfit Planner', module: 'wardrobe', imageOnly: true,
    fields: [f('name', 'Name', 'text', { ...required, max: 100 }), f('occasion', 'Occasion', 'select', { ...required, options: wardrobe.OCCASIONS.map((o) => [o, o[0].toUpperCase() + o.slice(1)]) }), f('notes', 'Notes', 'textarea', { max: 2000 })],
    async save(user, v, doc) {
      if (!isPhoto(doc)) throw badRequest('Outfit ideas need a photo, not a PDF');
      const r = await wardrobe.outfits.create(user.id, { name: v.name, occasion: v.occasion, notes: v.notes ?? '', photoId: doc.id });
      return { module: 'wardrobe', recordId: r.id, label: r.name, link: `/outfits/combinations?open=${r.id}` };
    },
  },
  appointment: {
    label: 'Appointment', destination: 'Calendar', module: 'calendar',
    fields: [f('title', 'Title', 'text', required), f('date', 'Date', 'date', required), f('startTime', 'Starts', 'time', half), f('endTime', 'Ends', 'time', half), f('location', 'Location', 'text', { max: 300 }), f('notes', 'Notes', 'textarea')],
    async save(user, v) {
      const r = await createTask(user, taskSchema.parse({ title: v.title, kind: 'event', category: 'Personal', date: v.date, startTime: v.startTime || null, endTime: v.endTime || null, description: v.location ?? '', notes: v.notes ?? '', reminders: [1440, 60] }));
      return { module: 'calendar', recordId: String(r.taskId), label: v.title, link: `/planner?date=${v.date}` };
    },
  },
  todo: {
    label: 'To-do list', destination: 'Daily Planner', module: 'planner',
    fields: [f('date', 'Date', 'date', required), f('items', 'Tasks', 'lines', { ...required, hint: 'One task per line' })],
    async save(user, v) {
      const rows = (v.items ?? []).map((title) => taskSchema.parse({ title, date: v.date, category: 'Personal' }));
      if (!rows.length) throw badRequest('Add at least one task', [{ field: 'items', message: 'Add at least one task' }]);
      const made = [];
      for (const r of rows) made.push(await createTask(user, r));
      return { module: 'planner', recordId: String(made[0].taskId), label: `${rows.length} ${rows.length === 1 ? 'task' : 'tasks'}`, link: `/planner?date=${v.date}` };
    },
  },
  other: { label: 'Something else', destination: 'Kept in your documents', module: 'documents', fields: [], save: async (_u, _v, doc) => ({ module: 'documents', recordId: null, label: 'Original kept', link: `/upload/${doc.id}` }) },
};
export const typeList = () => Object.entries(TYPES).map(([key, { label, destination, fields, imageOnly }]) => ({ key, label, destination, fields, imageOnly: !!imageOnly }));
