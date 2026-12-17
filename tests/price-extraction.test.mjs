import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const html = readFileSync(new URL("../public/converter.html", import.meta.url), "utf8");

function between(start, end) {
  const from = html.indexOf(`function ${start}`);
  const to = html.indexOf(`function ${end}`, from);
  assert.ok(from >= 0 && to > from, `Could not extract ${start}`);
  return html.slice(from, to);
}

const source = [
  between("itemsToLines", "detectFactory"),
  between("extractBrowneProducts", "itemsToLines"),
  between("extractQuoteMetadata", "normalizeQuoteNumber"),
  between("normalizeQuoteNumber", "groupedTextItems"),
  between("groupedTextItems", "extractHaltonRows"),
  between("extractHaltonRows", "cleanSpecificationLine"),
  between("cleanSpecificationLine", "extractLtiRows"),
  between("extractLtiRows", "extractProjectDetails"),
  between("extractRows", "clinesCategoryFromSpec"),
  between("extractClinesRows", "parseEquipmentLine"),
  between("parseEquipmentLine", "normalizeItemIdentifier"),
  between("normalizeItemIdentifier", "splitDescriptionAndNumbers"),
  between("splitDescriptionAndNumbers", "normalizePrice"),
  between("normalizePrice", "updateProjectFromQuotes"),
  between("buildExportRow", "tableData"),
  between("categoryLineTotal", "downloadCategoryWorkbook"),
  between("savedRowToEditable", "deleteSavedProject").replace(/async\s*$/, ""),
  between("csvCell", "setStatus"),
].join("\n");

const context = {
  FACTORIES: {
    halton: { manufacturer: "Halton" },
    lti: { manufacturer: "LTI" },
    amerikooler: { manufacturer: "Ameri" },
  },
  MANUFACTURER: "CWF",
};
vm.createContext(context);
vm.runInContext(source, context);

const pdfItem = (x, y, str, height=12, fontName="F-bold") => ({ transform: [1, 0, 0, height, x, y], str, height, fontName });
const plain = value => JSON.parse(JSON.stringify(value));

test("LTI joins a wrapped item range around its quantity without consuming neighboring rows", () => {
  const pages=[[pdfItem(62,320,"Item"),pdfItem(115,320,"Qty"),pdfItem(145,320,"Description"),pdfItem(445,320,"Unit Price"),
    pdfItem(62,130,"105"),pdfItem(115,130,"1"),pdfItem(145,130,"Beverage Counter"),pdfItem(445,130,"$31,772.00"),pdfItem(520,130,"$31,772.00"),
    pdfItem(62,94,"150A-"),pdfItem(62,82,"150N"),pdfItem(115,88,"11"),pdfItem(145,88,"Serving Counter"),pdfItem(445,88,"$74,353.36"),pdfItem(520,88,"$817,887.00"),
    pdfItem(62,34,"152"),pdfItem(115,34,"11"),pdfItem(145,34,"Hot Food Well"),pdfItem(445,34,"$5,065.27"),pdfItem(520,34,"$55,718.00")]];
  const before=JSON.stringify(pages);
  const rows=context.extractLtiRows(pages.flatMap(context.itemsToLines),{quoteNumber:"59606",revision:"1"},pages);
  assert.deepEqual(plain(rows.map(({item,qty,category,price})=>({item,qty,category,price}))),[
    {item:"105",qty:"1",category:"Beverage Counter",price:"31772.00"},
    {item:"150A-150N",qty:"11",category:"Serving Counter",price:"74353.36"},
    {item:"152",qty:"11",category:"Hot Food Well",price:"5065.27"},
  ]);
  assert.equal(rows[0].spec,"");
  assert.equal(rows[1].model,"Q#59606 Rev1 Item 150A-150N");
  assert.equal(JSON.stringify(pages),before);
  const separate=[[pdfItem(62,94,"150A"),pdfItem(62,82,"150N"),pdfItem(115,88,"11")]];
  assert.equal(context.joinLtiWrappedItemNumbers(separate).changed,false);
});

