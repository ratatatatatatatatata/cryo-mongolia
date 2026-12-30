// Run with node scripts/test-admin-excel.mjs. No network access or credentials.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../admin-excel.js',import.meta.url),'utf8');
const {defs,inspectSheet,transaction,rpcTables,readRows}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {defs,inspectSheet,transaction,rpcTables,readRows};').toString('base64'));
const data={staff:[{id:1,name:'Test'}],customers:[{id:1,phone:'99000000'}],services:[{id:1,name:'Test',duration_minutes:30}],sports_teams:[{id:1}],sports_team_members:[{id:1,team_id:1}],gift_cards:[{id:1,amount:1000}],customer_package_contracts:[{id:1,status:'active',total_units:2}],packages:[{id:1,price:1000}]};
const calls=[];
const sb={from(t){return {select(){return this},order(){return this},range(a,b){return {data:(data[t]||[]).slice(a,b+1),count:(data[t]||[]).length}}}},rpc(n,args){calls.push([n,args]);return {data:{}}}};
const demo={full_name:'Test',name:'Demo',customer_name:'Test',customer_label:'Test',package_label:'VIP',service:'One',services:'One',phone:'99112233',recipient_name:'Test',price:100,amount:100,items:'1:3',members:'Test;Other',prices:'1:100',duration_minutes:30,base_price:100,discount_percent:0,shift_start:'09:00',shift_end:'10:00',clock_in:'09:00',starts_at:'2099-01-01 10:00',visited_at:'2026-12-01 10:00',workday_number:1,units:1,total_units:2,quantity:1,payment_method:'cash',kind:'oxygen_in',payload:'{"cylinders":1}',reference:'receipt-1',code:'XX12',employee_code:'A02'};
function row(values){return {values:[null,...values],eachCell(fn){values.forEach((value,i)=>{if(value!=null)fn({value},i+1)})},getCell(i){return {value:values[i-1],text:String(values[i-1]??'')}}}}
async function check(t,...records){
 const d=defs.find(x=>x.table===t);
 const rows=[row(d.fields),...records.map(record=>row(d.fields.map(k=>record[k])))];
 return inspectSheet({getRow:i=>rows[i-1],eachRow:fn=>rows.forEach((r,i)=>fn(r,i+1))},d,{sb,user:{id:'tester'},day:'2026-12-30'});
}
const writable=defs.filter(d=>d.fields.length);
for(const d of writable){
 const example=Object.fromEntries(d.required.map(k=>[k,demo[k]??(k.endsWith('_id')?1:/(date|_on)$/.test(k)?'2026-12-01':'Demo')]));
 if(['sales','@money'].includes(d.table))example.cash=100;
 const {issues,valid}=await check(d.table,example);
 assert.deepEqual(issues,[],d.table+' '+JSON.stringify(issues));assert.equal(valid.length,1);
 const twice=await check(d.table,example,example);assert.equal(twice.issues.length,1);
 if(rpcTables.has(d.table)){
  const {r,key}=valid[0];
  await transaction(sb,d.table,r,key,'2026-12-30');
  await transaction(sb,d.table,r,key,'2026-12-30');
  assert.deepEqual(calls.at(-1),calls.at(-2));
 }
}
for(const [t,r] of [
 ['customers',{full_name:'Test',phone:'+976 99000000'}],
 ['customers',{full_name:{formula:'1+1'},phone:'99110022'}],
 ['expenses',{item:'Test',spend_date:'2026-02-30',amount:1}],
 ['package_redemptions',{contract_id:1,used_on:'2026-12-01',service_id:1,staff_id:1,units:3}],
 ['gift_card_uses',{card_id:1,used_on:'2026-12-01',amount:1001,service:'Test',staff_id:1}],
 ['sports_team_visits',{team_id:2,member_id:1,visited_at:demo.visited_at,price:100,service_id:1,staff_id:1}]
])assert.equal((await check(t,r)).issues.length,1,t);
data.customers=Array.from({length:2501},(_,id)=>({id}));assert.equal((await readRows(sb,'customers')).length,2501);
console.log('PASS',writable.length,'imports, duplicate and invalid rows, stable RPC retries, pagination');
