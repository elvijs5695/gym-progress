const MAX_ARCHIVE_BYTES=150*1024*1024;
const MAX_XML_BYTES=150*1024*1024;

/** Read Apple's export.xml directly from an Apple Health ZIP archive.
 * Supports stored and standard DEFLATE ZIP members without a server upload.
 */
export async function readAppleHealthXmlFile(file){
 if(!file||typeof file.arrayBuffer!=='function')throw new Error('Choose an Apple Health XML or ZIP export.');
 if(file.size>MAX_ARCHIVE_BYTES)throw new Error('The Apple Health export is too large to open safely on this device.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(bytes.length<4)throw new Error('The selected Apple Health export is empty or damaged.');
 const prefix=new TextDecoder('utf-8',{fatal:false}).decode(bytes.subarray(0,128)).replace(/^\uFEFF/,'').trimStart();
 if(/\.xml$/i.test(file.name||'')||prefix.startsWith('<?xml')||prefix.startsWith('<HealthData')||prefix.startsWith('<!DOCTYPE')){
  const text=new TextDecoder('utf-8',{fatal:false}).decode(bytes);
  if(!text.includes('HKQuantityTypeIdentifierHeartRate')&&!text.includes('HKQuantityTypeIdentifierBodyMass'))throw new Error('No supported Apple Health pulse or weight records were found in this XML.');
  return text;
 }
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const eocdMin=Math.max(0,bytes.length-22-65535);let eocd=-1;
 for(let offset=bytes.length-22;offset>=eocdMin;offset--){if(view.getUint32(offset,true)===0x06054b50){eocd=offset;break;}}
 if(eocd<0)throw new Error('This ZIP archive is invalid or incomplete.');
 const entryCount=view.getUint16(eocd+10,true),directoryOffset=view.getUint32(eocd+16,true);
 if(entryCount===0xffff||directoryOffset===0xffffffff)throw new Error('This Apple Health ZIP uses an unsupported large-archive format.');
 const decoder=new TextDecoder('utf-8',{fatal:false});let offset=directoryOffset,entry=null;
 for(let index=0;index<entryCount;index++){
  if(offset+46>bytes.length||view.getUint32(offset,true)!==0x02014b50)throw new Error('This ZIP archive has a damaged file directory.');
  const flags=view.getUint16(offset+8,true),method=view.getUint16(offset+10,true),compressedSize=view.getUint32(offset+20,true),xmlSize=view.getUint32(offset+24,true),nameLength=view.getUint16(offset+28,true),extraLength=view.getUint16(offset+30,true),commentLength=view.getUint16(offset+32,true),localOffset=view.getUint32(offset+42,true);
  const name=decoder.decode(bytes.subarray(offset+46,offset+46+nameLength));
  if(/(?:^|\/)export\.xml$/i.test(name)){entry={flags,method,compressedSize,xmlSize,localOffset};break;}
  offset+=46+nameLength+extraLength+commentLength;
 }
 if(!entry)throw new Error('The ZIP does not contain Apple Health export.xml.');
 if(entry.flags&1)throw new Error('The Apple Health ZIP is encrypted and cannot be opened here.');
 if(entry.xmlSize>MAX_XML_BYTES||entry.compressedSize>MAX_ARCHIVE_BYTES)throw new Error('The Apple Health XML is too large to open safely on this device.');
 if(entry.localOffset+30>bytes.length||view.getUint32(entry.localOffset,true)!==0x04034b50)throw new Error('The Apple Health ZIP file entry is damaged.');
 const localNameLength=view.getUint16(entry.localOffset+26,true),localExtraLength=view.getUint16(entry.localOffset+28,true),dataStart=entry.localOffset+30+localNameLength+localExtraLength,dataEnd=dataStart+entry.compressedSize;
 if(dataEnd>bytes.length)throw new Error('The Apple Health ZIP file entry is truncated.');
 const compressed=bytes.subarray(dataStart,dataEnd);let xmlBytes;
 if(entry.method===0)xmlBytes=compressed;
 else if(entry.method===8){
  if(typeof DecompressionStream!=='function')throw new Error('This browser cannot open compressed ZIP files. Choose export.xml from the archive instead.');
  let stream;try{stream=new DecompressionStream('deflate-raw');}catch{throw new Error('This browser cannot open compressed ZIP files. Choose export.xml from the archive instead.');}
  const reader=new Blob([compressed]).stream().pipeThrough(stream).getReader(),chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_XML_BYTES){await reader.cancel();throw new Error('The Apple Health XML is too large to open safely on this device.');}chunks.push(value);}}finally{reader.releaseLock();}
  xmlBytes=new Uint8Array(total);let position=0;for(const chunk of chunks){xmlBytes.set(chunk,position);position+=chunk.byteLength;}
 }else throw new Error('This Apple Health ZIP uses an unsupported compression method.');
 const text=decoder.decode(xmlBytes);
 if(!text.includes('HKQuantityTypeIdentifierHeartRate')&&!text.includes('HKQuantityTypeIdentifierBodyMass'))throw new Error('No supported Apple Health pulse or weight records were found in this XML.');
 return text;
}

/** Parse Apple Health body-mass records from the app's first recorded workout onward. */
export function parseAppleHealthWeightRecords(xml,fromMillis=0){
 const records=[],seen=new Set(),re=/<Record\b[^>]*\btype=["']HKQuantityTypeIdentifierBodyMass["'][^>]*\/?\s*>/g;
 for(const match of String(xml||'').matchAll(re)){
  const tag=match[0],attr=name=>{const found=tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`));return found?found[1]:'';};
  const time=Date.parse(attr('startDate')),value=Number.parseFloat(attr('value')),unit=attr('unit').toLowerCase();
  if(!Number.isFinite(time)||time<Number(fromMillis)||!Number.isFinite(value))continue;
  const kg=unit==='lb'||unit==='lbs'?value*0.45359237:unit==='kg'?value:NaN;
  if(!Number.isFinite(kg)||kg<25||kg>150)continue;
  const rounded=Math.round(kg*1000)/1000,key=`${time}:${rounded.toFixed(3)}`;
  if(seen.has(key))continue;seen.add(key);records.push({time,weight_kg:rounded,source_key:`apple-health:${time}:${rounded.toFixed(3)}`});
 }
 return records.sort((a,b)=>a.time-b.time);
}
