import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';import test from 'node:test';import {DatabaseSync} from 'node:sqlite';
const database=new DatabaseSync(':memory:');for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())database.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){return {bind(...args){return {first:async()=>database.prepare(sql).get(...args)||null,all:async()=>({results:database.prepare(sql).all(...args)}),run:async()=>database.prepare(sql).run(...args),sql,args};},first:async()=>database.prepare(sql).get()||null,sql,args:[]}},async batch(statements){database.exec('BEGIN');try{const result=statements.map(s=>database.prepare(s.sql).run(...s.args));database.exec('COMMIT');return result;}catch(e){database.exec('ROLLBACK');throw e;}}};
const downloadAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/file-download.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:downloadAPI});
const pricingAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/pricing.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:pricingAPI,Intl});
const scheduleAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/schedule.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:scheduleAPI});
const stageAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/stages.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:stageAPI});const API={};const blobs=new Map();const env={DB,BUCKET:{put:async(key,stream)=>blobs.set(key,await new Response(stream).arrayBuffer()),get:async key=>blobs.has(key)?{body:blobs.get(key)}:null,delete:async key=>blobs.delete(key)}};const transfer=[{id:'fixture-job',kind:'folder',name:'Fixture project',created:'2026-01-01'},...Array.from({length:5},(_,i)=>({id:'fixture-item-'+i,parent:'fixture-job',kind:'item',name:'Fixture equipment '+i,itemnumber:String(i+1),stage:'Quoted',created:'2026-01-01'}))];
const documentAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/documents.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:documentAPI});
const planAPI={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/install-plan.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:planAPI});
vm.runInNewContext(ts.transpileModule(fs.readFileSync('worker/pm-api.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports:API,require:n=>n==='../lib/install-plan'?planAPI:n==='../lib/documents'?documentAPI:n==='../lib/file-download'?downloadAPI:n==='../lib/stages'?stageAPI:n==='../lib/pricing'?pricingAPI:n==='../lib/schedule'?scheduleAPI:transfer,Response,Request,FormData,File,crypto,URL});
const parent=transfer.find(r=>r.kind==='folder').id;const ids=transfer.filter(r=>r.kind==='item').slice(0,5).map(r=>r.id);
test('bulk line deletion validates every target, removes descendants and preserves shared files',async()=>{
 for(const id of ['delete-job','other-delete-job'])await post({id,kind:'folder',name:'Deletion fixture'});
 for(const [id,p] of [['delete-a','delete-job'],['delete-b','delete-job'],['delete-keep','delete-job'],['delete-other','other-delete-job']])await post({id,parent:p,kind:'item',name:'Equipment',itemnumber:'1'});
 await post({id:'delete-note',parent:'delete-a',kind:'note',name:'Note',content:'Fixture',date:'2026-10-18'});
 await post({id:'delete-file',parent:'delete-b',kind:'file',file:new File(['bytes'],'fixture.pdf')});
 const key=database.prepare('SELECT key FROM entries WHERE id=?').get('delete-file').key;
 await post({id:'delete-shared',parent:'delete-keep',kind:'link',name:'Retained',url:'https://example.com'});
 database.prepare('UPDATE entries SET key=? WHERE id=?').run(key,'delete-shared');
 for(const selection of [[],['delete-a','delete-a'],['delete-a','missing'],['delete-a','delete-other'],['delete-a','delete-note'],['delete-a','delete-job']]){
  assert.notEqual((await post({action:'bulkDeleteItems',parent:'delete-job',ids:JSON.stringify(selection)})).status,200);
  assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get('delete-a'));
 }
 assert.equal((await post({action:'bulkDeleteItems',parent:'delete-job',ids:JSON.stringify(['delete-a','delete-b'])},'https://attacker.test')).status,403);
 assert.equal((await post({action:'bulkDeleteItems',parent:'delete-job',ids:JSON.stringify(['delete-a','delete-b'])})).status,200);
 for(const id of ['delete-a','delete-b','delete-note','delete-file'])assert.equal(database.prepare('SELECT id FROM entries WHERE id=?').get(id),undefined);
 assert.ok(blobs.has(key));for(const id of ['delete-job','delete-keep','delete-other'])assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get(id));
 assert.equal((await post({action:'bulkDeleteItems',parent:'delete-job',ids:JSON.stringify(['delete-keep'])})).status,200);assert.ok(!blobs.has(key));
 database.prepare("DELETE FROM entries WHERE id IN ('delete-job','other-delete-job','delete-other')").run();
});
async function post(v,origin='https://combined.test'){const body=new FormData();if(v.kind==='status'||v.action==='deleteStatus')v={stage_scope:parent,...v};for(const [k,value]of Object.entries(v))body.set(k,value instanceof File?value:String(value));const r=await API.pmPost(new Request('https://combined.test/api/pm/entries',{method:'POST',headers:{origin},body}),env);return {status:r.status,body:await r.json()};}
test('labeled photos stay on the equipment item and marked-up copies use their own storage',async()=>{
 const content='item-document:photos';
 const original=new File(['original image'],'camera.jpg',{type:'image/jpeg'});
 const marked=new File(['marked image'],'markup.jpg',{type:'image/jpeg'});
 const job='photo-job';
 const item='photo-equipment';
 await post({id:job,kind:'folder',name:'Photo fixture'});
 await post({id:item,kind:'item',parent:job,name:'Equipment',itemnumber:'1'});
 const photo={kind:'file',parent:item,content,name:'Delivered · left side',file:original};
 assert.equal((await post({...photo,id:'item-photo',parent:job})).status,400);
 assert.equal((await post({...photo,id:'item-photo',name:''})).status,400);
 assert.equal((await post({...photo,id:'item-photo',file:new File(['pdf'],'quote.pdf',{type:'application/pdf'})})).status,400);
 assert.equal((await post({...photo,id:'item-photo'})).status,200);
 assert.equal((await post({...photo,id:'item-photo-copy',name:'Delivered · marked up',file:marked})).status,200);
 assert.equal((await post({id:'item-photo',action:'edit',name:'Delivered · receiving dock'})).status,200);
 const row=database.prepare('SELECT * FROM entries WHERE id=?').get('item-photo');
 assert.equal(row.name,'Delivered · receiving dock');
 assert.equal(row.parent,item);
 assert.equal(row.content,content);
 for(const [id,bytes] of [['item-photo','original image'],['item-photo-copy','marked image']]){
  const response=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+id),env);
  assert.equal(response.headers.get('Content-Type'),'image/jpeg');
  assert.match(response.headers.get('Content-Disposition'),/^inline/);
  assert.equal(await response.text(),bytes);
  await post({id,action:'delete'});
 }
 await post({id:job,action:'delete',delete_contents:'yes'});
});
test('data plate details update only the equipment model and preserve serials and pictures independently',async()=>{
 const job='plate-job', item='plate-equipment', picture='plate-picture';
 const content='item-document:data-plate';
 const read=id=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 assert.equal((await post({id:job,kind:'folder',name:'Plate fixture'})).status,200);
 assert.equal((await post({id:item,kind:'item',parent:job,name:'Oven',itemnumber:'1',model:'Original',quantity:3})).status,200);
 const before=read(item);
 assert.equal((await post({id:job,action:'saveDataPlate',model:'Wrong',serial:'Wrong'})).status,404);
 assert.equal((await post({id:item,action:'saveDataPlate',model:'x'.repeat(201),serial:'SN-001'})).status,400);
 assert.deepEqual(read(item),before);
 assert.equal((await post({id:item,action:'saveDataPlate',model:' New model ',serial:'  SN-001  '})).status,200);
 assert.deepEqual({...read(item)},{...before,model:'New model'});
 assert.equal(read('data-plate:'+item).content,'SN-001');
 const upload={id:picture,kind:'file',parent:item,content,file:new File(['plate image'],'plate.png',{type:'image/png'})};
 assert.equal((await post({...upload,parent:job})).status,400);
 assert.equal((await post({...upload,file:new File([],'empty.png',{type:'image/png'})})).status,400);
 assert.equal((await post(upload)).status,200);
 const key=read(picture).key;
 assert.equal((await post({id:item,action:'saveDataPlate',model:'New model',serial:''})).status,200);
 assert.equal(read('data-plate:'+item).content,'');
 const response=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+picture),env);
 assert.equal(response.headers.get('Content-Type'),'image/png');
 assert.equal(await response.text(),'plate image');
 assert.equal((await post({id:job,action:'delete',delete_contents:'yes'})).status,200);
 assert.equal(read('data-plate:'+item),undefined);
 assert.equal(read(picture),undefined);
 assert.equal(blobs.has(key),false);
});
test('project photos stay at the project level and preserve photo labels',async()=>{
 const job='project-photo-job', item='project-photo-item', folder='project-photo-folder';
 await post({id:job,kind:'folder',name:'Photo fixture'});
 await post({id:item,kind:'item',parent:job,name:'Equipment',itemnumber:'1'});
 await post({id:folder,kind:'folder',parent:job,name:'Nested folder'});
 const photo={id:'project-photo',kind:'file',parent:job,content:'project-document:photos',name:'Receiving dock',file:new File(['photo'],'camera.jpg',{type:'image/jpeg'})};
 for(const invalidParent of [item,folder])assert.equal((await post({...photo,parent:invalidParent})).status,400);
 assert.equal((await post({...photo,file:new File(['pdf'],'spec.pdf',{type:'application/pdf'})})).status,400);
 assert.equal((await post(photo)).status,200);
 assert.equal((await post({...photo,id:'project-photo-copy',name:'Receiving dock (marked up)'})).status,200);
 for(const id of ['project-photo','project-photo-copy']){
  const row=database.prepare('SELECT parent,content,name FROM entries WHERE id=?').get(id);
  assert.equal(row.parent,job);
  assert.equal(row.content,photo.content);
  assert.ok(row.name.startsWith(photo.name));
 }
 await post({id:job,action:'delete',delete_contents:'yes'});
});
test('moving a marked-up photo between project and item galleries preserves its label and bytes',async()=>{
 const job='photo-move-job', other='photo-move-other';
 for(const id of [job,other])await post({id,kind:'folder',name:'Move photo fixture'});
 for(const [id,parent] of [['photo-move-item',job],['photo-move-second-item',job],['photo-move-wrong-item',other]])await post({id,parent,kind:'item',name:'Equipment',itemnumber:'1'});
 const photo={id:'marked-project-photo',parent:job,kind:'file',content:'project-document:photos',name:'Loading dock (marked up)',file:new File(['markup bytes'],'photo.jpg',{type:'image/jpeg'})};
 assert.equal((await post(photo)).status,200);
 const read=()=>database.prepare('SELECT parent,content,name,key FROM entries WHERE id=?').get(photo.id);
 const before=read();
 const move={id:photo.id,action:'moveProjectPhoto'};
 for(const invalid of [job,'photo-move-wrong-item'])assert.equal((await post({...move,parent:invalid})).status,400);
 assert.deepEqual(read(),before);
 assert.equal((await post({...move,parent:'photo-move-item'})).status,200);
 assert.deepEqual({...read()},{...before,parent:'photo-move-item',content:'item-document:photos'});
 assert.equal((await post({...move,parent:'photo-move-wrong-item'})).status,400);
 assert.equal((await post({...move,parent:'photo-move-second-item'})).status,200);
 assert.deepEqual({...read()},{...before,parent:'photo-move-second-item',content:'item-document:photos'});
 assert.equal((await post({...move,parent:job})).status,200);
 assert.deepEqual(read(),before);
 const response=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+photo.id),env);
 assert.equal(await response.text(),'markup bytes');
 for(const id of [job,other])await post({id,action:'delete',delete_contents:'yes'});
});
test('renamed PDFs download with PDF type and extension while retaining original bytes',async()=>{
 await post({id:'download-job',kind:'folder',name:'Download fixture'});
 const payload='%PDF-1.7\noriginal quote bytes';
 await post({id:'download-quote',kind:'file',parent:'download-job',file:new File([payload],'factory.pdf',{type:'application/pdf'})});
 await post({id:'download-quote',action:'edit',kind:'file',parent:'download-job',name:'Quote 59354 Rev3'});
 for(const suffix of ['', '&download=1']){
  const r=await API.pmFile(new Request('https://combined.test/api/pm/file?id=download-quote'+suffix),env);
  assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'application/pdf');
  assert.match(r.headers.get('Content-Disposition'),suffix?/^attachment/:/^inline/);
  assert.ok(r.headers.get('Content-Disposition').includes('filename="Quote 59354 Rev3.pdf"'));
  assert.equal(await r.text(),payload);
 }
 database.prepare('UPDATE entries SET name=?,mime=? WHERE id=?').run('Vendor’s quote.pdf','application/octet-stream','download-quote');
 const generic=await API.pmFile(new Request('https://combined.test/api/pm/file?id=download-quote&download=1'),env);
 assert.equal(generic.headers.get('Content-Type'),'application/pdf');assert.match(generic.headers.get('Content-Disposition'),/filename\*=UTF-8''Vendor%E2%80%99s%20quote.pdf/);assert.equal(await generic.text(),payload);
 assert.equal(downloadAPI.downloadDetails('Drawing.PDF','application/pdf').filename,'Drawing.PDF');
 assert.equal(downloadAPI.downloadDetails('Specs','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').filename,'Specs.xlsx');
 assert.equal(downloadAPI.downloadDetails('unknown.bin',null).type,'application/octet-stream');
 await post({action:'delete',id:'download-quote'});database.prepare('DELETE FROM entries WHERE id=?').run('download-job');
});
test('email screenshot note retains text and image through edit and cleans bytes on removal',async()=>{
 await post({id:'email-job',kind:'folder',name:'Email fixture'});
 const file=new File(['image fixture'],'email.png',{type:'image/png'});
 const values={id:'email-note',parent:'email-job',kind:'note',name:'Project update',content:'Required power and amperage for each unit',date:'2026-10-19',file};
 assert.equal((await post({...values,content:''})).status,400);assert.equal(blobs.has('premier-workspace/email-note'),false);
 assert.equal((await post({...values,file:new File(['bad'],'email.svg',{type:'image/svg+xml'})})).status,400);
 assert.equal((await post(values)).status,200);
 const row=database.prepare('SELECT * FROM entries WHERE id=?').get(values.id);assert.equal(row.kind,'note');assert.equal(row.mime,'image/png');assert.equal(row.content,values.content);assert.ok(blobs.has(row.key));
 const response=await API.pmFile(new Request('https://combined.test/api/pm/file?id=email-note'),env);assert.equal(response.headers.get('Content-Type'),'image/png');assert.match(response.headers.get('Content-Disposition'),/^inline/);
 assert.equal((await post({...values,action:'edit',content:'Reviewed email text',file:undefined})).status,200);assert.equal(database.prepare('SELECT key FROM entries WHERE id=?').get(values.id).key,row.key);
 assert.equal((await post({action:'delete',id:values.id})).status,200);assert.equal(blobs.has(row.key),false);await post({action:'delete',id:'email-job'});
});
test('migration imports source records once and preserves deletion',async()=>{await API.initializePM(env);assert.equal(database.prepare('SELECT count(*) AS n FROM entries').get().n,transfer.length);await API.initializePM(env);assert.equal(database.prepare('SELECT count(*) AS n FROM entries').get().n,transfer.length);});
test('awarded imported specification note updates once and preserves other notes',async()=>{
 await post({kind:'folder',id:'awarded-import-job',name:'Import fixture',job_category:'awarded'});
 await post({kind:'item',id:'awarded-import-item',parent:'awarded-import-job',name:'Counter',itemnumber:'23/24'});
 await post({kind:'note',id:'manual-import-note',parent:'awarded-import-item',name:'Manual note',content:'Keep me',date:'2026-10-18'});
 assert.equal((await post({action:'awardedImportDetails',id:'awarded-import-item',content:'Specification and accessories'})).status,200);
 assert.equal((await post({action:'awardedImportDetails',id:'awarded-import-item',content:'Updated specification and accessories'})).status,200);
 const note=database.prepare('SELECT * FROM entries WHERE id=?').get('awarded-import-details:awarded-import-item');assert.equal(note.kind,'note');assert.equal(note.content,'Updated specification and accessories');
 assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent=? AND kind='note'").get('awarded-import-item').n,2);assert.equal(database.prepare('SELECT content FROM entries WHERE id=?').get('manual-import-note').content,'Keep me');
 await post({kind:'folder',id:'quoted-import-job',name:'Quoted import fixture',job_category:'quoting'});
 await post({kind:'item',id:'quoted-import-item',parent:'quoted-import-job',name:'Range',itemnumber:'23/24'});
 assert.equal((await post({action:'awardedImportDetails',id:'quoted-import-item',content:'Quoted specification with accessories'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'quoted-import-job',job_category:'awarded'})).status,200);
 assert.equal(database.prepare('SELECT content FROM entries WHERE id=?').get('awarded-import-details:quoted-import-item').content,'Quoted specification with accessories');
 assert.equal((await post({action:'awardedImportDetails',id:'quoted-import-item',content:'Awarded specification with accessories'})).status,200);
 assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent=? AND kind='note'").get('quoted-import-item').n,1);
 database.prepare("DELETE FROM entries WHERE parent='quoted-import-item' OR parent='quoted-import-job' OR id='quoted-import-job'").run();
 assert.equal((await post({action:'awardedImportDetails',id:'awarded-import-item',content:'x'.repeat(20001)})).status,400);
 database.prepare("DELETE FROM entries WHERE parent='awarded-import-item' OR parent='awarded-import-job' OR id='awarded-import-job'").run();
});
test('screenshot schedule imports quoted-only rows atomically without pricing and retries do not duplicate',async()=>{
 await post({kind:'folder',id:'schedule-quote-job',name:'Screenshot fixture',job_category:'quoting'});
 const rows=[{itemnumber:'001',name:'Counter',quantity:2,manufacturer:'Maker',model:'CUSTOM',details:'Printed specification',warning:''},{itemnumber:'001',name:'Another counter',quantity:null,manufacturer:'',model:'',details:'',warning:'Check quantity'}],identifiers=['screenshot-item-one','screenshot-item-two'];
 const values={action:'importSchedule',parent:'schedule-quote-job',rows:JSON.stringify(rows),ids:JSON.stringify(identifiers)};
 assert.equal((await post({...values,rows:JSON.stringify([rows[0],{...rows[1],quantity:-1}])})).status,400);assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent='schedule-quote-job'").get().n,0);
 assert.equal((await post(values)).status,200);assert.equal((await post(values)).status,200);
 assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent='schedule-quote-job' AND kind='item'").get().n,2);assert.equal(database.prepare("SELECT unit_cost_cents FROM entries WHERE id='screenshot-item-one'").get().unit_cost_cents,null);
 assert.equal(database.prepare("SELECT content FROM entries WHERE id='awarded-import-details:screenshot-item-one'").get().content,'Printed specification');
 await post({action:'jobCategory',id:'schedule-quote-job',job_category:'awarded'});assert.equal((await post({...values,ids:JSON.stringify(['different-item-one','different-item-two'])})).status,400);
 database.prepare("DELETE FROM entries WHERE parent IN ('screenshot-item-one','screenshot-item-two','schedule-quote-job') OR id='schedule-quote-job'").run();
});
test('bulk pricing applies per-line percentages and flat amounts with validation and history',async()=>{
 await post({kind:'folder',id:'bulk-price-job',name:'Pricing fixture'});
 for(const [id,qty,pre,after] of [['bp-a',2,100000,80000],['bp-b',3,20000,null],['bp-c',1,null,null]]){
  await post({kind:'item',id,parent:'bulk-price-job',name:'Equipment',itemnumber:id,quantity:qty});database.prepare('UPDATE entries SET unit_cost_cents=?,post_award_cost_cents=? WHERE id=?').run(pre,after,id);
 }
 const read=id=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 const apply=async(selection,changes,expected)=>post({action:'bulkPricing',parent:'bulk-price-job',ids:JSON.stringify(selection),expected:JSON.stringify(expected||Object.fromEntries(selection.map(id=>[id,{...pricingAPI.pricingSnapshot(read(id)),quantity:read(id).quantity}]))),...changes});
 assert.equal((await apply(['bp-a','bp-b'],{install_mode:'percent',install:'3',freight:'100',markup:'10'})).status,200);
 assert.equal(read('bp-a').install_cost_cents,4800);assert.equal(read('bp-b').install_cost_cents,1800);
 assert.equal(read('bp-a').quoted_total_cents,236280);assert.equal(read('bp-b').quoted_total_cents,78980);
 assert.equal(read('bp-c').freight_cost_cents,null);
 const saved=JSON.stringify(read('bp-a'));
 assert.equal((await apply(['bp-a','bp-c'],{install_mode:'percent',install:'3'})).status,400);assert.equal(JSON.stringify(read('bp-a')),saved);
 assert.equal((await apply(['bp-a','bp-b'],{freight:'-1'})).status,400);assert.equal(JSON.stringify(read('bp-a')),saved);
 assert.equal((await apply(['bp-a','bp-b'],{freight:'1'},{})).status,409);
 assert.equal((await apply(['bp-a','bp-b'],{install_mode:'manual',install:'50',freight:'0',markup:'0'})).status,200);
 for(const id of ['bp-a','bp-b']){assert.equal(read(id).install_cost_cents,5000);assert.equal(read(id).freight_cost_cents,0);assert.equal(read(id).install_mode,'manual');assert.equal(read(id).markup_percent,0);assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent=? AND kind='price_event'").get(id).n,2);}
 assert.equal(read('bp-a').quoted_total_cents,205000);
 await apply(['bp-a'],{freight:'25'});assert.equal(read('bp-a').install_cost_cents,5000);assert.equal(read('bp-a').quoted_total_cents,207500);
 await apply(['bp-a','bp-b'],{install_mode:'percent',install:'3',markup:'10'});
 const fixedSell=read('bp-a').quoted_total_cents;
 assert.equal((await apply(['bp-a','bp-b'],{post_award_discount:'5'})).status,200);
 assert.equal(read('bp-a').post_award_cost_cents,95000);assert.equal(read('bp-b').post_award_cost_cents,19000);assert.equal(read('bp-a').install_cost_cents,4800);assert.equal(read('bp-a').quoted_total_cents,fixedSell);
 const discountSaved=JSON.stringify(read('bp-a'));
 for(const discount of ['-1','101',''])assert.equal((await apply(['bp-a','bp-b'],{post_award_discount:discount})).status,400);
 assert.equal((await apply(['bp-c'],{post_award_discount:'0'})).status,400);assert.equal(JSON.stringify(read('bp-a')),discountSaved);
 const mixed=await apply(['bp-a','bp-c'],{post_award_discount:'0'});
 assert.equal(mixed.status,200);assert.equal(mixed.body.count,1);
 assert.equal(read('bp-a').post_award_cost_cents,100000);
 assert.equal(read('bp-c').post_award_cost_cents,null);
 const freightOnly=await apply(['bp-c'],{freight:'25.75',post_award_discount:'0'});
 assert.equal(freightOnly.status,200);assert.equal(read('bp-c').freight_cost_cents,2575);
 assert.equal((await apply(['bp-b'],{post_award_discount:'100'})).status,200);assert.equal(read('bp-b').post_award_cost_cents,0);
 assert.equal((await post({action:'pricing',id:'bp-a',type:'pricing_update',pricing_mode:'markup',markup_percent:'10',post_award_discount:'5',expected:JSON.stringify(pricingAPI.pricingSnapshot(read('bp-a'))),landed_markup:'yes',request_id:'post-award-discount-test'})).status,200);
 assert.equal(read('bp-a').post_award_cost_cents,95000);assert.equal(read('bp-a').quoted_total_cents,fixedSell);
 database.prepare("DELETE FROM entries WHERE parent IN ('bp-a','bp-b','bp-c','bulk-price-job') OR id='bulk-price-job'").run();
});
test('bulk status and PO assignment updates only selected items',async()=>{assert.equal((await post({action:'bulkStatus',ids:JSON.stringify(ids),stage:'PO issued',po_number:'PO-1042'})).status,200);for(const id of ids){const row=database.prepare('SELECT stage,po_number FROM entries WHERE id=?').get(id);assert.equal(row.stage,'PO issued');assert.equal(row.po_number,'PO-1042');}assert.equal(database.prepare('SELECT count(*) AS n FROM entries WHERE stage=?').get('PO issued').n,5);});
test('shared note appears independently under every selected item',async()=>{assert.equal((await post({action:'bulkNote',ids:JSON.stringify(ids),content:'Received together on PO-1042',date:'2026-10-13'})).status,200);for(const id of ids)assert.equal(database.prepare("SELECT count(*) AS n FROM entries WHERE parent=? AND kind='note'").get(id).n,1);});
test('bulk operations validate all items before changing any record',async()=>{assert.equal((await post({action:'bulkStatus',ids:JSON.stringify([ids[0],'missing']),stage:'Installed'})).status,400);assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(ids[0]).stage,'PO issued');assert.equal((await post({action:'bulkNote',ids:JSON.stringify(ids),content:'',date:'2026-10-13'})).status,400);assert.equal((await post({action:'bulkStatus',ids:JSON.stringify(ids),stage:'Installed'},'https://attacker.test')).status,403);});
test('shop drawings and import edits keep PO, status, documents and notes',async()=>{assert.equal((await post({action:'metadata',id:ids[0],shop_drawings:'yes'})).status,200);const r=transfer.find(r=>r.id===ids[0]);assert.equal((await post({action:'edit',id:r.id,name:r.name,itemnumber:r.itemnumber,quantity:2,manufacturer:r.manufacturer,model:r.model})).status,200);const row=database.prepare('SELECT * FROM entries WHERE id=?').get(r.id);assert.equal(row.shop_drawings,'yes');assert.equal(row.po_number,'PO-1042');assert.equal(row.stage,'PO issued');assert.equal(database.prepare("SELECT count(*) AS n FROM entries WHERE parent=? AND kind='note'").get(r.id).n,1);assert.equal((await post({action:'metadata',id:r.id,shop_drawings:'bad'})).status,400);});
test('converter login protects PM page, APIs, files and static bundle',async()=>{const exp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('worker/index.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports:exp,require:n=>n==='./pm-api'?API:{default:{fetch:async()=>new Response('ok')}},Response,Request,URL,crypto,TextEncoder,TextDecoder,btoa,atob});for(const path of ['/pm','/pm-bundle.js','/api/pm/entries','/api/pm/file?id=x']){const response=await exp.default.fetch(new Request('https://combined.test'+path),env,{});assert.equal(response.status,path.startsWith('/api/')?401:303);}});
test('bulk shop drawings updates every selected item and rejects invalid flags',async()=>{assert.equal((await post({action:'bulkDrawings',ids:JSON.stringify(ids),shop_drawings:'yes'})).status,200);for(const id of ids)assert.equal(database.prepare('SELECT shop_drawings FROM entries WHERE id=?').get(id).shop_drawings,'yes');assert.equal((await post({action:'bulkDrawings',ids:JSON.stringify(ids),shop_drawings:'maybe'})).status,400);assert.equal((await post({action:'bulkDrawings',ids:JSON.stringify(ids),shop_drawings:'no'})).status,200);for(const id of ids)assert.equal(database.prepare('SELECT shop_drawings FROM entries WHERE id=?').get(id).shop_drawings,'no');});
test('shared file is attached to every item and survives removal from one item',async()=>{assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(ids),file:new File(['shared PDF contents'],'PO drawings.pdf',{type:'application/pdf'})})).status,200);const rows=database.prepare("SELECT * FROM entries WHERE kind='file'").all();assert.equal(rows.length,5);assert.equal(new Set(rows.map(r=>r.key)).size,1);for(const id of ids)assert.equal(rows.filter(r=>r.parent===id).length,1);const key=rows[0].key;assert.ok(blobs.has(key));assert.equal((await post({action:'delete',id:rows[0].id})).status,200);assert.ok(blobs.has(key));const download=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+rows[1].id),env);assert.equal(download.status,200);assert.equal(await download.text(),'shared PDF contents');for(const row of rows.slice(1))assert.equal((await post({action:'delete',id:row.id})).status,200);assert.equal(blobs.has(key),false);});
test('shared HTTPS links appear on all targets; invalid target sets never upload files',async()=>{assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(ids),name:'Shop drawings',url:'https://example.com/drawings'})).status,200);assert.equal(database.prepare("SELECT count(*) AS n FROM entries WHERE kind='link'").get().n,5);assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(ids),name:'Unsafe',url:'javascript:alert(1)'})).status,400);const before=blobs.size;assert.equal((await post({action:'bulkDocument',ids:JSON.stringify([ids[0],'missing']),file:new File(['x'],'bad.pdf')})).status,400);assert.equal(blobs.size,before);});
test('saved project order persists and preserves item details and children',async()=>{const all=transfer.filter(r=>r.kind==='item').map(r=>r.id);const reversed=[...all].reverse();assert.equal((await post({action:'reorder',parent,ids:JSON.stringify(reversed)})).status,200);assert.deepEqual(database.prepare("SELECT id FROM entries WHERE parent=? AND kind='item' ORDER BY order_position").all(parent).map(r=>r.id),reversed);assert.equal(database.prepare('SELECT po_number FROM entries WHERE id=?').get(ids[0]).po_number,'PO-1042');assert.equal(database.prepare("SELECT count(*) AS n FROM entries WHERE parent=? AND kind='note'").get(ids[0]).n,1);assert.equal(database.prepare("SELECT count(*) AS n FROM entries WHERE parent=? AND kind='link'").get(ids[0]).n,1);assert.equal((await post({action:'reorder',parent,ids:JSON.stringify(reversed.slice(1))})).status,409);assert.equal((await post({action:'reorder',parent,ids:JSON.stringify([...reversed.slice(1),reversed[1]])})).status,400);assert.deepEqual(database.prepare("SELECT id FROM entries WHERE parent=? AND kind='item' ORDER BY order_position").all(parent).map(r=>r.id),reversed);});
test('up/down and drag ordering move one item without losing other rows',()=>{const exp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/item-order.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exp});assert.equal(JSON.stringify(exp.moveItem(['a','b','c'],'a','c')),JSON.stringify(['b','c','a']));assert.equal(JSON.stringify(exp.moveItem(['a','b','c'],'c','b')),JSON.stringify(['a','c','b']));assert.equal(JSON.stringify(exp.moveItem(['a','b','c'],'missing','b')),JSON.stringify(['a','b','c']));const rows=[{id:'x',parent:'p',kind:'item',itemnumber:'10'},{id:'y',parent:'p',kind:'item',itemnumber:'2'},{id:'z',parent:'p',kind:'item',itemnumber:'20',order_position:0}];assert.equal(JSON.stringify(exp.orderedItems(rows,'p').map(r=>r.id)),JSON.stringify(['z','y','x']));});
test('renaming built-in and custom stages updates existing items without restoring old labels',async()=>{assert.equal((await post({action:'create',id:'po-stage',kind:'status',name:'Waiting drawings',content:'PO issued',color:'#aabbcc'})).status,200);for(const id of ids)assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage,'Waiting drawings');assert.equal((await post({action:'edit',id:'po-stage',name:'Order sent',content:'PO issued',color:'#112233'})).status,200);for(const id of ids)assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage,'Order sent');assert.equal((await post({action:'create',kind:'status',name:'Order sent',color:'#112233'})).status,409);const exp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/stages.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:exp,require:()=>({})});const stages=exp.statusesFor(database.prepare("SELECT * FROM entries WHERE kind='status'").all(),'quoting');assert.equal(stages.filter(s=>s.name==='Order sent').length,1);assert.equal(stages.filter(s=>s.name==='PO issued').length,0);assert.equal(stages.find(s=>s.name==='Order sent').color,'#112233');});

