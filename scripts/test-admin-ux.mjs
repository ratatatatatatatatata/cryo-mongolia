// Admin usability: one search, tidy phone fields, in-page questions instead of
// browser popups, grouped menu, and the shared staff name kept for the day.
// Pure checks run in Node; the page checks run in Chromium against mock data.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {searchAll} from '../global-search.js';
import {cleanPhone} from '../phone-input.js';
import {friendlyMessage} from '../admin-dialogs.js';
import {summarizeShift,cashDifference,shiftText} from '../shift-close.js';
import {newWebBookings} from '../booking-alerts.js';

const day='2026-12-15';
const data={
  customers:[{id:1,full_name:'Бат-Эрдэнэ',phone:'9911 2233',is_vip:true},{id:2,full_name:'Сараа',phone:'88001122'}],
  bookings:[
    {id:1,ref:'B-100',customer_name:'Бат-Эрдэнэ',phone:'99112233',service:'Cabin',booked_date:'2026-12-01',booked_time:'10:00',status:'completed'},
    {id:2,ref:'B-200',customer_name:'Бат-Эрдэнэ',phone:'99112233',service:'LedPro',booked_date:'2026-12-20',booked_time:'09:00',status:'confirmed'},
    {id:3,ref:'B-300',customer_name:'Бат-Эрдэнэ',phone:'99112233',service:'OxyPro',booked_date:day,booked_time:'15:00',status:'confirmed'},
    {id:4,ref:'B-400',customer_name:'Сараа',phone:'88001122',service:'Cabin',booked_date:day,booked_time:'11:00',status:'confirmed'}],
  contracts:[{id:9,__customer:'Бат-Эрдэнэ',__label:'RE:SET',__left:4,status:'active',purchased_on:'2026-11-01'}],
  sales:[{id:5,customer_name:'Бат-Эрдэнэ',total:149000,sale_date:'2026-12-01',services:'Cabin'}],
};
// by name (Latin typing finds Cyrillic), by phone with separators, by booking number
for(const q of ['бат','bat']){const r=searchAll(q,data,day);assert.equal(r.customers.length,1,q);assert.equal(r.bookings.length,3,q);assert.equal(r.packages.length,1,q);assert.equal(r.sales.length,1,q);}
const byPhone=searchAll('+976 9911-2233',data,day);assert.deepEqual(byPhone.customers.map(c=>c.id),[1]);
assert.deepEqual(byPhone.bookings.map(b=>b.id),[3,2,1],'today first, then upcoming, then the past');
assert.deepEqual(searchAll('B-400',data,day).bookings.map(b=>b.id),[4]);
assert.equal(searchAll('б',data,day),null,'one letter is not searched');
assert.equal(searchAll('зэзэ',data,day).customers.length,0);
// phones
assert.equal(cleanPhone('+976 9911-2233').value,'99112233');
assert.equal(cleanPhone('(976) 99 11 22 33').value,'99112233');
assert.equal(cleanPhone('９９１１２２３３').value,'99112233');
assert.equal(cleanPhone('+82 10 1234 5678').value,'+821012345678');
assert.equal(cleanPhone('+82 10 1234 5678').foreign,true);
// database errors read in Mongolian, original kept as detail
const f=friendlyMessage('Хадгалж чадсангүй: duplicate key value violates unique constraint');
assert.match(f.text,/^Хадгалж чадсангүй\. Ийм бичлэг аль хэдийн/);assert.match(f.detail,/duplicate key/);
assert.equal(friendlyMessage('Үйлчлүүлэгчийн нэр оруулна уу.').detail,'');
// end of shift
const shift=summarizeShift([{sale_date:day,cash:50000,khan:100000,total:150000},{sale_date:day,golomt:30000,refund:10000,total:20000},{sale_date:'2026-12-14',cash:999,total:999},{sale_date:day,cash:5,total:5,archived_at:'x'}],
  [{booked_date:day,status:'confirmed',payment_status:'pending',booking_kind:'standard'},{booked_date:day,status:'completed',payment_status:'paid'},{booked_date:day,status:'cancelled'},{booked_date:day,status:'confirmed',payment_status:'pending',booking_kind:'package'}],day);
