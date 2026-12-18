import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import test from 'node:test';import assert from 'node:assert/strict';
const load=(path,dependencies={})=>{const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>dependencies[name],Intl});return exports;};
const pricing=load('lib/pricing.ts'),stages=load('lib/stages.ts'),api=load('lib/project-insights.ts',{'./pricing':pricing,'./stages':stages});
test('project summary handles nested items, partial pricing, deadlines and latest drawing revisions',()=>{
 const entries=[{id:'p',kind:'folder',created:'2026-01-01'},{id:'sub',kind:'folder',parent:'p'},{id:'a',kind:'item',parent:'p',stage:'Awarded',quantity:2,unit_cost_cents:10000,markup_percent:50,quoted_total_cents:99999,shop_drawings:'yes',expected_receiving_date:'2026-10-01'}, {id:'b',kind:'item',parent:'sub',stage:'Installed',quantity:1,unit_cost_cents:0,quoted_total_cents:0},{id:'c',kind:'item',parent:'p',stage:'Awarded',expected_receiving_date:'2026-11-01'}, {id:'t',kind:'task',parent:'sub',date:'2026-10-01',created:'2026-10-17'}, {id:'old',kind:'file',parent:'a',name:'drawing.pdf',content:'item-document:drawings',stage:'approved',created:'2026-10-01'},{id:'new',kind:'file',parent:'a',name:'drawing.pdf',content:'item-document:drawings',stage:'revisions_needed',created:'2026-10-16'}];
 const summary=api.projectInsights(entries,'p','2026-10-18');assert.equal(summary.items,3);assert.equal(summary.installed,1);assert.equal(summary.missingPricing,1);assert.equal(summary.awaitingDrawings,1);assert.equal(summary.overdueItems,1);assert.equal(summary.overdueTasks,1);assert.equal(summary.totals.profit,10000);assert.equal(summary.nextDelivery,'2026-11-01');assert.equal(summary.lastActivity,'2026-10-17');assert.equal(api.projectInsights(entries,'p','2026-10-18',true).items,2);
});
test('specification notes are recognized without modifying stored records',()=>{assert.ok(api.isImportedSpecification({kind:'note',id:'awarded-import-details:item'}));assert.ok(!api.isImportedSpecification({kind:'note',id:'regular'}));});

test('project attention keeps reminders visible and separates upcoming item work',()=>{
 const task=(id,parent,date='',stage='')=>({id,parent,date,stage,created:id,kind:'task'});
 const entries=[{id:'folder',kind:'folder',parent:'p'},{id:'i',kind:'item',parent:'folder'},
 {...task('tagged','i'),content:'project-reminder'},task('asap','p'),task('late','i','2026-12-01'),task('due','i','2026-12-17'),
 task('later','i','2026-12-18'),task('undated','i'),task('closed','p','','done'),task('outside','another'),
 {id:'n',kind:'note',parent:'i',created:'1'},{id:'awarded-import-details:i',kind:'note',parent:'i'}];
 const a=api.projectAttention(entries,'p','2026-12-17');
 assert.deepEqual(Array.from(a.priority,t=>t.id),['late','due','tagged','asap']);
 assert.deepEqual(Array.from(a.later,t=>t.id),['later','undated']);
 assert.deepEqual(Array.from(a.notes,t=>t.id),['n']);
 assert.equal(a.owners.get('i').kind,'item');
});
