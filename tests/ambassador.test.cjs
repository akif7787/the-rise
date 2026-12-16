/* Mocked tests for the Campus Ambassador upgrade (cache 20261216-ambassador2).
   Run: node tests/ambassador.test.cjs
   No live site, no live database: Supabase and /api/submit are route-mocked. */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

let passed = 0;
function ok(name) { passed++; console.log('ok -', name); }

/* ---------- static / unit checks ---------- */
(function staticChecks() {
  const html = read('html/ambassador.html');
  const script = read('script.js');
  const newsroom = read('newsroom.js');
  const api = read('api/submit.js');
  const sql = read('migrations/20261216_ambassador_applications.sql');

  assert.ok(html.indexOf('id="amb-department"') > html.indexOf('id="amb-inst"'),
    'Department field sits after University');
  assert.ok(html.indexOf('id="amb-department"') < html.indexOf('id="amb-semester"'),
    'Department before Semester/Year');
  for (const text of ['What you get', 'Best Campus Ambassador award', 'diary, pen and water bottle',
    'official printable ID card', 'profile / portfolio page', 'Recommendation letter',
    'Rules &amp; responsibilities'.replace('&amp;', '&') === '' ? '' : 'Please do',
    'political campaigning', '3-month term', 'সব ঠিক আছে?', 'amb-review-confirm',
    'Google Meet / video-call link']) {
    assert.ok(html.includes(text), 'ambassador.html contains: ' + text);
  }
  assert.ok(script.includes("submitAmbassador"), 'script submits via submitAmbassador');
  assert.ok(script.includes("'Department / Subject'"), 'department in values/packet');
  assert.ok(read('public-forms.js').includes("submit('ambassador', p)"), 'kind ambassador wired');
  assert.ok(api.includes("'ambassador'") && api.includes('ambassador_applications'),
    'api/submit handles kind ambassador');
  assert.ok(api.includes('department: text(p.department'), 'api stores department');
  for (const st of ['new', 'shortlisted', 'interview', 'rejected', 'selected']) {
    assert.ok(newsroom.includes("'" + st + "'"), 'dashboard status ' + st);
    assert.ok(sql.includes("'" + st + "'"), 'migration status ' + st);
  }
  assert.ok(sql.includes("newsroom_role() in ('Admin', 'Editor')"), 'RLS Admin/Editor only');
  assert.ok(!/create policy[^;]*Moderator/.test(sql), 'no Moderator policy on applications');
  assert.ok(sql.includes('revoke all on public.ambassador_applications from public, anon'),
    'anon revoked');
  for (const f of fs.readdirSync(path.join(root, 'html')).filter(f => f.endsWith('.html'))) {
    assert.ok(!read('html/' + f).includes('20261216-adminlog1'), f + ' cache bumped');
  }
  assert.ok(read('site-bootstrap.js').includes('20261216-ambassador2'), 'bootstrap cache bumped');
  ok('static checks: department, benefits, rules, popup, statuses, RLS, cache');
})();

/* ---------- browser harness (mocked) ---------- */
const AMB_ROW = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Test Applicant',
  email: 'applicant@example.invalid', phone: '+8801700000000', city: 'Dhaka',
  track: 'Campus Ambassador', track_type: 'ambassador', university: 'Test University',
  department: 'CSE', semester: '6th semester', cgpa: '3.50', location: 'Mirpur, Dhaka',
  experience: 'Club work', social_link: '', why_join: 'I want to help',
  photo_name: 'photo.jpg', photo_note: 'Photo uploads with the application.',
  attachments: [], status: 'new', submitted_at: '2026-12-16T10:00:00Z'
};
const LEGACY_ROW = {
  id: '22222222-2222-4222-8222-222222222222', name: 'Legacy Applicant', company: 'x',
  slot: 'AMBASSADOR:Campus Ambassador', status: 'new', submitted_at: '2026-12-15T10:00:00Z',
  message: JSON.stringify({ 'Email Address': 'legacy@example.invalid', 'WhatsApp Number': '+8801800000000',
    'University / College / Workplace': 'Old University', 'Department / Subject': 'BBA' })
};

