import {useMemo,useState,type ReactNode} from 'react';
import {ChevronDown,ChevronRight,Plus,Star,Search,ArrowUp,CalendarDays} from 'lucide-react';
import {descendants,projectInsights} from '../lib/project-insights';
import type {Entry} from './desk';

const groups=[['quoting','Quoting'],['awarded','Awarded'],['completed','Completed']];
const phase=(p:Entry)=>p.job_category||'quoting';
const shortDate=(value:string)=>new Date(value.length===10?value+'T12:00:00':value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'2-digit'});
export function usePortfolio(){
 const [filter,setFilter]=useState('all'),[sort,setSort]=useState('manual');
 const [pins,setPins]=useState<string[]>(()=>{
  try{const ids=JSON.parse(localStorage.getItem('pm:favorites')||'[]');return Array.isArray(ids)?ids:[];}catch{return [];}
 });
 function pin(id:string){
  const next=pins.includes(id)?pins.filter(v=>v!==id):[...pins,id];
  setPins(next);try{localStorage.setItem('pm:favorites',JSON.stringify(next));}catch{}
 }
 return {filter,setFilter,sort,setSort,pins,pin};
}
type Props={projects:Entry[],entries:Entry[],query:string,clear:()=>void,state:ReturnType<typeof usePortfolio>,cards:boolean,showFiles:(id:string)=>void,open:(id:string)=>void,add:(category:string)=>void,order:(p:Entry)=>ReactNode,category:(p:Entry)=>ReactNode,actions:(p:Entry)=>ReactNode};
export function Portfolio({projects,entries,query,clear,state,cards,showFiles,open,add,order,category,actions}:Props){
 const {filter,setFilter,sort,setSort,pins,pin}=state;
 const [closed,collapse]=useState<string[]>([]);
 const today=new Date().toLocaleDateString('en-CA');
 const index=useMemo(()=>new Map(entries.filter(e=>e.kind==='folder'&&!e.parent).map(p=>{
  const equipment=descendants(entries,p.id).filter(e=>e.kind==='item').map(e=>({
   id:e.id,text:[e.itemnumber,e.name,e.manufacturer,e.model,e.po_number&&'PO '+e.po_number,e.quote_number&&'Quote '+e.quote_number].filter(Boolean).join(' · ')
  }));
  return [p.id,{equipment,s:projectInsights(entries,p.id,today)}] as const;
 })),[entries,today]);
 const words=query.trim().toLowerCase().split(/\s+/);
 const rows=projects.flatMap(p=>{
  const {s,equipment}=index.get(p.id)!;
  const remain=words.filter(word=>!p.name.toLowerCase().includes(word));
  const match=remain.length?equipment.find(e=>remain.every(word=>e.text.toLowerCase().includes(word))):null;
  return remain.length&&!match?[]:[{p,s,match}];
 });
 function includes(row:typeof rows[number],key:string){
  if(key==='star')return pins.includes(row.p.id);
  if(key==='late')return !!(row.s.overdueTasks||row.s.overdueItems);
  return key==='all'||phase(row.p)===key;
 }
 const shown=rows.filter(r=>includes(r,filter));
 if(sort!=='manual')shown.sort((a,b)=>sort==='name'?a.p.name.localeCompare(b.p.name,undefined,{numeric:true}):String(b.s.lastActivity||'').localeCompare(String(a.s.lastActivity||'')));
 const ordered=sort==='manual'&&!query.trim()&&!['star','late'].includes(filter);
 return <div className="portfolio">
  <div className="desk-filters" role="group" aria-label="Filter projects">
   {[['all','All'],...groups,['star','Starred'],['late','Overdue']].map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);collapse([])}}>{label}<b>{rows.filter(r=>includes(r,key)).length}</b></button>)}
   <select aria-label="Sort within each section" value={sort} onChange={e=>setSort(e.target.value)}><option value="manual">Custom order</option><option value="recent">Last activity</option><option value="name">Name A–Z</option></select>
  </div>
  {!shown.length&&<div className="desk-empty" role="status"><strong>{filter==='star'&&!pins.length?'Star a project to keep it handy on this device.':'No projects match these filters.'}</strong><button onClick={()=>{clear();setFilter('all');collapse([])}}>Show all projects</button></div>}
  {groups.map(([key,label])=>{
   const group=shown.filter(({p})=>phase(p)===key);
   if(!group.length)return null;
   const expanded=!!query.trim()||!closed.includes(key);
   return <section className={'desk-group '+key} key={key}>
    <div className="desk-section"><h2><button aria-expanded={expanded} onClick={()=>collapse(expanded?[...closed,key]:closed.filter(k=>k!==key))} disabled={!!query.trim()}>{expanded?<ChevronDown size={17}/>:<ChevronRight size={17}/>}{label} Jobs <small>{group.length}</small></button></h2><button onClick={()=>add(key)}><Plus size={15}/>Add job</button></div>
    {expanded&&<div className={cards?'desk-cards':'desk-list'}>{group.map(({p,s,match})=>{
     const starred=pins.includes(p.id),ready=key==='quoting'?s.items-s.missingPricing:s.installed;
     const warning=key==='completed'&&(s.installed<s.items||s.openTasks||s.missingPricing||s.nextDelivery);
     return <article key={p.id} className="desk-row">
      <div className="desk-name"><button className="desk-star" title={starred?'Remove star':'Star on this device'} aria-label={'Star '+p.name} aria-pressed={starred} onClick={()=>pin(p.id)}><Star size={18} fill={starred?'currentColor':'none'}/></button>
       <div><button className="desk-title" onClick={()=>open(p.id)}>{p.name}</button><small>Last activity {s.lastActivity?shortDate(s.lastActivity):'—'}</small>
       <button className="factory-link" onClick={()=>showFiles(p.id)}>Documents by factory →</button>
       {match&&<button className="desk-match" onClick={()=>open(match.id)}>{match.text} →</button>}</div></div>
      <button className="desk-progress" onClick={()=>open(p.id)}><span>{s.items?ready+'/'+s.items+(key==='quoting'?' pricing ready':' installed'):'No equipment'}</span><progress value={ready} max={s.items||1} aria-label={key==='quoting'?'Pricing ready':'Installed'}/></button>
      <div className="desk-status"><span>{s.openTasks} open task{s.openTasks===1?'':'s'}</span>
       {!!s.overdueTasks&&<strong>{s.overdueTasks} overdue task{s.overdueTasks===1?'':'s'}</strong>}
       {!!s.overdueItems&&<strong>{s.overdueItems} overdue item{s.overdueItems===1?'':'s'}</strong>}
       {!!s.missingPricing&&<small>{s.missingPricing} missing pricing</small>}
       {key!=='quoting'&&s.nextDelivery&&<small><CalendarDays size={13}/> Delivery {shortDate(s.nextDelivery)}</small>}
       {warning&&<strong>Review closeout</strong>}</div>
      <div className="desk-tools">{ordered&&order(p)}{category(p)}{actions(p)}</div>
     </article>
    })}</div>}
   </section>
  })}
 </div>
}

