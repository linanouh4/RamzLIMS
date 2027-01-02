'use client';
import React,{useEffect,useMemo,useState} from 'react';
import {LayoutDashboard,ClipboardList,BookOpen,ShieldCheck,CheckCircle2,FlaskConical,Users,Paperclip,Files,Send,LayoutTemplate,Bell,Plus,Search,Download,ChevronDown,Menu,X,Pencil,Copy,Clock,AlertTriangle,Check,Settings,FileSpreadsheet,FileText,ExternalLink,RefreshCw,Archive,Upload,MoreHorizontal,FolderOpen,ChevronLeft,Database,Info,ArrowUpRight} from 'lucide-react';
import {sections,initialState,State,RecordItem,Field,localDate,isDone,overdue,getLabel} from './data';
import {excel,word} from './export';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
const bucket='ramz-compliance-evidence';
const icons:any={clipboard:ClipboardList,book:BookOpen,shield:ShieldCheck,check:CheckCircle2,flask:FlaskConical,users:Users,paperclip:Paperclip,files:Files,send:Send,layout:LayoutTemplate};
const groups=['المتابعة','نظام الجودة','التدقيق والامتثال','الوثائق والأدلة'];
const uid=()=>crypto.randomUUID();
const clean=(s:any)=>String(s??'').trim();
const fmt=(s:any)=>s===undefined||s===null||s===''?'—':String(s);
const classes=(r:RecordItem)=>overdue(r)?'late':isDone(r)?'good':['غير مطابق','غير مؤهل','تعارض محتمَل'].includes(r.status)?'danger':['قيد التنفيذ','قيد المراجعة','قيد التدقيق','مطابقة جزئية','بانتظار التحقق','يحتاج استكمال','يحتاج تحديث'].includes(r.status)?'warn':'neutral';
const statusBadge=(r:RecordItem)=><span className={'pill '+classes(r)}><span className="dot"/>{r.status||'غير محدد'}</span>;
const dateLabel=(date:string)=>date?new Date(date+'T12:00:00+03:00').toLocaleDateString('ar-SA',{calendar:'gregory',year:'numeric',month:'short',day:'numeric',timeZone:'Asia/Riyadh'}):'—';
const rowText=(r:RecordItem)=>Object.values(r).map(v=>typeof v==='object'?JSON.stringify(v):String(v??'')).join(' ').toLowerCase();
const blank=(key:string)=>({id:uid(),status:sections[key].statuses?.[0]||'',...(key==='cases'?{severity:'متوسطة'}:{})});
type Modal={key:string;item:RecordItem;original?:RecordItem};
export default function Workspace({branchId,branchName,canEdit,branchChoices,onBranchChange}:{branchId:number;branchName:string;canEdit:boolean;branchChoices:{id:number;name:string}[];onBranchChange:(id:number)=>void}){
 const [state,setState]=useState<State>(initialState);
 const [revision,setRevision]=useState(0),[ready,setReady]=useState(false),[loading,setLoading]=useState(true),[critical,setCritical]=useState('');
 const [page,setPage]=useState('dashboard'),[q,setQ]=useState(''),[filter,setFilter]=useState('all'),[procedureFilter,setProcedureFilter]=useState('all'),[sort,setSort]=useState('default');
 const [modal,setModal]=useState<Modal|null>(null),[busy,setBusy]=useState(false),[formError,setFormError]=useState(''),[toast,setToast]=useState('');
 const [mobile,setMobile]=useState(false),[exportOpen,setExportOpen]=useState(false),[alertsOpen,setAlertsOpen]=useState(false),[customOpen,setCustomOpen]=useState(false),[importOpen,setImportOpen]=useState(false),[importText,setImportText]=useState(''),[fieldName,setFieldName]=useState(''),[fieldType,setFieldType]=useState<Field['type']|undefined>(undefined);
 const [editField,setEditField]=useState('');
 const [view,setView]=useState<'table'|'cards'>('table');
 async function load(){
  setLoading(true);setCritical('');
  setReady(false);
  try{const {data,error}=await supabase.from('ramz_compliance_workspaces').select('state,revision').eq('branch_id',branchId).maybeSingle();if(error)throw error;
   if(data?.state){const defaults=initialState(),saved=data.state as State;setState({...defaults,...saved,records:{...defaults.records,...saved.records},custom:saved.custom||{}});}else setState(initialState());setRevision(Number(data?.revision||0));setReady(true);}
  catch(e:any){setCritical(e.message||'تعذر الاتصال');setReady(false);}finally{setLoading(false);}
 }
 useEffect(()=>{void load()},[branchId]);
 useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),4000);return()=>clearTimeout(t)}},[toast]);
 const notify=(s:string)=>setToast(s);
 async function persist(next:State){
  if(!ready||busy||!canEdit)return false;
  setBusy(true);setFormError('');
  try {
    const query=revision===0
      ? supabase.from('ramz_compliance_workspaces').insert({branch_id:branchId,state:next,revision:1})
      : supabase.from('ramz_compliance_workspaces').update({state:next,revision:revision+1}).eq('branch_id',branchId).eq('revision',revision);
    const {data,error}=await query.select('revision').maybeSingle();
    if(error?.code==='23505'||(!error&&!data))throw new Error('تم تعديل السجل في جلسة أخرى؛ أعد تحميل الصفحة قبل إعادة المحاولة.');
    if(error)throw error;
    if(!data)throw new Error('لم يُحفظ السجل؛ أعد تحميل الصفحة.');
    setState(next);setRevision(Number(data.revision));return true;
  }catch(e:any){setFormError(e.message||'تعذر الحفظ');notify('تعذر الحفظ: '+(e.message||'خطأ في الاتصال'));return false;}finally{setBusy(false);}
 }
 function go(key:string,filterValue='all'){setPage(key);setView(key==='templates'?'cards':'table');setQ('');setFilter(filterValue);setProcedureFilter('all');setSort('default');setMobile(false);setExportOpen(false);setAlertsOpen(false);}
 const all=Object.entries(state.records).flatMap(([key,items])=>items.map(r=>({key,r})));
 const delayed=all.filter(({key,r})=>key!=='templates'&&overdue(r)).sort((a,b)=>a.r.due.localeCompare(b.r.due));
 const cases=state.records.cases||[],activeCases=cases.filter(r=>r.status!=='مؤرشفة'),closed=activeCases.filter(r=>r.status==='مغلقة').length;
 const checks=[...state.records.iso,...state.records.saac],applicable=checks.filter(r=>r.status!=='غير منطبق'),matched=applicable.filter(r=>r.status==='مطابق').length;
 const reviewed=checks.filter(r=>r.status&&r.status!=='لم يراجع').length;
 const coverage=applicable.length?Math.round(matched/applicable.length*100):0;
 const auditComplete=state.records.audit.filter(r=>['مطابق','غير مطابق','غير منطبق'].includes(r.status)).length;
 const rows=useMemo(()=>{
  if(page==='dashboard'||page==='alerts'||page==='settings')return [];
  let arr=[...(state.records[page]||[])];if(page==='cases')arr.sort((a,b)=>(a.seq||0)-(b.seq||0));
  if(q.trim())arr=arr.filter(r=>rowText(r).includes(q.trim().toLowerCase()));
  if(filter==='late')arr=arr.filter(overdue);else if(filter!=='all')arr=arr.filter(r=>r.status===filter||r.category===filter);
  if(procedureFilter!=='all')arr=arr.filter(r=>r.procedure===procedureFilter);
  if(sort==='due')arr.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));else if(sort==='title')arr.sort((a,b)=>String(a.title).localeCompare(String(b.title),'ar'));
  return arr;
 },[page,state,q,filter,procedureFilter,sort]);
 const sec=sections[page];
 const keys=Object.keys(sections);
 const openRecord=(key:string,item?:RecordItem)=>{if(!item&&(!ready||!canEdit))return;setFormError('');setModal({key,item:item?structuredClone(item):blank(key),original:item});};
 const openTemplate=(item:RecordItem)=>{if(!ready||!canEdit)return;setFormError('');setModal({key:'evidence',item:{...blank('evidence'),title:item.title,type:item.type,clause:item.clause,procedure:item.procedure,description:item.description}});};
 const update=(k:string,v:any)=>setModal(m=>m?{...m,item:{...m.item,[k]:v}}:m);
 const fields=modal?[...sections[modal.key].fields,...(state.custom[modal.key]||[])]:[];
 async function saveRecord(e:React.FormEvent){
  e.preventDefault();if(!modal||!canEdit)return;
  const {key,item,original}=modal;const updated={...item};
  for(const f of fields)if(f.required&&!clean(updated[f.key])){setFormError('أكمل حقل '+f.label);return;}
  if(key==='cases'&&updated.status==='مغلقة'){
   for(const [k,label] of [['correction','التصحيح الفوري'],['cause','السبب الجذري'],['action','الإجراء التصحيحي'],['owner','المسؤول'],['due','الموعد المستهدف'],['verification','التحقق من الفاعلية'],['verifier','المتحقق'],['closedAt','تاريخ الإغلاق']])if(!clean(updated[k])){setFormError('قبل الإغلاق، أكمل: '+label);return;}
   const accepted=state.records.evidence.some(x=>String(x.caseRef)===String(updated.seq)&&x.status==='مقبول'&&(clean(x.evidence)||x.attachments?.length));
   if(!clean(updated.evidence)&&!updated.attachments?.length&&!accepted){setFormError('يلزم دليل إغلاق أو مرفق أو دليل موضوعي مقبول مرتبط بالحالة.');return;}
  }
  const next=structuredClone(state);
  if(key==='cases'&&!original){updated.seq=next.nextSeq++;updated.createdAt=localDate();}
  updated.updatedAt=localDate();
  const arr=next.records[key]||[];
  next.records[key]=original?arr.map(r=>r.id===original.id?updated:r):[...arr,updated];
  if(await persist(next)){setModal(null);notify('تم حفظ '+sections[key].singular+' بنجاح');}
 }
 async function archiveOrDelete(){
  if(!modal?.original||!canEdit)return;const {key,item}=modal;
  const message=key==='cases'?'أرشفة الحالة مع الحفاظ على رقمها التسلسلي؟':'حذف السجل نهائيًا؟';if(!confirm(message))return;
  const next=structuredClone(state);
  next.records[key]=key==='cases'?next.records[key].map(r=>r.id===item.id?{...r,status:'مؤرشفة'}:r):next.records[key].filter(r=>r.id!==item.id);
  if(await persist(next)){setModal(null);notify(key==='cases'?'تمت الأرشفة':'تم حذف السجل');}
 }
 async function upload(e:React.ChangeEvent<HTMLInputElement>){
  const file=e.target.files?.[0];if(!file||!modal||!canEdit||!ready)return;
  e.target.value='';
  setFormError('');if(file.size===0||file.size>10*1024*1024){setFormError('الحد الأقصى للمرفق 10 ميغابايت');return;}
  const ext=file.name.split('.').pop()?.toLowerCase()||'';
  const mime:Record<string,string>={pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg'};
  if(!mime[ext]){setFormError('أنواع الملفات المسموح بها: PDF، Word، Excel، PNG، JPG');return;}
  setBusy(true);try{
    const id=uid(),path=String(branchId)+'/'+id+'.'+ext;
    const {error}=await supabase.storage.from(bucket).upload(path,file,{contentType:mime[ext],upsert:false});
    if(error)throw error;
    const uploaded={id,name:file.name,size:file.size,path};
    setModal(m=>m?{...m,item:{...m.item,attachments:[...(m.item.attachments||[]),uploaded]}}:m);
    notify('تم رفع المرفق. احفظ السجل لتثبيت الربط.');
  }catch(e:any){setFormError(e.message||'تعذر رفع المرفق')}finally{setBusy(false);}
 }
 async function downloadFile(attachment:import('./data').FileRef){
  if(!attachment.path||!attachment.path.startsWith(String(branchId)+'/')){notify('المرفق يحتاج إعادة الربط بملف الفرع.');return;}
  const {data,error}=await supabase.storage.from(bucket).download(attachment.path);
  if(error||!data){notify('تعذر تنزيل المرفق');return;}
  const url=URL.createObjectURL(data),link=document.createElement('a');link.href=url;link.download=attachment.name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function importCases(e:React.FormEvent){
  e.preventDefault();if(!canEdit)return;const lines=importText.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(!lines.length){setFormError('أدخل حالة واحدة على الأقل');return}if(lines.length>300){setFormError('الحد الأقصى 300 حالة لكل دفعة');return}
  const next=structuredClone(state);
  for(const line of lines){const [title,...rest]=line.split('|');next.records.cases.push({...blank('cases'),seq:next.nextSeq++,title:title.trim(),description:rest.join('|').trim()||title.trim(),createdAt:localDate()});}
  if(await persist(next)){setImportOpen(false);setImportText('');notify('تمت إضافة '+lines.length+' حالة بنفس الترتيب');}
 }
 async function addCustom(e:React.FormEvent){
  e.preventDefault();if(!canEdit||!fieldName.trim())return;const next=structuredClone(state);const list=next.custom[page]||[];
  if([...sec.fields,...list].some(f=>f.label===fieldName.trim()&&f.key!==editField)){setFormError('اسم الحقل موجود بالفعل');return}
  next.custom[page]=editField?list.map(f=>f.key===editField?{...f,label:fieldName.trim(),type:fieldType}:f):[...list,{key:'custom_'+uid(),label:fieldName.trim(),type:fieldType}];if(await persist(next)){setCustomOpen(false);setFieldName('');setEditField('');notify('تم تحديث الحقول في نموذج السجل والتصدير');}
 }
 function showAlerts(){go('alerts');}
 function exportData(kind:'excel'|'word',allSections=false,one?:RecordItem){
  if(!ready)return;
  const expKeys=allSections||!sec?keys:[page];
  (kind==='excel'?excel:word)(state,expKeys,one?[one]:(!allSections&&sec?rows:undefined),branchName);setExportOpen(false);notify('تم تجهيز ملف '+(kind==='excel'?'Excel':'Word'));
 }
 function table(section:string,items:RecordItem[],compact=false){
  const cfg=sections[section];const cols=compact?cfg.columns.filter(c=>['seq','title','due','status','owner'].includes(c)):cfg.columns;
  return <div className="table-scroll"><table><thead><tr>{cols.map(c=><th key={c}>{getLabel(section,c)}</th>)}<th className="action-cell">إجراء</th></tr></thead><tbody>{items.map(r=><tr key={r.id} onClick={()=>openRecord(section,r)} className="click-row">{cols.map(c=><td key={c} className={c==='title'?'title-cell':c==='seq'||c==='code'||c==='clause'?'ltr-value':''}>{c==='status'?statusBadge(r):c==='title'?<><strong>{fmt(r[c])}</strong>{r.attachments?.length?<small><Paperclip size={13}/> {r.attachments.length} مرفق</small>:null}</>:c==='seq'?<span className="sequence">{String(r.seq).padStart(2,'0')}</span>:c==='due'||c==='reviewAt'?<span className={c==='due'&&overdue(r)?'red':''}>{dateLabel(r[c])}</span>:c==='caseRef'?r[c]?'الحالة '+r[c]:'—':fmt(r[c])}</td>)}<td className="action-cell"><button type="button" className="icon-btn" aria-label="تعديل السجل" onClick={e=>{e.stopPropagation();openRecord(section,r)}}><Pencil size={16}/></button>{section==='templates'&&<button className="icon-btn teal" title="استخدام النموذج" disabled={!ready||!canEdit} onClick={e=>{e.stopPropagation();openTemplate(r)}}><Copy size={16}/></button>}</td></tr>)}</tbody></table>{!items.length&&<div className="empty"><FolderOpen size={40}/><h3>لا توجد سجلات</h3><p>{q||filter!=='all'?'جرّب تعديل البحث أو التصفية.':'أضف سجلًا جديدًا للبدء.'}</p><button className="btn primary" disabled={!ready||!canEdit} onClick={()=>openRecord(section)}><Plus size={17}/> إضافة {cfg.singular}</button></div>}</div>;
 }
 function metric(title:string,value:string|number,sub:string,Icon:any,color:string,onClick:()=>void){return <button className="metric card" onClick={onClick}><div className="metric-top"><span>{title}</span><div className={'metric-icon '+color}><Icon size={22}/></div></div><strong>{value}</strong><span className="muted">{sub}</span></button>;}
 function progress(title:string,done:number,total:number,sub:string,click:()=>void,color='teal'){const pct=total?Math.round(done/total*100):0;return <button className="progress-item" onClick={click}><div className="progress-head"><strong>{title}</strong><span className="percent">{pct}%</span></div><div className="bar"><span className={color} style={{width:pct+'%'}}/></div><small>{done} من {total} {sub}</small></button>}
 function dashboard(){return <>
  <div className="hero"><div><div className="hero-kicker"><span className="hero-dot"/> نظام إدارة الجودة بالمختبر</div><h1>لوحة متابعة الامتثال</h1><p>راقب تقدم الإجراءات التصحيحية، وجاهزية التدقيق، وضبط الوثائق في مكان واحد.</p><div className="hero-actions"><button className="btn hero-primary" disabled={!ready||!canEdit} onClick={()=>openRecord('cases')}><Plus size={20}/> تسجيل حالة جديدة</button><button className="btn hero-secondary" onClick={()=>go('iso')}><ClipboardList size={18}/> مراجعة قائمة التحقق</button></div></div><div className="hero-emblem" aria-hidden="true"><div className="emblem-ring ring-1"/><div className="emblem-ring ring-2"/><div className="emblem-ring ring-3"/><ShieldCheck size={86} strokeWidth={1.25}/><span>ISO / IEC 17025</span></div></div>
  <div className="section-heading"><div><h2>نظرة عامة</h2><p>المؤشرات محسوبة مباشرة من سجلاتك.</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="btn outline" onClick={()=>exportData('excel',true)}><FileSpreadsheet size={16}/> Excel</button><button className="btn outline" onClick={()=>exportData('word',true)}><FileText size={16}/> Word</button></div></div>
  <div className="metric-grid">{metric('حالات عدم المطابقة',activeCases.length,activeCases.length-closed+' حالة مفتوحة',ClipboardList,'blue',()=>go('cases'))}{metric('حالات مغلقة',closed,activeCases.length?Math.round(closed/activeCases.length*100)+'% من الحالات':'لا توجد حالات بعد',CheckCircle2,'green',()=>go('cases','مغلقة'))}{metric('بنود مطابقة',coverage+'%',matched+' من '+applicable.length+' بند منطبق',ShieldCheck,'teal',()=>go('iso'))}{metric('عناصر متأخرة',delayed.length,delayed.length?'تحتاج متابعة':'لا توجد مواعيد متأخرة',AlertTriangle,'orange',showAlerts)}</div>
  <div className="dashboard-grid"><section className="card content-card"><div className="card-header"><div><h2>التقدم حسب المجال</h2><p>تغطية التقييم والإنجاز</p></div><div className="card-symbol"><LayoutDashboard size={20}/></div></div>
  {progress('الإجراءات التصحيحية',closed,activeCases.length,'حالة مغلقة',()=>go('cases'))}
  {progress('تقييم بنود ISO 17025',state.records.iso.filter(r=>r.status!=='لم يراجع').length,state.records.iso.length,'بند مراجع',()=>go('iso'),'blue')}
  {progress('تقييم متطلبات SAAC',state.records.saac.filter(r=>r.status!=='لم يراجع').length,state.records.saac.length,'بند مراجع',()=>go('saac'),'blue')}
  {progress('التدقيق الفني',auditComplete,state.records.audit.length,'اختبار مدقق',()=>go('audit'))}
  {progress('الإجراءات المعتمدة',state.records.procedures.filter(r=>r.status==='معتمد').length,state.records.procedures.length,'إجراء معتمد',()=>go('procedures'),'purple')}
  </section><section className="card content-card"><div className="card-header"><div><h2>المتابعة العاجلة</h2><p>مواعيد متأخرة أو قريبة</p></div><button className="text-btn" onClick={showAlerts}>عرض الكل <ChevronLeft size={16}/></button></div>{delayed.length?delayed.slice(0,5).map(({key,r})=><button key={key+r.id} className="alert-row" onClick={()=>openRecord(key,r)}><span className="alert-icon"><Clock size={18}/></span><div><strong>{r.title}</strong><small>{sections[key].title} · {r.owner||'غير مسند'}</small></div><span className="red small">{dateLabel(r.due)}</span></button>):<div className="mini-empty"><div className="success-circle"><Check size={30}/></div><strong>لا توجد عناصر متأخرة</strong><p>ستظهر المواعيد المتجاوزة هنا تلقائيًا عند تسجيلها.</p></div>}
  <div className="quick-link"><button onClick={()=>go('procedures')}><BookOpen size={22}/><span><strong>إدارة إجراءات الجودة</strong><small>QP701 · QP710 · QP803 · QP602</small></span><ChevronLeft size={18}/></button><button onClick={()=>go('templates')}><LayoutTemplate size={22}/><span><strong>مكتبة النماذج</strong><small>{state.records.templates.length} نموذج قابل لإعادة الاستخدام</small></span><ChevronLeft size={18}/></button></div>
  </section></div>
  <section className="card content-card recent"><div className="card-header"><div><h2>حالات عدم المطابقة</h2><p>تتابع الحالات وفق تسلسل الملف الأصلي.</p></div><button className="text-btn" onClick={()=>go('cases')}>عرض السجل الكامل <ChevronLeft size={16}/></button></div>{table('cases',cases.slice(0,5),true)}</section>
  <div className="reference-note"><Info size={18}/><span>القوائم الأولية إرشادية وغير معتمدة رسميًا. تحقّق من النص المرخّص للمواصفة ومن نطاق المختبر والإصدارات الحالية لدى <a href="https://www.iso.org/standard/17025" target="_blank" rel="noreferrer">ISO</a> و<a href="https://saac.gov.sa/ar/knowledge/" target="_blank" rel="noreferrer">SAAC</a>.</span></div>
 </>;}
 function recordCards(){return <div className="record-grid">{rows.map(r=><article key={r.id} className="card record-card"><div className="record-top"><span className="record-symbol">{React.createElement(icons[sec.icon]||Files,{size:22})}</span>{r.status?statusBadge(r):<span className="code">{r.code||r.clause}</span>}</div><h3>{page==='cases'?'الحالة '+r.seq+' · ':''}{r.title}</h3><div className="meta-line">{r.code||r.clause||r.category||''}</div><p>{r.description||r.notes||'لا يوجد وصف مسجل.'}</p><div className="record-footer"><button className="btn outline" onClick={()=>openRecord(page,r)}><Pencil size={15}/> {canEdit?"تعديل / عرض":"عرض"}</button>{page==='templates'?<button className="btn primary" disabled={!ready||!canEdit} onClick={()=>openTemplate(r)}><Copy size={15}/> استخدام</button>:<button className="icon-btn" title="تصدير Word" onClick={()=>exportData('word',false,r)}><FileText size={18}/></button>}</div></article>)}</div>}
 function sectionPage(){return <>
  <div className="page-heading"><div><div className="breadcrumb">لوحة التحكم <ChevronLeft size={14}/> {sec.group}</div><h1>{sec.title}</h1><p>{sec.description}</p></div><div className="page-actions"><button className="btn outline" onClick={()=>{setCustomOpen(true);setFormError('');setEditField('');setFieldName('');setFieldType(undefined)}} disabled={!ready||!canEdit}><Settings size={17}/> الحقول</button><button className="btn primary" onClick={()=>openRecord(page)} disabled={!ready||!canEdit}><Plus size={19}/> إضافة {sec.singular}</button></div></div>
  {page==='cases'&&<div className="case-rule"><ClipboardList size={20}/><div><strong>المرجع الوحيد: ترتيب الحالات التسلسلي</strong><span> يُمنح رقم متسلسل مستقل لكل فرع حسب ترتيب الإدخال من الملف، ولا يُعاد ترقيم الحالات المؤرشفة. لا يُستخدم رقم NCR.</span></div><button className="btn outline" disabled={!ready||!canEdit} onClick={()=>{setImportOpen(true);setFormError('')}}><Upload size={16}/> إدخال دفعة بالترتيب</button></div>}
  {(page==='iso'||page==='saac')&&<div className="case-rule info-rule"><Info size={20}/><div><strong>قائمة تحقق إرشادية</strong><span> تحقق من المتطلبات الرسمية والإصدارات قبل اعتماد المطابقة أو عدم الانطباق.</span></div><a className="text-btn" href={page==='iso'?'https://www.iso.org/standard/17025':'https://saac.gov.sa/ar/knowledge/'} target="_blank" rel="noreferrer">المصدر الرسمي <ExternalLink size={15}/></a></div>}
  <div className="summary-strip"><div><span>إجمالي السجلات</span><strong>{state.records[page].length}</strong></div>{sec.statuses&&<><div><span>المكتملة / المقبولة</span><strong>{state.records[page].filter(isDone).length}</strong></div><div><span>تحتاج متابعة</span><strong>{state.records[page].filter(r=>!isDone(r)).length}</strong></div><div><span>متأخرة</span><strong className="red">{state.records[page].filter(overdue).length}</strong></div></>}</div>
  <section className="card list-card"><div className="toolbar"><div className="search-box"><Search size={18}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="البحث في السجلات..." aria-label="البحث"/></div>{sec.statuses&&<select aria-label="تصفية الحالة" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">جميع الحالات</option><option value="late">متأخرة</option>{sec.statuses.map(s=><option key={s}>{s}</option>)}{page==='audit'&&['التربة','الخرسانة الطازجة','الخرسانة المتصلدة','ميداني'].map(s=><option key={s}>{s}</option>)}</select>}
  {['cases','evidence','templates'].includes(page)&&<select value={procedureFilter} onChange={e=>setProcedureFilter(e.target.value)} aria-label="الإجراء"><option value="all">جميع الإجراءات</option>{['QP701','QP710','QP803','QP602','أخرى'].map(s=><option key={s}>{s}</option>)}</select>}
  <select aria-label="ترتيب" value={sort} onChange={e=>setSort(e.target.value)}><option value="default">الترتيب الأصلي</option><option value="due">حسب الموعد</option><option value="title">حسب العنوان</option></select>
  <div className="toolbar-end"><div className="toggle"><button className={view==='table'?'selected':''} onClick={()=>setView('table')} title="جدول"><ClipboardList size={17}/></button><button className={view==='cards'?'selected':''} onClick={()=>setView('cards')} title="بطاقات"><LayoutDashboard size={17}/></button></div><div className="dropdown"><button className="btn outline" onClick={()=>setExportOpen(!exportOpen)}><Download size={17}/> تصدير <ChevronDown size={14}/></button>{exportOpen&&<div className="dropdown-menu"><button onClick={()=>exportData('excel')}><FileSpreadsheet size={17}/> Excel (.xlsx)</button><button onClick={()=>exportData('word')}><FileText size={17}/> Word (.docx)</button><hr/><button onClick={()=>exportData('excel',true)}><FileSpreadsheet size={17}/> كل السجلات Excel</button><button onClick={()=>exportData('word',true)}><FileText size={17}/> كل السجلات Word</button></div>}</div></div></div>
  <div className="list-info">عرض {rows.length} من {state.records[page].length} سجل</div>
  {(view==='cards'&&rows.length)?recordCards():table(page,rows)}
  </section>
 </>;}
 function alerts(){return <><div className="page-heading"><div><h1>متابعة المواعيد والتنبيهات</h1><p>العناصر التي تجاوزت موعدها ولم تُستكمل، والعناصر المستحقة خلال سبعة أيام.</p></div></div><div className="card content-card"><div className="card-header"><h2>متأخرة ({delayed.length})</h2><AlertTriangle className="red" size={24}/></div>{delayed.length?delayed.map(({key,r})=><button className="alert-row" key={key+r.id} onClick={()=>openRecord(key,r)}><span className="alert-icon"><Clock size={18}/></span><div><strong>{r.title}</strong><small>{sections[key].title} · {r.owner||'غير مسند'}</small></div><span className="red">{dateLabel(r.due)}</span>{statusBadge(r)}</button>):<div className="mini-empty"><CheckCircle2 size={36}/><strong>لا توجد عناصر متأخرة</strong></div>}</div><div className="card content-card"><div className="card-header"><h2>المواعيد القريبة</h2></div>{(()=>{const end=new Date(localDate()+'T12:00:00+03:00');end.setDate(end.getDate()+7);const max=end.toISOString().slice(0,10);const near=all.filter(({r})=>r.due&&r.due>=localDate()&&r.due<=max&&!isDone(r)).sort((a,b)=>a.r.due.localeCompare(b.r.due));return near.length?near.map(({key,r})=><button key={key+r.id} className="alert-row" onClick={()=>openRecord(key,r)}><span className="record-symbol"><Clock size={18}/></span><div><strong>{r.title}</strong><small>{sections[key].title}</small></div><span>{dateLabel(r.due)}</span></button>):<div className="mini-empty"><Clock size={32}/><strong>لا توجد مواعيد خلال سبعة أيام</strong></div>})()}</div></>}
 return <div className="app-shell">
 {mobile&&<div className="mobile-backdrop" onClick={()=>setMobile(false)}/>}
 <aside className={'sidebar '+(mobile?'open':'')}><div className="brand"><div className="brand-mark"><ShieldCheck size={31} strokeWidth={1.8}/></div><div><strong>شركة رمز الإمارات</strong><span>إدارة امتثال المختبر</span></div></div><Link className="return-link" href="/dashboard">العودة إلى RamzLIMS</Link><div className="standard-label"><span>ISO/IEC 17025:2017</span><small>مختبر التربة والخرسانة</small></div><nav><button className={'nav-item '+(page==='dashboard'?'active':'')} onClick={()=>go('dashboard')}><LayoutDashboard size={19}/> لوحة التحكم</button>{groups.map(g=><div className="nav-group" key={g}><div className="nav-label">{g}</div>{Object.entries(sections).filter(([,s])=>s.group===g).map(([k,s])=>{const Icon=icons[s.icon];return <button key={k} className={'nav-item '+(page===k?'active':'')} onClick={()=>go(k)}><Icon size={18}/><span>{s.title}</span>{k==='cases'&&activeCases.length-closed>0&&<span className="nav-count">{activeCases.length-closed}</span>}</button>})}</div>)}<div className="nav-group"><div className="nav-label">الأدوات</div><button className={'nav-item '+(page==='alerts'?'active':'')} onClick={showAlerts}><Bell size={18}/> التنبيهات {delayed.length>0&&<span className="nav-count warning">{delayed.length}</span>}</button></div></nav><div className="sidebar-footer"><Database size={17}/><span>مساحة عمل الفرع</span></div></aside>
 <div className="main-area"><header className="topbar"><div className="header-title"><button className="icon-btn mobile-menu" aria-label="فتح القائمة" onClick={()=>setMobile(true)}><Menu size={23}/></button><div><strong>{page==='dashboard'?'لوحة التحكم':page==='alerts'?'التنبيهات':sec?.title}</strong><small>نظام الجودة والامتثال</small></div></div><div className="header-actions">{branchChoices.length>1?<select className="branch-select" aria-label="فرع الامتثال" value={branchId} disabled={busy||!!modal} onChange={e=>onBranchChange(Number(e.target.value))}>{branchChoices.map(b=><option value={b.id} key={b.id}>{b.name}</option>)}</select>:<span className="branch-label">{branchName}</span>}<span className={'connection '+(ready?'ok':'')}><span className="dot"/>{loading?'جارٍ الاتصال':ready?(canEdit?'حفظ سحابي':'عرض فقط'):'غير متصل'}</span><button className="icon-btn bell" aria-label="التنبيهات" onClick={showAlerts}><Bell size={21}/>{delayed.length>0&&<i>{delayed.length}</i>}</button><div className="avatar" title="مساحة المختبر">ر</div></div></header>
 <main>{!canEdit&&<div className="read-only-note">صلاحيتك لعرض سجل الفرع وتصديره فقط. التعديل متاح للإدارة الرئيسية ومدير الجودة المخول.</div>}{critical&&<div className="error-banner"><AlertTriangle size={20}/><span>{critical}. لم تُفعّل الكتابة لحماية البيانات.</span><button className="btn outline" onClick={load}><RefreshCw size={16}/> إعادة المحاولة</button></div>}{loading?<div className="loading"><span className="spinner"/> جاري تحميل مساحة العمل…</div>:!ready?null:page==='dashboard'?dashboard():page==='alerts'?alerts():sec?sectionPage():null}</main>
 <footer className="main-footer">شركة رمز الإمارات · نظام إدارة امتثال مختبر التربة والخرسانة <span>{branchName} · ISO/IEC 17025:2017 · SAAC</span></footer>
 </div>
 {modal&&<div className="modal-overlay" onClick={()=>!busy&&setModal(null)}><div className="modal" role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}><div className="modal-header"><div><div className="breadcrumb">{sections[modal.key].title}</div><h2>{modal.original?(canEdit?'عرض وتعديل':'عرض'):'إضافة'} {sections[modal.key].singular}</h2>{modal.key==='cases'&&<p>رقم الحالة: {modal.item.seq?String(modal.item.seq).padStart(2,'0'):'سيُسند تلقائيًا · '+state.nextSeq}</p>}</div><button className="icon-btn" disabled={busy} aria-label="إغلاق" onClick={()=>setModal(null)}><X size={23}/></button></div>
 <form onSubmit={saveRecord}><div className="modal-body">
 {modal.key==='evidence'&&!modal.original&&canEdit&&<label className="field wide"><span>اختيار نموذج سابق (اختياري)</span><select value="" onChange={e=>{const t=state.records.templates.find(t=>t.id===e.target.value);if(t)setModal({...modal,item:{...modal.item,title:t.title,description:t.description,clause:t.clause,procedure:t.procedure,type:t.type}})}}><option value="">اختر من مكتبة النماذج</option>{state.records.templates.map(t=><option key={t.id} value={t.id}>{t.code} · {t.title}</option>)}</select></label>}
 <fieldset disabled={!canEdit||busy}><div className="form-grid">{fields.map(f=><label className={'field '+(f.type==='long'||f.key==='title'?'wide':'')} key={f.key}><span>{f.label}{f.required&&<b className="red"> *</b>}</span>{f.type==='long'?<textarea value={modal.item[f.key]||''} onChange={e=>update(f.key,e.target.value)} rows={3} placeholder={f.placeholder||'اكتب التفاصيل هنا…'}/>:f.type==='select'?<select required={f.required} value={modal.item[f.key]||''} onChange={e=>update(f.key,e.target.value)}><option value="">اختر...</option>{f.options?.map(o=><option key={o}>{o}</option>)}</select>:f.type==='case'?<select value={modal.item[f.key]||''} onChange={e=>update(f.key,e.target.value)}><option value="">بدون ربط</option>{cases.map(r=><option key={r.id} value={String(r.seq)}>الحالة {r.seq} — {r.title}</option>)}</select>:<input required={f.required} type={f.type==='date'?'date':f.type==='number'?'number':'text'} value={modal.item[f.key]||''} onChange={e=>update(f.key,e.target.value)} placeholder={f.placeholder||''}/>}</label>)}</div></fieldset>
 {modal.key==='cases'&&modal.item.seq&&<div className="linked"><h3>الأدلة المرتبطة</h3>{state.records.evidence.filter(r=>String(r.caseRef)===String(modal.item.seq)).length?state.records.evidence.filter(r=>String(r.caseRef)===String(modal.item.seq)).map(r=><div className="linked-row" key={r.id}><Paperclip size={16}/><span>{r.title}</span>{statusBadge(r)}</div>):<p>لا توجد أدلة مرتبطة بعد. أضف دليلًا من سجل الأدلة الموضوعية وحدد الحالة.</p>}</div>}
 <div className="attachments"><h3>المرفقات والأدلة</h3><label className="upload-box"><Upload size={22}/><span>ارفع ملف إثبات <small>حتى 10 ميغابايت لكل ملف</small></span><input type="file" onChange={upload} disabled={!ready||busy||!canEdit}/></label>{(modal.item.attachments||[]).map((a,i)=><div className="attachment" key={a.id}><Paperclip size={15}/><button type="button" className="download-link" onClick={()=>void downloadFile(a)}>{a.name}</button><button type="button" className="icon-btn" aria-label="إزالة المرفق" disabled={!canEdit||busy} onClick={()=>update('attachments',modal.item.attachments?.filter((_,j)=>j!==i))}><X size={16}/></button></div>)}</div>
 {formError&&<div className="form-error"><AlertTriangle size={17}/>{formError}</div>}
 </div><div className="modal-footer">{modal.original&&<><button type="button" className="btn danger-btn" disabled={busy||!ready||!canEdit} onClick={archiveOrDelete}><Archive size={17}/>{modal.key==='cases'?'أرشفة':'حذف'}</button><button type="button" className="btn outline" onClick={()=>word(state,[modal.key],[modal.item],branchName)}><FileText size={17}/> Word</button></>}<div className="spacer"/><button type="button" className="btn outline" onClick={()=>setModal(null)} disabled={busy}>إلغاء</button><button type="submit" className="btn primary" disabled={busy||!ready||!canEdit}><Check size={18}/>{busy?'جارٍ الحفظ...':'حفظ السجل'}</button></div></form></div></div>}
 {customOpen&&<div className="modal-overlay" onClick={()=>!busy&&setCustomOpen(false)}><form className="modal small-modal" onSubmit={addCustom} onClick={e=>e.stopPropagation()}><div className="modal-header"><h2>إدارة الحقول المخصصة</h2><button type="button" className="icon-btn" onClick={()=>setCustomOpen(false)}><X size={20}/></button></div><div className="modal-body"><p>يُضاف الحقل إلى جميع سجلات {sec.title} وإلى ملفات التصدير.</p>{(state.custom[page]||[]).map(f=><div className="linked-row" key={f.key}><span style={{flex:1}}>{f.label}</span><button type="button" className="btn outline" onClick={()=>{setEditField(f.key);setFieldName(f.label);setFieldType(f.type)}}><Pencil size={15}/> تعديل</button></div>)}{editField&&<button type="button" className="text-btn" onClick={()=>{setEditField('');setFieldName('');setFieldType(undefined)}}>إضافة حقل جديد بدل التعديل</button>}<label className="field"><span>اسم الحقل</span><input required value={fieldName} onChange={e=>setFieldName(e.target.value)} placeholder="مثال: اسم الفرع"/></label><label className="field"><span>نوع الحقل</span><select value={fieldType||'text'} onChange={e=>setFieldType(e.target.value==='text'?undefined:e.target.value as Field['type'])}><option value="text">نص قصير</option><option value="long">نص طويل</option><option value="date">تاريخ</option><option value="number">رقم</option></select></label>{formError&&<div className="form-error">{formError}</div>}</div><div className="modal-footer"><button className="btn primary" disabled={busy} type="submit">{editField?'حفظ تعديل الحقل':'إضافة الحقل'}</button></div></form></div>}
 {importOpen&&<div className="modal-overlay" onClick={()=>!busy&&setImportOpen(false)}><form className="modal small-modal" onSubmit={importCases} onClick={e=>e.stopPropagation()}><div className="modal-header"><h2>إدخال الحالات بنفس ترتيب الملف</h2><button type="button" className="icon-btn" onClick={()=>setImportOpen(false)}><X size={20}/></button></div><div className="modal-body"><p>الصق كل حالة في سطر مستقل بالترتيب الأصلي. يمكنك إضافة الوصف بعد علامة |. لا تدرج أرقام NCR. يبدأ التسلسل من {state.nextSeq}.</p><textarea value={importText} onChange={e=>setImportText(e.target.value)} rows={10} placeholder={'عنوان الحالة الأولى | وصف الحالة\nعنوان الحالة الثانية | وصف الحالة'} required/><p className="muted">{importText.split(/\r?\n/).filter(x=>x.trim()).length} حالة جاهزة للإضافة</p>{formError&&<div className="form-error">{formError}</div>}</div><div className="modal-footer"><button className="btn primary" disabled={busy} type="submit"><Plus size={18}/> إضافة بالترتيب</button></div></form></div>}
 {toast&&<div className="toast"><Info size={18}/>{toast}<button className="icon-btn" onClick={()=>setToast('')} aria-label="إغلاق"><X size={16}/></button></div>}
 </div>;
}
