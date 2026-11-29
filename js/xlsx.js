import {readLegacyXls} from './xls-legacy.js';
/** Import a supplier XLSX entirely inside the browser. XML/formulas are NEVER executed.
 * Formula cells must contain a cached result from the workbook's last calculation.
 * No external links or macros are accepted. Returns stable sheet/header/column mapping.
 */
const FIELDS=['code','name','unit','invoice_price','barcode','shelf_price'];
const REQUIRED_FIELDS=['name','invoice_price']; // Other invoice columns are optional; do not invent missing values.
export const INVOICE_FIELDS=[
  {key:'code',title:'Kods'}, {key:'name',title:'Preču nosaukums'},
  {key:'unit',title:'Mērv.'},{key:'invoice_price',title:'Cena'},
  {key:'barcode',title:'Svītrkods'},{key:'shelf_price',title:'Plaukta cena (bez PVN)'}
];
const SYNONYMS={
 code:['kods','preces kods','prek k','preckods','artikuls','artikula kods','art nr','art. nr','sku','product code','item code'],
 name:['precu nosaukums','preces nosaukums','nosaukums','prece','produkts','product name','item name'],
 unit:['merv','mervieniba','mer vien','merv.','mer vieniba','vieniba','unit','uom'],
 invoice_price:['cena','vienibas cena','iepirkuma cena','cena bez pvn','pz cena','pz_cena','pavadzimes cena','pavadzimes cena bez pvn','price','unit price'],
 barcode:['svitrkods','svitru kods','svitrukods','svitr kods','ean','ean13','ean 13','gtin','barcode'],
 shelf_price:['plaukta cena','plaukta cena bez pvn','pl cena','pl_cena','pardosanas cena','mazumtirdzniecibas cena','retail price','selling price']
};
export const headerKey=(value)=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('lv').replace(/[_\-.]/g,' ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const INDEX=Object.fromEntries(Object.entries(SYNONYMS).flatMap(([key,values])=>values.map(v=>[headerKey(v),key])));
function xmlDoc(source){if(source.length>10_000_000)throw Error('XLSX XML daļa ir pārāk liela');const doc=new DOMParser().parseFromString(source,'application/xml');if(doc.querySelector('parsererror'))throw Error('Bojāts XLSX XML');return doc;}
const elements=(node,tag)=>Array.from(node.getElementsByTagName(tag));
const cellColumn=(ref)=>{const letters=String(ref||'').match(/^[A-Z]+/)?.[0]||'';return [...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;};
function getValue(cell,shared){
 const kind=cell.getAttribute('t')||'';if(kind==='e')return {error:'Excel šūnā ir aprēķina kļūda'};
 const v=elements(cell,'v')[0]?.textContent??'';const formula=elements(cell,'f').length>0;
 if(formula&&!v.trim()&&kind!=='inlineStr')return {error:'Formulai nav saglabāts aprēķina rezultāts. Pārrēķini un saglabā failu Excel.'};
 if(kind==='s'){const n=Number(v);if(!Number.isInteger(n)||n<0||n>=shared.length)throw Error('Bojāts XLSX teksta indekss');return {text:shared[n]};}
 if(kind==='inlineStr')return {text:elements(cell,'t').map(e=>e.textContent).join('')};
 return {text:v};
}
function sheetPath(target){
 if(!target||target.includes('..')||target.includes('\\')||target.includes('://'))throw Error('Neatbalstīta XLSX darblapas atrašanās vieta');
 const path=target.startsWith('/xl/')?target.slice(1):target.startsWith('xl/')?target:'xl/'+target.replace(/^\//,'');
 if(!/^xl\/worksheets\/[a-zA-Z0-9_.-]+\.xml$/.test(path))throw Error('Neatbalstīts XLSX lapas ceļš');
 return path;
}
const isPresent=(v)=>v!==undefined&&v!==null&&String(v).trim()!=='';
/** Import storage supports max 4 decimal places. Round Excel calculation noise
 * only at the documented storage boundary (not during the editable display).
 * All arithmetic here is string-based: never round a monetary amount via JS float.
 */
export function importDecimal(raw,maxDigits=4){
 const clean=String(raw??'').trim().replace(/\s+/g,'').replace(',','.');
 if(!/^\d+(?:\.\d+)?$/.test(clean))return null;
 const [integer,decimals='']=clean.split('.');
 if(integer.length>12||decimals.length>80)return null;
 const trimmed=decimals.slice(0,maxDigits).padEnd(maxDigits,'0');
 let scaled=BigInt(integer)*(10n**BigInt(maxDigits))+BigInt(trimmed||'0');
 if(decimals.length>maxDigits&&decimals[maxDigits]>='5')scaled++;
 const scale=10n**BigInt(maxDigits);
 const value=String(scaled/scale)+'.'+String(scaled%scale).padStart(maxDigits,'0');
 return value;
}

function candidates(sheet){
 return sheet.rows.filter(r=>r.row<=30).map(r=>{
  const mapping={},score={};
  for(const [col,item] of Object.entries(r.cells)){
   const key=INDEX[headerKey(item.text)];
   if(key&&!Object.prototype.hasOwnProperty.call(mapping,key)){mapping[key]=Number(col);score[key]=2;}
  }
  return {row:r.row,mapping,score:Object.keys(mapping).length};
 }).sort((a,b)=>b.score-a.score||a.row-b.row);
}
export async function inspectInvoiceXlsx(file){
 if(!file||!/\.xlsx?$/i.test(file.name)||file.size<100||file.size>12_000_000)throw Error('Izvēlies XLS vai XLSX failu līdz 12 MB');
 if(/\.xls$/i.test(file.name)){const sheets=await readLegacyXls(file);return buildInspection(file.name,sheets);}
 if(!globalThis.JSZip)throw Error('XLSX lasītājs nav ielādēts');
 let zip;try{zip=await globalThis.JSZip.loadAsync(await file.arrayBuffer());}catch{throw Error('Fails nav derīgs XLSX');}
 if(Object.keys(zip.files).some(f=>f.includes('..')||/externalLinks\/|vbaProject|macro/i.test(f)))throw Error('XLSX ar makro vai ārējām saitēm nav atļauts');
 if(!zip.file('xl/workbook.xml')||!zip.file('xl/_rels/workbook.xml.rels'))throw Error('Nepilnīgs XLSX fails');
 const wb=xmlDoc(await zip.file('xl/workbook.xml').async('text'));
 const rel=xmlDoc(await zip.file('xl/_rels/workbook.xml.rels').async('text'));
 const rels=new Map(elements(rel,'Relationship').map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));
 const stringsFile=zip.file('xl/sharedStrings.xml');
 const shared=stringsFile?elements(xmlDoc(await stringsFile.async('text')),'si').map(s=>elements(s,'t').map(t=>t.textContent).join('')):[];
 const sheets=[];
 for(const s of elements(wb,'sheet').slice(0,15)){
  const id=s.getAttribute('r:id')||s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
  const path=sheetPath(rels.get(id));if(!zip.file(path))throw Error('Nav atrasta XLSX darblapa');
  const sheetDoc=xmlDoc(await zip.file(path).async('text'));const rows=[];
  for(const r of elements(sheetDoc,'row').slice(0,5000)){
   const row=Number(r.getAttribute('r'));if(!Number.isInteger(row)||row<1)continue;
   const cells={};for(const c of elements(r,'c')){
    const col=cellColumn(c.getAttribute('r'));if(col<0||col>150)continue;
    const value=getValue(c,shared);if(value.error||isPresent(value.text))cells[col]=value;
   }
   rows.push({row,cells});
  }
  sheets.push({title:s.getAttribute('name')||`Lapa ${sheets.length+1}`,rows,candidates:[]});
  sheets[sheets.length-1].candidates=candidates(sheets[sheets.length-1]);
 }
 return buildInspection(file.name,sheets);
}
function buildInspection(fileName,sheets){
 if(!sheets.length)throw Error('Excel failā nav nevienas darblapas');
 sheets.forEach(sheet=>{sheet.candidates=candidates(sheet)});
 let bestSheet=0;for(let i=1;i<sheets.length;i++)if((sheets[i].candidates[0]?.score||0)>(sheets[bestSheet].candidates[0]?.score||0))bestSheet=i;
 const best=sheets[bestSheet].candidates[0]||{row:12,mapping:{},score:0};
 return {fileName,sheets,sheetIndex:bestSheet,headerRow:best.row,mapping:best.mapping,confidence:best.score};
}
export const normalizedUnit=(raw,allowedUnits=['gabali','komplekti','metri','kg'])=>{
 const v=headerKey(raw),aliases={gabali:['gab','gabals','gabali','gb','pcs','piece','pieces'],komplekti:['kompl','komplekts','komplekti','komplekt','set'],metri:['m','metrs','metri','meter','meters'],kg:['kg','kilograms','kilogrami','kilogram','kgs']};
 for(const [unit,names] of Object.entries(aliases)){if(allowedUnits.includes(unit)&&names.some(n=>headerKey(n)===v))return unit;}
 return allowedUnits.find(u=>headerKey(u)===v)||null;
};
export function parseInvoiceRows(inspection,{sheetIndex=inspection.sheetIndex,headerRow=inspection.headerRow,mapping=inspection.mapping,units=['gabali','komplekti','metri','kg'],edits={},ignoredRows=[]}={}){
 const sheet=inspection.sheets[Number(sheetIndex)];if(!sheet)throw Error('Izvēlies derīgu darblapu');
 const map=Object.fromEntries(FIELDS.map(k=>[k,mapping[k]==null||mapping[k]===''?null:Number(mapping[k])]));
 const used=Object.values(map).filter(n=>n!==null);if(REQUIRED_FIELDS.some(k=>map[k]===null)||used.some(n=>!Number.isInteger(n)||n<0||n>150)||new Set(used).size!==used.length)throw Error('Norādi nosaukuma un PZ cenas kolonnas; pārējās var būt tukšas. Nedrīkst izmantot vienu kolonnu divreiz.');
 const rows=[],problems=[],ignored=[];const ignore=new Set([...ignoredRows].map(Number));let passedData=false,streak=0;
 for(const row of sheet.rows){if(row.row<=Number(headerRow))continue;
  if(ignore.has(row.row)){ignored.push(row.row);continue;}
  const values=Object.fromEntries(FIELDS.map(key=>[key,String((edits[row.row]||{})[key]??(map[key]===null?'':row.cells[map[key]]?.text)??'').trim()]));
  const hasData=Object.values(values).some(isPresent);
  if(!hasData){if(passedData)streak++;if(streak>=6)break;continue;}
  streak=0;
  const lower=headerKey(values.name);
  if(/^(kopa|summa|apmaksa|total|subtotal|kop summa|bez pvn|pvn|ar pvn)$/.test(lower) || ((!values.invoice_price||Number(values.invoice_price)===0) && /^(kopa|summa|apmaksa|total|subtotal|pvn)$/.test(headerKey(values.code))))continue;
  passedData=true;
  let invalid=FIELDS.filter(k=>map[k]!==null&&row.cells[map[k]]?.error && (edits[row.row]||{})[k]===undefined).map(k=>`${INVOICE_FIELDS.find(f=>f.key===k).title}: ${row.cells[map[k]].error}`);
  const price=values.invoice_price.replace(/\s/g,'').replace(',','.');const shelf=values.shelf_price.replace(/\s/g,'').replace(',','.');
  if(!values.name||values.name.length>200)invalid.push('Neatbilstošs preces nosaukums');
  if(values.code.length>50)invalid.push('Preces kods pārsniedz 50 rakstzīmes');
  if(values.barcode.length>100||values.barcode&&!/^[0-9A-Za-z-]+$/.test(values.barcode))invalid.push('Nederīgs svītrkods');
  const parsedPz=importDecimal(price),parsedPl=shelf?importDecimal(shelf):null;
  if(parsedPz===null||Number(parsedPz)<=0||Number(parsedPz)>10000000)invalid.push('PZ cenai jābūt pozitīvam skaitlim');
  if(shelf&&(parsedPl===null||Number(parsedPl)<=0||Number(parsedPl)>10000000))invalid.push('PL cenai jābūt pozitīvam skaitlim');
  const unit=normalizedUnit(values.unit,units);
  if(values.unit&&!unit)invalid.push('Nezināma mērvienība: '+values.unit);
  if(invalid.length){problems.push({row:row.row,values,issues:invalid});continue;}
  rows.push({code:values.code,name:values.name,unit,invoice_price:parsedPz,barcode:values.barcode,shelf_price:parsedPl,source_row:row.row});
 }
 if(rows.length>1000||problems.length>1000)throw Error('Vienā importā atļauts ne vairāk kā 1000 preču rindu');
 return {rows,problems,ignored,total:rows.length+problems.length,sheet:sheet.title,headerRow:Number(headerRow)};
}
/** Existing API retained for all invoice imports; reads XLS and XLSX. */
export async function parseCatalogueXlsx(file){
 const inspection=await inspectInvoiceXlsx(file),parsed=parseInvoiceRows(inspection);
 if(parsed.problems.length)throw Error(`Pārbaudi ${parsed.problems[0].row}. rindu: ${parsed.problems[0].issues.join('; ')}`);
 if(!parsed.rows.length)throw Error('Failā nav importējamu preču rindu');
 return parsed.rows;
}
