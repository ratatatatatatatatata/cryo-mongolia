// CRYO Excel center. Only explicit business fields can be added. No update/delete path.
const defs=[];
const add=(table,title,columns='',identity='',note='')=>{
 const fields=columns?columns.split(' ').map(t=>t.replace('!','')):[];
 defs.push({table,title,fields,required:columns.split(' ').filter(t=>t.endsWith('!')).map(t=>t.slice(0,-1)),keys:identity?identity.split(' '):fields,note});
};
add('customers','Үйлчлүүлэгч','full_name! phone! email notes','phone');
add('bookings','Захиалга','customer_name! phone! service_id! starts_at! staff_id note','service_id starts_at','Ердийн захиалга, баталгаажсан төлөв. Огноо ба цагийг 2027-01-04 10:30 хэлбэрээр бичнэ.');
add('sales','Борлуулалт','sale_date! customer_name phone services! staff_id therapist_amount cash khan golomt invoice barter refund internal_amount cryo_cabin oxy_pro led_pro x_cryo zerobody normatec oxygen note','','Зөвхөн тусдаа борлуулалт. Карт, багц, багийн гүйлгээг энд давхар оруулахгүй.');
add('expenses','Зардал','spend_date! item! qty amount! paid_with');
add('services','Үйлчилгээ','name! duration_minutes! price! parent_id','name parent_id');
add('inventory_items','Бараа материал','name! category unit! quantity! min_quantity unit_cost','name unit');
add('contact_messages','Хүсэлт','name! phone email service message!');
add('staff','Ажилтан','name! employee_code! title phone email','employee_code','Идэвхгүйгээр үүснэ. Нэвтрэх эрх олгохгүй.');
add('staff_schedule','Ээлж','staff_id! work_date! shift_start! shift_end! note','staff_id work_date shift_start');
add('attendance','Ирц','staff_id! work_date! workday_number! clock_in! clock_out note','staff_id work_date clock_in','Цагийг 09:00 хэлбэрээр оруулна.');
add('daily_staff_status','Гарсан ажилтан','staff_id! work_date! note','staff_id work_date');
add('payroll','Цалин','staff_id! work_date! amount! customer_label period_start period_end period_label note');
add('service_sessions','Үйлчилгээний түүх','session_date! customer_label! service_id! notes','','Түүхэн бүртгэл. Багцын эрх хасахгүй.');
add('packages','Багцын төрөл','name! base_price! discount_percent! items!','name','Үйлчилгээний ID ба тоо, жишээ нь 3:5,7:10. Загвар үүсгэнэ.');
add('customer_package_contracts','Багцын гэрээ','customer_id! package_label! purchased_on! expires_on! total_units! notes','customer_id package_label purchased_on','Шилжүүлж буй хуучин эрх. Борлуулалт үүсэхгүй. Нийт эрхийг бичнэ.');
add('package_redemptions','Багцын хэрэглээ','contract_id! used_on! service_id! staff_id! units! notes','contract_id used_on service_id staff_id','Хуучин хэрэглээг нэг өдөр, үйлчилгээ, ажилтнаар нэгтгэнэ. Захиалга дуусгахдаа Хүлээн авах хэсгийг ашиглана.');
add('sports_teams','Спортын баг','name! members! prices!','name','Гишүүдийг ; тэмдгээр, үйлчилгээний ID ба үнийг 3:50000,7:20000 хэлбэрээр оруулна.');
add('sports_team_members','Багийн гишүүн','team_id! full_name!','team_id full_name');
add('sports_team_visits','Багийн оролт','team_id! member_id! service_id! visited_at! price! staff_id! note','team_id member_id service_id visited_at','Нэг төхөөрөмжийн оролтыг нэг мөрөөр оруулна.');
add('gift_cards','Бэлгийн карт','code! issued_on! recipient_name! recipient_phone buyer_name buyer_phone amount! payment_method! staff_id! note','code','Шинэ карт олгож борлуулалт үүсгэнэ. Төлбөрийн суваг cash, khan эсвэл golomt.');
add('gift_card_uses','Картын зарцуулалт','card_id! used_on! amount! service! staff_id! note','card_id used_on amount service staff_id','Картын үлдэгдлээс хасна.');
add('package_sales_leads','Багцын борлуулалт','customer_id! package_id! sale_date! staff_id! amount! payment_method! reference! note','reference','Худалдан авалт ба багцын эрхийг хамт үүсгэнэ. Давтагдашгүй баримтын дугаар, cash, khan эсвэл golomt оруулна.');
add('package_account_events','Багцын үйлдэл');
add('staff_workdays','Өмнөх ирц');
add('sale_deletion_requests','Устгах хүсэлт');
add('profiles','Хэрэглэгчийн эрх');
add('report_monthly','Сарын нэгтгэл');
add('@money','Авлагын гүйлгээ','receivable_id! cash khan golomt staff_id! reference!','reference','Зөвхөн авлага төлөх. Давтагдашгүй баримтын дугаар ашиглана. Тайланг сонгосон хугацаагаар татна.');
add('@ops','Ээлжийн бүртгэл','staff_id! kind! payload! reference!','reference','Зөвхөн өнөөдрийн бүртгэл. Жишээ нь oxygen_in ба {"cylinders":2}. Давтагдашгүй баримтын дугаар ашиглана.');
const label={package_id:'Багц ID',
 id:'ID',full_name:'Овог нэр',name:'Нэр',phone:'Утас',email:'И-мэйл',notes:'Тайлбар',note:'Тэмдэглэл',customer_name:'Үйлчлүүлэгч',customer_label:'Үйлчлүүлэгчийн нэр',customer_id:'Үйлчлүүлэгч ID',service_id:'Үйлчилгээ ID',staff_id:'Ажилтан ID',starts_at:'Эхлэх огноо цаг',sale_date:'Борлуулсан өдөр',services:'Үйлчилгээ',therapist_amount:'Ажилтны дүн',cash:'Бэлэн',khan:'Хаан',golomt:'Голомт',invoice:'Нэхэмжлэх',barter:'Бартер',refund:'Буцаалт',internal_amount:'Дотоод дүн',spend_date:'Зарлагын өдөр',item:'Зардлын нэр',amount:'Дүн',qty:'Ширхэг',paid_with:'Төлсөн хэлбэр',duration_minutes:'Минут',price:'Үнэ',parent_id:'Үндсэн төхөөрөмж ID',category:'Ангилал',unit:'Нэгж',quantity:'Тоо хэмжээ',min_quantity:'Доод нөөц',unit_cost:'Нэгж өртөг',service:'Үйлчилгээний нэр',message:'Мессеж',employee_code:'Ажилтны код',title:'Албан тушаал',work_date:'Ажлын өдөр',shift_start:'Ээлж эхлэх',shift_end:'Ээлж дуусах',workday_number:'Ажлын өдрийн дугаар',clock_in:'Ирсэн цаг',clock_out:'Гарсан цаг',period_start:'Үе эхлэх',period_end:'Үе дуусах',period_label:'Цалингийн үе',session_date:'Үйлчилгээний өдөр',base_price:'Суурь үнэ',discount_percent:'Хөнгөлөлтийн хувь',items:'Үйлчилгээ ID:тоо',package_label:'Багцын нэр',purchased_on:'Эхлэх өдөр',expires_on:'Дуусах өдөр',total_units:'Нийт эрх',contract_id:'Гэрээ ID',used_on:'Ашигласан өдөр',units:'Эрхийн тоо',members:'Гишүүд',prices:'Үйлчилгээ ID:үнэ',team_id:'Баг ID',member_id:'Гишүүн ID',visited_at:'Ирсэн огноо цаг',code:'Картын код',issued_on:'Олгосон өдөр',recipient_name:'Хүлээн авагч',recipient_phone:'Хүлээн авагчийн утас',buyer_name:'Худалдан авагч',buyer_phone:'Худалдан авагчийн утас',payment_method:'Төлбөрийн суваг',card_id:'Карт ID',receivable_id:'Авлага ID',reference:'Баримтын дугаар',kind:'Төрөл',payload:'Дэлгэрэнгүй JSON',status:'Төлөв',created_at:'Үүссэн огноо',booked_date:'Захиалсан өдөр',booked_time:'Захиалсан цаг',ref:'Захиалгын дугаар',staff_name:'Ажилтны нэр',service_label:'Үйлчилгээний тайлбар',cryo_cabin:'CryoCabin',oxy_pro:'OxyPro',led_pro:'LED Pro',x_cryo:'X CRYO',zerobody:'Zero Body',normatec:'Normatec',oxygen:'Хүчилтөрөгч'
};
const dates='work_date sale_date spend_date session_date period_start period_end purchased_on expires_on issued_on used_on'.split(' ');
const times=['clock_in','clock_out','shift_start','shift_end'];
const stamps=['starts_at','visited_at'];
const amounts='amount price cash khan golomt invoice barter refund internal_amount therapist_amount unit_cost duration_minutes workday_number total_units base_price discount_percent units cryo_cabin oxy_pro led_pro x_cryo zerobody normatec oxygen'.split(' ');
const fail=message=>{throw new Error(message)};
const text=x=>String(x??'').trim();
const titleOf=k=>label[k]||k;
const localStamp=v=>new Date(Date.parse(v)+28800000).toISOString().slice(0,16).replace('T',' ');
const dayOK=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const timeOK=v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
function convert(k,v){
 if(v instanceof Date)v=times.includes(k)?v.toISOString().slice(11,16):v.toISOString().slice(0,stamps.includes(k)?16:10).replace('T',' ');
 if(v&&typeof v==='object'&&v.hyperlink&&k==='email'&&v.text)v=v.text;
 if(v&&typeof v==='object')fail(titleOf(k)+' — томьёо, холбоосын оронд утга оруулна уу');
 const s=text(v);
 if(!s)return null;
 if(/^[=]/.test(s))fail(titleOf(k)+' томьёог утгаар сольж оруулна уу');
 if(s.length>4000)fail(titleOf(k)+' хэт урт');
 if(dates.includes(k)&&!dayOK(s))fail(titleOf(k)+' YYYY-MM-DD');
 if(times.includes(k)&&!timeOK(s))fail(titleOf(k)+' HH:MM');
 if(stamps.includes(k)){
  if(s.length!==16||!dayOK(s.slice(0,10))||!timeOK(s.slice(11))||s[10]!==' ')fail(titleOf(k)+' YYYY-MM-DD HH:MM');
  return s.replace(' ','T')+':00+08:00';
 }
 if(k.endsWith('_id')||amounts.includes(k)){
  if(!/^\d+$/.test(s)||!Number.isSafeInteger(+s)||(!+s&&(k.endsWith('_id')||['units','amount','duration_minutes','total_units','workday_number'].includes(k))))fail(titleOf(k)+' бүхэл тоо шалгана уу');
  return +s;
 }
 if(['quantity','min_quantity','qty'].includes(k)){
  if(!/^\d+(\.\d+)?$/.test(s)||!Number.isFinite(+s))fail(titleOf(k)+' тоо шалгана уу');return +s;
 }
 if(k.endsWith('phone')){
  const p=s.replace(/[ +()-]/g,'').replace(/^976(?=\d{8}$)/,'');
  if(!/^\d{8}$/.test(p))fail(titleOf(k)+' 8 оронтой байна');return p;
 }
 if(k==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))fail('И-мэйл шалгана уу');
 return s;
}
function keyOf(d,r){
 return JSON.stringify(d.keys.map(k=>{
  let v=r[k];
  if(stamps.includes(k)&&v)return Date.parse(v);
  if(['clock_in','clock_out'].includes(k)&&v&&String(v).length>8)return localStamp(v).slice(11);
  if(times.includes(k))return text(v).slice(0,5);
  if(k==='phone')return text(v).replace(/\D/g,'').replace(/^976(?=\d{8}$)/,'');
  if(amounts.includes(k)||['quantity','qty','min_quantity'].includes(k))return Number(v||0);
  return text(v).toLowerCase().replace(/\s+/g,' ');
 }));
}
const rpcTables=new Set(['package_sales_leads','packages','sports_teams','sports_team_members','sports_team_visits','gift_cards','gift_card_uses','@money','@ops']);
const result=async query=>{const {data,error}=await query;if(error)fail(error.message);return data};
async function readRows(sb,t,range){
 if(t==='@money'){
  const x=await result(sb.rpc('cryo_receivable_report',{p_from:range.from,p_to:range.to,p_staff_id:null}));
  if(!Array.isArray(x?.events))fail('Авлагын тайлан уншигдсангүй');return x.events;
 }
 if(t==='@ops'){
  const rows=[];
  for(let n=Date.parse(range.from);n<=Date.parse(range.to);n+=86400000){
   const day=new Date(n).toISOString().slice(0,10);
   const x=await result(sb.rpc('cryo_ops_day',{p_day:day,p_staff_id:null}));
   if(!Array.isArray(x?.events))fail(day+' өдрийн мэдээлэл дутуу');
   rows.push(...x.events.map(e=>({...e,event_day:day})));
  }
  return rows;
 }
 const rows=[];
 for(;;){
  const offset=rows.length;
  const query=sb.from(t).select(t==='profiles'?'id,full_name,email,role,created_at':'*',{count:'exact'});
  if(t!=='report_monthly')query.order('id');
  const {data,error,count}=await query.range(offset,offset+999);
  if(error)fail(error.message);
  if(!data?.length){if(count>offset)fail('Уншилт дутуу');break}
  rows.push(...data);
  if(count!=null?rows.length>=count:data.length<1000)break;
 }
 return rows;
}

