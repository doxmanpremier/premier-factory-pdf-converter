'use client';

import {useRef,useState} from 'react';
import {dollars, markedUpCents, moneyCents, SavedInstallQuote} from '../lib/pricing';

type Item = {id: string; itemnumber: string | null; name: string; manufacturer?: string | null; install_cost_cents?: number | null};
type Props = {
 parent: string;
 items: Item[];
 quotes: SavedInstallQuote[];
 close: () => void;
 save: (values: Record<string, string>) => Promise<void>;
};

export default function ProjectInstallation(props: Props) {
 const {parent,items,quotes,close}=props;
 const [selected,setSelected]=useState<string|null>(null);
 const [message,setMessage]=useState('');
 if(selected)return <InstallQuoteEditor key={selected} {...props} quoteId={selected}
  quote={quotes.find(quote=>quote.id===selected)} close={()=>setSelected(null)}
  onSaved={text=>{setMessage(text);setSelected(null);}}/>;
 const availableIds=new Set(items.map(item=>item.id));
 return <div className="modal-backdrop" onClick={close}>
  <section className="modal project-installation install-dialog" role="dialog" aria-modal="true" aria-labelledby="install-quotes-title"
   onClick={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape')close();}}>
   <div className="section-title"><h2 id="install-quotes-title">Installation quotes</h2>
    <button type="button" autoFocus onClick={()=>{setMessage('');setSelected('project-install:'+parent+':'+crypto.randomUUID());}}>Add install quote</button>
   </div>
   {message&&<p role="status">{message}</p>}
   {quotes.length?<table className="item-table"><thead><tr><th>Saved quote</th><th>Cost</th><th>Sell</th><th>Covered items</th><th>Edit</th></tr></thead>
    <tbody>{quotes.map(quote=><tr key={quote.id}><th scope="row">{quote.name}</th><td>{dollars(quote.cost)}</td><td>{dollars(quote.sell)}</td><td>{quote.coveredIds.filter(id=>availableIds.has(id)).length}</td><td>
     <button type="button" aria-label={'Edit '+quote.name} onClick={()=>{setMessage('');setSelected(quote.id);}}>Edit</button>
    </td></tr>)}</tbody></table>:<p>No installation quotes saved yet.</p>}
   <button type="button" onClick={close}>Close</button>
  </section>
 </div>;
}

function InstallQuoteEditor({parent, items, quotes, quote, quoteId, save, close, onSaved}: Props & {
 quote?:SavedInstallQuote; quoteId:string; onSaved:(message:string)=>void;
}) {
 const [itemSort,setItemSort]=useState('item');
 const [selectedFactories,setSelectedFactories]=useState<string[]>([]);
 const factories=[...new Set(items.map(item=>item.manufacturer||''))].sort((a,b)=>a.localeCompare(b));
 const matchesFactory=(item:Item)=>!selectedFactories.length||selectedFactories.includes(item.manufacturer||'');
 const sortedItems=items.filter(matchesFactory).sort((a,b)=>{
  const byNumber=(a.itemnumber||'').localeCompare(b.itemnumber||'',undefined,{numeric:true,sensitivity:'base'});
  if(itemSort==='manufacturer')return (a.manufacturer||'').localeCompare(b.manufacturer||'',undefined,{sensitivity:'base'})||byNumber;
  return byNumber;
 });
 const otherQuotes=new Map(quotes.filter(entry=>entry.id!==quoteId).flatMap(entry=>entry.coveredIds.map(id=>[id,entry.name] as const)));
 const eligible = items.filter(item => !(Number(item.install_cost_cents) > 0) && !otherQuotes.has(item.id));
 const covered = new Set(quote?.coveredIds);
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
    : {action:'projectInstallQuote', id:parent, quoteKey:quoteId, name:name.trim(), cost:(readAmount(cost,"installation cost")/100).toFixed(2), sell:((markup.trim()?markedUpCents(readAmount(cost,"installation cost"), Number(markup)):readAmount(sell,"customer sell price"))/100).toFixed(2), coveredIds:JSON.stringify(ids)});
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
       {factories.map(factory=><label key={factory}><input type="checkbox" checked={selectedFactories.includes(factory)}
        onChange={event=>setSelectedFactories(current=>event.target.checked?[...current,factory]:current.filter(value=>value!==factory))}/>{factory||'Manufacturer not entered'}</label>)}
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
