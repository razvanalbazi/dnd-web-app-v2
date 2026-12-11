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
  async function load() {
    const res = await fetch('/api/dm')
    if (res.status === 401) { setArea(''); setStatus(''); return }
    if (!res.ok) throw Error()
    setArea((await res.json()).area)
    setStatus('')
  }
  useEffect(() => { load().catch(() => setStatus('Server nicht erreichbar.')) }, [])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const key = new FormData(form).get('key')
    setBusy(true)
    try {
      const res = await fetch(area ? '/api/logout' : '/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})})
      if (res.status === 401) {setStatus('Zugangsschlüssel ungültig.');return}
      if (!res.ok) throw Error()
      form.reset()
      await load()
    } catch {setStatus('Verbindung fehlgeschlagen. Bitte erneut versuchen.')}
    finally {setBusy(false)}
  }
  return <><header className="studio-bar"><a className="wordmark" href="/"><b aria-hidden="true">✧</b> Spieltisch</a><h1>DM Studio</h1>{area&&<form onSubmit={submit}><h2>{area}</h2><button className="quiet" disabled={busy}>Abmelden</button></form>}</header>
  {area?<Campaigns/>:<section className="login-panel"><h2>Spielleitung</h2><form onSubmit={submit}><label>DM-Zugangsschlüssel<input name="key" required type="password" autoComplete="current-password"/></label><button disabled={busy}>Anmelden</button></form></section>}<p className="studio-status" role="status">{status}</p></>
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
