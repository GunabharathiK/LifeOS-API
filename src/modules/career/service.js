import { randomUUID } from 'node:crypto';
import { on } from '../../shared/bus.js';
import { createCrudService } from '../../shared/crud.js';
import { addDays, timeKey, todayKey } from '../../shared/dates.js';
import { badRequest } from '../../shared/errors.js';
import { contains } from '../../shared/validation.js';
import * as activity from '../activity/index.js';
import * as files from '../files/index.js';
import { removeLinked, syncLinked } from '../tasks/index.js';
import { Assessment, Interview, JobApplication } from './model.js';

const SUFFIX = /\b(pvt|private|ltd|limited|inc|llc|llp|corp|corporation|technologies|technology|solutions|services|india|group|company|co)\b/g;
export function companyKey(name) {
  const base = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return base.replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim() || base;
}
export const findByCompany = (userId, company) => JobApplication.findOne({ userId, companyKey: companyKey(company) }).sort({ updatedAt: -1 });

// Used to spot a repeat before saving something read from a document.
export const interviewsOn = (userId, date) => Interview.find({ userId, date, result: { $ne: 'cancelled' } });
export const assessmentsDue = (userId, deadline) => Assessment.find({ userId, deadline });
export const findApplication = (userId, company, title) => JobApplication.findOne({ userId, companyKey: companyKey(company), title });

export const applications = createCrudService(JobApplication, {
  label: 'Job application', sort: { updatedAt: -1 }, searchFields: ['company', 'title', 'location', 'notes'],
  async check(doc, { userId, before }) {
    doc.companyKey = companyKey(doc.company);
    if (!before || before.status !== doc.status) doc.history.push({ status: doc.status, at: new Date() });
    if (doc.isModified('attachments')) await files.assertOwned(userId, doc.attachments);
  },
  async afterSave(doc, { userId, isNew, before }) {
    const open = !['selected', 'rejected', 'withdrawn'].includes(doc.status);
    await syncLinked(userId, { module: 'career', recordId: doc.id, key: 'followup' }, doc.followUpDate && open
      ? { title: `Follow up with ${doc.company}`, description: doc.title, date: doc.followUpDate, category: 'Career', reminders: [0] } : null);
    if (isNew || before.status !== doc.status) {
      await activity.record(userId, { module: 'career', action: isNew ? 'created' : 'status', recordId: doc.id, summary: `${doc.company}: ${doc.title} is now ${doc.status}`, data: { from: before?.status ?? null, to: doc.status } });
    }
  },
  async afterDelete(doc, { userId }) {
    await removeLinked(userId, { module: 'career', recordId: doc.id });
    await Promise.all([Interview, Assessment].map((M) => M.updateMany({ userId, applicationId: doc._id }, { applicationId: null })));
  },
});

async function checkEvent(doc, { userId }) {
  if (doc.isModified('attachments')) await files.assertOwned(userId, doc.attachments);
  if (doc.applicationId) { if (doc.isModified('applicationId')) await applications.get(userId, doc.applicationId); }
  else if (doc.isNew) doc.applicationId = (await findByCompany(userId, doc.company))?._id ?? null;
}
/** Moves an application forward when an interview or assessment is added, never backwards. */
async function advance(userId, applicationId, status) {
  if (!applicationId) return;
  const app = await applications.get(userId, applicationId);
  const order = ['interested', 'preparing', 'applied', 'assessment', 'interview'];
  if (order.includes(app.status) && order.indexOf(app.status) < order.indexOf(status)) await applications.update(userId, app.id, { status });
}

export const interviews = createCrudService(Interview, {
  label: 'Interview', sort: { date: -1, startTime: -1 },
  async check(doc, ctx) {
    if (doc.endTime && (!doc.startTime || doc.endTime <= doc.startTime)) throw badRequest('End time must be after start time', [{ field: 'endTime', message: 'Must be after the start time' }]);
    doc.checklist = doc.checklist.map((c) => ({ id: c.id || randomUUID(), title: c.title, done: !!c.done }));
    await checkEvent(doc, ctx);
  },
  async afterSave(doc, { userId, isNew }) {
    await syncLinked(userId, { module: 'career', recordId: doc.id, key: 'interview' }, doc.result === 'cancelled' ? null : {
      title: `Interview: ${doc.company}${doc.round ? `, ${doc.round}` : ''}`, description: [doc.position, doc.location].filter(Boolean).join(', '), kind: 'event', category: 'Career', priority: 'high',
      date: doc.date, startTime: doc.startTime, endTime: doc.endTime, reminders: doc.reminders,
    });
    if (isNew) await advance(userId, doc.applicationId, 'interview');
  },
  afterDelete: (doc, { userId }) => removeLinked(userId, { module: 'career', recordId: doc.id }),
});

