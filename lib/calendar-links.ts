export type CalendarLinkEvent={id:string;source:string;date:string;type:string;covered?:{id:string,label:string}[]};
export function calendarEquipmentIds(event:CalendarLinkEvent):string[]{
 if(event.source==='quote')return event.covered?.map(item=>item.id)||[];
 return ['receiving','item'].includes(event.source)?[event.id]:[];
}
export function matchCalendarDates(entries:any[],events:CalendarLinkEvent[],ids:string[]){
 const byId=new Map(entries.map(e=>[e.id,e]));
 const installs=new Map<string,string>();
 for(const event of events)if(event.type==='Install')for(const id of calendarEquipmentIds(event))installs.set(id,event.date);
 return [...new Set(ids)].flatMap(id=>{
  const item=byId.get(id);if(!item||item.kind!=='item')return [];
  const receiving=item.expected_receiving_date||'',install=installs.get(id)||'';
  const issue=!receiving?'Missing receiving date':!install?'Missing install date':receiving>install?'Delivery after install':'';
  return [{id,label:[item.itemnumber,item.name].filter(Boolean).join(' · '),receiving,install,issue}];
 });
}
