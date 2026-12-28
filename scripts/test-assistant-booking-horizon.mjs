import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as commands from '../staff-assistant.js';
import '../booking-time.js';

const source = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const get = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, 'source section exists: ' + start);
  return source.slice(a, b);
};
// Freeze Ulaanbaatar date just before a month/year change. Never call the live DB.
const now = Date.parse('2026-12-28T09:00:00+08:00');
class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
const today = '2026-12-28', lastDay = '2027-01-26', outside = '2027-01-27', yesterday = '2026-12-27';
const cabin = {id:1,slug:'cryocabin',name:'Cabin',active:true,duration_minutes:3};
const customer = {id:1,full_name:'Бат',phone:'99112233'};
const cache = {customers:[customer],bookings:[],services:[cabin],staff:[{id:7,name:'Test'}]};
let replies = [], writes = [];
let ctx = vm.createContext({
  Date: TestDate, Intl, Math, console, ...commands, CryoSchedule:globalThis.CryoSchedule,
  isAdminUser:()=>false, cache, asstDraft:null, bookingsLoadState:'ready',
  asstSay:(text,options={})=>replies.push({text, ...options}), asstBad:(text,actions=[])=>replies.push({text,actions}),
  asstCancel:()=>({label:'Болих'}), asstType:label=>({label}), asstServices:()=>cache.services,
  asstRemember:()=>{}, asstCustomerLine:c=>c.full_name, asstEmployee:()=>({ok:true,employee:{id:7,name:'Test'}}),
  asstCalendarRows:(svc,except)=>cache.bookings.filter(b=>b!==except&&b.service_id===svc.id&&b.status!=='cancelled'),
  asstUser:()=>{}, normalizePhone:v=>String(v||'').replace(/\D/g,''), crypto:{randomUUID:()=>String(writes.length+1)},
  sb:{from:table=>({insert:row=>({select:async()=>{writes.push({table,row});return {data:[{...row,id:writes.length,booked_date:row.starts_at.slice(0,10), blocked_until:new Date(Date.parse(row.starts_at)+1800000).toISOString()}]};}})})},
  renderBookings:()=>{}, renderOverview:()=>{}, renderCustomers:()=>{},
  readStaffBookingCustomer:async()=>({matches:true,data:customer}),
  me:{full_name:'Test'}, sameName:(a,b)=>a===b,
});
vm.runInContext(get('// Thirty calendar booking days', 'function bookingEmployee()'),ctx);
vm.runInContext(get('function asstBook()', '/* ── finding the booking'),ctx);
vm.runInContext(get('function asstFree(parsed)', 'function asstFind(parsed)'),ctx);
const say = (date,time='14:00') => {
  const parsed = commands.parseCommand(`Бат ${date} ${time} cabin`,{today,services:[cabin],customers:[customer]});
  ctx.asstDraft={date:parsed.date,time:parsed.time,service:parsed.service,name:parsed.name,phone:parsed.phone,customer:null,customers:parsed.customers,problems:parsed.problems,byPackage:parsed.byPackage};
  vm.runInContext('asstBook()',ctx);
  return replies.at(-1);
};
assert.equal(vm.runInContext('staffBookingDays().length',ctx),31);
assert.equal(vm.runInContext('staffBookingDays().at(-1)',ctx),lastDay);
assert.match(say(outside).text,/30 хоног/);assert.equal(writes.length,0);
assert.match(say(yesterday).text,/30 хоног/);assert.equal(writes.length,0);
let reply=say(lastDay);assert.equal(reply.actions[0].label,'Бүртгэх');
assert.match(reply.card[2][1],new RegExp(lastDay));
await reply.actions[0].run();assert.equal(writes.length,1);
assert.equal(writes[0].row.starts_at,lastDay+'T14:00:00+08:00');
assert.equal(writes[0].row.staff_id,7);
assert.match(say(lastDay).text,/завгүй/);assert.equal(writes.length,1);
reply=say(lastDay,'15:00');assert.equal(reply.actions[0].label,'Бүртгэх');
cache.bookings.push({id:99,service_id:1,status:'confirmed',starts_at:lastDay+'T15:00:00+08:00',blocked_until:lastDay+'T15:30:00+08:00'});
await reply.actions[0].run();assert.match(replies.at(-1).text,/хадгалагдаагүй/);assert.equal(writes.length,1);
reply=say(lastDay,'16:00');
ctx.bookingsLoadState='error';await reply.actions[0].run();assert.match(replies.at(-1).text,/бүрэн уншигдаагүй/);assert.equal(writes.length,1);
assert.match(say(lastDay,'17:00').text,/бүрэн уншигдаагүй/);
ctx.freeRequest={date:lastDay,service:cabin};vm.runInContext('asstFree(freeRequest)',ctx);assert.match(replies.at(-1).text,/бүрэн уншигдаагүй/);
ctx.bookingsLoadState='ready';vm.runInContext('asstFree(freeRequest)',ctx);assert.match(replies.at(-1).text,/сул цаг/);
ctx.freeRequest={date:outside,service:cabin};vm.runInContext('asstFree(freeRequest)',ctx);assert.match(replies.at(-1).text,/30 хоног/);
assert.equal(writes.length,1);
console.log('PASS assistant parser-to-confirm-to-mock insert, 30-day cutoff across year, yesterday reject, conflict at confirm, unavailable cache fail-closed, free-slot query, staff ID preserved; no live writes.');
