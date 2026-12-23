import { defineModel, ObjectId } from '../../shared/model.js';

export const APPLICATION_STATUSES = ['interested', 'preparing', 'applied', 'assessment', 'interview', 'selected', 'rejected', 'withdrawn'];
export const JobApplication = defineModel('JobApplication', 'jobApplications', {
  company: { type: String, required: true },
  companyKey: { type: String, required: true }, // normalised name, for matching uploads to existing companies
  website: { type: String, default: '' },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  location: { type: String, default: '' },
  salary: { type: String, default: '' },
  employmentType: { type: String, default: null },
  url: { type: String, default: '' },
  appliedDate: { type: String, default: null },
  followUpDate: { type: String, default: null },
  status: { type: String, enum: APPLICATION_STATUSES, default: 'interested' },
  contactName: { type: String, default: '' },
  contactEmail: { type: String, default: '' },
  notes: { type: String, default: '' },
  attachments: { type: [ObjectId], default: [] },
  history: { type: [{ _id: false, status: String, at: Date }], default: [] },
}, (s) => { s.index({ userId: 1, status: 1 }); s.index({ userId: 1, companyKey: 1 }); });

const event = {
  applicationId: { type: ObjectId, ref: 'JobApplication', default: null },
  company: { type: String, required: true },
  url: { type: String, default: '' },
  reminders: { type: [Number], default: [1440, 60] },
  attachments: { type: [ObjectId], default: [] },
};
export const Interview = defineModel('Interview', 'interviews', {
  ...event,
  position: { type: String, default: '' },
  round: { type: String, default: '' },
  date: { type: String, required: true },
  startTime: { type: String, default: null },
  endTime: { type: String, default: null },
  mode: { type: String, enum: ['video', 'phone', 'in_person', null], default: null },
  location: { type: String, default: '' },
  interviewer: { type: String, default: '' },
  preparation: { type: String, default: '' },
  checklist: { type: [{ _id: false, id: String, title: String, done: Boolean }], default: [] },
  questions: { type: String, default: '' },
  feedback: { type: String, default: '' },
  result: { type: String, enum: ['pending', 'passed', 'rejected', 'cancelled'], default: 'pending' },
}, (s) => s.index({ userId: 1, date: 1 }));

export const Assessment = defineModel('Assessment', 'assessments', {
  ...event,
  name: { type: String, required: true },
  type: { type: String, default: '' },
  date: { type: String, default: null },
  startTime: { type: String, default: null },
  deadline: { type: String, default: null },
  deadlineTime: { type: String, default: null },
  instructions: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'submitted', 'missed'], default: 'pending' },
  result: { type: String, enum: ['pending', 'passed', 'rejected'], default: 'pending' },
}, (s) => s.index({ userId: 1, deadline: 1 }));
