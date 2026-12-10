 'use client';
import {useState,Fragment} from 'react';
import {pricingFields,pricingSnapshot,moneyCents,markupNeedsRecalculation,landedSell,installationCost,itemPricing,dollars,itemDiscountPercent,percentLabel,itemNetTotals,discountedPostAward} from '../lib/pricing';
export default function InlinePricing({item,entries,save,busy,renderCells}:any){
 const snapshot=pricingSnapshot(item),savedDiscount=itemDiscountPercent(item);
 const [postMode,setPostMode]=useState('manual'),[postDiscount,setPostDiscount]=useState('');
 const initialDraft=()=>Object.fromEntries(pricingFields.map(f=>[f,snapshot[f]===null?'':(snapshot[f]/100).toFixed(2)]));
 const [installMode,setInstallMode]=useState(snapshot.install_mode),[installPercent,setInstallPercent]=useState(snapshot.install_percent==null?'':String(snapshot.install_percent));
 const [draft,setDraft]=useState<Record<string,string>>(initialDraft),[mode,setMode]=useState(snapshot.pricing_mode),[markup,setMarkup]=useState(snapshot.markup_percent==null?'':String(snapshot.markup_percent)),[dirty,setDirty]=useState(false),[sellDirty,setSellDirty]=useState(false),[error,setError]=useState(''),[requestID,setRequestID]=useState('');
 function changed(){setDirty(true);setError('');setRequestID(crypto.randomUUID());}
 const parsed=()=>{const values:any={...Object.fromEntries(pricingFields.map(f=>[f,moneyCents(draft[f])])),install_mode:installMode,install_percent:installMode==='percent'?Number(installPercent):null};if(postMode==='discount')values.post_award_cost_cents=discountedPostAward(values.unit_cost_cents,postDiscount);if(installMode==='percent'){if(!installPercent.trim())throw Error('Enter install percentage.');values.install_cost_cents=snapshot.install_mode==='percent'&&snapshot.install_percent===values.install_percent&&snapshot.unit_cost_cents===values.unit_cost_cents&&snapshot.install_cost_cents!==null?snapshot.install_cost_cents:installationCost({...values,quantity:item.quantity},Number(installPercent));}return values;};
 let recalculate=false,sell:number|null=itemPricing(item,[]).total;try{recalculate=markupNeedsRecalculation(snapshot,{...parsed(),pricing_mode:mode,markup_percent:mode==='markup'?Number(markup):null},sellDirty);if(recalculate)sell=markup.trim()?landedSell({...parsed(),quantity:item.quantity},Number(markup)):null;else if(sellDirty)sell=moneyCents(draft.quoted_total_cents);}catch{sell=null;}
 let preNet:number|null=null,postNet:number|null=null;try{preNet=moneyCents(draft.unit_cost_cents);}catch{}try{postNet=postMode==='discount'?discountedPostAward(preNet,postDiscount):moneyCents(draft.post_award_cost_cents);}catch{}const netTotals=itemNetTotals({...item,unit_cost_cents:preNet,post_award_cost_cents:postNet});
 let calculated=itemPricing(item,[],true);
 try{calculated=itemPricing({...parsed(),quantity:item.quantity,markup_percent:mode==='markup'?Number(markup):null},[],true);}catch{}
 const input=(field:string,label:string,caption?:string)=><label>{caption&&<span>{caption}</span>}<input aria-label={label+' for item '+item.itemnumber} title={label} type="number" min="0" step="0.01" placeholder="Not entered" disabled={busy} value={draft[field]} onChange={e=>{setDraft(d=>({...d,[field]:e.target.value}));changed();}}/></label>;
 async function apply(){try{
  const values=parsed();if((sellDirty||recalculate)&&sell===null)throw Error('Enter valid pricing, quantity and markup.');
  const ok=await save({action:'pricing',id:item.id,type:'pricing_update',...draft,...(postMode==='discount'?{post_award_discount:postDiscount}:{}),install_mode:installMode,install_percent:installPercent,...(installMode==='percent'?{install_cost_cents:(values.install_cost_cents/100).toFixed(2)}:{}),...((sellDirty||recalculate)?{quoted_total_cents:sell===null?'':(sell/100).toFixed(2)}:{}),pricing_mode:mode,markup_percent:markup,expected:JSON.stringify(snapshot),recalculate_sell:recalculate?'yes':'no',landed_markup:'yes',request_id:requestID});
  if(ok)setDirty(false);else setError('Not saved. Review the message above.');
 }catch(e:any){setError(e.message);}}
 const cells={
  unitnet:<td className="price-cell inline-price my-net-pair">
   <div className="unit-net-row">
    {input('unit_cost_cents','Pre-award unit net','Pre')}
    {postMode==='manual'?input('post_award_cost_cents','Post-award unit net','Post'):
     <div className="unit-net-result"><span>Post</span><strong>{postNet===null?'—':dollars(postNet)}</strong></div>}
    <button type="button" disabled={busy} aria-pressed={postMode==='discount'}
     aria-label={'Use post-award percentage discount for item '+item.itemnumber}
     title={savedDiscount===null?'Set post-award discount':('Saved discount: '+percentLabel(savedDiscount)+' off pre-award')}
     onClick={()=>{
      if(postMode==='manual'){
       setPostDiscount(savedDiscount===null?'':String(savedDiscount));
       setPostMode('discount');
      }else setPostMode('manual');
      changed();
     }}>{savedDiscount===null?'%':percentLabel(savedDiscount)}</button>
   </div>
   {postMode==='discount'&&<label className="unit-net-discount-editor"><span>Discount %</span><input aria-label={'Post-award discount percentage for item '+item.itemnumber} type="number" min="0" max="100" step="any" disabled={busy} value={postDiscount} onChange={e=>{setPostDiscount(e.target.value);changed();}}/></label>}
  </td>,
  totalnet:<td className="price-cell my-total-net"><small>Qty: {item.quantity??'Not entered'}</small><div>Pre: <strong>{netTotals.pre===null?'Not entered':dollars(netTotals.pre)}</strong></div><div>Post: <strong>{netTotals.post===null?'Not entered':dollars(netTotals.post)}</strong></div></td>,
  freight:<td className="price-cell inline-price">{input('freight_cost_cents','Freight net (whole line)')}</td>,
  install:<td className="price-cell inline-price"><select aria-label={'Install pricing mode for item '+item.itemnumber} value={installMode} disabled={busy} onChange={e=>{setInstallMode(e.target.value);changed();}}><option value="manual">Net $</option><option value="percent">% of net</option></select>{installMode==='manual'?input('install_cost_cents','Install net (whole line)'):<><input aria-label={'Install percentage for item '+item.itemnumber} type="number" min="0" step="any" value={installPercent} disabled={busy} onChange={e=>{setInstallPercent(e.target.value);changed();}}/><span title="Calculated install net">{(()=>{try{return dollars(parsed().install_cost_cents);}catch{return '-';}})()}</span></>}</td>,
  landedcost:<td className="price-cell"><strong>{calculated.landedCost===null?'Not entered':dollars(calculated.landedCost)}</strong></td>,
  markup:<td className="price-cell inline-price"><input aria-label={'Markup percentage for item '+item.itemnumber} title="Markup on pre-award equipment, freight and installation" type="number" min="0" step="any" placeholder="Optional" disabled={busy} value={mode==='markup'?markup:''} onChange={e=>{setMarkup(e.target.value);setSellDirty(true);setMode(e.target.value===''?'manual':'markup');changed();}}/></td>,
  sell:<td className="price-cell inline-price"><strong>{calculated.total===null?'Not entered':dollars(calculated.total)}</strong>
 {dirty&&<><div className="inline-price-save"><button type="button" className="primary" disabled={busy} onClick={apply}>Apply</button><button type="button" disabled={busy} onClick={()=>{setDraft(initialDraft());setPostMode('manual');setPostDiscount('');setInstallMode(snapshot.install_mode);setInstallPercent(snapshot.install_percent==null?'':String(snapshot.install_percent));setMode(snapshot.pricing_mode);setMarkup(snapshot.markup_percent==null?'':String(snapshot.markup_percent));setDirty(false);setSellDirty(false);setError('');}}>Cancel</button></div></>}{error&&<small role="alert" className="error">{error}</small>}</td>,
 };
 return renderCells?renderCells(cells):<>{Object.entries(cells).map(([key,cell])=><Fragment key={key}>{cell}</Fragment>)}</>;
}
