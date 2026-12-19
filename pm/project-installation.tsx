import InstallPlanPanel,{PlanFields,PlanInfo} from './install-plan';
'use client';

import {useRef,useState} from 'react';
import {factoryKey,factoryOptions,matchesFactories,dollars, markedUpCents, moneyCents, SavedInstallQuote} from '../lib/pricing';

type Item = {id: string; itemnumber: string | null; name: string; manufacturer?: string | null; install_cost_cents?: number | null};
type Props = {
 plan?:string|null;
 savePlan:(raw:string)=>Promise<boolean>;
 openItem:(id:string)=>void;
 parent: string;
 items: Item[];
 quotes: SavedInstallQuote[];

 save: (values: Record<string, string>) => Promise<void>;
};

export default function ProjectInstallation(props: Props) {
 const {parent,items,quotes}=props;
 const [selected,setSelected]=useState<string|null>(()=>{
  if(typeof window==='undefined')return null;
  const id=new URL(window.location.href).searchParams.get('package');
  return id&&quotes.some(q=>q.id===id)?id:null;
 });
 function closeEditor(){
  setSelected(null);
  const url=new URL(window.location.href);
  if(url.searchParams.has('package')){url.searchParams.delete('package');window.history.replaceState(window.history.state,'',url);}
 }
 const [message,setMessage]=useState('');
 if(selected)return <InstallQuoteEditor key={selected} {...props} quoteId={selected}
  quote={quotes.find(quote=>quote.id===selected)} close={closeEditor}
  onSaved={text=>{setMessage(text);closeEditor();}}/>;
 const coveredIds=new Set(quotes.flatMap(q=>q.coveredIds));
 const missing=items.filter(i=>!coveredIds.has(i.id)&&!(Number(i.install_cost_cents)>0)).sort((a,b)=>(a.itemnumber||'').localeCompare(b.itemnumber||'',undefined,{numeric:true}));
 const totalCost=quotes.reduce((sum,q)=>sum+q.cost,0);
 const totalSell=quotes.reduce((sum,q)=>sum+q.sell,0);
 return <section className="install-page">
  <InstallPlanPanel content={props.plan} save={props.savePlan}/>
  <div className="section-title"><h2>Installation quotes</h2>
   <button className="primary" onClick={()=>{setMessage('');setSelected('project-install:'+parent+':'+crypto.randomUUID());}}>Add install quote</button>
  </div>
  {message&&<p role="status">{message}</p>}
  {quotes.length?<div className="item-table-wrap"><table className="item-table">
   <thead><tr><th>Quote</th><th>Install cost</th><th>Markup</th><th>Install sell</th><th>Covered equipment</th><th/></tr></thead>
   <tbody>{quotes.map(q=>{
    const covered=items.filter(item=>q.coveredIds.includes(item.id));
    return <tr key={q.id}><td><strong>{q.name}</strong>{q.plan&&<PlanInfo value={q.plan}/>}</td><td>{dollars(q.cost)}</td>
    <td>{q.cost&&q.sell?((q.sell/q.cost-1)*100).toFixed(2)+'%':'—'}</td>
    <td>{q.sell?dollars(q.sell):'Included in equipment'}</td>
    <td>{covered.length?<details><summary>{covered.length} {covered.length===1?'item':'items'}</summary>
    {covered.map(item=><p key={item.id}>{item.itemnumber} · {item.manufacturer} {item.name}</p>)}</details>:'No items selected'}</td>
    <td><button aria-label={'Edit '+q.name} onClick={()=>{setMessage('');setSelected(q.id);}}>Edit</button></td></tr>
   })}</tbody>
   <tfoot><tr><th scope="row">Quote totals</th><td>{dollars(totalCost)}</td><td/><td>{dollars(totalSell)}</td><td colSpan={2}/></tr></tfoot>
  </table></div>:<p>No installation quotes saved yet.</p>}
  <p>Quote costs are included in landed net. Install sell is added once to equipment sell. Itemized installation stays on the equipment list.</p>
 <section className="uncovered"><h3>Equipment without installation coverage ({missing.length})</h3>
 {missing.length?<><p>These items have no installation quote or itemized install cost.</p>
 <div className="item-table-wrap"><table className="item-table"><thead><tr><th>Item</th><th>Factory</th><th>Equipment</th></tr></thead><tbody>
 {missing.map(i=><tr key={i.id}><td><button onClick={()=>props.openItem(i.id)}>{i.itemnumber||'Open item'}</button></td><td>{i.manufacturer||'Unassigned'}</td><td>{i.name}</td></tr>)}</tbody></table></div></>:<p>{items.length?'All equipment is accounted for.':'No equipment added yet.'}</p>}</section>
 </section>;
}

