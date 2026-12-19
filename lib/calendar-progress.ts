import {descendants} from './project-insights';
import {statusesFor} from './stages';
import {installationSchedule,projectInstallQuotes} from './pricing';
export function calendarProgress(entries:any[],root?:string){
 return entries.filter(job=>job.kind==='folder'&&!job.parent&&(root?job.id===root:job.job_category==='awarded')).map(job=>{
  const items=descendants(entries,job.id).filter(i=>i.kind==='item');
  const stages=statusesFor(entries,'awarded');
  const installed=stages.find(s=>(s.content||s.name)==='Installed')?.name||'Installed';
  const received=stages.find(s=>(s.content||s.name)==='Received at warehouse')?.name||'Received at warehouse';
  const installDate=installationSchedule(projectInstallQuotes(entries,job.id));
  return {id:job.id,name:job.name,total:items.length,
   installedIds:new Set(items.filter(i=>i.stage===installed).map(i=>i.id)),
   plannedInstall:(date:string)=>items.filter(i=>{const d=installDate(i).date;return d&&d<=date}).length,
   unscheduledInstall:items.filter(i=>!installDate(i).date).length,
   received:items.filter(i=>i.stage===received||i.stage===installed).length,
   installed:items.filter(i=>i.stage===installed).length,
   receivedIds:new Set(items.filter(i=>i.stage===received||i.stage===installed).map(i=>i.id)),
   unscheduled:items.filter(i=>!i.expected_receiving_date).length,
   expected:(date:string)=>items.filter(i=>i.expected_receiving_date&&i.expected_receiving_date<=date).length};
 });
}
