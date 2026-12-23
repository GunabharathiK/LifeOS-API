import { z } from 'zod';
import { attachments, dateKey, objectId, optionalId, requiredText, text, timeKey, webUrl } from '../../shared/validation.js';
import { remindersSchema } from '../tasks/index.js';
import { APPLICATION_STATUSES } from './model.js';

const date = dateKey.nullable().optional();
const time = timeKey.nullable().optional();
export const applicationSchema = z.object({
  company: requiredText('Company', 150), website: webUrl.optional(), title: requiredText('Job title', 200), description: text(20_000).optional(), location: text().optional(), salary: text(100).optional(),
  employmentType: z.enum(['full_time', 'part_time', 'contract', 'internship', 'freelance']).nullable().optional(), url: webUrl.optional(), appliedDate: date, followUpDate: date,
  status: z.enum(APPLICATION_STATUSES).optional(), contactName: text(100).optional(), contactEmail: z.union([z.literal(''), z.email('Enter a valid email address')]).optional(), notes: text(10_000).optional(), attachments: attachments.optional(),
});
export const interviewSchema = z.object({
  applicationId: optionalId, company: requiredText('Company', 150), position: text().optional(), round: text(100).optional(), date: dateKey, startTime: time, endTime: time,
  mode: z.enum(['video', 'phone', 'in_person']).nullable().optional(), url: webUrl.optional(), location: text(300).optional(), interviewer: text(300).optional(), preparation: text(20_000).optional(),
  checklist: z.array(z.object({ id: text(40).optional(), title: requiredText('Item'), done: z.boolean().optional() })).max(50).optional(),
  questions: text(20_000).optional(), feedback: text(10_000).optional(), result: z.enum(['pending', 'passed', 'rejected', 'cancelled']).optional(), reminders: remindersSchema.optional(), attachments: attachments.optional(),
});
export const assessmentSchema = z.object({
  applicationId: optionalId, company: requiredText('Company', 150), name: requiredText('Assessment name'), type: text(100).optional(), date, startTime: time, deadline: date, deadlineTime: time, url: webUrl.optional(),
  instructions: text(10_000).optional(), status: z.enum(['pending', 'submitted', 'missed']).optional(), result: z.enum(['pending', 'passed', 'rejected']).optional(), reminders: remindersSchema.optional(), attachments: attachments.optional(),
});
export const applicationQuery = z.object({ q: text(100).optional(), status: z.enum(APPLICATION_STATUSES).optional() });
export const byApplication = z.object({ applicationId: objectId.optional() });
