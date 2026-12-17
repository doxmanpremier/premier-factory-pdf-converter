'use client';
import {useState,useEffect,useMemo,Fragment,type ReactNode} from 'react';
import {Plus,Settings2,List,LayoutGrid,GripVertical,ArrowUp,ArrowDown,FileText,X} from 'lucide-react';
import {useScopedState} from './use-scoped-state';
import EquipmentBoard from './equipment-board';
import QuickAdd from './quick-add';
import NextAction from './next-action';
import InlinePricing from './inline-pricing';
import PricingTotals from './pricing-totals';
import {factoryKey,factoryOptions,matchesFactories,pricingSnapshot,installationSchedule,type SavedInstallQuote} from '../lib/pricing';
import {itemPricing,itemNetTotals,dollars} from '../lib/pricing';
import {sortListEquipment,sortEquipment} from '../lib/board-order';
import EquipmentImport from './equipment-import';
import PricingConversionPrompt from './pricing-conversion-prompt';

import {equipmentExportGrid} from '../lib/equipment-import';
import BulkActions from './bulk-actions';
import {emailDetails,latestItemUpdates} from '../lib/latest-notes';
import {cleanExcerpt,nextTask} from '../lib/activity';
import ItemUpdatePreview from './item-update-preview';
import {isImportedSpecification,itemWorkFlags} from '../lib/project-insights';
import {selectionForVisible} from '../lib/workspace';
import {orderedItems,moveItem} from '../lib/item-order';
export function statusSurface(color:string){return '#'+[1,3,5].map(i=>Math.round(parseInt(color.slice(i,i+2),16)*0.24+255*0.76).toString(16).padStart(2,'0')).join('');}
export function statusInk(color:string){const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2]>0.179?'#000000':'#ffffff';}
import {defaultStatuses,statusesFor,projectScope} from '../lib/stages';
export {defaultStatuses,statusesFor} from '../lib/stages';

const tablePresets=[['equipment','Equipment'],['purchasing','Purchasing & deliveries'],['pricing','Pricing'],['all','Full spreadsheet']] as const;
const editableColumns=['quantity','category','manufacturer','model','spec','installcoverage','status','drawings','quote','po','shipping','receiving','installdate','actions','unitnet','totalnet','freight','install','landedcost','markup','sell','profit'];
const columnLabels:Record<string,string>={quantity:'Quantity',category:'Category',manufacturer:'Manufacturer',model:'Model number',spec:'Spec',installcoverage:'Install accounted for?',status:'Status',drawings:'Shop drawings needed',quote:'Quote number',shipping:'Shipping to',receiving:'Expected receiving date',installdate:'Install date',actions:'Item actions',unitnet:'My net / unit',totalnet:'My total net',freight:'Freight',install:'Install',landedcost:'My landed cost',markup:'Markup %',sell:'Sell net',profit:'Profit $'};
type SavedEquipmentView={id:string;name:string;hiddenColumns:string[];columnOrder?:string[]};