test('deleting renamed/default/custom stages transfers items and stays deleted',async()=>{assert.equal((await post({action:'deleteStatus',name:'Order sent',replacement:'Quoted'})).status,200);for(const id of ids)assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage,'Quoted');let active=stageAPI.statusesFor(database.prepare("SELECT * FROM entries WHERE kind IN ('status','status_removed')").all(),'quoting');assert.ok(!active.some(s=>s.name==='Order sent'||s.name==='PO issued'));assert.equal((await post({action:'deleteStatus',name:'Quoted',replacement:'Quoted'})).status,400);assert.equal((await post({action:'deleteStatus',name:'Quoted',replacement:'Missing'})).status,400);assert.equal((await post({action:'create',kind:'status',id:'custom-stage',name:'Reviewing',color:'#aabbcc'})).status,200);assert.equal((await post({action:'deleteStatus',name:'Reviewing',replacement:'Quoted'})).status,200);assert.equal(database.prepare('SELECT id FROM entries WHERE id=?').get('custom-stage'),undefined);assert.equal((await post({action:'deleteStatus',name:'Installed',replacement:'Quoted'})).status,200);active=stageAPI.statusesFor(database.prepare("SELECT * FROM entries WHERE kind IN ('status','status_removed')").all(),'quoting');assert.ok(!active.some(s=>s.name==='Installed'));assert.equal((await post({action:'create',kind:'status',name:'Installed',color:'#123456'})).status,200);active=stageAPI.statusesFor(database.prepare("SELECT * FROM entries WHERE kind IN ('status','status_removed')").all(),'quoting');assert.equal(active.filter(s=>s.name==='Installed').length,1);assert.equal(database.prepare('SELECT po_number FROM entries WHERE id=?').get(ids[0]).po_number,'PO-1042');});