// Validate a sheet as a unit before making any writes.
async function inspectSheet(sheet,d,ctx){
 const {sb,user,day}=ctx,t=d.table;
 if(!d.fields.length)fail('Энэ тайлан зөвхөн татах зориулалттай.');
 if(sheet.rowCount>5001||sheet.columnCount>150)fail('Нэг удаад 5000 хүртэл мөр, 150 хүртэл багана оруулна уу.');
 const normalize=s=>text(s).replace(/\s*\*$/,'').toLowerCase();
 const headers=new Map();
 sheet.getRow(1).eachCell((cell,i)=>{
  const x=normalize(cell.value);
  const k=['id',...d.fields].find(f=>normalize(titleOf(f))===x||f===x);
  if(!k)fail('Танихгүй багана: '+text(cell.value)+'. Импортын загвар ашиглана уу.');
  if(headers.has(k))fail('Давхардсан багана: '+x);
  headers.set(k,i);
 });
 for(const k of d.required)if(!headers.has(k))fail('Дутуу багана: '+titleOf(k));
 const data={},needed=new Set(t.startsWith('@')?[]:[t]);
 for(const [key,table] of Object.entries({package_id:'packages',staff_id:'staff',service_id:'services',customer_id:'customers',team_id:'sports_teams',member_id:'sports_team_members',contract_id:'customer_package_contracts',card_id:'gift_cards',parent_id:'services',prices:'services',items:'services'}))if(d.fields.includes(key))needed.add(table);
 if(t==='attendance')needed.add('staff_workdays');
 
 await Promise.all([...needed].map(async n=>{data[n]=await readRows(sb,n)}));
 const maps=Object.fromEntries([...needed].map(n=>[n,new Map(data[n].map(r=>[String(r.id),r]))]));
 function by(n,id){return maps[n]?.get(String(id))||fail((defs.find(d=>d.table===n)?.title||n)+' ID олдсонгүй: '+id)}
 const old=(data[t]||[]),known=new Set(old.map(r=>keyOf(d,r))),seen=new Set(),valid=[],issues=[],pending=[];
 const pairs=(v,min)=>{const out={};for(const entry of v.split(',')){
  const pair=entry.trim().split(':');if(pair.length!==2)fail('ID:тоо хэлбэрийг шалгана уу');
  const id=convert('service_id',pair[0]),amount=convert('price',pair[1]);
  if(!id||amount==null||amount<min||Object.hasOwn(out,id))fail('Үйлчилгээний тоо, үнэ эсвэл ID буруу');
  by('services',id);out[id]=amount;
 }return out};
 const summary=[];
 sheet.eachRow((row,i)=>{
  if(i===1||!row.values.some(x=>text(x)))return;
  try{
   row.eachCell((c,n)=>{if(text(c.value)&&![...headers.values()].includes(n))fail('Гарчиггүй багана '+n)});
   if(headers.has('id')&&text(row.getCell(headers.get('id')).value))fail('Бүртгэлтэй ID-г дахин нэмэхгүй');
   const r={};
   for(const k of d.fields){
    const v=headers.has(k)?convert(k,row.getCell(headers.get(k)).value):null;
    if(v==null&&d.required.includes(k))fail(titleOf(k)+' заавал бөглөнө');
    if(v!=null)r[k]=v;
   }
   const key=keyOf(d,r);
   if(seen.has(key))fail('Файл дотор давхардсан мөр');
   seen.add(key);
   if(known.has(key))fail('ERP-д ижил бүртгэл байна');
   const employee=r.staff_id?by('staff',r.staff_id):null;
   const service=r.service_id?by('services',r.service_id):null;
   if(r.team_id)by('sports_teams',r.team_id);
   if(r.parent_id)by('services',r.parent_id);
   if(r.period_end&&r.period_start&&r.period_end<r.period_start)fail('Цалингийн үе буруу');
   if(r.expires_on&&r.expires_on<r.purchased_on)fail('Дуусах огноо буруу');
   if(r.shift_end&&r.shift_end<=r.shift_start)fail('Ээлжийн хугацаа буруу');
   if(r.duration_minutes>480||r.discount_percent>100)fail('Минут эсвэл хувь хязгаараас хэтэрсэн');
   if(r.payment_method&&!['cash','golomt','khan'].includes(r.payment_method))fail('Төлбөрийн суваг буруу');
   if(t==='customers')r.source='manual';
   if(t==='staff'){r.active=false;r.sort=old.length+i;}
   if(t==='services')Object.assign(r,{duration:r.duration_minutes+' мин',active:true,slug:'svc-'+crypto.randomUUID().slice(0,12),category:r.parent_id?by('services',r.parent_id).category:'custom',sort:old.length+i});
   if(t==='sales'){
    if(!['cash','khan','golomt','invoice','barter','internal_amount','refund'].some(k=>r[k]>0))fail('Төлбөрийн дүн оруулна уу');
    Object.assign(r,{source:'manual',therapist:employee?.name||null,is_internal:!!r.internal_amount,needs_review:false});
   }
   if(['payroll','attendance','staff_schedule','daily_staff_status'].includes(t))r.staff_name=employee.name;
   if(t==='staff_schedule'&&[...old,...pending].some(x=>Number(x.staff_id)===r.staff_id&&x.work_date===r.work_date&&text(x.shift_start).slice(0,5)<r.shift_end&&text(x.shift_end).slice(0,5)>r.shift_start))fail('Ээлжийн цаг давхцсан');
   if(t==='daily_staff_status')Object.assign(r,{status:'left',reported_by:user.id});
   if(t==='attendance'){
    for(const k of ['clock_in','clock_out'])if(r[k])r[k]=r.work_date+'T'+r[k]+':00+08:00';
    const a=Date.parse(r.clock_in),b=r.clock_out?Date.parse(r.clock_out):Infinity;
    if(b<=a||[...old,...data.staff_workdays,...pending].some(x=>Number(x.staff_id)===r.staff_id&&x.clock_in&&Date.parse(x.clock_in)<b&&(!x.clock_out||Date.parse(x.clock_out)>a)))fail('Ирцийн цаг зөрүүтэй эсвэл давхардсан');
   }
   if(t==='bookings'){
    const a=Date.parse(r.starts_at),duration=s=>Math.max(30,Math.ceil(Number(s.duration_minutes||30)/30)*30)*60000;
    if(service.active===false||a<Date.now())fail('Идэвхгүй үйлчилгээ эсвэл өнгөрсөн цаг');
    if([...old,...pending].some(x=>{
     if(x.status==='cancelled')return false;
     const other=maps.services.get(String(x.service_id))||{};
     return (Number(x.calendar_id||other.parent_id||x.service_id)===Number(service.parent_id||r.service_id)||x.phone===r.phone)&&Date.parse(x.starts_at)<a+duration(service)&&a<(Date.parse(x.blocked_until)||Date.parse(x.starts_at)+duration(other));
    }))fail('Төхөөрөмж эсвэл үйлчлүүлэгчийн цаг давхцсан');
    Object.assign(r,{ref:'STAFF-'+crypto.randomUUID(),booking_group:crypto.randomUUID(),booking_kind:'standard',status:'confirmed',amount:0,deposit:0});
   }
   if(t==='package_sales_leads'){
    by('customers',r.customer_id);
    const pkg=by('packages',r.package_id);
    if(pkg.active===false||pkg.archived_at||r.amount>Number(pkg.price))fail('Багцын төлөв эсвэл дүн буруу');
   }
   if(t==='service_sessions')r.service_label=service.name;
   if(t==='customer_package_contracts')Object.assign(r,{customer_label:by('customers',r.customer_id).full_name,status:'active'});
   if(t==='package_redemptions'){
    const contract=by('customer_package_contracts',r.contract_id);
    if(contract.status!=='active'||r.used_on>day||r.used_on<contract.purchased_on||(contract.expires_on&&r.used_on>contract.expires_on))fail('Гэрээний төлөв, ашигласан өдрийг шалгана уу');
    const used=[...old,...pending].filter(x=>Number(x.contract_id)===r.contract_id);
    const sum=rows=>rows.reduce((s,x)=>s+Number(x.units||1),r.units);
    if(contract.total_units!=null&&sum(used)>Number(contract.total_units))fail('Багцын үлдэгдэл хүрэхгүй');
    if(contract.service_units?.length){
     const line=contract.service_units.find(x=>Number(x.service_id)===r.service_id);
     if(!line||sum(used.filter(x=>Number(x.service_id)===r.service_id))>Number(line.units))fail('Тухайн үйлчилгээний эрх хүрэхгүй');
    }
    r.service_label=service.name;
   }
   if(t==='packages')r.items=Object.entries(pairs(r.items,1)).map(([id,units])=>({service_id:Number(id),units}));
   if(t==='sports_teams'){
    r.prices=pairs(r.prices,0);r.members=r.members.split(';').map(text).filter(Boolean);
    if(!r.members.length||new Set(r.members.map(x=>x.toLowerCase())).size!==r.members.length)fail('Гишүүдийн нэр шалгана уу');
   }
   if(t==='sports_team_visits'&&Number(by('sports_team_members',r.member_id).team_id)!==r.team_id)fail('Гишүүн тухайн багт хамаарахгүй');
   if(t==='gift_card_uses'){
    const card=by('gift_cards',r.card_id);
    if(card.archived_at||[...old,...pending].filter(x=>Number(x.card_id)===r.card_id).reduce((s,x)=>s+Number(x.amount),r.amount)>Number(card.amount))fail('Картын төлөв эсвэл үлдэгдэл буруу');
   }
   if(t==='@money'&&!(r.cash||r.golomt||r.khan))fail('Төлөх дүн оруулна уу');
   if(t==='@ops'){
    if(!['clean_done','clean_issue','nitrogen','oxygen_in','oxygen_out','supplies'].includes(r.kind))fail('Үйлдлийн төрөл буруу');
    r.payload=JSON.parse(r.payload);if(!r.payload||Array.isArray(r.payload)||typeof r.payload!=='object')fail('JSON объект оруулна уу');
   }
   pending.push(r);valid.push({i,r,key});
   summary.push([i,...d.fields.map(k=>text(headers.has(k)?row.getCell(headers.get(k)).text:''))]);
  }catch(e){issues.push([i,e.message]);}
 });
 if(!valid.length&&!issues.length)fail('Хоосон хуудас байна.');
 return {valid,issues,summary};
}
async function transaction(sb,t,r,key,day){
 // Stable event ID for retries, including after a dropped response.
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('cryo-import-v1/'+t+'/'+key)));
 const h=Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
 const id=[h.slice(0,8),h.slice(8,12),'4'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20)].join('-');
 const call=(name,args)=>result(sb.rpc(name,args));
 switch(t){
 case 'package_sales_leads':return call('package_checkout',{p:{action:'sell',request_id:id,customer_id:r.customer_id,package_id:r.package_id,booking_id:null,items:[],package_name:'',base_price:0,discount_percent:0,sale_date:r.sale_date,staff_id:r.staff_id,payment_method:r.payment_method,amount:r.amount,note:r.note||null}});
 case 'packages':return call('package_checkout',{p:{action:'template',request_id:id,package_name:r.name,items:r.items,base_price:r.base_price,discount_percent:r.discount_percent,customer_id:null,booking_id:null,package_id:null,sale_date:day,amount:0,staff_id:null,payment_method:null,note:null}});
 case 'gift_cards':return call('issue_gift_card',{p:{...r,request_id:id}});
 case 'gift_card_uses':return call('use_gift_card',{p:{...r,extra_amount:0,extra_method:null,request_id:id}});
 case 'sports_teams':return call('create_sports_team_priced',{p_name:r.name,p_members:r.members,p_prices:r.prices,p_request_id:id});
 case 'sports_team_members':return call('add_sports_member',{p_team:r.team_id,p_name:r.full_name});
 case 'sports_team_visits':return call('record_sports_member_visit',{p_team_id:r.team_id,p_member_id:r.member_id,p_staff_id:r.staff_id,p_visited_at:r.visited_at,p_note:r.note||'',p_devices:[{service_id:r.service_id,price:r.price}],p_request_id:id});
 case '@money':return call('cryo_receivable_event',{p_event:{action:'collect',receivable_id:r.receivable_id,staff_id:r.staff_id,cash:r.cash||0,khan:r.khan||0,golomt:r.golomt||0,request_id:id}});
 case '@ops':return call('cryo_ops_record',{p:{event_day:day,staff_id:r.staff_id,kind:r.kind,payload:r.payload,request_id:id}});
 default:fail('Танихгүй үйлдэл');
 }
}

