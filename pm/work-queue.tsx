import {useMemo,useState} from 'react';
import {itemWorkFlags} from '../lib/project-insights';
import {statusesFor} from '../lib/stages';

export default function WorkQueue({entries,open}:{entries:any[],open:(id:string)=>void}){
 const [expanded,setExpanded]=useState(false);
 const rows=useMemo(()=>{
  const byId=new Map(entries.map(entry=>[entry.id,entry]));
  const today=new Date().toLocaleDateString('en-CA');
  const groups=new Map<string,ReturnType<typeof statusesFor>>();
  for(const phase of ['quoting','awarded'])groups.set(phase,statusesFor(entries,phase));
  return entries.flatMap(entry=>{
   if(entry.kind!=='item'&&entry.kind!=='task')return [];
   const path=[entry];
   while(path.at(-1)?.parent&&path.length<100){
    const parent=byId.get(path.at(-1).parent);
    if(!parent||parent.kind==='archived_item'||path.includes(parent))return [];
    path.push(parent);
   }
   const job=path.at(-1);
   if(job?.kind!=='folder'||job.parent)return [];
   const phase=job.job_category||'quoting';
   const stages=groups.get(phase);
   if(!stages)return [];
   const place=path.slice(1).reverse().map(row=>row.name).join(' / ');
   if(entry.kind==='task'){
    return entry.stage!=='done'&&entry.date&&entry.date<today?[{id:entry.id,target:entry.parent,name:entry.name,place,reason:'Task overdue',date:entry.date}]:[];
   }
   const installed=stages.find(stage=>(stage.content||stage.name)==='Installed')?.name;
   const received=stages.find(stage=>(stage.content||stage.name)==='Received at warehouse')?.name;
   const flags=itemWorkFlags(entry,entries,today,installed,received);
   const date=!flags.arrived&&entry.expected_receiving_date&&entry.expected_receiving_date<today?entry.expected_receiving_date:null;
   const reason=[date&&'Delivery overdue',flags.awaitingDrawings&&'Drawings awaiting approval',flags.missingPricing&&'Missing pricing',phase==='awarded'&&!flags.done&&!entry.po_number&&'Missing PO'].filter(Boolean).join(' · ');
   return reason?[{id:entry.id,target:entry.id,name:[entry.itemnumber,entry.name].filter(Boolean).join(' · '),place,reason,date}]:[];
  }).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.place.localeCompare(b.place));
 },[entries]);
 return <section className="work-queue" aria-label="Needs attention">
  <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>Needs attention ({rows.length})</button>
  {expanded&&(rows.length?<ul>{rows.map(row=><li key={row.id}>
   <button type="button" onClick={()=>open(row.target)}>{row.name}</button>
   <span>{row.place} · {row.reason}{row.date&&<> · <time>{row.date}</time></>}</span>
  </li>)}</ul>:<p>No outstanding work in this queue.</p>)}
 </section>;
}

