import {useState} from 'react';
import type {Entry} from './desk';
import {descendants} from '../lib/project-insights';

const categories=['quote','po','drawings','acknowledgments','other'];
const labels=['Quotes','POs','Drawings','Acknowledgments','Other files'];
function category(f:Entry){
 const k=f.content?.split(':')[1]||'';
 return categories.includes(k)?k:'other';
}
export default function FactoryFiles({entries,parent,open,expanded=false}:{expanded?:boolean;entries:Entry[],parent:string,open:(id:string)=>void}){
 const [factory,setFactory]=useState(''),[type,setType]=useState(''),[search,setSearch]=useState(''),[missing,setMissing]=useState(false);
 const scope:Entry[]=descendants(entries,parent);
 const owners=new Map<string,Entry>(), files=new Map<string,Entry[]>();
 const equipment=scope.filter(e=>e.kind==='item');
 let total=0;
 for(const e of scope){
  const owner=e.kind==='item'?e:owners.get(e.parent!);
  if(owner)owners.set(e.id,owner);
  if(!['file','link'].includes(e.kind))continue;
  const key=owner?.id||'';
  if(!files.has(key))files.set(key,[]);
  files.get(key)!.push(e);total++;
 }
 const groups=new Map<string,Entry[]>(),names=new Map<string,string>();
 for(const item of equipment){
  const name=item.manufacturer?.trim()||'Factory unassigned',key=name.toLowerCase();
  if(!groups.has(key)){groups.set(key,[]);names.set(key,name)}
  groups.get(key)!.push(item);
 }
 const keys=[...groups.keys()].sort();
 const term=search.trim().toLowerCase();
 function row(item?:Entry){
  const docs=files.get(item?.id||'')||[];
  const matches=[item?.name,item?.model,item?.itemnumber,item?.po_number,item?.quote_number,item?.manufacturer].join(' ').toLowerCase().includes(term);
  const cells=categories.map((k,i)=>{
   if(type&&type!==k)return null;
   const list=docs.filter(f=>category(f)===k);
   const gap=item&&!list.length&&(i<2||i===2&&item.shop_drawings==='yes');
   if(missing&&!gap)return null;
   const shown=list.filter(f=>matches||f.name.toLowerCase().includes(term)).sort((a,b)=>b.created.localeCompare(a.created));
   if(!shown.length&&(!matches||!item||i===4&&!type))return null;
   const ref=i===0?item?.quote_number:i===1?item?.po_number:null;
   return <div key={k}><strong>{labels[i]} {ref&&'· '+ref}</strong>
    {shown.map(f=><a key={f.id} href={f.kind==='file'?'/api/pm/file?id='+encodeURIComponent(f.id):/^https?:\/\//i.test(f.url||'')?f.url!:undefined} target="_blank" rel="noopener noreferrer">{f.name} ↗ <small>{f.created.slice(0,10)} {i===2&&f.stage?.replaceAll('_',' ')}</small></a>)}
    {!shown.length&&<span className={gap?'ff-gap':''}>{gap?'No file':i===2?item?.shop_drawings==='no'?'Not required':'Requirement unset':'—'}</span>}
   </div>
  });
  if(!cells.some(Boolean))return null;
  return <article key={item?.id||'shared'}>{item&&<button onClick={()=>open(item.id)}>#{item.itemnumber||'—'} · {item.name} {item.model}</button>}<div className="ff-grid">{cells}</div></article>
 }
 const sections=keys.filter(k=>!factory||k===factory).map(k=>{
  const rows=groups.get(k)!.sort((a,b)=>(a.itemnumber||'').localeCompare(b.itemnumber||'',undefined,{numeric:true})).map(row).filter(Boolean);
  return rows.length?<section key={k}><h3>{names.get(k)} · {rows.length} {rows.length===1?'item':'items'}</h3>{rows}</section>:null;
 });
 const shared=!factory&&row();
 return <details className="ff" open={expanded}><summary>Documents by factory <small>{total} files & links · {equipment.length} items</small></summary>
 <div className="ff-controls"><select aria-label="Factory" value={factory} onChange={e=>setFactory(e.target.value)}><option value="">All factories</option>{keys.map(k=><option key={k} value={k}>{names.get(k)}</option>)}</select>
 <select aria-label="Document type" value={type} onChange={e=>{setType(e.target.value);setMissing(false)}}><option value="">All documents</option>{categories.map((k,i)=><option key={k} value={k}>{labels[i]}</option>)}</select>
 <input type="search" aria-label="Search documents" placeholder="Item, model, PO or file" value={search} onChange={e=>setSearch(e.target.value)}/>
 <label><input type="checkbox" checked={missing} onChange={e=>{setMissing(e.target.checked);if(['other','acknowledgments'].includes(type))setType('')}}/> Missing files only</label></div>
 <p>Checks item attachments for quotes, POs and required drawings. Numbers alone and shared project files don’t count.</p>
 {sections}{shared&&<section><h3>Project files · No linked item</h3>{shared}</section>}
 {!shared&&!sections.some(Boolean)&&<p>{missing?'No missing files match these filters.':'No matching items or files.'}</p>}</details>
}