test('stages are shared within job groups with nested rename/delete and isolated quoting/awarded settings',async()=>{
 for(const [job,category] of [['quote-two','quoting'],['award-one','awarded'],['award-two','awarded']])assert.equal((await post({kind:'folder',id:job,name:job,job_category:category})).status,200);
 for(const job of ['quote-two','award-one','award-two']){
  assert.equal((await post({kind:'folder',id:job+'-sub',parent:job,name:'Nested'})).status,200);
  assert.equal((await post({kind:'item',id:job+'-item',parent:job+'-sub',name:'Equipment',itemnumber:'1',stage:'Quoted'})).status,200);
 }
 assert.equal((await post({kind:'status',id:'quote-review',name:'Quote review',content:'Quoted',stage_scope:'quoting',color:'#123456'})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('quote-two-item').stage,'Quote review');
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('award-one-item').stage,'Quoted');
 assert.equal((await post({kind:'status',id:'award-review',name:'Award review',content:'Quoted',stage_scope:'awarded',color:'#654321'})).status,200);
 for(const job of ['award-one','award-two'])assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(job+'-item').stage,'Award review');
 assert.equal((await post({action:'edit',id:'award-review',name:'Ready for production',content:'Quoted',color:'#334455'})).status,200);
 let rows=database.prepare('SELECT * FROM entries').all();assert.equal(stageAPI.projectScope(rows,'award-two-item'),'awarded');
 assert.equal(stageAPI.statusesFor(rows,'awarded').find(s=>s.content==='Quoted').color,'#334455');
 assert.ok(stageAPI.statusesFor(rows,'quoting').some(s=>s.name==='Quote review'));
 assert.equal((await post({action:'deleteStatus',name:'Ready for production',replacement:'Pending quote',stage_scope:'awarded'})).status,200);
 for(const job of ['award-one','award-two'])assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(job+'-item').stage,'Pending quote');
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('quote-two-item').stage,'Quote review');
 assert.equal((await post({action:'jobCategory',id:'quote-two',job_category:'awarded'})).status,200);
 rows=database.prepare('SELECT * FROM entries').all();assert.equal(stageAPI.projectScope(rows,'quote-two-item'),'awarded');
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('quote-two-item').stage,'Awarded');
 assert.equal((await post({action:'jobCategory',id:parent,job_category:'bad'})).status,400);
});

test('project document uploads retain their section, filename, bytes and revisions',async()=>{
 for(const section of ['drawings','specifications','schedule','quote']){
  const payload=section==='drawings'?new Uint8Array(10019463):new TextEncoder().encode('Project '+section);
  const id='project-upload-'+section;
  const result=await post({id,kind:'file',parent,content:'project-document:'+section,file:new File([payload],section+'.pdf',{type:'application/pdf'})});
  assert.equal(result.status,200,JSON.stringify(result.body));
  const entry=database.prepare('SELECT * FROM entries WHERE id=?').get(id);
  assert.equal(entry.parent,parent);assert.equal(entry.content,'project-document:'+section);assert.equal(entry.name,section+'.pdf');assert.equal(entry.size,payload.length);
  const download=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+id),env);assert.equal(download.status,200);assert.equal((await download.arrayBuffer()).byteLength,payload.length);
 }
 assert.equal((await post({id:'drawing-revision',kind:'file',parent,content:'project-document:drawings',file:new File(['revision 2'],'drawings.pdf')})).status,200);
 assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent=? AND content='project-document:drawings'").get(parent).n,2);
});

