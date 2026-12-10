'use client';

import {useState} from 'react';

const promptText=`Convert the attached AQ export spreadsheet into the attached blank PM Pricing Import Template. Return the completed template as a new .xlsx file ready for import.

Use the AQ export’s Spreadsheet tab as the source and fill the template’s Import tab. Preserve the template’s headers, formatting, and Instructions tab.

Keep one row per item number. Every row with its own item number is a main item, including decimal or combined item numbers. Keep item numbers exactly as written. Ignore all highlighting, font colors, and other visual formatting. Treat every numbered item the same.

Rows with a blank ItemNo belong to the preceding numbered item until the next numbered item begins. Include their costs in that item’s net, but leave out their rows, descriptions, manufacturers, and models from the finished template.

Map the main item’s fields as follows:
- ItemNo → Item number
- Qty → Quantity
- Category → Category / Description
- Mfr → Manufacturer
- Model → Model number
- Calculated net per main unit → Pre-award unit net

For each item group, multiply each row’s Qty by its Net, including the main row and all accessory rows. Add those amounts together, then divide by the main item’s Qty. Put that result in Pre-award unit net. Use the source Net column and keep the full calculated precision so multiplying by the main item’s quantity gives the correct group total. Leave the other template fields blank.

Before returning the file, verify that each item number appears once and that Quantity × Pre-award unit net matches the source group’s total net. Flag any duplicate numbered rows, missing quantities or net prices, or accessory rows with no preceding item number instead of guessing. Give me the completed file and a brief summary of how many items were converted and any issues you found.`;

export default function PricingConversionPrompt(){
 const [status,setStatus]=useState<'idle'|'copied'|'manual'>('idle');

 async function copyPrompt(){
  try{
   await navigator.clipboard.writeText(promptText);
   setStatus('copied');
  }catch{
   setStatus('manual');
  }
 }

 return <>
  <button type="button" onClick={copyPrompt}>AQ Excel Export to PM Software Import Prompt</button>
  {status==='copied'&&<small role="status">Prompt copied.</small>}
  {status==='manual'&&<textarea aria-label="Pricing conversion prompt" readOnly rows={5} value={promptText} autoFocus onFocus={event=>event.currentTarget.select()}/>}
 </>;
}
