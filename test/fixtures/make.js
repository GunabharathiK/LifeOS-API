/** Regenerates the sample documents used by the OCR and browser tests: node test/fixtures/make.js */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';

const out = (name, data) => writeFileSync(fileURLToPath(new URL(name, import.meta.url)), data);
function draw(w, h, { bg = '#ffffff', ink = '#222222', size = 22, step = 40 }, rows) {
  const c = createCanvas(w, h); const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h); x.fillStyle = ink;
  rows.forEach((row, i) => { const [left, right, bold] = Array.isArray(row) ? row : [row]; x.font = `${bold ? 'bold ' : ''}${size}px Arial`; x.fillText(left, 36, 60 + i * step); if (right) { x.textAlign = 'right'; x.fillText(right, w - 36, 60 + i * step); x.textAlign = 'left'; } });
  return c.toBuffer('image/png');
}
const interview = draw(760, 420, {}, [['Interview Invitation', null, true], 'Company: Zenith Technologies', 'Position: React Developer', 'Round: Technical', 'Date: 28 December 2026', 'Time: 11:00 AM', 'Mode: Google Meet', 'https://meet.google.com/abc-defg-hij']);
const receipt = draw(520, 640, { size: 20, step: 38 }, [['FRESH MART SUPERMARKET', null, true], 'Tax Invoice', ['Bill No: FM20931', 'Date: 22/12/2026'], ['Item', 'Amount'], ['Basmati Rice 5kg', '425.00'], ['Milk 1L x 2', '136.00'], ['Tomatoes 1kg', '40.00'], ['Sub Total', '601.00'], ['CGST 2.5%', '15.03'], ['SGST 2.5%', '15.02'], ['Grand Total', '631.05', true], 'Paid by UPI', 'Thank you for shopping']);
const bank = draw(900, 260, { bg: '#15181c', ink: '#e8eaed' }, ['Rs.1,250.00 debited from HDFC Bank A/c XX1234', 'on 21-12-2026 to SWIGGY LIMITED.', 'UPI Ref 635512345678.', 'Avl Bal Rs.45,210.10']);

/** A minimal PDF writer: enough for one page of text or one scanned image. */
function pdf(content, resources, extra = []) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources ${resources} >>`, [`<< /Length ${Buffer.byteLength(content)} >>`, Buffer.from(content)], ...extra];
  const parts = [Buffer.from('%PDF-1.4\n')]; const offsets = [];
  const at = () => parts.reduce((s, p) => s + p.length, 0);
  objects.forEach((o, i) => { offsets.push(at()); parts.push(Buffer.from(`${i + 1} 0 obj\n`)); if (Array.isArray(o)) parts.push(Buffer.from(`${o[0]}\nstream\n`), o[1], Buffer.from('\nendstream')); else parts.push(Buffer.from(o)); parts.push(Buffer.from('\nendobj\n')); });
  const xref = at();
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const lines = ['Coding Assessment', 'Company: Nimbus Systems', 'Assessment: Backend Challenge', 'Please complete the test before 30 December 2026, 11:59 PM.', 'https://hackerrank.com/tests/abc123'];
const scan = await sharp(receipt).jpeg({ quality: 88 }).toBuffer();
const gradient = createCanvas(600, 800); const g = gradient.getContext('2d'); const fill = g.createLinearGradient(0, 0, 600, 800); fill.addColorStop(0, '#c9b39a'); fill.addColorStop(1, '#41536b'); g.fillStyle = fill; g.fillRect(0, 0, 600, 800); g.fillStyle = '#e9e4da'; g.beginPath(); g.ellipse(300, 330, 130, 210, 0, 0, 7); g.fill();

out('interview.png', interview);
out('interview-sideways.jpg', await sharp(interview).rotate(90).jpeg({ quality: 90 }).toBuffer());
out('receipt.png', receipt);
out('bank-dark.png', bank);
out('assessment.pdf', pdf(`BT /F1 14 Tf 50 780 Td 24 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`, '<< /Font << /F1 5 0 R >> >>', ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']));
out('receipt-scan.pdf', pdf('q 520 0 0 640 37 150 cm /Im1 Do Q', '<< /XObject << /Im1 5 0 R >> >>', [[`<< /Type /XObject /Subtype /Image /Width 520 /Height 640 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${scan.length} >>`, scan]]));
out('photo.jpg', await sharp(gradient.toBuffer('image/png')).jpeg({ quality: 85 }).toBuffer());