assert.equal(shift.methods.find(m=>m.key==='cash').amount,50000);assert.equal(shift.methods.find(m=>m.key==='khan').amount,100000);
assert.equal(shift.total,170000);assert.equal(shift.refund,10000);assert.equal(shift.count,2);assert.equal(shift.visits,3);assert.equal(shift.unpaid.length,1);
assert.equal(cashDifference(shift,'48000'),-2000);assert.equal(cashDifference(shift,''),null);
assert.match(shiftText(shift,{staff:'Номин',counted:'48000'},n=>'₮'+n),/Номин[\s\S]*Бэлэн: ₮50000[\s\S]*зөрүү: −₮2000/);
// website bookings only, once per group, never the ones already shown or entered by staff
const before=[{id:1,user_id:'c1',staff_id:null}];
const after=[...before,{id:2,user_id:'c2',staff_id:null,booking_group:'G'},{id:3,user_id:'c2',staff_id:null,booking_group:'G'},{id:4,user_id:null,staff_id:7},{id:5,user_id:'c3',staff_id:null,status:'cancelled'}];
assert.deepEqual(newWebBookings(before,after).map(b=>b.id),[2]);
console.log('PASS search by name/phone/booking number, phone clean-up and Mongolian error text');

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ulaanbaatar'}).format(new Date());
const mock=(role,email)=>{
  const rows={profiles:[{id:'u1',email,full_name:'User',role}],
    services:[{id:1,slug:'cryocabin',name:'Cabin',category:'cryo',duration_minutes:3,price:149000,active:true,sort:1}],
    staff:[{id:7,name:'Чимгээ',active:true,sort:1},{id:8,name:'Номин',active:true,sort:2}],
    customers:[{id:1,full_name:'Бат',phone:'99112233',is_vip:true}],
    bookings:[{id:1,ref:'B1',customer_name:'Бат',phone:'99112233',service_id:1,calendar_id:1,service:'Cabin',booked_date:today,booked_time:'10:00',starts_at:today+'T10:00:00+08:00',blocked_until:today+'T10:30:00+08:00',status:'confirmed',payment_status:'pending',booking_kind:'standard'}],
    sales:[],packages:[],gift_cards:[],gift_card_uses:[]};
  return `const data=${JSON.stringify(rows)};const session={user:{id:'u1',email:${JSON.stringify(email)}}};window.__requested=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},rpc:async(name)=>({data:name==='is_admin'?${role!=='staff'}:[],error:null}),
   from(table){window.__requested.push(table);let single=false;const q={select(){return q},order(){return q},is(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},then(r){const rows=data[table]||[];r({data:single?(rows[0]||null):rows,error:null})}};return q},
   channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
};
const open=async(browser,role,email,viewport)=>{
  const page=await browser.newPage(viewport?{viewport}:{});const errors=[];const dialogs=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{dialogs.push(d.message());d.dismiss();});
  await page.route('**/*',async route=>{const url=new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:types.js,body:mock(role,email)});
    if(url.hostname!=='test.local')return route.abort();
    const path=url.pathname==='/'?'/admin.html':url.pathname;
    if(path==='/supabase-config.js')return route.fulfill({contentType:types.js,body:`window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};`});
    try{return route.fulfill({contentType:types[path.split('.').pop()]||'text/plain',body:await readFile(new URL('..'+path,import.meta.url))});}catch{return route.fulfill({status:404,body:''});}});
  await page.goto('https://test.local/');await page.locator('#shell').waitFor({state:'visible',timeout:10000});
  await page.waitForFunction(()=>window.__requested.includes('sales'),null,{timeout:10000});
  return {page,errors,dialogs};
};

const browser=await chromium.launch({headless:true});
try{
  // admin
  const {page,errors,dialogs}=await open(browser,'admin','admin@test.mn',{width:1280,height:640});
  const groups=await page.locator('.side .nav-group').evaluateAll(n=>n.filter(x=>x.style.display!=='none').map(x=>x.textContent));
  assert.deepEqual(groups,['Өдөр тутам','Мөнгө','Ажилтан, тохиргоо']);
  assert.match(await page.locator('#navGiftCards').innerText(),/Бэлгийн карт/);
  assert.equal(await page.locator('#navCoverage').isVisible(),false,'Excel migration only for the owner');
  await page.locator('#navInventory').click();assert.equal(await page.locator('[data-panel="inventory"]').isVisible(),true,'last menu item reachable on a short screen');
  // one search: "/" focuses, Latin finds Cyrillic, Enter opens the customer filtered
  await page.locator('body').press('/');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'globalSearch');
  await page.keyboard.type('bat');
  await page.locator('#globalSearchResults').waitFor({state:'visible'});
  const text=await page.locator('#globalSearchResults').innerText();
  assert.match(text,/ҮЙЛЧЛҮҮЛЭГЧ[\s\S]*Бат VIP/i);assert.match(text,/ЗАХИАЛГА[\s\S]*Өнөөдөр 10:00/i);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-panel="customers"]').isVisible(),true);
  assert.equal(await page.locator('#cusSearch').inputValue(),'99112233');
  // phone field tidies itself and counts digits
  await page.locator('#cusAdd').click();
  {
    await page.locator('#cusPhone').fill('');await page.locator('#cusPhone').type('+976 8811-22a');
    assert.equal(await page.locator('#cusPhone').inputValue(),'+976 8811-22');
    assert.match(await page.locator('#cusPhoneHint').innerText(),/6 оронтой байна, 2 орон дутуу/);
    await page.locator('#cusPhone').type('33');await page.locator('#cusPhone').blur();
    assert.equal(await page.locator('#cusPhone').inputValue(),'88112233');
    assert.equal(await page.locator('#cusPhoneHint').isVisible(),false);
  }
  // questions and notices are in the page, not browser popups
  const answer=page.evaluate(()=>import('./admin-dialogs.js').then(m=>m.ask('Энэ мөрийг устгах уу?')));
  await page.locator('.ui-ask').waitFor();assert.match(await page.locator('#uiAskYes').getAttribute('class'),/danger/);
  await page.keyboard.press('Escape');assert.equal(await answer,false);
  const typed=page.evaluate(()=>import('./admin-dialogs.js').then(m=>m.askText('Шалтгаан?','')));
  await page.locator('#uiAskInput').fill('давхар');await page.locator('#uiAskYes').click();assert.equal(await typed,'давхар');
  await page.evaluate(()=>import('./admin-dialogs.js').then(m=>m.notify('Хадгалж чадсангүй: Failed to fetch')));
  assert.match(await page.locator('.ui-toast.err').innerText(),/Интернэт холболт тасарсан/);
  // end of shift panel on the sales screen
  await page.locator('#navReports').click();await page.locator('#shiftCloseOpen').click();
  await page.locator('#shiftClosePanel').waitFor({state:'visible'});
  assert.match(await page.locator('#shiftClosePanel').innerText(),/Ээлжийн хаалт[\s\S]*Бэлэн[\s\S]*Нийт/);
  await page.locator('#shiftCounted').fill('1000');assert.match(await page.locator('#shiftDiff').innerText(),/илүү/);
  // a website booking: notice, count on the menu and in the title until the bookings screen is opened
  await page.evaluate(()=>Promise.all([import('./booking-alerts.js'),import('./admin-dialogs.js')]).then(([a,d])=>a.announceWebBookings([{id:9,customer_name:'Сараа',service:'Cabin',booked_date:'2026-12-16',booked_time:'14:00:00'}],{notify:d.notify,onBookingsScreen:()=>false})));
  assert.match(await page.locator('.ui-toast').last().innerText(),/Сайтаас шинэ захиалга: Сараа · Cabin · 2026-12-16 14:00/);
  assert.equal(await page.locator('#navBookings .nav-badge').innerText(),'1');assert.match(await page.title(),/^\(1\) /);
  await page.locator('#navBookings').click();assert.equal(await page.locator('#navBookings .nav-badge').isVisible(),false);assert.doesNotMatch(await page.title(),/^\(/);
  assert.deepEqual(dialogs,[],'no browser popups');assert.deepEqual(errors,[]);

  // staff on the shared account: no admin-only tables, name remembered across tabs for the day
  const staff=await open(browser,'staff','cryomongolia@gmail.com',{width:390,height:844});
  const asked=await staff.page.evaluate(()=>window.__requested);
  for(const t of ['expenses','inventory_items','payroll','report_monthly'])assert.equal(asked.includes(t),false,'staff does not load '+t);
  assert.ok(asked.indexOf('bookings')<asked.indexOf('sales'),'desk data comes first');
  {
    assert.match(await staff.page.locator('#sharedStaffPicker').getAttribute('class')||'',/need/);
    await staff.page.locator('#sharedStaffSelect').selectOption('8');
    await staff.page.reload();await staff.page.waitForFunction(()=>window.__requested.includes('sales'),null,{timeout:10000});
    assert.equal(await staff.page.locator('#sharedStaffSelect').inputValue(),'8','name kept after reload');
    const saved=await staff.page.evaluate(()=>JSON.parse(localStorage.getItem('cryo-shift-staff')));
    assert.equal(saved.id,8);assert.equal(saved.day,new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ulaanbaatar'}).format(new Date()));
  }
  assert.deepEqual(staff.errors,[]);
  console.log('PASS grouped menu, "/" search to a filtered customer, self-tidying phone field, in-page questions and notices, staff loads only desk tables first. Mock data only.');
}finally{await browser.close();}
