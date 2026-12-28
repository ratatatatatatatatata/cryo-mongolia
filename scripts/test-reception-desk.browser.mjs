import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CRYO_BROWSER_BINARY});
const users=[{id:'staff-1',email:'staff@example.test',role:'staff'}], services=[{id:1,slug:'cryocabin',name:'Cryo',category:'cryo',duration_minutes:3,price:100,active:true,sort:1}];
const rows={profiles:users,services,staff:[{id:1,name:'QA',user_id:'staff-1',active:true}],customers:[],bookings:[]};
const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ulaanbaatar'}).format(new Date());
const fixture=(id,name,status,arrived,paid)=>({id,ref:'B'+id,booked_date:day,booked_time:'18:00',starts_at:day+'T18:00:00+08:00',calendar_id:1,service_id:1,customer_name:name,phone:'990001'+id,status,arrived_at:arrived?day+'T18:00:00+08:00':null,payment_status:paid?'paid':'pending',booking_kind:'standard'});
rows.bookings=[fixture(41,'Хүлээж буй хүн','pending',false,false),fixture(42,'Дууссан хүн','done',true,true)];
let bookingWrites=0, blockRead=false, blockBookings=true, arrivals=0, completions=0, legacyWrites=0, packageLookups=0, redemptionReads=0;
rows.package_redemptions=[];
const facade=`const session={user:{id:'staff-1',email:'staff@example.test'}};
export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}}},rpc:(name,payload)=>fetch('/fixture',{method:'POST',body:JSON.stringify({rpc:name,payload})}).then(r=>r.json()),from(table){let one=false,filter={},method='select',payload;const q={select(){return q},order(){return q},is(){return q},eq(k,v){filter[k]=v;return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},maybeSingle(){one=true;return q},single(){one=true;return q},insert(v){method='insert';payload=v;return q},then(ok,no){return fetch('/fixture',{method:'POST',body:JSON.stringify({table,one,filter,method,payload})}).then(r=>r.json()).then(ok,no)}};return q},channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
try {
 const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.hostname==='cdn.jsdelivr.net')return r.fulfill({contentType:'application/javascript',body:facade});
   if(u.hostname!=='fixture.test')return r.abort();
   const p=u.pathname;
   if(p==='/fixture'){
     const a=r.request().postDataJSON();const list=rows[a.table]||[];
     if(a.rpc){
       if(a.rpc==='set_booking_status'||a.rpc==='record_booking_provider'){legacyWrites++;return r.fulfill({json:{error:{message:'legacy completion disallowed'}}});}
       if(a.rpc==='cryo_visit_package_options'){
         packageLookups++;
         return r.fulfill({json:{data:{options:[{id:500,package_label:'QA пакет',services:[{label:'Cryo',remaining:2,needed:1}]}]}}});
       }
       if(a.rpc==='cryo_arrive_visit'||a.rpc==='complete_cryo_visit'){
         const matched=rows.bookings.filter(x=>a.payload.p_ids.includes(x.id));
         if(a.rpc==='cryo_arrive_visit'){arrivals++;matched.forEach(x=>{x.status='confirmed';x.arrived_at=day+'T18:00:00+08:00';});}
         else{completions++;matched.forEach(x=>{
           x.status='done';x.performed_by=a.payload.p_provider;
           if(x.booking_kind==='package'){
             assert.equal(a.payload.p_contract,500);
             x.package_contract_id=500;
             rows.package_redemptions.push({id:77,contract_id:500,used_on:day,units:1,service_id:x.service_id,service_label:'Cryo',staff_id:a.payload.p_provider,completed_booking_id:x.id});
           }
         });}
         return r.fulfill({json:{data:{bookings:matched}}});
       }
       return r.fulfill({json:{data:[],error:null}});
     }
     if(a.table==='package_redemptions'&&a.method==='select')redemptionReads++;
     if(a.table==='bookings'&&a.method==='select'&&blockBookings)return r.fulfill({json:{error:{code:'offline'}}});
     if(a.method==='insert'){
       if(a.table==='customers'){const result={id:100+list.length,...a.payload};list.push(result);return r.fulfill({json:{data:result}});}
       if(a.table==='bookings'){
         bookingWrites++;const inserted=a.payload.map(x=>({...x,id:200+list.length,booked_date:x.starts_at.slice(0,10),booked_time:x.starts_at.slice(11,16),calendar_id:1,blocked_until:new Date(Date.parse(x.starts_at)+1800000).toISOString()}));
         list.push(...inserted);
         for(const x of inserted)if(x.phone && !rows.customers.some(c=>c.phone===x.phone))rows.customers.push({id:100+rows.customers.length,phone:x.phone,full_name:x.customer_name});
         return r.fulfill({json:{data:inserted}});
       }
     }
     if(a.table==='customers'&&a.filter.phone&&blockRead)return r.fulfill({json:{error:{code:'42501'}}});
     const found=list.filter(row=>Object.entries(a.filter).every(([k,v])=>String(row[k])===String(v)));
     return r.fulfill({json:{data:a.one?found[0]||null:found}});
   }
   if(p==='/supabase-config.js')return r.fulfill({contentType:'application/javascript',body:`window.CRYO_SUPABASE={url:'https://fixture.test',anonKey:'test'};`});
   const pathname=p==='/'?'/admin.html':p;
   const mime={js:'application/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml'}[pathname.split('.').pop()]||'text/plain';
   try{return r.fulfill({contentType:mime,body:await readFile(new URL('..'+pathname,import.meta.url))});}catch{return r.fulfill({status:404,body:''});}
 });
 await page.goto('https://fixture.test/');
 const desk=page.locator('#todayDesk'), stages=desk.locator('#todayStages'), visits=desk.locator('#todayList');
 await desk.waitFor();await desk.locator('#todayRetry').waitFor();
 assert.equal(await desk.locator('#todayNewBooking').isEnabled(),false);
 blockBookings=false;await desk.locator('#todayRetry').click();
 await visits.getByText('Хүлээж буй хүн',{exact:false}).waitFor();
 assert.equal(await stages.locator('[data-stage=waiting] span').innerText(),'1');
 await stages.locator('[data-stage=waiting]').click();assert.equal(await visits.locator('article').count(),1);
 await visits.getByRole('button',{name:'Ирсэн гэж бүртгэх'}).click();assert.equal(arrivals,1);
 await stages.locator('[data-stage=service]').click();await visits.locator('summary').getByText('Үйлчилгээ дуусгах',{exact:true}).click();
 await visits.getByRole('combobox',{name:'Үйлчилгээ үзүүлсэн ажилтан'}).selectOption('1');
 await visits.getByRole('button',{name:'Хадгалах',exact:true}).click();assert.equal(completions,1);
 await stages.locator('[data-stage=payment]').click();
 await visits.getByRole('button',{name:'Төлбөр бүртгэх',exact:true}).click();
 await page.locator('#ledForm').waitFor({state:'visible'});
 await page.locator('#navBookings').click();
 await desk.locator('#todayWalkIn').click();assert.equal(await page.locator('#bkNewRecipient').inputValue(),'walk_in');
 await page.locator('#bkDeviceTabs').getByRole('button',{name:'Cryo',exact:true}).click();
 await page.locator('#bkScheduleSlots button').first().click();
 assert.equal(await page.locator('#bkNewPhone').isVisible(),false);
 await page.locator('#bkNewName').fill('Утасгүй хүн');await page.locator('#bkNewSave').click();
 await page.locator('#bkSavedStatus').getByText('Утасгүй ирэлтийн цаг хадгалагдлаа.').waitFor();
 assert.equal(bookingWrites,1);assert.equal(rows.customers.length,0);
 const width=await desk.evaluate(el=>({w:el.clientWidth,sw:el.scrollWidth}));assert.ok(width.sw<=width.w+1);
 const customers=page.locator('#navCustomers');
 await customers.click();await page.locator('#cusSearch').fill('old filter');
 await page.locator('#cusAdd').click();await page.locator('#cusName').fill('Шууд бүртгэл');await page.locator('#cusPhone').fill('+976 9900-0001');await page.locator('#cusSave').click();
 await page.locator('#cusBody').getByText('Шууд бүртгэл').waitFor();assert.equal(await page.locator('#cusSearch').inputValue(),'99000001');
 await page.reload();await customers.click();await page.locator('#cusSearch').fill('99000001');await page.locator('#cusBody').getByText('Шууд бүртгэл').waitFor();
 await page.locator('[data-view="bookings"]').first().click();
 await page.locator('#bkDeviceTabs').getByRole('button',{name:'Cryo',exact:true}).click();
 await desk.locator('#todayNewBooking').click();
 await page.locator('#bkScheduleSlots button:enabled').first().click();await page.locator('#bkNewName').fill('Цагаар бүртгэл');await page.locator('#bkNewPhone').fill('99000002');
 blockRead=true;await page.locator('#bkNewSave').click();await page.locator('#bkSavedStatus').getByText('Дахин цаг захиалах хэрэггүй.',{exact:false}).waitFor();
 blockRead=false;await page.locator('#bkVerifyCustomer').click();await page.locator('#bkSavedStatus').getByText('Цаг болон үйлчлүүлэгчийн бүртгэл хадгалагдлаа.').waitFor();
 assert.equal(bookingWrites,2);assert.equal(rows.customers.length,2);
 await customers.click();await page.locator('#cusSearch').fill('99000002');await page.locator('#cusBody').getByText('Цагаар бүртгэл').waitFor();
 // Old status and provider controls must redirect package bookings to the
 // atomic Today flow, with no legacy completion or duplicate deductions.
 rows.bookings.push({...fixture(43,'Багцтай хүн','confirmed',true,false),booking_kind:'package'});
 rows.customers.push({id:500,full_name:'Багцтай хүн',phone:'99000143'});
 await page.reload();
 await page.locator('#navBookings').click();
 await page.locator('#bkBody .booking-group-row').filter({hasText:'Багцтай хүн'}).getByRole('button',{name:/Дэлгэрэнгүй/}).click();
 const packageRow=page.locator('#bkBody tr').filter({has:page.getByRole('combobox',{name:'Үйлчилгээ үзүүлсэн ажилтан B43'})}).last();
 await packageRow.locator('select').first().selectOption('done');
 assert.equal(legacyWrites,0);
 await visits.getByText('Багцтай хүн',{exact:false}).waitFor();
 await visits.getByRole('combobox',{name:'Ашиглах багц'}).locator('option',{hasText:'QA пакет'}).waitFor({state:'attached'});
 await visits.getByRole('combobox',{name:'Ашиглах багц'}).selectOption('500');
 await visits.getByRole('combobox',{name:'Үйлчилгээ үзүүлсэн ажилтан'}).selectOption('1');
 const before=redemptionReads;
 await visits.getByRole('button',{name:'Хадгалах',exact:true}).click();
 await desk.locator('#todayFeedback').getByText('Багцын 1 эрх хасагдлаа.',{exact:false}).waitFor();
 assert.equal(legacyWrites,0);assert.equal(rows.package_redemptions.length,1);
 assert.equal(rows.bookings.find(x=>x.id===43).status,'done');
 assert.ok(packageLookups>=1);
 await page.waitForFunction(()=>document.querySelector('#todayFeedback').textContent.includes('Багцын 1 эрх хасагдлаа.'));
 assert.ok(redemptionReads>before,'Package redemptions reread immediately');
 assert.deepEqual(errors,[]);console.log('PASS staff reception in mobile Chromium with synthetic backend: failed load/retry, stages and filters, arrival, completion, payment form, phone-free booking, registration, and read-only verification');
} finally { await browser.close(); }
