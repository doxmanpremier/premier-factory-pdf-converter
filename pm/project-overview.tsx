'use client';
import {descendants,projectInsights} from '../lib/project-insights';
import {projectScope} from '../lib/stages';
import PricingTotals from './pricing-totals';
import {projectInstallTotals,projectInstallQuotes} from '../lib/pricing';
export default function ProjectOverview({entries,parent,onQueue,compact=false}:any){
 const s=projectInsights(entries,parent,new Date().toLocaleDateString('en-CA'),!compact),phase=projectScope(entries,parent),quoting=phase==='quoting',completed=phase==='completed';
 const mismatch=completed&&(s.installed<s.items||s.openTasks>0||s.missingPricing>0||s.nextDelivery);
 if(compact)return <div className="project-progress"><span>{quoting?`${s.items-s.missingPricing}/${s.items} pricing ready`:completed?'Closeout':`${s.installed}/${s.items} installed`}</span><span>{s.openTasks} open tasks{s.overdueTasks?` · ${s.overdueTasks} overdue`:''}</span><span>{s.missingPricing} missing pricing</span>{!quoting&&s.nextDelivery&&<span>Next delivery {s.nextDelivery}</span>}{mismatch&&<strong>Review closeout: unfinished records remain</strong>}<span>Last recorded activity {s.lastActivity?new Date(s.lastActivity).toLocaleDateString():'—'}</span></div>;

 const lines=descendants(entries,parent).filter(item=>item.kind==='item');
 const quotes=projectInstallQuotes(entries,parent);
 const combined=quotes.length?projectInstallTotals(lines,entries,quotes):null;
 return <><section className="project-snapshot">
 <PricingTotals snapshot items={lines} entries={entries} projectInstall={combined} hasProjectQuote={!!combined}/>
 <div className="snapshot-actions"><strong>{lines.length} equipment items</strong>
 {s.totals.priced< s.items&&<span>Partial totals · {s.totals.priced} of {s.items} priced</span>}
 {[[ 'missingPricing','missing pricing',s.missingPricing],['overdue','overdue',s.overdueItems],['awaitingDrawings','awaiting drawings',s.awaitingDrawings]].map(([key,label,count])=><button key={String(key)} onClick={()=>onQueue(key)}>{count} {label}</button>)}
 </div></section>
 {!!combined?.overlap.length&&<p role="alert" className="closeout-warning">Review duplicate install costs for {combined.overlap.map(i=>i.itemnumber).join(', ')}.</p>}
 {mismatch&&<p className="closeout-warning" role="status">Review closeout: {s.items-s.installed} items not marked installed, {s.openTasks} open tasks, {s.missingPricing} missing prices{s.nextDelivery?`, future delivery ${s.nextDelivery}`:''}. Project category and equipment records are independent.</p>}</>;
}
