import {useEffect,useRef,useMemo,useState} from 'react';
import type {Entry} from './desk';
import {descendants} from '../lib/project-insights';
import {installationSchedule,projectInstallQuotes} from '../lib/pricing';
import {statusesFor,projectScope} from '../lib/stages';
import {statusInk} from './equipment';
import {readPlan,type InstallPlan} from '../lib/install-plan';
import {calendarProgress} from '../lib/calendar-progress';
import {calendarEquipmentIds,matchCalendarDates} from '../lib/calendar-links';
import './calendar.css';

const key=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const types=['Receiving','Install','Task'];
const unique=(values:string[])=>Array.from(new Set(values.filter(Boolean))).sort();
export function schedule(entries:Entry[],root?:string){
 const events:{id:string,source:string,job:Entry,date:string,type:string,label:string,factories:string[],people:string[],url:string,quoteName?:string,covered?:{id:string,label:string}[]}[]=[];
 for(const job of entries.filter(p=>p.kind==='folder'&&!p.parent&&(root?p.id===root:p.job_category==='awarded'))){
  const rows:Entry[]=descendants(entries,job.id);
  const quotes=projectInstallQuotes(rows,job.id),effective=installationSchedule(quotes);
  const byId=new Map(rows.map(r=>[r.id,r]));
  const link=(id:string,page='')=>'/pm?folder='+encodeURIComponent(id)+(page?'&page='+page:'');
  function install(label:string,plan?:InstallPlan,ids:string[]=[],quoteId?:string){
   if(plan?.date)events.push({job,id:quoteId||"install-plan:"+job.id,source:quoteId?"quote":"plan",date:plan.date,type:'Install',quoteName:quoteId?label:undefined,label: [label,plan.installer,plan.contact].filter(Boolean).join(' · '),people:unique([plan.installer||'',plan.contact||'']),factories:unique(ids.map(id=>byId.get(id)?.manufacturer||'')),url:link(job.id,'installation'),covered:ids.flatMap(id=>{
    const item=byId.get(id);
    return item?.kind==='item'?[{id,label:[item.itemnumber,item.manufacturer,item.name].filter(Boolean).join(' · ')}]:[];
   })});
  }
  const raw=byId.get('install-plan:'+job.id)?.content;
  if(raw)try{install('Project installation',readPlan(raw))}catch{/* Ignore malformed legacy plans. */}
  for(const q of quotes)install(q.name,q.plan,q.coveredIds,q.id);
  for(const row of rows){
   const item=row.kind==='item'?row:byId.get(row.parent||'');
   const label=[item?.itemnumber,item?.manufacturer,item?.kind==='item'?item.name:''].filter(Boolean).join(' · ');
   const base={job,id:row.id,factories:unique([item?.manufacturer||'']),people:[],url:link(row.id),label};
   if(row.kind==='item'){
    if(row.expected_receiving_date)events.push({...base,source:"receiving",type:'Receiving',date:row.expected_receiving_date,label:[label,row.shipping_destination].filter(Boolean).join(' · ')});
    const {date,quote}=effective(row);
    if(date&&!quote)events.push({...base,source:'item',type:'Install',date});
   }
   if(row.kind==='task'&&row.date&&row.stage!=='done')events.push({...base,source:'task',type:'Task',date:row.date.slice(0,10),label:[row.name,label].filter(Boolean).join(' · '),url:link(row.parent||job.id,row.parent===job.id?'activity':'')});
  }
 }
 return events.sort((a,b)=>a.date.localeCompare(b.date)||a.job.name.localeCompare(b.job.name));
}