export default function Equipment({installation,entries,parent,query,save,busy,open,setModal,controls,board=false,onBoardChange,filters,onFiltersChange}:any){
 const quoting=projectScope(entries,parent)!=='awarded';const numberField=quoting?'quote_number':'po_number',numberLabel=quoting?'Quote number':'PO number',numberShort=quoting?'quote':'PO';
 const [settings,setSettings]=useState(false),[selected,setSelected]=useState(statusesFor(entries,projectScope(entries,parent))[0].name),[color,setColor]=useState(statusesFor(entries,projectScope(entries,parent))[0].color),[label,setLabel]=useState(statusesFor(entries,projectScope(entries,parent))[0].name),[custom,setCustom]=useState(false),[message,setMessage]=useState(''),[importing,setImporting]=useState(false),[selectedIDs,setSelectedIDs]=useState<string[]>([]),[deleteOpen,setDeleteOpen]=useState(false),[replacement,setReplacement]=useState('');

 function toggle(id:string){setSelectedIDs(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);}
 function selectPO(po:string,field=numberField){setSelectedIDs(entries.filter((i:any)=>i.kind==='item'&&i.parent===parent&&i[field]===po).map((i:any)=>i.id));}
 const {work,stageFilter,manufacturerFilter}=filters;const sort=board?(filters.sort||'manual'):(filters.listSort||'itemnumber');const setWork=(work:string)=>onFiltersChange({...filters,work}),setStageFilter=(stageFilter:string)=>onFiltersChange({...filters,stageFilter}),setManufacturerFilter=(manufacturerFilter:string)=>onFiltersChange({...filters,manufacturerFilter}),setSort=(sort:string)=>onFiltersChange({...filters,[board?'sort':'listSort']:sort});
 const installQuotes:SavedInstallQuote[]=installation?.quotes??[];
 const schedule=useMemo(()=>installationSchedule(installQuotes),[installQuotes]);
 const selectedInstallQuote=installQuotes.find(quote=>quote.id===filters.installFilter);
 const installFilter=selectedInstallQuote?.id??(['yes','no'].includes(filters.installFilter)?filters.installFilter:'all');
 const selectedInstallItems=new Set(selectedInstallQuote?.coveredIds);
 const installSource=(item:{id:string;install_cost_cents?:number|null})=>
  installation?.covered.has(item.id)?'quote':Number(item.install_cost_cents)>0?'itemized':null;
 const savedFactories:string[]=Array.isArray(filters.factories)?filters.factories:manufacturerFilter&&manufacturerFilter!=='all'?[manufacturerFilter]:[];
 const factorySelection=[...new Set(savedFactories.map(factoryKey))];
 const columnKeys=quoting?['select','number','quantity','category','manufacturer','model','spec','installcoverage','status','drawings','po','shipping','receiving','installdate','actions','unitnet','totalnet','freight','install','landedcost','markup','sell','profit']:['select','number','quantity','category','manufacturer','model','spec','installcoverage','status','drawings','quote','po','shipping','receiving','installdate','actions','unitnet','totalnet','freight','install','landedcost','markup','sell','profit'];
 const [viewState,saveViewState]=useScopedState('equipment-table-views',{view:'',filters:{savedViews:[] as SavedEquipmentView[]}});
 const savedViews=Array.isArray(viewState.filters?.savedViews)?viewState.filters.savedViews:[];
 const requestedView=viewState.view||filters.tableView;
 const savedView=savedViews.find(view=>view.id===requestedView);
 const preset=tablePresets.find(([key])=>key===requestedView)?.[0]??'equipment';
 const tableView=savedView?'custom':preset;
 const [zoomState,saveZoom]=useScopedState('equipment-list-zoom',{view:'',filters:{percent:100}});
 const zoom=Math.max(60,Math.min(150,Number(zoomState.filters?.percent)||100));
 const [draftColumns,setDraftColumns]=useState<string[]|null>(null);
 const [draftOrder,setDraftOrder]=useState<string[]|null>(null);
 const [newViewName,setNewViewName]=useState<string|null>(null);
 const [viewFeedback,setViewFeedback]=useState('');
 const presetHidden=editableColumns.filter(key=>key==='spec'||(preset==='equipment'?!['quantity','category','manufacturer','model','spec','installcoverage','status','po','shipping','receiving','installdate','actions'].includes(key):preset==='purchasing'?['unitnet','totalnet','freight','install','landedcost','markup','sell','profit'].includes(key):preset==='pricing'?['model','status','drawings','quote','po','shipping','receiving','installdate'].includes(key):false));
 const hiddenForView=draftColumns??(savedView
  ? savedView.columnOrder?.includes('spec')?savedView.hiddenColumns:[...savedView.hiddenColumns,'spec']
  : !viewState.view&&Array.isArray(filters.hiddenColumns)?[...filters.hiddenColumns,'spec']:presetHidden);
 const preferredOrder=draftOrder??savedView?.columnOrder??[];
 const orderedColumns=[...new Set([...preferredOrder.filter(key=>editableColumns.includes(key)),...editableColumns])];
 const visibleColumns=['select','number',...orderedColumns.filter(key=>columnKeys.includes(key)&&!hiddenForView.includes(key))];
 function renderColumns(cells:Record<string,ReactNode>){
  return visibleColumns.map(key=><Fragment key={key}>{cells[key]}</Fragment>);
 }
 function selectView(id:string){
  saveViewState({view:id});
  setDraftColumns(null);
  setDraftOrder(null);
  setNewViewName(null);
  setViewFeedback('');
 }
 function saveEquipmentView(update=false){
  const name=update?savedView?.name:newViewName?.trim();
  if(!name){setViewFeedback('Enter a view name.');return;}
  if(!update&&(savedViews.some(view=>view.name.toLowerCase()===name.toLowerCase())||tablePresets.some(([,label])=>label.toLowerCase()===name.toLowerCase()))){
   setViewFeedback('That view name is already in use.');
   return;
  }
  const id=update&&savedView?savedView.id:crypto.randomUUID();
  const view={id,name,hiddenColumns:[...hiddenForView],columnOrder:orderedColumns};
  saveViewState({view:id,filters:{savedViews:update?savedViews.map(existing=>existing.id===id?view:existing):[...savedViews,view]}});
  setDraftColumns(null);
  setDraftOrder(null);
  setNewViewName(null);
  setViewFeedback('View saved for all projects.');
 }
 const [pricingImport,setPricingImport]=useState(false);
 const [exporting,setExporting]=useState(false);
 const [editing,setEditing]=useState<{id:string,field:string,value:string}|null>(null);
 const today=new Date().toLocaleDateString('en-CA');
 function matchesWork(i:any){const flags=itemWorkFlags(i,entries,today,statuses.find((s:any)=>(s.content||s.name)==='Installed')?.name,statuses.find((s:any)=>(s.content||s.name)==='Received at warehouse')?.name);if(work==='missingPricing')return flags.missingPricing;if(work==='awaitingDrawings')return flags.awaitingDrawings;if(work==='overdue')return flags.overdue;const overdue=entries.some((t:any)=>t.kind==='task'&&t.parent===i.id&&t.stage!=='done'&&t.date&&t.date<today);return work==='all'||work==='open'&&i.stage!==(statuses.find((s:any)=>(s.content||s.name)==='Installed')?.name||'Installed')||work==='attention'&&(['Needs attention','Not complete','Pending submittals'].map(base=>statuses.find((s:any)=>(s.content||s.name)===base)?.name||base).includes(i.stage)||overdue)||work==='drawings'&&i.shop_drawings==='yes'||work==='noPO'&&!i[numberField]||work==='overdue'&&overdue;}

 const statuses=statusesFor(entries,projectScope(entries,parent));const allUnits=orderedItems(entries,parent);const units=allUnits.filter((i:any)=>[i.name,i.itemnumber,i.manufacturer,i.model,i.quote_number,i.po_number].join(' ').toLowerCase().includes(query.toLowerCase())).filter((i:any)=>matchesWork(i)&&(stageFilter==='all'||i.stage===stageFilter)&&matchesFactories(i,factorySelection)&&(selectedInstallQuote?selectedInstallItems.has(i.id):installFilter==="all"||(installFilter==="yes")===!!installSource(i)));units.splice(0,units.length,...(board?sortEquipment(units,sort):sortListEquipment(units,statuses,sort)));
 const priceMap=new Map<string,ReturnType<typeof itemPricing>>(allUnits.map((i:any)=>[i.id,itemPricing(i,entries,true)]));const priced=units.filter((i:any)=>priceMap.get(i.id)!.total!==null);const costed=units.filter((i:any)=>priceMap.get(i.id)!.cost!==null);const customerTotal=priced.reduce((n:number,i:any)=>n+priceMap.get(i.id)!.total!,0),myTotal=costed.reduce((n:number,i:any)=>n+priceMap.get(i.id)!.cost!,0);const complete=units.length>0&&priced.length===units.length&&costed.length===units.length;
 const specs=useMemo(()=>{
  const result=new Map<string,string>();
  for(const entry of entries){
   if(!isImportedSpecification(entry))continue;
   const text=String(entry.content??'').match(/(?:^|\n\n)Specification:\r?\n([\s\S]*?)(?=\r?\n\r?\n(?:Accessory \/ option|Factory discount|Spreadsheet notes:|Special:)|$)/)?.[1]?.trim();
   if(text)result.set(entry.parent,text);
  }
  return result;
 },[entries]);
 const recentNotes=useMemo(()=>latestItemUpdates(entries),[entries]);
 function notePreview(i:any){const entry=recentNotes.get(i.id);return entry?<ItemUpdatePreview key={entry.id} entry={entry} itemNumber={i.itemnumber} entries={entries}/>:null;}
 function status(i:any){return statuses.find((s:any)=>s.name===i.stage)||{name:i.stage||'Pending quote',color:'#737d89'};}
 const selector=(i:any)=><select aria-label={'Status for '+i.itemnumber} className="status-select" style={{color:statusInk(status(i).color),borderColor:'currentColor',background:status(i).color}} value={i.stage||'Pending quote'} disabled={busy} onChange={e=>save({action:'status',id:i.id,stage:e.target.value})}>{statuses.map((s:any)=><option key={s.name} value={s.name}>{s.name}</option>)}</select>;
 function cell(i:any,field:string,label:string){const active=editing?.id===i.id&&editing?.field===field;async function commit(){if(!editing)return;const value=editing.value.trim();if(value!==String(i[field]??'')){if(!await save({...i,color:i.color||'#607d8b',action:'edit',[field]:value}))return;}setEditing(null);}return active?<input autoFocus aria-label={label+' for '+i.itemnumber} type={field==='quantity'?'number':'text'} min={field==='quantity'?0:undefined} step={field==='quantity'?'any':undefined} value={editing!.value} disabled={busy} onChange={e=>setEditing({...editing!,value:e.target.value})} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}if(e.key==='Escape'){e.preventDefault();setEditing(null);}}}/>:<span className="editable-cell" tabIndex={0} title={'Click or press Enter to edit '+label.toLowerCase()} onClick={()=>!busy&&setEditing({id:i.id,field,value:String(i[field]??'')})} onKeyDown={e=>{if(e.key==='Enter'&&!busy)setEditing({id:i.id,field,value:String(i[field]??'')});}}>{i[field]??'—'}</span>;}
 async function exportCurrentView(){
  setExporting(true);
  setMessage('');
  try{
   const XLSX=await import('xlsx');
   const split:Record<string,string[]> = {
    unitnet:['My net / unit (pre-award)','My net / unit (post-award)'],
    totalnet:['My total net (pre-award)','My total net (post-award)'],
    install:['Install','Install %'],
   };
   const columns=visibleColumns.filter(key=>key!=='select'&&key!=='actions');
   const headers=columns.flatMap(key=>split[key]??[key==='number'?'Item number':key==='po'?numberLabel:columnLabels[key]]);
   const money=(cents:number|null|undefined)=>cents==null?null:cents/100;
   const rows=units.map((item:any)=>{
    const net=itemNetTotals(item);
    const pricing=priceMap.get(item.id)!;
    const coverage=installSource(item);
    const shipping:Record<string,string>={warehouse:'Warehouse',job_site:'Job site',fabricator:'Fabricator',installer:'Installer'};
    const values:Record<string,(string|number|null)[]> = {
     number:[String(item.itemnumber??'')], quantity:[item.quantity],
     category:[item.name], manufacturer:[item.manufacturer], model:[item.model], spec:[specs.get(item.id)??null],
     installcoverage:[coverage==='quote'?'Yes · '+installation?.covered.get(item.id)+(item.install_cost_cents>0?' · Review overlap':''):coverage==='itemized'?'Yes · Itemized':'No'],
     status:[status(item).name],
     drawings:[item.shop_drawings==='yes'?'Yes':item.shop_drawings==='no'?'No':null],
     quote:[item.quote_number], po:[item[numberField]], shipping:[shipping[item.shipping_destination]??null],
     receiving:[item.expected_receiving_date], installdate:[schedule(item).date??null],
     unitnet:[money(item.unit_cost_cents),money(item.post_award_cost_cents)], totalnet:[money(net.pre),money(net.post)],
     freight:[money(item.freight_cost_cents)], install:[money(item.install_cost_cents),item.install_mode==='percent'?item.install_percent:null],
     landedcost:[money(pricing.landedCost)], markup:[item.pricing_mode==='markup'?item.markup_percent:null],
     sell:[money(pricing.total)], profit:[money(pricing.profit)],
    };
    const task=nextTask(entries,item.id);
    const update=recentNotes.get(item.id);
    const email=update?.kind==='email'?emailDetails(update):null;
    const preview=email?[update.name,email.from,cleanExcerpt(email.body)].filter(Boolean).join(' · '):update?.content;
    return [...columns.flatMap(key=>values[key]),task?.name,task?.date,task?.content,preview,update?.created?.slice(0,10)];
   });
   headers.push('Next action','Next action due','Waiting on','Latest email or note','Latest update date');
   const sheet=XLSX.utils.aoa_to_sheet([headers,...rows]);
   sheet['!cols']=headers.map(label=>({wch:(label==='Latest email or note'||label==='Spec')?55:Math.max(16,label.length+3)}));
   sheet['!autofilter']={ref:sheet['!ref']!};
   const book=XLSX.utils.book_new();
   XLSX.utils.book_append_sheet(book,sheet,'Equipment');
   const project=entries.find((entry:any)=>entry.id===parent)?.name||'Project';
   const filename=project.replace(/[<>:"/\\|?*]/g,'-')+' - Equipment view.xlsx';
   XLSX.writeFile(book,filename,{compression:true});
   setMessage('Exported '+units.length+' equipment items from the current view.');
  }catch(error:any){
   setMessage('Export failed: '+error.message);
  }finally{
   setExporting(false);
  }
 }
 async function exportPricing(){setExporting(true);setMessage('');try{const XLSX=await import('xlsx'),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(equipmentExportGrid(allUnits));sheet['!cols']=Array.from({length:20},(_,index)=>({wch:index===2?34:index===18?40:22}));sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:allUnits.length,c:19}})};XLSX.utils.book_append_sheet(book,sheet,'Items & pricing');const guide=XLSX.utils.aoa_to_sheet([['Saved pricing export'],['All items in this project are included, regardless of filters.'],['Pre/post net is per unit. Freight, Install net and Sell net are whole-line amounts.'],['Install % = percentage x active unit net x quantity. Markup % is on pre-award net x quantity + freight + install.'],['Saved Sell net preserves the original quoted Sell net, including markup-based quotes after cost discounts.'],['Clear Saved Sell net when you want markup recalculated on import.'],['Item IDs match this project first. Exported files from other projects match by item number and details.'],['Blank cells keep existing values. Use 0 for a real zero. Files and notes are not contained in this spreadsheet.']]);guide['!cols']=[{wch:120}];XLSX.utils.book_append_sheet(book,guide,'Instructions');const bytes=XLSX.write(book,{bookType:'xlsx',type:'array'}),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),link=document.createElement('a'),project=entries.find((i:any)=>i.id===parent)?.name||'Project';link.href=url;link.download=project.replace(/[<>:"/\\|?*]/g,'-')+' - Items and pricing.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setMessage(`Exported all ${allUnits.length} items with their saved pricing.`);}catch(e:any){setMessage('Export failed: '+e.message);}finally{setExporting(false);}}
 async function reorderStage(name:string,target:string){if(busy||name===target)return;const names=moveItem(statuses.map((s:any)=>s.name),name,target);const ok=await save({action:'reorderStatuses',stage_scope:projectScope(entries,parent),names:JSON.stringify(names)});setMessage(ok?'Stage order saved for all '+(quoting?'Quoting':'Awarded')+' Jobs.':'Could not save stage order.');}
 const headerCells={
  select:<th><input type="checkbox" aria-label="Select all visible items" checked={units.length>0&&units.every((i:any)=>selectedIDs.includes(i.id))} onChange={e=>setSelectedIDs(e.target.checked?[...new Set([...selectedIDs,...units.map((i:any)=>i.id)])]:selectedIDs.filter(id=>!units.some((i:any)=>i.id===id)))}/></th>,
  number:<th className="frozen-item-number">Item number</th>,
  quantity:<th>Quantity</th>,
  category:<th>Category</th>,
  manufacturer:<th>Manufacturer</th>,
  model:<th>Model number</th>,
  spec:<th>Spec</th>,
  installcoverage:<th>Install accounted for?</th>,
  status:<th>Status</th>,
  drawings:<th>Shop drawings needed</th>,
  quote:<th>Quote number</th>,
  po:<th>{numberLabel}</th>,
  shipping:<th>Shipping to</th>,
  receiving:<th>Expected receiving date</th>,
  installdate:<th>Install date</th>,
  actions:<th></th>,
  unitnet:<th>My net / unit <small>Pre / post award</small></th>,
  totalnet:<th>My total net <small>Unit net × quantity · pre / post</small></th>,
  freight:<th>Freight</th>,
  install:<th>Install</th>,
  landedcost:<th>My landed cost</th>,
  markup:<th>Markup %</th>,
  sell:<th>Sell net</th>,
  profit:<th>Profit $</th>,
 };
 function itemCells(i:any){
  return {
  select:<td><input type="checkbox" aria-label={'Select item '+i.itemnumber} checked={selectedIDs.includes(i.id)} onChange={()=>toggle(i.id)}/></td>,
  number:<td className="frozen-item-number"><button className="item-number" onClick={()=>open(i.id)}>{i.itemnumber}</button>
 <button type="button" className="row-details" aria-label={'Notes and next action for '+i.itemnumber} aria-expanded={expanded.includes(i.id)}
 onClick={()=>setExpanded(ids=>ids.includes(i.id)?ids.filter(id=>id!==i.id):[...ids,i.id])}>{expanded.includes(i.id)?'Hide':'Details'}</button></td>,
  quantity:<td>{cell(i,'quantity','Quantity')}</td>,
  category:<td className="item-emphasis">{cell(i,'name','Category')}<small>{entries.filter((x:any)=>x.parent===i.id&&['file','link'].includes(x.kind)).length} documents</small></td>,
  manufacturer:<td className="item-emphasis">{cell(i,'manufacturer','Manufacturer')}</td>,
  model:<td>{cell(i,'model','Model number')}</td>,
  spec:<td className="equipment-spec">{specs.get(i.id)||'—'}</td>,
  installcoverage:<td>{installSource(i)==='quote'?<><strong>Yes</strong><small className="install-coverage">{installation.covered.get(i.id)}{i.install_cost_cents>0?' · Review overlap':''}</small></>:installSource(i)==='itemized'?<><strong>Yes</strong><small className="install-coverage">Itemized</small></>:'No'}</td>,
  status:<td>{selector(i)}</td>,
  drawings:<td><select aria-label={'Shop drawings needed for '+i.itemnumber} value={i.shop_drawings||''} disabled={busy} onChange={e=>save({action:'metadata',id:i.id,shop_drawings:e.target.value})}><option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option></select></td>,
  quote:<td><input key={i.id+'-quote-'+(i.quote_number||'')} aria-label={'Quote number for '+i.itemnumber} defaultValue={i.quote_number||''} placeholder="Quote number" maxLength={100} disabled={busy} onBlur={e=>{if(e.target.value.trim()!==(i.quote_number||''))save({action:'metadata',id:i.id,quote_number:e.target.value.trim()});}}/>{i.quote_number&&<button className="po-select" onClick={()=>selectPO(i.quote_number,'quote_number')}>Select same quote</button>}</td>,
  po:<td><input key={i.id+'-'+(i[numberField]||'')} aria-label={numberLabel+' for '+i.itemnumber} defaultValue={i[numberField]||''} placeholder={numberLabel} maxLength={100} disabled={busy} onBlur={e=>{if(e.target.value.trim()!==(i[numberField]||''))save({action:'metadata',id:i.id,[numberField]:e.target.value.trim()});}}/>{i[numberField]&&<button className="po-select" onClick={()=>selectPO(i[numberField])}>Select same {numberShort}</button>}</td>,
  shipping:<td><select aria-label={'Shipping to for '+i.itemnumber} value={i.shipping_destination||''} disabled={busy} onChange={e=>save({action:'metadata',id:i.id,shipping_destination:e.target.value})}><option value="">Not set</option><option value="warehouse">Warehouse</option><option value="job_site">Job site</option><option value="fabricator">Fabricator</option><option value="installer">Installer</option></select></td>,
  receiving:<td><input key={i.id+'-receiving-'+(i.expected_receiving_date||'')} className="receiving-date-field" type="date" aria-label={'Expected receiving date for '+i.itemnumber} defaultValue={i.expected_receiving_date||''} disabled={busy} onBlur={e=>{if(e.target.value!==(i.expected_receiving_date||''))save({action:'metadata',id:i.id,expected_receiving_date:e.target.value});}}/></td>,
  installdate:<td>{schedule(i).quote?<><input type="date" className="install-date-field" readOnly aria-label={'Install date for '+i.itemnumber+' from '+schedule(i).quote} value={schedule(i).date||''}/>
   <small className="install-coverage">From {schedule(i).quote} · Edit in Install</small></>:<input key={i.id+'-install-date-'+(i.install_date||'')} className="install-date-field" type="date" aria-label={'Install date for '+i.itemnumber} defaultValue={i.install_date||''} disabled={busy} onBlur={e=>{if(e.target.value!==(i.install_date||''))save({action:'metadata',id:i.id,install_date:e.target.value});}}/>}</td>,
  actions:<td>{controls(i)}</td>,
  profit:<td className="price-cell"><strong>{priceMap.get(i.id)!.profit===null?'-':dollars(priceMap.get(i.id)!.profit!)}</strong></td>,
  };
 }
 function change(n:string){setSelected(n);setCustom(false);setDeleteOpen(false);const s=statuses.find((s:any)=>s.name===n);setLabel(n);setColor(s.color);setMessage('');}
 const [expanded,setExpanded]=useState<string[]>([]);
 const activeFilters=[factorySelection.length>0,work!=='all',stageFilter!=='all',installFilter!=='all'].filter(Boolean).length;
 return <section className="equipment" id="equipment-list"><div className="section-title"><div><h2><FileText size={19}/>Equipment items <span>{units.length}</span></h2><p className="panel-subtitle">{board?'Drag cards to arrange items.':'Items follow your stage order. Open an item by number. Choose Details for notes and next steps.'}</p></div><details className="equipment-actions"><summary>Import / Export & settings</summary><div className="equipment-buttons"><a className="template-download" href="/PM_Import_Template.xlsx" download>Download import template</a><PricingConversionPrompt/>{!board&&<button disabled={busy||exporting||!units.length} onClick={exportCurrentView}>Export current equipment view to Excel</button>}<button disabled={busy||exporting||!allUnits.length} onClick={exportPricing}>{exporting?'Exporting...':'Export items & pricing'}</button><button onClick={()=>setSettings(true)}><Settings2 size={15}/>Edit stages & colors</button><button disabled={busy} onClick={()=>{setPricingImport(false);setImporting(true);}}>Import items & pricing</button><button disabled={busy} onClick={()=>{setPricingImport(true);setImporting(true);}}>Update pricing</button></div></details></div>
 {message&&<p role="status" className="bulk-message">{message}</p>}<details className="quick-add-toggle"><summary>Add equipment item</summary><QuickAdd key={parent} parent={parent} statuses={statuses} entries={entries} save={save} busy={busy}/></details><details className="equipment-filters" open={activeFilters>0}>
 <summary>Filter & sort {activeFilters>0&&(' · '+activeFilters+' active')}</summary>
 <div className="work-filters"><details className="factory-filter"><summary>Factories: {factorySelection.length?factorySelection.length+' selected':'All'}</summary><div className="factory-filter-options"><button type="button" onClick={()=>onFiltersChange({...filters,factories:[],manufacturerFilter:'all'})}>All factories</button>{factoryOptions(allUnits).map(factory=><label key={factory}><input type="checkbox" checked={factorySelection.includes(factoryKey(factory))} onChange={e=>onFiltersChange({...filters,manufacturerFilter:'all',factories:e.target.checked?[...factorySelection,factoryKey(factory)]:factorySelection.filter(f=>f!==factoryKey(factory))})}/>{factory||'Not entered'}</label>)}</div></details><label>{board?'Sort by':'Within each stage'}<select value={sort} onChange={e=>setSort(e.target.value)}>{board&&<option value="manual">Saved order</option>}<option value="itemnumber">Item number</option><option value="itemnumber:desc">Item number: high to low</option>{!quoting&&<><option value="expected_receiving_date">Receiving date: earliest first</option><option value="expected_receiving_date:desc">Receiving date: latest first</option></>}<option value="name">Category</option><option value="manufacturer">Manufacturer</option><option value="model">Model number</option><option value="quantity">Quantity</option><option value="stage">Status</option></select></label><label>Install accounted for?<select value={installFilter} onChange={e=>onFiltersChange({...filters,installFilter:e.target.value})}><option value="all">All items</option><option value="yes">Yes</option><option value="no">No</option>{installQuotes.length>0&&<optgroup label="Installation quotes">{installQuotes.map(quote=><option key={quote.id} value={quote.id}>{quote.name}</option>)}</optgroup>}</select></label><label>Work queue<select value={work} onChange={e=>setWork(e.target.value)}><option value="all">All items</option><option value="open">Open / not installed</option><option value="attention">Needs attention</option><option value="drawings">Shop drawings needed</option><option value="noPO">Missing {numberLabel.toLowerCase()}</option><option value="overdue">Overdue items / to-dos</option><option value="missingPricing">Missing pricing</option><option value="awaitingDrawings">Drawings awaiting approval</option></select></label><label>Status<select value={stageFilter} onChange={e=>setStageFilter(e.target.value)}><option value="all">All statuses</option>{statuses.map((s:any)=><option key={s.name}>{s.name}</option>)}</select></label><button onClick={()=>{onFiltersChange({...filters,work:'all',stageFilter:'all',manufacturerFilter:'all',factories:[],installFilter:'all',[board?'sort':'listSort']:board?'manual':'itemnumber'});}}>Reset filters</button><small>{units.length} matching items</small></div></details>
 {selectedIDs.length>0&&<BulkActions key={selectedIDs.slice().sort().join('|')} entries={entries} parent={parent} hiddenCount={selectionForVisible(selectedIDs,units).hidden.length} visibleIDs={selectionForVisible(selectedIDs,units).visible} keepVisible={()=>setSelectedIDs(selectionForVisible(selectedIDs,units).visible)} quoting={quoting} ids={selectedIDs} statuses={statuses} save={save} busy={busy} clear={()=>setSelectedIDs([])}/>}
 {!board&&<div className="table-view-tools">
 <label>Equipment view<select aria-label="Equipment view" value={savedView?.id??preset} onChange={e=>selectView(e.target.value)}>
  <optgroup label="Presets">{tablePresets.map(([key,label])=><option key={key} value={key}>{label}</option>)}</optgroup>
  {savedViews.length>0&&<optgroup label="My views">{savedViews.map(view=><option key={view.id} value={view.id}>{view.name}</option>)}</optgroup>}
 </select></label>
 <details className="equipment-columns"><summary>Choose & order columns</summary>
  <p>Use the arrows to move columns left or right.</p>
  <ul>{orderedColumns.filter(key=>columnKeys.includes(key)).map((key,index,available)=>{
   const label=key==='po'?numberLabel:columnLabels[key]||key;
   const move=(offset:number)=>{
    setDraftOrder(moveItem(orderedColumns,key,available[index+offset]));
    setViewFeedback('');
   };
   return <li key={key}><label>
    <input type="checkbox" checked={!hiddenForView.includes(key)} onChange={e=>{setDraftColumns(e.target.checked?hiddenForView.filter((value:string)=>value!==key):[...hiddenForView,key]);setViewFeedback('');}}/>
    {label}
   </label><button type="button" disabled={index===0} aria-label={'Move '+label+' left'} title={'Move '+label+' left'} onClick={()=>move(-1)}><ArrowUp size={14}/></button>
   <button type="button" disabled={index===available.length-1} aria-label={'Move '+label+' right'} title={'Move '+label+' right'} onClick={()=>move(1)}><ArrowDown size={14}/></button></li>;
  })}</ul>
 </details>
 {newViewName===null?<button type="button" onClick={()=>{setNewViewName('');setViewFeedback('');}}>Save as new view</button>:
  <form className="equipment-view-name" onSubmit={e=>{e.preventDefault();saveEquipmentView();}}>
   <label>View name<input autoFocus value={newViewName} maxLength={64} onChange={e=>setNewViewName(e.target.value)}/></label>
   <button type="submit">Save view</button><button type="button" onClick={()=>{setNewViewName(null);setViewFeedback('');}}>Cancel</button>
  </form>}
 {savedView&&(draftColumns||draftOrder)&&<button type="button" onClick={()=>saveEquipmentView(true)}>Update saved view</button>}
 {viewFeedback&&<small role="status">{viewFeedback}</small>}
 </div>}{!board?<><div className={'item-table-wrap equipment-scroll view-'+(tableView)}><table id="equipment-spreadsheet" className="item-table equipment-table" style={{zoom:zoom/100}} data-quoting={quoting?'yes':'no'}><thead><tr>{renderColumns(headerCells)}</tr></thead><tbody>{units.map((i:any)=><Fragment key={i.id}><InlinePricing key={i.id+JSON.stringify(pricingSnapshot(i))} item={i} entries={entries} save={save} busy={busy} renderCells={(pricingCells:Record<string,ReactNode>)=><tr className="status-row">{renderColumns({...itemCells(i),...pricingCells})}</tr>}/>{expanded.includes(i.id)&&<tr className="item-note-row"><td colSpan={visibleColumns.length}><NextAction entries={entries} parent={i.id} save={save} busy={busy}/>{notePreview(i)}</td></tr>}</Fragment>)}</tbody></table><PricingTotals items={units} entries={entries} filtered={units.length!==allUnits.length} hasProjectQuote={!!installation} projectInstall={installation?.totals} coveredInstall={installation?.covered}/>{!units.length&&<div className="empty">{allUnits.length?'No items match. Check your search and filters.':'Add your first equipment item or import a spreadsheet.'}</div>}</div>
 <div className="equipment-zoom" role="group" aria-label="Equipment spreadsheet zoom">
  <button type="button" aria-controls="equipment-spreadsheet" aria-label="Zoom out" title="Zoom out" disabled={zoom<=60} onClick={()=>saveZoom({filters:{percent:zoom-10}})}>−</button>
  <button type="button" aria-controls="equipment-spreadsheet" aria-label={'Reset spreadsheet zoom, currently '+zoom+'%'} title="Reset zoom" onClick={()=>saveZoom({filters:{percent:100}})}>{zoom}%</button>
  <button type="button" aria-controls="equipment-spreadsheet" aria-label="Zoom in" title="Zoom in" disabled={zoom>=150} onClick={()=>saveZoom({filters:{percent:zoom+10}})}>+</button>
 </div></>:<EquipmentBoard coveredInstall={installation?.covered} entries={entries} statuses={statuses} units={units} allUnits={allUnits} parent={parent} filters={filters} onFiltersChange={onFiltersChange} save={save} busy={busy} open={open} controls={controls} selector={selector} notePreview={notePreview} selectedIDs={selectedIDs} toggle={toggle} quoting={quoting}/>}

 {importing&&<EquipmentImport pricingOnly={pricingImport} entries={entries} parent={parent} defaultStage={statuses[0].name} save={save} busy={busy} close={()=>setImporting(false)}/>}
 {settings&&<div className="modal-backdrop" onClick={()=>!busy&&setSettings(false)}><form className="modal" onClick={e=>e.stopPropagation()} onSubmit={async e=>{e.preventDefault();if(statuses.some((s:any)=>s.name.toLowerCase()===label.trim().toLowerCase()&&(custom||s.name!==selected))){setMessage('A stage with this name already exists.');return;}const existing=custom?null:entries.find((i:any)=>i.kind==='status'&&i.name===selected&&i.stage_scope===projectScope(entries,parent));const ok=await save({kind:'status',stage_scope:projectScope(entries,parent),name:label,color,content:existing?.content||(!custom&&defaultStatuses.some(d=>d.name===selected)?selected:''),...(existing?{action:'edit',id:existing.id}:{action:'create'})});setMessage(ok?'Saved. This color applies to all items using this status.':'Could not save the status.');if(ok){setCustom(false);setSelected(label);}}}><div className="modal-heading"><h2>Stages for all {projectScope(entries,parent)==='completed'?'Completed':projectScope(entries,parent)==='awarded'?'Awarded':'Quoting'} Jobs</h2><button type="button" onClick={()=>setSettings(false)} aria-label="Close"><X size={20}/></button></div><p className="panel-subtitle">Add stages, rename them, or change their colors whenever your workflow changes. Changes apply to every job in this group, including their subfolders. The other job groups have their own stages.</p><div className="stage-order-list"><h3>Stage order</h3><p className="panel-subtitle">Drag a stage or use Up / Down. This order is shared by all jobs in this group.</p>{statuses.map((s:any,index:number)=><div key={s.name} className="stage-order-row" onDragOver={e=>{if(e.dataTransfer.types.includes('application/x-premier-stage-order'))e.preventDefault();}} onDrop={e=>{const source=e.dataTransfer.getData('application/x-premier-stage-order');if(source){e.preventDefault();e.stopPropagation();reorderStage(source,s.name);}}}><span draggable={!busy} className="order-grip" title={'Drag '+s.name+' to reorder'} onDragStart={e=>{e.dataTransfer.setData('application/x-premier-stage-order',s.name);e.dataTransfer.effectAllowed='move';}}><GripVertical size={15}/></span><span className="dot" style={{background:s.color}}/><span className="stage-order-name">{s.name}</span><button type="button" aria-label={'Move stage '+s.name+' up'} disabled={busy||index===0} onClick={()=>reorderStage(s.name,statuses[index-1].name)}>Up</button><button type="button" aria-label={'Move stage '+s.name+' down'} disabled={busy||index===statuses.length-1} onClick={()=>reorderStage(s.name,statuses[index+1].name)}>Down</button></div>)}</div><label>Choose a stage<select value={custom?'__new':selected} onChange={e=>{if(e.target.value==='__new'){setCustom(true);setLabel('');setColor('#737d89');setMessage('');}else change(e.target.value);}}>{statuses.map((s:any)=><option key={s.name}>{s.name}</option>)}<option value="__new">+ Create a new stage</option></select></label><label>Stage name<input required value={label} onChange={e=>setLabel(e.target.value)} maxLength={100}/></label><label>Color<div className="color-editor"><input aria-label="Status color" type="color" value={color} onChange={e=>setColor(e.target.value)}/><span style={{background:color,color:statusInk(color),padding:'8px 12px',borderRadius:6}}>{label||'Status preview'}</span></div></label>{!custom&&<div className="stage-delete"><button type="button" className="danger" disabled={busy||statuses.length<2} onClick={()=>{setReplacement(statuses.find((s:any)=>s.name!==selected)?.name||'');setDeleteOpen(true);}}>Delete this stage</button>{statuses.length<2&&<small>Keep at least one stage.</small>}{deleteOpen&&<><p>{entries.filter((i:any)=>i.kind==='item'&&i.stage===selected&&projectScope(entries,i.id)===projectScope(entries,parent)).length} items use this stage. All jobs in this group are updated. Their notes and documents will stay attached.</p><label>Move items to<select value={replacement} onChange={e=>setReplacement(e.target.value)}>{statuses.filter((s:any)=>s.name!==selected).map((s:any)=><option key={s.name}>{s.name}</option>)}</select></label><button type="button" className="danger" disabled={busy||!replacement} onClick={async()=>{if(await save({action:'deleteStatus',stage_scope:projectScope(entries,parent),name:selected,replacement})){change(replacement);setMessage('Stage deleted. Its items were moved to '+replacement+'.');}}}>Delete stage and move items</button><button type="button" onClick={()=>setDeleteOpen(false)}>Cancel deletion</button></>}</div>}{message&&<p role="status">{message}</p>}<div className="modal-footer"><button type="button" onClick={()=>setSettings(false)}>Done</button><button className="primary" disabled={busy}>{busy?'Saving…':'Save stage'}</button></div></form></div>}
 </section>;
}




