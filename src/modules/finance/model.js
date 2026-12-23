import { defineModel, ObjectId } from '../../shared/model.js';

// All amounts are integers in minor units (paise).
export const ACCOUNT_TYPES = ['cash', 'savings', 'current', 'upi', 'debit_card', 'credit_card', 'custom'];
export const PAYMENT_METHODS = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'cheque', 'other'];
export const Account = defineModel('Account', 'accounts', {
  name: { type: String, required: true }, type: { type: String, enum: ACCOUNT_TYPES, required: true }, institution: { type: String, default: '' },
  openingBalance: { type: Number, default: 0 }, // negative for money owed on a credit card
  currentBalance: { type: Number, default: 0 }, // changed only together with a ledger entry, in one database transaction
  status: { type: String, enum: ['active', 'closed'], default: 'active' }, notes: { type: String, default: '' },
}, (s) => s.index({ userId: 1, status: 1 }));

export const Transaction = defineModel('Transaction', 'transactions', {
  type: { type: String, enum: ['income', 'expense', 'transfer'], required: true }, title: { type: String, required: true }, amount: { type: Number, required: true, min: 1 }, date: { type: String, required: true },
  accountId: { type: ObjectId, ref: 'Account', required: true }, // receives income, pays expenses and transfers
  toAccountId: { type: ObjectId, ref: 'Account', default: null }, categoryId: { type: ObjectId, ref: 'Category', default: null },
  paymentMethod: { type: String, enum: [...PAYMENT_METHODS, null], default: null }, merchant: { type: String, default: '' }, reference: { type: String, default: '' }, notes: { type: String, default: '' }, attachments: { type: [ObjectId], default: [] },
  source: { type: Object, default: null }, // { module, recordId }
  idempotencyKey: { type: String }, deletedAt: { type: Date, default: null },
}, (s) => {
  s.index({ userId: 1, date: -1, createdAt: -1 });
  s.index({ userId: 1, accountId: 1, date: -1 });
  // Deleted entries keep their key, so a deleted recurring entry is not created again.
  s.index({ userId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
});
export const Budget = defineModel('Budget', 'budgets', { month: { type: String, required: true }, overall: { type: Number, default: null }, limits: { type: [{ _id: false, categoryId: ObjectId, amount: Number }], default: [] } }, (s) => s.index({ userId: 1, month: 1 }, { unique: true }));
export const SavingsGoal = defineModel('SavingsGoal', 'savingsGoals', {
  name: { type: String, required: true }, targetAmount: { type: Number, required: true }, targetDate: { type: String, default: null }, savedAmount: { type: Number, default: 0 },
  contributions: { type: [{ _id: false, id: String, amount: Number, date: String, note: String }], default: [] }, notes: { type: String, default: '' },
});
export const RecurringTransaction = defineModel('RecurringTransaction', 'recurringTransactions', {
  type: { type: String, enum: ['income', 'expense'], required: true }, title: { type: String, required: true }, amount: { type: Number, required: true }, accountId: { type: ObjectId, required: true }, categoryId: { type: ObjectId, required: true },
  paymentMethod: { type: String, default: null }, merchant: { type: String, default: '' }, notes: { type: String, default: '' }, date: { type: String, required: true }, recurrence: { type: Object, required: true }, reminders: { type: [Number], default: [1440] },
  autoPost: { type: Boolean, default: false }, active: { type: Boolean, default: true }, postedThrough: { type: String, required: true }, // automatic posting has handled every date up to this one
}, (s) => s.index({ active: 1, autoPost: 1 }));