test('item quote PO drawing and acknowledgment files persist and can be reclassified without losing bytes',async()=>{
 for(const section of ['quote','po','drawings','acknowledgments']){
  const id='item-doc-'+section;
  const result=await post({id,kind:'file',parent:ids[0],content:'item-document:'+section,file:new File(['item bytes'],section+'.pdf',{type:'application/pdf'})});
  assert.equal(result.status,200,JSON.stringify(result.body));
  const row=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(row.content,'item-document:'+section);assert.equal(row.parent,ids[0]);
  assert.equal((await post({action:'edit',id,name:row.name,content:'item-document:drawings'})).status,200);
  const updated=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(updated.key,row.key);assert.equal(updated.content,'item-document:drawings');
  const file=await API.pmFile(new Request('https://combined.test/api/pm/file?id='+id),env);assert.equal(await file.text(),'item bytes');
 }
});

  test('shared-stage migration consolidates existing job settings and reconciles renamed item stages',()=>{
 const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')&&!f.startsWith('0008')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 const insert=db.prepare('INSERT INTO entries (id,owner,parent,kind,name,content,color,created,stage_scope,job_category,stage) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 for(const [id,category] of [['q','quoting'],['a','awarded'],['b','awarded']])insert.run(id,'test',null,'folder',id,null,null,'2026-01-01',null,category,null);
 insert.run('older','test',null,'status','Old award review','Quoted','#111111','2026-01-01','a',null,null);
 insert.run('newer','test',null,'status','Award review','Quoted','#222222','2026-02-01','b',null,null);
 insert.run('quote-custom','test',null,'status','Quote approval','Quoted','#333333','2026-03-01','q',null,null);
 insert.run('deleted','test',null,'status_removed','Installed','Installed',null,'2026-01-01','a',null,null);
 insert.run('item-a','test','a','item','Equipment',null,null,'2026-01-01',null,null,'Old award review');
 db.exec(fs.readFileSync('drizzle/0008_shared_job_group_stages.sql','utf8'));
 const rows=db.prepare('SELECT * FROM entries').all();const award=stageAPI.statusesFor(rows,'awarded'),quote=stageAPI.statusesFor(rows,'quoting');
 assert.equal(award.filter(s=>(s.content||s.name)==='Quoted').length,1);assert.equal(award.find(s=>s.content==='Quoted').name,'Award review');
 assert.equal(quote.find(s=>s.content==='Quoted').name,'Quote approval');assert.ok(!award.some(s=>s.name==='Installed'));
 assert.equal(db.prepare('SELECT stage FROM entries WHERE id=?').get('item-a').stage,'Award review');assert.ok(db.prepare('SELECT id FROM entries WHERE id=?').get('older'));db.close();
});

test('duplicate item numbers create independent items and can be edited without merging children',async()=>{
 for(const id of ['same-one','same-two'])assert.equal((await post({kind:'item',id,parent,name:id,itemnumber:'DUP-1',quote_number:'Q-'+id})).status,200);
 assert.equal((await post({kind:'note',id:'same-note',parent:'same-one',name:'Update',content:'Only first item',date:'2026-10-14'})).status,200);
 assert.equal((await post({action:'edit',id:'same-two',name:'Second revised',itemnumber:'DUP-1',manufacturer:'Second maker'})).status,200);
 assert.equal(database.prepare('SELECT count(*) n FROM entries WHERE parent=? AND itemnumber=?').get(parent,'DUP-1').n,2);
 assert.equal(database.prepare('SELECT parent FROM entries WHERE id=?').get('same-note').parent,'same-one');
 assert.equal(database.prepare('SELECT name FROM entries WHERE id=?').get('same-one').name,'same-one');
 assert.equal(database.prepare('SELECT quote_number FROM entries WHERE id=?').get('same-two').quote_number,'Q-same-two');
});

test('quote numbers support individual and bulk edits independently from PO numbers',async()=>{
 const selected=['same-one','same-two'];
 assert.equal((await post({action:'metadata',id:selected[0],po_number:'PO-retained',quote_number:'Q-individual'})).status,200);
 assert.equal((await post({action:'bulkQuote',ids:JSON.stringify(selected),quote_number:'Q-shared'})).status,200);
 for(const id of selected)assert.equal(database.prepare('SELECT quote_number FROM entries WHERE id=?').get(id).quote_number,'Q-shared');
 assert.equal(database.prepare('SELECT po_number FROM entries WHERE id=?').get(selected[0]).po_number,'PO-retained');
 assert.equal((await post({action:'bulkStatus',ids:JSON.stringify(selected),stage:'Quoted',quote_number:'Q-status'})).status,200);
 assert.equal((await post({action:'metadata',id:selected[0],quote_number:'x'.repeat(101)})).status,400);
 assert.equal((await post({action:'bulkQuote',ids:JSON.stringify(selected),quote_number:''})).status,200);
 assert.equal(database.prepare('SELECT quote_number FROM entries WHERE id=?').get(selected[0]).quote_number,null);
 assert.equal(database.prepare('SELECT po_number FROM entries WHERE id=?').get(selected[0]).po_number,'PO-retained');
});

test('spreadsheet duplicates match distinct records and extra rows stay new',()=>{
 const imp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/equipment-import.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:imp,require:()=>pricingAPI});
 const parsed=imp.parseEquipmentRows([['1',1,'Hood','A','M'],['1',2,'Sink','B','N'],['1',3,'Table','C','O']]);assert.equal(parsed.errors.length,0);assert.equal(parsed.rows.length,3);
 const existing=[{id:'sink',kind:'item',parent:'job',itemnumber:'1',name:'Sink',manufacturer:'B',model:'N'},{id:'hood',kind:'item',parent:'job',itemnumber:'1',name:'Hood',manufacturer:'A',model:'M'}];
 const matches=imp.matchEquipmentRows(parsed.rows,existing,'job');assert.equal(matches[0].id,'hood');assert.equal(matches[1].id,'sink');assert.equal(matches[2],undefined);
});

test('quote-number migration preserves quoting references without changing awarded PO numbers',()=>{
 const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')&&!f.startsWith('0009')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 db.exec("INSERT INTO entries(id,owner,kind,name,created,job_category) VALUES ('q','test','folder','Quote job','now','quoting'),('a','test','folder','Award job','now','awarded'); INSERT INTO entries(id,owner,parent,kind,name,created,po_number) VALUES ('qi','test','q','item','Quote item','now','Q-existing'),('ai','test','a','item','Award item','now','PO-existing');");
 db.exec(fs.readFileSync('drizzle/0009_item_quote_numbers.sql','utf8'));
 assert.equal(db.prepare('SELECT quote_number FROM entries WHERE id=?').get('qi').quote_number,'Q-existing');
 const award=db.prepare('SELECT quote_number,po_number FROM entries WHERE id=?').get('ai');assert.equal(award.quote_number,null);assert.equal(award.po_number,'PO-existing');db.close();
});

test('moving quoting jobs to awarded initializes nested items once and preserves their references and children',async()=>{
 assert.equal((await post({kind:'folder',id:'award-transition',name:'Transition',job_category:'quoting'})).status,200);
 assert.equal((await post({kind:'folder',id:'award-transition-sub',parent:'award-transition',name:'Nested'})).status,200);
 for(const [id,parentId] of [['transition-first','award-transition'],['transition-nested','award-transition-sub']])assert.equal((await post({kind:'item',id,parent:parentId,itemnumber:'1',name:id,stage:'Quoted',quote_number:'Q-keep',po_number:'PO-keep'})).status,200);
 assert.equal((await post({kind:'note',id:'transition-note',parent:'transition-first',name:'History',content:'Keep history',date:'2026-10-14'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'award-transition',job_category:'awarded'})).status,200);
 for(const id of ['transition-first','transition-nested']){const row=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(row.stage,'Awarded');assert.equal(row.quote_number,'Q-keep');assert.equal(row.po_number,'PO-keep');}
 assert.equal(database.prepare('SELECT parent FROM entries WHERE id=?').get('transition-note').parent,'transition-first');
 assert.equal((await post({action:'status',id:'transition-first',stage:'Pending submittals'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'award-transition',job_category:'awarded'})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('transition-first').stage,'Pending submittals');
});

test('awarding honors renamed Awarded stage and restores it if removed',async()=>{
 assert.equal((await post({kind:'status',id:'award-renamed',stage_scope:'awarded',name:'Contract awarded',content:'Awarded',color:'#123456'})).status,200);
 assert.equal((await post({kind:'folder',id:'award-edit-job',name:'Edit move',job_category:'quoting'})).status,200);
 assert.equal((await post({kind:'item',id:'award-edit-item',parent:'award-edit-job',name:'Equipment',itemnumber:'1',stage:'Quoted'})).status,200);
 assert.equal((await post({action:'edit',id:'award-edit-job',name:'Edit move',job_category:'awarded'})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('award-edit-item').stage,'Contract awarded');
 assert.equal((await post({action:'deleteStatus',stage_scope:'awarded',name:'Contract awarded',replacement:'Pending quote'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'award-edit-job',job_category:'quoting'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'award-edit-job',job_category:'awarded'})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('award-edit-item').stage,'Awarded');
 assert.ok(stageAPI.statusesFor(database.prepare('SELECT * FROM entries').all(),'awarded').some(s=>s.name==='Awarded'));
});

test('stage order persists by group, validates complete lists, and survives renames without changing item stages',async()=>{
 const rows=()=>database.prepare('SELECT * FROM entries').all();const names=stageAPI.statusesFor(rows(),'awarded').map(s=>s.name).reverse();const quoteBefore=stageAPI.statusesFor(rows(),'quoting').map(s=>s.name).join('|');const itemBefore=database.prepare('SELECT stage FROM entries WHERE id=?').get('transition-first').stage;
 assert.equal((await post({action:'reorderStatuses',stage_scope:'awarded',names:JSON.stringify(names)})).status,200);
 assert.equal(stageAPI.statusesFor(rows(),'awarded').map(s=>s.name).join('|'),names.join('|'));
 assert.equal(stageAPI.statusesFor(rows(),'quoting').map(s=>s.name).join('|'),quoteBefore);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('transition-first').stage,itemBefore);
 assert.equal((await post({action:'reorderStatuses',stage_scope:'awarded',names:JSON.stringify(names.slice(1))})).status,409);
 assert.equal((await post({action:'reorderStatuses',stage_scope:'awarded',names:JSON.stringify([names[0],names[0]])})).status,400);
 const first=stageAPI.statusesFor(rows(),'awarded')[0];assert.equal((await post({action:'edit',id:first.id,name:'First stage renamed',content:first.content,color:first.color})).status,200);
 assert.equal(stageAPI.statusesFor(rows(),'awarded')[0].name,'First stage renamed');
});

test('shipping destination and receiving date persist and survive unrelated item edits',async()=>{
 assert.equal((await post({kind:'item',id:'shipping-item',parent:'award-one',name:'Shipped item',itemnumber:'S1',shipping_destination:'warehouse',expected_receiving_date:'2026-11-15',quote_number:'Q-shipping',po_number:'PO-shipping'})).status,200);
 let row=database.prepare('SELECT * FROM entries WHERE id=?').get('shipping-item');assert.equal(row.shipping_destination,'warehouse');assert.equal(row.expected_receiving_date,'2026-11-15');
 assert.equal((await post({action:'edit',id:'shipping-item',name:'Revised shipped item',itemnumber:'S1',manufacturer:'Maker'})).status,200);
 row=database.prepare('SELECT * FROM entries WHERE id=?').get('shipping-item');assert.equal(row.shipping_destination,'warehouse');assert.equal(row.expected_receiving_date,'2026-11-15');assert.equal(row.quote_number,'Q-shipping');assert.equal(row.po_number,'PO-shipping');
 assert.equal((await post({action:'metadata',id:'shipping-item',shipping_destination:'job_site',expected_receiving_date:'2026-12-01'})).status,200);
 row=database.prepare('SELECT * FROM entries WHERE id=?').get('shipping-item');assert.equal(row.shipping_destination,'job_site');assert.equal(row.expected_receiving_date,'2026-12-01');
 for(const destination of ['fabricator','installer']){assert.equal((await post({action:'metadata',id:'shipping-item',shipping_destination:destination})).status,200);assert.equal(database.prepare('SELECT shipping_destination FROM entries WHERE id=?').get('shipping-item').shipping_destination,destination);}
 assert.equal((await post({action:'metadata',id:'shipping-item',shipping_destination:'',expected_receiving_date:''})).status,200);
 row=database.prepare('SELECT * FROM entries WHERE id=?').get('shipping-item');assert.equal(row.shipping_destination,null);assert.equal(row.expected_receiving_date,null);
});

test('shipping validation rejects invalid destinations and calendar dates before saving',async()=>{
 for(const values of [{shipping_destination:'elsewhere'},{expected_receiving_date:'2026-02-30'},{expected_receiving_date:'11/15/2026'},{expected_receiving_date:'bad'}])assert.equal((await post({action:'metadata',id:'shipping-item',...values})).status,400);
 const row=database.prepare('SELECT * FROM entries WHERE id=?').get('shipping-item');assert.equal(row.shipping_destination,null);assert.equal(row.expected_receiving_date,null);
});

test('bulk shipping updates only selected items and validates the whole request',async()=>{
 for(const id of ['ship-one','ship-two','ship-three'])assert.equal((await post({kind:'item',id,parent:'award-one',name:id,itemnumber:'Ship'})).status,200);
 const selected=JSON.stringify(['ship-one','ship-two']);
 assert.equal((await post({action:'bulkShipping',ids:selected,shipping_destination:'warehouse',expected_receiving_date:'2026-11-20'})).status,200);
 for(const id of ['ship-one','ship-two']){const row=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(row.shipping_destination,'warehouse');assert.equal(row.expected_receiving_date,'2026-11-20');}
 assert.equal(database.prepare('SELECT shipping_destination FROM entries WHERE id=?').get('ship-three').shipping_destination,null);
 assert.equal((await post({action:'bulkShipping',ids:selected,shipping_destination:'job_site',expected_receiving_date:'2026-02-30'})).status,400);
 assert.equal(database.prepare('SELECT shipping_destination FROM entries WHERE id=?').get('ship-one').shipping_destination,'warehouse');
 for(const destination of ['fabricator','installer']){assert.equal((await post({action:'bulkShipping',ids:selected,shipping_destination:destination})).status,200);for(const id of ['ship-one','ship-two'])assert.equal(database.prepare('SELECT shipping_destination FROM entries WHERE id=?').get(id).shipping_destination,destination);}
});

test('board moves atomically update stage and manual ranks without changing shipping or child records',async()=>{
 const groupRows=database.prepare('SELECT * FROM entries').all();const active=stageAPI.statusesFor(groupRows,'awarded');const stage=active[0].name;
 const ids=database.prepare("SELECT id FROM entries WHERE kind='item' AND parent='award-one'").all().map(i=>i.id).reverse();
 const before=database.prepare('SELECT shipping_destination,expected_receiving_date FROM entries WHERE id=?').get('ship-one');
 assert.equal((await post({action:'boardMove',id:'ship-one',parent:'award-one',stage,ids:JSON.stringify(ids)})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get('ship-one').stage,stage);
 assert.equal(database.prepare("SELECT id FROM entries WHERE kind='item' AND parent='award-one' ORDER BY order_position").all().map(i=>i.id).join(','),ids.join(','));
 const after=database.prepare('SELECT shipping_destination,expected_receiving_date FROM entries WHERE id=?').get('ship-one');assert.equal(after.shipping_destination,before.shipping_destination);assert.equal(after.expected_receiving_date,before.expected_receiving_date);
 const snapshot=JSON.stringify(database.prepare("SELECT id,stage,order_position FROM entries WHERE parent='award-one' ORDER BY id").all());
 for(const values of [{stage:'Not an active stage',ids},{stage,ids:ids.slice(1)},{stage,ids:ids.map((v,index)=>index===0?'same-one':v)}])assert.notEqual((await post({action:'boardMove',id:'ship-one',parent:'award-one',stage:values.stage,ids:JSON.stringify(values.ids)})).status,200);
 assert.equal(JSON.stringify(database.prepare("SELECT id,stage,order_position FROM entries WHERE parent='award-one' ORDER BY id").all()),snapshot);
 assert.equal((await post({action:'boardMove',id:'same-one',parent:'award-one',stage,ids:JSON.stringify(ids)})).status,400);
});

test('install dates are independent of receiving dates and can be cleared',async()=>{
 const id='install-date-item';
 assert.equal((await post({id,kind:'item',parent,name:'Install date fixture',itemnumber:'ID1',expected_receiving_date:'2026-12-12'})).status,200);
 const row=()=>database.prepare('SELECT install_date,expected_receiving_date FROM entries WHERE id=?').get(id);
 assert.equal(row().install_date,null);
 assert.equal((await post({id,action:'metadata',install_date:'2026-12-15'})).status,200);
 assert.equal(row().install_date,'2026-12-15');
 assert.equal((await post({id,action:'metadata',install_date:'2026-02-30'})).status,400);
 assert.equal(row().install_date,'2026-12-15');
 assert.equal((await post({id,action:'metadata',install_date:''})).status,200);
 assert.equal(row().install_date,null);
 assert.equal(row().expected_receiving_date,'2026-12-12');
});
test('drawing review states persist independently per file and never change equipment stage or bytes',async()=>{
 const id='drawing-review-test';assert.equal((await post({id,kind:'file',parent:ids[0],content:'item-document:drawings',file:new File(['review bytes'],'drawing.pdf',{type:'application/pdf'})})).status,200);
 const item=database.prepare('SELECT * FROM entries WHERE id=?').get(ids[0]);const file=database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 for(const stage of ['unsigned','revisions_needed','approved']){assert.equal((await post({action:'drawingStatus',id,stage})).status,200);assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage,stage);}
 assert.equal((await post({action:'drawingStatus',id,stage:'invalid'})).status,400);assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage,'approved');
 assert.equal((await post({action:'drawingStatus',id:ids[0],stage:'approved'})).status,400);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(ids[0]).stage,item.stage);assert.equal(database.prepare('SELECT key FROM entries WHERE id=?').get(id).key,file.key);
 assert.equal(await (await API.pmFile(new Request('https://combined.test/api/pm/file?id='+id),env)).text(),'review bytes');
});

