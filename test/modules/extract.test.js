import { describe, expect, it } from 'vitest';
import { classify } from '../../src/modules/documents/extract/classify.js';
import { extractFields } from '../../src/modules/documents/extract/extract.js';
import { findAmounts, findDates, findExpiry, findTimes, maskSecrets, parseIngredient } from '../../src/modules/documents/extract/parsers.js';

const today = '2026-12-23';
const base = { today, apps: [], accounts: [{ id: 'acc1', name: 'HDFC Savings', institution: 'HDFC Bank', status: 'active' }, { id: 'acc2', name: 'Wallet', status: 'active' }], categories: [['expense', 'groceries'], ['expense', 'food'], ['expense', 'other'], ['income', 'salary'], ['income', 'other_income']].map(([kind, key]) => ({ id: key, kind, key })) };
const read = (text, over = {}) => { const c = classify(text); const f = extractFields(c.type, { ...base, text, ...over }); return { kind: c.type, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value])) }; };

describe('parsers', () => {
  it('reads dates in common formats, day first', () => {
    const v = (t, o) => findDates(t, { today, ...o }).map((d) => d.value);
    for (const t of ['28 December 2026', 'Dec 28, 2026', '28/12/2026', '2026-12-28', '28-Dec-26', '28th Dec, 2026', 'December 28th 2026', '28.12.2026', '12/28/2026']) expect(v(t), t).toEqual(['2026-12-28']);
    expect(v('5/1/2027')).toEqual(['2027-01-05']);
    expect(v('5 January', { future: true })).toEqual(['2027-01-05']);
    expect(v('5 January', { future: false })).toEqual(['2026-01-05']);
    expect(v('28 December 11:00', { future: true })).toEqual(['2026-12-28']);
    expect(v('31/02/2026 and 99/99/2026 and version 1.2.3')).toEqual([]);
  });
  it('reads times and ranges', () => {
    const v = (t) => findTimes(t).map((x) => x.value);
    expect(v('11:00 AM')).toEqual(['11:00']); expect(v('at 3 pm')).toEqual(['15:00']); expect(v('12:15 a.m.')).toEqual(['00:15']); expect(v('14:30 IST')).toEqual(['14:30']);
    expect(v('2:00 - 3:00 PM')).toEqual(['14:00', '15:00']); expect(v('11:00 - 12:30 PM')).toEqual(['11:00', '12:30']); expect(v('13 PM 25:00')).toEqual([]);
  });
  it('reads rupee amounts as paise', () => {
    const v = (t, o) => findAmounts(t, o).map((x) => x.value);
    expect(v('₹1,23,456.50 Rs. 99 INR 5000 450/-')).toEqual([12345650, 9900, 500000, 45000]);
    expect(v('Total 452.00', { loose: true })).toEqual([45200]); expect(v('Total 452.00')).toEqual([]);
  });
  it('reads expiry, ingredients and removes secrets', () => {
    expect(findExpiry('EXP 02/2028', { today }).value).toBe('2028-02-29'); expect(findExpiry('Expiry date: 15/06/2027', { today }).value).toBe('2027-06-15'); expect(findExpiry('MFG 01/2026 Best before 24 months', { today }).value).toBe('2028-01-31');
    expect(parseIngredient('1 1/2 cups rice')).toEqual({ name: 'rice', quantity: 1.5, unit: 'cups' }); expect(parseIngredient('Lentils - 200 gm')).toEqual({ name: 'Lentils', quantity: 200, unit: 'g' });
    expect(parseIngredient('½ tsp salt')).toEqual({ name: 'salt', quantity: 0.5, unit: 'tsp' }); expect(parseIngredient('2 onions')).toEqual({ name: 'onions', quantity: 2, unit: '' }); expect(parseIngredient('Salt to taste').quantity).toBeNull();
    const m = maskSecrets('Card 4111 1111 1111 1111 CVV: 123 OTP is 445566 UPI ref 123456789012');
    expect(m).not.toMatch(/4111 1111|: 123|445566/); expect(m).toContain('123456789012');
  });
});
describe('documents', () => {
  it('interview invitation from the brief', () => {
    expect(read('Interview Invitation\nCompany: Zenith Technologies\nPosition: React Developer\nInterview Date: 28 December 2026\nTime: 11:00 AM\nMode: Google Meet\nhttps://meet.google.com/abc-defg-hij'))
      .toMatchObject({ kind: 'interview', company: 'Zenith Technologies', position: 'React Developer', date: '2026-12-28', startTime: '11:00', mode: 'video', url: 'https://meet.google.com/abc-defg-hij' });
  });
  it('interview written as an email, linked to a known company', () => {
    const text = 'Dear Candidate,\nThank you for applying. We received your application on 10 December 2026.\nWe are pleased to invite you for a technical interview for the role of Frontend Engineer at Acme Labs.\nIt is scheduled on Monday, 4 January 2027 from 2:00 to 3:00 PM on Zoom.\nRegards,\nAcme Labs HR Team';
    expect(read(text)).toMatchObject({ kind: 'interview', company: 'Acme Labs', position: 'Frontend Engineer', date: '2027-01-04', startTime: '14:00', endTime: '15:00' });
    expect(read(text, { apps: [{ company: 'Acme Labs Pvt Ltd', companyKey: 'acme labs' }] }).company).toBe('Acme Labs Pvt Ltd');
  });
  it('assessment, rejection and vacancy', () => {
    expect(read('Coding Assessment\nCompany: Nimbus\nPlease complete the test on HackerRank before 30 December 2026, 11:59 PM.\nhttps://hackerrank.com/t/1')).toMatchObject({ kind: 'assessment', company: 'Nimbus', deadline: '2026-12-30', deadlineTime: '23:59', url: 'https://hackerrank.com/t/1' });
    expect(read('Thank you for your interview for the Data Analyst position at Orbit Systems. Unfortunately, we have decided not to move forward with your application.')).toMatchObject({ kind: 'rejection', company: 'Orbit Systems', title: 'Data Analyst' });
    expect(read('We are hiring!\nCompany: Lumen\nRole: UI Designer\nLocation: Pune\nSalary: 8 - 12 LPA\nFull-time\nRequirements: 2+ years experience\nApply at https://lumen.example/jobs')).toMatchObject({ kind: 'job', company: 'Lumen', title: 'UI Designer', location: 'Pune', salary: '8 - 12 LPA', employmentType: 'full_time' });
  });
  it('grocery bill takes the grand total, not the subtotal, tax or cash given', () => {
    expect(read('FRESH MART SUPERMARKET\nTax Invoice\nBill No: FM20931\nDate: 22/12/2026  Time: 18:42\nRice 5kg   1   425.00\nMilk 1L    2   136.00\nTotal Qty: 3\nSub Total   561.00\nCGST 2.5%   14.03\nGrand Total   589.05\nPaid by UPI\nThank you for shopping'))
      .toMatchObject({ kind: 'receipt', merchant: 'FRESH MART SUPERMARKET', amount: 58905, date: '2026-12-22', reference: 'FM20931', expenseCategoryId: 'groceries', paymentMethod: 'upi' });
  });
  it('bank messages: debit ignores the balance, credit becomes income', () => {
    expect(read('Rs.1,250.00 debited from HDFC Bank A/c XX1234 on 21-12-26 to SWIGGY. UPI Ref 635512345678. Avl Bal Rs.45,210.10')).toMatchObject({ kind: 'bank', type: 'expense', amount: 125000, date: '2026-12-21', reference: '635512345678', accountId: 'acc1', expenseCategoryId: 'food' });
    expect(read('INR 85,000.00 credited to HDFC Bank A/c XX1234 on 01/12/2026 towards SALARY. Avl Bal INR 1,02,000.00')).toMatchObject({ kind: 'bank', type: 'income', amount: 8500000, date: '2026-12-01', incomeCategoryId: 'salary' });
  });
  it('recipe, product, appointment and to-do list', () => {
    expect(read('Dal Tadka\nServes 4\nCook time: 30 minutes\nIngredients\n- 200 g lentils\n- 1 tsp cumin\nMethod\n1. Boil the lentils\n2. Fry the cumin and stir in')).toMatchObject({ kind: 'recipe', name: 'Dal Tadka', servings: 4, cookMinutes: 30, ingredients: ['200 g lentils', '1 tsp cumin'], steps: ['Boil the lentils', 'Fry the cumin and stir in'] });
    expect(read('Glowlab\nVitamin C Face Serum\nNet Vol 30 ml\nMRP Rs. 599\nEXP 12/2027')).toMatchObject({ kind: 'skincare', name: 'Vitamin C Face Serum', brand: 'Glowlab', category: 'Serum', price: 59900, expiryDate: '2027-12-31' });
    expect(read('Appointment Confirmed\nCity Dental Clinic\nDr. Mehta\nDate: 29 December 2026\nTime: 5:30 PM')).toMatchObject({ kind: 'appointment', title: 'Appointment with Dr. Mehta', date: '2026-12-29', startTime: '17:30' });
    expect(read('To do\n- Buy milk\n- Call the bank\n- Submit form')).toMatchObject({ kind: 'todo', items: ['Buy milk', 'Call the bank', 'Submit form'], date: today });
  });
  it('does not guess when there is nothing to go on', () => {
    expect(classify('', { isImage: true })).toMatchObject({ type: 'outfit' }); expect(classify('', { isImage: true }).confidence).toBeLessThan(0.5);
    expect(classify('lorem ipsum dolor')).toMatchObject({ type: 'other' }); expect(extractFields('interview', { ...base, text: 'hello' })).toEqual({});
  });
});
