import {useState,useEffect,useRef} from 'react'
type State={published?:string,black:boolean,grid:number}
function MapScene({name,size}:{name:string,size:number}){
 return <div className="map" aria-label={'Karte '+name}><img className="ford-map" src="/art/ford.webp" alt="Flussfurt mit bewaldeten Ufern und überwachsenen Ruinen aus der Vogelperspektive"/><div className="grid" style={{backgroundSize:size+'px '+size+'px'}}/><strong>{name}</strong></div>
}
export function Projection({id}:{id:string}){
 const [draft,setDraft]=useState(''),[saved,setSaved]=useState(''),[grid,setGrid]=useState(48),[link,setLink]=useState(''),[status,setStatus]=useState('')
 const [appliedGrid,setAppliedGrid]=useState(48)
 const [measured,setMeasured]=useState(''),[target,setTarget]=useState('25')
 const measuredMm=Number(measured),targetMm=Number(target)
 const suggested=Math.round(appliedGrid*5*targetMm/measuredMm)
 const usable=measuredMm>0&&targetMm>0&&suggested>=8&&suggested<=240
 const settings=useRef<HTMLDetailsElement>(null)
 const [published,setPublished]=useState<string|null>(null),[black,setBlack]=useState<boolean|null>(null)
 const url='/api/dm/campaigns/'+id+'/projection'
 useEffect(()=>{let active=true;fetch(url).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(s=>{if(active){if(settings.current)settings.current.open=!s.draft;setDraft(s.draft);setSaved(s.draft);setGrid(s.grid);setAppliedGrid(s.grid);setMeasured('');setPublished(s.published);setBlack(!!s.black)}}).catch(()=>{if(active)setStatus('Vorschau konnte nicht geladen werden.')});return()=>{active=false}},[url])
 async function action(action:string){
  try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,title:draft,grid,...(action==='grid'?{expectedGrid:appliedGrid}:{})})})
   if(r.status===409&&action==='grid'){
    const latest=await fetch(url)
    if(!latest.ok)throw Error()
    const current=await latest.json()
    setGrid(current.grid);setAppliedGrid(current.grid);setMeasured('')
    setStatus('Raster wurde inzwischen geändert. Bitte auf der Projektion erneut messen.');return
   }
   if(r.status===409){setStatus('Entwurf wurde geändert. Bitte Kampagne erneut öffnen.');return}
   if(!r.ok)throw Error()
   if(action==='invite')setLink(location.origin+'/display#'+(await r.json()).code)
   if(action==='publish'){setPublished(draft.trim());setBlack(false)}
   if(action==='black')setBlack(true)
   if(action==='grid'){setAppliedGrid(grid);setMeasured('')}
   if(action==='draft')setSaved(draft.trim())
   setStatus(({invite:'Beamerlink bereit.',draft:'Entwurf gespeichert.',publish:'Szene freigegeben.',black:'Schwarzbild aktiv.',grid:'Raster übernommen.'} as Record<string,string>)[action])
  }catch{setStatus('Aktion fehlgeschlagen.')}
 }
 return <section className="scene-console"><div className="scene-heading"><h3>Projektion</h3><span className="scene-state"><i aria-hidden="true"/>{black===null?'Beamerstatus unbekannt':black?'Schwarzbild aktiv':published===draft.trim()&&grid===appliedGrid?'Szene freigegeben':'Private Vorschau'}</span></div>
 <MapScene name={draft||'Flussfurt'} size={grid}/>
 <div className="scene-toolbar"><button disabled={!saved||saved!==draft.trim()} onClick={()=>action('publish')}>Szene freigeben</button><button className="secondary" onClick={()=>action('black')}>Schwarzbild</button><button className="secondary" onClick={()=>action('invite')}>Beamer verbinden</button></div>
 <details className="scene-settings" ref={settings}><summary>Szenenentwurf und Raster</summary><div><label>Szenentitel<input value={draft} maxLength={100} onChange={e=>setDraft(e.target.value)}/></label><button onClick={()=>action('draft')}>Entwurf speichern</button><label>Rasterweite in Pixeln<input type="number" min="8" max="240" value={grid} onChange={e=>setGrid(Number(e.target.value))}/></label><button onClick={()=>action('grid')}>Raster übernehmen</button></div>
 {black===false&&<details><summary>Raster am Tisch einmessen</summary>
 <p>Auf der projizierten Karte fünf Rasterfelder von Linie zu Linie messen. Aktuelle Rasterweite: {appliedGrid} Pixel.</p>
 <label>Gemessene Breite von fünf Feldern (mm)<input type="number" min="0.1" step="any" value={measured} onChange={e=>setMeasured(e.target.value)}/></label>
 <label>Gewünschte Feldbreite (mm)<input type="number" min="0.1" step="any" value={target} onChange={e=>setTarget(e.target.value)}/></label>
 {measured&&target&&<p role="status">{usable?'Berechnete Rasterweite: '+suggested+' Pixel.':'Messwerte prüfen. Der Bereich beträgt 8 bis 240 Pixel.'}</p>}
 <button disabled={black!==false||!usable} onClick={()=>setGrid(suggested)}>Berechnung in Vorschau übernehmen</button>
 </details>}</details>
 {link&&<label>Beamerlink<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}<p role="status">{status}</p></section>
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
