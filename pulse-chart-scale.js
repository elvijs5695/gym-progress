/** Select heart-rate points used for the vertical chart range.
 * Every sample is still drawn; only a clearly isolated low point is omitted
 * from range calculation so it cannot flatten the rest of the curve.
 */
export function pulseChartScaleValues(samples) {
  const rows=(Array.isArray(samples)?samples:[])
    .filter(row=>Number.isFinite(Number(row?.time))&&Number.isFinite(Number(row?.bpm))&&Number(row.bpm)>=30&&Number(row.bpm)<=240)
    .slice().sort((a,b)=>Number(a.time)-Number(b.time));
  const bpm=rows.map(row=>Number(row.bpm));
  if(bpm.length<8)return {values:bpm,removed:0};
  const sorted=bpm.slice().sort((a,b)=>a-b),p10=sorted[Math.floor((sorted.length-1)*.1)],removedIndexes=new Set();
  for(let i=1;i<rows.length-1;i++){
    const value=Number(rows[i].bpm),before=rows[i-1],after=rows[i+1];
    if(value>p10-15)continue;
    if(Number(rows[i].time)-Number(before.time)>120000||Number(after.time)-Number(rows[i].time)>120000)continue;
    if(Number(before.bpm)-value>=18&&Number(after.bpm)-value>=18)removedIndexes.add(i);
  }
  const values=bpm.filter((_,index)=>!removedIndexes.has(index));
  if(values.length<Math.ceil(bpm.length*.7))return {values:bpm,removed:0};
  return {values,removed:removedIndexes.size};
}
