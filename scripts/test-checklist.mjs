// Daily staff checklist: pure day/history checks, then the page in Chromium
// against mock data (staff ticks today with a note, admin adds a job and looks back).
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {checklistDay,checklistHistory,itemsForDay} from '../checklist.js';

const items=[
  {id:1,title:'Үүд цэвэрлэх',shift:'morning',sort:1,active:true,created_at:'2026-12-01T00:00:00Z'},
  {id:2,title:'Азот шалгах',shift:'any',sort:1,active:true,created_at:'2026-12-01T00:00:00Z'},
  {id:3,title:'Касс хаах',shift:'evening',sort:1,active:true,created_at:'2026-12-10T00:00:00Z'},
  {id:4,title:'Хуучин ажил',shift:'any',sort:2,active:false,created_at:'2026-12-01T00:00:00Z'}];
const marks=[{item_id:1,work_date:'2026-12-09',done:true},{item_id:4,work_date:'2026-12-09',done:true},{item_id:2,work_date:'2026-12-11',done:false,note:'сав дууссан'}];
assert.deepEqual(itemsForDay(items,marks,'2026-12-09').map(i=>i.id),[1,2,4],'job added later does not count earlier; a removed job counts where it was marked');
assert.deepEqual(checklistDay(items,marks,'2026-12-11').map(r=>r.item.id),[1,2,3],'morning, all day, evening');
const h=checklistHistory(items,marks,['2026-12-11','2026-12-09']);
assert.deepEqual(h.map(x=>[x.done,x.total,x.pct]),[[0,3,0],[2,3,67]]);
assert.deepEqual(h[1].missed,['Азот шалгах']);

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const ub=o=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ulaanbaatar'}).format(new Date(Date.now()+o*86400000));
const mock=(role,email)=>{
  const rows={profiles:[{id:'u1',email,full_name:'User',role}],
    services:[{id:1,slug:'cryocabin',name:'Cabin',category:'cryo',duration_minutes:3,price:149000,active:true,sort:1}],
    staff:[{id:7,name:'Чимгээ',active:true,sort:1,user_id:'u1'},{id:8,name:'Номин',active:true,sort:2}],
    customers:[],bookings:[],sales:[],packages:[],
    checklist_items:[{id:1,title:'Үүд цэвэрлэх',shift:'morning',sort:1,active:true,staff_id:8,created_at:'2026-01-01T00:00:00Z'},{id:2,title:'Азот шалгах',shift:'any',sort:1,active:true,created_at:'2026-01-01T00:00:00Z'}],
    checklist_marks:[{id:1,item_id:1,work_date:ub(-1),done:true,done_at:new Date().toISOString(),staff_name:'Номин'}]};
  return `const data=${JSON.stringify(rows)};const session={user:{id:'u1',email:${JSON.stringify(email)}}};window.__requested=[];window.__rpc=[];window.__writes=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
   rpc:async(name,a)=>{window.__rpc.push([name,a]);if(name==='checklist_mark')return{data:{id:99,item_id:a.p_item_id,work_date:a.p_date,done:a.p_done,note:a.p_note,done_at:a.p_done?new Date().toISOString():null,staff_name:'Чимгээ',updated_at:new Date().toISOString()},error:null};return{data:name==='is_admin'?${role!=='staff'}:[],error:null};},
   from(table){window.__requested.push(table);let single=false,payload=null;const q={select(){return q},order(){return q},is(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},
     insert(r){payload={...r,id:50,active:true,created_at:new Date().toISOString()};window.__writes.push([table,'insert',r]);return q},update(r){window.__writes.push([table,'update',r]);payload=r;return q},
     then(r){const rows=data[table]||[];r({data:payload||(single?(rows[0]||null):rows),error:null})}};return q},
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
  await page.locator('#navChecklist').click();
  await page.locator('#ckList .ck-row').first().waitFor();
  return {page,errors};
};
const browser=await chromium.launch({headless:true});
try{
  // staff (own login): today only, tick with a note
  const {page,errors}=await open(browser,'staff','desk@test.mn');
  assert.equal(await page.locator('#ckDate').isDisabled(),true,'staff cannot change the day');
  assert.equal(await page.locator('#ckManage').isVisible(),false,'job list is admin-only');
  let text=await page.locator('#ckList').innerText();
  assert.match(text,/ӨГЛӨӨ[\s\S]*Үүд цэвэрлэх[\s\S]*Хариуцагч: Номин[\s\S]*Хийгээгүй[\s\S]*ӨДӨРЖИН[\s\S]*Азот шалгах/i);
  assert.match(await page.locator('#ckProgress').innerText(),/0 \/ 2/);
  await page.locator('.ck-note').nth(1).fill('2 сав үлдсэн');
  await page.locator('.ck-row').nth(1).locator('input[type=checkbox]').check();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='checklist_mark'));
  const call=await page.evaluate(()=>window.__rpc.filter(([n])=>n==='checklist_mark').at(-1)[1]);
  assert.equal(call.p_item_id,2);assert.equal(call.p_done,true);assert.equal(call.p_staff_id,7);assert.equal(call.p_note,'2 сав үлдсэн');
  assert.match(await page.locator('#ckProgress').innerText(),/1 \/ 2 хийсэн · 50%/);
  assert.match(await page.locator('.ck-row').nth(1).innerText(),/Хийсэн \d\d:\d\d · Чимгээ/);
  assert.match(await page.locator('#ckHistory').innerText(),/1 \/ 2[\s\S]*50%/);
  assert.deepEqual(errors,[]);
  // admin: add a job, see yesterday
  const admin=await open(browser,'admin','boss@test.mn');
  assert.equal(await admin.page.locator('#ckManage').isVisible(),true);
  await admin.page.locator('#ckItemTitle').fill('Касс хаах');await admin.page.locator('#ckItemShift').selectOption('evening');await admin.page.locator('#ckItemStaff').selectOption('8');
  await admin.page.locator('#ckItemSave').click();
  await admin.page.waitForFunction(()=>window.__writes.some(([t,k])=>t==='checklist_items'&&k==='insert'));
  const ins=await admin.page.evaluate(()=>window.__writes.find(([t,k])=>t==='checklist_items'&&k==='insert')[2]);
  assert.deepEqual([ins.title,ins.shift,ins.staff_id],['Касс хаах','evening',8]);
  assert.match(await admin.page.locator('#ckList').innerText(),/ОРОЙ[\s\S]*Касс хаах/i);
  await admin.page.locator('#ckHistory button').nth(1).click();
  assert.equal(await admin.page.locator('#ckDate').inputValue(),ub(-1));
  assert.match(await admin.page.locator('.ck-row').first().innerText(),/Хийсэн[\s\S]*Номин/);
  assert.deepEqual(admin.errors,[]);
}finally{await browser.close();}
console.log('PASS checklist: staff tick today with note and time, progress and history, admin keeps the job list and reviews earlier days. Mock data only.');
