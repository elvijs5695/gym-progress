/** Read legacy Excel 97-2003 BIFF8 .xls locally, without executing macros or formulas.
 * Only worksheet cell values and formula cached results are used. OLE2 + BIFF8
 * data is strictly bounded; unsupported/encrypted formats fail closed.
 */
const MAX_BYTES=12_000_000, MAX_SHEETS=15, MAX_ROWS=5000, MAX_COLS=151;
const OLE_MAGIC=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1];
const END=0xfffffffe, FREE=0xffffffff;
const fail=message=>{throw Error('XLS: '+message)};
const u16=(bytes,p)=>new DataView(bytes.buffer,bytes.byteOffset+p,2).getUint16(0,true);
const u32=(bytes,p)=>new DataView(bytes.buffer,bytes.byteOffset+p,4).getUint32(0,true);
const f64=(bytes,p)=>new DataView(bytes.buffer,bytes.byteOffset+p,8).getFloat64(0,true);
const text=(bytes,wide)=>new TextDecoder(wide?'utf-16le':'windows-1252').decode(bytes);
function oleStream(bytes){
 if(bytes.length<512||!OLE_MAGIC.every((x,i)=>bytes[i]===x))fail('fails nav īsts binārais Excel .xls');
 const sectorSize=2**u16(bytes,30),miniSize=2**u16(bytes,32),maxSectors=Math.floor((bytes.length-sectorSize)/sectorSize);
 if(![512,4096].includes(sectorSize)||miniSize!==64||maxSectors<1)fail('neatbalstīts OLE2 formāts');
 const sliceSector=id=>{
  if(!Number.isInteger(id)||id>=maxSectors||id<0)fail('bojāta OLE2 sektoru ķēde');
  const start=sectorSize+id*sectorSize;return bytes.subarray(start,start+sectorSize);
 };
 const difat=[];
 const addDifat=(value)=>{if(value!==FREE){if(value>=maxSectors)fail('bojāts OLE2 FAT indekss');difat.push(value)}};
 for(let n=0;n<109;n++)addDifat(u32(bytes,76+4*n));
 const fatSize=u32(bytes,44),dirStart=u32(bytes,48),miniFatStart=u32(bytes,60),miniFatCount=u32(bytes,64),difatCount=u32(bytes,72);
 let next=u32(bytes,68),seen=new Set();
 if(fatSize>maxSectors||difatCount>maxSectors||miniFatCount>maxSectors)fail('bojātas OLE2 tabulas');
 for(let i=0;i<difatCount;i++){
  if(seen.has(next))fail('cikliska DIFAT ķēde');seen.add(next);
  const sector=sliceSector(next);
  for(let j=0;j<sectorSize/4-1;j++)addDifat(u32(sector,j*4));
  next=u32(sector,sectorSize-4);
 }
 if(difat.length<fatSize)fail('nepilnīga OLE2 FAT');
 const fat=new Uint32Array(fatSize*sectorSize/4);
 for(let i=0;i<fatSize;i++){const sector=sliceSector(difat[i]);for(let j=0;j<sectorSize/4;j++)fat[i*(sectorSize/4)+j]=u32(sector,j*4)}
 const chain=(start,table,max)=>{const result=[];let pos=start;const visited=new Set();while(pos!==END&&pos!==FREE){
  if(!Number.isInteger(pos)||pos<0||pos>=table.length||visited.has(pos)||result.length>max)fail('bojāta vai cikliska OLE2 ķēde');
  visited.add(pos);result.push(pos);pos=table[pos];
 }return result};
 const regular=(start,size)=>{if(size>MAX_BYTES||size<0)fail('pārlieku liela darbgrāmatas straume');const list=chain(start,fat,maxSectors);if(list.length*sectorSize<size)fail('nepilnīga Excel straume');const output=new Uint8Array(list.length*sectorSize);list.forEach((id,i)=>output.set(sliceSector(id),i*sectorSize));return output.subarray(0,size)};
 const dirSectorIds=chain(dirStart,fat,maxSectors);
 if(!dirSectorIds.length||dirSectorIds.length*sectorSize>MAX_BYTES)fail('bojāta Excel direktoriju straume');
 const dirs=new Uint8Array(dirSectorIds.length*sectorSize);
 dirSectorIds.forEach((id,i)=>dirs.set(sliceSector(id),i*sectorSize));
 const entries=[];
 for(let off=0;off+128<=dirs.length;off+=128){
  const nameLen=u16(dirs,off+64),kind=dirs[off+66];if(nameLen<2||nameLen>64||nameLen%2)continue;
  const name=text(dirs.subarray(off,off+nameLen-2),true);
  const sizeLow=u32(dirs,off+120),sizeHi=u32(dirs,off+124);if(sizeHi!==0)fail('pārāk liela Excel straume');
  entries.push({name,kind,start:u32(dirs,off+116),size:sizeLow});
 }
 const root=entries.find(e=>e.kind===5),book=entries.find(e=>e.kind===2&&/^(Workbook|Book)$/i.test(e.name));
 if(!root||!book)fail('nav atrasta Excel darbgrāmata');
 if(book.size>=u32(bytes,56))return regular(book.start,book.size);
 // Excel small streams are addressed through a separate mini-sector allocation table.
 const miniFatBytes=miniFatCount?regular(miniFatStart,miniFatCount*sectorSize):new Uint8Array();
 const miniTable=new Uint32Array(miniFatBytes.length/4);
 for(let j=0;j<miniTable.length;j++)miniTable[j]=u32(miniFatBytes,j*4);
 const rootStream=regular(root.start,root.size),parts=chain(book.start,miniTable,Math.ceil(rootStream.length/miniSize));
 if(parts.length*miniSize<book.size)fail('nepilnīga Excel mini-straume');
 const data=new Uint8Array(parts.length*miniSize);
 parts.forEach((id,i)=>{const from=id*miniSize;if(from+miniSize>rootStream.length)fail('bojāts mini-sektors');data.set(rootStream.subarray(from,from+miniSize),i*miniSize)});
 return data.subarray(0,book.size);
}
function biffRecords(bytes,start=0,limit=bytes.length){
 const rows=[];let offset=start;
 while(offset+4<=limit){const id=u16(bytes,offset),len=u16(bytes,offset+2);offset+=4;
  if(offset+len>limit)fail('bojāts BIFF ieraksta garums');
  rows.push({id,data:bytes.subarray(offset,offset+len),offset:offset-4});offset+=len;
  if(id===0x000a)break;
 }return rows;
}
// Shared strings may span BIFF CONTINUE records and switch compressed/unicode
// encoding at a continuation boundary; retain the boundary markers.
function sharedStrings(parts){
 if(!parts.length)return [];
 let segment=0,offset=0;
 const requireByte=()=>{while(segment<parts.length&&offset>=parts[segment].length){segment++;offset=0}if(segment>=parts.length)fail('bojāts XLS teksts')};
 const byte=()=>{requireByte();return parts[segment][offset++]};
 const little16=()=>byte()|(byte()<<8);
 const little32=()=>little16()+(little16()*65536);
 const skip=n=>{for(let i=0;i<n;i++)byte()};
 little32();const count=little32();if(count>100000)fail('pārāk daudz koplietotu virkņu');
 const values=[];
 for(let i=0;i<count;i++){
  const length=little16(),flags=byte();let wide=!!(flags&1),runs=0,extra=0;
  if(flags&8)runs=little16();if(flags&4)extra=little32();
  if(length>32000||runs>10000||extra>MAX_BYTES)fail('nesamērīgi XLS teksta izmēri');
  let value='';for(let j=0;j<length;j++){
   if(offset>=parts[segment].length&&segment+1<parts.length){segment++;offset=0;wide=!!(byte()&1)}
   const code=wide?little16():byte();value+=String.fromCharCode(code);
  }
  skip(runs*4+extra);values.push(value);
 }
 return values;
}
function biffString(bytes,off){
 if(off+3>bytes.length)return '';
 const len=u16(bytes,off),opt=bytes[off+2];let p=off+3;
 const fmt=!!(opt&8),ext=!!(opt&4);
 if(fmt)p+=2;if(ext)p+=4;
 if(p+len*(opt&1?2:1)>bytes.length)fail('bojāts XLS šūnas teksts');
 return text(bytes.subarray(p,p+len*(opt&1?2:1)),!!(opt&1));
}
function rk(n){const mult=n&1,asInt=n&2;let value;
 if(asInt)value=(n>>2);else{const bits=new ArrayBuffer(8),view=new DataView(bits);view.setUint32(0,0,true);view.setUint32(4,n&0xfffffffc,true);value=view.getFloat64(0,true)}
 return mult?value/100:value;
}
function parseBook(bytes){
 const globals=biffRecords(bytes,0),bounds=[],sst=[];
 for(let i=0;i<globals.length;i++){
  const {id,data}=globals[i];
  if(id===0x002f)fail('šifrētas darbgrāmatas netiek atbalstītas');
  if(id===0x0085&&data.length>=8){
   const offset=u32(data,0),kind=data[5],len=data[6],wide=data[7]&1;
   if(8+len*(wide?2:1)>data.length)fail('bojāts darblapas nosaukums');
   if(kind===0)bounds.push({title:text(data.subarray(8,8+len*(wide?2:1)),!!wide),offset});
  }
  if(id===0x00fc){sst.push(data);while(globals[i+1]?.id===0x003c)sst.push(globals[++i].data)}
 }
 const strings=sharedStrings(sst),sheets=[];
 for(const sheet of bounds.slice(0,MAX_SHEETS)){
  if(sheet.offset<0||sheet.offset>=bytes.length)fail('bojāta XLS lapas norāde');
  const cellsByRow=new Map(),records=biffRecords(bytes,sheet.offset);
  let formulaAt=null;
  const put=(row,col,value)=>{if(row>=MAX_ROWS||col>=MAX_COLS||row<0||col<0||value===null||value===undefined||value==='')return;
   if(!cellsByRow.has(row))cellsByRow.set(row,{});
   cellsByRow.get(row)[col]={text:value instanceof Date?value.toISOString():String(value)};
  };
  for(const {id,data} of records){
   if(id===0x002f)fail('šifrētas darblapas netiek atbalstītas');
   if([0x0203,0x027e,0x00fd,0x0204,0x0006,0x00d6,0x00bd,0x0207].includes(id)&&data.length<6)continue;
   if(id===0x0203&&data.length>=14)put(u16(data,0),u16(data,2),f64(data,6));
   if(id===0x027e&&data.length>=10)put(u16(data,0),u16(data,2),rk(u32(data,6)));
   if(id===0x00bd&&data.length>=12){const row=u16(data,0),first=u16(data,2),last=u16(data,data.length-2);
    for(let j=first;j<=last&&6+(j-first)*6+4<=data.length-2;j++)put(row,j,rk(u32(data,6+(j-first)*6)));
   }
   if(id===0x00fd&&data.length>=10){const idx=u32(data,6);if(idx>=strings.length)fail('bojāts koplietotas virknes indekss');put(u16(data,0),u16(data,2),strings[idx]);}
   if((id===0x0204||id===0x00d6)&&data.length>=8){
    const len=u16(data,6);if(id===0x0204&&8+len<=data.length)put(u16(data,0),u16(data,2),text(data.subarray(8,8+len),false));
    else put(u16(data,0),u16(data,2),biffString(data,6));
   }
   if(id===0x0006&&data.length>=14){
    const row=u16(data,0),col=u16(data,2);formulaAt=null;
    if(data[12]===0xff&&data[13]===0xff){
     if(data[6]===0)formulaAt={row,col};
     else if(data[6]===1)put(row,col,data[8]?'TRUE':'FALSE');
    }else put(row,col,f64(data,6));
   }
   if(id===0x0207&&formulaAt){put(formulaAt.row,formulaAt.col,biffString(data,0));formulaAt=null;}
  }
  const rows=[...cellsByRow].sort((a,b)=>a[0]-b[0]).map(([row,cells])=>({row:row+1,cells}));
  sheets.push({title:sheet.title||`Lapa ${sheets.length+1}`,rows});
 }
 if(!sheets.length)fail('nav lasāmu darblapu');
 return sheets;
}
export async function readLegacyXls(file){
 if(!file||!/\.xls$/i.test(file.name)||file.size<512||file.size>MAX_BYTES)fail('izvēlies XLS failu līdz 12 MB');
 return parseBook(oleStream(new Uint8Array(await file.arrayBuffer())));
}
