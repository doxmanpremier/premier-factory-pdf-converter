'use client';
import {useEffect,useRef,useState} from 'react';

type Row={id:string,parent:string,kind:string,name:string,created:string,content?:string,key?:string,url?:string,itemnumber?:string};
const sections:Record<string,string>={quote:'Quote',po:'PO',drawings:'Drawings',acknowledgments:'Acknowledgments',photos:'Photos','data-plate':'Data plate'};
function category(row:Row){
 if(row.kind==='note')return 'Notes';
 return sections[row.content?.replace(/^item-document:/,'')||'']||'Other files';
}
function title(row:Row){return row.kind==='note'?row.content||row.name:row.name;}

export default function BulkRemove({entries,parent,itemIDs,save,busy,hiddenCount,close}:any){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close();},[]);
 const [selected,setSelected]=useState(new Set<string>()),[error,setError]=useState('');
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('Documents'),[review,setReview]=useState(false);
 const scope=new Set(itemIDs);
 const items=new Map<string,Row>();
 for(const row of entries)if(row.kind==='item'&&scope.has(row.id)&&row.parent===parent)items.set(row.id,row);
 function itemName(row:Row){const item=items.get(row.parent)!;return [item.itemnumber,item.name].filter(Boolean).join(' · ');}
 const records:Row[]=entries.filter((r:Row)=>items.has(r.parent)&&['note','file','link'].includes(r.kind)).sort((a:Row,b:Row)=>b.created.localeCompare(a.created));
 const chosen=records.filter(r=>selected.has(r.id));
 const affected=[...new Set(chosen.map(r=>r.parent))];
 const groups=new Map<string,Row[]>();
 const visible=review?chosen:records.filter(r=>
  (filter==='Documents'?r.kind!=='note':category(r)===filter)&&
  [title(r),itemName(r),r.url,category(r)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 for(const row of visible){
  const identity=row.kind==='file'?row.key:row.kind==='link'?row.url:null;
  const key=JSON.stringify([row.kind,identity||row.id,row.name,category(row)]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key)!.push(row);
 }
 function check(rows:Row[],label:string){
  const count=rows.filter(r=>selected.has(r.id)).length;
  return <input type="checkbox" aria-label={label} disabled={busy}
   ref={el=>{if(el)el.indeterminate=count>0&&count<rows.length;}}
   checked={count===rows.length} onChange={e=>{
    const next=new Set(selected);
    for(const row of rows)if(e.target.checked)next.add(row.id);else next.delete(row.id);
    setSelected(next);
   }}/>;
 }
 async function submit(){
  if(busy||!chosen.length||chosen.length>500||chosen.length!==selected.size)return;
  setError('');
  if(await save({action:'bulkDeleteAttachments',parent,item_ids:JSON.stringify(affected),ids:JSON.stringify(chosen.map(r=>r.id))},undefined,setError))close();
 }
 const hidden=chosen.filter(r=>!visible.includes(r)).length;
 return <dialog className="modal bulk-docs" ref={dialog} aria-labelledby="bulk-title" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <div className="modal-heading"><h2 id="bulk-title">{review?'Review removal':'Remove documents & notes'}</h2><button type="button" aria-label="Close bulk removal" disabled={busy} onClick={close}>×</button></div>
  <p>{review?'Only the copies listed below will be permanently removed. This cannot be undone.':
   itemIDs.length+' equipment items selected. Check a document to select all matching copies shown.'}</p>
  {!!hiddenCount&&<p role="alert">{hiddenCount} selected equipment items are hidden by your project filters and included here.</p>}
  {!review&&<>
   <div className="bulk-search">
    <input type="search" aria-label="Search documents and items" placeholder="Search by name, item number or text" value={query} onChange={e=>setQuery(e.target.value)}/>
    <select aria-label="Document section" value={filter} onChange={e=>setFilter(e.target.value)}>
     <option value="Documents">All documents</option>
     {[...new Set(records.map(category))].map(c=><option key={c}>{c}</option>)}
    </select>
   </div>
   <div className="bulk-tools">{!!visible.length&&<label>{check(visible,'Select all shown')} Select all shown ({visible.length})</label>}
    <button type="button" disabled={!selected.size} onClick={()=>setSelected(new Set())}>Clear selection</button>
   </div>
  </>}
  <div className="bulk-results" key={String(review)+filter+query}>
   {[...groups].map(([key,rows])=>{
    const r=rows[0];
    const count=rows.filter(row=>selected.has(row.id)).length;
    return <article key={key}>
     <div className="bulk-title-row">
      <label>{!review&&check(rows,title(r))}<strong>{title(r)}</strong></label>
      {r.kind!=='note'&&<a href={r.kind==='link'?r.url:'/api/pm/file?id='+r.id} target="_blank" rel="noopener noreferrer">Open</a>}
     </div>
     <small>{category(r)} · {r.kind==='link'?'Link · ':''}{new Date(r.created).toLocaleString()}</small>
     {rows.length===1?<div>{itemName(r)}</div>:<details open={review}>
      <summary>{review?rows.length+' copies':count+' of '+rows.length+' copies selected'} · {rows.slice(0,4).map(row=>items.get(row.parent)?.itemnumber||itemName(row)).join(', ')}{rows.length>4?' …':''}</summary>
      {rows.map(row=><label key={row.id}>{!review&&check([row],title(row)+' on '+itemName(row))}{itemName(row)} · {new Date(row.created).toLocaleString()}</label>)}
     </details>}
    </article>;
   })}
   {!visible.length&&<p>{records.length?'No matches. Try another section or search.':'No documents or notes on these items.'}</p>}
  </div>
  <p role="status">{chosen.length} selected across {affected.length} items{!!hidden&&' · '+hidden+' outside this view'}</p>
  {chosen.length>500&&<p role="alert">Select up to 500 copies at a time.</p>}
  {chosen.length!==selected.size&&<p role="alert">Some records changed. Close and reopen to refresh the list.</p>}
  {error&&<p role="alert">{error}</p>}
  <div className="modal-footer">
   <button type="button" disabled={busy} onClick={()=>review?setReview(false):close()}>{review?'Back':'Cancel'}</button>
   <button type="button" className={review?'danger':'primary'} disabled={busy||!chosen.length||chosen.length>500||chosen.length!==selected.size} onClick={()=>review?submit():setReview(true)}>
    {review?(busy?'Removing…':'Remove '+chosen.length+' permanently'):'Review removal'}
   </button>
  </div>
 </dialog>;
}