export default function Calendar({entries,root,busy,save}:{entries:Entry[],root?:string,busy:boolean,save:(data:Record<string,string>,file?:File,onError?:(msg:string)=>void)=>Promise<boolean>}){
 const byId=useMemo(()=>new Map(entries.map(item=>[item.id,item])),[entries]);
 const all=useMemo(()=>schedule(entries,root),[entries,root]);
 const progress=useMemo(()=>calendarProgress(entries,root),[entries,root]);
 const packageByItem=useMemo(()=>{const map=new Map<string,string>();for(const p of progress)for(const q of projectInstallQuotes(entries,p.id))for(const id of q.coveredIds)map.set(id,q.id);return map},[entries,progress]);
 const [job,J]=useState(''),[type,T]=useState(''),[factory,F]=useState(''),[person,P]=useState(''),[days,setDays]=useState<string[]>([]);
 const [month,M]=useState(()=>new Date()),[monthCount,setMonthCount]=useState(3);
 const at=(n:number,offset=0)=>new Date(month.getFullYear(),month.getMonth()+offset,n);
 const prefix=key(month).slice(0,7),today=key(new Date());
 const filtered=all.filter(e=>(!job||job===e.job.id)&&(!type||type===e.type)&&(!factory||e.factories.includes(factory))&&(!person||e.people.includes(person)));
 const rangeStart=key(at(1)),rangeEnd=key(at(1,monthCount));
 const events=filtered.filter(e=>e.date>=rangeStart&&e.date<rangeEnd);
 const eventsByDate=new Map<string,typeof events>();for(const e of events){const rows=eventsByDate.get(e.date)||[];rows.push(e);eventsByDate.set(e.date,rows);}

 function move(d:Date){M(d);setDays([])}
 function select(title:string,value:string,set:(v:string)=>void,options:string[]){
  return <select aria-label={title} value={value} onChange={e=>{set(e.target.value);setDays([])}}><option value="">{title}</option>{options.map(o=><option key={o}>{o}</option>)}</select>
 }
 type EventRow=typeof all[number];
 function navigation(e:EventRow){
  const quote=e.source==='quote'?e.id:calendarEquipmentIds(e).map(id=>packageByItem.get(id)).find(Boolean);
  const base='/pm?folder='+encodeURIComponent(e.job.id);
  return <span className="jcnavlinks"><a href={base+'&page=overview'}>Project page</a>{quote?<a href={base+'&page=installation&package='+encodeURIComponent(quote)}>Install package</a>:e.type==='Install'&&<a href={base+'&page=installation'}>Installation page</a>}</span>;
 }
 const dragGroup=useRef<string[]>([]);
 const [drag,setDrag]=useState<EventRow|null>(null),[target,setTarget]=useState(''),[message,setMessage]=useState('');
 const [editing,setEditing]=useState<EventRow|null>(null),[newDate,setNewDate]=useState('');
 const [selected,setSelected]=useState<string[]>([]),[newStatus,setNewStatus]=useState('');
 const [linked,setLinked]=useState<{ids:string[],date:string,type:string}|null>(null);
 const matches=useMemo(()=>linked?matchCalendarDates(entries,all,linked.ids):[],[entries,all,linked]);
 const linkedIds=useMemo(()=>new Set(linked?.ids||[]),[linked]);
 const list=events.filter(e=>days.includes(e.date));
 function highlight(group:typeof all){
  const ids=[...new Set(group.flatMap(calendarEquipmentIds))];if(!ids.length)return;
  const e=group[0];setDays([e.date]);setLinked(previous=>previous&&previous.date===e.date&&previous.type===e.type&&ids.length===previous.ids.length&&ids.every(id=>previous.ids.includes(id))?null:{ids,date:e.date,type:e.type});
 }
 function jumpTo(date:string){
  if(!date)return;
  T('');F('');P('');J('');
  if(date<rangeStart||date>=rangeEnd)M(new Date(date+'T12:00'));
  setDays([date]);setOpen(date);
  requestAnimationFrame(()=>document.getElementById('jc-day-'+date)?.scrollIntoView({behavior:'smooth',block:'center'}));
 }
 useEffect(()=>{
  if(!linked)return;
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setLinked(null);};
  document.addEventListener('keydown',escape);return()=>document.removeEventListener('keydown',escape);
 },[linked]);
 const statusOptions=statusesFor(entries,'awarded');
 function toggleItems(ids:string[]){
  setSelected(previous=>ids.every(id=>previous.includes(id))?previous.filter(id=>!ids.includes(id)):[...new Set([...previous,...ids])]);
 }
 function equipmentIds(event:EventRow){
  return calendarEquipmentIds(event);
 }
 function itemStatus(id:string){
  const item=byId.get(id);
  if(!item||item.kind!=='item')return null;
  const statuses=statusesFor(entries,projectScope(entries,id));
  const current=statuses.find(status=>status.name===item.stage);
  return <select className="status-select jcitem-status" aria-label={'Status for '+(item.itemnumber||item.name)}
   value={item.stage||''} disabled={busy}
   style={current?{background:current.color,color:statusInk(current.color),borderColor:'currentColor'}:undefined}
   onChange={e=>{void save({action:'status',id,stage:e.target.value},undefined,setMessage)}}>
   {!current&&<option value={item.stage||''}>{item.stage||'No status'}</option>}
   {statuses.map(status=><option key={status.name} value={status.name}>{status.name}</option>)}
  </select>;
 }
 const describe=(e:EventRow)=>[e.job.name,e.type,e.label].join(' · ');
 function clear(){dragGroup.current=[];setDrag(null);setTarget('')}
 function draggable(e:EventRow,group:EventRow[]=[e]){
  return {draggable:!busy,onDragStart:(ev:React.DragEvent)=>{
   dragGroup.current=group.map(row=>row.id);ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',describe(e));setDrag(e);setMessage('');
  },onDragEnd:clear};
 }
 async function reschedule(event:EventRow,date:string){
  const ids=[...dragGroup.current];
  clear();setOpen('');
  if(busy||!date||event.date===date)return;
  setMessage('Saving date…');
  const ok=await save(event.source==='receiving'&&ids.length>1
   ?{action:'bulkRescheduleReceiving',ids:JSON.stringify(ids),before:event.date,date}
   :{action:'reschedule',id:event.id,source:event.source,before:event.date,date},undefined,setMessage);
  if(ok){
   setEditing(null);
   if(date<rangeStart||date>=rangeEnd)M(new Date(date+'T12:00'));
   if(days.includes(event.date))setDays(previous=>[...new Set(previous.map(d=>d===event.date?date:d))]);
   setMessage(event.type+' moved to '+new Date(date+'T12:00').toLocaleDateString()+(event.source==='quote'?' for all covered items.':'.'));
  }
 }
 const [open,setOpen]=useState('');
 const active=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!open)return;
  function outside(ev:Event){if(!active.current?.contains(ev.target as Node))setOpen('')}
  function escape(ev:KeyboardEvent){
   if(ev.key==='Escape'){active.current?.querySelector('button')?.focus();setOpen('')}
  }
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  document.addEventListener('keydown',escape);
  return ()=>{
   document.removeEventListener('pointerdown',outside);
   document.removeEventListener('focusin',outside);
   document.removeEventListener('keydown',escape);
  }
 },[open]);
 
 return <>
 <div className="jcbar"><button aria-label="Previous month" onClick={()=>move(at(1,-1))}>‹</button><strong>{month.toLocaleString('en-US',{month:'long',year:'numeric'})}</strong><button aria-label="Next month" onClick={()=>move(at(1,1))}>›</button><button onClick={()=>move(new Date())}>Today</button>
 <label>Show <select aria-label="Months shown" value={monthCount} onChange={e=>{setMonthCount(Number(e.target.value));setDays([]);setOpen('');}}>{[1,3,6,12].map(n=><option key={n} value={n}>{n} {n===1?'month':'months'}</option>)}</select></label>
 <input aria-label="Jump to month" type="month" value={prefix} onChange={e=>{if(e.target.value)move(new Date(e.target.value+'-01T12:00:00'))}}/></div>
 <div className="jcbar">
 {!root&&<select aria-label="Project" value={job} onChange={e=>{J(e.target.value);setDays([])}}><option value="">All awarded jobs</option>{entries.filter(p=>p.kind==='folder'&&!p.parent&&p.job_category==='awarded').sort((a,b)=>a.name.localeCompare(b.name)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>}
 {select('All events',type,T,types)}
 {select('All factories',factory,F,unique(all.flatMap(e=>e.factories)))}
 {select('All installers & contacts',person,P,unique(all.flatMap(e=>e.people)))}
 <button onClick={()=>{J('');T('');F('');P('');setDays([]);setLinked(null)}}>Reset filters</button></div>
 <div className="jcprogress" aria-label="Job delivery progress">{progress.filter(p=>!job||p.id===job).map(p=><div className="jcprogress-card" key={p.id}><strong>{p.name}</strong><span>Received or installed: <b>{p.received}/{p.total}</b> · Installed: <b>{p.installed}/{p.total}</b></span><progress value={p.received} max={p.total||1} aria-label="Received or installed"/><small>{p.unscheduled} items without a receiving date · {p.unscheduledInstall} without an install date</small></div>)}</div>
 <p className="jchelp">Select a day to see only that day’s events below. Click it again to clear the selection. Click a receiving or install entry to highlight matching dates. Open a day and drag an event to another day or use Move below for a different month. Quote dates apply to all covered items.</p>
 <div role="status" className="jcstatus">{message}</div>
 {linked&&<section className="jclinks" aria-label="Matching receiving and install dates">
 <div className="jcbar"><strong>Matching dates · {matches.length} equipment items</strong><button onClick={()=>setLinked(null)}>Clear highlights</button></div>
 <div className="jclinkrows">{matches.map(item=><div key={item.id} className={'jclinkrow'+(item.issue?' conflict':'')}>
 <strong>{item.label}</strong>
 <button disabled={!item.receiving} onClick={()=>jumpTo(item.receiving)}>Receiving {item.receiving||'Not set'}</button>
 <button disabled={!item.install} onClick={()=>jumpTo(item.install)}>Install {item.install||'Not set'}</button>
 {item.issue&&<span role="status">{item.issue}</span>}</div>)}</div>
 </section>}
 {selected.length>0&&<div className="jcbar jcbulk"><strong>{selected.length} equipment items selected</strong><select aria-label="Calendar bulk status" value={newStatus} onChange={e=>setNewStatus(e.target.value)}><option value="">Choose status</option>{statusOptions.map(status=><option key={status.name}>{status.name}</option>)}</select><button disabled={busy||!newStatus} onClick={async()=>{if(await save({action:'bulkStatus',ids:JSON.stringify(selected),stage:newStatus},undefined,setMessage)){setMessage('Status updated for '+selected.length+' items.');setSelected([]);setNewStatus('');}}}>Apply status</button><button onClick={()=>setSelected([])}>Clear selection</button></div>}
 <div className="jcmonths">{Array.from({length:monthCount},(_,offset)=>{
 const monthDate=at(1,offset),first=monthDate.getDay(),daysInMonth=at(0,offset+1).getDate();
 return <section className="jcmonth" key={key(monthDate).slice(0,7)} aria-label={monthDate.toLocaleString('en-US',{month:'long',year:'numeric'})}>
 <h3>{monthDate.toLocaleString('en-US',{month:'long',year:'numeric'})}</h3>
 <div className="jcgrid">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><b key={d}>{d}</b>)}
 {Array.from({length:daysInMonth},(_,i)=>{
 const date=key(at(i+1,offset)),rows=eventsByDate.get(date)||[];
 const groups=new Map<string,EventRow[]>();
 for(const e of rows){
  const id=e.job.id+':'+e.type+(e.quoteName?':'+e.id:'');
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id)!.push(e);
 }
 const summary=Array.from(groups.values());
 const expanded=open===date&&rows.length>0;
 return <div key={date} id={'jc-day-'+date} ref={expanded?active:null} className={'jcday'+(matches.some(item=>item.receiving===date||item.install===date)?' jc-linked-day':'')} style={!i?{gridColumnStart:first+1}:undefined}>
 <button type="button" aria-expanded={rows.length?expanded:undefined} className={target===date?'jctarget':''}
 onDragOver={ev=>{if(drag&&!busy){ev.preventDefault();ev.dataTransfer.dropEffect='move';setTarget(date)}}}
 onDragLeave={ev=>{if(!ev.currentTarget.contains(ev.relatedTarget as Node|null)&&target===date)setTarget('')}}
 onDrop={ev=>{if(drag){ev.preventDefault();ev.stopPropagation();void reschedule(drag,date)}}} aria-current={date===today?'date':undefined} aria-pressed={days.includes(date)} aria-label={[date,...summary.map(g=>g[0].job.name+' '+g[0].type+' '+g.length)].join(', ')} onClick={()=>{const selected=days.includes(date);setLinked(null);setDays(selected?[]:[date]);setOpen(!selected&&rows.length?date:'');}}>{i+1}
 {summary.map(group=>{
 const e=group[0];
 const match=group.some(row=>calendarEquipmentIds(row).some(id=>linkedIds.has(id)));
 const conflict=match&&matches.some(item=>item.issue&&group.some(row=>calendarEquipmentIds(row).includes(item.id)));
 return <span key={e.job.id+e.type+e.id} className={'jcgroup '+e.type+(match?' jc-linked':'')+(conflict?' jc-conflict':'')} onClick={ev=>{if(!calendarEquipmentIds(e).length)return;ev.stopPropagation();highlight(group);}} title={calendarEquipmentIds(e).length?'Highlight matching dates':undefined} {...(group.length===1||e.source==='receiving'?draggable(e,group):{})}>
 <strong>{e.type}{e.type==='Receiving'?' +'+group.length:group.length>1?' ('+group.length+')':''} {expanded?'▴':'▾'}</strong>
 {e.type==='Install'&&<span>{group.flatMap(calendarEquipmentIds).filter(id=>progress.find(p=>p.id===e.job.id)?.installedIds.has(id)).length}/{new Set(group.flatMap(calendarEquipmentIds)).size} marked installed · {progress.find(p=>p.id===e.job.id)?.plannedInstall(date)||0}/{progress.find(p=>p.id===e.job.id)?.total||0} scheduled by date</span>}
 {e.type==='Receiving'&&<span>{group.filter(row=>progress.find(p=>p.id===e.job.id)?.receivedIds.has(row.id)).length}/{group.length} marked received · {progress.find(p=>p.id===e.job.id)?.expected(date)||0}/{progress.find(p=>p.id===e.job.id)?.total||0} expected by date</span>}
 <span className="jcproject-name">{e.job.name}{e.quoteName?' · '+e.quoteName:''}</span></span>
 })}</button>
 {expanded&&<div className={'jcpop'+(drag?' moving':'')} style={(first+i)%7>3?{right:0}:{left:0}}>
 {rows.some(e=>equipmentIds(e).length>0)&&<button type="button" onClick={()=>toggleItems([...new Set(rows.flatMap(e=>equipmentIds(e)))])}>Select all equipment this day</button>}
 {rows.map(e=><div key={e.source+e.id}>
 {equipmentIds(e).length>0&&<button type="button" className="jc-highlight-button" onClick={()=>highlight([e])}>Highlight matching dates</button>}
 {equipmentIds(e).length>0&&<label className="jcselect"><input type="checkbox" checked={equipmentIds(e).every(id=>selected.includes(id))} onChange={()=>toggleItems(equipmentIds(e))}/> Select group</label>}
 <a {...draggable(e)} href={e.url}><strong className={e.type}>{e.type}</strong> {!root&&e.job.name+' · '}{e.label}</a>
 {navigation(e)}
 {['receiving','item'].includes(e.source)&&itemStatus(e.id)}
 {e.covered?.map(item=><div className="jcstatus-row" key={item.id}>
 <button type="button" onClick={()=>{const row=byId.get(item.id);if(row){setDays([e.date]);setLinked(prev=>prev?.ids.length===1&&prev.ids[0]===item.id?null:{ids:[item.id],date:e.date,type:e.type});}}}>Show matches</button><a className="jccovered" href={'/pm?folder='+encodeURIComponent(item.id)}>{item.label}</a>{itemStatus(item.id)}</div>)}
 </div>)}
 </div>}</div>
 })}</div></section>
 })}</div>
 <div className="jcbar"><strong aria-live="polite">{days.length?days.slice().sort().map(d=>new Date(d+'T12:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})).join(', '):'Select a calendar day'}{days.length>0&&' · '+list.length+' scheduled'}</strong>{(days.length>0||linked)&&<button onClick={()=>{setDays([]);setLinked(null);setOpen('');}}>Clear day selection</button>}</div>
 {days.length>0&&!list.length&&<p>No matching events on this day.</p>}
 {editing&&<form className="jcbar" onSubmit={ev=>{ev.preventDefault();void reschedule(editing,newDate)}}>
 <strong>{describe(editing)}</strong><input type="date" required aria-label="New date" value={newDate} onChange={ev=>setNewDate(ev.target.value)}/>
 <button disabled={busy||!newDate||newDate===editing.date}>Save date</button><button type="button" disabled={busy} onClick={()=>setEditing(null)}>Cancel</button></form>}
 <div className="jclist">{list.map(e=><div className="jcrow" key={e.source+e.id}>
 {equipmentIds(e).length>0&&<label><input type="checkbox" aria-label={'Select equipment for '+describe(e)} checked={equipmentIds(e).every(id=>selected.includes(id))} onChange={()=>toggleItems(equipmentIds(e))}/></label>}<a {...draggable(e)} href={e.url}><b>{new Date(e.date+'T12:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})}</b><span className={e.type}>{e.type}</span><div>{!root&&<strong>{e.job.name} · </strong>}{e.label}</div></a>{navigation(e)}{['receiving','item'].includes(e.source)&&itemStatus(e.id)}{equipmentIds(e).length>0&&<button onClick={()=>highlight([e])}>{linked&&calendarEquipmentIds(e).every(id=>linkedIds.has(id))?'Toggle matches':'Show matches'}</button>}<button disabled={busy} aria-label={'Move '+describe(e)} onClick={()=>{setEditing(e);setNewDate(e.date);setMessage('')}}>Move</button>{e.covered&&e.covered.length>0&&<div className="jccoveredlist">{e.covered.map(item=><div key={item.id}><label><input type="checkbox" aria-label={'Select '+item.label} checked={selected.includes(item.id)} onChange={()=>toggleItems([item.id])}/></label><a href={'/pm?folder='+encodeURIComponent(item.id)}>{item.label}</a>{itemStatus(item.id)}</div>)}</div>}</div>)}</div>
 </>
}
