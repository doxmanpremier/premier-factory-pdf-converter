'use client';

import {useEffect,useRef,useState} from 'react';
import {dollars, markedUpCents, moneyCents, ProjectInstallQuote} from '../lib/pricing';

type Item = {id: string; itemnumber: string; name: string; install_cost_cents?: number | null};
type Props = {
 parent: string;
 items: Item[];
 quote: ProjectInstallQuote | null;
 close: () => void;
 save: (values: Record<string, string>) => Promise<void>;
};

export default function ProjectInstallation({parent, items, quote, save, close}: Props) {
 const dialog = useRef<HTMLDialogElement>(null);
 useEffect(() => {
  const element = dialog.current;
  if (element && !element.open) element.showModal();
  return () => element?.close();
 }, []);
 const eligible = items.filter(item => !(Number(item.install_cost_cents) > 0));
 const covered = new Set(quote?.coveredIds);
 const coveredCount = items.filter(item => covered.has(item.id)).length;
 const itemized = items.filter(item => !covered.has(item.id) && item.install_cost_cents != null).length;
 const uncovered = items.length - coveredCount - itemized;
 const [cost, setCost] = useState(quote ? (quote.cost / 100).toFixed(2) : '');
 const [sell, setSell] = useState(quote ? (quote.sell / 100).toFixed(2) : '');
 const [markup, setMarkup] = useState('');
 const [ids, setIds] = useState(() => eligible.filter(item => covered.has(item.id)).map(item => item.id));
 const [error, setError] = useState('');
 const saving = useRef(false);
 const [busy, setBusy] = useState(false);
 async function submit(remove = false) {
  if (saving.current) return;
  saving.current = true;
  setBusy(true);
  setError('');
  try {
   await save(remove
    ? {action:'projectInstallQuote', id:parent, remove:'yes'}
    : {action:'projectInstallQuote', id:parent, cost, sell, coveredIds:JSON.stringify(ids)});
   close();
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
   const cents = moneyCents(cost);
   if (cents === null || !markup.trim()) throw Error('Enter installation cost and markup.');
   setSell((markedUpCents(cents, Number(markup)) / 100).toFixed(2));
   setError('');
  } catch (err) {
   setError(err instanceof Error ? err.message : 'Check the installation markup.');
  }
 }
 return <dialog ref={dialog} className="modal project-installation install-dialog" aria-labelledby="installation-heading"
  onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
  <div className="section-title"><h2 id="installation-heading">Installation quote</h2></div>
  {quote && <div className="net-total-row">
   <span>Quote cost <b>{dollars(quote.cost)}</b></span>
   <span>Quote sell <b>{dollars(quote.sell)}</b></span>
   <span>Quote profit <b>{dollars(quote.sell - quote.cost)}</b></span>
   <span>Quote margin <b>{quote.sell > 0 ? ((quote.sell - quote.cost) / quote.sell * 100).toFixed(2) + '%' : '—'}</b></span>
  </div>}
  <p>{coveredCount} covered by quote · {itemized} itemized · {uncovered} without install pricing</p>
  <form aria-busy={busy} onSubmit={event => {event.preventDefault(); void submit();}}>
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
    <button className="primary" disabled={busy || !ids.length}>{busy ? 'Saving…' : 'Save install quote'}</button>
    <button type="button" disabled={busy} onClick={() => close()}>Cancel</button>
    {quote && <button type="button" disabled={busy} onClick={async () => {
     if (window.confirm('Remove the project installation quote?')) await submit(true);
    }}>Remove install quote</button>}
   </div>
   {error && <p role="alert">{error}</p>}
  </form>
 </dialog>;
}
