// Website booking: no sign-in, three kinds of visit, day and time, name and
// phone, QPay deposit, confirmed when paid. Chromium against a mocked backend
// and a mocked web-booking function; no real QPay call.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {paidAmount,firstPaymentId,qpayClient,qpayConfig} from '../supabase/functions/web-booking/qpay.js';

// QPay helpers
assert.equal(paidAmount({count:1,paid_amount:100000,rows:[{payment_status:'PAID',payment_amount:'100000',payment_id:'p1'}]}),100000);
assert.equal(paidAmount({count:0,rows:[]}),0);
assert.equal(paidAmount({count:1,rows:[{payment_status:'FAILED',payment_amount:100000}]}),0);
assert.equal(firstPaymentId({rows:[{payment_status:'PAID',payment_id:77}]}),'77');
assert.equal(qpayConfig({}).ready,false);
{
  const calls=[];const fake=async(url,init)=>{calls.push([url,init]);const body=url.endsWith('/token')?{access_token:'T',expires_in:600}:url.endsWith('/invoice')?{invoice_id:'I1',qr_image:'b64',urls:[]}:{count:0,rows:[]};return{ok:true,text:async()=>JSON.stringify(body)};};
  const q=qpayClient(qpayConfig({QPAY_USERNAME:'u',QPAY_PASSWORD:'p',QPAY_INVOICE_CODE:'C'}),fake);
  const inv=await q.invoice({ref:'WEB-1',amount:100000,description:'d',callbackUrl:'https://x/cb'});await q.check('I1');
  assert.equal(inv.invoice_id,'I1');assert.equal(calls.filter(([u])=>u.endsWith('/v2/auth/token')).length,1,'token reused');
  assert.match(calls[0][1].headers.authorization,/^Basic /);assert.equal(calls[1][1].headers.authorization,'Bearer T');
  const sent=JSON.parse(calls[1][1].body);assert.deepEqual([sent.invoice_code,sent.sender_invoice_no,sent.amount,sent.callback_url],['C','WEB-1',100000,'https://x/cb']);
  assert.deepEqual(JSON.parse(calls[2][1].body).object_type,'INVOICE');
}

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp',woff2:'font/woff2'};
const supabaseMock=`const data={services:[{id:39,slug:'web-devices',name:'Тоног төхөөрөмжийн үйлчилгээ (вэб)',duration_minutes:60,price:0,active:true},{id:8,slug:'massage',name:'Бариа',duration_minutes:90,active:true},{id:9,slug:'facial',name:'Гоо',duration_minutes:60,active:true}],
  web_booking_categories:[{key:'devices',label:'Тоног төхөөрөмжийн үйлчилгээ',description:'Cryo…',service_slug:'web-devices',deposit:100000,sort:1},{key:'massage',label:'Бариа засал',service_slug:'massage',deposit:100000,sort:2},{key:'beauty',label:'Гоо сайхны үйлчилгээ',service_slug:'facial',deposit:100000,sort:3}],
  booking_blocks:[]};
 export const createClient=()=>({auth:{getSession:async()=>({data:{session:null}}),getUser:async()=>({data:{user:null}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}}},
  from(t){const q={select(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},order(){return q},in(){return q},is(){return q},limit(){return q},maybeSingle(){return q},then(r){r({data:data[t]||[],error:null})}};return q},
  rpc:async()=>({data:null,error:null}),channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];const sent=[];let checks=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());
    if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('supabase'))return route.fulfill({contentType:types.js,body:supabaseMock});
    if(url.pathname==='/functions/v1/web-booking'){const body=JSON.parse(req.postData()||'{}');sent.push(body);
      if(body.action==='org')return route.fulfill({contentType:'application/json',body:JSON.stringify({ref:'ORG-261220-XYZ789',organization:body.organization,headcount:body.headcount,label:'Тоног төхөөрөмжийн үйлчилгээ',booked_date:'x',booked_time:'09:00'})});
      if(body.action==='hold'&&body.phone==='99887766')return route.fulfill({contentType:'application/json',body:JSON.stringify({ref:'WEB-261220-FREE01',amount:0,free:true,status:'paid',booking_status:'confirmed',label:'Бариа засал',booked_date:'x',booked_time:'12:00'})});
      if(body.action==='hold')return route.fulfill({contentType:'application/json',body:JSON.stringify({ref:'WEB-261220-ABC123',amount:100000,label:'Бариа засал',booked_date:'x',booked_time:'11:00',expires_at:new Date(Date.now()+900000).toISOString(),qr_image:'iVBORw0KGgo=',urls:[{name:'khan',description:'Хаан банк',link:'khanbank://q?qPay_QRcode=1',logo:'https://qpay.mn/k.png'},{name:'bad',description:'bad',link:'javascript:alert(1)'}]})});
      checks++;return route.fulfill({contentType:'application/json',body:JSON.stringify({ref:'WEB-261220-ABC123',status:checks>=2?'paid':'pending',booking_status:checks>=2?'confirmed':'pending',amount:100000})});}
    if(url.hostname!=='test.local')return route.abort();
    const path=url.pathname==='/'?'/index.html':url.pathname;
    if(path==='/supabase-config.js')return route.fulfill({contentType:types.js,body:`window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};`});
    try{return route.fulfill({contentType:types[path.split('.').pop()]||'text/plain',body:await readFile(new URL('..'+decodeURIComponent(path),import.meta.url))});}catch{return route.fulfill({status:404,body:''});}});
  await page.goto('https://test.local/');
  await page.evaluate(()=>openModal());
  await page.locator('.web-cat').first().waitFor();
  assert.deepEqual(await page.locator('.web-cat b').allInnerTexts(),['Тоног төхөөрөмжийн үйлчилгээ','Бариа засал','Гоо сайхны үйлчилгээ'],'only three choices');
  assert.equal(await page.locator('#b_package').count(),0,'no «package credit» option');
  assert.equal(await page.locator('text=Хүсэлт бүртгэгдлээ').count(),0,'no «request received» step');
  await page.locator('.web-cat',{hasText:'Бариа засал'}).click();
  await page.locator('.date-tab').nth(2).click();
  await page.locator('.time-slot:not([disabled])').first().waitFor();
  const times=await page.locator('.time-slot').allInnerTexts();assert.deepEqual(times.slice(0,3),['09:00','10:30','12:00'],'90-minute massage slots');
  await page.locator('.time-slot',{hasText:'10:30'}).click();
  await page.locator('#step1 .btn-primary').click();
  assert.match(await page.locator('#sum_service').innerText(),/Бариа засал/);assert.match(await page.locator('#sum_deposit').innerText(),/Анх удаа ₮100,000 · дараагийнх үнэгүй/);
  await page.locator('#b_name').fill('Сараа');await page.locator('#b_phone').fill('+976 8811-2233');
  await page.locator('#bookingPayButton').click();
  await page.locator('#step2b.active').waitFor();
  const hold=sent.find(b=>b.action==='hold');
  assert.equal(hold.category,'massage');assert.equal(hold.name,'Сараа');assert.equal(hold.phone,'88112233');assert.match(hold.starts_at,/T10:30:00\+08:00$/);
  assert.match(await page.locator('#qrImage').getAttribute('src'),/^data:image\/png;base64,/);
  assert.equal(await page.locator('.qpay-bank').count(),1,'unsafe bank link dropped');
  await page.locator('#step3.active').waitFor({timeout:15000});
  assert.match(await page.locator('#step3').innerText(),/Таны цаг амжилттай баталгаажлаа[\s\S]*WEB-261220-ABC123[\s\S]*Сараа · 88112233[\s\S]*₮100,000 төлсөн · дараагийнх үнэгүй/);
  // paid the 100 000₮ before: confirmed at once, no QR
  await page.locator('#step3 .btn-primary').click();
  await page.evaluate(()=>openModal());
  await page.locator('.web-cat',{hasText:'Бариа засал'}).click();
  await page.locator('.date-tab').nth(2).click();
  await page.locator('.time-slot:not([disabled])').first().click();
  await page.locator('#step1 .btn-primary').click();
  await page.locator('#b_name').fill('Дорж');await page.locator('#b_phone').fill('99887766');
  const checksBefore=checks;
  await page.locator('#bookingPayButton').click();
  await page.locator('#step3.active').waitFor();
  assert.match(await page.locator('#step3').innerText(),/Таны цаг амжилттай баталгаажлаа[\s\S]*өмнө нь 100,000₮ төлсөн[\s\S]*WEB-261220-FREE01[\s\S]*Үнэгүй \(өмнө 100,000₮ төлсөн\)/);
  await page.waitForTimeout(500);assert.equal(checks,checksBefore,'no payment polling for a free booking');
  // an organization books for its staff: no deposit, headcount, confirmation by phone
  await page.locator('#step3 .btn-primary').click();
  await page.evaluate(()=>openModal());
  await page.locator('#whoOrg').click();
  await page.locator('.web-cat',{hasText:'Тоног'}).click();
  await page.locator('.date-tab').nth(3).click();
  await page.locator('.time-slot:not([disabled])').first().click();
  await page.locator('#step1 .btn-primary').click();
  assert.equal(await page.locator('#b_org').isVisible(),true);assert.equal(await page.locator('#sum_deposit').isVisible(),false,'no deposit for organizations');
  assert.match(await page.locator('#bookingPayButton').innerText(),/Захиалга илгээх/);
  await page.locator('#bookingPayButton').click();
  assert.equal(sent.some(b=>b.action==='org'),false,'organization name required');
  await page.locator('#b_org').fill('Голомт банк');await page.locator('#b_name').fill('Болор');await page.locator('#b_phone').fill('99001122');await page.locator('#b_count').fill('12');
  await page.locator('#bookingPayButton').click();
  await page.locator('#step3.active').waitFor();
  const org=sent.find(b=>b.action==='org');
  assert.deepEqual([org.category,org.organization,org.name,org.phone,org.headcount],['devices','Голомт банк','Болор','99001122',12]);
  assert.match(await page.locator('#step3').innerText(),/Байгууллагын захиалга хүлээн авлаа[\s\S]*ORG-261220-XYZ789[\s\S]*Голомт банк · Болор · 99001122[\s\S]*12 хүн/);
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
console.log('PASS public web booking: no sign-in, three choices, day/time, name/phone, QPay QR and bank links for the first booking (₮100,000), polled until paid, confirmed message; a returning payer is confirmed free; organization booking with headcount and no deposit. Mocked backend.');
