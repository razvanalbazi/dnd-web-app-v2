import {useState,type FormEvent} from 'react'
import {MAX_CAMPAIGN_ARCHIVE_BYTES} from '../shared/campaign-archive.ts'

type Preview={added:number,unchanged:number,conflicts:string[],ticket?:string}
export function ItemBatch({campaign,onImported}:{campaign:string,onImported:()=>void}){
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Preview|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function submit(confirm:boolean){
    if(!file||busy||(confirm&&!preview?.ticket))return
    setBusy(true);setMessage('')
    if(!confirm)setPreview(null)
    try{
      const headers:Record<string,string>={'Content-Type':'application/zip'}
      if(confirm&&preview?.ticket)headers['X-Archive-Ticket']=preview.ticket
      const endpoint='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/item-archives/'+(confirm?'import':'preview')
      const response=await fetch(endpoint,{method:'POST',headers,body:file})
      const data=await response.json().catch(()=>null)
      if(!response.ok){
        if(response.status===409)setPreview(null)
        setMessage(typeof data?.error==='string'?data.error:'Gegenstandsstapel konnte nicht verarbeitet werden.')
      }else if(confirm){
        setPreview(null);onImported()
        setMessage(data.added+' Vorlagen übernommen · '+data.unchanged+' unverändert.')
      }else setPreview(data as Preview)
    }catch{setMessage('Antwort fehlt. Derselbe Stapel kann erneut geprüft und bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <section aria-label="Gegenstandsstapel" className="inventory-form">
    <h4>Gegenstandsstapel</h4>
    <form onSubmit={(event:FormEvent)=>{event.preventDefault();void submit(false)}}>
      <label>Gegenstandspaket ZIP<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event=>{
        const chosen=event.currentTarget.files?.[0]??null
        setPreview(null)
        setFile(chosen&&chosen.size<=MAX_CAMPAIGN_ARCHIVE_BYTES?chosen:null)
        setMessage(chosen&&chosen.size>MAX_CAMPAIGN_ARCHIVE_BYTES?'Das Paket überschreitet 1 MiB.':'')
      }}/></label>
      <button disabled={busy||!file}>Stapel prüfen</button>
    </form>
    {preview&&<>
      <p>{preview.added} neu · {preview.unchanged} unverändert · {preview.conflicts.length} Konflikte</p>
      {preview.conflicts.length>0&&<p>Abweichende Quell-IDs: {preview.conflicts.slice(0,8).join(', ')}{preview.conflicts.length>8?' …':''}</p>}
      {preview.ticket&&<button type="button" disabled={busy} onClick={()=>void submit(true)}>Stapel übernehmen</button>}
    </>}
    <p role="status">{message}</p>
  </section>
}
