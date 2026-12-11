import {useState,useEffect} from 'react'
type State={published?:string,black:boolean,grid:number}
function MapScene({name,size}:{name:string,size:number}){
 return <div className="map" aria-label={'Karte '+name}><svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="800" height="450" fill="#4d674c"/><path d="M-30 70Q150 210 300 120T610 140T850 250" fill="none" stroke="#86adb2" strokeWidth="64"/><path d="M50 500Q240 350 320 150T580 -40" fill="none" stroke="#c9b689" strokeWidth="32"/><g fill="#314b39">{[[70,70],[92,83],[440,290],[472,310],[490,270],[650,80],[683,95],[704,70]].map(([x,y])=><circle key={x} cx={x} cy={y} r="27"/>)}</g></svg><div className="grid" style={{backgroundSize:size+'px '+size+'px'}}/><strong>{name}</strong></div>
}
export function Projection({id}:{id:string}){
 const [draft,setDraft]=useState(''),[saved,setSaved]=useState(''),[grid,setGrid]=useState(48),[link,setLink]=useState(''),[status,setStatus]=useState('')
 const url='/api/dm/campaigns/'+id+'/projection'
 useEffect(()=>{let active=true;fetch(url).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(s=>{if(active){setDraft(s.draft);setSaved(s.draft);setGrid(s.grid)}}).catch(()=>{if(active)setStatus('Vorschau konnte nicht geladen werden.')});return()=>{active=false}},[url])
 async function action(action:string){
  try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,title:draft,grid})})
   if(r.status===409){setStatus('Entwurf wurde geändert. Bitte Kampagne erneut öffnen.');return}
   if(!r.ok)throw Error()
   if(action==='invite')setLink(location.origin+'/display#'+(await r.json()).code)
   if(action==='draft')setSaved(draft.trim())
   setStatus(({invite:'Beamerlink bereit.',draft:'Entwurf gespeichert.',publish:'Szene freigegeben.',black:'Schwarzbild aktiv.',grid:'Raster übernommen.'} as Record<string,string>)[action])
  }catch{setStatus('Aktion fehlgeschlagen.')}
 }
 return <section><h3>Projektion</h3><label>Szenentitel<input value={draft} maxLength={100} onChange={e=>setDraft(e.target.value)}/></label><MapScene name={draft||'Flussfurt'} size={grid}/><button onClick={()=>action('draft')}>Entwurf speichern</button><button disabled={!saved||saved!==draft.trim()} onClick={()=>action('publish')}>Szene freigeben</button><button onClick={()=>action('black')}>Schwarzbild</button><label>Rasterweite in Pixeln<input type="number" min="8" max="240" value={grid} onChange={e=>setGrid(Number(e.target.value))}/></label><button onClick={()=>action('grid')}>Raster übernehmen</button><button onClick={()=>action('invite')}>Beamer verbinden</button>{link&&<label>Beamerlink<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}<p role="status">{status}</p></section>
}
export function Display(){
 const [scene,setScene]=useState<State>(),[message,setMessage]=useState('Wartet auf eine Verbindung.'),[full,setFull]=useState(false)
 useEffect(()=>{let live=true,stream:EventSource|undefined
  async function connect(){const code=location.hash.slice(1)
   if(code){const r=await fetch('/api/display/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});if(!r.ok)throw Error();history.replaceState(null,'','/display')}
   if(!live)return
   stream=new EventSource('/api/display/events')
   stream.onmessage=e=>{setScene(JSON.parse(e.data));setMessage('')}
   stream.onerror=()=>{setScene(undefined);setMessage('Keine Beamerverbindung.')}
   stream.addEventListener('revoked',()=>{stream?.close();setScene(undefined);setMessage('Beamerzugang beendet.')})
  }
  connect().catch(()=>setMessage('Beamerlink ungültig.'))
  const switchDisplay=()=>{live=false;stream?.close();setScene(undefined);setMessage('Beamer verbindet …');location.reload()}
  window.addEventListener('hashchange',switchDisplay)
  const change=()=>setFull(!!document.fullscreenElement);document.addEventListener('fullscreenchange',change)
  return()=>{window.removeEventListener('hashchange',switchDisplay);live=false;stream?.close();document.removeEventListener('fullscreenchange',change)}
 },[])
 return <main className={'projection '+(scene?'live':'')}>{scene?(scene.black?<div className="black" aria-label="Schwarzbild"/>:<MapScene name={scene.published??''} size={scene.grid}/>):<><h1>Battlefield Display</h1><p>{message}</p></>}{!full&&<button className="fullscreen" onClick={()=>document.documentElement.requestFullscreen().catch(()=>setMessage('Vollbild nicht verfügbar.'))}>Vollbild</button>}</main>
}
