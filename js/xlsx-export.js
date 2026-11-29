/** Pure browser-side XLSX export of the ACTUAL catalogue rows committed by the server. */
const escapeXml=s=>Array.from(String(s??'')).filter(c=>{const cp=c.codePointAt(0);return cp===9||cp===10||cp===13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff;}).join('').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const col=n=>{let s='';do{s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)-1;}while(n>=0);return s;};
export async function makeImportedXlsx(items){
 if(!globalThis.JSZip)throw Error('Nav ielādēts XLSX veidotājs');
 const headers=['Rinda failā','Darbība','Kods','Preču nosaukums','Mērv.','Cena (PZ, bez PVN)','Svītrkods','Plaukta cena (ar PVN)','Kataloga ID'];
 const rows=[headers,...items.map(r=>[r.source_row??'',r.status==='updated'?'Atjaunināta':'Pievienota',r.code||'',r.name||'',r.unit||'',r.invoice_price??'',r.barcode||'',r.shelf_price??'',r.item_id||''])];
 const numeric=new Set([0,5,7]);
 const xmlRows=rows.map((row,i)=>`<row r="${i+1}">${row.map((v,j)=>{
  const ref=col(j)+(i+1),value=String(v??'');
  if(i>0&&numeric.has(j)&&value!==''&&/^(?:\d+)(?:\.\d+)?$/.test(value))return `<c r="${ref}"${j===5||j===7?' s="2"':''}><v>${escapeXml(value)}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${i===0?' s="1"':''}><is><t>${escapeXml(value)}</t></is></c>`;
 }).join('')}</row>`).join('');
 const zip=new globalThis.JSZip();
 zip.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
 zip.file('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
 zip.file('xl/workbook.xml','<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Importētās pozīcijas" sheetId="1" r:id="rId1"/></sheets></workbook>');
 zip.file('xl/_rels/workbook.xml.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
 zip.file('xl/styles.xml','<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00 &quot;€&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
 zip.file('xl/worksheets/sheet1.xml',`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData>${xmlRows}</sheetData></worksheet>`);
 return zip.generateAsync({type:'blob',compression:'DEFLATE'});
}
export function offerImportedDownload(blob,sourceName=''){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=new Date().toISOString().slice(0,10).replaceAll('-','')+'_Kataloga_papildinajums_'+String(sourceName||'imports.xlsx').replace(/\.(?:xlsx|xls)$/i,'').replace(/[^a-zA-Z0-9_\-\u00C0-\u024F]/g,'_').slice(0,100)+'.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}

// Inventory LIST export (one row per grouped position, current non-void entries only).
// Worksheet rows: 1 plain title, 2 summary labels, 3 filter-aware subtotal formulas, 4 coloured data headers.
// Currency columns store original numeric precision and DISPLAY two decimals as EUR.
// Text fields are always inline strings, preventing formula injection from user data.
const xmlText=v=>escapeXml(String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,''));
const decimalScaled=(value,scale)=>{
 const raw=String(value??'').trim().replace(',','.');
 const match=/^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
 if(!match||match[3]?.length>scale)throw Error('Nederīga skaitliska vērtība eksportam: '+raw);
 const negative=match[1]==='-'?-1n:1n;
 return negative*(BigInt(match[2])*(10n**BigInt(scale))+BigInt((match[3]||'').padEnd(scale,'0')||'0'));
};
const scaledText=(a,precision)=>{
 const negative=a<0n,abs=negative?-a:a,base=10n**BigInt(precision);
 return (negative?'-':'')+String(abs/base)+(precision?'.'+String(abs%base).padStart(precision,'0'):'');
};
const centsText=a=>scaledText(a,2);
const numberCell=(ref,number,style=0)=>`<c r="${ref}" s="${style}"><v>${xmlText(number)}</v></c>`;
const stringCell=(ref,value,style=0)=>`<c r="${ref}" t="inlineStr" s="${style}"><is><t>${xmlText(value)}</t></is></c>`;
const formulaCell=(ref,formula,cached,style=0)=>`<c r="${ref}" s="${style}"><f>${xmlText(formula)}</f><v>${xmlText(cached)}</v></c>`;
export async function makeInventoryXlsx(items,year){
 if(!globalThis.JSZip)throw Error('Nav ielādēts XLSX veidotājs');
 if(!Array.isArray(items))throw Error('Nederīgi inventarizācijas eksporta dati');
 if(items.length>1048573)throw Error('Vienas Excel lapas maksimālais pozīciju skaits ir 1 048 573');
 const headers=['Datubāzes ID','Nosaukums','Daudzums','Vienība','PZ cena','PL cena','PZ summa','PL summa','Kase','Svītrkods','Komentārs','PZ noapaļošanas korekcija','PL noapaļošanas korekcija'];
 const start=5,last=Math.max(5,items.length+4);
 let pzSum=0n,plSum=0n;
 const body=items.map((r,i)=>{
  const n=i+start;
  const qty=decimalScaled(r.quantity,2);
  const pz=decimalScaled(r.invoice_price,4);
  const pl=r.shelf_price===null||r.shelf_price===undefined||r.shelf_price===''?null:decimalScaled(r.shelf_price,2);
  // Raw values are kept as numbers; the displayed precision is ONLY formatting.
  // For grouped rows the server has already summed individually rounded totals.
  // Show reconciliation corrections in L/M instead of hiding the data.
  const pzLine=decimalScaled(r.invoice_total,2);
  const plLine=r.shelf_total===null||r.shelf_total===undefined?null:decimalScaled(r.shelf_total,2);
  const pzCorrection6=pzLine*10000n-qty*pz; // 1/1,000,000 EUR
  const plCorrection4=plLine===null||pl===null?0n:plLine*100n-qty*pl; // 1/10,000 EUR
  pzSum+=pzLine;if(plLine!==null)plSum+=plLine;
  const cells=[
   stringCell('A'+n,r.reference_entry_id||''),stringCell('B'+n,r.name||''),
   numberCell('C'+n,scaledText(qty,2),5),stringCell('D'+n,r.unit||''),
   numberCell('E'+n,scaledText(pz,4),4),
   pl===null?stringCell('F'+n,''):numberCell('F'+n,scaledText(pl,2),3),
   formulaCell('G'+n,`C${n}*E${n}+L${n}`,centsText(pzLine),3),
   plLine===null?stringCell('H'+n,''):formulaCell('H'+n,`C${n}*F${n}+M${n}`,centsText(plLine),3),
   stringCell('I'+n,r.cash||''),stringCell('J'+n,r.barcode||''),stringCell('K'+n,r.note||''),
   numberCell('L'+n,scaledText(pzCorrection6,6),7),numberCell('M'+n,scaledText(plCorrection4,4),8)
  ];
  return `<row r="${n}">${cells.join('')}</row>`;
 }).join('');
 // Plain title, then summary labels directly ABOVE the formulas, then coloured column headers.
 const title=`<row r="1" ht="23" customHeight="1">${stringCell('A1',`Inventarizācijas ieraksti — ${year}`,9)}</row>`;
 const labels=`<row r="2">${stringCell('G2','PZ summa',9)}${stringCell('H2','PL summa',9)}${stringCell('I2','Starpība',9)}</row>`;
 const totals=`<row r="3" ht="22" customHeight="1">${formulaCell('G3',`SUBTOTAL(109,G5:G${last})`,centsText(pzSum),10)}${formulaCell('H3',`SUBTOTAL(109,H5:H${last})`,centsText(plSum),10)}${formulaCell('I3','H3-G3',centsText(plSum-pzSum),10)}</row>`;
 const header=`<row r="4" ht="24" customHeight="1">${headers.map((t,i)=>stringCell(col(i)+'4',t,1)).join('')}</row>`;
 // Number formats: money -> 2 decimals + €, quantity -> exactly 2 decimals,
 // corrections -> 6/4 decimals. All input numeric precision is preserved.
 const styles=`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00 &quot;€&quot;"/><numFmt numFmtId="165" formatCode="0.00"/><numFmt numFmtId="166" formatCode="0.000000"/><numFmt numFmtId="167" formatCode="0.0000"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><color rgb="FFBA2727"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4E7EB"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
 const widths=[39,33,13,13,16,16,19,19,16,24,43,28,28];
 const worksheet=`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:M${Math.max(4,last)}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${title}${labels}${totals}${header}${body}</sheetData><autoFilter ref="A4:M${last}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
 const zip=new globalThis.JSZip();
 zip.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>');
 zip.file('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>');
 zip.file('docProps/core.xml','<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>AssetAudit</dc:creator></cp:coreProperties>');
 zip.file('docProps/app.xml','<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>AssetAudit</Application></Properties>');
 zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Inventarizācija ${year}" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>`);
 zip.file('xl/_rels/workbook.xml.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
 zip.file('xl/styles.xml',styles);
 zip.file('xl/worksheets/sheet1.xml',worksheet);
 return zip.generateAsync({type:'blob',compression:'DEFLATE'});
}
export function offerInventoryDownload(blob,year){
 const a=document.createElement('a'),url=URL.createObjectURL(blob);
 a.href=url;a.download=`Inventarizacijas_grupas_${year}_${new Date().toISOString().slice(0,10)}.xlsx`;
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
