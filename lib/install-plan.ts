export const installFields=[
 ['date','Install date','date'],['installer','Installer / company','text'],
 ['contact','Contact person','text'],['phone','Phone','tel'],['email','Email','email'],
 ['notes','Other notes','textarea']
] as const;
export type InstallPlan=Partial<Record<typeof installFields[number][0],string>>;
export function readPlan(raw:string):InstallPlan{
 const data=JSON.parse(raw);
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid plan');
 const plan:InstallPlan={};
 for(const [key] of installFields){
  const value=data[key]??'';
  if(typeof value!=='string'||value.length>(key==='notes'?8000:250))throw Error('Invalid field');
  if(value.trim())plan[key]=value.trim();
 }
 if(plan.date&&(!/^\d{4}-\d{2}-\d{2}$/.test(plan.date)||new Date(plan.date).toISOString().slice(0,10)!==plan.date))throw Error('Invalid date');
 return plan;
}