async function setup(browser, { role = null, apiStatus = 201 } = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const calls = { api: [], ambPatch: [], ambDelete: [], ambGet: 0 };
  const errors = [];
  await context.route('**/*', async route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname.endsWith('supabase.co')) {
      const table = u.pathname.split('/').pop();
      if (table === 'ambassador_applications') {
        if (req.method() === 'GET') {
          calls.ambGet++;
          const rows = role === 'Moderator' ? [] : [AMB_ROW];
          const off2 = Number(u.searchParams.get('offset') || 0);
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify(rows.slice(off2, off2 + 500)) });
        }
        if (req.method() === 'PATCH') {
          calls.ambPatch.push(JSON.parse(req.postData() || '{}'));
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: AMB_ROW.id, status: calls.ambPatch[0].status }]) });
        }
        if (req.method() === 'DELETE') {
          calls.ambDelete.push(u.search);
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: AMB_ROW.id }]) });
        }
      }
      if (req.method() !== 'GET') {
        return route.fulfill({ status: 201, contentType: 'application/json', body: '[]' });
      }
      let data = [];
      if (table === 'site_content_version') data = [{ revision: 1 }];
      else if (table === 'team_roles' && role) {
        data = [{ id: '33333333-3333-4333-8333-333333333333', name: 'Test ' + role, email: 'team@example.invalid', role }];
      } else if (table === 'ad_inquiries') data = [LEGACY_ROW];
      const off = Number(u.searchParams.get('offset') || 0);
      const lim = Number(u.searchParams.get('limit') || 1000);
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data.slice(off, off + lim)) });
    }
    if (u.hostname === 'rise.test') {
      if (u.pathname === '/api/submit') {
        calls.api.push(JSON.parse(req.postData() || '{}'));
        return route.fulfill({
          status: apiStatus, contentType: 'application/json',
          body: apiStatus < 300 ? '{"ok":true,"id":"x"}' : '{"ok":false,"error":"relation ambassador_applications does not exist"}'
        });
      }
      if (u.pathname.startsWith('/api/')) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' });
      }
      let rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).slice(1);
      let file = [path.join(root, rel), path.join(root, 'html', rel), path.join(root, 'site', rel)]
        .find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (!file) return route.fulfill({ status: 404, body: 'missing ' + rel });
      const ext = path.extname(file);
      const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
        '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'text/plain';
      return route.fulfill({ contentType: type, body: fs.readFileSync(file) });
    }
    if (u.href.includes('@supabase/supabase-js')) {
      const session = role
        ? '{access_token:"test-token",user:{id:"u1",email:"team@example.invalid"}}' : 'null';
      return route.fulfill({ contentType: 'application/javascript', body:
        'window.supabase={createClient:()=>({channel:()=>({on:function(){return this},subscribe:function(){return this}}),' +
        'auth:{getSession:async()=>({data:{session:' + session + '}}),signOut:async()=>({}),' +
        'onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}})}' });
    }
    if (req.resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>' });
    }
    return route.fulfill({ contentType: req.resourceType() === 'stylesheet' ? 'text/css' : 'application/javascript', body: '' });
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  async function goto(file) {
    await page.goto('https://rise.test/' + file);
    await page.waitForFunction(() => window.__RiseReady === true, null, { timeout: 15000 });
    await page.waitForTimeout(250);
  }
  return { context, page, calls, errors, goto };
}

