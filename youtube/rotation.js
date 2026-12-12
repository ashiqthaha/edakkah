/* Advance in crate order, wrapping without loading the other deck's track. */
export function nextCrateVideo(crate,current,other){
  const ids=[...new Set(crate.map(row=>row.id).filter(Boolean))];
  if(!ids.length)return null;
  const pos=ids.indexOf(current);
  for(let step=1;step<=ids.length;step++){
    const id=ids[(pos+step)%ids.length];
    if(id!==other)return id;
  }
  return null;
}
