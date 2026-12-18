import {useState} from 'react';
import type {Entry} from './desk';
import {projectAttention} from '../lib/project-insights';

export default function Attention({entries,parent,today,open,busy,save}:{
 entries:Entry[];parent:string;today:string;open:(id:string)=>void;busy:boolean;
 save:(data:Record<string,string>)=>Promise<boolean>;
}){
 const [text,setText]=useState(''),[note,setNote]=useState(false),[limit,setLimit]=useState(5);
 const {owners,priority,later,notes}=projectAttention(entries,parent,today);
 const [search,setSearch]=useState(''),[tags,setTags]=useState<string[]>([]),[picking,setPicking]=useState(false);
 const equipment=Array.from(owners.values()).filter(i=>i.kind==='item').sort((a,b)=>(a.itemnumber||'').localeCompare(b.itemnumber||'',undefined,{numeric:true}));
 const label=(i:Entry)=>[i.itemnumber,i.name,i.manufacturer,i.model].filter(Boolean).join(' · ');
 const matches=equipment.filter(i=>label(i).toLowerCase().includes(search.trim().toLowerCase()));
 const selected=equipment.filter(i=>tags.includes(i.id));
 const invalid=tags.length!==selected.length||(!tags.length&&!!search.trim());
 const removeTag=(id:string)=>setTags(old=>old.filter(key=>key!==id));
 const projectNote=notes.find(n=>n.parent===parent);
 const source=(entry:Entry)=>{
  const owner=owners.get(entry.parent);
  return owner?<button className="attention-source" onClick={()=>open(owner.id)}>{owner.itemnumber?owner.itemnumber+' · ':''}{owner.name}</button>:null;
 };
 // Older tagged entries share a creation time and text across their item copies.
 function groupEntries(rows:Entry[]):Entry[][]{
  const groups=new Map<string,Entry[]>();
  for(const row of rows){
   const key=row.url?.startsWith('attention-group:')?row.url:
    (row.content==='project-reminder'||row.name==='Tagged project note')
     ?JSON.stringify([row.kind,row.created,row.name,row.content]):row.id;
   const group=groups.get(key)||[];
   group.push(row);groups.set(key,group);
  }
  return [...groups.values()];
 }
 function linkedItems(group:Entry[]){
  const linked=group.map(row=>owners.get(row.parent)).filter((item):item is Entry=>!!item&&item.kind==='item');
  if(!linked.length)return null;
  return <details className="attention-linked"><summary>Linked items ({linked.length})</summary>
   {linked.map(item=><button type="button" key={item.id} className="attention-source" onClick={()=>open(item.id)}>{label(item)}</button>)}
  </details>;
 }
 function taskRow(group:Entry[]){
  const t=group[0];
  return <div className="attention-row" key={t.id}>
   <input type="checkbox" aria-label={'Complete '+t.name} checked={false} disabled={busy}
    onChange={()=>group.length===1?save({action:'done',id:t.id,stage:'done'}):save({action:'completeAttention',ids:JSON.stringify(group.map(row=>row.id))})}/>
   <div>{t.date&&<strong className={t.date<today?'overdue':''}>{t.date===today?'Due today':(t.date<today?'Overdue · ':'Due ')+new Date(t.date+'T12:00:00').toLocaleDateString()} </strong>}
    {t.name}{linkedItems(group)}
   </div>
  </div>;
 }
 function noteRow(group:Entry[]){
  const n=group[0];
  return <div className="attention-note" key={n.id}><small>{n.parent===parent?'Project note':'Note'} · {n.date}</small>
   <div>{n.content}</div>{linkedItems(group)}</div>;
 }
 const otherNotes=groupEntries(notes.filter(n=>n!==projectNote));
 const priorityGroups=groupEntries(priority),laterGroups=groupEntries(later);
 return <section className="attention-panel" aria-label="Needs attention">
  <h2>Needs attention <span>{priorityGroups.length}</span></h2>
  <p>Tag one or more items, or leave this on the project. Expand a reminder or note to see its linked items.</p>
  <form onSubmit={async e=>{
   e.preventDefault();
   const value=text.trim();
   if(!value||busy||invalid)return;
   const ok=tags.length?await save({action:'tagAttention',id:parent,ids:JSON.stringify(tags),entryType:note?'note':'task',content:value,date:today})
    :note?await save({kind:'note',name:'Project update',parent,content:value,date:today})
    :await save({kind:'task',name:value,parent,date:''});
   if(ok){setText('');setTags([]);setSearch('');setPicking(false);}
  }}>
   {(!!equipment.length||!!tags.length)&&<div className="attention-tag">
    <button type="button" aria-expanded={picking} disabled={busy} onClick={()=>{setPicking(!picking);setSearch('')}}>{picking?'Done selecting':'Tag items'}{tags.length?' ('+tags.length+')':''}</button>
    {tags.length>0&&<button type="button" disabled={busy} onClick={()=>{setTags([]);setSearch('')}}>Clear selection</button>}
    {selected.map(i=><button key={i.id} className="attention-source" type="button" title={label(i)} aria-label={'Remove '+label(i)} disabled={busy} onClick={()=>removeTag(i.id)}>{i.itemnumber||i.name} ×</button>)}
    {tags.length!==selected.length&&<small role="alert">An item is no longer available. Clear the selection and try again.</small>}
    {picking&&<div className="tag-picker">
     <input type="search" disabled={busy} placeholder="Search by item, factory or model" aria-label="Search equipment to tag" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
     <button type="button" disabled={busy||!matches.length} onClick={()=>setTags(old=>[...new Set([...old,...matches.map(i=>i.id)])])}>Select all matching ({matches.length})</button>
     <div className="tag-options">{matches.map(i=><label key={i.id}><input type="checkbox" disabled={busy} checked={tags.includes(i.id)} onChange={e=>e.target.checked?setTags(old=>[...old,i.id]):removeTag(i.id)}/>{label(i)}</label>)}
     {!matches.length&&<small>No matching items</small>}</div>
    </div>}
   </div>}
   <select aria-label="Entry type" value={note?'note':'task'} onChange={e=>setNote(e.target.value==='note')} disabled={busy}>
    <option value="task">Reminder</option><option value="note">Note</option>
   </select>
   <textarea rows={2} aria-label="Project reminder or note" placeholder={note?'Add a project note…':'What needs to get done?'} value={text} disabled={busy} maxLength={note?20000:300} onChange={e=>setText(e.target.value)}/>
   <button className="primary" disabled={busy||invalid||!text.trim()||(!note&&text.length>300)}>{note?'Save note':'Add reminder'}</button>
  </form>
  {!note&&text.length>300&&<small>Reminders are limited to 300 characters. Choose Note for longer text.</small>}
  {priorityGroups.map(taskRow)}
  {projectNote&&noteRow([projectNote])}
  {!!later.length&&<details><summary>Other open tasks ({laterGroups.length})</summary>{laterGroups.map(taskRow)}</details>}
  {!!otherNotes.length&&<details><summary>Item and earlier project notes ({otherNotes.length})</summary>
   {otherNotes.slice(0,limit).map(noteRow)}
   {otherNotes.length>limit&&<button onClick={()=>setLimit(limit+10)}>Show more notes</button>}
  </details>}
 </section>
}
