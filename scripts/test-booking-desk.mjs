// Bookings screen: newest entries on top, website vs staff, who entered it and
// when, and every upcoming booking in one list. Pure checks in Node, then the
// page in Chromium against mock data.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {bookingSource,registrarName,noteText,freshGroups,isBrandNew,ubStamp,ago,depositState} from '../booking-fresh.js';
import {newWebBookings} from '../booking-alerts.js';

const now=Date.parse('2026-12-18T06:00:00Z'), iso=h=>new Date(now-h*3600000).toISOString();
// where a booking came from: the stamped column wins, older rows are read from ref / note / user_id
assert.equal(bookingSource({source:'web',ref:'STAFF-1'}),'web');
assert.equal(bookingSource({ref:'STAFF-abc'}),'staff');
assert.equal(bookingSource({ref:'X',note:'Ажилтнаар бүртгэсэн: Номин. залгасан'}),'staff');
assert.equal(bookingSource({ref:'CRYO-1',user_id:'u'}),'web');
assert.equal(bookingSource({ref:'OLD-1'}),'import');
assert.equal(registrarName({note:'Ажилтнаар бүртгэсэн: Номин. залгасан'}),'Номин');
assert.equal(registrarName({created_by_staff_id:7},[{id:7,name:'Чимгээ'}]),'Чимгээ');
assert.equal(registrarName({created_by_name:'Сараа',note:'Ажилтнаар бүртгэсэн: Номин. '}),'Сараа');
assert.equal(noteText({note:'Ажилтнаар бүртгэсэн: Номин. залгасан'}),'залгасан');
assert.equal(ubStamp('2026-12-18T06:05:00Z'),'2026-12-18 14:05');
assert.equal(ago(iso(0.5),now),'30 мин өмнө');assert.equal(ago(iso(3),now),'3 цагийн өмнө');
// fresh: last 24h newest first, one card per booking group, waiting website bookings stay however old
const rows=[
  {id:1,ref:'A',booking_group:'g1',source:'staff',status:'confirmed',created_at:iso(5),starts_at:'2026-12-19T10:00:00+08:00',booked_date:'2026-12-19'},
  {id:2,ref:'B',booking_group:'g1',source:'staff',status:'confirmed',created_at:iso(5),starts_at:'2026-12-19T09:00:00+08:00',booked_date:'2026-12-19'},
  {id:3,ref:'C',source:'web',status:'pending',created_at:iso(1),booked_date:'2026-12-20'},
  {id:4,ref:'D',source:'web',status:'pending',created_at:iso(72),booked_date:'2026-12-21'},
  {id:5,ref:'E',source:'staff',status:'confirmed',created_at:iso(72),booked_date:'2026-12-21'},
  {id:6,ref:'F',source:'web',status:'cancelled',created_at:iso(1),booked_date:'2026-12-21'},
  {id:7,ref:'G',source:'web',status:'pending',created_at:iso(72),booked_date:'2026-12-01'}];
