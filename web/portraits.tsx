import {ArchiveBatch} from './archive-batches.tsx'
import {useEffect,useState,type FormEvent} from 'react'
import {MAX_MEDIA_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

type Portrait={id:string,sourceId:string,className:string}
type Figure={id:string,name:string,portrait:string|null}
type Preview={sourceId:string,className:string,width:number,height:number,ticket:string}

function PortraitBinding({base,figure,portraits,refresh}:{base:string,figure:Figure,portraits:Portrait[],refresh:()=>Promise<void>}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function bind(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const asset=String(new FormData(event.currentTarget).get('portrait'))||null
    setBusy(true);setMessage('')
    try{
      const response=await fetch(base+'/characters/'+figure.id+'/portrait',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({asset,expected:figure.portrait})})
      if(response.status===409){await refresh();setMessage('Porträt wurde inzwischen geändert. Auswahl prüfen.');return}
      if(!response.ok)throw Error()
      await refresh()
      setMessage(asset?'Porträt für diese Figur freigegeben.':'Porträtfreigabe entfernt.')
    }catch{setMessage('Porträtzuweisung konnte nicht gespeichert werden.')}
    finally{setBusy(false)}
  }
  return <form className="dm-editor" onSubmit={bind}>
    <label>Porträt für {figure.name}<select key={figure.portrait??''} name="portrait" defaultValue={figure.portrait??''} disabled={busy}>
      <option value="">Kein freigegebenes Porträt</option>
      {portraits.map(p=><option key={p.id} value={p.id}>{p.className} · {p.sourceId}</option>)}
    </select></label>
    <button disabled={busy}>Porträtzuweisung speichern</button>
    <span role="status">{message}</span>
  </form>
}

export function PortraitStudio({base,figures,refresh}:{base:string,figures:Figure[],refresh:()=>Promise<void>}){
  const [portraits,setPortraits]=useState<Portrait[]>([])
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Preview|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const endpoint=base+'/portrait-archives'
  async function load(signal?:AbortSignal){
    const response=await fetch(base+'/portraits',{signal})
    if(!response.ok)throw Error()
    const result=await response.json() as {portraits:Portrait[]}
    if(!signal?.aborted)setPortraits(result.portraits)
  }
  useEffect(()=>{
    const abort=new AbortController()
    load(abort.signal).catch(()=>{if(!abort.signal.aborted)setMessage('Porträts konnten nicht geladen werden.')})
    return ()=>abort.abort()
  },[base])
  async function upload(confirm:boolean){
    if(!file||busy)return
    setBusy(true);setMessage('')
    try{
      const headers:Record<string,string>={'Content-Type':'application/zip'}
      if(confirm&&preview)headers['X-Archive-Ticket']=preview.ticket
      const response=await fetch(endpoint+(confirm?'/import':'/preview'),{method:'POST',headers,body:file})
      const data=await response.json().catch(()=>null)
      if(!response.ok){
        if(response.status===409)setPreview(null)
        setMessage(response.status===413?'Das Medienpaket überschreitet 6 MiB.':
          typeof data?.error==='string'?data.error:'Porträtpaket konnte nicht verarbeitet werden.')
        return
      }
      if(!confirm){setPreview(data as Preview);return}
      await load()
      setPreview(null)
      setMessage('Porträt importiert. Eine Figur auswählen, um es freizugeben.')
    }catch{setMessage('Antwort fehlt. Dieselbe Übernahme kann erneut bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <section aria-label="Porträts" className="inventory-panel">
    <h4>Porträts</h4>
    <ArchiveBatch base={base} mode="portraits" onImported={()=>load().catch(()=>setMessage('Porträts konnten nicht geladen werden.'))}/>
    <form className="dm-editor" onSubmit={event=>{event.preventDefault();void upload(false)}}>
      <label>Porträtpaket ZIP<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event=>{
        const candidate=event.currentTarget.files?.[0]??null
        setPreview(null)
        setFile(candidate&&candidate.size<=MAX_MEDIA_ARCHIVE_BYTES?candidate:null)
        setMessage(candidate&&candidate.size>MAX_MEDIA_ARCHIVE_BYTES?'Das Medienpaket überschreitet 6 MiB.':'')
      }}/></label>
      <button disabled={busy||!file}>Porträtpaket prüfen</button>
    </form>
    {preview&&<div><p>Geprüft: {preview.className} · {preview.sourceId} · {preview.width} × {preview.height}</p>
      <button type="button" disabled={busy} onClick={()=>void upload(true)}>Porträtimport bestätigen</button></div>}
    <p role="status">{message}</p>
    {portraits.map(p=><figure key={p.id}>
      <img className="imported-portrait" src={base+'/portraits/'+p.id} alt={'Porträt zu '+p.className}/>
      <figcaption>{p.className} · {p.sourceId}</figcaption>
    </figure>)}
    {portraits.length>0&&figures.map(figure=><PortraitBinding key={figure.id} base={base} figure={figure} portraits={portraits} refresh={refresh}/>)}
  </section>
}
