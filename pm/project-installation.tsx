'use client';

import {useState} from 'react';
import {dollars, markedUpCents, moneyCents, ProjectInstallQuote} from '../lib/pricing';

type Item = {id: string; itemnumber: string; name: string; install_cost_cents?: number | null};
type Props = {
 parent: string;
 items: Item[];
 quote: ProjectInstallQuote | null;
 busy: boolean;
 save: (values: Record<string, string>, file?: File, onError?: (message: string) => void) => Promise<boolean>;
};

export default function ProjectInstallation({parent, items, quote, busy, save}: Props) {
 const [editing, setEditing] = useState(false);
 const [cost, setCost] = useState('');
 const [sell, setSell] = useState('');
 const [markup, setMarkup] = useState('');
 const [ids, setIds] = useState<string[]>([]);
 const [error, setError] = useState('');
 const eligible = items.filter(item => !(Number(item.install_cost_cents) > 0));
 const covered = new Set(quote?.coveredIds);
 const coveredCount = items.filter(item => covered.has(item.id)).length;
 const itemized = items.filter(item => !covered.has(item.id) && item.install_cost_cents != null).length;
 const uncovered = items.length - coveredCount - itemized;
 function edit() {
  setCost(quote ? (quote.cost / 100).toFixed(2) : '');
  setSell(quote ? (quote.sell / 100).toFixed(2) : '');
  setIds(eligible.filter(item => covered.has(item.id)).map(item => item.id));
  setMarkup('');
  setError('');
  setEditing(true);
 }
 async function submit() {
  setError('');
  if (await save({action:'projectInstallQuote', id:parent, cost, sell, coveredIds:JSON.stringify(ids)}, undefined, setError)) setEditing(false);
 }
 function applyMarkup() {
  try {
   const cents = moneyCents(cost);
   if (cents === null || !markup.trim()) throw Error('Enter installation cost and markup.');
   setSell((markedUpCents(cents, Number(markup)) / 100).toFixed(2));
   setError('');
  } catch (err) {
   setError(err instanceof Error ? err.message : 'Check the installation markup.');
  }
 }
 return <section className="net-totals project-installation" aria-label="Project installation">
  <div className="section-title"><h2>Project installation</h2>
   {!editing && <button type="button" disabled={busy} onClick={edit}>{quote ? 'Edit install quote' : 'Add install quote'}</button>}
  </div>
  {quote && <div className="net-total-row">
   <span>Quote cost <b>{dollars(quote.cost)}</b></span>
   <span>Quote sell <b>{dollars(quote.sell)}</b></span>
   <span>Quote profit <b>{dollars(quote.sell - quote.cost)}</b></span>
   <span>Quote margin <b>{quote.sell > 0 ? ((quote.sell - quote.cost) / quote.sell * 100).toFixed(2) + '%' : '—'}</b></span>
  </div>}
  <p>{coveredCount} covered by quote · {itemized} itemized · {uncovered} without install pricing</p>
  {quote && coveredCount > 0 && !editing && <details><summary>View covered equipment</summary><ul>{items.filter(item => covered.has(item.id)).map(item => <li key={item.id}>{item.itemnumber} {item.name}</li>)}</ul></details>}
  {editing && <form onSubmit={event => {event.preventDefault(); void submit();}}>
   <p>Enter the lump sum once and select the items it covers. Keep separate install costs on the other items. Enter a sell price of 0 if the customer price already includes this quote in the equipment lines.</p>
   <div className="net-total-row">
    <label>Install cost <input required inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)}/></label>
    <label>Customer sell price <input required inputMode="decimal" value={sell} onChange={event => setSell(event.target.value)}/></label>
    <label>Markup % <input type="number" min="0" step="any" value={markup} onChange={event => setMarkup(event.target.value)}/></label>
    <button type="button" onClick={applyMarkup}>Calculate sell price</button>
   </div>
   <fieldset><legend>Covered equipment</legend>
    <div className="equipment-buttons">
     <button type="button" onClick={() => setIds(eligible.map(item => item.id))}>Select all eligible</button>
     <button type="button" onClick={() => setIds([])}>Clear selection</button>
    </div>
    <ul>{items.map(item => {
     const itemizedCost = Number(item.install_cost_cents) > 0;
     return <li key={item.id}><label>
      <input type="checkbox" checked={ids.includes(item.id)} disabled={itemizedCost} onChange={event => setIds(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>
      {item.itemnumber} {item.name}{itemizedCost && ' · Itemized install'}
     </label></li>;
    })}</ul>
   </fieldset>
   <div className="equipment-buttons">
    <button className="primary" disabled={busy || !ids.length}>Save install quote</button>
    <button type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    {quote && <button type="button" disabled={busy} onClick={async () => {
     if (window.confirm('Remove the project installation quote?') && await save({action:'projectInstallQuote', id:parent, remove:'yes'}, undefined, setError)) setEditing(false);
    }}>Remove install quote</button>}
   </div>
   {error && <p role="alert">{error}</p>}
  </form>}
 </section>;
}
