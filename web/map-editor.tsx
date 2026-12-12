import {useState} from 'react'

async function readMap(file:File){
 if(file.size>8*1024*1024)throw Error('PNG-Dateien dürfen höchstens 8 MiB groß sein.')
 const h=new DataView(await file.slice(0,33).arrayBuffer())
 if(h.byteLength<33||h.getUint32(0)!==0x89504e47||h.getUint32(4)!==0x0d0a1a0a||h.getUint32(8)!==13||h.getUint32(12)!==0x49484452)throw Error('Bitte eine PNG-Karte wählen.')
 const width=h.getUint32(16),height=h.getUint32(20)
 if(width<4||height<4||width>2048||height>2048||width*height>2097152)throw Error('Erlaubt sind 4 bis 2048 Pixel je Seite und höchstens 2 Megapixel.')
 const image=await createImageBitmap(file)
 try{
  if(image.width!==width||image.height!==height)throw Error('Die PNG-Abmessungen sind ungültig.')
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d',{alpha:false})
  if(!ctx)throw Error('Bildverarbeitung ist nicht verfügbar.')
  ctx.fillStyle='#181b1c';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0)
  const pixels=ctx.getImageData(0,0,width,height).data,bytes=new Uint8Array(width*height*3)
  for(let i=0,j=0;i<pixels.length;i+=4){bytes[j++]=pixels[i];bytes[j++]=pixels[i+1];bytes[j++]=pixels[i+2]}
  return {width,height,bytes}
 }finally{image.close()}
}
export type Layers={asset:string|null,liveAsset:string|null,mask:number,revision:string|null}
export function MapEditor({campaign,layers,visible,onChange,onManualUpload}:{campaign:string,layers:Layers,visible:boolean,onChange:(next:Layers)=>void,onManualUpload:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const base='/api/dm/campaigns/'+campaign+'/map'
 async function sync(){
  const response=await fetch('/api/dm/campaigns/'+campaign+'/projection')
  if(!response.ok)throw Error('Bestand konnte nicht geladen werden.')
  const data=await response.json()
  onChange(data.layers)
 }
 async function upload(file:File){
  setBusy(true);setError('')
  try{
   const {width,height,bytes}=await readMap(file)
   const r=await fetch(base+'?width='+width+'&height='+height+'&expected='+(layers.asset??''),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes})
   if(!r.ok){await sync();throw Error('Kartenimport wurde abgelehnt. Bitte den aktuellen Entwurf prüfen.')}
   await sync()
   onManualUpload()
  }catch(e){setError(e instanceof Error?e.message:'Import fehlgeschlagen.')}finally{setBusy(false)}
 }
 async function change(cell:number){
  setBusy(true);setError('')
  try{
   const r=await fetch(base+'/reveal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset:layers.asset,mask:layers.mask^(1<<cell),expected:layers.mask,revision:layers.revision})})
   if(!r.ok){await sync();throw Error('Freigabe wurde geändert. Bitte Auswahl prüfen.')}
   await sync()
  }catch(e){setError(e instanceof Error?e.message:'Aufdeckung fehlgeschlagen.')}finally{setBusy(false)}
 }
 return <details className="map-import"><summary>Karte importieren und aufdecken</summary>
 <label>Lokale PNG-Karte<input type="file" accept="image/png" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file)}}/></label>
 <p>Bis 8 MiB, 2048 Pixel je Seite und 2 Megapixel. Neu freigegebene Karten starten verdeckt.</p>
 {layers.asset&&visible&&layers.liveAsset===layers.asset&&<fieldset disabled={busy}><legend>Bereiche auf dem Beamer aufdecken oder verdecken</legend>
 <div className="reveal-cells">{Array.from({length:16},(_,i)=><button type="button" key={i} aria-pressed={!!(layers.mask&(1<<i))} onClick={()=>change(i)}>{'ABCD'[i%4]}{1+Math.floor(i/4)}</button>)}</div></fieldset>}
 {error&&<p role="alert">{error}</p>}</details>
}
