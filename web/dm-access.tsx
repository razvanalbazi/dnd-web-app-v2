import {useEffect,useState,type FormEvent} from 'react'

type Device={id:string,label:string,created:number,expires:number,current:0|1}
export function dmAccessMessage(status:number){
  if(status===429)return 'Zu viele Versuche. Bitte mindestens 15 Minuten nach Beginn der Sperrfrist erneut versuchen.'
  if(status===503)return 'Eine Zugangsprüfung läuft bereits. Bitte gleich erneut versuchen.'
  if(status===401||status===403)return 'Zugangsdaten oder Sitzung ungültig.'
  if(status===400)return 'PIN mit mindestens sechs Ziffern oder Passwort mit mindestens 14 Zeichen verwenden.'
  return 'Zugang konnte nicht gespeichert werden.'
}

export function DmAccess({personal,reload}:{personal:boolean,reload:()=>Promise<void>}){
  const [devices,setDevices]=useState<Device[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function load(signal?:AbortSignal){
    const res=await fetch('/api/dm/devices',{signal})
    if(!res.ok)throw Error()
    const data=await res.json()
    if(!signal?.aborted)setDevices(data.devices)
  }
  useEffect(()=>{
    const ac=new AbortController()
    load(ac.signal).catch(()=>{if(!ac.signal.aborted)setMessage('Gespeicherte Geräte konnten nicht geladen werden.')})
    return ()=>ac.abort()
  },[personal])
  async function update(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const form=event.currentTarget,fields=new FormData(form),secret=fields.get('secret')
    if(secret!==fields.get('confirm')){setMessage('Die beiden neuen Eingaben stimmen nicht überein.');return}
    setBusy(true);setMessage('')
    try{
      const res=await fetch('/api/dm/credential',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({secret,...(personal?{current:fields.get('current')}: {})})})
      if(!res.ok){setMessage(dmAccessMessage(res.status));return}
      form.reset()
      await reload()
      await load()
      setMessage('Persönlicher Zugang gespeichert. Andere DM-Sitzungen wurden widerrufen.')
    }catch{setMessage('Verbindung fehlgeschlagen. Bitte erneut versuchen.')}
    finally{setBusy(false)}
  }
  async function revoke(device:Device){
    setBusy(true);setMessage('')
    try{
      const res=await fetch('/api/dm/devices/'+device.id+'/revoke',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
      if(!res.ok){setMessage(dmAccessMessage(res.status));return}
      if(device.current){await reload();return}
      await load()
      setMessage('Gespeichertes Gerät widerrufen.')
    }catch{setMessage('Gerät konnte nicht widerrufen werden.')}
    finally{setBusy(false)}
  }
  return <details className="dm-access"><summary>DM-Zugang und gespeicherte Geräte</summary>
    <div className="dm-access-panel"><form onSubmit={update}>
      {personal&&<label>Aktuelle PIN oder aktuelles Passwort<input name="current" type="password" required autoComplete="current-password"/></label>}
      <label>Neue PIN oder neues Passwort<input name="secret" type="password" required maxLength={128} autoComplete="new-password"/></label>
      <label>Neue Eingabe wiederholen<input name="confirm" type="password" required maxLength={128} autoComplete="new-password"/></label>
      <p>PIN mit mindestens sechs Ziffern oder Passwort mit mindestens 14 Zeichen.</p>
      <button disabled={busy}>{personal?'Zugang ändern':'Persönlichen Zugang einrichten'}</button>
    </form>
    <h3>Gespeicherte Geräte</h3>
    {devices.length===0?<p>Keine Geräte gespeichert.</p>:<ul>{devices.map(device=><li key={device.id}>
      <strong>{device.label}</strong>{device.current===1?' · Dieses Gerät':''} · Ablauf {new Date(device.expires).toLocaleString('de-DE')}
      <button type="button" disabled={busy} aria-label={'Zugang für '+device.label+' widerrufen'} onClick={()=>void revoke(device)}>Widerrufen</button>
    </li>)}</ul>}
    <p role="status">{message}</p></div>
  </details>
}
