// Гишүүнчлэл: pay 100 000₮ once, then the order form prices that customer's services at 0₮.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {MEMBERSHIP_FEE} from '../order-composer.js';
assert.equal(MEMBERSHIP_FEE,100000);

const {chromium}=createRequire(import.meta.url)('playwright');
const types={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'};
const mock=(role,email)=>{
  const rows={profiles:[{id:'u1',email,full_name:'User',role}],
    services:[{id:1,slug:'ledpro',name:'Red Light',category:'device',duration_minutes:20,price:30000,active:true,sort:1},{id:2,slug:'cryocabin',name:'Cryo',category:'device',duration_minutes:3,price:100000,active:true,sort:2},
      {id:3,slug:'oxygen',name:'Хүчилтөрөгчийн кабин',category:'device',duration_minutes:60,price:40000,active:true,sort:3},{id:4,slug:'massage',name:'Бариа засал',category:'massage',duration_minutes:60,price:80000,active:true,sort:4}],
    staff:[{id:7,name:'Чимгээ',active:true,sort:1,user_id:'u1'}],
    customers:[{id:5,full_name:'Бат-Эрдэнэ',phone:'99112233'},{id:6,full_name:'Сараа',phone:'88112233'}],customer_memberships:[{id:1,customer_id:5,customer_name:'Бат-Эрдэнэ',phone:'99112233',paid_on:'2026-12-01',fee:100000}],bookings:[],sales:[],
    packages:[{id:9,name:'RE:SET',price:250000,active:true,service_units:[{service_id:2,units:2},{service_id:1,units:5}]}],
    orders:[{id:40,ref:'ORD-1',kind:'package',customer_name:'Сараа',phone:'88112233',people:1,total:500000,discount_amount:0,status:'open',sale_date:'2026-12-01',payer_type:'person',order_lines:[{service_name:'Cryo',units:5}],order_payments:[{amount:200000,cash:200000,paid_on:'2026-12-01',staff_name:'Чимгээ'}]}]};
  return `const data=${JSON.stringify(rows)};const session={user:{id:'u1',email:${JSON.stringify(email)}}};window.__requested=[];window.__rpc=[];
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>({})},
   rpc:async(name,a)=>{window.__rpc.push([name,a]);
     if(name==='order_create')return{data:{id:41,ref:'ORD-2',kind:a.p.kind,customer_name:a.p.customer_name,total:1404000,paid:100000,balance:1304000,status:'open',sale_date:'2026-12-18',people:a.p.people,lines:a.p.lines.map(l=>({service_name:'x',units:l.units})),payments:[]},error:null};
     if(name==='membership_join')return{data:{id:2,customer_id:6,customer_name:'Сараа',phone:'88112233',fee:100000,paid_on:'2026-12-21',status:'active'},error:null};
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
  await page.locator('#todayNewOrder').click();
  await page.locator('[data-panel="orders"]').waitFor({state:'visible'});
  await page.waitForFunction(()=>window.__requested.includes('customer_memberships'));
  // a member: services are free, price and payment sections are hidden
  await page.locator('#ocCustomer').fill('bat');await page.locator('.customer-suggestion').first().click();
  assert.match(await page.locator('#ocMemberNote').innerText(),/★ Гишүүн.*үнэгүй/);
  assert.equal(await page.locator('#ocMemberJoin').isVisible(),false);
  await page.locator('#ocServices button',{hasText:'Cryo'}).click();await page.locator('#ocServices button',{hasText:'Red Light'}).click();
  assert.equal(await page.locator('#ocTotal').innerText(),'₮0');assert.equal(await page.locator('#ocBalance').innerText(),'₮0');
  assert.equal(await page.locator('#ocLines input[aria-label$="нэгж үнэ"]').first().isDisabled(),true);
  assert.equal(await page.locator('#ocPriceBlock').isVisible(),false);assert.equal(await page.locator('#ocPayMode').isVisible(),false);
  assert.match(await page.locator('#ocSave').innerText(),/гишүүн, үнэгүй/);
  // more than one person: priced as usual
  await page.locator('#ocPeople').fill('2');await page.locator('#ocPeople').dispatchEvent('input');
  assert.equal(await page.locator('#ocTotal').innerText(),'₮260,000');
  await page.locator('#ocPeople').fill('1');await page.locator('#ocPeople').dispatchEvent('input');
  await page.locator('#ocSave').click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='order_create'));
  const p=await page.evaluate(()=>window.__rpc.find(([n])=>n==='order_create')[1].p);
  assert.equal(p.customer_id,5);assert.deepEqual(p.payment,{});assert.equal(p.total_override,null);
  // a non-member: offer the membership, take 100 000 by Khan, then free
  await page.locator('#ocCustomer').fill('Сараа');await page.locator('.customer-suggestion').first().click();
  assert.match(await page.locator('#ocMemberNote').innerText(),/Гишүүн биш/);
  await page.locator('#ocServices button',{hasText:'Cryo'}).click();
  assert.equal(await page.locator('#ocTotal').innerText(),'₮100,000');
  assert.match(await page.locator('#ocMemberJoin').innerText(),/₮100,000/);
  await page.locator('#ocMemberMethod').selectOption('khan');
  await page.locator('#ocMemberJoin').click();
  await page.locator('.ui-ask').waitFor();await page.locator('#uiAskYes').click();
  await page.waitForFunction(()=>window.__rpc.some(([n])=>n==='membership_join'));
  const j=await page.evaluate(()=>window.__rpc.find(([n])=>n==='membership_join')[1].p);
  assert.equal(j.customer_id,6);assert.deepEqual(j.payment,{khan:100000});assert.equal(j.staff_id,7);assert.match(j.request_id,/^[0-9a-f-]{36}$/);
  await page.waitForFunction(()=>/гишүүн боллоо/.test(document.getElementById('ocMemberStatus').textContent));
  assert.equal(await page.locator('#ocTotal').innerText(),'₮0');
  assert.match(await page.locator('#ocMemberNote').innerText(),/★ Гишүүн/);
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
console.log('PASS membership: member services are 0₮, groups priced as usual, 100 000₮ join from the form. Mock data only.');