export function Switcher({projects,pins,current,open}:{projects:Entry[],pins:string[],current?:string,open:(id:string)=>void}){
 const [search,set]=useState('');
 const visible=projects.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id)));
 return <><label className="desk-find"><Search size={16}/><input type="search" aria-label="Find a project" placeholder="Find a project" value={search} onChange={e=>set(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&visible.length){set('');open(visible[0].id)}}}/></label><nav>{visible.map(p=><button key={p.id} title={p.name} className={'nav '+(current===p.id?'selected':'')} onClick={()=>{set('');open(p.id)}}>{pins.includes(p.id)?<Star size={14} fill="currentColor"/>:<i className={'desk-dot '+phase(p)}/>}<span className="project-name">{p.name}</span></button>)}{!visible.length&&search&&<p>No matching projects</p>}</nav></>
}

export function revealFactoryFiles(){
 const panel=document.querySelector<HTMLDetailsElement>('main details.ff');
 if(!panel)return;
 panel.open=true;
 panel.querySelector('summary')?.focus({preventScroll:true});
 panel.scrollIntoView({block:'start'});
}
export function Shortcuts({item,root,home}:{item:boolean,root:boolean,home:()=>void}){
 function jump(target:string){
  const el=document.querySelector<HTMLElement>('main '+target);
  if(!el)return;
  el.querySelector<HTMLButtonElement>('.section-toggle[aria-expanded=false]')?.click();
  requestAnimationFrame(()=>{el.scrollIntoView({block:'start'});el.tabIndex=-1;el.focus({preventScroll:true})});
 }
 return <nav className="desk-jump" aria-label="Jump to section">
 <button onClick={home}>Projects</button>
 {!item&&<button className="factory-link" onClick={revealFactoryFiles}>Documents by factory</button>}
 {!item&&<button onClick={()=>jump('#equipment-list')}>Equipment</button>}
 {(root||item)&&<button onClick={()=>jump(item?'.item-documents':'.collapsible-section')}>Documents</button>}
 <button onClick={()=>jump('.notes-panel')}>Notes</button><button onClick={()=>jump('.tasks-panel')}>Tasks</button>
 <button onClick={()=>jump('.activity-timeline')}>Activity</button><button onClick={()=>jump('.documents')}>Files</button>
 <button aria-label="Back to top" onClick={()=>window.scrollTo(0,0)}><ArrowUp size={16}/></button></nav>
}
