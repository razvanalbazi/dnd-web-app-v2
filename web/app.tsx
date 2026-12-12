import {DmAccess,dmAccessMessage} from './dm-access.js'
import {Display} from './projection.js'
import {Player} from './player.js'
import {Campaigns} from './campaigns.js'
import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

function Studio() {
  const [area,setArea] = useState('')
  const [status,setStatus] = useState('Verbindung wird geprüft …')
  const [busy,setBusy] = useState(false)
  const [personal,setPersonal] = useState<boolean|null>(null)
  const [remember,setRemember] = useState(false)
  async function load() {
    const res = await fetch('/api/dm')
    if(res.status===401){
      const mode=await fetch('/api/login')
      if(!mode.ok)throw Error()
      setPersonal((await mode.json()).personal)
      setArea('');setStatus('');return
    }
    if (!res.ok) throw Error()
    const session=await res.json()
    setArea(session.area);setPersonal(session.personal)
    setStatus('')
  }
  useEffect(() => { load().catch(() => setStatus('Server nicht erreichbar.')) }, [])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields=new FormData(form),key=fields.get('key')
    setBusy(true)
    try {
      const res = await fetch(area ? '/api/logout' : '/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(area?{}:{key,remember,device:fields.get('device')??undefined})})
      if (!res.ok) {setStatus(res.status===401&&!personal?'Zugangsschlüssel ungültig.':dmAccessMessage(res.status));return}
      form.reset()
      await load()
    } catch {setStatus('Verbindung fehlgeschlagen. Bitte erneut versuchen.')}
    finally {setBusy(false)}
  }
  return <><header className="studio-bar"><a className="wordmark" href="/"><b aria-hidden="true">✧</b> Spieltisch</a><h1>DM Studio</h1>{area&&<form onSubmit={submit}><h2>{area}</h2><button className="quiet" disabled={busy}>Abmelden</button></form>}{area&&<DmAccess personal={personal===true} reload={load}/>}</header>
  {area?<Campaigns/>:<section className="login-panel"><h2>Spielleitung</h2>
    {personal!==null&&<form onSubmit={submit}><label>{personal?'PIN oder Passwort':'DM-Zugangsschlüssel'}<input name="key" required type="password" autoComplete="current-password"/></label>
      <label><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>Auf diesem vertrauenswürdigen Gerät angemeldet bleiben</label>
      {remember&&<label>Gerätename<input name="device" maxLength={60} placeholder="Dieser Browser"/></label>}
      <button disabled={busy}>Anmelden</button></form>}
  </section>}<p className="studio-status" role="status">{status}</p></>
}
const roles = [
  ['/dm','DM Studio','Spielabend vorbereiten und leiten'],
  ['/player','Player Companion','Mit dem eigenen Charakter teilnehmen'],
  ['/display','Battlefield Display','Freigegebene Szenen am Tisch zeigen']
]
function App() {
  const path = location.pathname
  if(path === '/display') return <Display/>
  if(path==='/dm')return <main className="dm-app"><Studio/></main>
  if(path==='/player')return <main className="player-app"><Player/></main>
  return <main className="role-home"><header className="wordmark"><b aria-hidden="true">✧</b> Spieltisch</header><h1>Am Spieltisch</h1><nav>{roles.map(([url,name,description])=><a href={url} key={url}><strong>{name}</strong><span>{description}</span><i aria-hidden="true">↗</i></a>)}</nav></main>
}
createRoot(document.getElementById('root')!).render(<App/>)