test('submittal books support independent project document review statuses',async()=>{
 const parent='submittal-books-project',section='project-document:submittal-spec-book';
 const fileId='submittal-file',linkId='submittal-link';
 assert.equal((await post({id:parent,kind:'folder',name:'Submittal test project'})).status,200);
 assert.equal((await post({id:fileId,kind:'file',parent,content:section,file:new File(['specs'],'specs.pdf',{type:'application/pdf'})})).status,200);
 assert.equal((await post({id:linkId,kind:'link',parent,content:section,name:'Spec link',url:'https://example.com/submittal'})).status,200);
 const stage=id=>database.prepare('SELECT stage FROM entries WHERE id=?').get(id).stage;
 assert.equal(stage(fileId),null);
 for(const value of ['sent_waiting_reply','revise_and_resubmit','approved_as_noted','approved']){
  assert.equal((await post({id:fileId,action:'submittalStatus',stage:value})).status,200);
  assert.equal(stage(fileId),value);
 }
 assert.equal(stage(linkId),null);
 assert.equal((await post({id:linkId,action:'submittalStatus',stage:'approved_as_noted'})).status,200);
 assert.equal(stage(linkId),'approved_as_noted');
 assert.equal((await post({id:fileId,action:'submittalStatus',stage:'invalid'})).status,400);
 assert.equal((await post({id:parent,action:'submittalStatus',stage:'approved'})).status,400);
 assert.equal((await post({parent,action:'reorderDocuments',document_section:section,ids:JSON.stringify([linkId,fileId])})).status,200);
 assert.equal((await post({id:fileId,action:'documentRevisionNote',revision_note:'Review copy'})).status,200);
 assert.equal(stage(fileId),'approved');
});
test('awarding removes only Not carried items and descendants, retaining other projects and shared files',async()=>{
 for(const action of ['jobCategory','edit']){
  const root='not-carried-'+action,drop=root+'-drop',keep=root+'-keep',other=root+'-other';
  await post({id:root,kind:'folder',name:root,job_category:'quoting'});await post({id:root+'-nested',kind:'folder',name:'Nested',parent:root});await post({id:other,kind:'folder',name:other,job_category:'quoting'});
  for(const [id,parentId,stage] of [[drop,root+'-nested','4). Not Carried'],[keep,root+'-nested','Quoted'],[other+'-item',other,'Not carried']])assert.equal((await post({id,kind:'item',parent:parentId,name:'Equipment',itemnumber:'1',stage,quote_number:'Q-keep'})).status,200);
  await post({id:drop+'-note',parent:drop,kind:'note',name:'History',content:'Removed item note',date:'2026-10-15'});
  await post({id:drop+'-folder',parent:drop,kind:'folder',name:'Drawings'});
  await post({id:drop+'-file',parent:drop+'-folder',kind:'file',file:new File(['unique bytes'],'unique.pdf')});
  const uniqueKey=database.prepare('SELECT key FROM entries WHERE id=?').get(drop+'-file').key;
  await post({action:'bulkDocument',ids:JSON.stringify([drop,keep]),document_section:'drawings',file:new File(['shared bytes'],'shared.pdf')});
  const sharedKey=database.prepare("SELECT key FROM entries WHERE parent=? AND kind='file'").get(drop).key;
  assert.equal((await post({action,id:root,name:root,job_category:'awarded'})).status,200);
  for(const id of [drop,drop+'-note',drop+'-folder',drop+'-file'])assert.equal(database.prepare('SELECT id FROM entries WHERE id=?').get(id),undefined);
  assert.equal(database.prepare('SELECT id FROM entries WHERE parent=?').get(drop),undefined);assert.equal(blobs.has(uniqueKey),false);assert.equal(blobs.has(sharedKey),true);
  assert.equal(database.prepare('SELECT quote_number FROM entries WHERE id=?').get(keep).quote_number,'Q-keep');assert.notEqual(database.prepare('SELECT stage FROM entries WHERE id=?').get(keep).stage,'Quoted');
  assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(other+'-item').stage,'Not carried');
  await post({action:'status',id:keep,stage:'Not carried'});await post({action,id:root,name:root,job_category:'awarded'});assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get(keep));
 }
});
test('shared documents save in each chosen item section for files and links and validate before uploading',async()=>{
 const parent='shared-sections';await post({id:parent,kind:'folder',name:'Shared sections'});const selected=['shared-first','shared-second'];for(const id of selected)await post({id,kind:'item',parent,name:'Equipment',itemnumber:'1'});
 for(const document_section of ['','quote','po','drawings','acknowledgments'])for(const type of ['file','link']){
  const name=(document_section||'general')+'-'+type+'.pdf';const payload=type==='file'?{file:new File(['shared section bytes'],name)}:{name,url:'https://example.com/'+name};
  const result=await post({action:'bulkDocument',ids:JSON.stringify(selected),document_section,...payload});assert.equal(result.status,200,JSON.stringify(result.body));
  const rows=database.prepare('SELECT * FROM entries WHERE name=?').all(name);assert.equal(rows.length,2);for(const row of rows)assert.equal(row.content,document_section?'item-document:'+document_section:null);
  if(type==='file')assert.equal(new Set(rows.map(r=>r.key)).size,1);
 }
 const before=blobs.size;assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(selected),document_section:'invalid',file:new File(['x'],'invalid.pdf')})).status,400);assert.equal(blobs.size,before);
});

test('AQ File text upserts per project separately from PDFs and notes and rejects item targets',async()=>{
 for(const id of ['aq-project-one','aq-project-two'])await post({kind:'folder',id,name:id});
 const content='AQ-123\nSecond line  <quote> & details';assert.equal((await post({action:'projectQuoteText',id:'aq-project-one',content})).status,200);
 const rows=()=>database.prepare("SELECT * FROM entries WHERE parent='aq-project-one' AND kind='project_text'").all();assert.equal(rows().length,1);assert.equal(rows()[0].content,content);
 assert.equal((await post({action:'projectQuoteText',id:'aq-project-one',content:'Updated'})).status,200);assert.equal(rows().length,1);assert.equal(rows()[0].content,'Updated');
 await post({action:'projectQuoteText',id:'aq-project-two',content:'Other project'});assert.equal((await post({action:'projectQuoteText',id:ids[0],content:'Wrong parent'})).status,400);
 assert.equal((await post({action:'projectQuoteText',id:'aq-project-one',content:'x'.repeat(20001)})).status,400);assert.equal(rows()[0].content,'Updated');
 await post({kind:'file',id:'aq-quote-pdf',parent:'aq-project-one',content:'project-document:quote',file:new File(['quote bytes'],'Quote.pdf')});await post({action:'projectQuoteText',id:'aq-project-one',content:''});assert.equal(rows()[0].content,'');assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get('aq-quote-pdf'));assert.equal(database.prepare("SELECT content FROM entries WHERE id='aq-file:aq-project-two'").get().content,'Other project');
});

test('bulk removal validates the complete selection and preserves shared file references',async()=>{
 const parent='remove-project';await post({id:parent,kind:'folder',name:'Remove project'});for(const id of ['remove-a','remove-b'])await post({id,kind:'item',parent,name:id,itemnumber:'1'});
 await post({action:'bulkDocument',ids:JSON.stringify(['remove-a','remove-b']),document_section:'drawings',file:new File(['keep shared'],'same.pdf')});const shared=database.prepare("SELECT * FROM entries WHERE name='same.pdf'").all();const a=shared.find(i=>i.parent==='remove-a'),b=shared.find(i=>i.parent==='remove-b');
 await post({id:'remove-note',parent:'remove-a',kind:'note',name:'Note',content:'Remove this',date:'2026-10-16'});
 assert.equal((await post({action:'bulkDeleteAttachments',parent:'remove-a',ids:JSON.stringify([a.id,'missing'])})).status,409);assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get(a.id));assert.ok(blobs.has(a.key));
 assert.equal((await post({action:'bulkDeleteAttachments',parent:'remove-a',ids:JSON.stringify([a.id,a.id])})).status,400);
 assert.equal((await post({action:'bulkDeleteAttachments',parent,ids:JSON.stringify(['remove-a'])})).status,409);
 assert.equal((await post({action:'bulkDeleteAttachments',parent,item_ids:JSON.stringify(['remove-a']),ids:JSON.stringify([a.id,b.id])})).status,409);assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get(a.id));
 assert.equal((await post({action:'bulkDeleteAttachments',parent:'remove-a',ids:JSON.stringify([a.id,'remove-note'])})).status,200);assert.equal(database.prepare('SELECT id FROM entries WHERE id=?').get(a.id),undefined);assert.ok(blobs.has(a.key));assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get('remove-a'));
 assert.equal((await post({action:'bulkDeleteAttachments',parent,item_ids:JSON.stringify(['remove-a','remove-b']),ids:JSON.stringify([b.id])})).status,200);assert.equal(blobs.has(a.key),false);
});
test('shared drawings save the chosen review status for file uploads and links before any upload',async()=>{
 const parent='drawing-bulk';await post({id:parent,kind:'folder',name:'Drawing status'});const selected=['drawing-a','drawing-b'];for(const id of selected)await post({id,kind:'item',parent,name:id,itemnumber:'1'});
 for(const stage of ['unsigned','revisions_needed','approved'])for(const type of ['file','link']){const name=stage+'-'+type+'.pdf';const input=type==='file'?{file:new File(['drawing'],name)}:{name,url:'https://example.com/'+name};assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(selected),document_section:'drawings',drawing_status:stage,...input})).status,200);const rows=database.prepare('SELECT * FROM entries WHERE name=?').all(name);assert.equal(rows.length,2);assert.ok(rows.every(r=>r.stage===stage&&r.content==='item-document:drawings'));}
 const before=blobs.size;assert.equal((await post({action:'bulkDocument',ids:JSON.stringify(selected),document_section:'drawings',drawing_status:'bad',file:new File(['x'],'bad.pdf')})).status,400);assert.equal(blobs.size,before);
});