export const assessments = createCrudService(Assessment, {
  label: 'Assessment', sort: { deadline: -1, date: -1 },
  async check(doc, ctx) {
    if (!doc.date && !doc.deadline) throw badRequest('Add an assessment date or a deadline', [{ field: 'deadline', message: 'Add a date or a deadline' }]);
    if (doc.date && doc.deadline && doc.deadline < doc.date) throw badRequest('The deadline is before the assessment date', [{ field: 'deadline', message: 'Must be on or after the assessment date' }]);
    await checkEvent(doc, ctx);
  },
  async afterSave(doc, { userId, isNew }) {
    const src = (key) => ({ module: 'career', recordId: doc.id, key });
    const base = { category: 'Career', priority: 'high', reminders: doc.reminders, description: doc.name };
    const open = doc.status === 'pending';
    // With no separate sitting date, the deadline is the only entry.
    await syncLinked(userId, src('assessment'), doc.date ? { ...base, title: `Assessment: ${doc.company}`, kind: 'event', date: doc.date, startTime: doc.startTime } : null);
    if (open || doc.status === 'missed') await syncLinked(userId, src('deadline'), doc.deadline ? { ...base, title: `Submit ${doc.name} (${doc.company})`, date: doc.deadline, startTime: doc.deadlineTime } : null);
    if (isNew) await advance(userId, doc.applicationId, 'assessment');
  },
  afterDelete: (doc, { userId }) => removeLinked(userId, { module: 'career', recordId: doc.id }),
});

// Ticking off "Submit ..." anywhere marks the assessment as submitted.
on('task.status', async ({ user, module, recordId, key, status }) => {
  if (module !== 'career' || key !== 'deadline') return;
  await Assessment.updateOne({ _id: recordId, userId: user.id }, { status: status === 'completed' ? 'submitted' : 'pending' });
});

export async function applicationDetail(userId, id) {
  const application = await applications.get(userId, id);
  const [i, a, history] = await Promise.all([interviews.list(userId, { applicationId: id }), assessments.list(userId, { applicationId: id }), activity.list(userId, { module: 'career', recordId: id })]);
  return { application, interviews: i, assessments: a, history };
}
export async function upcoming(user, today) {
  const until = addDays(today, 30);
  const [i, a] = await Promise.all([
    Interview.find({ userId: user.id, result: 'pending', date: { $gte: today, $lte: until } }).sort({ date: 1, startTime: 1 }).limit(8),
    Assessment.find({ userId: user.id, status: 'pending', $or: [{ deadline: { $gte: today, $lte: until } }, { deadline: null, date: { $gte: today, $lte: until } }] }).sort({ deadline: 1, date: 1 }).limit(5),
  ]);
  const time = timeKey(user.timezone);
  return { interviews: i.filter((x) => x.date > today || !x.startTime || (x.endTime ?? x.startTime) >= time).slice(0, 5), assessments: a };
}
export async function search(user, q) {
  const re = contains(q);
  const [apps, ivs, ass] = await Promise.all([
    JobApplication.find({ userId: user.id, $or: [{ company: re }, { title: re }, { notes: re }] }).limit(6),
    Interview.find({ userId: user.id, $or: [{ company: re }, { position: re }] }).sort({ date: -1 }).limit(4),
    Assessment.find({ userId: user.id, $or: [{ company: re }, { name: re }] }).limit(4),
  ]);
  return [
    ...apps.map((a) => ({ title: `${a.company}: ${a.title}`, subtitle: 'Application', link: `/career?open=${a.id}` })),
    ...ivs.map((i) => ({ title: `Interview: ${i.company}`, subtitle: i.date, link: `/career/interviews?open=${i.id}` })),
    ...ass.map((a) => ({ title: `${a.company}: ${a.name}`, subtitle: 'Assessment', link: `/career/assessments?open=${a.id}` })),
  ];
}
/** Counts for reports. Applications count from the applied date, or the created date if none was set. */
export async function reportData(user, from, to) {
  const [apps, ivs, ass] = await Promise.all([
    JobApplication.find({ userId: user.id }).lean(), Interview.find({ userId: user.id, date: { $gte: from, $lte: to } }).lean(), Assessment.find({ userId: user.id }).lean(),
  ]);
  const inRange = (d) => d && d >= from && d <= to;
  const tally = (rows, f) => rows.reduce((m, r) => ({ ...m, [r[f]]: (m[r[f]] ?? 0) + 1 }), {});
  const mine = apps.filter((a) => inRange(a.appliedDate ?? todayKey(user.timezone, a.createdAt)));
  return { applications: { total: mine.length, byStatus: tally(mine, 'status') }, interviews: { total: ivs.length, byResult: tally(ivs, 'result') }, assessments: { total: ass.filter((a) => inRange(a.deadline ?? a.date)).length } };
}
/** Records that refer to a stored file, for My Files. */
export async function fileUses(userId, id) {
  const where = { userId, attachments: id };
  const [apps, talks, tests] = await Promise.all([JobApplication.find(where), Interview.find(where), Assessment.find(where)]);
  return [
    ...apps.map((a) => ({ label: `${a.company}: ${a.title}`, link: `/career?open=${a.id}` })), ...talks.map((i) => ({ label: `Interview: ${i.company}`, link: `/career/interviews?open=${i.id}` })),
    ...tests.map((a) => ({ label: `${a.company}: ${a.name}`, link: `/career/assessments?open=${a.id}` })),
  ];
}