const fresh=freshGroups(rows,{now,today:'2026-12-18'});
assert.deepEqual(fresh.map(g=>g.key),['C','g1','D'],'newest first; old staff, cancelled and past-day rows left out');
assert.deepEqual(fresh[1].rows.map(r=>r.id),[2,1],'slots in time order');
assert.equal(isBrandNew(fresh[0],now),true);assert.equal(isBrandNew(fresh[1],now),false);
assert.equal(fresh[2].waiting,true);
assert.equal(depositState({deposit:100000,bank:'QPay'}),'paid');assert.equal(depositState({status:'pending',note:'Вэб: Бариа засал · QPay урьдчилгаа хүлээгдэж байна'}),'awaiting');assert.equal(depositState({status:'pending'}),'');
assert.equal(depositState({status:'cancelled',deposit:100000,note:'АНХААР: QPay 100000₮'}),'conflict');
assert.equal(freshGroups([{id:9,ref:'L',source:'web',status:'cancelled',deposit:100000,note:'… АНХААР: QPay 100000₮ хугацаа дууссаны дараа',created_at:'2026-12-01T00:00:00Z',booked_date:'2026-12-25'}],{now:Date.parse('2026-12-18T00:00:00Z'),today:'2026-12-18'}).length,1,'paid-but-cancelled stays on the strip');
// alerts follow the stamped source: a staff status change no longer hides a website row
assert.equal(newWebBookings([],[{id:9,source:'web',user_id:null,staff_id:3,status:'confirmed'}]).length,1);
assert.equal(newWebBookings([],[{id:9,source:'staff',user_id:'u',staff_id:null,status:'confirmed'}]).length,0);

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const ub=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ulaanbaatar'}).format(d);
const today=ub(new Date()), later=ub(new Date(Date.now()+9*86400000)), past=ub(new Date(Date.now()-9*86400000));
const ago_=h=>new Date(Date.now()-h*3600000).toISOString();
const mock=(role,email)=>{
  const svc={service_id:1,calendar_id:1,service:'Cabin'};
  const rows={profiles:[{id:'u1',email,full_name:'User',role}],
    services:[{id:1,slug:'cryocabin',name:'Cabin',category:'cryo',duration_minutes:3,price:149000,active:true,sort:1}],
    staff:[{id:7,name:'Чимгээ',active:true,sort:1},{id:8,name:'Номин',active:true,sort:2}],
    customers:[],
    bookings:[
      {id:1,ref:'STAFF-1',customer_name:'Бат',phone:'99112233',...svc,booked_date:today,booked_time:'10:00',starts_at:today+'T10:00:00+08:00',status:'confirmed',payment_status:'pending',booking_kind:'standard',source:'staff',created_by_name:'Номин',created_at:ago_(0.5)},
      {id:2,ref:'CRYO-2',customer_name:'Сараа',phone:'88112233',...svc,booked_date:later,booked_time:'15:00',starts_at:later+'T15:00:00+08:00',status:'pending',payment_status:'pending',booking_kind:'standard',source:'web',user_id:'c1',organization:'Голомт банк',headcount:12,created_at:ago_(0.2)},
      {id:3,ref:'STAFF-3',customer_name:'Дулмаа',phone:'99001122',...svc,booked_date:today,booked_time:'12:00',starts_at:today+'T12:00:00+08:00',status:'confirmed',payment_status:'pending',booking_kind:'standard',note:'Ажилтнаар бүртгэсэн: Чимгээ. ',created_at:ago_(3)},
      {id:4,ref:'OLD-4',customer_name:'Хуучин',phone:'99887766',...svc,booked_date:past,booked_time:'11:00',starts_at:past+'T11:00:00+08:00',status:'done',payment_status:'paid',booking_kind:'standard',created_at:ago_(300)}],
    sales:[],packages:[],gift_cards:[],gift_card_uses:[]};
  return `const data=${JSON.stringify(rows)};const session={user:{id:'u1',email:${JSON.stringify(email)}}};window.__requested=[];window.__rpc=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
   rpc:async(name,args)=>{window.__rpc.push([name,args]);if(name==='set_booking_status'){const b=data.bookings.find(x=>x.id===args.p_booking_id);return{data:{booking:{...b,status:args.p_status,staff_id:args.p_staff_id}},error:null};}return{data:name==='is_admin'?${role!=='staff'}:[],error:null};},
   from(table){window.__requested.push(table);let single=false;const q={select(){return q},order(){return q},is(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},then(r){const rows=data[table]||[];r({data:single?(rows[0]||null):rows,error:null})}};return q},
   channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
};
const open=async(browser,role,email)=>{
  const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
  await page.route('**/*',async route=>{const url=new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:types.js,body:mock(role,email)});
    if(url.hostname!=='test.local')return route.abort();
    const path=url.pathname==='/'?'/admin.html':url.pathname;
    if(path==='/supabase-config.js')return route.fulfill({contentType:types.js,body:`window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};`});
    try{return route.fulfill({contentType:types[path.split('.').pop()]||'text/plain',body:await readFile(new URL('..'+path,import.meta.url))});}catch{return route.fulfill({status:404,body:''});}});
  await page.goto('https://test.local/');await page.locator('#shell').waitFor({state:'visible',timeout:10000});
  await page.waitForFunction(()=>window.__requested.includes('sales'),null,{timeout:10000});
  await page.locator('#navBookings').click();
  return {page,errors};
};
const browser=await chromium.launch({headless:true});
try{
  const {page,errors}=await open(browser,'admin','admin@test.mn');
  await page.locator('#bkFresh').waitFor({state:'visible'});
  const cards=await page.locator('#bkFreshList .fresh-card').allInnerTexts();
  assert.equal(cards.length,3);
  assert.match(cards[0],/Вэб[\s\S]*ШИНЭ[\s\S]*БАТАЛГААЖУУЛАХ[\s\S]*Сараа[\s\S]*Үйлчлүүлэгч өөрөө вэбээр/,'website booking first and marked');
  assert.match(cards[1],/Ажилтан[\s\S]*ШИНЭ[\s\S]*Бат[\s\S]*Бүртгэсэн: Номин/);
  assert.match(cards[2],/Ажилтан[\s\S]*Дулмаа[\s\S]*Бүртгэсэн: Чимгээ/);
  // the list: today and later by default, with the registrar column
  const listed=async()=>page.locator('#bkBody tr.booking-group-row').allInnerTexts();
  let list=await listed();
  assert.equal(list.length,3,'past booking hidden by «Өнөөдөр ба цаашид»');
  assert.match(list.join('\n'),/Ажилтан Номин/);assert.match(list.join('\n'),/Вэб/);
  await page.locator('#bkOrder').selectOption('created');list=await listed();
  assert.match(list[0],/Сараа/,'newest entry first');assert.match(list[2],/Дулмаа/);
  await page.locator('#bkSource').selectOption('web');list=await listed();assert.equal(list.length,1);assert.match(list[0],/Сараа/);
  assert.match(cards[0],/Байгууллага · 12 хүн[\s\S]*Голомт банк · Сараа/,'organization booking marked on the card');
  await page.locator('#bkSource').selectOption('org');list=await listed();assert.equal(list.length,1);assert.match(list[0],/Байгууллага · 12 хүн/);
  await page.locator('#bkSource').selectOption('all');await page.locator('#bkScope').selectOption('all');
  assert.equal((await listed()).length,4,'all time shows the past one');
  assert.equal(await page.locator('#bkBody tr.booking-group-row.booking-new').count(),2,'new rows highlighted in the list');
  // confirm the website booking from the strip
  await page.locator('#bkFreshList .fresh-card').first().getByRole('button',{name:'Баталгаажуулах'}).click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='set_booking_status'));
  const call=await page.evaluate(()=>window.__rpc.find(([n])=>n==='set_booking_status')[1]);
  assert.deepEqual([call.p_booking_id,call.p_status],[2,'confirmed']);
  assert.doesNotMatch((await page.locator('#bkFreshList .fresh-card').first().innerText()),/БАТАЛГААЖУУЛАХ/);
  assert.deepEqual(errors,[]);
  // staff: upcoming bookings beyond tomorrow are visible too
  const staff=await open(browser,'staff','desk@test.mn');
  assert.match((await staff.page.locator('#bkBody').innerText()),/Сараа/,'staff see a booking nine days ahead');
  assert.deepEqual(staff.errors,[]);
}finally{await browser.close();}
console.log('PASS new bookings on top, website vs staff, registrar and time, upcoming list, order and source filters, confirm from the strip. Mock data only.');