test('pricing preserves unit cost, markup, freight, change orders and absorbed costs with dated history',async()=>{
 const id='priced-equipment';await post({id,kind:'item',parent,name:'Priced equipment',itemnumber:'PRICE',quantity:2});const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);const history=()=>database.prepare('SELECT * FROM entries WHERE parent=?').all(id);
 const base={action:'pricing',id,type:'pricing_update',unit_cost_cents:'1000',unit_price_cents:'9999',freight_cost_cents:'50',freight_charge_cents:'75',pricing_mode:'markup',markup_percent:'3',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),reason:'Initial quote',treatment:'initial',request_id:'initial-pricing-001'};
 assert.equal((await post(base)).status,200);assert.equal(current().unit_price_cents,103000);assert.equal(current().unit_cost_cents,100000);assert.equal(current().freight_cost_cents,5000);assert.equal(current().markup_percent,3);
 assert.equal((await post(base)).status,200);assert.equal(history().length,1);
 let totals=pricingAPI.itemPricing(current(),history());assert.equal(totals.total,213500);assert.equal(totals.cost,205000);assert.equal(totals.profit,8500);
 const co={action:'pricing',id,type:'change_order',amount:'100',cost:'60',reference:'CO-01',reason:'Added work',request_id:'change-order-001'};assert.equal((await post(co)).status,200);assert.equal((await post(co)).status,200);assert.equal(history().length,2);
 assert.equal((await post({action:'pricing',id,type:'absorbed',cost:'25',reason:'My mistake',request_id:'absorbed-cost-001'})).status,200);totals=pricingAPI.itemPricing(current(),history());assert.equal(totals.total,223500);assert.equal(totals.cost,213500);assert.equal(totals.profit,10000);assert.equal(totals.absorbed,2500);
 assert.equal((await post({action:'pricing',id,type:'change_order',amount:'-20',cost:'-10',reason:'Credit',request_id:'credit-order-001'})).status,200);totals=pricingAPI.itemPricing(current(),history());assert.equal(totals.total,221500);assert.equal(totals.cost,212500);
 const stale={...base,request_id:'stale-update-001'};assert.equal((await post({...stale,expected:JSON.stringify({...pricingAPI.pricingSnapshot(current()),unit_price_cents:1})})).status,409);
 assert.equal((await post({...base,treatment:'absorbed',unit_price_cents:'1100',pricing_mode:'manual',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),request_id:'bad-absorb-001'})).status,400);
 assert.equal((await post({...base,unit_cost_cents:'10.999',request_id:'invalid-price-001',expected:JSON.stringify(pricingAPI.pricingSnapshot(current()))})).status,400);
 const before=current().unit_price_cents;await post({action:'edit',id,name:'Renamed',itemnumber:'PRICE',quantity:3});assert.equal(current().unit_price_cents,before);assert.equal(current().unit_cost_cents,100000);assert.equal(history().length,4);
});
test('one apply combines metadata and notes while preserving untouched fields',async()=>{
 const selected=ids.slice(0,2),before=database.prepare('SELECT * FROM entries WHERE id=?').get(selected[0]);
 const result=await post({action:'bulkUpdate',ids:JSON.stringify(selected),quote_number:'Q-unified',shipping_destination:'installer',expected_receiving_date:'2026-11-12',content:'Combined update',date:'2026-10-17'});
 assert.equal(result.status,200,JSON.stringify(result.body));
 for(const id of selected){const row=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(row.quote_number,'Q-unified');assert.equal(row.shipping_destination,'installer');assert.equal(row.expected_receiving_date,'2026-11-12');assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent=? AND kind='note' AND content='Combined update'").get(id).n,1);}
 const after=database.prepare('SELECT * FROM entries WHERE id=?').get(selected[0]);assert.equal(after.stage,before.stage);assert.equal(after.po_number,before.po_number);assert.equal(after.shop_drawings,before.shop_drawings);
 assert.equal((await post({action:'bulkUpdate',ids:JSON.stringify(selected),quote_number:''})).status,200);assert.equal(database.prepare('SELECT quote_number FROM entries WHERE id=?').get(selected[0]).quote_number,null);
});
test('combined update validates before writing and rejects empty changes',async()=>{
 const before=database.prepare('SELECT * FROM entries WHERE id=?').get(ids[0]);
 for(const changes of [{},{po_number:'should not save',content:'Invalid date',date:'2026-02-30'},{po_number:'should not save',stage:'missing stage'},{po_number:'should not save',shipping_destination:'invalid'}])assert.equal((await post({action:'bulkUpdate',ids:JSON.stringify([ids[0]]),...changes})).status,400);
 assert.deepEqual(database.prepare('SELECT * FROM entries WHERE id=?').get(ids[0]),before);
});
test('zero markup and pricing changes save without a reason',async()=>{
 const id='zero-markup-no-reason';assert.equal((await post({id,parent,kind:'item',name:'Zero markup test',itemnumber:'ZERO',quantity:2})).status,200);
 const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 const fields={action:'pricing',id,type:'pricing_update',unit_cost_cents:'1000',unit_price_cents:'',freight_cost_cents:'25',freight_charge_cents:'',pricing_mode:'markup',markup_percent:'0'};
 assert.equal((await post({...fields,expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),treatment:'initial',request_id:'zero-markup-initial'})).status,200);
 assert.equal(current().unit_price_cents,100000);assert.equal(current().markup_percent,0);
 assert.equal((await post({...fields,unit_cost_cents:'1100',recalculate_sell:'yes',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),treatment:'change_order',request_id:'zero-markup-update'})).status,200);assert.equal(current().unit_price_cents,110000);
 assert.equal((await post({action:'pricing',id,type:'absorbed',cost:'10',request_id:'no-reason-absorbed'})).status,200);
});
test('post award net preserves pre award and sell net, updates profit and supports zero',async()=>{
 const id='post-award-net-test';await post({id,parent,kind:'item',name:'Net test',itemnumber:'POST',quantity:2});
 const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 async function pricing(values){return post({action:'pricing',type:'pricing_update',id,unit_cost_cents:'1000',unit_price_cents:'1030',post_award_cost_cents:'',freight_cost_cents:'20',freight_charge_cents:'',pricing_mode:'markup',markup_percent:'3',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),request_id:crypto.randomUUID(),...values});}
 assert.equal((await pricing({})).status,200);assert.equal(current().unit_price_cents,103000);
 assert.equal((await pricing({post_award_cost_cents:'950'})).status,200);
 assert.equal(current().unit_cost_cents,100000);assert.equal(current().post_award_cost_cents,95000);assert.equal(current().unit_price_cents,103000);
 let totals=pricingAPI.itemPricing(current(),[]);assert.equal(totals.cost,192000);assert.equal(totals.total,206000);assert.equal(totals.profit,14000);
 assert.equal((await pricing({unit_cost_cents:'980',post_award_cost_cents:'950'})).status,200);assert.equal(current().unit_price_cents,103000);
 assert.equal((await pricing({post_award_cost_cents:'0'})).status,200);assert.equal(pricingAPI.itemPricing(current(),[]).cost,2000);
 assert.equal((await pricing({post_award_cost_cents:''})).status,200);assert.equal(pricingAPI.itemPricing(current(),[]).cost,202000);
 const before=current();assert.equal((await pricing({post_award_cost_cents:'-1'})).status,400);assert.deepEqual(current(),before);
});
test('landed markup saves exact line sell net and installation with costs kept separate',async()=>{
 const id='landed-markup-test';await post({id,parent,kind:'item',name:'Installed equipment',itemnumber:'LAND',quantity:2});
 const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 const values={action:'pricing',id,type:'pricing_update',unit_cost_cents:'1000',unit_price_cents:'',freight_cost_cents:'100',freight_charge_cents:'',install_cost_cents:'200',quoted_total_cents:'',pricing_mode:'markup',markup_percent:'10',landed_markup:'yes'};
 assert.equal((await post({...values,expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),recalculate_sell:'yes',request_id:'landed-markup-first'})).status,200);
 assert.equal(current().quoted_total_cents,253000);assert.equal(current().install_cost_cents,20000);assert.equal(pricingAPI.itemPricing(current(),[]).profit,23000);
 assert.equal((await post({...values,post_award_cost_cents:'950',unit_price_cents:'1100',quoted_total_cents:'2530',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),recalculate_sell:'no',request_id:'landed-markup-later'})).status,200);
 assert.equal(current().quoted_total_cents,253000);assert.equal(pricingAPI.itemPricing(current(),[]).profit,33000);
 assert.equal((await post({...values,post_award_cost_cents:'950',markup_percent:'0',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),recalculate_sell:'yes',request_id:'landed-zero-markup'})).status,200);assert.equal(current().quoted_total_cents,230000);
});
test('freight and install added after markup automatically recalculate exact sell net',async()=>{
 const id='pricing-entry-order-test';await post({id,parent,kind:'item',name:'Order test',itemnumber:'ORDER',quantity:4});const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 async function update(values){return post({action:'pricing',id,type:'pricing_update',unit_cost_cents:'16235',unit_price_cents:'16722.05',freight_cost_cents:'',freight_charge_cents:'',install_cost_cents:'',quoted_total_cents:'',pricing_mode:'markup',markup_percent:'3',landed_markup:'yes',recalculate_sell:'no',expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),request_id:crypto.randomUUID(),...values});}
 assert.equal((await update({})).status,200);assert.equal(current().quoted_total_cents,6688820);
 assert.equal((await update({quoted_total_cents:'66888.20',freight_cost_cents:'100'})).status,200);assert.equal(current().quoted_total_cents,6699120);
 assert.equal((await update({quoted_total_cents:'66991.20',freight_cost_cents:'100',install_cost_cents:'500'})).status,200);assert.equal(current().quoted_total_cents,6750620);
 assert.equal((await update({quoted_total_cents:'67506.20',freight_cost_cents:'100',install_cost_cents:'500',post_award_cost_cents:'15000'})).status,200);assert.equal(current().quoted_total_cents,6750620);
});
test('installation percent saves calculated line cost and preserves sell for post-award cost edits',async()=>{
 const id='install-percent-test';await post({id,parent,kind:'item',name:'Install percentage',itemnumber:'INS',quantity:4});const current=()=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 const values={action:'pricing',id,type:'pricing_update',unit_cost_cents:'1000',unit_price_cents:'',freight_cost_cents:'100',freight_charge_cents:'',install_cost_cents:'',install_mode:'percent',install_percent:'4',pricing_mode:'markup',markup_percent:'3',landed_markup:'yes',recalculate_sell:'no'};
 async function update(extra={}){return post({...values,expected:JSON.stringify(pricingAPI.pricingSnapshot(current())),request_id:crypto.randomUUID(),...extra});}
 assert.equal((await update()).status,200);assert.equal(current().install_cost_cents,16000);assert.equal(current().quoted_total_cents,438780);
 assert.equal((await update({unit_price_cents:'1030',quoted_total_cents:'4387.80',post_award_cost_cents:'950'})).status,200);assert.equal(current().install_cost_cents,16000);assert.equal(current().quoted_total_cents,438780);
 assert.equal((await update({unit_price_cents:'1030',quoted_total_cents:'4387.80',post_award_cost_cents:'950',install_percent:'5'})).status,200);assert.equal(current().install_cost_cents,19000);assert.equal(current().quoted_total_cents,441870);
 assert.equal((await post({action:'edit',id,name:current().name,itemnumber:'INS',quantity:2})).status,200);assert.equal(current().install_cost_cents,9500);
 assert.equal((await update({install_mode:'manual',install_cost_cents:'200',pricing_mode:'manual',quoted_total_cents:'4000'})).status,200);assert.equal(current().install_cost_cents,20000);assert.equal(current().install_percent,null);
});
test('pricing template rows import costs percentage installation and preserve sell on post-award-only reimport',async()=>{
 const imp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/equipment-import.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:imp,require:()=>pricingAPI});
 const parsed=imp.parseEquipmentRows([['Item number','Quantity','Category / Description','Pre-award unit net','Freight net','Install %','Markup %'],['PRICE-CSV','4','Counter','1000','100','3','3']]);assert.equal(parsed.errors.length,0);const row=parsed.rows[0],id='template-price-api';
 assert.equal((await post({action:'create',kind:'item',parent,id,itemnumber:row.itemnumber,name:row.name,quantity:row.quantity})).status,200);
 assert.equal((await post({...imp.equipmentImportPricing(row),id,request_id:'template-import-price'})).status,200);
 let old=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(old.install_cost_cents,12000);assert.equal(old.quoted_total_cents,434660);
 const edit=imp.parseEquipmentRows([['Item number','Post-award unit net'],['PRICE-CSV','900']]).rows[0];assert.equal((await post({...imp.equipmentImportPricing(edit,old),id,request_id:'template-post-edit'})).status,200);old=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(old.install_cost_cents,12000);assert.equal(old.quoted_total_cents,434660);
 const qty=imp.parseEquipmentRows([['Item number','Quantity','Pre-award unit net'],['PRICE-CSV','2','1100']]).rows[0],priceForm=imp.equipmentImportPricing(qty,old);
 assert.equal((await post({action:'edit',id,name:old.name,itemnumber:old.itemnumber,quantity:2})).status,200);
 assert.equal((await post({...priceForm,id,request_id:'template-quantity-edit'})).status,200);
});
test('exported spreadsheet preserves fixed sell during markup reimport and recreation',async()=>{
 const imp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/equipment-import.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:imp,require:()=>pricingAPI});
 const id='export-restore-test';await post({id,parent,kind:'item',name:'Archived counter',itemnumber:'ARCHIVE',quantity:2});
 let item=database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 assert.equal((await post({action:'pricing',id,type:'pricing_update',unit_cost_cents:'1000',post_award_cost_cents:'950',freight_cost_cents:'100',install_mode:'percent',install_percent:'4',pricing_mode:'markup',markup_percent:'3',quoted_total_cents:'2200',preserve_import_sell:'yes',expected:JSON.stringify(pricingAPI.pricingSnapshot(item)),request_id:'export-restore-original'})).status,200);
 item=database.prepare('SELECT * FROM entries WHERE id=?').get(id);const row=imp.parseEquipmentRows(imp.equipmentExportGrid([item])).rows[0];
 assert.equal((await post({...imp.equipmentImportPricing(row,item),id,request_id:'export-restore-same'})).status,200);let restored=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(restored.quoted_total_cents,220000);assert.equal(restored.install_cost_cents,7600);assert.equal(restored.markup_percent,3);
 const second='export-restore-new';await post({id:second,parent,kind:'item',name:row.name,itemnumber:row.itemnumber,quantity:row.quantity});assert.equal((await post({...imp.equipmentImportPricing(row),id:second,request_id:'export-restore-copy'})).status,200);restored=database.prepare('SELECT * FROM entries WHERE id=?').get(second);assert.equal(restored.quoted_total_cents,220000);assert.equal(restored.install_cost_cents,7600);assert.equal(restored.post_award_cost_cents,95000);
});

