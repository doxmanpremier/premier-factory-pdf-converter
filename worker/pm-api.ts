import {installationSchedule,projectInstallQuotes} from '../lib/pricing';
import {projectScope} from '../lib/stages';
import {readPlan} from '../lib/install-plan';

import {moneyCents,pricingSnapshot,pricingFields,markedUpCents,landedSell,markupNeedsRecalculation,installationCost,discountedPostAward,pricingAfterQuantity} from '../lib/pricing';
import transfer from './pm-transfer.json';
import {submittalSpecBookSection,submittalReviewStatuses} from '../lib/documents';
import {validateSchedule} from '../lib/schedule';
import {defaultStatuses,statusesFor} from '../lib/stages';
import {downloadDetails,downloadDisposition} from '../lib/file-download';
type PMEnv={DB:D1Database;BUCKET:R2Bucket};
export async function initializePM(env:PMEnv){
 if(await env.DB.prepare("SELECT id FROM pm_meta WHERE id='initial-transfer-v1'").first())return;
 const columns=['id','parent','kind','name','content','url','key','mime','size','date','stage','created','itemnumber','manufacturer','model','color','quantity'];
 const statements=transfer.map((row:any)=>env.DB.prepare(`INSERT OR IGNORE INTO entries (owner,${columns.join(',')}) VALUES (${['?',...columns.map(()=>'?')].join(',')})`).bind('premier-workspace',...columns.map(k=>row[k]??null)));
 statements.push(env.DB.prepare("INSERT OR IGNORE INTO pm_meta (id) VALUES ('initial-transfer-v1')"));
 await env.DB.batch(statements);
}
function validShipping(destination:string,date:string){if(!['','warehouse','job_site','fabricator','installer'].includes(destination))return false;if(!date)return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;const parsed=new Date(date+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date;}
const photoSections=['item-document:photos','item-document:data-plate','project-document:photos'];
const out=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function pmGet(req:Request,env:PMEnv){
 const owner='premier-workspace'; if(!owner)return out({error:'Please sign in to open your projects.'},401);
 const rows=await env.DB!.prepare('SELECT * FROM entries WHERE owner = ? ORDER BY created DESC LIMIT 10000').bind(owner).all<any>();

 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const part=(name:string)=>today.find(p=>p.type===name)!.value;
 const day=part('year')+'-'+part('month')+'-'+part('day');
 const entries=rows.results;
 const quotes=entries.filter(e=>e.kind==='folder'&&!e.parent).flatMap(job=>projectInstallQuotes(entries,job.id));
 const effective=installationSchedule(quotes);
 const changes:any[]=[];
 for(const item of entries.filter(e=>e.kind==='item')){
  const scope=projectScope(entries,item.id);
  const stages=statusesFor(entries,scope);
  const installed=stages.find(s=>(('content' in s?s.content:undefined)||s.name)==='Installed')?.name;
  const received=stages.find(s=>(('content' in s?s.content:undefined)||s.name)==='Received at warehouse')?.name;
  const install=effective(item).date, arrival=item.expected_receiving_date;
  const next=install&&install<day?installed:arrival&&arrival<day?received:undefined;
  if(!next||item.stage===installed||item.stage===next)continue;
  changes.push({item,next});
 }
 for(let i=0;i<changes.length;i+=40){
  const batch:any[]=[];
  for(const {item,next} of changes.slice(i,i+40)){
   const eventId=crypto.randomUUID();
   batch.push(env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,created) SELECT ?,owner,id,'status_event','Status changed',?,? FROM entries WHERE id=? AND owner=? AND stage IS ?")
    .bind(eventId,JSON.stringify({before:item.stage,after:next,automatic:true}),new Date().toISOString(),item.id,owner,item.stage??null));
   batch.push(env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=? AND stage IS ?').bind(next,item.id,owner,item.stage??null));
   item.stage=next;
  }
  await env.DB.batch(batch);
 }
 if(changes.length){
  const fresh=await env.DB.prepare('SELECT * FROM entries WHERE owner=? ORDER BY created DESC LIMIT 10000').bind(owner).all();
  return out(fresh.results);
 }
 return out(entries);
}
export async function pmPost(req:Request,env:PMEnv){
 const owner='premier-workspace';if(!owner)return out({error:'Please sign in.'},401);
 if(req.headers.get('origin')!==new URL(req.url).origin)return out({error:'Invalid request origin.'},403);
 try {
 const form=await req.formData();const action=String(form.get('action')||'create');const id=String(form.get('id')||crypto.randomUUID());
 const statusEvents=(parent:string,before:string|null,after:string|null)=>before===after?[]:[env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,parent,'status_event','Status changed',JSON.stringify({before,after}),new Date().toISOString())];
 const existing=await env.DB!.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(id,owner).first<any>();
 let scope=String(existing?.kind==='status'?existing.stage_scope||'':form.get('stage_scope')||'')||null;
 if(scope&&!['quoting','awarded','completed'].includes(scope)){const job=await env.DB.prepare("SELECT job_category FROM entries WHERE id=? AND owner=? AND kind='folder' AND parent IS NULL").bind(scope,owner).first<any>();if(!job)return out({error:'Job not found.'},404);scope=job.job_category||'quoting';}
 if((['deleteStatus','reorderStatuses'].includes(action)||existing?.kind==='status'||form.get('kind')==='status')&&!scope)return out({error:'Open a job to change its stages.'},400);

 const scopeSQL=scope?" AND id IN (WITH RECURSIVE job(id) AS (SELECT id FROM entries WHERE kind='folder' AND parent IS NULL AND COALESCE(job_category,'quoting')=? AND owner=? UNION ALL SELECT e.id FROM entries e JOIN job j ON e.parent=j.id WHERE e.owner=?) SELECT id FROM job)":"";
 const scopedArgs=scope?[scope,owner,owner]:[];
 const removedFileKeys=new Set<string>();
 async function cleanRemovedFiles(){for(const key of removedFileKeys){try{if(!await env.DB.prepare('SELECT id FROM entries WHERE key=? LIMIT 1').bind(key).first())await env.BUCKET.delete(key);}catch{ /* Keep storage if cleanup is temporarily unavailable. */ }}}
 async function categoryItemChanges(category:string){
  if(!existing||existing.kind!=='folder'||existing.parent||category===(existing.job_category||'quoting'))return [];
  const rows=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND kind IN ('status','status_removed') AND stage_scope IN ('quoting','awarded','completed')").bind(owner).all<any>();
  const previous=statusesFor(rows.results,existing.job_category||'quoting'),next=statusesFor(rows.results,category);const statements:any[]=[];
  const becomingAwarded=category==='awarded'&&(existing.job_category||'quoting')==='quoting';
  let awarded=becomingAwarded?next.find(s=>(s.content||s.name)==='Awarded')||next.find(s=>s.name==='Awarded'):null;
  if(becomingAwarded&&!awarded){awarded=defaultStatuses.find(s=>s.name==='Awarded')!;statements.push(env.DB.prepare("INSERT INTO entries (id,owner,kind,name,content,color,created,stage_scope) VALUES (?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),owner,'status','Awarded','Awarded',awarded.color,new Date().toISOString(),'awarded'));}
  const children=await env.DB.prepare("WITH RECURSIVE job(id) AS (SELECT id FROM entries WHERE id=? AND owner=? UNION ALL SELECT e.id FROM entries e JOIN job j ON e.parent=j.id WHERE e.owner=?) SELECT * FROM entries WHERE kind='item' AND id IN (SELECT id FROM job) AND owner=?").bind(id,owner,owner,owner).all<any>();
  const copied=new Set<string>();
  for(const item of children.results){const original=previous.find(s=>s.name===item.stage);
   if(category==='completed'){
    if(item.stage&&!next.some(s=>s.name===item.stage)&&!copied.has(item.stage)){
     copied.add(item.stage);statements.push(env.DB.prepare("INSERT INTO entries (id,owner,kind,name,content,color,created,stage_scope) VALUES (?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),owner,'status',item.stage,item.stage,original?.color||'#737d89',new Date().toISOString(),'completed'));
    }
    continue;
   }
   const notCarried=(name:string)=>String(name||'').replace(/^\s*\d+\s*[).:\-]*\s*/,'').trim().toLowerCase().replace(/[\s_-]+/g,' ')==='not carried';
   if(category==='awarded'&&(existing.job_category||'quoting')==='quoting'&&(notCarried(item.stage)||notCarried(original?.content||''))){
    const tree="WITH RECURSIVE removed(id) AS (SELECT id FROM entries WHERE id=? AND owner=? UNION SELECT e.id FROM entries e JOIN removed r ON e.parent=r.id WHERE e.owner=?)";
    const files=await env.DB.prepare(tree+" SELECT key FROM entries WHERE id IN (SELECT id FROM removed) AND owner=? AND key IS NOT NULL").bind(item.id,owner,owner,owner).all<any>();for(const file of files.results)removedFileKeys.add(file.key);
    statements.push(env.DB.prepare(tree+" DELETE FROM entries WHERE id IN (SELECT id FROM removed) AND owner=?").bind(item.id,owner,owner,owner));continue;
   }
   const mapped=awarded||next.find(s=>s.name===item.stage)||next.find(s=>(s.content||s.name)===(original?.content||original?.name||item.stage))||next[0];statements.push(env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(mapped.name,item.id,owner));}return statements;
 }
 if(action==='saveDataPlate'){
  if(existing?.kind!=='item')return out({error:'Equipment item not found.'},404);
  const model=String(form.get('model')||'').trim(), serial=String(form.get('serial')||'').trim();
  if(model.length>200||serial.length>200)return out({error:'Model and serial number can be up to 200 characters each.'},400);
  const plateId='data-plate:'+id;
  await env.DB.batch([
   env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,created) SELECT ?,owner,id,'data_plate','Data plate',?,? FROM entries WHERE id=? AND owner=? AND kind='item' ON CONFLICT(id) DO UPDATE SET content=excluded.content WHERE entries.owner=excluded.owner AND entries.parent=excluded.parent AND entries.kind='data_plate'").bind(plateId,serial,new Date().toISOString(),id,owner),
   env.DB.prepare("UPDATE entries SET model=? WHERE id=? AND owner=? AND kind='item'").bind(model||null,id,owner),
  ]);
  return out({ok:true});
 }
 if(action==='importSchedule'){
  const parent=String(form.get('parent')||'');let root=await env.DB.prepare("SELECT * FROM entries WHERE id=? AND owner=? AND kind='folder'").bind(parent,owner).first<any>();let depth=0;
  while(root?.parent&&depth++<100)root=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(root.parent,owner).first<any>();
  if(!root||root.parent||(root.job_category||'quoting')!=='quoting')return out({error:'Open a Quoting Job to import a schedule screenshot.'},400);
  let rows:any[];try{rows=validateSchedule(JSON.parse(String(form.get('rows')||'[]')));}catch(e:any){return out({error:e.message||'Review the schedule rows.'},400);}
  const ids=JSON.parse(String(form.get('ids')||'[]'));if(!Array.isArray(ids)||ids.length!==rows.length||new Set(ids).size!==ids.length||ids.some(i=>typeof i!=='string'||!/^[-a-zA-Z0-9]{10,100}$/.test(i)))return out({error:'Invalid import identifiers.'},400);
  const found=await Promise.all(ids.map(i=>env.DB.prepare('SELECT id,parent,owner,kind FROM entries WHERE id=?').bind(i).first<any>()));if(found.some(i=>i&&(i.owner!==owner||i.parent!==parent||i.kind!=='item')))return out({error:'Import identifiers conflict with existing items.'},409);if(found.every(Boolean))return out({ok:true,count:rows.length});if(found.some(Boolean))return out({error:'Part of this import already exists. Refresh and review your items.'},409);
  const stageRows=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND stage_scope='quoting' AND kind IN ('status','status_removed')").bind(owner).all<any>(),stage=statusesFor(stageRows.results,'quoting')[0].name;
  const rank=Number((await env.DB.prepare("SELECT MAX(order_position) rank FROM entries WHERE parent=? AND owner=? AND kind='item'").bind(parent,owner).first<any>())?.rank??-1)+1,statements:any[]=[];
  rows.forEach((row,index)=>{const created=new Date().toISOString();statements.push(env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,itemnumber,quantity,manufacturer,model,stage,created,order_position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(ids[index],owner,parent,'item',row.name,row.itemnumber,row.quantity,row.manufacturer||null,row.model||null,stage,created,rank+index));if(row.details.trim())statements.push(env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,date,created) VALUES (?,?,?,?,?,?,?,?)').bind('awarded-import-details:'+ids[index],owner,ids[index],'note','Imported specification & accessories',row.details,created.slice(0,10),created));});
  await env.DB.batch(statements);return out({ok:true,count:rows.length});
 }
 if(action==='reorderStatuses'){
  const names=JSON.parse(String(form.get('names')||'[]'));if(!scope||!Array.isArray(names)||!names.length||names.length>500||names.some(n=>typeof n!=='string')||new Set(names).size!==names.length)return out({error:'Invalid stage order.'},400);
  const rows=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND stage_scope=? AND kind IN ('status','status_removed')").bind(owner,scope).all<any>();const active=statusesFor(rows.results,scope);
  if(active.length!==names.length||names.some(name=>!active.some(s=>s.name===name)))return out({error:'The stage list changed. Refresh and try again.'},409);
  const statements=names.map((name,index)=>{const stage=active.find(s=>s.name===name)!;const stored=rows.results.find(s=>s.kind==='status'&&s.name===name);return stored?env.DB.prepare('UPDATE entries SET order_position=? WHERE id=? AND owner=?').bind(index,stored.id,owner):env.DB.prepare("INSERT INTO entries (id,owner,kind,name,content,color,created,stage_scope,order_position) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),owner,'status',name,stage.content||name,stage.color,new Date().toISOString(),scope,index);});
  await env.DB.batch(statements);return out({ok:true});
 }
 if(action==='awardedImportDetails'){
  if(!existing||existing.kind!=='item')return out({error:'Item not found.'},404);
  let root=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(existing.parent,owner).first<any>();let depth=0;
  while(root?.parent&&depth++<100)root=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(root.parent,owner).first<any>();
  if(!root||root.parent||root.kind!=='folder')return out({error:'Open a project to import specifications.'},400);
  const content=String(form.get('content')||'').replace(/\r\n?/g,'\n').trim();if(!content||content.length>20000)return out({error:'Imported specifications must contain 1 to 20,000 characters.'},400);
  await env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,date,created) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content WHERE entries.owner=? AND entries.parent=? AND entries.kind='note'").bind('awarded-import-details:'+id,owner,id,'note','Imported specification & accessories',content,new Date().toISOString().slice(0,10),new Date().toISOString(),owner,id).run();return out({ok:true});
 }
 if(action==='bulkRescheduleReceiving'){
  let ids:unknown;
  try{ids=JSON.parse(String(form.get('ids')))}catch{return out({error:'Invalid selection.'},400)}
  const before=String(form.get('before')||''),date=String(form.get('date')||'');
  if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length||!before||!date||!validShipping('',before)||!validShipping('',date))return out({error:'Choose valid receiving dates and items.'},400);
  const changed=await env.DB.prepare(`UPDATE entries SET expected_receiving_date=?
   WHERE owner=? AND kind='item' AND expected_receiving_date=?
   AND id IN (SELECT value FROM json_each(?))
   AND (SELECT count(*) FROM entries WHERE owner=? AND kind='item' AND expected_receiving_date=? AND id IN (SELECT value FROM json_each(?)))=?
   RETURNING id`).bind(date,owner,before,JSON.stringify(ids),owner,before,JSON.stringify(ids),ids.length).all();
  return changed.results.length===ids.length?out({ok:true}):out({error:'Some receiving dates changed. Refresh and try again.'},409);
 }
 if(action==='reschedule'){
  const source=String(form.get('source')),before=String(form.get('before')),date=String(form.get('date'));
  if(!date||!validShipping('',date)||!validShipping('',before)||!before)return out({error:'Choose a valid calendar date.'},400);
  if(!existing)return out({error:'This event no longer exists.'},404);
  let update;
  if(existing.kind==='item'&&source==='receiving')update='expected_receiving_date';
  else if(existing.kind==='item'&&source==='item')update='install_date';
  else if(existing.kind==='task'&&source==='task'&&existing.stage!=='done')update='date';
  const path=source==='quote'&&existing.kind==='project_install'?'$.plan.date':
   source==='plan'&&existing.kind==='project_text'&&id==='install-plan:'+existing.parent?'$.date':null;
  if(!update&&!path)return out({error:'This event cannot be moved.'},400);
  const changed=update
   ?await env.DB.prepare('UPDATE entries SET '+update+'=? WHERE id=? AND owner=? AND kind=? AND '+update+'=?'+(source==='task'?" AND COALESCE(stage,'')<>'done'":"")+' RETURNING id').bind(date,id,owner,existing.kind,before).first()
   :await env.DB.prepare("UPDATE entries SET content=json_set(content,?,?) WHERE id=? AND owner=? AND kind=? AND json_extract(content,?)=? RETURNING id").bind(path,date,id,owner,existing.kind,path,before).first();
  return changed?out({ok:true}):out({error:'This date changed. Refresh the calendar and try again.'},409);
 }
 if(action==='completeAttention'){
  let ids:unknown;
  try{ids=JSON.parse(String(form.get('ids')))}catch{return out({error:'Invalid selection.'},400)}
  if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Select valid reminders.'},400);
  const result=await env.DB.prepare(`UPDATE entries SET stage='done' WHERE owner=? AND kind='task'
   AND id IN (SELECT value FROM json_each(?)) AND (SELECT count(*) FROM entries WHERE owner=? AND kind='task' AND id IN (SELECT value FROM json_each(?)))=? RETURNING id`)
   .bind(owner,JSON.stringify(ids),owner,JSON.stringify(ids),ids.length).all();
  return result.results.length===ids.length?out({ok:true}):out({error:'A reminder changed. Refresh and try again.'},409);
 }
 if(action==='tagAttention'){ 
  if(existing?.kind!=='folder'||existing.parent)return out({error:'Open a project to tag equipment.'},400);
  let ids:unknown;
  try{ids=JSON.parse(String(form.get('ids')))}catch{return out({error:'Invalid selection.'},400)}
  const type=String(form.get('entryType')),text=String(form.get('content')||'').trim(),day=String(form.get('date')||'');
  if(!Array.isArray(ids)||!ids.length||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Select distinct items.'},400);
  if(!['note','task'].includes(type)||!text||text.length>(type==='task'?300:20000)||!/^\d{4}-\d{2}-\d{2}$/.test(day))return out({error:'Check the entry and date.'},400);
  const note=type==='note';
  const result=await env.DB.prepare(`WITH RECURSIVE tree(id) AS (
   SELECT id FROM entries WHERE id=? AND owner=?
   UNION SELECT e.id FROM entries e JOIN tree ON e.parent=tree.id WHERE e.owner=?
  ), targets AS (SELECT id FROM entries WHERE owner=? AND kind='item' AND id IN (SELECT id FROM tree) AND id IN (SELECT value FROM json_each(?)))
  INSERT INTO entries (id,owner,parent,kind,name,content,date,created,url)
  SELECT lower(hex(randomblob(16))),?,id,?,?,?,?,?,? FROM targets WHERE (SELECT count(*) FROM targets)=? RETURNING id`)
   .bind(id,owner,owner,owner,JSON.stringify(ids),owner,type,note?'Tagged project note':text,note?text:'project-reminder',note?day:null,new Date().toISOString(),'attention-group:'+crypto.randomUUID(),ids.length).all();
  return result.results.length===ids.length?out({ok:true}):out({error:'An item is no longer in this project. Refresh and try again.'},409);
 }
 if(action==='saveInstallPlan'){
  if(!existing||existing.kind!=='folder'||existing.parent)return out({error:'Open a project to edit installation details.'},400);
  let plan;
  try{plan=readPlan(String(form.get('content')||''))}catch{return out({error:'Check the installation date and contact details.'},400)}
  await env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content WHERE entries.owner=? AND entries.parent=? AND entries.kind='project_text'").bind('install-plan:'+id,owner,id,'project_text','Installation details',JSON.stringify(plan),new Date().toISOString(),owner,id).run();
  return out({ok:true});
 }
 if(action==='projectQuoteText'){
  if(!existing||existing.kind!=='folder'||existing.parent)return out({error:'Open a project to save AQ File text.'},400);
  const content=String(form.get('content')||'').replace(/\r\n?/g,'\n');if(content.length>20000)return out({error:'AQ File text can be up to 20,000 characters.'},400);
  await env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content WHERE entries.owner=? AND entries.parent=? AND entries.kind='project_text'").bind('aq-file:'+id,owner,id,'project_text','AQ File',content,new Date().toISOString(),owner,id).run();return out({ok:true});
 }
 if(action==='projectInstallQuote'){
  if(!existing||existing.kind!=='folder'||existing.parent)return out({error:'Open a project to edit its installation quote.'},400);
  const prefix='project-install:'+id;
  const quoteKey=String(form.get('quoteKey')||'');
  if(quoteKey&&quoteKey!==prefix&&(!quoteKey.startsWith(prefix+':')||!/^[0-9a-f-]{36}$/.test(quoteKey.slice(prefix.length+1))))return out({error:'Invalid installation quote.'},400);
  const quoteId=quoteKey||prefix;
  const name=String(form.get('name')||'Installation quote').trim();
  if(!name||name.length>120)return out({error:'Enter a quote name of up to 120 characters.'},400);
  if(form.get('remove')==='yes'){
   await env.DB.prepare("DELETE FROM entries WHERE id=? AND owner=? AND parent=? AND kind='project_install'").bind(quoteId,owner,id).run();
   return out({ok:true,quoteId});
  }
  let cost:number|null,sell:number|null,coveredIds:unknown;
  try{
   cost=moneyCents(String(form.get('cost')??''));
   sell=moneyCents(String(form.get('sell')??''));
   coveredIds=JSON.parse(String(form.get('coveredIds')||'[]'));
  }catch(error){
   return out({error:error instanceof SyntaxError?'Select the covered equipment.':(error as Error).message},400);
  }
  if(cost===null||sell===null)return out({error:'Enter installation cost and customer sell price.'},400);
  if(!Array.isArray(coveredIds)||!coveredIds.length||coveredIds.some(value=>typeof value!=='string')||new Set(coveredIds).size!==coveredIds.length)return out({error:'Select the equipment covered by the installation quote.'},400);
  const {results}=await env.DB.prepare("WITH RECURSIVE project_tree(id) AS (SELECT id FROM entries WHERE id=? AND owner=? UNION SELECT e.id FROM entries e JOIN project_tree t ON e.parent=t.id WHERE e.owner=?) SELECT id,install_cost_cents FROM entries WHERE id IN (SELECT id FROM project_tree) AND kind='item' AND owner=?").bind(id,owner,owner,owner).all<{id:string;install_cost_cents:number|null}>();
  const itemCosts=new Map(results.map(item=>[item.id,item.install_cost_cents]));
  if(coveredIds.some(itemId=>!itemCosts.has(itemId)))return out({error:'A selected item is outside this project. Refresh and review coverage.'},409);
  if(coveredIds.some(itemId=>(itemCosts.get(itemId)??0)>0))return out({error:'Remove the itemized install cost from covered items before saving the quote.'},400);
  let plan;
  try{if(form.has('plan'))plan=readPlan(String(form.get('plan')))}catch{return out({error:'Check the installation details.'},400)}
  const selection=JSON.stringify(coveredIds);
  const quoteEntry=await env.DB.prepare(`INSERT INTO entries (id,owner,parent,kind,name,content,created)
   SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (
    SELECT 1 FROM entries e, json_each(e.content,'$.coveredIds') covered
    WHERE e.parent=? AND e.owner=? AND e.kind='project_install' AND e.id<>?
    AND covered.value IN (SELECT value FROM json_each(?))
   )
   ON CONFLICT(id) DO UPDATE SET name=excluded.name,content=excluded.content
   WHERE entries.owner=excluded.owner AND entries.parent=excluded.parent AND entries.kind=excluded.kind
   RETURNING *`).bind(quoteId,owner,id,'project_install',name,JSON.stringify({cost,sell,coveredIds,plan}),new Date().toISOString(),id,owner,quoteId,selection).first();
  if(!quoteEntry)return out({error:'One or more selected items are already on another installation quote. Refresh and review the coverage.'},409);
  return out({ok:true,quoteId,quoteEntry});
 }
 if(action==='jobCategory'){
  const category=String(form.get('job_category')||'');if(!existing||existing.kind!=='folder'||existing.parent||!['quoting','awarded','completed'].includes(category))return out({error:'Choose a valid job section.'},400);
  await env.DB.batch([env.DB.prepare('UPDATE entries SET job_category=? WHERE id=? AND owner=?').bind(category,id,owner),...await categoryItemChanges(category)]);await cleanRemovedFiles();return out({ok:true});
 }
 if(action==='deleteStatus'){
  const name=String(form.get('name')||''),replacement=String(form.get('replacement')||'');
  const rows=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND kind IN ('status','status_removed') AND stage_scope IS ?").bind(owner,scope).all<any>();
  const active=statusesFor(rows.results,scope);if(!active.some(s=>s.name===name))return out({error:'Stage not found.'},404);
  if(active.length<2||replacement===name||!active.some(s=>s.name===replacement))return out({error:'Choose another active stage for these items.'},400);
  const stored=rows.results.find(s=>s.kind==='status'&&s.name===name);const source=stored?.content||name;
  const statements=[env.DB.prepare(("UPDATE entries SET stage=? WHERE owner=? AND kind='item' AND stage=?"+scopeSQL)).bind(replacement,owner,name,...scopedArgs)];
  if(defaultStatuses.some(s=>s.name===source)){
   if(stored)statements.push(env.DB.prepare("UPDATE entries SET kind='status_removed',content=? WHERE id=? AND owner=?").bind(source,stored.id,owner));
   else statements.push(env.DB.prepare("INSERT INTO entries (id,owner,kind,name,content,created,stage_scope) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),owner,'status_removed',name,source,new Date().toISOString(),scope));
  }else if(stored)statements.push(env.DB.prepare('DELETE FROM entries WHERE id=? AND owner=?').bind(stored.id,owner));
  await env.DB.batch(statements);return out({ok:true});
 }
 if(action==='boardMove'){
  const parent=String(form.get('parent')||''),stage=String(form.get('stage')||'');const ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!existing||existing.kind!=='item'||existing.parent!==parent||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length||!ids.includes(id))return out({error:'Invalid board move.'},400);
  const current=await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND parent=? AND kind='item'").bind(owner,parent).all<any>();const valid=new Set(current.results.map(i=>i.id));if(valid.size!==ids.length||ids.some(i=>!valid.has(i)))return out({error:'The item list changed. Refresh and try again.'},409);
  let root=await env.DB.prepare("SELECT * FROM entries WHERE id=? AND owner=? AND kind='folder'").bind(parent,owner).first<any>();let depth=0;while(root?.parent&&depth++<100)root=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(root.parent,owner).first<any>();if(!root||root.parent)return out({error:'Project not found.'},400);
  const group=root.job_category||'quoting';const stages=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND stage_scope=? AND kind IN ('status','status_removed')").bind(owner,group).all<any>();if(!statusesFor(stages.results,group).some(s=>s.name===stage))return out({error:'Choose an active stage for this job.'},400);
  await env.DB.batch([env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=? AND parent=?').bind(stage,id,owner,parent),...statusEvents(id,existing.stage,stage),...ids.map((itemID,index)=>env.DB.prepare('UPDATE entries SET order_position=? WHERE id=? AND owner=? AND parent=?').bind(index,itemID,owner,parent))]);return out({ok:true});
 }
 if(action==='fileSharedQuotes'){
  const parent=String(form.get('parent')||''),ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||existing?.kind!=='file'||existing.content!=='item-document:quote'||!existing.key?.includes('/shared/')||!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(i=>typeof i!=='string'))return out({error:'Refresh the shared quote.'},400);
  const result=await env.DB.prepare("UPDATE entries SET content='item-document:quote',order_position=NULL WHERE owner=? AND kind='file' AND key=? AND name=? AND COALESCE(content,'')='' AND id IN (SELECT value FROM json_each(?)) AND parent IN (SELECT id FROM entries WHERE owner=? AND kind='item' AND parent=?) AND EXISTS (SELECT 1 FROM entries WHERE id=? AND owner=? AND kind='item' AND parent=?)").bind(owner,existing.key,existing.name,JSON.stringify(ids),owner,parent,existing.parent,owner,parent).run();
  return out({ok:true,count:result.meta?.changes});
 }
 if(action==='reorderDocuments'){
  const parent=String(form.get('parent')||''),section=String(form.get('document_section')||'');
  const allowed=['item-document:quote','item-document:po','item-document:drawings','item-document:acknowledgments','project-document:drawings','project-document:specifications','project-document:schedule','project-document:quote',submittalSpecBookSection];
  const ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||!allowed.includes(section)||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Invalid document order.'},400);
  const parentRow=await env.DB.prepare("SELECT kind FROM entries WHERE id=? AND owner=?").bind(parent,owner).first<{kind:string}>();
  if(!parentRow||parentRow.kind!==(section.startsWith('item-document:')?'item':'folder'))return out({error:'Document section not found.'},400);
  const rows=await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND parent=? AND content=? AND kind IN ('file','link')").bind(owner,parent,section).all<{id:string}>();
  const valid=new Set(rows.results.map(r=>r.id));
  if(valid.size!==ids.length||ids.some(i=>!valid.has(i)))return out({error:'The document list changed. Refresh and try again.'},409);
  await env.DB.batch(ids.map((documentId,index)=>env.DB.prepare("UPDATE entries SET order_position=? WHERE id=? AND owner=? AND parent=? AND content=? AND kind IN ('file','link')").bind(index,documentId,owner,parent,section)));
  return out({ok:true});
 }
 if(action==='reorderProjects'){
  const category=String(form.get('job_category')||'');
  const ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!['quoting','awarded','completed'].includes(category)||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Invalid project order.'},400);
  const rows=await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND parent IS NULL AND kind='folder' AND COALESCE(job_category,'quoting')=?").bind(owner,category).all<{id:string}>();
  const valid=new Set(rows.results.map(r=>r.id));
  if(valid.size!==ids.length||ids.some(i=>!valid.has(i)))return out({error:'The project list changed. Refresh and try again.'},409);
  await env.DB.batch(ids.map((projectId,index)=>env.DB.prepare("UPDATE entries SET order_position=? WHERE id=? AND owner=? AND parent IS NULL AND kind='folder' AND COALESCE(job_category,'quoting')=?").bind(index,projectId,owner,category)));
  return out({ok:true});
 }
 if(action==='reorder'){
  const parent=String(form.get('parent')||'');const ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Invalid equipment order.'},400);
  const rows=await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND parent=? AND kind='item'").bind(owner,parent).all<{id:string}>();
  const valid=new Set(rows.results.map(r=>r.id));if(valid.size!==ids.length||ids.some(i=>!valid.has(i)))return out({error:'The item list changed. Refresh the project and try again.'},409);
  await env.DB.batch(ids.map((itemId,index)=>env.DB.prepare('UPDATE entries SET order_position=? WHERE id=? AND owner=? AND parent=?').bind(index,itemId,owner,parent)));
  return out({ok:true});
 }
 if(['bulkUpdate','bulkStatus','bulkNote','bulkPO','bulkQuote','bulkShipping','bulkDrawings','bulkDocument','metadata'].includes(action)){
  const ids=action==='metadata'?[id]:JSON.parse(String(form.get('ids')||'[]'));
  if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Select between 1 and 500 different items.'},400);
  const targets=await Promise.all(ids.map(i=>env.DB.prepare("SELECT * FROM entries WHERE id=? AND owner=? AND kind='item'").bind(i,owner).first()));
  if(targets.some(i=>!i)||(action!=='bulkStatus'&&targets.some(i=>i?.parent!==targets[0]?.parent)))return out({error:'Select equipment items in the same project folder.'},400);
  const statements:any[]=[];
  if(action==='bulkDocument'){
   const section=String(form.get('document_section')||'');if(!['','quote','po','drawings','acknowledgments'].includes(section))return out({error:'Choose Quote, PO, Drawings, Acknowledgments, or Files & folders.'},400);const content=section?'item-document:'+section:null;const drawingStatus=section==='drawings'?String(form.get('drawing_status')||'unsigned'):null;if(drawingStatus&&!['unsigned','revisions_needed','approved'].includes(drawingStatus))return out({error:'Choose a valid drawing status.'},400);
   const file=form.get('file');const url=String(form.get('url')||'').trim();
   let key:string|null=null,mime:string|null=null,size:number|null=null,name=String(form.get('name')||'').trim().slice(0,300);
   const kind=file instanceof File?'file':'link';
   if(kind==='file'){
    if(!(file instanceof File)||!file.size||file.size>25*1024*1024)return out({error:'Choose a file between 1 byte and 25 MB.'},400);
    name=file.name.slice(0,300);mime=file.type||'application/octet-stream';size=file.size;key=owner+'/shared/'+crypto.randomUUID();
    await env.BUCKET.put(key,file.stream(),{httpMetadata:{contentType:mime}});
   }else{
    try{if(new URL(url).protocol!=='https:'||!name)throw 0;}catch{return out({error:'Enter a document name and valid HTTPS link.'},400);}
   }
   for(const target of targets)statements.push(env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,url,key,mime,size,created,content,stage) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,target!.id,kind,name,kind==='link'?url:null,key,mime,size,new Date().toISOString(),content,drawingStatus));
   try{await env.DB.batch(statements);}catch(error){if(key)await env.BUCKET.delete(key);throw error;}
   return out({ok:true,count:targets.length});
  }else if(action==='bulkUpdate'){
   const fields=['stage','quote_number','po_number','shipping_destination','expected_receiving_date','shop_drawings','itemnumber','name','manufacturer','model','quantity','install_date'];
   const changes=fields.filter(field=>form.has(field));const content=String(form.get('content')||'').trim(),date=String(form.get('date')||'');
   if(!changes.length&&!content)return out({error:'Change a field or enter a note first.'},400);
   if(content&&(content.length>20000||!date||!validShipping('',date)))return out({error:'Enter a valid note and date.'},400);
   const values=Object.fromEntries(changes.map(field=>[field,String(form.get(field)||'').trim()]));
   if(form.has('name')&&!values.name||form.has('itemnumber')&&!values.itemnumber)return out({error:'Enter a category and item number.'},400);
   if(['name','manufacturer','model','itemnumber'].some(field=>(values[field]||'').length>300))return out({error:'Equipment names must be 300 characters or fewer.'},400);
   if(form.has('quantity')&&(!/^\d+$/.test(values.quantity)||!Number.isSafeInteger(Number(values.quantity))||Number(values.quantity)<1))return out({error:'Enter a positive whole quantity.'},400);
   if(form.has('install_date')&&!validShipping('',values.install_date))return out({error:'Enter a valid install date.'},400);
   if(form.has('install_date')){
    const quotes=await env.DB.prepare("SELECT content FROM entries WHERE owner=? AND kind='project_install'").bind(owner).all<any>();
    const covered=new Set<string>();
    for(const quote of quotes.results){try{const data=JSON.parse(quote.content);if(data.plan?.date)for(const id of data.coveredIds||[])covered.add(id);}catch{}}
    if(ids.some(id=>covered.has(id)))return out({error:'Some selected items use an install quote date. Update that date in Install or remove those items from the selection.'},400);
   }
   if((values.quote_number||'').length>100||(values.po_number||'').length>100)return out({error:'Numbers must be 100 characters or fewer.'},400);
   if(!validShipping(values.shipping_destination||'',values.expected_receiving_date||''))return out({error:'Choose a valid shipping destination and receiving date.'},400);
   if(form.has('shop_drawings')&&!['yes','no'].includes(values.shop_drawings))return out({error:'Choose Yes or No for shop drawings.'},400);
   if(form.has('stage')){
    let root=await env.DB.prepare("SELECT * FROM entries WHERE id=? AND owner=? AND kind='folder'").bind(targets[0]!.parent,owner).first<any>();let depth=0;
    while(root?.parent&&depth++<100)root=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(root.parent,owner).first<any>();
    if(!root||root.parent)return out({error:'Project not found.'},400);
    const group=root.job_category||'quoting',rows=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND stage_scope=? AND kind IN ('status','status_removed')").bind(owner,group).all<any>();
    if(!statusesFor(rows.results,group).some(s=>s.name===values.stage))return out({error:'Choose an active stage for this job.'},400);
   }
   for(const target of targets){
    if(form.has('stage'))statements.push(...statusEvents(String(target!.id),String(target!.stage||''),values.stage));
    if(changes.length)statements.push(env.DB.prepare('UPDATE entries SET '+changes.map(field=>field+'=?').join(',')+' WHERE id=? AND owner=?').bind(...changes.map(field=>values[field]||null),target!.id,owner));
    if(content)statements.push(env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,date,created) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,target!.id,'note','Shared item update',content,date,new Date().toISOString()));
   }
  }else if(action==='bulkNote'){
   const content=String(form.get('content')||'').trim(),date=String(form.get('date')||'');
   if(!content||content.length>20000||!/^\d{4}-\d{2}-\d{2}$/.test(date))return out({error:'Enter a note and date.'},400);
   for(const target of targets)statements.push(env.DB.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,date,created) VALUES (?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),owner,target!.id,'note','Shared item update',content,date,new Date().toISOString()));
  }else{
   const shipping=String(form.get('shipping_destination')||''),receiving=String(form.get('expected_receiving_date')||'');
   const installDate=String(form.get('install_date')||'');
   if(form.has('install_date')&&(action!=='metadata'||!validShipping('',installDate)))return out({error:'Choose a valid install date.'},400);
   if(!validShipping(shipping,receiving))return out({error:'Choose a valid shipping destination and receiving date.'},400);
   if(action==='bulkShipping'&&!form.has('shipping_destination')&&!form.has('expected_receiving_date'))return out({error:'Enter shipping details.'},400);
   const quote=String(form.get('quote_number')||'').trim();
   const po=String(form.get('po_number')||'').trim(),drawings=String(form.get('shop_drawings')||'');
   if(quote.length>100||po.length>100||form.has('shop_drawings')&&!['yes','no',''].includes(drawings))return out({error:'Enter a valid PO number or drawing requirement.'},400);
   const stage=String(form.get('stage')||'').trim();if(action==='bulkStatus'&&(!stage||stage.length>100))return out({error:'Choose a status.'},400);
   if(action==='bulkQuote'&&!form.has('quote_number'))return out({error:'Enter a quote number.'},400);
   if(action==='bulkPO'&&!form.has('po_number'))return out({error:'Enter a PO number.'},400);
   if(action==='bulkDrawings'&&!['yes','no'].includes(drawings))return out({error:'Choose Yes or No for shop drawings.'},400);
   for(const target of targets){
    if(action==='bulkStatus')statements.push(env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(stage,target!.id,owner),...statusEvents(String(target!.id),String(target!.stage||''),stage));
    if(form.has('shipping_destination'))statements.push(env.DB.prepare('UPDATE entries SET shipping_destination=? WHERE id=? AND owner=?').bind(shipping||null,target!.id,owner));
    if(form.has('install_date'))statements.push(env.DB.prepare('UPDATE entries SET install_date=? WHERE id=? AND owner=?').bind(installDate||null,target!.id,owner));
    if(form.has('expected_receiving_date'))statements.push(env.DB.prepare('UPDATE entries SET expected_receiving_date=? WHERE id=? AND owner=?').bind(receiving||null,target!.id,owner));
    if(form.has('quote_number'))statements.push(env.DB.prepare('UPDATE entries SET quote_number=? WHERE id=? AND owner=?').bind(quote||null,target!.id,owner));
    if(form.has('po_number'))statements.push(env.DB.prepare('UPDATE entries SET po_number=? WHERE id=? AND owner=?').bind(po||null,target!.id,owner));
    if(form.has('shop_drawings'))statements.push(env.DB.prepare('UPDATE entries SET shop_drawings=? WHERE id=? AND owner=?').bind(drawings||null,target!.id,owner));
   }
  }
  if(statements.length)await env.DB.batch(statements);return out({ok:true,count:targets.length});
 }
 if(action==='moveProjectPhoto'){
  const fromProject=existing?.content==='project-document:photos';
  if(existing?.kind!=='file'||(!fromProject&&existing.content!=='item-document:photos'))return out({error:'Choose a project or equipment photo.'},400);
  const source=await env.DB.prepare('SELECT parent,kind FROM entries WHERE id=? AND owner=?').bind(existing.parent,owner).first<{parent:string|null,kind:string}>();
  const project=fromProject?(source?.kind==='folder'&&!source.parent?existing.parent:null):source?.kind==='item'?source.parent:null;
  const destination=String(form.get('parent')||'');
  if(!project||destination===existing.parent)return out({error:'Choose another location in the same project.'},400);
  const section=destination===project?'project-document:photos':'item-document:photos';
  const moved=await env.DB.prepare(`UPDATE entries SET parent=?,content=?,order_position=NULL
   WHERE id=? AND owner=? AND parent=? AND kind='file' AND content=?
   AND EXISTS (SELECT 1 FROM entries job WHERE job.id=? AND job.owner=? AND job.kind='folder' AND job.parent IS NULL)
   AND EXISTS (SELECT 1 FROM entries target WHERE target.id=? AND target.owner=?
    AND (target.id=? OR (target.parent=? AND target.kind='item')))
   RETURNING id`).bind(destination,section,id,owner,existing.parent,existing.content,project,owner,destination,owner,project,project).first();
  if(!moved)return out({error:'Choose Project Photos or an equipment item in the same project.'},400);
  return out({ok:true});
 }
 if(action==='move'){
  if(!existing||existing.kind==='stage'||(existing.kind==='folder'&&!existing.parent))return out({error:'This item cannot be moved here.'},400);
  const parent=String(form.get('parent')||'');
  let target=await env.DB!.prepare("SELECT * FROM entries WHERE id=? AND owner=? AND kind IN ('folder','item')").bind(parent,owner).first<any>();if(!target)return out({error:'Folder not found.'},404);
  if(existing.kind==='data_plate'||photoSections.includes(existing.content||''))return out({error:'Use the photo gallery to move photos.'},400);
  let guard=0;while(target){if(target.id===id)return out({error:'A folder cannot be moved inside itself.'},400);if(!target.parent)break;target=await env.DB!.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(target.parent,owner).first<any>();if(++guard>100)return out({error:'Folder tree too deep.'},400);}
  await env.DB!.prepare('UPDATE entries SET parent=? WHERE id=? AND owner=?').bind(parent,id,owner).run();return out({ok:true});
 }
 if(action==='documentRevisionNote'){
  if(!existing||!['file','link'].includes(existing.kind))return out({error:'Document not found.'},404);
  const allowed=['item-document:quote','item-document:po','item-document:drawings','item-document:acknowledgments','project-document:quote','project-document:drawings','project-document:specifications','project-document:schedule',submittalSpecBookSection];
  if(!allowed.includes(existing.content||''))return out({error:'Choose a document in a document section.'},400);
  const container=await env.DB.prepare("SELECT kind FROM entries WHERE id=? AND owner=? AND kind IN ('folder','item')").bind(existing.parent,owner).first<any>();
  if(!container||container.kind!==(existing.content.startsWith('item-document:')?'item':'folder'))return out({error:'Document location not found.'},404);
  if(!form.has('revision_note')||String(form.get('revision_note')).length>2000)return out({error:'Enter a revision note of 2,000 characters or fewer.'},400);
  const note=String(form.get('revision_note')).trim();
  await env.DB.prepare('UPDATE entries SET revision_note=? WHERE id=? AND owner=?').bind(note||null,id,owner).run();return out({ok:true});
 }
 if(action==='submittalStatus'){
  if(!existing||!['file','link'].includes(existing.kind)||existing.content!==submittalSpecBookSection)return out({error:'Choose a Submittal Spec Book document.'},400);
  const project=await env.DB.prepare("SELECT id FROM entries WHERE id=? AND owner=? AND kind='folder' AND parent IS NULL").bind(existing.parent,owner).first();
  if(!project)return out({error:'Project not found.'},404);
  const status=String(form.get('stage')||'');
  if(!submittalReviewStatuses.some(([value])=>value===status))return out({error:'Choose a valid submittal status.'},400);
  await env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(status,id,owner).run();
  return out({ok:true});
 }
 if(action==='drawingStatus'){
  if(!existing||!['file','link'].includes(existing.kind)||existing.content!=='item-document:drawings')return out({error:'Choose an item drawing.'},400);
  const parentItem=await env.DB.prepare("SELECT id FROM entries WHERE id=? AND owner=? AND kind='item'").bind(existing.parent,owner).first();if(!parentItem)return out({error:'Item not found.'},404);
  const status=String(form.get('stage')||'');if(!['unsigned','revisions_needed','approved'].includes(status))return out({error:'Choose Unsigned, Revisions needed, or Approved.'},400);
  await env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(status,id,owner).run();return out({ok:true});
 }
 if(action==='status'){
  if(!existing||existing.kind!=='item')return out({error:'Item not found.'},404);
  const status=String(form.get('stage')||'Pending quote').slice(0,100);
  await env.DB.batch([env.DB.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(status,id,owner),...statusEvents(id,existing.stage,status)]);return out({ok:true});
 }
 if(action==='stage'||action==='done'){
  if(!existing)return out({error:'Item not found.'},404);
  let stage=String(form.get('stage')||'')||null;
  if(action==='stage'){
   if(existing.kind!=='folder'||existing.parent)return out({error:'Only projects have stages.'},400);
   if(stage&&!await env.DB!.prepare("SELECT id FROM entries WHERE id=? AND owner=? AND kind='stage'").bind(stage,owner).first())return out({error:'Stage not found.'},404);
  }else{if(existing.kind!=='task')return out({error:'Invalid task.'},400);stage=stage==='done'?'done':null;}
  await env.DB!.prepare('UPDATE entries SET stage=? WHERE id=? AND owner=?').bind(stage,id,owner).run();return out({ok:true});
 }
 if(action==='pricing'){
  if(!existing||existing.kind!=='item')return out({error:'Item not found.'},404);
  const type=String(form.get('type')||''),reason=String(form.get('reason')||'').trim(),reference=String(form.get('reference')||'').trim(),requestID=String(form.get('request_id')||'');
  if(!['pricing_update','change_order','absorbed'].includes(type)||reason.length>2000||reference.length>100||!/^[-a-zA-Z0-9]{10,100}$/.test(requestID))return out({error:'Choose a valid change type.'},400);
  const eventID='price:'+requestID;const previous=await env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(eventID,owner).first<any>();if(previous)return previous.parent===id&&previous.kind==='price_event'?out({ok:true}):out({error:'Change identifier conflict.'},409);
  let event:any={type,reason,reference};const before=pricingSnapshot(existing);
  try{if(type==='pricing_update'){
   const expected=JSON.parse(String(form.get('expected')||'null'));if(JSON.stringify(expected)!==JSON.stringify(before))return out({error:'Pricing changed. Refresh before saving.'},409);
   const after:any={};for(const field of pricingFields)after[field]=form.has(field)?moneyCents(String(form.get(field)||'')):before[field];
   if(form.has('post_award_discount'))after.post_award_cost_cents=discountedPostAward(after.unit_cost_cents,String(form.get('post_award_discount')||''));
   after.install_mode=String(form.get('install_mode')||before.install_mode||'manual');if(!['manual','percent'].includes(after.install_mode))throw Error();after.install_percent=after.install_mode==='percent'?(form.has('install_percent')?Number(form.get('install_percent')):before.install_percent):null;
   if(after.install_mode==='percent'){
    if(after.install_percent===null||form.has('install_percent')&&!String(form.get('install_percent')).trim())throw Error();
    if(before.install_mode!=='percent'||before.install_percent!==after.install_percent||before.unit_cost_cents!==after.unit_cost_cents||before.install_cost_cents===null){
     after.install_cost_cents=installationCost({...after,quantity:existing.quantity},after.install_percent);
    }else after.install_cost_cents=before.install_cost_cents;
   }
   after.pricing_mode=String(form.get('pricing_mode')||'manual');if(!['manual','markup'].includes(after.pricing_mode))throw Error();after.markup_percent=after.pricing_mode==='markup'?Number(form.get('markup_percent')):null;if(after.pricing_mode==='markup'){if(!String(form.get('markup_percent')||'').trim())throw Error();after.unit_price_cents=after.unit_cost_cents===null?null:before.unit_price_cents!==null&&form.get('recalculate_sell')!=='yes'&&before.pricing_mode==='markup'&&before.markup_percent===after.markup_percent?before.unit_price_cents:markedUpCents(after.unit_cost_cents,after.markup_percent);}

   if(form.get('preserve_import_sell')==='yes'&&(!form.has('quoted_total_cents')||after.quoted_total_cents===null))throw Error();
   if(form.get('preserve_import_sell')!=='yes'&&form.get('landed_markup')==='yes'&&after.pricing_mode==='markup'&&markupNeedsRecalculation(before,after,form.get('recalculate_sell')==='yes'))after.quoted_total_cents=landedSell({...after,quantity:existing.quantity},after.markup_percent);
   const treatment=String(form.get('treatment')||'')||'update';
   if(treatment==='initial'&&pricingFields.some(f=>before[f]!==null))return out({error:'Pricing already exists. Refresh before saving.'},400);
   if(!['initial','update','change_order','absorbed'].includes(treatment))return out({error:'Invalid pricing update.'},400);
   if(treatment==='absorbed'&&(after.unit_price_cents!==before.unit_price_cents||after.freight_charge_cents!==before.freight_charge_cents))return out({error:'Keep sell amounts unchanged for an absorbed cost.'},400);
   event={...event,before,after,treatment};
  }else{const amount=type==='absorbed'?0:moneyCents(String(form.get('amount')||''),true);const cost=moneyCents(String(form.get('cost')||''),true);if(amount===null||cost===null)return out({error:'Enter customer and cost amounts (zero is allowed).'},400);event={...event,amount_cents:amount,cost_cents:cost};}
  }catch{return out({error:'Enter valid amounts with at most two decimal places.'},400);}
  const content=JSON.stringify(event),created=new Date().toISOString();
  if(type==='pricing_update'){
   const where="id=? AND owner=? AND unit_price_cents IS ? AND unit_cost_cents IS ? AND freight_cost_cents IS ? AND freight_charge_cents IS ? AND post_award_cost_cents IS ? AND install_cost_cents IS ? AND quoted_total_cents IS ? AND COALESCE(pricing_mode,'manual')=? AND markup_percent IS ? AND COALESCE(install_mode,'manual')=? AND install_percent IS ?";const args=[id,owner,...pricingFields.map(f=>before[f]),before.pricing_mode,before.markup_percent,before.install_mode,before.install_percent];
   const results=await env.DB.batch([env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,created) SELECT ?,?,?,?,?,?,? FROM entries WHERE '+where).bind(eventID,owner,id,'price_event','Pricing update',content,created,...args),env.DB.prepare('UPDATE entries SET unit_price_cents=?,unit_cost_cents=?,freight_cost_cents=?,freight_charge_cents=?,post_award_cost_cents=?,install_cost_cents=?,quoted_total_cents=?,pricing_mode=?,markup_percent=?,install_mode=?,install_percent=? WHERE '+where).bind(...pricingFields.map(f=>event.after[f]),event.after.pricing_mode,event.after.markup_percent,event.after.install_mode,event.after.install_percent,...args)]);
   const changes=(results[1] as any).meta?.changes??(results[1] as any).changes;if(changes===0)return out({error:'Pricing changed. Refresh before saving.'},409);
  }else await env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?)').bind(eventID,owner,id,'price_event',type==='absorbed'?"Absorbed cost":"Change order",content,created).run();
  return out({ok:true});
 }
 if(action==='bulkPricing'){
  const parent=String(form.get('parent')||''),ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Select between 1 and 500 different item lines.'},400);
  const {results:targets}=await env.DB.prepare("SELECT * FROM entries WHERE owner=? AND parent=? AND kind='item' AND id IN (SELECT value FROM json_each(?))").bind(owner,parent,JSON.stringify(ids)).all<any>();
  if(targets.length!==ids.length)return out({error:'The selected items changed. Refresh and review your selection.'},409);
  const expected=JSON.parse(String(form.get('expected')||'null'));
  if(!expected||targets.some(i=>JSON.stringify(expected[i.id])!==JSON.stringify({...pricingSnapshot(i),quantity:i.quantity})))return out({error:'Pricing or quantities changed. Refresh before saving.'},409);
  const install=String(form.get('install_mode')||''),hasFreight=form.has('freight'),hasMarkup=form.has('markup'),hasDiscount=form.has('post_award_discount');
  if(!['','manual','percent'].includes(install)||(!install&&!hasFreight&&!hasMarkup&&!hasDiscount))return out({error:'Choose post-award discount, installation, freight or markup to apply.'},400);
  const statements:any[]=[];
  try{
   const freight=hasFreight?moneyCents(String(form.get('freight')||'')):null,flat=install==='manual'?moneyCents(String(form.get('install')||'')):null;
   const percent=(field:string)=>{const raw=String(form.get(field)||'').trim(),value=Number(raw);if(!raw||!Number.isFinite(value)||value<0||value>100000)throw Error('Enter a valid percentage.');return value;};
   const installPercent=install==='percent'?percent('install'):null,markup=hasMarkup?percent('markup'):null;
   if(hasFreight&&freight===null||install==='manual'&&flat===null)throw Error('Enter a flat amount.');
   const discount=hasDiscount?String(form.get('post_award_discount')??''):'';
   if(hasDiscount)discountedPostAward(0,discount);
   for(const item of targets){
    const applyDiscount=hasDiscount&&item.unit_cost_cents!=null;
    if(!applyDiscount&&!install&&!hasFreight&&!hasMarkup)continue;
    const before=pricingSnapshot(item),after={...before};
    if(applyDiscount)after.post_award_cost_cents=discountedPostAward(item.unit_cost_cents,discount);
    if(hasFreight)after.freight_cost_cents=freight;
    if(install){after.install_mode=install;after.install_percent=installPercent;after.install_cost_cents=install==='manual'?flat:installationCost({...item,...after},installPercent!);}
    if(hasMarkup){after.pricing_mode='markup';after.markup_percent=markup; after.unit_price_cents=item.unit_cost_cents==null?null:markedUpCents(item.unit_cost_cents,markup!);}
    if(markupNeedsRecalculation(before,after,hasMarkup))after.quoted_total_cents=landedSell({...item,...after},after.markup_percent);
    statements.push(env.DB.prepare('UPDATE entries SET post_award_cost_cents=?,freight_cost_cents=?,install_cost_cents=?,install_mode=?,install_percent=?,pricing_mode=?,markup_percent=?,unit_price_cents=?,quoted_total_cents=? WHERE id=? AND owner=? AND parent=?').bind(after.post_award_cost_cents,after.freight_cost_cents,after.install_cost_cents,after.install_mode,after.install_percent,after.pricing_mode,after.markup_percent,after.unit_price_cents,after.quoted_total_cents,item.id,owner,parent));
    statements.push(env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,item.id,'price_event','Bulk pricing update',JSON.stringify({type:'pricing_update',before,after,treatment:'update'}),new Date().toISOString()));
   }
  }catch(error:any){return out({error:error.message||'Enter valid pricing amounts.'},400);}
  if(!statements.length)return out({error:'None of the selected lines have a pre-award equipment net. Enter one to apply a post-award discount.'},400);
  await env.DB.batch(statements);return out({ok:true,count:statements.length/2});
 }
 if(action==='bulkDeleteItems'){
  const parent=String(form.get('parent')||''),ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(i=>typeof i!=='string')||new Set(ids).size!==ids.length)return out({error:'Select between 1 and 500 different item lines.'},400);
  const targets=await Promise.all(ids.map(i=>env.DB.prepare("SELECT id FROM entries WHERE id=? AND owner=? AND parent=? AND kind='item'").bind(i,owner,parent).first()));
  if(targets.some(i=>!i))return out({error:'The selected items changed. Refresh and review your selection.'},409);
  const tree="WITH RECURSIVE removed(id) AS (SELECT id FROM entries WHERE id=? AND owner=? AND parent=? AND kind='item' UNION SELECT e.id FROM entries e JOIN removed r ON e.parent=r.id WHERE e.owner=?)";
  for(const itemID of ids){const files=await env.DB.prepare(tree+" SELECT key FROM entries WHERE id IN (SELECT id FROM removed) AND owner=? AND key IS NOT NULL").bind(itemID,owner,parent,owner,owner).all<any>();for(const file of files.results)removedFileKeys.add(file.key);}
  await env.DB.batch(ids.map(itemID=>env.DB.prepare(tree+" DELETE FROM entries WHERE id IN (SELECT id FROM removed) AND owner=?").bind(itemID,owner,parent,owner,owner)));
  await cleanRemovedFiles();return out({ok:true,count:ids.length});
 }
 if(action==='bulkDeleteAttachments'){
  const parent=String(form.get('parent')||''),ids=JSON.parse(String(form.get('ids')||'[]'));
  if(!parent||!Array.isArray(ids)||!ids.length||ids.length>500||new Set(ids).size!==ids.length||ids.some(i=>typeof i!=='string'))return out({error:'Select between 1 and 500 notes or files.'},400);
  const itemIDs=JSON.parse(String(form.get('item_ids')||'[]'));if(!Array.isArray(itemIDs)||itemIDs.length>500||new Set(itemIDs).size!==itemIDs.length||itemIDs.some(i=>typeof i!=='string'))return out({error:'Invalid equipment selection.'},400);
  if(itemIDs.length){const itemRows=await Promise.all(itemIDs.map(i=>env.DB.prepare("SELECT id FROM entries WHERE id=? AND owner=? AND parent=? AND kind='item'").bind(i,owner,parent).first()));if(itemRows.some(i=>!i))return out({error:'Select equipment in the same project folder.'},409);}
  const targets=await Promise.all(ids.map(i=>env.DB.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(i,owner).first<any>()));
  if(targets.some(i=>!i||!(itemIDs.length?itemIDs.includes(i.parent):i.parent===parent)||!['note','file','link'].includes(i.kind)))return out({error:'Only notes and files in this open project or item can be removed. Refresh and review your selection.'},409);
  await env.DB.batch(targets.map(i=>env.DB.prepare('DELETE FROM entries WHERE id=? AND owner=? AND parent=?').bind(i.id,owner,i.parent)));
  for(const key of new Set(targets.map(i=>i.key).filter(Boolean))){try{if(!await env.DB.prepare('SELECT id FROM entries WHERE key=? LIMIT 1').bind(key).first())await env.BUCKET.delete(key);}catch{ /* Retain orphaned bytes if storage cleanup is unavailable. */ }}
  return out({ok:true,count:ids.length});
 }
 if(action==='delete'){
  if(!existing)return out({error:'Item not found.'},404);
  if(existing.kind==='stage'&&await env.DB!.prepare('SELECT id FROM entries WHERE stage=? AND owner=? LIMIT 1').bind(id,owner).first())return out({error:'Move projects out of this stage before removing it.'},409);
  if(existing.kind==='folder'&&form.get('delete_contents')==='yes'){
   const tree="WITH RECURSIVE removed(id) AS (SELECT id FROM entries WHERE id=? AND owner=? AND kind='folder' UNION SELECT e.id FROM entries e JOIN removed r ON e.parent=r.id WHERE e.owner=?)";
   const files=await env.DB.prepare(tree+" SELECT key FROM entries WHERE id IN (SELECT id FROM removed) AND owner=? AND key IS NOT NULL").bind(id,owner,owner,owner).all<any>();
   for(const file of files.results)removedFileKeys.add(file.key);
   await env.DB.batch([env.DB.prepare(tree+" DELETE FROM entries WHERE id IN (SELECT id FROM removed) AND owner=?").bind(id,owner,owner,owner)]);
   await cleanRemovedFiles();return out({ok:true});
  }
  const children=await env.DB!.prepare('SELECT id FROM entries WHERE parent=? AND owner=? LIMIT 1').bind(id,owner).first();if(children)return out({error:'Remove the contents before deleting this folder.'},409);
  if(existing.key&&!await env.DB.prepare('SELECT id FROM entries WHERE key=? AND id!=? LIMIT 1').bind(existing.key,id).first())await env.BUCKET!.delete(existing.key);
  await env.DB!.prepare('DELETE FROM entries WHERE id=? AND owner=?').bind(id,owner).run();return out({ok:true});
 }
 const category=String(form.get('job_category')||existing?.job_category||'quoting');if(!['quoting','awarded','completed'].includes(category))return out({error:'Invalid job section.'},400);
 if(action==='edit'&&form.has('import_match')){
  if(existing?.kind!=='item'||existing.parent!==form.get('parent')||existing.itemnumber!==form.get('import_match'))return out({error:'Item changed. Refresh and review the import.'},409);
  for(const key of ['name','manufacturer','model','quantity','quote_number','po_number','shipping_destination','expected_receiving_date','shop_drawings']){
   if(!String(form.get(key)??'').trim())form.set(key,String(existing[key]??''));
  }
  for(const key of ['itemnumber','content','color','date'])form.set(key,String(existing[key]??''));
 }
 const rawQuantity=String(form.get('quantity')||'').trim();const quantity=rawQuantity===''?null:Number(rawQuantity);
 if(quantity!==null&&(!Number.isFinite(quantity)||quantity<0))return out({error:'Quantity must be a nonnegative number.'},400);
 const shipping=form.has('shipping_destination')?String(form.get('shipping_destination')||''):existing?.shipping_destination||'';const receiving=form.has('expected_receiving_date')?String(form.get('expected_receiving_date')||''):existing?.expected_receiving_date||'';
 if(!validShipping(shipping,receiving))return out({error:'Choose a valid shipping destination and receiving date.'},400);
 const quoteNumber=form.has('quote_number')?String(form.get('quote_number')||'').trim():existing?.quote_number||null;
 const poNumber=form.has('po_number')?String(form.get('po_number')||'').trim():existing?.po_number||null;
 const shopDrawings=form.has('shop_drawings')?String(form.get('shop_drawings')||''):existing?.shop_drawings||null;
 if((quoteNumber?.length||0)>100||(poNumber?.length||0)>100||shopDrawings&&!['yes','no'].includes(shopDrawings))return out({error:'Invalid quote/PO number or shop drawing requirement.'},400);
 const name=String(form.get('name')||'').trim().slice(0,300);const content=String(form.get('content')||'').trim().slice(0,20000);const date=String(form.get('date')||'');
 const itemnumber=String(form.get('itemnumber')||'').trim().slice(0,50),manufacturer=String(form.get('manufacturer')||'').trim().slice(0,200),model=String(form.get('model')||'').trim().slice(0,200),color=String(form.get('color')||'#607d8b');
 if(!/^#[0-9a-fA-F]{6}$/.test(color))return out({error:'Choose a valid color.'},400);
 if(action==='edit'){
  if(!existing)return out({error:'Item not found.'},404);
  if(!name)return out({error:'Enter a name or note.'},400);
  if(existing.kind==='data_plate'||!photoSections.includes(existing.content||'')&&photoSections.includes(content))return out({error:'Use the equipment photo and data plate controls.'},400);
  if(existing.kind==='file'&&photoSections.includes(existing.content||'')){
   await env.DB.prepare("UPDATE entries SET name=? WHERE id=? AND owner=? AND kind='file'").bind(name,id,owner).run();
   return out({ok:true});
  }
  if(existing.kind==='status'&&await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND kind='status' AND lower(name)=lower(?) AND id!=? AND stage_scope IS ?").bind(owner,name,id,scope).first())return out({error:'A stage with this name already exists.'},409);
  if(existing.kind==='item'){
   if(!itemnumber)return out({error:'Enter an item number.'},400);
  }
  const update=env.DB!.prepare('UPDATE entries SET name=?,content=?,date=?,itemnumber=?,manufacturer=?,model=?,quantity=?,color=?,po_number=?,quote_number=?,shipping_destination=?,expected_receiving_date=?,shop_drawings=?,job_category=? WHERE id=? AND owner=?').bind(name,content,date,itemnumber||null,manufacturer||null,model||null,quantity,color,poNumber||null,quoteNumber||null,shipping||null,receiving||null,shopDrawings||null,existing.kind==='folder'&&!existing.parent?category:null,id,owner);
  if(existing.kind==='status'&&existing.name!==name)await env.DB.batch([update,env.DB.prepare(("UPDATE entries SET stage=? WHERE owner=? AND kind='item' AND stage=?"+scopeSQL)).bind(name,owner,existing.name,...scopedArgs)]);else if(existing.kind==='folder'&&!existing.parent)await env.DB.batch([update,...await categoryItemChanges(category)]);else if(existing.kind==='item'&&quantity!==existing.quantity&&(existing.install_mode==='percent'||existing.pricing_mode==='markup'&&existing.quoted_total_cents!=null)){
   const after=pricingSnapshot(pricingAfterQuantity(existing,quantity));
   await env.DB.batch([update,env.DB.prepare('UPDATE entries SET install_cost_cents=?,quoted_total_cents=? WHERE id=? AND owner=?').bind(after.install_cost_cents,after.quoted_total_cents,id,owner),env.DB.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,id,'price_event','Quantity pricing update',JSON.stringify({type:'pricing_update',before:pricingSnapshot(existing),after}),new Date().toISOString())]);
  }else await update.run();await cleanRemovedFiles();return out({ok:true});
 }
 if(existing)return out({ok:true});
 const parent=String(form.get('parent')||'')||null;const kind=String(form.get('kind')||'folder');
 const itemPhoto=content==='item-document:photos';
 const projectPhoto=content==='project-document:photos';
 const dataPlatePhoto=content==='item-document:data-plate';
 const photoUpload=itemPhoto||projectPhoto;
 if(parent){const folder=await env.DB!.prepare("SELECT id,kind,parent FROM entries WHERE id=? AND owner=? AND kind IN ('folder','item')").bind(parent,owner).first();if(!folder)return out({error:'Folder not found.'},404);if((itemPhoto||dataPlatePhoto)&&folder.kind!=='item')return out({error:'Open an equipment item to add a photo.'},400);if(projectPhoto&&(folder.kind!=='folder'||folder.parent))return out({error:'Open the project to add a project photo.'},400);}
 if(photoUpload&&(kind!=='file'||!name))return out({error:'Enter a photo label and choose an image.'},400);
 if(!['folder','link','note','file','task','stage','item','status'].includes(kind))return out({error:'Invalid item type.'},400);
 if(!['folder','stage','status'].includes(kind)&&!parent)return out({error:'Open a project folder first.'},400);
 if(kind==='item'){
  if(!itemnumber)return out({error:'Enter an item number.'},400);
 }
 if(kind==='status'&&await env.DB.prepare("SELECT id FROM entries WHERE owner=? AND kind='status' AND stage_scope IS ? AND (lower(name)=lower(?) OR (?!='' AND content=?))").bind(owner,scope,name,content,content).first())return out({error:'This stage already exists. Select it to edit it.'},409);
 if(dataPlatePhoto&&kind!=='file')return out({error:'Choose an image file.'},400);
 let url=String(form.get('url')||'').trim();let key=null;let mime=null;let size=null;let title=name;
 if(kind==='link'){try{if(new URL(url).protocol!=='https:')throw 0;}catch{return out({error:'Enter a valid HTTPS document link.'},400);}}
 if(kind==='note'&&(!title||!content||!/^\d{4}-\d{2}-\d{2}$/.test(date)))return out({error:'Enter note text and a valid date.'},400);
 if(kind==='file'||kind==='note'&&form.get('file') instanceof File){
  const file=form.get('file');if(!(file instanceof File))return out({error:'Choose a file.'},400);if(file.size>25*1024*1024)return out({error:'Files can be up to 25 MB. Use a Drive link for larger files.'},400);
  if(kind==='note'&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>10*1024*1024))return out({error:'Choose a PNG, JPEG or WebP screenshot up to 10 MB.'},400);
  if((photoUpload||dataPlatePhoto)&&(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size))return out({error:'Choose a JPEG, PNG, or WebP photo.'},400);
  if(kind==='file'&&!photoUpload)title=file.name.slice(0,300);mime=file.type||'application/octet-stream';size=file.size;key=owner+'/'+(itemPhoto||dataPlatePhoto?'equipment-photos/'+crypto.randomUUID():id);await env.BUCKET!.put(key,file.stream(),{httpMetadata:{contentType:mime}});
 }
 if(!title || (kind==='note'&&!content))return out({error:'Enter the required fields.'},400);
 if(kind==='note'&&!/^\d{4}-\d{2}-\d{2}$/.test(date))return out({error:'Choose a date.'},400);
 const revisionNote=['file','link'].includes(kind)?String(form.get('revision_note')||'').trim():'';if(revisionNote.length>2000)return out({error:'Revision note must be 2,000 characters or fewer.'},400);
 const insert=env.DB!.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,url,key,mime,size,date,stage,itemnumber,manufacturer,model,quantity,color,created,po_number,quote_number,shipping_destination,expected_receiving_date,shop_drawings,job_category,stage_scope,revision_note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,owner,parent,kind,title,content,url||null,key,mime,size,date||null,kind==='item'?String(form.get('stage')||'Pending quote'):null,itemnumber||null,manufacturer||null,model||null,quantity,color,new Date().toISOString(),poNumber||null,quoteNumber||null,shipping||null,receiving||null,shopDrawings||null,kind==='folder'&&!parent?category:null,kind==='status'?scope:null,revisionNote||null);
 if(kind==='status'&&content&&content!==title)await env.DB.batch([insert,env.DB.prepare(("UPDATE entries SET stage=? WHERE owner=? AND kind='item' AND stage=?"+scopeSQL)).bind(title,owner,content,...scopedArgs)]);else {try{await insert.run();}catch(error){if(key)await env.BUCKET.delete(key);throw error;}}return out({ok:true});
 }catch{return out({error:'Could not save. Please try again.'},500);}
}



export async function pmFile(req:Request,env:PMEnv){const owner='premier-workspace';if(!owner)return new Response('Sign in required',{status:401});const id=new URL(req.url).searchParams.get('id');const row=await env.DB!.prepare('SELECT * FROM entries WHERE id=? AND owner=?').bind(id,owner).first<any>();if(!row?.key)return new Response('Not found',{status:404});const file=await env.BUCKET!.get(row.key);if(!file)return new Response('Not found',{status:404});const {filename,type}=downloadDetails(row.name,row.mime||file.httpMetadata?.contentType);const inline=new URL(req.url).searchParams.get('download')!=='1'&&['application/pdf','image/png','image/jpeg','image/webp'].includes(type);return new Response(file.body,{headers:{'Content-Type':type,'Content-Disposition':downloadDisposition(filename,inline),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}

