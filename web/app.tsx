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
  return <><h1>DM Studio</h1><form onSubmit={submit}>{area ? <><h2>{area}</h2><p>Hier entsteht deine Kampagnenvorbereitung.</p></> : <label>DM-Zugangsschlüssel<input name="key" required type="password" autoComplete="current-password"/></label>}<button disabled={busy}>{area?'Abmelden':'Anmelden'}</button></form><p role="status">{status}</p></>
}
const roles = [
  ['/dm','DM Studio','Spielabend vorbereiten und leiten'],
  ['/player','Player Companion','Mit dem eigenen Charakter teilnehmen'],
  ['/display','Battlefield Display','Freigegebene Szenen am Tisch zeigen']
]
function App() {
  const path = location.pathname
  if(path === '/display') return <main className="projection"><h1>Battlefield Display</h1><p>Wartet auf eine freigegebene Szene.</p></main>
  return <main><header><a href="/">Spieltisch</a></header>{path === '/dm' ? <Studio/> : path === '/player' ? <><h1>Player Companion</h1><p>Für deinen Charakter ist eine Einladung der Spielleitung erforderlich.</p></> : <><h1>Am Spieltisch</h1><p>Wähle deinen Zugang für den Spielabend.</p><nav>{roles.map(([url,name,description])=><a href={url} key={url}><strong>{name}</strong><span>{description}</span><i aria-hidden="true">↗</i></a>)}</nav></>}</main>
}
createRoot(document.getElementById('root')!).render(<App/>)
