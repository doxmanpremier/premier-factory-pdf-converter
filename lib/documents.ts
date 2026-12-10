export const submittalSpecBookSection='project-document:submittal-spec-book';
export const submittalReviewStatuses=[
 ['sent_waiting_reply','Sent, Waiting Reply'],
 ['revise_and_resubmit','Revise and Resubmit'],
 ['approved_as_noted','Approved as Noted'],
 ['approved','Approved'],
] as const;

export function suggestedSection(name:string){return /drawing|submittal/i.test(name)?'drawings':/acknowledg|order.?ack|\bOA\b/i.test(name)?'acknowledgments':/\bPO\b|purchase.?order/i.test(name)?'po':/quote/i.test(name)?'quote':null;}
export function drawingFamily(name:string){return name.toLowerCase().replace(/\.[a-z0-9]+$/,'').replace(/\b(?:rev(?:ision)?[\s._-]*[a-z0-9]+|signed|unsigned|approved)\b/g,'').replace(/[^a-z0-9]+/g,' ').trim();}
export function documentRevision(entry:any,entries:any[]){const family=drawingFamily(entry.name);const revisions=entries.filter(e=>e.parent===entry.parent&&e.content===entry.content&&['file','link'].includes(e.kind)&&drawingFamily(e.name)===family).sort((a,b)=>String(a.created).localeCompare(String(b.created))||a.id.localeCompare(b.id));return {number:revisions.findIndex(e=>e.id===entry.id)+1,count:revisions.length,current:revisions.at(-1)?.id===entry.id};}
export function currentApprovedDrawings(entries:any[],parent:string){const newest=new Map<string,any>();for(const e of entries.filter(e=>e.parent===parent&&e.content==='item-document:drawings'&&['file','link'].includes(e.kind))){const key=drawingFamily(e.name),old=newest.get(key);if(!old||e.created>old.created||e.created===old.created&&e.id>old.id)newest.set(key,e);}return [...newest.values()].filter(e=>e.stage==='approved');}

export function orderedDocuments(entries:any[],parent:string,section:string){return entries.filter(e=>e.parent===parent&&e.content===section&&['file','link'].includes(e.kind)).sort((a,b)=>(a.order_position??Number.MAX_SAFE_INTEGER)-(b.order_position??Number.MAX_SAFE_INTEGER)||String(b.created).localeCompare(String(a.created))||b.id.localeCompare(a.id));}
