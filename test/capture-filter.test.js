// Run: node test/capture-filter.test.js
const assert = require('assert');
const { shouldSkipFinding } = require('../api/capture/[table].js');
const D = 'fldjvkxgXdiOOCTkH', S = 'fld7W7fD2mlM9CO3I';
const f = (preview, summary = 'Chat — new message') => ({ [D]: `Google Messages, chat "X"\nPreview text: "${preview}"\nCaptured by extension at now.`, [S]: summary });
const skip = [
  'Your Link verification code is 123456. Don\'t share it.',
  'Merrick Bank: Your one-time passcode is 48213917',
  '123456 is your Intuit code. Never share this code.',
  'G-482913 is your Google verification code.',
  'Your security code: 7781. Do not share this code with anyone.',
  'You: ok sounds good',
  'You: Photo',
];
const keep = [
  'Can you call me back about the 2pm appointment?',
  'Your appointment is confirmed for Tuesday 3:30',
  'Invoice 12345 is due on the 15th',
  'The door code for the office changed, call me',
  'Hey Dr. Elazar, my back is killing me, can I come in today?',
  'Your youngest asked about the playdate',
];
for (const t of skip) assert.ok(shouldSkipFinding(f(t)), `should skip: ${t}`);
for (const t of keep) assert.strictEqual(shouldSkipFinding(f(t)), null, `should keep: ${t}`);
console.log('capture filter: ALL PASSED');
// Real shapes seen on 2026-12-13 (digits changed)
for (const t of ['111111 is your Link verification code.', 'Fr: Merrick Bank\nSecure Code: 222222\nPlease enter the secure code process your request.', "Never share your Intuit code 333333 with anyone. We'll NEVER call or text you for it."]) assert.ok(shouldSkipFinding(f(t)), `should skip: ${t}`);
for (const t of ['Chase acct 7317: Your $258.42 external transfer to AFFIRM.COM PAYME on Dec 10, 2026 at 3:25 AM ET was more than the $125.00 in your Alerts settings.', 'Hey doc let me know if your able to tea that invoice for us before the weekend.']) assert.strictEqual(shouldSkipFinding(f(t)), null, `should keep: ${t}`);
console.log('real shapes: ALL PASSED');
