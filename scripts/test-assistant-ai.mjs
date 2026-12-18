// The assistant's AI fallback: the Edge Function's pure helpers, the page-side
// client, and the real admin page against a mock database and a scripted AI.
// No network and no API key: the AI's answers are fixed in the test.
// Run: node scripts/test-assistant-ai.mjs   (the page part needs playwright)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { readRequest, readResult, systemPrompt, userPrompt, MAX_COMMANDS } from '../supabase/functions/staff-assistant-ai/core.js';
import { askAi, aiPayload, aiAvailable, resetAi } from '../assistant-ai.js';

/* ── Edge Function helpers ── */
assert.equal(readRequest({ text: '   ' }).error, 'Хоосон мессеж.');
assert.ok(readRequest({ text: 'x'.repeat(601) }).error);
{
  const input = readRequest({ text: ' Батад  маргааш 10 цагт кабин ', today: '2026-12-18', services: ['Cabin', { bad: 1 }, ''], staff: ['Чимгээ'], examples: ['«Болд маргааш 14:00 cryo cabin» — цаг захиалах'], extra: 'dropped' });
  assert.equal(input.text, 'Батад маргааш 10 цагт кабин');
  assert.equal(input.today, '2026-12-18');
  assert.deepEqual(input.services, ['Cabin', '[object Object]']);
  assert.equal('extra' in input, false);
  const system = systemPrompt(input);
  assert.match(system, /Cabin/);
  assert.match(system, /Чимгээ/);
  assert.match(system, /Болд маргааш 14:00 cryo cabin/);
  assert.doesNotMatch(system, /2026-12-18/, 'the date changes daily, so it stays out of the cached system prompt');
  assert.match(userPrompt(input), /Өнөөдөр: 2026-12-18/);
  assert.equal(readRequest({ text: 'a', today: 'tomorrow' }).today, null);
}
assert.deepEqual(readResult('{"commands":["Бат маргааш 10:00 Cabin"],"reply":"За"}'), { commands: ['Бат маргааш 10:00 Cabin'], reply: 'За' });
assert.deepEqual(readResult('```json\n{"commands":[],"reply":"Хэнд вэ?"}\n```'), { commands: [], reply: 'Хэнд вэ?' });
assert.equal(readResult('not json').invalid, true);
assert.equal(readResult(null).invalid, true);
{
  const many = readResult({ commands: ['a', 'b\nc', '', 7, 'x'.repeat(201), 'd', 'e'], reply: 'ok' });
  assert.equal(many.commands.length, MAX_COMMANDS);
  assert.deepEqual(many.commands, ['a', 'b c', '7'], 'newlines are flattened, empty and over-long lines dropped');
}

/* ── page-side client ── */
{
  const payload = aiPayload(' hi ', { services: [{ name: 'Cabin' }], staff: [{ full_name: 'Чимгээ' }, { name: 'Denis' }], today: '2026-12-18', examples: ['e'] });
  assert.deepEqual(payload, { text: 'hi', today: '2026-12-18', examples: ['e'], services: ['Cabin'], staff: ['Чимгээ', 'Denis'] });

  const ok = await askAi({ functions: { invoke: async (name, { body }) => { assert.equal(name, 'staff-assistant-ai'); assert.equal(body.text, 'hi'); return { data: { commands: ['x', '', 5, 'y'], reply: 'r' }, error: null }; } } }, payload);
  assert.deepEqual(ok, { commands: ['x', 'y'], reply: 'r' });

  const busy = await askAi({ functions: { invoke: async () => ({ data: null, error: { context: { status: 429, json: async () => ({ error: 'AI түр завгүй байна.' }) } } }) } }, payload);
  assert.equal(busy.error, 'AI түр завгүй байна.');
  assert.equal(aiAvailable(), true, 'a busy AI is tried again next time');

  const thrown = await askAi({ functions: { invoke: async () => { throw new Error('offline'); } } }, payload);
  assert.equal(thrown.error, 'AI-тай холбогдож чадсангүй.');

  const noKey = await askAi({ functions: { invoke: async () => ({ data: null, error: { context: { status: 500, json: async () => ({ error: 'ANTHROPIC_API_KEY тохируулаагүй байна.' }) } } }) } }, payload);
  assert.equal(noKey.error, 'off');
  assert.equal(aiAvailable(), false, 'an AI that is not set up is not asked again this session');
  resetAi();

  const missing = await askAi({ functions: { invoke: async () => ({ data: null, error: { context: { status: 404 } } }) } }, payload);
  assert.equal(missing.error, 'off');
  let called = false;
  assert.equal((await askAi({ functions: { invoke: async () => { called = true; return {}; } } }, payload)).error, 'off');
  assert.equal(called, false);
  resetAi();
}
console.log('PASS assistant AI helpers');

/* ── the real admin page ── */
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP page test (no playwright)'); process.exit(0); }