async function fillForm(page) {
  await page.fill('#amb-name', 'Test <b>Applicant</b>');
  await page.fill('#amb-whatsapp', '+8801700000000');
  await page.fill('#amb-email', 'applicant@example.invalid');
  await page.fill('#amb-city', 'Dhaka');
  await page.fill('#amb-inst', 'Test University');
  await page.fill('#amb-department', 'CSE');
  await page.fill('#amb-semester', '6th semester');
  await page.fill('#amb-cgpa', '3.50');
  await page.fill('#amb-location', 'Mirpur, Dhaka');
  await page.fill('#amb-experience', 'No');
  await page.fill('#amb-why', 'I want to bring campus stories.');
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    /* Form flow: review popup first, Edit, then OK submits once */
    {
      const t = await setup(browser, {});
      await t.goto('ambassador.html');
      assert.ok(await t.page.locator('.amb-benefit-card').count() === 12, '12 benefit cards');
      assert.ok((await t.page.locator('.amb-rules').innerText()).includes('political campaigning'));
      await fillForm(t.page);
      await t.page.click('#ambassador-form button[type="submit"]');
      await t.page.waitForSelector('#amb-review:not([hidden])');
      assert.strictEqual(t.calls.api.length, 0, 'nothing submitted before OK');
      const reviewText = await t.page.locator('#amb-review-list').innerText();
      assert.ok(reviewText.includes('Department / Subject') && reviewText.includes('CSE'),
        'review popup shows department');
      assert.ok(reviewText.includes('Test <b>Applicant</b>'), 'review shows name as text');
      assert.strictEqual(await t.page.locator('#amb-review-list b').count(), 0, 'no XSS element injected');
      await t.page.click('#amb-review-edit');
      assert.ok(await t.page.locator('#amb-review').isHidden(), 'Edit closes popup');
      assert.strictEqual(t.calls.api.length, 0, 'Edit submits nothing');
      await t.page.click('#ambassador-form button[type="submit"]');
      await t.page.waitForSelector('#amb-review:not([hidden])');
      await t.page.click('#amb-review-confirm');
      await t.page.waitForSelector('#amb-result:not([hidden])');
      assert.strictEqual(t.calls.api.length, 1, 'exactly one submission after OK');
      assert.strictEqual(t.calls.api[0].kind, 'ambassador');
      assert.strictEqual(t.calls.api[0].payload.department, 'CSE');
      assert.strictEqual(t.calls.api[0].payload.trackType, 'ambassador');
      assert.strictEqual(t.calls.api[0].payload.semester, '6th semester');
      const resultText = await t.page.locator('#amb-result').innerText();
      assert.ok(resultText.includes('Application received'), 'success screen');
      assert.ok(resultText.includes('viva / interview') && resultText.includes('Google Meet'),
        'interview notice on success');
      const mail = await t.page.locator('#amb-send-email').getAttribute('href');
      assert.ok(decodeURIComponent(mail).includes('Department / Subject: CSE'),
        'prepared email contains department');
      assert.deepStrictEqual(t.errors, [], 'no page errors: ' + t.errors.join('; '));
      ok('form flow: review popup -> Edit -> OK submits kind ambassador with department');
      await t.context.close();
    }

    /* Pre-migration fallback: honest failure + Email/WhatsApp packet */
    {
      const t = await setup(browser, { apiStatus: 503 });
      await t.goto('ambassador.html');
      await fillForm(t.page);
      await t.page.click('#ambassador-form button[type="submit"]');
      await t.page.waitForSelector('#amb-review:not([hidden])');
      await t.page.click('#amb-review-confirm');
      await t.page.waitForSelector('#amb-result:not([hidden])');
      const text = await t.page.locator('#amb-result').innerText();
      assert.ok(text.includes('NOT saved'), 'honest not-saved wording');
      assert.ok(!text.includes('Application received!'), 'no fake success');
      const wa = await t.page.locator('#amb-send-wa').getAttribute('href');
      assert.ok(decodeURIComponent(wa).includes('Department / Subject: CSE'),
        'WhatsApp packet contains department');
      ok('fallback: submit failure shows Email/WhatsApp packet, never fake success');
      await t.context.close();
    }

    /* Dashboard Admin: sees applications, changes status, deletes */
    {
      const t = await setup(browser, { role: 'Admin' });
      await t.goto('newsroom-secret.html');
      await t.page.waitForFunction(() => !document.getElementById('nr-workspace').inert);
      await t.page.locator('[data-nr-tab="recruitment"]').first().click();
      await t.page.waitForFunction(() =>
        document.getElementById('nr-amb-applicants-list').textContent.includes('Test Applicant'));
      const listText = await t.page.locator('#nr-amb-applicants-list').innerText();
      assert.ok(listText.includes('Department / Subject: CSE'), 'dashboard shows department');
      assert.ok(listText.includes('Legacy Applicant'), 'legacy application merged');
      assert.ok(listText.includes('Department / Subject: BBA'), 'legacy department shown');
      await t.page.selectOption('[data-amb-app-status="' + AMB_ROW.id + '"]', 'shortlisted');
      await t.page.waitForFunction(() => true);
      await t.page.waitForTimeout(400);
      assert.deepStrictEqual(t.calls.ambPatch, [{ status: 'shortlisted' }], 'status PATCH persisted');
      await t.page.waitForFunction(() =>
        document.getElementById('nr-amb-applicants-list').textContent.includes('Test Applicant'));
      await t.page.click('[data-amb-del="' + AMB_ROW.id + '"]');
      await t.page.waitForTimeout(400);
      assert.strictEqual(t.calls.ambDelete.length, 1, 'delete called');
      ok('dashboard Admin: list + department + status change + delete');
      await t.context.close();
    }

    /* Dashboard Moderator: no panel, no personal data, no fetch */
    {
      const t = await setup(browser, { role: 'Moderator' });
      await t.goto('newsroom-secret.html');
      await t.page.waitForFunction(() => !document.getElementById('nr-workspace').inert);
      await t.page.locator('[data-nr-tab="recruitment"]').first().click();
      await t.page.waitForTimeout(600);
      assert.ok(await t.page.locator('#nr-amb-applicants-panel').isHidden(),
        'Moderator cannot see ambassador panel');
      const bodyText = await t.page.locator('#nr-tab-recruitment').innerText();
      assert.ok(!bodyText.includes('Test Applicant'), 'no new applicant data for Moderator');
      assert.ok(!bodyText.includes('Legacy Applicant'), 'no legacy applicant data for Moderator');
      assert.strictEqual(t.calls.ambGet, 0, 'no ambassador fetch for Moderator');
      ok('dashboard Moderator: panel hidden, personal data absent, no fetch');
      await t.context.close();
    }
  } finally {
    await browser.close();
  }
  console.log('PASS:', passed, 'ambassador test groups');
})().catch(err => { console.error(err); process.exit(1); });