test('project deletion requires explicit contents confirmation and removes only its owned tree',async()=>{
 for(const id of ['project-remove','project-retain'])await post({id,kind:'folder',name:'Delete fixture'});
 await post({id:'remove-subfolder',parent:'project-remove',kind:'folder',name:'Nested'});
 await post({id:'remove-equipment',parent:'remove-subfolder',kind:'item',name:'Equipment',itemnumber:'1'});
 await post({id:'remove-note',parent:'remove-equipment',kind:'note',name:'Note',content:'Synthetic fixture',date:'2026-10-19'});
 await post({id:'remove-file',parent:'remove-equipment',kind:'file',file:new File(['fixture'],'delete.pdf')});
 const key=database.prepare('SELECT key FROM entries WHERE id=?').get('remove-file').key;
 await post({id:'retain-shared',parent:'project-retain',kind:'link',name:'Shared fixture',url:'https://example.com'});
 database.prepare('UPDATE entries SET key=? WHERE id=?').run(key,'retain-shared');
 assert.equal((await post({action:'delete',id:'project-remove'})).status,409);
 assert.equal((await post({action:'delete',id:'project-remove',delete_contents:'yes'},'https://attacker.test')).status,403);
 assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get('remove-note'));
 assert.equal((await post({action:'delete',id:'project-remove',delete_contents:'yes'})).status,200);
 for(const id of ['project-remove','remove-subfolder','remove-equipment','remove-note','remove-file'])assert.equal(database.prepare('SELECT id FROM entries WHERE id=?').get(id),undefined);
 assert.ok(database.prepare('SELECT id FROM entries WHERE id=?').get('project-retain'));assert.ok(blobs.has(key));
 assert.equal((await post({action:'delete',id:'project-retain',delete_contents:'yes'})).status,200);assert.ok(!blobs.has(key));
});


test('completed jobs preserve nested items, custom stages, pricing and documents and can reopen',async()=>{
 assert.equal((await post({id:'completed-test-job',kind:'folder',name:'Completed fixture',job_category:'awarded'})).status,200);
 await post({id:'completed-test-sub',parent:'completed-test-job',kind:'folder',name:'Nested'});
 await post({id:'completed-test-item',parent:'completed-test-sub',kind:'item',name:'Fixture',itemnumber:'01',stage:'Installed',quantity:'2',po_number:'P-COMPLETE',quote_number:'Q-COMPLETE'});
 await post({id:'completed-test-note',parent:'completed-test-item',kind:'note',name:'History',content:'Keep this note',date:'2026-10-19'});
 await post({id:'completed-test-file',parent:'completed-test-item',kind:'file',file:new File(['keep'],'fixture.pdf')});
 database.prepare("UPDATE entries SET stage='Custom finished',unit_cost_cents=12000,quoted_total_cents=36000 WHERE id='completed-test-item'").run();
 const before=database.prepare("SELECT * FROM entries WHERE id='completed-test-item'").get();
 assert.equal((await post({action:'jobCategory',id:'completed-test-job',job_category:'completed'})).status,200);
 assert.equal(database.prepare("SELECT job_category FROM entries WHERE id='completed-test-job'").get().job_category,'completed');
 assert.deepEqual(database.prepare("SELECT * FROM entries WHERE id='completed-test-item'").get(),before);
 assert.ok(database.prepare("SELECT id FROM entries WHERE kind='status' AND stage_scope='completed' AND name='Custom finished'").get());
 assert.ok(database.prepare("SELECT id FROM entries WHERE id='completed-test-note'").get());assert.ok(database.prepare("SELECT id FROM entries WHERE id='completed-test-file'").get());
 assert.equal((await post({action:'jobCategory',id:'completed-test-job',job_category:'awarded'})).status,200);
 assert.equal(database.prepare("SELECT po_number FROM entries WHERE id='completed-test-item'").get().po_number,'P-COMPLETE');
 assert.equal((await post({id:'completed-direct',kind:'folder',name:'Completed at creation',job_category:'completed'})).status,200);
 assert.equal((await post({action:'edit',id:'completed-direct',name:'Renamed completed',job_category:'completed'})).status,200);
 assert.equal((await post({action:'jobCategory',id:'completed-direct',job_category:'other'})).status,400);
 await post({action:'delete',id:'completed-direct',delete_contents:'yes'});await post({action:'delete',id:'completed-test-job',delete_contents:'yes'});
});

test('status timeline records changes atomically and omits unchanged stages',async()=>{
 await post({id:'audit-job',kind:'folder',name:'Audit fixture',job_category:'awarded'});
 await post({id:'audit-item',parent:'audit-job',kind:'item',name:'Audit equipment',itemnumber:'1',stage:'Awarded'});
 assert.equal((await post({action:'status',id:'audit-item',stage:'Installed'})).status,200);
 let events=database.prepare("SELECT * FROM entries WHERE parent='audit-item' AND kind='status_event'").all();assert.equal(events.length,1);assert.equal(JSON.parse(events[0].content).before,'Awarded');assert.equal(JSON.parse(events[0].content).after,'Installed');
 await post({action:'status',id:'audit-item',stage:'Installed'});assert.equal(database.prepare("SELECT COUNT(*) AS n FROM entries WHERE parent='audit-item' AND kind='status_event'").get().n,1);
 assert.equal((await post({action:'status',id:'audit-item',stage:'Awarded'},'https://attacker.test')).status,403);assert.equal(database.prepare("SELECT stage FROM entries WHERE id='audit-item'").get().stage,'Installed');
});
test('project ordering persists within its section and rejects stale or foreign lists',async()=>{
 const category='awarded';
 const before=database.prepare("SELECT id,order_position FROM entries WHERE owner='premier-workspace' AND parent IS NULL AND kind='folder' AND COALESCE(job_category,'quoting')=?").all(category);
 for(const id of ['order-project-a','order-project-b'])await post({id,kind:'folder',name:id,job_category:category});
 await post({id:'order-project-other',kind:'folder',name:'Other',job_category:'quoting'});
 const ordered=['order-project-b','order-project-a',...before.map(i=>i.id)];
 for(const ids of [ordered.slice(1),[...ordered,'order-project-other'],[...ordered,ordered[0]],['missing']]){
  assert.notEqual((await post({action:'reorderProjects',job_category:category,ids:JSON.stringify(ids)})).status,200);
 }
 assert.equal((await post({action:'reorderProjects',job_category:category,ids:JSON.stringify(ordered)},'https://attacker.test')).status,403);
 assert.equal((await post({action:'reorderProjects',job_category:category,ids:JSON.stringify(ordered)})).status,200);
 const saved=(await API.pmGet(new Request('https://combined.test/api/pm/entries'),env)).json();
 const rows=await saved;for(const [index,id] of ordered.entries())assert.equal(rows.find(i=>i.id===id).order_position,index);
 assert.equal(database.prepare('SELECT order_position FROM entries WHERE id=?').get('order-project-other').order_position,null);
 for(const row of before)database.prepare('UPDATE entries SET order_position=? WHERE id=?').run(row.order_position,row.id);
 database.prepare("DELETE FROM entries WHERE id IN ('order-project-a','order-project-b','order-project-other')").run();
});
test('document order persists independently per item section without changing names dates or revision status',async()=>{
 await post({id:'doc-order-job',kind:'folder',name:'Fixture'});
 for(const id of ['doc-order-item','doc-order-other'])await post({id,kind:'item',parent:'doc-order-job',name:'Fixture',itemnumber:id});
 for(const section of ['quote','po','drawings','acknowledgments']){
  for(const suffix of ['a','b'])await post({id:'doc-'+section+'-'+suffix,kind:'link',parent:'doc-order-item',content:'item-document:'+section,name:'Fixture '+suffix,url:'https://example.com/'+suffix});
  const ids=['doc-'+section+'-b','doc-'+section+'-a'];
  const values={action:'reorderDocuments',parent:'doc-order-item',document_section:'item-document:'+section,ids:JSON.stringify(ids)};
  const before=database.prepare('SELECT name,created,stage FROM entries WHERE id=?').get(ids[0]);
  for(const selection of [[ids[0]],[...ids,ids[0]],['missing'],['doc-quote-a','doc-po-a']]){
   assert.notEqual((await post({...values,ids:JSON.stringify(selection)})).status,200);
  }
  assert.equal((await post(values,'https://attacker.test')).status,403);
  assert.notEqual((await post({...values,parent:'doc-order-other'})).status,200);
  assert.equal((await post(values)).status,200);
  for(const [index,id] of ids.entries())assert.equal(database.prepare('SELECT order_position FROM entries WHERE id=?').get(id).order_position,index);
  assert.deepEqual(database.prepare('SELECT name,created,stage FROM entries WHERE id=?').get(ids[0]),before);
 }
 database.prepare("DELETE FROM entries WHERE id LIKE 'doc-%'").run();
});