test("factory metadata uses the new quote and revision formats", () => {
  assert.deepEqual(plain(context.extractQuoteMetadata(["Estimate 1276"], "clines")), { quoteNumber: "1276", revision: "", model: "Q#1276" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Estimate 1359_FROM_CLINES_WELDING_AND_FABRICATION"], "clines")), { quoteNumber: "1359", revision: "", model: "Q#1359" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote No. QUOTE31066", "Revision No.: 6/23/2026"], "halton")), { quoteNumber: "31066", revision: "6.23.26", model: "Q#31066 Rev6.23.26" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote 2435", "Revision: 2"], "lti")), { quoteNumber: "2435", revision: "2", model: "Q#2435 Rev2" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote #: 26-23524", "Revision: 1"], "amerikooler")), { quoteNumber: "26-23524", revision: "1", model: "Q#26-23524 Rev1" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote #: 26 - 23524 Date: 08/14/2026", "Revision: 1"], "amerikooler")), { quoteNumber: "26-23524", revision: "1", model: "Q#26-23524 Rev1" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote #: 26-24587", "Quoted by: Clara Philip Revision:", "Phone: 305.884.8384"], "amerikooler")), { quoteNumber: "26-24587", revision: "", model: "Q#26-24587" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote #: 26-259 60 Date: 08/26/2026"], "amerikooler", "26-25960-quote (1).pdf")), { quoteNumber: "26-25960", revision: "", model: "Q#26-25960" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote #: 26-259 Date: 08/26/2026"], "amerikooler", "26-25960-quote (1).pdf")), { quoteNumber: "26-25960", revision: "", model: "Q#26-25960" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Estimate 127"], "clines", "Estimate-12765.pdf")), { quoteNumber: "12765", revision: "", model: "Q#12765" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote No. QUOTE310"], "halton", "Qte-31066.pdf")), { quoteNumber: "31066", revision: "", model: "Q#31066" });
  assert.deepEqual(plain(context.extractQuoteMetadata(["Quote 560"], "lti", "LTI Quote 56033.pdf")), { quoteNumber: "56033", revision: "", model: "Q#56033" });
});

test("Browne keeps product rows and rejects trailing placeholder rows", () => {
  const rows=context.extractBrowneProducts([
    ["Account Name","Taziki's"],
    ["Item no.","Description","UOM","Regular Net","Special Net"],
    [503803,'WIN2 Dinner Fork, 7.5"/19.1cm,18/0 SS, Mirror Finish',"DZ",8.38,6.29],
    ["PC12002",'Sharpening Steel, Black Handle Blade-12"/30.5cm',"EA",44.44,33.33],
    ["114","114","114","114","114"],
  ]);
  assert.deepEqual(plain(rows),[
    [503803,'WIN2 Dinner Fork, 7.5"/19.1cm,18/0 SS, Mirror Finish',"DZ",8.38,6.29],
    ["PC12002",'Sharpening Steel, Black Handle Blade-12"/30.5cm',"EA",44.44,33.33],
  ]);
});

test("per-row model numbers match each factory convention", () => {
  assert.equal(context.modelForItem("clines", { quoteNumber: "1276" }, "15"), "Q#1276ITEM15");
  assert.equal(context.modelForItem("halton", { quoteNumber: "31066", revision: "6.23.26" }, "2.30L/M/R"), "Q#31066 Rev6.23.26 Item#2.30L/M/R");
  assert.equal(context.modelForItem("lti", { quoteNumber: "2435", revision: "2" }, "30"), "Q#2435 Rev2 Item 30");
  assert.equal(context.modelForItem("amerikooler", { quoteNumber: "26-23524", revision: "1" }, "1"), "Q#26-23524 Rev1");
});

test("AmeriKooler exports two wrapped rows when no glass doors are quoted", () => {
  const rows=context.extractAmeriKoolerRows([
    "Walk-in: 8 X 18 FRZ",
    "Actual Overall Dimension: 7'-10\" x 17'-7 1/2\" x 7'-7\" (Rectangular)",
    "Description: Indoor Freezer, with Floor",
    "Freight Freight included to NC 28711",
    "Approximate Total Shipping Weight: 2484 lb",
    "Box Price: 8 X 18 FRZ $18,606.00",
    "Equipment: (1) 4 HP Bohn DOE Compliant Outdoor Condensing Unit, $11,327.00",
    "Model BCH0045LBBCZA0300, 208-230/1/60",
    "Refrigeration excludes lines and Refrigerant.",
    "Total: $29,933.00",
  ],{quoteNumber:"26-23524",revision:"1"});
  assert.deepEqual(plain(rows.map(({item,qty,category,manufacturer,model,price,spec})=>({item,qty,category,manufacturer,model,price,spec}))),[
    {item:"1",qty:"1",category:"Box, Panels Only",manufacturer:"Ameri",model:"Q#26-23524 Rev1",price:"18606.00",spec:"Walk-in: 8 X 18 FRZ\nActual Overall Dimension: 7'-10\" x 17'-7 1/2\" x 7'-7\" (Rectangular)\nDescription: Indoor Freezer, with Floor\nFreight Freight included to NC 28711"},
    {item:"2",qty:"1",category:"Equipment",manufacturer:"Ameri",model:"Q#26-23524 Rev1",price:"11327.00",spec:"(1) 4 HP Bohn DOE Compliant Outdoor Condensing Unit,\nModel BCH0045LBBCZA0300, 208-230/1/60\nRefrigeration excludes lines and Refrigerant."},
  ]);
});

test("AmeriKooler exports complete glass door specs third regardless of PDF order", () => {
  const glass = [
    'Glass Door: (1) Energy Door Door model # ProE-3067-NT right hinged glass $1,858.00',
    'display door with Black finish, Full Length handle, EcoLED 2',
    'lights and no shelves.',
  ];
  const equipment = ['Equipment: (1) 0.75 HP Bohn Condensing Unit $6,238.00', 'Refrigeration excludes lines and Refrigerant.'];
  for (const sections of [[...glass,...equipment], [...equipment,...glass.map(s=>s.replace('Glass Door:', 'Glass Doors:'))]]) {
    const rows=context.extractAmeriKoolerRows([
      'Walk-in: indoor cooler', 'Actual Overall Dimension: 8 x 10 x 7',
      'Description: Indoor Cooler, with Floor', 'Box Price: indoor cooler $14,493.00',
      ...sections, 'Total: $22,589.00', 'Option Add If Required:', 'Extended Warranty $718.00',
    ], {quoteNumber:'26-25469',revision:'1'});
    assert.deepEqual(plain(rows.map(r=>[r.item,r.category,r.price])), [['1','Box, Panels Only','14493.00'],['2','Equipment','6238.00'],['3','Glass Doors','1858.00']]);
    assert.equal(rows[2].spec, '(1) Energy Door Door model # ProE-3067-NT right hinged glass\ndisplay door with Black finish, Full Length handle, EcoLED 2\nlights and no shelves.');
    assert.equal(rows[1].spec, '(1) 0.75 HP Bohn Condensing Unit\nRefrigeration excludes lines and Refrigerant.');
    assert.equal(rows[2].model, rows[0].model);
    assert.equal(rows[2].qty, '1');
    assert.equal(rows.reduce((sum,r)=>sum+Number(r.price),0),22589);
    assert.equal(context.buildExportRow(rows[2])[7], 0);
  }
});

test("AmeriKooler accepts any bold box heading immediately above the dimensions", () => {
  for (const heading of [
    "Two Compartment Walk-in: 10 X 16 OUTDR. COMBO",
    "7 Compartment Walk-in: 40 X 60 CUSTOM COMBO",
    "Custom Outdoor Refrigerated Box: 12 X 24",
  ]) {
    const rows=context.extractAmeriKoolerRows([
      heading,
      "Actual Overall Dimension: 10'-2\" x 16'-2\" x 7'-7\" (Rectangular)",
      "Description: Compartment 1 of 2 - Outdoor Freezer, with Floor",
      "Approximate Total Shipping Weight: 3682 lb",
      "Box Price: 10 X 16 OUTDR. COMBO $23,062.00",
      "Equipment: (1) 2 HP Bohn Condensing Unit $11,515.00",
      "Total: $34,577.00",
    ],{quoteNumber:"26-24587",revision:""});
    assert.equal(rows.length,2);
    assert.equal(rows[0].spec.split("\n")[0],heading);
    assert.equal(rows[0].price,"23062.00");
    assert.equal(rows[1].price,"11515.00");
  }
});

test("Cline's and LTI export the required manufacturer abbreviations", () => {
  const clines=context.extractRows([
    "ACTIVITY DESCRIPTION QTY RATE AMOUNT",
    "Equipment Item15 Work table 1 100.00 100.00",
    "SUBTOTAL 100.00",
  ],{quoteNumber:"1276"});
  const lti=context.extractLtiRows([
    "401 1 Serving Counter $100.00 $100.00",
    "Total $100.00",
  ],{quoteNumber:"56033"});
  assert.equal(clines[0].manufacturer,"CWF");
  assert.equal(lti[0].manufacturer,"LTI");
});

test("Halton keeps categories separate and carries multiline specifications across pages", () => {
  const firstPage = [
    pdfItem(97, 700, "Item No."), pdfItem(144, 700, "Description"), pdfItem(398, 700, "Quantity"), pdfItem(451, 700, "Unit Price"), pdfItem(510, 700, "Total Price"),
    pdfItem(97, 680, "2.30L/M/R"), pdfItem(144, 680, "Capture-Jet Hood"), pdfItem(398, 680, "3"), pdfItem(451, 680, "26,241.67"), pdfItem(510, 680, "78,725.00"),
    pdfItem(144, 660, "Hood Qty:"), pdfItem(300, 660, "3"),
  ];
  const secondPage = [
    pdfItem(97, 700, "Item No."), pdfItem(144, 700, "Description"), pdfItem(398, 700, "Quantity"), pdfItem(451, 700, "Unit Price"), pdfItem(510, 700, "Total Price"),
    pdfItem(144, 680, "Hood Width (In):"), pdfItem(300, 680, "72"),
    pdfItem(97, 660, "FSS"), pdfItem(144, 660, "Ansul R-102 Fire System"), pdfItem(398, 660, "1"), pdfItem(451, 660, "20,275.00"), pdfItem(510, 660, "20,275.00"),
  ];
  const rows = context.extractHaltonRows([firstPage, secondPage], { quoteNumber: "31066", revision: "6.23.26" });
  assert.deepEqual(plain(rows.map(({ item, category, spec, price, model }) => ({ item, category, spec, price, model }))), [
    { item: "2.30L/M/R", category: "Capture-Jet Hood", spec: "Hood Qty: 3\nHood Width (In): 72", price: "26241.67", model: "Q#31066 Rev6.23.26 Item#2.30L/M/R" },
    { item: "FSS", category: "Ansul R-102 Fire System", spec: "", price: "20275.00", model: "Q#31066 Rev6.23.26 Item#FSS" },
  ]);
});

test("Halton stops the final specification before totals and quote footer text", () => {
  const page = [
    pdfItem(97, 700, "Item No."), pdfItem(144, 700, "Description"), pdfItem(398, 700, "Quantity"), pdfItem(451, 700, "Unit Price"), pdfItem(510, 700, "Total Price"),
    pdfItem(97, 680, "FSS"), pdfItem(144, 680, "Ansul R-102 Fire System"), pdfItem(398, 680, "1"), pdfItem(451, 680, "20,275.00"), pdfItem(510, 680, "20,275.00"),
    pdfItem(144, 660, "System includes tanks and detection."),
    pdfItem(144, 120, "Total"), pdfItem(510, 120, "20,275.00"),
    pdfItem(144, 95, "Terms and Conditions: pricing is valid for 30 days."),
    pdfItem(144, 75, "Thank you for your business."),
  ];
  const rows = context.extractHaltonRows([page], { quoteNumber: "31066", revision: "" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].spec, "System includes tanks and detection.");
});

test("project saving accepts Halton or AmeriKooler as the only factory", () => {
  const workerSource = readFileSync(new URL("../worker/index.ts", import.meta.url), "utf8");
  const options = workerSource.match(/const FACTORY_OPTIONS = new Set\(\[([^\]]+)\]\)/)?.[1] || "";
  assert.match(options, /"Halton"/);
  assert.match(options, /"AmeriKooler"/);
});

test("past projects support dealer sorting, Excel export, and factory running totals", () => {
  const source = readFileSync(new URL("../public/converter.html", import.meta.url), "utf8");
  assert.match(source, /id="sortProjectsByDealer"/);
  assert.match(source, /id="exportPastProjects"/);
  assert.match(source, /function exportAllPastProjects\(\)/);
  assert.match(source, /let filteredPastProjects = \[\];/);
  assert.match(source, /filteredPastProjects=\[\.\.\.filtered\]/);
  assert.match(source, /for \(const project of projectsToExport\)/);
  assert.match(source, /Export Filtered to Excel/);
  assert.match(source, /function renderFactoryTotals\(projects\)/);
  assert.match(source, /\["Bid Date","Upload Date","Project Name","MAFSI Territory","Factory","Dealer","Dollar Amount"\]/);
  assert.match(source, /id="projectTerritoryFilter/);
  assert.match(source, /id="mafsiTerritory/);
  assert.match(source, /renderFactoryTotals\(filtered\)/);
  assert.match(source, /Both: MAFSI 11 & 12/);
  assert.match(source, /function territoryMatches\(projectTerritory,filterTerritory\)/);
  assert.match(source, /<option value="factory">Factory<\/option>/);
  assert.match(source, /id="projectFactoryFilter/);
  assert.match(source, /getElementById\("sortProjectsByDealer"\)\.remove\(\)/);
  assert.match(source, /function projectDisplayTotal\(project\)/);
  assert.match(source, /else if \(\(rowAmounts\.get\(factory\)\|\|0\)>0\)/);
});

test("saving an opened project updates it instead of creating a duplicate", () => {
  const pageSource = readFileSync(new URL("../public/converter.html", import.meta.url), "utf8");
  const workerSource = readFileSync(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(pageSource, /let activeProjectId = ""/);
  assert.match(pageSource, /id:activeProjectId/);
  assert.match(pageSource, /activeProjectId=project\.id/);
  assert.match(workerSource, /UPDATE projects SET name = \?/);
  assert.match(workerSource, /WHERE id = \? AND owner_key = \?/);
});

test("Past Projects is a separate view and save returns to it", () => {
  const source = readFileSync(new URL("../public/converter.html", import.meta.url), "utf8");
  assert.match(source, /function showPastProjectsView\(\)/);
  assert.match(source, /dropZone\.hidden=true/);
  assert.match(source, /results\.hidden=true/);
  assert.match(source, /await loadPastProjects\(true\);\s*showPastProjectsView\(\)/);
  assert.match(source, /function showProjectView\(\)/);
});

test("Cline's keeps full descriptions, simplifies categories, and exports one freight row", () => {
  const rows = context.extractRows([
    "ACTIVITY DESCRIPTION QTY RATE AMOUNT",
    "Equipment Item15 Mobile work table 5' with 2 2,035.00 4,070.00",
    "drawer",
    "Equipment Item20 S/S Wall Cap 12' 1 660.00 660.00",
    "Shipping Estimated freight to job site $1,400.00 NET",
    "SUBTOTAL 6,130.00",
  ], { quoteNumber: "1276", revision: "" });
  assert.deepEqual(plain(rows.map(({ item, category, spec, price, model }) => ({ item, category, spec, price, model }))), [
    { item: "15", category: "Mobile Work Table", spec: "Mobile work table 5' with\ndrawer", price: "2035.00", model: "Q#1276ITEM15" },
    { item: "20", category: "S/S Wall Cap", spec: "S/S Wall Cap 12'", price: "660.00", model: "Q#1276ITEM20" },
    { item: "", category: "Freight", spec: "Estimated freight to job site", price: "1400.00", model: "Q#1276FREIGHT" },
  ]);
});

test("Cline's coordinate parser keeps every unit price and keeps wrapped descriptions on separate lines", () => {
  const pages=[[
    pdfItem(107,700,"ACTIVITY"),pdfItem(222,700,"DESCRIPTION"),pdfItem(422,700,"QTY"),pdfItem(475,700,"RATE"),pdfItem(523,700,"AMOUNT"),
    pdfItem(107,680,"Equipment"),pdfItem(222,680,"Item15 Mobile work table 5' with"),pdfItem(435,680,"2"),pdfItem(459,680,"2,035.00"),pdfItem(523,680,"4,070.00"),
    pdfItem(222,660,"drawer"),
    pdfItem(107,640,"Equipment"),pdfItem(222,640,"Item20 S/S Wall Cap 12'"),pdfItem(435,640,"1"),pdfItem(459,640,"660.00"),pdfItem(523,640,"660.00"),
    pdfItem(475,620,"SUBTOTAL"),pdfItem(523,620,"4,730.00"),
  ]];
  const rows=context.extractClinesRows(pages,{quoteNumber:"1276",revision:""});
  assert.deepEqual(plain(rows.map(({item,spec,qty,price})=>({item,spec,qty,price}))),[
    {item:"15",spec:"Mobile work table 5' with\ndrawer",qty:"2",price:"2035.00"},
    {item:"20",spec:"S/S Wall Cap 12'",qty:"1",price:"660.00"},
  ]);
});

test("Cline's accepts missing-letter item labels without losing decimal IDs or prices", () => {
  for (const label of ['Item#','Itm#','Ite#','Iem#','Tem#','It#','Im#','Ie#','Te#','Tm#','Em#','Itm. #','Itm ','#','']) {
    const pages=[[
      pdfItem(107,700,'ACTIVITY'),pdfItem(222,700,'DESCRIPTION'),pdfItem(422,700,'QTY'),pdfItem(475,700,'RATE'),pdfItem(523,700,'AMOUNT'),
      pdfItem(107,680,'Equipment'),pdfItem(222,680,'Item#206 Duct Riser'),pdfItem(435,680,'1'),pdfItem(459,680,'495.00'),pdfItem(523,680,'495.00'),
      pdfItem(107,660,'Equipment'),pdfItem(222,660,`${label}206.1 Duct Riser`),pdfItem(435,660,'1'),pdfItem(459,660,'495.00'),pdfItem(523,660,'495.00'),
      pdfItem(475,640,'SUBTOTAL'),pdfItem(523,640,'990.00'),
    ]];
    const rows=context.extractClinesRows(pages,{quoteNumber:'1201'});
    assert.deepEqual(plain(rows.map(r=>[r.item,r.qty,r.price,r.model])),[
      ['206','1','495.00','Q#1201ITEM206'],['206.1','1','495.00','Q#1201ITEM206.1'],
    ],label);
    assert.equal(rows.reduce((sum,r)=>sum+Number(r.qty)*Number(r.price),0),990,label);
    const textRows=context.extractRows(['ACTIVITY DESCRIPTION QTY RATE AMOUNT',`Equipment ${label}206.1 Duct Riser 1 495.00 495.00`,'SUBTOTAL 495.00'],{quoteNumber:'1201'});
    assert.equal(textRows[0]?.item,'206.1',label);
    assert.equal(textRows[0]?.price,'495.00',label);
  }
  for (const item of ['IT206.1','IM206','TEM1','A206.1','2.30L/M/R']) {
    assert.equal(context.parseEquipmentLine(`Equipment ${item} Duct Riser`).item,item);
  }
});

test("Cline's categories include wrapped descriptive lines and stop before dimensions", () => {
  const pages=[[
    pdfItem(107,700,"ACTIVITY"),pdfItem(222,700,"DESCRIPTION"),pdfItem(422,700,"QTY"),pdfItem(475,700,"RATE"),pdfItem(523,700,"AMOUNT"),
    pdfItem(107,680,"Equipment"),pdfItem(222,680,"Item16 Work Table w/ Drawer &"),pdfItem(435,680,"2"),pdfItem(459,680,"2,640.00"),pdfItem(523,680,"5,280.00"),
    pdfItem(222,660,"Shelf 6'"),
    pdfItem(107,640,"Equipment"),pdfItem(222,640,"Item30 1-Comp Sink Prep Table"),pdfItem(435,640,"1"),pdfItem(459,640,"4,015.00"),pdfItem(523,640,"4,015.00"),
    pdfItem(222,620,"w/ Drawer & Pot Rack 8'"),
    pdfItem(107,600,"Equipment"),pdfItem(222,600,"Item67 Wall Mounted Over Shelf"),pdfItem(435,600,"1"),pdfItem(459,600,"429.00"),pdfItem(523,600,"429.00"),
    pdfItem(222,580,"w/ Utensil Rail 6'"),
    pdfItem(475,560,"SUBTOTAL"),pdfItem(523,560,"9,724.00"),
  ]];
  const rows=context.extractClinesRows(pages,{quoteNumber:"1139",revision:""});
  assert.deepEqual(plain(rows.map(({item,category})=>({item,category}))),[
    {item:"16",category:"Work Table W/ Drawer & Shelf"},
    {item:"30",category:"1-Comp Sink Prep Table W/ Drawer & Pot Rack"},
    {item:"67",category:"Wall Mounted Over Shelf W/ Utensil Rail"},
  ]);
});

test("Cline's line-item count is dynamic from one through at least one hundred rows", () => {
  for (const count of [1, 10, 70, 100]) {
    const quoteLines=["ACTIVITY DESCRIPTION QTY RATE AMOUNT"];
    for (let item=1;item<=count;item++) quoteLines.push(`Equipment Item${item} Work table ${item}' 1 100.00 100.00`);
    quoteLines.push(`SUBTOTAL ${count * 100}.00`);
    const rows=context.extractRows(quoteLines,{quoteNumber:"9999",revision:""});
    assert.equal(rows.length,count);
    assert.equal(rows.at(-1).item,String(count));
  }
});

test("LTI keeps the title as category and all following lines as the full specification", () => {
  const rows = context.extractLtiRows([
    "401 1 Selectline (SLTE-4852-HC) Serving Counter $96,269.00 $96,269.00",
    "T-shaped, Approx. 541\" x 88\" x 34\" High",
    "Top - 14 ga. Stainless Steel",
    "401A.1 1 Load Center",
    "Included with Item #401",
    "Total $96,269.00",
  ], { quoteNumber: "56033", revision: "" });
  assert.deepEqual(plain(rows.map(({ item, category, spec, price, model }) => ({ item, category, spec, price, model }))), [
    { item: "401", category: "Selectline (SLTE-4852-HC) Serving Counter", spec: "T-shaped, Approx. 541\" x 88\" x 34\" High\nTop - 14 ga. Stainless Steel", price: "96269.00", model: "Q#56033 Item 401" },
    { item: "401A.1", category: "Load Center", spec: "Included with Item #401", price: "", model: "Q#56033 Item 401A.1" },
  ]);
});

test("LTI joins a wrapped bold category and never treats bold prices as category text", () => {
  const pages=[[
    pdfItem(62,700,"Item"),pdfItem(115,700,"Qty"),pdfItem(145,700,"Description"),pdfItem(445,700,"Unit Price"),pdfItem(530,700,"Total"),
    pdfItem(62,500,"431"),pdfItem(115,500,"1"),
    pdfItem(145,506,"Specline (SPC-TA-LP-20-05-84) Tempest-Air Cold"),
    pdfItem(145,494,"Food Counter"),
    // Some LTI PDFs position the bold unit price inside the description cutoff.
    pdfItem(410,500,"$20,126.00 $20,126.00"),
    pdfItem(145,478,"Approx. 84-3/8 x 32 x 36 High",10,"F-regular"),
    pdfItem(145,464,"14 Ga. Stainless Steel Top",10,"F-regular"),
  ]];
  const rows=context.extractLtiRows([
    "Specline (SPC-TA-LP-20-05-84) Tempest-Air Cold",
    "431 1 $20,126.00 $20,126.00",
    "Food Counter",
    "Approx. 84-3/8 x 32 x 36 High",
    "14 Ga. Stainless Steel Top",
    "Total $20,126.00",
  ],{quoteNumber:"58636",revision:"1"},pages);
  assert.deepEqual(plain(rows.map(({item,category,spec,price})=>({item,category,spec,price}))),[
    {
      item:"431",
      category:"Specline (SPC-TA-LP-20-05-84) Tempest-Air Cold Food Counter",
      spec:"Approx. 84-3/8 x 32 x 36 High\n14 Ga. Stainless Steel Top",
      price:"20126.00",
    },
  ]);
});

test("main export row is headerless A-H with constants and no unit price", () => {
  assert.deepEqual(plain(context.buildExportRow({ item: "Item20.1", manufacturer: "Halton", model: "Q#31066 Item#20.1", qty: "2", spec: "Full\nspec", price: "123.45" })), [
    "D", "20.1", 0, "Halton", "Q#31066 Item#20.1", "2", "Full\nspec", 0,
  ]);
});

test("CSV export keeps wrapped specifications on one physical import row", () => {
  const cell=context.csvCell('Line one\nLine two, with 2" insulation');
  assert.equal(cell,'"Line one Line two, with 2"" insulation"');
  assert.equal(cell.includes("\n"),false);
});

 test("all four factory exports move prices to category B and preserve saved projects", () => {
  const rows=["CWF","Halton","LTI","Ameri"].map((manufacturer,index)=>({item:String(index+1),manufacturer,model:"Quote 123",qty:"2",spec:"Full specification",price:index===3?"":"123.45",category:"Category "+index}));
  context.editableRows=()=>rows;
  context.converterMode="pdf";
  assert.deepEqual(plain(context.categoryData()),rows.map(row=>[row.category,Number(row.price||0)]));
  for (const row of rows) {
    assert.deepEqual(plain(context.buildExportRow(row)),["D",row.item,0,row.manufacturer,row.model,"2",row.spec,0]);
  }
  const saved=plain(context.savedProjectData());
  assert.deepEqual(saved.map(row=>[row[7],row[9]]),rows.map(row=>[String(Number(row.price||0)),row.category]));
  context.FACTORIES.clines={manufacturer:"CWF"};
  for (const [i,row] of saved.entries()) {
    const reopened=context.savedRowToEditable(row);
    assert.equal(reopened.price,String(Number(rows[i].price||0)));
    assert.equal(reopened.category,rows[i].category);
    assert.equal(reopened.manufacturer,rows[i].manufacturer);
  }
});


test("LTI retains comma-separated combined items once with their price and specification", () => {
  for (const item of ["407,407.1", "407, 407.1"]) {
    const rows=context.extractLtiRows([
      "406 1 Ice Cream Counter $6,359.00 $6,359.00",
      "Approx 48 inches wide",
      `${item} 1 Serving Counter $8,624.00 $8,624.00`,
      "Approx 108 inches wide",
      "14 Ga. Stainless Steel Top",
      "407.2 1 DI-QSP454-DW-20-01-H $7,874.00 $7,874.00",
      "Quick Switch with one pan",
      "Total $22,857.00",
    ],{quoteNumber:"59881",revision:""});
    assert.deepEqual(plain(rows.map(({item,qty,category,price})=>({item,qty,category,price}))),[
      {item:"406",qty:"1",category:"Ice Cream Counter",price:"6359.00"},
      {item:"407,407.1",qty:"1",category:"Serving Counter",price:"8624.00"},
      {item:"407.2",qty:"1",category:"DI-QSP454-DW-20-01-H",price:"7874.00"},
    ]);
    assert.equal(rows[0].spec,"Approx 48 inches wide");
    assert.equal(rows[1].spec,"Approx 108 inches wide\n14 Ga. Stainless Steel Top");
    assert.equal(rows[1].model,"Q#59881 Item 407,407.1");
    assert.equal(context.buildExportRow(rows[1])[1],"407,407.1");
    assert.equal(rows.reduce((sum,row)=>sum+Number(row.price)*Number(row.qty),0),22857);
  }
});


test("LTI joins combined numbers wrapped above and below the quantity", () => {
 const pages=[[pdfItem(62,333,"407,"),pdfItem(62,321,"407.1"),pdfItem(115,327,"1"),pdfItem(145,327,"Serving Counter"),pdfItem(445,327,"$8,624.00"),pdfItem(520,327,"$8,624.00"),pdfItem(145,300,"108 inch counter",10,"F-regular"),pdfItem(62,116,"407.2"),pdfItem(115,116,"1"),pdfItem(145,116,"Quick Switch"),pdfItem(445,116,"$7,874.00"),pdfItem(520,116,"$7,874.00")]];
 const rows=context.extractLtiRows(pages.flatMap(context.itemsToLines),{quoteNumber:"59881"},pages);
 assert.deepEqual(plain(rows.map(r=>[r.item,r.qty,r.category,r.price])),[["407,407.1","1","Serving Counter","8624.00"],["407.2","1","Quick Switch","7874.00"]]);
 assert.equal(rows[0].spec,"108 inch counter");
});


test("category export uses printed LTI totals and calculates totals for other unit-priced rows", () => {
  const rows=context.extractLtiRows([
    "1.2.1 2 Heat Lamp $563.50 $1,127.00",
    "Heat Lamps",
    "1.6 2 Hot Food Well Unit, Drop-in, Electric $3,245.00 $6,490.00",
    "3 11 Serving Counter $74,353.36 $817,887.00",
    "4 2 Included accessory $0.00 $0.00",
    "Total $825,504.00",
  ],{quoteNumber:"57478"});
  assert.deepEqual(plain(rows.map(r=>[r.item,r.price,r.lineTotal])),[
    ["1.2.1","563.50","1127.00"],["1.6","3245.00","6490.00"],
    ["3","74353.36","817887.00"],["4","0.00","0.00"]]);
  context.editableRows=()=>rows;context.converterMode="pdf";
  assert.deepEqual(plain(context.categoryData()).map(r=>r[1]),[563.5,3245,74353.36,0]);
  const saved=context.savedProjectData();
  const reopened=saved.map(r=>context.savedRowToEditable(r));
  assert.deepEqual(plain(reopened.map(r=>context.categoryLineTotal(r))),[1127,6490,817887,0]);
  assert.equal(context.categoryLineTotal({qty:"2",price:"123.45"}),246.9);
  assert.equal(context.categoryLineTotal({qty:"1",price:"123.45"}),123.45);
});

test("all 22 LTI quote lines export the quoted $1,528,450 total", () => {
  const lines=JSON.parse(readFileSync(new URL("./fixtures/lti-line-totals.json",import.meta.url),"utf8"));
  const rows=context.extractLtiRows(lines,{quoteNumber:"57478"});
  assert.equal(rows.length,22);
  assert.equal(rows.reduce((sum,r)=>sum+context.categoryLineTotal(r),0),1528450);
  assert.equal(rows.filter(r=>Number(r.qty)>1).length,9);
  assert.equal(rows.find(r=>r.item==="2.10").price,"4768.00");
});


test("all factories export unit prices while retaining actual quantities after reopening", () => {
 context.FACTORIES.clines={manufacturer:"CWF"};
 const rows=["CWF","Halton","LTI","Ameri"].map(manufacturer=>({manufacturer,item:"1",qty:"3",price:"125.50",lineTotal:"376.50",category:"Equipment",spec:"Equipment",model:"Quote 123"}));
 context.editableRows=()=>rows;context.converterMode="pdf";
 assert.deepEqual(plain(context.categoryData()),rows.map(()=>["Equipment",125.5]));
 assert.deepEqual(rows.map(row=>context.buildExportRow(row)[5]),["3","3","3","3"]);
 const reopened=context.savedProjectData().map(r=>context.savedRowToEditable(r));
 context.editableRows=()=>reopened;
 assert.deepEqual(plain(context.categoryData()),rows.map(()=>["Equipment",125.5]));
 assert.deepEqual(plain(reopened.map(r=>r.qty)),["3","3","3","3"]);
});

test("LTI quote numbers exclude dates below or beside the number", () => {
  for (const lines of [["Quote 60165","2026-12-15"],["Quote 60165 2026-12-15"],["Quote 60165","12/15/2026"]]) {
    assert.equal(context.extractQuoteMetadata(lines,"lti").quoteNumber,"60165");
  }
  assert.equal(context.extractQuoteMetadata([],"lti","Q60165-0 Detailed.pdf").quoteNumber,"60165");
});
