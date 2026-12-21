// Services, packages, price, discount and payment in one form: the page's
// arithmetic, then the form in Chromium against mock data.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {orderTotals} from '../order-composer.js';

// the example package from the brief, for 2 people, 10% off, 100 000 deposit
let t=orderTotals({lines:[{units:10,unit_price:30000},{units:2,unit_price:100000},{units:3,unit_price:40000},{units:2,unit_price:80000}],people:2,dType:'percent',dValue:10,payment:{cash:100000}});
assert.equal(t.subtotal,(300000+200000+120000+160000)*2);assert.equal(t.discount,156000);assert.equal(t.total,1404000);assert.equal(t.balance,1304000);assert.equal(t.needsReason,true);
t=orderTotals({lines:[{units:1,unit_price:35000}],payment:{khan:35000}});assert.deepEqual([t.total,t.balance,t.needsReason],[35000,0,false]);
t=orderTotals({lines:[{units:1,unit_price:35000}],override:'30000'});assert.equal(t.total,30000);assert.equal(t.needsReason,true,'a lowered total needs a reason');
t=orderTotals({lines:[{units:1,unit_price:35000}],override:'40000'});assert.equal(t.needsReason,false,'a raised total does not');
t=orderTotals({lines:[{units:1,unit_price:35000}],dType:'amount',dValue:50000});assert.equal(t.total,0,'discount never goes below zero');
t=orderTotals({lines:[{units:1,unit_price:1000}],payment:{cash:900,golomt:200}});assert.equal(t.overpaid,true);

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const mock=(role,email)=>{
  const rows={profiles:[{id:'u1',email,full_name:'User',role}],
    services:[{id:1,slug:'ledpro',name:'Red Light',category:'device',duration_minutes:20,price:30000,active:true,sort:1},{id:2,slug:'cryocabin',name:'Cryo',category:'device',duration_minutes:3,price:100000,active:true,sort:2},
      {id:3,slug:'oxygen',name:'Хүчилтөрөгчийн кабин',category:'device',duration_minutes:60,price:40000,active:true,sort:3},{id:4,slug:'massage',name:'Бариа засал',category:'massage',duration_minutes:60,price:80000,active:true,sort:4}],
    staff:[{id:7,name:'Чимгээ',active:true,sort:1,user_id:'u1'}],
    customers:[{id:5,full_name:'Бат-Эрдэнэ',phone:'99112233'}],bookings:[],sales:[],
    packages:[{id:9,name:'RE:SET',price:250000,active:true,service_units:[{service_id:2,units:2},{service_id:1,units:5}]}],
    orders:[{id:40,ref:'ORD-1',kind:'package',customer_name:'Сараа',phone:'88112233',people:1,total:500000,discount_amount:0,status:'open',sale_date:'2026-12-01',payer_type:'person',order_lines:[{service_name:'Cryo',units:5}],order_payments:[{amount:200000,cash:200000,paid_on:'2026-12-01',staff_name:'Чимгээ'}]}]};
  return `const data=${JSON.stringify(rows)};const session={user:{id:'u1',email:${JSON.stringify(email)}}};window.__requested=[];window.__rpc=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
   rpc:async(name,a)=>{window.__rpc.push([name,a]);
     if(name==='order_create')return{data:{id:41,ref:'ORD-2',kind:a.p.kind,customer_name:a.p.customer_name,total:1404000,paid:100000,balance:1304000,status:'open',sale_date:'2026-12-18',people:a.p.people,lines:a.p.lines.map(l=>({service_name:'x',units:l.units})),payments:[]},error:null};
     if(name==='open_balances')return{data:[{kind:'contract',id:77,ref:'PKG-77',date:'2026-11-02',customer_name:'Оюука',phone:'99001122',label:'Багц: RE:SET',total:300000,paid:150000,balance:150000,payments:[]},{kind:'receivable',id:3,ref:'BK-3',date:'2026-10-01',customer_name:'Тэмүүлэн',label:'Cryo',total:50000,paid:0,balance:50000,payments:[]}],error:null};
     if(name==='organization_summary')return{data:[{organization:'Голомт банк',contact:'Болор',phone:'99001122',bookings:2,waiting:1,people:12,next_date:'2026-12-21',orders:1,total:600000,paid:200000,balance:400000}],error:null};
     if(name==='package_checkout')return{data:{sale:{}},error:null};
     if(name==='order_pay')return{data:{...data.orders[0],lines:data.orders[0].order_lines,payments:[],paid:500000,balance:0,status:'paid'},error:null};
     return{data:name==='is_admin'?${role!=='staff'}:[],error:null};},
   from(table){window.__requested.push(table);let single=false;const q={select(){return q},order(){return q},is(){return q},eq(){return q},neq(){return q},gte(){return q},lte(){return q},in(){return q},range(){return q},limit(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},
     then(r){const rows=data[table]||[];r({data:single?(rows[0]||null):rows,error:null})}};return q},
   channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}});`;
};
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
  await page.route('**/*',async route=>{const url=new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:types.js,body:mock('staff','desk@test.mn')});
    if(url.hostname!=='test.local')return route.abort();
    const path=url.pathname==='/'?'/admin.html':url.pathname;
    if(path==='/supabase-config.js')return route.fulfill({contentType:types.js,body:`window.CRYO_SUPABASE={url:'https://test.local',anonKey:'k'};`});
    try{return route.fulfill({contentType:types[path.split('.').pop()]||'text/plain',body:await readFile(new URL('..'+path,import.meta.url))});}catch{return route.fulfill({status:404,body:''});}});
  await page.goto('https://test.local/');await page.locator('#shell').waitFor({state:'visible',timeout:10000});
  await page.waitForFunction(()=>window.__requested.includes('sales'),null,{timeout:10000});
  // from the reception desk straight to the form
  await page.locator('#todayNewOrder').click();
  await page.locator('[data-panel="orders"]').waitFor({state:'visible'});
  await page.locator('#ocOrders tr').first().waitFor();
  assert.match(await page.locator('#ocOrders').innerText(),/Сараа[\s\S]*₮500,000[\s\S]*₮200,000[\s\S]*₮300,000[\s\S]*Үлдэгдэл төлөх/);
  assert.match(await page.locator('#ocDueTotal').innerText(),/₮500,000 · 3 бүртгэл/,'older package and receivable balances are counted');
  await page.locator('#ocOrgs tr',{hasText:'Голомт банк'}).waitFor();
  assert.match(await page.locator('#ocOrgs').innerText(),/Голомт банк[\s\S]*Болор · 99001122[\s\S]*2 \(1 хүлээгдэж буй\) · 1 тооцоо[\s\S]*12[\s\S]*₮600,000[\s\S]*₮200,000[\s\S]*₮400,000/);
  assert.match(await page.locator('#ocOrders').innerText(),/Оюука[\s\S]*Багц: RE:SET[\s\S]*₮150,000/);
  assert.match(await page.locator('#ocOrders tr',{hasText:'Тэмүүлэн'}).innerText(),/Захиалгын «Төлбөр»/);
  // customer found by Latin letters
  await page.locator('#ocCustomer').fill('bat');await page.locator('.customer-suggestion').first().click();
  assert.equal(await page.locator('#ocPhone').inputValue(),'99112233');
  // build the brief's package: Red Light 10, Cryo 2, Oxygen 3, Бариа 2, for 2 people
  await page.locator('#ocKind').selectOption('package');
  const add=async(name,times)=>{for(let i=0;i<times;i++)await page.locator('#ocServices button',{hasText:name}).click();};
  await add('Red Light',1);await page.locator('#ocLines input[type=number]').first().fill('10');await page.locator('#ocLines input[type=number]').first().dispatchEvent('change');
  await add('Cryo',2);await add('Хүчилтөрөгчийн',3);await add('Бариа',2);
  await page.locator('#ocPeople').fill('2');await page.locator('#ocPeople').dispatchEvent('input');
  assert.equal(await page.locator('#ocSubtotal').innerText(),'₮1,560,000');
  assert.match(await page.locator('#ocSave').innerText(),/34 эрх/);
  await page.locator('#ocDiscountValue').fill('10');await page.locator('#ocDiscountValue').dispatchEvent('input');
  assert.equal(await page.locator('#ocReasonField').isVisible(),true,'discount asks for a reason');
  assert.equal(await page.locator('#ocTotal').innerText(),'₮1,404,000');
  assert.equal(await page.locator('#ocPaid').innerText(),'₮1,404,000','full payment follows the total');
  await page.locator('#ocPayMode').selectOption('split');await page.locator('#ocPay_cash').fill('100000');await page.locator('#ocPay_cash').dispatchEvent('input');
  assert.equal(await page.locator('#ocBalance').innerText(),'₮1,304,000');
  await page.locator('#ocReason').fill('Шинэ жилийн урамшуулал');
  await page.locator('#ocSave').click();
  await page.locator('.ui-ask').waitFor();await page.locator('#uiAskYes').click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='order_create'));
  const p=await page.evaluate(()=>window.__rpc.find(([n])=>n==='order_create')[1].p);
  assert.equal(p.kind,'package');assert.equal(p.customer_id,5);assert.equal(p.people,2);assert.equal(p.staff_id,7);
  assert.deepEqual(p.lines.map(l=>[l.service_id,l.units,l.unit_price]),[[1,10,30000],[2,2,100000],[3,3,40000],[4,2,80000]]);
  assert.deepEqual([p.discount_type,p.discount_value,p.discount_reason],['percent',10,'Шинэ жилийн урамшуулал']);
  assert.deepEqual(p.payment,{cash:100000});
  await page.waitForFunction(()=>/ORD-2/.test(document.getElementById('ocSaveStatus').textContent));
  assert.equal(await page.locator('#ocLines input').count(),0,'form cleared after saving');
  // ready package fills the lines and keeps its price
  await page.locator('#ocTemplate').selectOption('9');
  assert.equal(await page.locator('#ocKind').inputValue(),'package');
  assert.equal(await page.locator('#ocTotal').innerText(),'₮250,000');assert.equal(await page.locator('#ocReason').inputValue(),'Бэлэн багцын үнэ');
  // pay the rest of an earlier one
  await page.locator('#ocOrders tr',{hasText:'Сараа'}).getByRole('button',{name:'Үлдэгдэл төлөх'}).click();
  assert.equal(await page.locator('#ocRest_cash').inputValue(),'300000');
  await page.locator('#ocRestSave').click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='order_pay'));
  const pay=await page.evaluate(()=>window.__rpc.find(([n])=>n==='order_pay')[1].p);
  assert.deepEqual([pay.order_id,pay.payment.cash,pay.staff_id],[40,300000,7]);
  // older package: split across two methods, one checkout call each
  await page.locator('#ocOrders tr',{hasText:'Оюука'}).getByRole('button',{name:'Үлдэгдэл төлөх'}).click();
  await page.locator('#ocRest_cash').fill('100000');await page.locator('#ocRest_khan').fill('50000');
  await page.locator('#ocRestSave').click();
  await page.waitForFunction(()=>window.__rpc.filter(([n])=>n==='package_checkout').length===2);
  const pk=await page.evaluate(()=>window.__rpc.filter(([n])=>n==='package_checkout').map(([,a])=>a.p));
  assert.deepEqual(pk.map(x=>[x.action,x.contract_id,x.payment_method,x.amount,x.staff_id]),[['pay',77,'cash',100000,7],['pay',77,'khan',50000,7]]);
  assert.notEqual(pk[0].request_id,pk[1].request_id);assert.match(pk[0].request_id,/^[0-9a-f-]{36}$/);
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
console.log('PASS orders: mix any services and quantities, people, ready or own package, override, % / ₮ discount with reason, full / split / deposit, pay the rest. Mock data only.');
