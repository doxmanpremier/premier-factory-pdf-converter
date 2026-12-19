import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const api={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/calendar-links.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:api});
test('calendar matches individual and quote-covered installs by equipment ID',()=>{
 const items=[{id:'a',kind:'item',itemnumber:'A1',name:'Oven',expected_receiving_date:'2027-02-09'},{id:'b',kind:'item',name:'Sink',expected_receiving_date:'2027-02-02'},{id:'c',kind:'item',name:'Mixer'}];
 const events=[{id:'quote',source:'quote',type:'Install',date:'2027-02-06',covered:[{id:'a',label:'Oven'},{id:'b',label:'Sink'}]}];
 const matches=api.matchCalendarDates(items,events,['a','b','c','a']);
 assert.equal(matches.length,3);assert.equal(matches[0].issue,'Delivery after install');assert.equal(matches[1].issue,'');assert.equal(matches[1].install,'2027-02-06');assert.equal(matches[2].issue,'Missing receiving date');
});

