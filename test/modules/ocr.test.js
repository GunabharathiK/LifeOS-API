import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { classify } from '../../src/modules/documents/extract/classify.js';
import { extractFields } from '../../src/modules/documents/extract/extract.js';
import { readDocument, stopOcr } from '../../src/modules/documents/ocr.js';

const fixture = (n) => fs.readFileSync(new URL(`../fixtures/${n}`, import.meta.url));
const mime = (n) => (n.endsWith('.pdf') ? 'application/pdf' : n.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
async function read(name) {
  const r = await readDocument(fixture(name), mime(name));
  const type = classify(r.text, { isImage: !name.endsWith('.pdf') }).type;
  const fields = extractFields(type, { text: r.text, today: '2026-12-23', apps: [], accounts: [], categories: [{ id: 'g', kind: 'expense', key: 'groceries' }, { id: 'f', kind: 'expense', key: 'food' }] }, r.confidence);
  return { ...r, type, values: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.value])) };
}
afterAll(stopOcr);

describe('reading real files', () => {
  const invite = { company: 'Zenith Technologies', position: 'React Developer', date: '2026-12-28', startTime: '11:00', mode: 'video' };
  it('screenshot of an interview invitation', async () => { const r = await read('interview.png'); expect(r.type).toBe('interview'); expect(r.values).toMatchObject(invite); expect(r.confidence).toBeGreaterThan(0.8); }, 60_000);
  it('the same screenshot turned sideways', async () => { const r = await read('interview-sideways.jpg'); expect(r.values).toMatchObject(invite); }, 60_000);
  it('a two-column receipt keeps names and prices on one row', async () => { const r = await read('receipt.png'); expect(r.type).toBe('receipt'); expect(r.values).toMatchObject({ merchant: 'FRESH MART SUPERMARKET', amount: 63105, date: '2026-12-22', reference: 'FM20931', expenseCategoryId: 'g', paymentMethod: 'upi' }); }, 60_000);
  it('a dark-mode bank message', async () => { const r = await read('bank-dark.png'); expect(r.type).toBe('bank'); expect(r.values).toMatchObject({ type: 'expense', amount: 125000, date: '2026-12-21', reference: '635512345678' }); }, 60_000);
  it('a digital PDF without OCR', async () => { const r = await read('assessment.pdf'); expect(r.engine).toBe('pdf-text'); expect(r.type).toBe('assessment'); expect(r.values).toMatchObject({ company: 'Nimbus Systems', name: 'Backend Challenge', deadline: '2026-12-30', deadlineTime: '23:59' }); }, 60_000);
  it('a scanned PDF through OCR', async () => { const r = await read('receipt-scan.pdf'); expect(r.engine).toBe('ocr'); expect(r.values).toMatchObject({ amount: 63105, date: '2026-12-22' }); }, 60_000);
  it('a photo without writing gives no text and no invented details', async () => { const r = await read('photo.jpg'); expect(r.text).toBe(''); expect(r.type).toBe('outfit'); }, 60_000);
  it('a damaged PDF fails with a clear message', async () => { await expect(readDocument(Buffer.from('%PDF-1.4\nnonsense\n%%EOF'), 'application/pdf')).rejects.toThrow(/damaged/); }, 60_000);
});
