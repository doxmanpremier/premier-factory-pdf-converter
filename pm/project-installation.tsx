'use client';

import {useEffect,useRef,useState} from 'react';
import {dollars, markedUpCents, moneyCents, ProjectInstallQuote} from '../lib/pricing';

type Item = {id: string; itemnumber: string | null; name: string; manufacturer?: string | null; install_cost_cents?: number | null};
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
 const [saved, setSaved] = useState(false);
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
  setSaved(false);
  setError('');
  try {
   if (!remove && !ids.length) throw Error('Select at least one covered item.');
   await save(remove
    ? {action:'projectInstallQuote', id:parent, remove:'yes'}
    : {action:'projectInstallQuote', id:parent, cost:(readAmount(cost,"installation cost")/100).toFixed(2), sell:(readAmount(sell,"customer sell price")/100).toFixed(2), coveredIds:JSON.stringify(ids)});
   if (remove) close();
   else setSaved(true);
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
  <form noValidate aria-busy={busy} onSubmit={event => {event.preventDefault(); void submit();}}>
   <p>Enter the lump sum once and select the items it covers. Keep separate install costs on the other items. Enter a sell price of 0 if the customer price already includes this quote in the equipment lines.</p>
   <div className="net-total-row">
    <label>Install cost <input required inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)}/></label>
    <label>Customer sell price <input required inputMode="decimal" value={sell} onChange={event => setSell(event.target.value)}/></label>
    <label>Markup % <input type="number" min="0" step="any" value={markup} onChange={event => setMarkup(event.target.value)}/></label>
    <button type="button" onClick={applyMarkup}>Calculate sell price</button>
   </div>
   <fieldset disabled={busy}><legend>Covered equipment · {ids.length} selected</legend>
    <div className="equipment-buttons">
     <button type="button" onClick={() => { setIds(eligible.map(item => item.id)); setSaved(false); setError(""); }}>Select all eligible</button>
     <button type="button" onClick={() => { setIds([]); setSaved(false); setError(""); }}>Clear selection</button>
    </div>
    <ul>{items.map(item => {
     const itemizedCost = Number(item.install_cost_cents) > 0;
     return <li key={item.id}><label>
      <input type="checkbox" checked={ids.includes(item.id)} disabled={itemizedCost} onChange={event => setIds(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>
      <strong>{item.itemnumber || 'No item number'}</strong> · {item.manufacturer || 'Manufacturer not entered'} · {item.name}{itemizedCost && ' · Itemized install'}
     </label></li>;
    })}</ul>
   </fieldset>
   <div className="equipment-buttons">
    <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save install quote'}</button>
    <button type="button" disabled={busy} onClick={() => close()}>Close</button>
    {quote && <button type="button" disabled={busy} onClick={async () => {
     if (window.confirm('Remove the project installation quote?')) await submit(true);
    }}>Remove install quote</button>}
   </div>
   {error && <p className="closeout-warning" role="alert">{error}</p>}
   {saved && <p role="status">Installation quote saved.</p>}
  </form>
 </dialog>;
}