function InstallQuoteEditor({parent, items, quotes, quote, quoteId, save, close, onSaved}: Props & {close:()=>void;
 quote?:SavedInstallQuote; quoteId:string; onSaved:(message:string)=>void;
}) {
 const [itemSort,setItemSort]=useState('item');
 const [selectedFactories,setSelectedFactories]=useState<string[]>([]);
 const factories=factoryOptions(items);
 const matchesFactory=(item:Item)=>matchesFactories(item,selectedFactories);
 const sortedItems=items.filter(matchesFactory).sort((a,b)=>{
  const byNumber=(a.itemnumber||'').localeCompare(b.itemnumber||'',undefined,{numeric:true,sensitivity:'base'});
  if(itemSort==='manufacturer')return (a.manufacturer||'').localeCompare(b.manufacturer||'',undefined,{sensitivity:'base'})||byNumber;
  return byNumber;
 });
 const otherQuotes=new Map(quotes.filter(entry=>entry.id!==quoteId).flatMap(entry=>entry.coveredIds.map(id=>[id,entry.name] as const)));
 const eligible = items.filter(item => !(Number(item.install_cost_cents) > 0) && !otherQuotes.has(item.id));
 const covered = new Set(quote?.coveredIds);
 const [plan,setPlan]=useState(quote?.plan||{});
 const [name,setName]=useState(quote?.name||'');
 const [cost, setCost] = useState(quote ? (quote.cost / 100).toFixed(2) : '');
 const [sell, setSell] = useState(quote ? (quote.sell / 100).toFixed(2) : '');
 const [markup, setMarkup] = useState('');
 const [ids, setIds] = useState(() => eligible.filter(item => covered.has(item.id)).map(item => item.id));
 const [error, setError] = useState('');
 const saving = useRef(false);
 function readAmount(value:string,label:string) {
  const amount=value.trim().replace(/^\$\s*/, '');
  const normalized=/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(amount) ? amount.replace(/,/g,'') : amount;
  try {
   const cents=moneyCents(normalized);
   if (cents!==null) return cents;
  } catch { /* Show the field name in the validation message. */ }
  throw Error('Enter a valid '+label+'.');
 }
 const [busy, setBusy] = useState(false);
 async function submit(remove = false) {
  if (saving.current) return;
  saving.current = true;
  setBusy(true);
  setError('');
  try {
   if (!remove && !name.trim()) throw Error('Enter a quote name.');
   if (!remove && !ids.length) throw Error('Select at least one covered item.');
   await save(remove
    ? {action:'projectInstallQuote', id:parent, quoteKey:quoteId, remove:'yes'}
    : {action:'projectInstallQuote', id:parent, quoteKey:quoteId, name:name.trim(), cost:(readAmount(cost,"installation cost")/100).toFixed(2), sell:((markup.trim()?markedUpCents(readAmount(cost,"installation cost"), Number(markup)):readAmount(sell,"customer sell price"))/100).toFixed(2), plan:JSON.stringify(plan),coveredIds:JSON.stringify(ids)});
   onSaved(remove?'Installation quote removed.':'Installation quote saved.');
  } catch (err) {
   setError(err instanceof Error && err.name !== 'TimeoutError'
    ? err.message
    : 'The save could not be confirmed. Refresh the page and check the quote before retrying.');
  } finally {
   saving.current = false;
   setBusy(false);
  }
 }
 function applyMarkup() {
  try {
   const cents = readAmount(cost,"installation cost");
   if (!markup.trim()) throw Error('Enter installation cost and markup.');
   setSell((markedUpCents(cents, Number(markup)) / 100).toFixed(2));
   setError('');
  } catch (err) {
   setError(err instanceof Error ? err.message : 'Check the installation markup.');
  }
 }
 return <div className="modal-backdrop" onClick={() => { if (!busy) close(); }}>
  <section className="modal project-installation install-dialog" role="dialog" aria-modal="true" aria-labelledby="installation-heading"
   onClick={event => event.stopPropagation()}
   onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); close(); } }}>
  <div className="section-title"><h2 id="installation-heading">{quote?'Edit installation quote':'Add installation quote'}</h2></div>
  {quote && <div className="net-total-row">
   <span>Quote cost <b>{dollars(quote.cost)}</b></span>
   <span>Quote sell <b>{dollars(quote.sell)}</b></span>
   <span>Quote profit <b>{dollars(quote.sell - quote.cost)}</b></span>
   <span>Quote margin <b>{quote.sell > 0 ? ((quote.sell - quote.cost) / quote.sell * 100).toFixed(2) + '%' : '—'}</b></span>
  </div>}
  <form noValidate aria-busy={busy} onSubmit={event => {event.preventDefault(); void submit();}}>
   <p>Enter the lump sum once and select the items it covers. Keep separate install costs on the other items. Install markup applies to this quote’s install cost. Enter a sell price of 0 if the customer price already includes this quote in the equipment lines.</p>
   <PlanFields value={plan} change={setPlan}/>
   <label>Quote name <input autoFocus required maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></label>
   <div className="net-total-row">
    <label>Install cost <input required inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)}/></label>
    <label>Customer sell price <input required inputMode="decimal" value={sell} onChange={event => {setSell(event.target.value);setMarkup('');}}/></label>
    <label>Markup % install <input type="number" min="0" step="any" value={markup} onChange={event => setMarkup(event.target.value)}/></label>
    <button type="button" onClick={applyMarkup}>Calculate sell price</button>
   </div>
   <fieldset disabled={busy}><legend>Covered equipment · {ids.length} selected</legend>
    <div className="equipment-buttons">
     <button type="button" onClick={() => { setIds(current => [...new Set([...current,...eligible.filter(matchesFactory).map(item=>item.id)])]); setError(""); }}>{selectedFactories.length?"Select eligible in filtered list":"Select all eligible"}</button>
     <button type="button" onClick={() => { setIds([]); setError(""); }}>Clear selection</button>
    </div>
    <div className="equipment-buttons">
     <details className="factory-filter"><summary>Factories: {selectedFactories.length?selectedFactories.length+' selected':'All'}</summary>
      <div className="factory-filter-options">
       <button type="button" onClick={()=>setSelectedFactories([])}>All factories</button>
       {factories.map(factory=><label key={factory}><input type="checkbox" checked={selectedFactories.includes(factoryKey(factory))}
        onChange={event=>setSelectedFactories(current=>event.target.checked?[...current,factoryKey(factory)]:current.filter(value=>value!==factoryKey(factory)))}/>{factory||'Manufacturer not entered'}</label>)}
      </div>
     </details>
     <label>Sort covered equipment by <select value={itemSort} onChange={event=>setItemSort(event.target.value)}><option value="item">Item number</option><option value="manufacturer">Manufacturer</option></select></label></div>
    <ul>{sortedItems.map(item => {
     const itemizedCost = Number(item.install_cost_cents) > 0;
     const otherQuote=otherQuotes.get(item.id);
     return <li key={item.id}><label>
      <input type="checkbox" checked={ids.includes(item.id)} disabled={itemizedCost||!!otherQuote} onChange={event => setIds(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>
      <strong>{item.itemnumber || 'No item number'}</strong> · {item.manufacturer || 'Manufacturer not entered'} · {item.name}{itemizedCost && ' · Itemized install'}{otherQuote && ' · On '+otherQuote}
     </label></li>;
    })}</ul>
   </fieldset>
   <div className="equipment-buttons">
    <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save install quote'}</button>
    <button type="button" disabled={busy} onClick={close}>Back to quotes</button>
    {quote && <button type="button" disabled={busy} onClick={async () => {
     if (window.confirm('Remove the project installation quote?')) await submit(true);
    }}>Remove install quote</button>}
   </div>
   {error && <p className="closeout-warning" role="alert">{error}</p>}
  </form>
  </section></div>;
}
