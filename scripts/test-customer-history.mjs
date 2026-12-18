// Customer page: the timeline helper, then the page in Chromium against mock data
// (history, packages used/left, money paid and owed, next booking, duplicates).
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {historyTimeline, fmtDay} from '../customer-history.js';

const H={customer:{id:5,full_name:'Батболд',phone:'99112233',is_vip:true,notes:'Нуруу өвддөг'},
  summary:{visits:5,first_visit:'2021-05-03',last_visit:'2024-07-09',paid:100000,balance:300000,
    next:{date:'2026-12-21',time:'11:00',service:'Cryo'},services:[{service:'Cryo',count:2}],packages:1},
  bookings:[{id:1,ref:'T1',date:'2026-12-21',time:'11:00',service:'Cryo',status:'confirmed',source:'web',deposit:100000,matched_by:'phone'},
    {id:2,ref:'T2',date:'2023-02-01',time:'10:00',service:'Cryo',status:'done',matched_by:'phone'},
    {id:3,ref:'T3',date:'2022-01-01',service:'X',status:'cancelled'}],
  sales:[{id:1,date:'2024-07-09',services:'Oxy',total:20000,matched_by:'phone'},{id:2,date:'2021-05-03',services:'Massage',total:30000,matched_by:'name'}],
  contracts:[{id:9,package:'10 Red light',purchased_on:'2023-01-01',total_units:10,used_units:3,left_units:7,used_by_service:[{service:'Red Light',used:3}],agreed_price:500000,paid:200000,balance:300000,matched_by:'id'}],
  orders:[],receivables:[]};

const tl=historyTimeline(H);
assert.deepEqual(tl.map(r=>r.date),['2026-12-21','2024-07-09','2023-02-01','2021-05-03'],'newest first, cancelled left out');
assert.equal(fmtDay('2024-07-09'),'2024.07.09');

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const mock=(role)=>{
  const rows={profiles:[{id:'u1',email:'boss@test.mn',full_name:'Boss',role}],services:[],staff:[{id:7,name:'Чимгээ',active:true,sort:1}],
    customers:[{id:5,full_name:'Батболд',phone:'99112233',is_vip:true,created_at:'2021-01-01'},{id:6,full_name:'Batbold',phone:'95555555',created_at:'2025-01-01'}],bookings:[],sales:[],packages:[]};
  return `const data=${JSON.stringify(rows)};const H=${JSON.stringify(H)};const session={user:{id:'u1',email:'boss@test.mn'}};window.__requested=[];window.__rpc=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
   rpc:async(name,a)=>{window.__rpc.push([name,a]);
     if(name==='customer_history')return{data:H,error:null};
     if(name==='customer_similar')return{data:[{id:6,full_name:'Batbold',phone:'95555555',same_phone:false}],error:null};
     if(name==='customer_merge')return{data:{...H.customer,notes:'Нэгтгэсэн: Batbold'},error:null};
     return{data:name==='is_admin'?${role!=='staff'}:[],error:null};},
   from(table){window.__requested.push(table);let single=false;const q={select(){return q},order(){return q},is(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},insert(){return q},update(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},
     then(r){const rows=data[table]||[];r({data:single?(rows[0]||null):rows,error:null})}};return q},
   channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
};
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
  await page.route('**/*',async route=>{const url=new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:types.js,body:mock('admin')});
    if(url.hostname!=='test.local')return route.abort();
    const path=url.pathname==='/'?'/admin.html':url.pathname;
    if(path==='/supabase-config.js')return route.fulfill({contentType:types.js,body:`window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};`});
    try{return route.fulfill({contentType:types[path.split('.').pop()]||'text/plain',body:await readFile(new URL('..'+path,import.meta.url))});}catch{return route.fulfill({status:404,body:''});}});
  await page.goto('https://test.local/');await page.locator('#shell').waitFor({state:'visible',timeout:10000});
  await page.waitForFunction(()=>window.__requested.includes('customers'),null,{timeout:10000});
  await page.locator('#navCustomers').click();
  // Latin search finds the Cyrillic name too
  await page.locator('#cusSearch').fill('batbold');await page.locator('#cusSearch').dispatchEvent('input');
  assert.equal(await page.locator('#cusBody tr').count(),2);
  await page.locator('#cusBody tr',{hasText:'Батболд'}).getByRole('button',{name:'Түүх'}).click();
  await page.locator('#cusHistory .ch-stats').waitFor();
  const text=await page.locator('#cusHistory').innerText();
  for(const want of [/5 удаа/,/2024\.07\.09/,/2021\.05\.03/,/₮100,000/,/₮300,000/,/2026\.12\.21 11:00 · Cryo/,/Ашигласан 3 · Үлдсэн 7 \/ 10 эрх/,/Red Light: 3/,/Cryo × 2/,/нэрээр олсон/,/Нуруу өвддөг/,/Ижил нэртэй бусад бүртгэл/])
    assert.match(text,want);
  assert.doesNotMatch(text,/2022\.01\.01/,'cancelled booking hidden');
  assert.deepEqual(await page.evaluate(()=>window.__rpc.find(([n])=>n==='customer_history')[1]),{p_customer_id:5});
  // admin merges the Latin duplicate
  await page.getByRole('button',{name:'Энэ рүү нэгтгэх'}).click();
  await page.locator('.ui-ask').waitFor();await page.locator('#uiAskYes').click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='customer_merge'));
  assert.deepEqual(await page.evaluate(()=>window.__rpc.find(([n])=>n==='customer_merge')[1]),{p_keep:5,p_drop:6});
  await page.waitForFunction(()=>document.querySelectorAll('#cusBody tr').length===1);
  // a new record with the same name in other letters asks first
  await page.locator('#cusAdd').click();
  await page.locator('#cusName').fill('Batbold');await page.locator('#cusPhone').fill('91234567');
  await page.locator('#cusSave').click();
  await page.locator('.ui-ask').waitFor();
  assert.match(await page.locator('.ui-ask').innerText(),/Ижил нэртэй[\s\S]*Батболд/);
  await page.locator('#uiAskNo').click();
  assert.equal(await page.locator('#cusForm').isVisible(),true,'cancel keeps the form open');
  // an existing phone opens that customer instead of a second record
  await page.locator('#cusName').fill('Өөр');await page.locator('#cusPhone').fill('99112233');
  await page.locator('#cusSave').click();
  await page.locator('#cusHistory .ch-stats').waitFor();
  assert.equal(await page.locator('#cusForm').isVisible(),false);
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
console.log('PASS customer history: full history, packages used/left, paid and owed, next booking, Latin/Cyrillic search, duplicate warning and admin merge. Mock data only.');
