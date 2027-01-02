const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const makeNode=()=>({children:[],style:{},_html:'',textContent:'',className:'',disabled:false,appendChild(n){this.children.push(n)},set innerHTML(v){this._html=v;this.children=[]},get innerHTML(){return this._html}});
const grid=makeNode(), requests=[]; let buildCount=0;
const context=vm.createContext({console,Date,Number,Math,document:{getElementById:id=>id==='timeGrid'?grid:null,createElement:makeNode},window:{cryoData:{ready:true,getBookingBlocks:(id,date)=>new Promise((resolve,reject)=>requests.push({id,date,resolve,reject}))}},CryoSchedule:{blockedMinutes:n=>Math.max(30,Math.ceil(n/30)*30)},showToast:m=>{throw Error(m)}});
const source=fs.readFileSync('index.js','utf8');vm.runInContext(`const OPEN_MINUTES=540,CLOSE_MINUTES=1260,SLOT_STEP_MINUTES=30; let availabilityRequest=0; let bk={service:{id:1,duration_minutes:30},services:[],dateKey:'2099-01-01',blocks:[],availabilityState:'idle',selections:[],time:''}; function slotIso(d,t){return d+'T'+t+':00+08:00'} function activeService(){return bk.service} function minutesLabel(n){return n+''}`,context);
vm.runInContext(source.slice(source.indexOf('async function refreshAvailability()'),source.indexOf('function buildDateTabs()')),context);
vm.runInContext(source.slice(source.indexOf('function isUnavailable('),source.indexOf('function togglePackageBooking(')),context);
const refresh=()=>vm.runInContext('refreshAvailability()',context);
const slots=()=>grid.children.filter(x=>x.className.startsWith('time-slot'));
const state=()=>vm.runInContext('bk.availabilityState',context);
(async()=>{
 let p=refresh(); assert.equal(state(),'loading'); assert.equal(slots().length,0); requests.shift().resolve({error:new Error('network')}); await p;
 assert.equal(state(),'error'); assert.equal(slots().length,0); assert.match(grid.children[0].textContent,/шалгаж чадсангүй/); assert.equal(grid.children[1].textContent,'Дахин шалгах');
 assert.throws(()=>vm.runInContext("pickTime('09:00',{})",context),/эхлээд шалгана/);
 p=refresh(); requests.shift().reject(new Error('failure')); await p; assert.equal(state(),'error');assert.equal(slots().length,0);
 let stale=refresh();let earlier=requests.shift();vm.runInContext("bk.dateKey='2099-01-02'",context);let fresh=refresh();let later=requests.shift();
 later.resolve({data:[{starts_at:'2099-01-02T09:00:00+08:00',blocked_until:'2099-01-02T09:30:00+08:00'}]});await fresh;
 assert.equal(state(),'ready');assert.equal(slots().length,24);assert.equal(slots()[0].disabled,true);assert.equal(slots()[1].disabled,false);
 earlier.resolve({data:[]});await stale;assert.equal(slots()[0].disabled,true,'older empty result must not clear busy slot');
 p=refresh();requests.shift().resolve({data:[]});await p;assert.equal(state(),'ready');assert(slots().every(x=>!x.disabled));
 // A different device is still unavailable to the same customer during their visit.
 vm.runInContext("bk.selections=[{service:{id:2,duration_minutes:60},dateKey:'2099-01-02',time:'10:00'}];buildTimeGrid()",context);
 assert.deepEqual(slots().filter(s=>s.disabled).map(s=>s.textContent),['10:00','10:30']);
 for (const day of ['2099-01-03','2099-01-04']) {
   vm.runInContext(`bk.dateKey='${day}';bk.service.duration_minutes=60;buildTimeGrid()`,context);
   assert.equal(slots().at(-1).textContent,'18:00');
   assert(slots().every(s=>!s.disabled));
 }
 vm.runInContext("bk.dateKey='2099-01-05';buildTimeGrid()",context);
 assert.equal(slots().at(-1).textContent,'20:00');
 p=refresh();requests.shift().resolve({data:null});await p;assert.equal(state(),'error');assert.equal(slots().length,0);
 console.log('PASS: loading/error/empty distinction, retry, invalid pick, busy interval, stale date and response rejection. No live data accessed.');
})().catch(e=>{console.error(e);process.exit(1)});
