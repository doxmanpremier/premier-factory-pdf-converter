import {useState} from 'react';
import {installFields,InstallPlan,readPlan} from '../lib/install-plan';
export function PlanFields({value,change}:{value:InstallPlan,change:(plan:InstallPlan)=>void}){
 return <div className="install-fields">{installFields.map(([key,label,type])=>{
 const props={value:value[key]??'',onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>change({...value,[key]:e.target.value})};
 return <label key={key}>{label}{type==='textarea'?<textarea rows={3} maxLength={8000} {...props}/>:<input type={type} maxLength={250} {...props}/>}</label>
 })}</div>
}
export function PlanInfo({value}:{value:InstallPlan}){
 return <div className="install-info">{installFields.map(([key,label])=>value[key]&&<span key={key}><small>{label}</small>{key==='date'?new Date(value[key]+'T12:00:00').toLocaleDateString():key==='phone'||key==='email'?<a href={(key==='phone'?'tel:':'mailto:')+value[key]}>{value[key]}</a>:value[key]}</span>)}</div>
}
export default function InstallPlanPanel({content,save}:{content?:string|null,save:(raw:string)=>Promise<boolean>}){
 const [draft,setDraft]=useState<InstallPlan|null>(null),[busy,setBusy]=useState(false);
 const saved=readPlan(content||'{}');
 return <section className="install-plan"><div className="section-title"><h3>Installation details</h3>
 {!draft&&<button onClick={()=>setDraft(saved)}>Edit details</button>}</div>
 {draft?<form onSubmit={async e=>{e.preventDefault();setBusy(true);try{if(await save(JSON.stringify(draft)))setDraft(null)}finally{setBusy(false)}}}>
 <fieldset disabled={busy}><PlanFields value={draft} change={setDraft}/><button className="primary">Save details</button> <button type="button" onClick={()=>setDraft(null)}>Cancel</button></fieldset></form>:
 Object.keys(saved).length?<PlanInfo value={saved}/>:<p>Add an install date, installer, contact information and other notes.</p>}</section>
}
