import {sections, getLabel, RecordItem, Field, State} from './data';
const encoder=new TextEncoder();
const xml=(x:any)=>String(x??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const crc=(b:Uint8Array)=>{let c=0xffffffff;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
function zip(files:Record<string,string>){
 const pieces:Uint8Array[]=[];const central:Uint8Array[]=[];let off=0,cs=0;
 for(const [path,content] of Object.entries(files)){const name=encoder.encode(path),data=encoder.encode(content),sum=crc(data);
 const h=new Uint8Array(30+name.length),v=new DataView(h.buffer);
 v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint32(14,sum,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);h.set(name,30);
 const c=new Uint8Array(46+name.length),cv=new DataView(c.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint32(16,sum,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,off,true);c.set(name,46);
 pieces.push(h,data);central.push(c);off+=h.length+data.length;cs+=c.length;}
 const end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,central.length,true);ev.setUint16(10,central.length,true);ev.setUint32(12,cs,true);ev.setUint32(16,off,true);return new Blob([...pieces,...central,end].map(b=>b.buffer as ArrayBuffer));
}
function save(blob:Blob,name:string){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relNs='http://schemas.openxmlformats.org/package/2006/relationships';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const types='http://schemas.openxmlformats.org/package/2006/content-types';
const rootRel=(target:string)=>decl+'<Relationships xmlns="'+relNs+'"><Relationship Id="rId1" Type="'+office+'/officeDocument" Target="'+target+'"/></Relationships>';
const baseTypes='<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
const headers=(key:string,custom:Field[])=>[...(key==='cases'?['seq']:[]),...sections[key].fields.concat(custom).map(f=>f.key),'attachments'];
const value=(r:RecordItem,k:string)=>k==='attachments'?(r.attachments||[]).map(x=>x.name).join('؛ '):r[k]??'';
const label=(section:string,k:string,custom:Field[])=>k==='attachments'?'المرفقات':getLabel(section,k,custom);
function col(n:number){let s='';while(n>=0){s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)-1;}return s;}
export function excel(state:State,keys:string[],override?:RecordItem[],branchName=''){
 const files:Record<string,string>={};let overrides='',sheets='',rels='';
 keys.forEach((k,i)=>{const idx=i+1,cf=state.custom[k]||[],cols=headers(k,cf),items=override&&keys.length===1?override:state.records[k]||[];
 const rows=[['الفرع',...cols.map(c=>label(k,c,cf))],...items.map(r=>[branchName,...cols.map(c=>value(r,c))])];
 files['xl/worksheets/sheet'+idx+'.xml']=decl+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="'+(cols.length+1)+'" width="26" customWidth="1"/></cols><sheetData>'+rows.map((r,j)=>'<row r="'+(j+1)+'">'+r.map((v,z)=>'<c r="'+col(z)+(j+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData><autoFilter ref="A1:'+col(cols.length)+rows.length+'"/></worksheet>';
 sheets+='<sheet name="'+xml(sections[k].title.slice(0,31).replace(/[\\/?*\[\]:]/g,' '))+'" sheetId="'+idx+'" r:id="rId'+idx+'"/>';
 rels+='<Relationship Id="rId'+idx+'" Type="'+office+'/worksheet" Target="worksheets/sheet'+idx+'.xml"/>';
 overrides+='<Override PartName="/xl/worksheets/sheet'+idx+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
 });
 files['[Content_Types].xml']=decl+'<Types xmlns="'+types+'">'+baseTypes+'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+overrides+'</Types>';
 files['_rels/.rels']=rootRel('xl/workbook.xml');files['xl/workbook.xml']=decl+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="'+office+'"><sheets>'+sheets+'</sheets></workbook>';
 files['xl/_rels/workbook.xml.rels']=decl+'<Relationships xmlns="'+relNs+'">'+rels+'</Relationships>';
 save(zip(files),'Ramz-'+(keys.length===1?keys[0]:'compliance')+'.xlsx');
}
export function word(state:State,keys:string[],override?:RecordItem[],branchName=''){
 const p=(t:any,size=24,b=false)=>'<w:p><w:pPr><w:bidi/><w:jc w:val="right"/><w:spacing w:after="100"/></w:pPr><w:r><w:rPr><w:rtl/>'+(b?'<w:b/><w:bCs/>':'')+'<w:sz w:val="'+size+'"/><w:szCs w:val="'+size+'"/></w:rPr><w:t xml:space="preserve">'+xml(t)+'</w:t></w:r></w:p>';
 let body=p('شركة رمز الإمارات | إدارة امتثال المختبر',36,true)+p('ISO/IEC 17025:2017 • SAAC',24,true)+p('الفرع: '+branchName);
 for(const k of keys){const cf=state.custom[k]||[],items=override&&keys.length===1?override:state.records[k]||[];body+=p(sections[k].title,30,true);
 if(!items.length)body+=p('لا توجد سجلات.');
 for(const r of items){body+=p((k==='cases'?'الحالة '+r.seq+' — ':'')+(r.title||''),26,true);for(const key of headers(k,cf)){if(key==='title'||key==='seq')continue;const v=value(r,key);body+=p(label(k,key,cf)+': '+(v||'........................................'));}body+=p('──────────────────────────────────');}}
 const files={'[Content_Types].xml':decl+'<Types xmlns="'+types+'">'+baseTypes+'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>','_rels/.rels':rootRel('word/document.xml'),'word/document.xml':decl+'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>'};
 save(zip(files),'Ramz-'+(keys.length===1?keys[0]:'compliance')+'.docx');
}
