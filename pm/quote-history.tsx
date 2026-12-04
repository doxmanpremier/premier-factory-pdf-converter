import {descendants} from '../lib/project-insights';
import {dollars,itemPricing} from '../lib/pricing';

export default function QuoteHistory({entries,project}:{entries:any[],project:string}){
 const archived=descendants(entries,project).filter(entry=>entry.kind==='archived_item');
 if(!archived.length)return null;
 return <section className="work-queue" aria-label="Quote history">
  <details>
   <summary>Quote history · Not carried ({archived.length})</summary>
   {archived.map(item=>{
    const records=descendants(entries,item.id);
    const pricing=itemPricing(item,entries,true);
    return <details key={item.id}>
     <summary>{[item.itemnumber,item.name].filter(Boolean).join(' · ')}</summary>
     <p>{[item.manufacturer,item.model,item.quantity==null?null:'Quantity '+item.quantity,item.quote_number?'Quote '+item.quote_number:null,pricing.total===null?null:'Sell '+dollars(pricing.total)].filter(Boolean).join(' · ')}</p>
     {records.filter(record=>['file','link','note','task','email'].includes(record.kind)).map(record=><article key={record.id} className="note-card">
      {record.kind==='file'||record.kind==='link'?<a href={record.kind==='file'?'/api/pm/file?id='+encodeURIComponent(record.id):record.url} target="_blank" rel="noopener noreferrer">{record.name}</a>:<><strong>{record.name}</strong>{record.kind==='note'&&<p>{record.content}</p>}{record.kind==='note'&&record.mime&&<a href={'/api/pm/file?id='+encodeURIComponent(record.id)} target="_blank" rel="noopener noreferrer">Open note attachment</a>}</>}
     </article>)}
    </details>;
   })}
  </details>
 </section>;
}