// Pinned browser build. Verify the downloaded bytes before executing the parser.
let loading;
async function engine(){
 if(!loading)loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  script.integrity='sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
  script.crossOrigin='anonymous';
  script.onload=()=>resolve(window.ExcelJS);
  script.onerror=()=>{loading=null;reject(Error('Excel сан ачаалсангүй. Холболтоо шалгаад дахин оролдоно уу.'))};
  document.head.append(script);
 });
 return loading;
}
function sheetOut(book,name,headers,rows,fields=[]){
 const sheet=book.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
 sheet.addRow(headers);sheet.getRow(1).height=31;
 sheet.getRow(1).eachCell((cell,i)=>{
  cell.font={bold:true,color:{argb:'FFFFFFFF'}};
  cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF14486A'}};
  cell.alignment={vertical:'middle',horizontal:'center'};
  const col=sheet.getColumn(i),k=fields[i-1]||'';
  col.width=Math.min(46,Math.max(18,cell.value.length+7,/note|name|message|detail|payload|items/.test(k)?32:18));
  if(/phone|code|reference/.test(k)||dates.includes(k)||times.includes(k)||stamps.includes(k))col.numFmt='@';
  if(amounts.includes(k))col.numFmt='#,##0';
 });
 for(const row of rows)sheet.addRow(row.map(x=>{
  const v=x==null?'':typeof x==='object'?JSON.stringify(x):x;
  if(typeof v==='string'&&v.length>32767)fail(name+' • Excel нүдний хязгаар хэтэрсэн');
  return v;
 }));
 sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,sheet.rowCount),column:headers.length}};
 return sheet;
}
function template(book,list){
 sheetOut(book,'Заавар',['Хуудас','Заавал бөглөх • *','Тайлбар'],[
  ['1. Загвар','Нэг мөрөнд нэг бүртгэл','Гарчгийг хэвээр үлдээнэ. Зөвхөн шинэ бүртгэл нэмнэ.'],
  ['2. Огноо','YYYY-MM-DD • HH:MM','Улаанбаатарын цаг. Огноо, цаг хамт бол YYYY-MM-DD HH:MM.'],
  ['3. ID','ERP-ээс татсан лавлахын ID','Эхлээд ажилтан, үйлчилгээ, үйлчлүүлэгчээ бүртгэнэ.'],
  ['4. Импорт','Нэг хуудсыг сонгож шалгаад хадгална','Томьёог утга болгон хуулна. Нэг удаа 5000 хүртэл мөр.'],
  ['5. Давхардал','Ижил гүйлгээг хоёр хуудсанд оруулахгүй','Багц, карт, багийн төлбөрийг борлуулалтад давтаж бичихгүй.'],
  ...list.map(d=>[d.title,d.required.map(titleOf).join(', '),d.note])
 ]).columns.forEach((c,i)=>{c.width=[30,55,74][i];c.alignment={wrapText:true,vertical:'middle'}});
 book.worksheets[0].eachRow(r=>r.height=50);
 for(const d of list){
  const ws=sheetOut(book,d.title,d.fields.map(k=>titleOf(k)+(d.required.includes(k)?' *':'')),[],d.fields);
  d.fields.forEach((k,i)=>{
   const col=ws.getColumn(i+1).letter;
   if(k==='payment_method'||k==='kind')ws.dataValidations.add(col+'2:'+col+'5001',{type:'list',allowBlank:false,formulae:[k==='kind'?'"clean_done,clean_issue,nitrogen,oxygen_in,oxygen_out,supplies"':'"cash,khan,golomt"'],showErrorMessage:true,error:'Жагсаалтаас сонгоно уу'});
  });
 }
}
async function saveFile(book,name,check){
 const buf=await book.xlsx.writeBuffer();check();
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 a.download='CRYO-'+name+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function grid(el,heads,rows){
 const tbl=document.createElement('table');tbl.className='tbl';
 const draw=(parent,list,tag)=>{const tr=parent.insertRow();for(const x of list){const cell=document.createElement(tag);cell.textContent=x;tr.append(cell)}};
 draw(tbl.createTHead(),heads,'th');const body=tbl.createTBody();
 rows.forEach(row=>draw(body,row,'td'));el.replaceChildren(tbl);
}
export function mountExcel({host,getUser,db,today,reload}){
 const who=getUser();if(!['admin','owner'].includes(who?.role))return;
 const sb=db(),user={id:who.id,role:who.role};
 function guard(){
  if(!host.isConnected||getUser()?.id!==user.id||getUser()?.role!==user.role||db()!==sb)fail('Нэвтрэлт өөрчлөгдсөн. Excel хэсгийг дахин нээнэ үү.');
 }
 const list=defs.filter(d=>(d.table!=='profiles'||user.role==='owner')&&(d.table!=='@money'||window.CRYO_ENABLE_VISIT_MONEY===true)&&(d.table!=='@ops'||window.CRYO_ENABLE_SHIFT_OPS===true));
 const writable=list.filter(d=>d.fields.length);
 host.innerHTML=`
 <style>
 #xlHub .xlLine{display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin:14px 0}
 #xlHub label{display:grid;gap:6px;color:#bdd4eb;font-size:13px;min-width:0;max-width:100%}
 #xlHub .ctl{min-width:0;max-width:100%;font-size:14px}
 #xlHub .xlText{font-size:13px;line-height:1.65;color:#abc4dc;white-space:pre-wrap;overflow-wrap:anywhere}
 #xlHub .xlBox{background:#09182a;border:1px solid #23405d;padding:20px;border-radius:16px;margin:14px 0}
 #xlHub h2{font-size:17px;color:#e2f4ff;margin-bottom:8px}
 #xlHub #xlResult{max-height:380px;overflow:auto}
 #xlHub #xlResult table{min-width:0}
 #xlHub .xlError{color:#ffbc90}
 #xlHub [hidden]{display:none!important}
 #xlHub .btn-sm{min-height:42px;white-space:normal}
 @media(max-width:640px){#xlHub .xlBox{padding:13px}#xlHub .xlLine>*{width:100%}}
 </style>
 <div class="xlBox"><h2>Excel татах</h2><p class="xlText">Бүх бүртгэлийг нэг файлд тус тусын хуудсаар эсвэл нэг төрлөөр татна. Хувийн мэдээлэл агуулдаг тул файлаа хамгаалж хадгална уу.</p>
 <div class="xlLine"><label>Бүртгэлийн төрөл<select class="ctl" id="xlSelect"><option value="">Бүгд</option></select></label>
 <button id="xlExport" class="btn-sm primary">↓ Excel татах</button><button id="xlTemplate" class="btn-sm ghost">↓ Хоосон загвар</button></div>
 <div id="xlRange" class="xlLine"><label>Авлага, ээлжийн эхлэл<input type="date" class="ctl" id="xlFrom"></label><label>Дуусах өдөр<input type="date" class="ctl" id="xlTo"></label>
 <p class="xlText">Зөвхөн авлага, ээлжийн үйл явдалд хамаарна. Нэг удаад 31 хоног.</p></div>
 <p id="xlTip" class="xlText"></p></div>
 <div class="xlBox"><h2>Шинэ бүртгэл оруулах</h2>
 <p class="xlText">1. Хоосон загвараа бөглөнө.  2. Файл болон хуудсаа сонгоно.  3. Шалгаж баталгаажуулна.\nХуучин мөрийг дарж бичихгүй. Хуудас тус бүрийг тусад нь хадгална.</p>
 <div class="xlLine"><label>Excel файл · .xlsx<input class="ctl" id="xlFile" type="file" accept=".xlsx"></label>
 <label>Оруулах хуудас<select class="ctl" id="xlSheet"></select></label>
 <button id="xlTest" class="btn-sm ghost" disabled>Мөр шалгах</button></div>
 <p class="xlText" id="xlHint"></p>
 <div id="xlResult"></div>
 <div class="xlLine"><button class="btn-sm primary" id="xlCommit" hidden>Хадгалах</button><button class="btn-sm ghost" id="xlErrors" hidden>Алдааны файл татах</button></div>
 </div><div role="status" aria-live="polite" class="xlText" id="xlStatus"></div>`;
 const $=id=>host.querySelector('#xl'+id);
 let book=null,preview=null,issues=[],busy=false;
 const controls=[...host.querySelectorAll('button,input,select')];
 const selected=()=>list.filter(d=>!$('Select').value||d.table===$('Select').value);
 const current=()=>writable.find(d=>d.title===$('Sheet').value);
 const say=(s,error=false)=>{$('Status').textContent=s;$('Status').classList.toggle('xlError',error)};
 function clear(){preview=null;issues=[];$('Commit').hidden=$('Errors').hidden=true;$('Result').replaceChildren();say('')}
 function sync(){
  $('Test').disabled=!current()||!book;
  $('Template').disabled=!selected().some(d=>d.fields.length);
  $('Range').hidden=!selected().some(d=>d.table.startsWith('@'));
  $('Tip').textContent=$('Select').value?(selected()[0]?.fields.length?selected()[0].note:'Зөвхөн тайлан татна. Шинэ мөрийг үндсэн үйлдлээр үүсгэнэ.'):writable.length+' төрлийн импортын загвар • '+list.length+' төрлийн таталт';
  $('Hint').textContent=current()?.note||'';
 }
 async function run(fn){
  if(busy)return;busy=true;controls.forEach(c=>c.disabled=true);
  try{guard();await fn()}catch(e){if(host.isConnected&&$('Status'))say(e.message||String(e),true)}
  finally{busy=false;if(host.isConnected&&$('Status')){controls.forEach(c=>c.disabled=false);sync()}}
 }
 list.forEach(d=>$('Select').add(new Option(d.title,d.table)));
 $('Select').onchange=()=>{clear();sync()};
 $('From').value=today().slice(0,8)+'01';$('To').value=today();
 $('Template').onclick=()=>run(async()=>{
  clear();say('Загвар бэлдэж байна…');const E=await engine(),out=new E.Workbook();
  template(out,selected().filter(d=>d.fields.length));await saveFile(out,'Загвар-'+today(),guard);say('Загвар бэлэн.');
 });
 $('Export').onclick=()=>run(async()=>{
  clear();const range={from:$('From').value,to:$('To').value};
  if(!$('Range').hidden&&(!dayOK(range.from)||!dayOK(range.to)||range.from>range.to||Date.parse(range.to)-Date.parse(range.from)>30*86400000))fail('1–31 хоног сонгоно уу');
  const E=await engine(),out=new E.Workbook(),index=[],missing=[];
  const info=out.addWorksheet('Агуулга');info.addRow(['Бүртгэл','Мөр','Хамрах хугацаа','Төлөв']);info.getRow(1).font={bold:true};[32,12,36,65].forEach((w,i)=>info.getColumn(i+1).width=w);
  for(const d of selected()){
   guard();say(d.title+' • татаж байна…');
   let rows;
   try{rows=await readRows(sb,d.table,range)}catch(e){missing.push(d.title);index.push([d.title,'—','—','АЛДАА • '+e.message]);continue}
   const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))];
   if(!keys.length)keys.push(...(d.fields.length?d.fields:['id']));
   const parts=Math.max(1,Math.ceil(rows.length/50000));
   for(let i=0;i<parts;i++)sheetOut(out,d.title+(parts>1?' '+(i+1):''),keys.map(titleOf),rows.slice(i*50000,(i+1)*50000).map(r=>keys.map(k=>r[k])),keys);
   index.push([d.title,rows.length,d.table.startsWith('@')?range.from+' – '+range.to:'Эрхэд харагдах бүх мөр','OK']);
  }
  index.forEach(r=>info.addRow(r));
  if(!out.worksheets.slice(1).length)fail(index.map(x=>x[0]+' • '+x[3]).join('\n'));
  await saveFile(out,(missing.length?'ДУТУУ-':'')+($('Select').value?selected()[0].title:'ERP')+'-'+today(),guard);
  say(missing.length?'Уншигдаагүй хэсэг • '+missing.join(', ')+'. Файлын Агуулга хуудаснаас шалтгааныг харна уу.':'Бэлэн • '+index.length+' хуудас, '+index.reduce((s,r)=>s+r[1],0)+' мөр.',!!missing.length);
 });
 $('File').onchange=()=>run(async()=>{
  clear();book=null;$('Sheet').replaceChildren();
  const file=$('File').files[0];if(!file)return;
  if(!/\.xlsx$/i.test(file.name)||file.size>15*1024*1024)fail('15 МБ хүртэлх .xlsx файл сонгоно уу.');
  say('Файлыг уншиж байна…');
  const E=await engine(),input=new E.Workbook();
  await input.xlsx.load(await file.arrayBuffer());guard();
  if(input.getWorksheet('Агуулга'))fail('Тайланг шууд буцааж оруулахгүй. Хоосон загварт зөвхөн шинэ мөрөө хуулна уу.');
  for(const sheet of input.worksheets)if(writable.some(d=>d.title===sheet.name)&&sheet.actualRowCount>1)$('Sheet').add(new Option(sheet.name,sheet.name));
  if(!$('Sheet').options.length)fail('Загварын нэртэй, өгөгдөлтэй хуудас олдсонгүй.');
  book=input;say('Оруулах боломжтой '+$('Sheet').options.length+' хуудас. Сонгосон хуудсаа шалгана уу.');
 });
 $('Sheet').onchange=()=>{clear();sync()};
 const inspect=()=>inspectSheet(book.getWorksheet(current().title),current(),{sb,user,day:today()});
 function review(p){
  preview=null;issues=p.issues;
  $('Errors').hidden=!issues.length;$('Commit').hidden=true;
  if(issues.length){
   grid($('Result'),['Excel мөр','Засах зүйл'],issues.slice(0,50));say('Шалгасан '+(p.valid.length+issues.length)+' • алдаа '+issues.length+'. Эхний 50 хүртэл алдааг харууллаа. Файлаа засаж дахин сонгоно уу.',true);return;
  }
  grid($('Result'),['Мөр',...current().fields.map(titleOf)],p.summary.slice(0,25));
  preview=p;$('Commit').hidden=false;$('Commit').textContent=p.valid.length+' мөр нэмэх';
  say('Шалгалт дууслаа • '+p.valid.length+' мөр. Эхний 25 хүртэл мөрийг харууллаа. Хадгалаагүй байна.');
 }
 $('Test').onclick=()=>run(async()=>{clear();say('ERP-тэй тулгаж байна…');const p=await inspect();guard();review(p)});
 $('Errors').onclick=()=>run(async()=>{
  const E=await engine(),out=new E.Workbook();
  sheetOut(out,'Алдаа',['Excel мөр','Шалтгаан'],issues).getColumn(2).width=85;await saveFile(out,'Алдаа-'+today(),guard);
 });
 $('Commit').onclick=()=>run(async()=>{
  if(!preview)return;
  const d=current(),n=preview.valid.length,rpc=rpcTables.has(d.table);
  if(!confirm(d.title+' • '+n+' мөрийг ERP-д нэмэх үү?\n'+d.note+(rpc?'\nМөр тус бүрээр хадгална. Алдаа гарвал өмнөх амжилттай мөрүүд үлдэнэ.':'')))return;
  clear();say('Хадгалахын өмнө дахин тулгаж байна…');
  const p=await inspect();guard();if(p.issues.length||p.valid.length!==n){review(p);return}
  let done=0;
  try{
   if(rpc){
    for(const x of p.valid){
     guard();await transaction(sb,d.table,x.r,x.key,today());done++;say(done+' / '+n+' мөр');
    }
   }else{
    await result(sb.from(d.table).insert(p.valid.map(x=>x.r),{defaultToNull:false}));done=n;
   }
   say(d.title+' • '+done+' мөр хадгаллаа.');book=null;$('File').value='';$('Sheet').replaceChildren();$('Result').replaceChildren();
  }catch(e){
   issues=[[rpc?p.valid[done]?.i:'Бүх мөр',e.message]];$('Errors').hidden=false;
   say('Баталгаажсан '+done+' / '+n+' • '+(rpc?'Excel мөр '+p.valid[done]?.i+' • ':'')+e.message+'. Дахин оролдохоос өмнө ERP-ээ шалгана уу.',true);
  }finally{
   guard();try{await reload();window.dispatchEvent(new Event('cryo:gift-cards-changed'));window.dispatchEvent(new Event('cryo:assistant-changed'))}
   catch{say($('Status').textContent+' Дэлгэцээ дахин ачаална уу.',true)}
  }
 });
 sync();
}