test('each document revision saves its own note through rename, ordering, section changes and reload',async()=>{
 await post({id:'revision-notes-job',kind:'folder',name:'Notes fixture'});
 await post({id:'revision-notes-item',kind:'item',parent:'revision-notes-job',name:'Freezer',itemnumber:'1'});
 for(const section of ['quote','po','drawings','acknowledgments']){
  const id='revnote-'+section;
  assert.equal((await post({id,kind:'file',parent:'revision-notes-item',content:'item-document:'+section,file:new File(['original bytes'],section+' Rev A.pdf',{type:'application/pdf'})})).status,200);
  const before=database.prepare('SELECT * FROM entries WHERE id=?').get(id);
  assert.equal((await post({action:'documentRevisionNote',id,revision_note:'Updated dimensions for '+section})).status,200);
  assert.equal((await post({action:'edit',id,name:'Renamed '+section+'.pdf',content:'item-document:'+section})).status,200);
  assert.equal((await post({action:'reorderDocuments',parent:'revision-notes-item',document_section:'item-document:'+section,ids:JSON.stringify([id])})).status,200);
  const after=database.prepare('SELECT * FROM entries WHERE id=?').get(id);assert.equal(after.revision_note,'Updated dimensions for '+section);assert.equal(after.content,before.content);assert.equal(after.created,before.created);assert.equal(after.key,before.key);
  assert.equal(await (await API.pmFile(new Request('https://combined.test/api/pm/file?id='+id),env)).text(),'original bytes');
 }
 assert.equal((await post({id:'revnote-next',kind:'link',parent:'revision-notes-item',content:'item-document:quote',name:'Quote Rev B',url:'https://example.com/quote',revision_note:'Revised freight'})).status,200);
 assert.equal(database.prepare('SELECT revision_note FROM entries WHERE id=?').get('revnote-next').revision_note,'Revised freight');
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-next',revision_note:'Updated price'})).status,200);
 assert.equal(database.prepare('SELECT revision_note FROM entries WHERE id=?').get('revnote-quote').revision_note,'Updated dimensions for quote');
 const response=await API.pmGet(new Request('https://combined.test/api/pm/entries'),env);const entries=await response.json();assert.equal(entries.find(e=>e.id==='revnote-next').revision_note,'Updated price');
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-next',revision_note:''})).status,200);assert.equal(database.prepare('SELECT revision_note FROM entries WHERE id=?').get('revnote-next').revision_note,null);
 assert.equal(database.prepare("SELECT count(*) n FROM entries WHERE parent='revision-notes-item' AND kind='note'").get().n,0);
});
test('revision notes validate document ownership, section, parent, origin and length before updating',async()=>{
 for(const id of ['revision-notes-job','revision-notes-item','missing'])assert.notEqual((await post({action:'documentRevisionNote',id,revision_note:'No'})).status,200);
 database.prepare("INSERT INTO entries (id,owner,parent,kind,name,content,created) VALUES ('revnote-foreign','other','revision-notes-item','link','Foreign','item-document:quote','2026-11-02')").run();
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-foreign',revision_note:'No'})).status,404);
 await post({id:'revnote-unclassified',kind:'link',parent:'revision-notes-item',name:'Other file',url:'https://example.com/other'});
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-unclassified',revision_note:'No'})).status,400);
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-quote',revision_note:'x'.repeat(2001)})).status,400);
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-quote'})).status,400);
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-quote',revision_note:'No'},'https://attacker.test')).status,403);
 assert.equal(database.prepare('SELECT revision_note FROM entries WHERE id=?').get('revnote-quote').revision_note,'Updated dimensions for quote');
 await post({id:'revnote-project-doc',kind:'link',parent:'revision-notes-job',name:'Overall drawings',content:'project-document:drawings',url:'https://example.com/overall'});
 assert.equal((await post({action:'documentRevisionNote',id:'revnote-project-doc',revision_note:'Project-wide update'})).status,200);
});

test('project installation quote validates coverage and can be updated or removed',async()=>{
 const project='install-quote-test';
 await post({id:project,kind:'folder',name:'Install quote fixture'});
 await post({id:'install-covered',parent:project,kind:'item',name:'Covered equipment',itemnumber:'1'});
 database.prepare('UPDATE entries SET install_cost_cents=? WHERE id=?').run(20000,'install-covered');
 const form={action:'projectInstallQuote',id:project,cost:'8000',sell:'9600',coveredIds:'["install-covered"]'};
 assert.equal((await post(form)).status,400);
 database.prepare('UPDATE entries SET install_cost_cents=NULL WHERE id=?').run('install-covered');
 assert.equal((await post({...form,coveredIds:'["unknown-item"]'})).status,409);
 assert.equal((await post(form)).status,200);
 assert.equal((await post({...form,sell:'10000'})).status,200);
 const row=database.prepare("SELECT content FROM entries WHERE parent=? AND kind='project_install'").get(project);
 assert.deepEqual(JSON.parse(row.content),{cost:800000,sell:1000000,coveredIds:['install-covered']});
 const plan={date:'2027-02-16',installer:'Test company',contact:'Test contact',phone:'555',email:'test@example.com',notes:'Dock 3'};
 assert.equal((await post({action:'saveInstallPlan',id:project,content:JSON.stringify(plan)})).status,200);
 assert.deepEqual(JSON.parse(database.prepare('SELECT content FROM entries WHERE id=?').get('install-plan:'+project).content),plan);
 assert.equal((await post({action:'saveInstallPlan',id:project,content:'{"date":"2027-02-31"}'})).status,400);
 assert.equal((await post({...form,plan:JSON.stringify(plan)})).status,200);
 assert.deepEqual(JSON.parse(database.prepare("SELECT content FROM entries WHERE parent=? AND kind='project_install'").get(project).content).plan,plan);
 const second={...form,quoteKey:'project-install:'+project+':'+crypto.randomUUID(),name:'Phase two'};
 assert.equal((await post(second)).status,409);
 await post({id:'install-covered-second',parent:project,kind:'item',name:'Other equipment',itemnumber:'2'});
 const response=await post({...second,coveredIds:'["install-covered-second"]'});
 assert.equal(response.status,200);
 assert.equal(database.prepare('SELECT name FROM entries WHERE id=?').get(second.quoteKey).name,'Phase two');
 assert.equal((await post({...form,remove:'yes'})).status,200);
 assert.equal(database.prepare("SELECT COUNT(*) AS count FROM entries WHERE parent=? AND kind='project_install'").get(project).count,1);
 assert.equal((await post({...second,remove:'yes'})).status,200);
 assert.equal(database.prepare("SELECT content FROM entries WHERE parent=? AND kind='project_install'").get(project),undefined);
});

test('one PM workbook accepts mixed optional pricing, zero and accessory details',async()=>{
 const XLSX=await import('xlsx');
 const book=XLSX.read(fs.readFileSync('public/PM_Import_Template.xlsx'));
 const sheet=book.Sheets.Import;
 XLSX.utils.sheet_add_aoa(sheet,[['01',1,'Cooler'],['02',2,'Range','','',125],['03',1,'Stand','','',0]],{origin:'A2'});
 sheet.T2={t:'s',v:'2 shelves\n1 lock'};
 const imp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/equipment-import.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:imp,require:()=>pricingAPI});
 const {rows,errors}=imp.parseEquipmentRows(XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false}));
 assert.equal(errors.length,0,errors.join(' '));assert.equal(rows.length,3);
 assert.equal(rows[0].import_details,'2 shelves\n1 lock');
 assert.equal(imp.equipmentImportPricing(rows[0],{unit_cost_cents:15000}),null);
 assert.equal(rows[1].pricing.unit_cost_cents,'125.00');
 assert.equal(rows[2].pricing.unit_cost_cents,'0.00');
});
test('shared quotes stay with each item when blank details are reimported',async()=>{
 const stmt=database.prepare("INSERT INTO entries(id,owner,parent,kind,name,itemnumber,model,key,content,created) VALUES (?,'premier-workspace',?,?,?,?,?,?,?,'2026-12-15')");
 for(const n of ['139','140','141']){
  stmt.run('test'+n,'testproject','item','Floor',n,'FTG',null,null);
  stmt.run('file'+n,'test'+n,'file','quote.pdf',null,null,'owner/shared/test',n==='139'?'item-document:quote':n==='141'?'item-document:po':null);
 }
 const filed=await post({id:'file139',action:'fileSharedQuotes',parent:'testproject',ids:JSON.stringify(['file140','file141'])});
 assert.equal(filed.status,200,JSON.stringify(filed.body));
 const edit=await post({id:'test140',parent:'testproject',action:'edit',import_match:'140',model:'',name:'',quantity:2});
 assert.equal(edit.status,200,JSON.stringify(edit.body));
 const saved=database.prepare("SELECT * FROM entries WHERE id='test140'").get();
 assert.equal(saved.model,'FTG');assert.equal(saved.name,'Floor');assert.equal(saved.quantity,2);
 assert.equal(database.prepare("SELECT content FROM entries WHERE id='file140' AND parent='test140'").get().content,'item-document:quote');
 assert.equal(database.prepare("SELECT content FROM entries WHERE id='file141'").get().content,'item-document:po');
});

test('multi-item reminders and notes validate the whole selection and complete independently',async()=>{
 const id='attention-project';
 await post({id,kind:'folder',name:'Attention'});
 for(const n of ['1','2'])await post({id:'att-'+n,parent:id,kind:'item',name:'Equipment '+n,itemnumber:n});
 const body={action:'tagAttention',id,ids:'["att-1","att-2"]',entryType:'task',content:'Call installer',date:'2026-12-17'};
 assert.equal((await post({...body,ids:'["att-1","missing"]'})).status,409);
 assert.equal((await post(body)).status,200);
 assert.equal((await post({...body,entryType:'note'})).status,200);
 const rows=database.prepare("SELECT * FROM entries WHERE parent IN ('att-1','att-2')").all();
 assert.equal(rows.filter(r=>r.kind==='note'&&r.content===body.content).length,2);
 const tasks=rows.filter(r=>r.kind==='task'&&r.content==='project-reminder');
 assert.equal(tasks.length,2);
 assert.equal((await post({action:'done',id:tasks[0].id,stage:'done'})).status,200);
 assert.equal(database.prepare('SELECT stage FROM entries WHERE id=?').get(tasks[1].id).stage,null);
});

test('calendar moves change only the linked date, retain coverage and reject stale drops',async()=>{
 const job='cal-job',item='cal-item',before='2027-02-12',date='2027-03-15';
 await post({id:job,kind:'folder',name:'Calendar'});
 await post({id:item,parent:job,kind:'item',name:'Cooler',itemnumber:'1'});
 await post({id:'cal-task',parent:item,kind:'task',name:'Check',date:before});
 await post({action:'metadata',id:item,install_date:before,expected_receiving_date:before,shipping_destination:'warehouse'});
 const row=id=>database.prepare('SELECT * FROM entries WHERE id=?').get(id);
 const move=(id,source)=>post({action:'reschedule',source,id,before,date});
 assert.equal((await move(item,'receiving')).status,200);
 assert.equal(row(item).expected_receiving_date,date);
 assert.equal(row(item).install_date,before);
 assert.equal(row(item).shipping_destination,'warehouse');
 assert.equal((await move(item,'receiving')).status,409);
 assert.equal((await move(item,'item')).status,200);
 assert.equal(row(item).install_date,date);
 assert.equal((await move('cal-task','task')).status,200);
 assert.equal(row('cal-task').date,date);
 const plan={date:before,installer:'Someone',notes:'Keep these'};
 await post({action:'saveInstallPlan',id:job,content:JSON.stringify(plan)});
 await post({action:'projectInstallQuote',id:job,cost:'200',sell:'230',coveredIds:JSON.stringify([item]),plan:JSON.stringify(plan)});
 assert.equal((await move('install-plan:'+job,'plan')).status,200);
 assert.deepEqual(JSON.parse(row('install-plan:'+job).content),{...plan,date});
 assert.equal((await move('project-install:'+job,'quote')).status,200);
 assert.deepEqual(JSON.parse(row('project-install:'+job).content),{cost:20000,sell:23000,coveredIds:[item],plan:{...plan,date}});
 assert.equal((await post({action:'reschedule',id:item,source:'item',before:date,date:'2027-02-31'})).status,400);
});

test('reading the calendar never advances equipment status for past dates',async()=>{
 const job='manual-calendar-job',item='manual-calendar-item';
 assert.equal((await post({id:job,kind:'folder',name:'Manual calendar',job_category:'awarded'})).status,200);
 assert.equal((await post({id:item,parent:job,kind:'item',name:'Test item',itemnumber:'1',stage:'PO issued'})).status,200);
 assert.equal((await post({action:'metadata',id:item,expected_receiving_date:'2001-01-01',install_date:'2001-01-02'})).status,200);
 const stage=()=>database.prepare('SELECT stage FROM entries WHERE id=?').get(item).stage;
 const events=()=>database.prepare("SELECT count(*) AS n FROM entries WHERE parent=? AND kind='status_event'").get(item).n;
 const before=events();
 for(let i=0;i<2;i++)assert.equal((await API.pmGet(new Request('https://combined.test/api/pm/entries'),env)).status,200);
 assert.equal(stage(),'PO issued');assert.equal(events(),before);
 assert.equal((await post({action:'bulkStatus',ids:JSON.stringify([item]),stage:'Installed'})).status,200);
 assert.equal(stage(),'Installed');
});
