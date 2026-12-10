import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync('admin.js','utf8');
const html = fs.readFileSync('admin.html','utf8');
for (const id of ['bkSavedStatus','bkVerifyCustomer','cusSaveStatus']) assert.equal(html.split('id="'+id+'"').length,2);
assert.ok(html.indexOf('id="bkSavedStatus"') < html.indexOf('id="bkNewForm"'),'status remains visible when form closes');
const inputs = new Map();
const el = id => { if (!inputs.has(id)) inputs.set(id,{value:'',style:{},hidden:true,disabled:false}); return inputs.get(id); };
let mode = 'ok', records = [], bookingWrites = 0, customerWrites = 0, seq = 0;
const alerts = [];
const db = {from(table) {
  if (table === 'bookings') return {insert(rows) {bookingWrites++; return {select: async () => {
    if (mode === 'conflict') return {error:{code:'23P01'}};
    const normalized = rows[0].phone;
    if (/^\d{8}$/.test(normalized || "") && !rows[0].team_id && !records.some(c=>c.phone===normalized)) records.push({id:72,phone:normalized,full_name:rows[0].customer_name});
    return {data:rows.map((row,i)=>({...row,id:20+i}))};
  }};}};
  if (table !== 'customers') throw Error(table);
  return {
    insert(row) { customerWrites++; return {select:()=>({single:async()=>{
      if (mode === 'denied') return {error:{code:'42501'}};
      if (mode === 'offline') throw Error('network');
      if (records.some(c=>c.phone===row.phone)) return {error:{code:'23505'}};
      const data={...row,id:90}; records.push(data); return {data};
    }})}; },
    select:()=>({eq:(field,phone)=>({maybeSingle:async()=>{
      assert.equal(field,'phone');
      if (mode === 'read-failure') return {error:{code:'42501'}};
      return {data:records.find(x=>x.phone===phone)};
    }})})
  };
}};
const ctx = vm.createContext({$,console,alert:m=>alerts.push(m),confirm:()=>true,crypto:{randomUUID:()=>String(++seq)},sb:db,bookingDateToday:()=> '2099-03-20',staffCanChange:()=>true,bookingEmployee:()=>({id:5,name:'Test staff'}),isSharedStaffAccount:()=>true,isAdminUser:()=>false,renderCustomers(){},renderBookingSelection(){},renderBookings(){},renderOverview(){},fetchAll:async()=>({error:true})});
function $(id){return el(id);}
vm.runInContext(`let bkSelectedSlots=[],bkTeams=[],me={},customerEditing=null;const cache={customers:[],bookings:[],services:[],staff:[]};`,ctx);
function read(a,b){return source.slice(source.indexOf(a),source.indexOf(b));}
vm.runInContext(read('function normalizePhone(','function wireCustomers(')+read('function closeCustomerForm(','function renderCustomers(')+read('async function readStaffBookingCustomer(','function renderMessages('),ctx);
const run=code=>vm.runInContext(code,ctx);
function form(name,phone){el('cusName').value=name; el('cusPhone').value=phone; el('cusSearch').value='stale filter';}
form('Зохиомол бүртгэл','+976 9900-0001');await run('saveCustomer()');
assert.equal(el('cusSearch').value,'99000001');assert.equal(records.length,1);
assert.match(el('cusSaveStatus').textContent,/хадгалагдлаа/);
assert.equal(run('cache.customers[0].id'),90);
run('cache.customers=[]');form('Өөр нэр','99000001');await run('saveCustomer()');
assert.equal(records.length,1);assert.match(alerts.at(-1),/бүртгэлтэй/);
mode='denied';form('Эрхийн тест','99000002');await run('saveCustomer()');
assert.match(alerts.at(-1),/эрх/);assert.equal(el('cusName').value,'Эрхийн тест');
mode='offline';await run('saveCustomer()');assert.equal(el('cusSave').disabled,false);assert.match(alerts.at(-1),/хариу ирсэнгүй/);
function book(name,phone,ref){el('bkNewName').value=name;el('bkNewPhone').value=phone;el('bkNewKind').value='standard';el('bkNewRecipient').value='person';run(`bkSelectedSlots=[{ref:${JSON.stringify(ref)},serviceId:4,startsAt:'2099-03-20T11:00:00+08:00'}]`);}
mode='ok';book('Нэр','12','invalid');await run('saveStaffBooking()');assert.equal(bookingWrites,0);
book('Шинэ хүн','+976 99-000-003','valid');await run('saveStaffBooking()');
assert.equal(bookingWrites,1);assert.equal(records.at(-1).phone,'99000003');assert.match(el('bkSavedStatus').textContent,/болон.*хадгалагдлаа/);
mode='read-failure';book('Өөр шинэ хүн','99000004','read');await run('saveStaffBooking()');
assert.match(el('bkSavedStatus').textContent,/Дахин цаг захиалах хэрэггүй/);assert.equal(el('bkVerifyCustomer').hidden,false);
mode='ok';await el('bkVerifyCustomer').onclick();
assert.equal(bookingWrites,2);assert.equal(customerWrites,4);assert.match(el('bkSavedStatus').textContent,/болон.*хадгалагдлаа/);
book('Тохирохгүй нэр','99000004','mismatch');await run('saveStaffBooking()');assert.match(el('bkSavedStatus').textContent,/өөр нэрээр/);assert.equal(records.at(-1).full_name,'Өөр шинэ хүн');
mode='conflict';book('Давхцал','99000005','conflict');await run('saveStaffBooking()');assert.match(el('bkNewStatus').textContent,/Аль ч цаг/);assert.equal(run('bkSelectedSlots.length'),1);
mode='ok';book('Гадаад дугаар','+1 (202) 555-0100','international');el('bkNewRecipient').value='international';await run('saveStaffBooking()');
assert.equal(run('cache.bookings[0].phone'),'+12025550100');assert.match(el('bkSavedStatus').textContent,/нэмэгдээгүй/);
assert.equal(records.some(c=>c.phone==='+12025550100'),false);
console.log('PASS staff intake: saved/visible, duplicate, denied, offline, invalid phone, booking readback, safe recheck, ambiguous identity, conflict');