const types = { html: 'text/html', js: 'application/javascript', css: 'text/css', svg: 'image/svg+xml' };
const ubDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ulaanbaatar' }).format(new Date(Date.now() + offset * 86400000));
const data = {
  profiles: [{ id: 'u1', email: 'me@test.mn', full_name: 'Тест', role: 'admin' }],
  services: [{ id: 1, slug: 'cryocabin', name: 'Cabin', category: 'cryo', duration_minutes: 3, price: 149000, active: true, sort: 1 }],
  staff: [{ id: 7, name: 'Чимгээ', active: true, sort: 1, user_id: 'u1' }],
  customers: [{ id: 1, full_name: 'Бат', phone: '99112233' }],
  bookings: [],
};

/* ai: 'ok' answers with a booking command, 'missing' behaves as an undeployed function */
const mockClient = (ai) => `
  const data=${JSON.stringify(data)};const session={user:{id:'u1',email:'me@test.mn'}};
  window.asked=[];window.inserted=[];
  export const createClient=()=>({
    auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
    rpc:async(name)=>({data:name==='is_admin'?true:[],error:null}),
    functions:{invoke:async(name,{body})=>{window.asked.push(body);
      ${ai === 'ok'
        ? `return{data:{commands:['Бат маргааш 14:00 Cabin','Бат төлбөр хаан'],reply:'Батад маргааш 14:00 цаг авъя.'},error:null}`
        : `return{data:null,error:{context:{status:404}}}`}}},
    from(table){let written=null,single=false;const q={select(){return q},order(){return q},is(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},not(){return q},range(){return q},limit(){return q},eq(){return q},
      maybeSingle(){single=true;return q},single(){single=true;return q},
      insert(value){written=(Array.isArray(value)?value:[value]).map((row,i)=>({id:100+i,...row}));window.inserted.push({table,rows:written});return q},
      update(){return q},upsert(){return q},delete(){return q},
      then(r){const rows=written||data[table]||[];return Promise.resolve({data:single?(rows[0]||null):rows,error:null,count:rows.length}).then(r)}};return q},
    channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;

async function open(browser, ai) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.DEBUG) page.on('console', (m) => console.log('console:', m.text()));
  if (process.env.DEBUG) page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'cdn.jsdelivr.net') return route.fulfill({ contentType: types.js, body: mockClient(ai) });
    if (url.hostname !== 'test.local') return route.abort();
    const path = url.pathname === '/' ? '/admin.html' : url.pathname;
    if (path === '/supabase-config.js') return route.fulfill({ contentType: types.js, body: `window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};` });
    try { return route.fulfill({ contentType: types[path.split('.').pop()] || 'text/plain', body: await readFile(new URL('..' + path, import.meta.url)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('https://test.local/');
  await page.locator('#asstOpen').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#asstOpen').click();
  const say = async (text) => { await page.locator('#asstInput').fill(text); await page.locator('#asstInput').press('Enter'); await page.waitForTimeout(300); };
  const bot = () => page.locator('#asstLog .asst-msg.bot');
  return { page, errors, say, bot };
}

const browser = await chromium.launch();
try {
  {
    const { page, errors, say, bot } = await open(browser, 'ok');
    await say('нөгөө Батыг маргааш үдээс хойш хоёр цагт кабинд оруулчих');
    const asked = await page.evaluate(() => window.asked);
    assert.equal(asked.length, 1, 'a sentence the rules cannot read goes to the AI');
    assert.equal(asked[0].text, 'нөгөө Батыг маргааш үдээс хойш хоёр цагт кабинд оруулчих');
    assert.deepEqual(asked[0].services, ['Cabin']);
    assert.ok(asked[0].examples.length > 10, 'the AI is shown the commands the assistant knows');
    assert.equal('customers' in asked[0], false, 'the customer list is never sent');
    const all = await bot().allTextContents();
    const understood = all.find((text) => text.includes('Ингэж ойлголоо'));
    assert.ok(understood && understood.includes('«Бат маргааш 14:00 Cabin»'), all.join(' | '));
    assert.ok(understood.includes('«Бат төлбөр хаан»'), 'a second request is listed to send next, not run');
    assert.ok(!all.some((text) => text.includes('Ойлгохыг оролдож')), 'the waiting line is removed');
    /* the booking stops at the usual confirmation: nothing is saved yet */
    assert.equal((await page.evaluate(() => window.inserted)).length, 0);
    assert.ok(await bot().last().locator('button.primary').count(), 'the booking waits for the employee to confirm');

    await say('Бат');
    assert.equal((await page.evaluate(() => window.asked)).length, 1, 'a plain name is still looked up by the rules');
    await say('ai Бат маргааш');
    assert.equal((await page.evaluate(() => window.asked)).at(-1).text, 'Бат маргааш', '«ai …» goes straight to the AI');
    assert.deepEqual(errors, []);
    await page.close();
  }
  {
    const { page, errors, say, bot } = await open(browser, 'missing');
    await say('сайн уу нэг юм асуух гэсэн юм');
    assert.match(await bot().last().textContent(), /олдсонгүй/, 'without the function the rules answer as before');
    await say('өөр нэг урт ойлгомжгүй өгүүлбэр байна');
    assert.match(await bot().last().textContent(), /олдсонгүй/);
    assert.equal((await page.evaluate(() => window.asked)).length, 1, 'an undeployed function is asked only once');
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('PASS assistant AI in the admin page');
