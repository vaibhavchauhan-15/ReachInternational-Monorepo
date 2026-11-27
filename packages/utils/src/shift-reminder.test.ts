import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanPhoneNumber,
  formatWhatsAppPhone,
  buildCallUrl,
  buildShiftReminderMessage,
  buildWhatsAppUrl,
} from './shift.ts';

test('cleanPhoneNumber handles various phone number formats', () => {
  assert.equal(cleanPhoneNumber(''), '');
  assert.equal(cleanPhoneNumber(null), '');
  assert.equal(cleanPhoneNumber(undefined), '');
  assert.equal(cleanPhoneNumber('+91 98765-43210'), '+919876543210');
  assert.equal(cleanPhoneNumber('9876543210'), '9876543210');
  assert.equal(cleanPhoneNumber('09876 543 210'), '09876543210');
});

test('formatWhatsAppPhone formats numbers for WhatsApp wa.me links', () => {
  assert.equal(formatWhatsAppPhone(''), '');
  assert.equal(formatWhatsAppPhone(null), '');
  assert.equal(formatWhatsAppPhone(undefined), '');
  assert.equal(formatWhatsAppPhone('9876543210'), '919876543210');
  assert.equal(formatWhatsAppPhone('+91 98765 43210'), '919876543210');
  assert.equal(formatWhatsAppPhone('09876543210'), '919876543210');
  assert.equal(formatWhatsAppPhone('+1 (555) 123-4567'), '15551234567');
});

test('buildCallUrl creates tel: URI', () => {
  assert.equal(buildCallUrl(''), '');
  assert.equal(buildCallUrl(null), '');
  assert.equal(buildCallUrl('+91 98765 43210'), 'tel:+919876543210');
  assert.equal(buildCallUrl('9876543210'), 'tel:9876543210');
});

test('buildShiftReminderMessage constructs pending reminder with proper details', () => {
  const msg = buildShiftReminderMessage({
    operatorName: 'Ramesh Kumar',
    operatorPhone: '9876543210',
    machineCode: 'M/C-0001',
    machineModel: 'JCB 3DX Super',
    clientName: 'Afcons Infrastructure',
    siteName: 'Mumbai Metro Line 3',
    shiftCode: 'S1',
    shiftStart: '08:00',
    shiftEnd: '16:00',
    logDate: '2026-11-27',
    currentMeter: 2480.5,
    status: 'pending',
  });

  assert.ok(msg.includes('*Pending Shift Entry Reminder*'));
  assert.ok(msg.includes('Ramesh Kumar'));
  assert.ok(msg.includes('27 Nov 2026'));
  assert.ok(msg.includes('Shift S1 (8:00 AM - 4:00 PM)'));
  assert.ok(msg.includes('JCB 3DX Super (M/C-0001)'));
  assert.ok(msg.includes('Afcons Infrastructure'));
  assert.ok(msg.includes('Mumbai Metro Line 3'));
  assert.ok(msg.includes('2480.5 hrs (Current)'));
  assert.ok(msg.includes('* *Date:*'));
  assert.ok(msg.includes('* *Shift:*'));
  assert.ok(msg.includes('* *Machine:*'));
  assert.ok(msg.includes('https://dashboard-reachinternational.vercel.app/operations?date=2026-11-27'));
  // Ensure no emojis or surrogate pairs are present that could break in WhatsApp URL encoding
  assert.equal(/[\uD800-\uDFFF]/.test(msg), false, 'Message should not contain surrogate pairs/emojis');
});

test('buildShiftReminderMessage constructs entered summary with meter details', () => {
  const msg = buildShiftReminderMessage({
    operatorName: 'Amit Verma',
    operatorPhone: '9876543211',
    machineCode: 'M/C-0002',
    machineModel: 'Tata Hitachi ZX210',
    clientName: 'L&T Construction',
    siteName: 'Coastal Road Project',
    shiftCode: 'A',
    shiftStart: '08:00',
    shiftEnd: '16:00',
    logDate: '2026-11-27',
    startMeter: 1200,
    endMeter: 1208,
    runningHours: 8,
    status: 'entered',
  });

  assert.ok(msg.includes('*Shift Log Summary*'));
  assert.ok(msg.includes('Amit Verma'));
  assert.ok(msg.includes('1200 to 1208'));
  assert.ok(msg.includes('8 hrs'));
  assert.ok(msg.includes('* *HMR Meter:*'));
  assert.ok(msg.includes('https://dashboard-reachinternational.vercel.app/operations?date=2026-11-27'));
  // Ensure no emojis or surrogate pairs are present
  assert.equal(/[\uD800-\uDFFF]/.test(msg), false, 'Message should not contain surrogate pairs/emojis');
});

test('buildWhatsAppUrl creates wa.me link with encoded message', () => {
  const url = buildWhatsAppUrl({
    operatorName: 'Ramesh Kumar',
    operatorPhone: '9876543210',
    machineCode: 'M/C-0001',
    shiftCode: 'S1',
    status: 'pending',
  });

  assert.ok(url.startsWith('https://wa.me/919876543210?text='));
  assert.ok(url.includes(encodeURIComponent('Pending Shift Entry Reminder')));
  assert.ok(url.includes(encodeURIComponent('M/C-0001')));
});
