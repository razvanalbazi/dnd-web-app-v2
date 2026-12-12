import {MapEditor,type Layers} from './map-editor.js'
import {useEffect,useId,useRef,useState} from 'react'

type Mode='map'|'atmosphere'
type Drafts=Record<Mode,string>
type PublishedMode=Mode|'handout'
type GridProfile={width:number,height:number,cellWidth:number,cellHeight:number,embedded:boolean}
type State={gridProfile?:GridProfile,revision?:string,published?:string,text?:string,black:boolean,mode?:PublishedMode,grid?:number}
type ProjectionRecord={
  layers:Layers,mode:Mode, drafts:Drafts, published:string|null, publishedMode:PublishedMode|null,
  black:boolean, grid:number, projectionRevision:string, gridProfile:GridProfile|null, mapSources:{draft:string|null,live:string|null}, atmosphereAssets:{draft:string|null,live:string|null}
}

function Atmosphere({title,src}:{title:string,src?:string}){
 const id=useId()
 if(src)return <div className="atmosphere atmosphere-import" aria-label={'Atmosphäre '+title}>
  <img src={src} alt={'Importierte Atmosphäre: '+title}/><strong>{title}</strong>
 </div>
 const paint=(part:string)=>'url(#'+id+part+')'
 return <div className="atmosphere" aria-label={'Atmosphäre '+title}>
  <svg viewBox="0 0 1200 550" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Ein goldener Abendhimmel über einem Bergsee, dunklen Tannen und schneebedeckten Gipfeln">
   <defs>
    <linearGradient id={id+'sky'} x2=".18" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#374f66"/><stop offset=".36" stopColor="#9a8b9e"/><stop offset=".7" stopColor="#f6c394"/><stop offset="1" stopColor="#ebd5af"/></linearGradient>
    <radialGradient id={id+'light'}><stop stopColor="#fff4cc" stopOpacity=".88"/><stop offset=".35" stopColor="#ffd6a0" stopOpacity=".5"/><stop offset="1" stopColor="#ffd6a0" stopOpacity="0"/></radialGradient>
    <linearGradient id={id+'water'} x1="0" x2="1" y1="1" y2="0"><stop stopColor="#294352"/><stop offset=".43" stopColor="#789493"/><stop offset=".75" stopColor="#d2b29e"/><stop offset="1" stopColor="#84919f"/></linearGradient>
    <g id={id+'fir'}><path d="M0 -57L-7 -39L-3 -41L-12 -26L-7 -29L-17 -11L-11 -14L-21 1L-2 -2L-2 8H2V-2L20 1L11 -14L16 -11L7 -29L11 -26L3 -41L7 -39Z"/></g>
   </defs>
   <rect width="1200" height="550" fill={paint('sky')}/>
   <ellipse cx="867" cy="181" rx="245" ry="166" fill={paint('light')}/>
   <circle cx="867" cy="181" r="32" fill="#fff0c4"/>
   <g fill="#ecd5c1" opacity=".65"><path d="M-40 122Q96 103 197 115T442 117Q280 126 198 123T-40 134Z"/><path d="M642 108Q725 99 774 106T942 107L875 114L719 111Z"/></g>
   <path fill="#9895a4" d="M0 293L67 244L115 264L188 205L230 235L319 177L358 203L446 145L491 196L548 172L637 240L706 191L761 209L809 167L850 212L911 185L984 246L1062 183L1104 218L1173 174L1200 191V375H0Z"/>
   <path fill="#677b88" d="M0 300L124 267L200 209L235 241L350 151L412 217L507 192L600 266L685 206L730 236L816 187L883 250L954 222L1009 270L1123 199L1200 249V376H0Z"/>
   <path fill="#dacbc0" d="M277 209L350 151L383 186L361 176L349 184L342 174L315 197L322 185ZM658 226L685 206L700 219L685 215L672 225ZM786 210L816 187L842 211L818 200L810 202L810 199Z"/>
   <path fill="#4d6373" d="M350 151L342 174L349 184L329 217L372 191L401 225L420 225ZM816 187L810 199L818 200L795 236L827 215L860 239Z"/>
   <path fill="#667b7e" d="M0 258Q81 237 158 266T317 293Q396 276 467 300T648 309Q722 291 795 306T965 291Q1068 259 1200 281V391H0Z"/>
   <path fill="#a3a4a0" d="M0 317Q104 297 241 313T494 322Q628 312 741 319T990 311L1200 295V350H0Z"/>
   <path fill="#405e61" d="M0 286Q154 272 258 305T460 331L592 343L450 354H0ZM1200 268Q1084 269 986 313L822 342L985 352H1200Z"/>
   <path fill={paint('water')} d="M0 349Q368 339 569 343Q760 338 849 341Q943 347 1160 328L1200 550H0Z"/>
   <g fill="none" strokeLinecap="round"><path stroke="#edc5a6" opacity=".73" d="M684 356l126 -3m-177 16l133 -3m-232 19l76 -2m44 -3l51 -1m-91 23l86 -3m-198 15l65 -2"/><path stroke="#b4c2b8" opacity=".58" d="M137 379l168 2m-63 15l89 -1m157 -31l76 -1m152 56l102 -4m-577 40l130 -3"/></g>
   <path fill="#354e4f" d="M0 311Q90 322 172 354T342 387Q271 405 194 408L33 462L0 455ZM1200 302Q1094 337 1020 355T896 383L835 391Q961 403 1042 429L1200 445Z"/>
   <g fill="#334e4d">{Array.from({length:39},(_,n)=>{const x=n*11-40,y=324+Math.max(0,x)*.2,scale=.28+(n*7%9)*.032;return <use key={n} href={'#'+id+'fir'} transform={'translate('+x+' '+y+') scale('+scale+')'}/>})}</g>
   <path fill="#263d3d" d="M0 410Q103 381 167 409L253 447L332 468Q208 470 142 509L0 542ZM1200 380L1093 404L1021 435L957 441L901 464L849 472Q972 479 1050 517L1200 535Z"/>
   <path fill="#192e30" d="M0 478Q63 437 130 462L182 491L278 500L365 542L430 550H0ZM1200 418Q1125 415 1065 449L1001 486L924 508L850 550H1200Z"/>
   <g fill="#192e30">{[[6,468,1.85],[48,463,1.18],[78,461,1.48],[122,471,.86],[144,477,.53],[1092,465,.92],[1124,445,1.09],[1166,438,1.75],[1195,433,2.08]].map(([x,y,z])=><use key={x} href={'#'+id+'fir'} transform={'translate('+x+' '+y+') scale('+z+')'}/>)}</g>
   <g fill="#101f24"><path d="M0 498Q60 471 127 499T256 550H0ZM998 550L1068 505Q1130 479 1200 479V550Z"/><use href={'#'+id+'fir'} transform="translate(20 529) scale(2.6)"/><use href={'#'+id+'fir'} transform="translate(1174 506) scale(2.5)"/></g>
  </svg>
  <strong>{title}</strong>
 </div>
}

type MapView={zoom:number,rotation:number}
const defaultMapView={zoom:100,rotation:0}

function Scene({mode,title,grid,gridProfile,src,view=defaultMapView}:{mode:Mode,title:string,grid:number,gridProfile?:GridProfile|null,src?:string,view?:MapView}){
 if(mode==='atmosphere')return <Atmosphere title={title} src={src}/>
 if(gridProfile&&src){
  const ratio=gridProfile.width/gridProfile.height
  const swap=view.rotation%180!==0
  const width=swap?'min(100cqh, calc(100cqw * '+ratio+'))':'min(100cqw, calc(100cqh * '+ratio+'))'
  const fit={width,aspectRatio:ratio,transform:'translate(-50%, -50%) rotate('+view.rotation+'deg) scale('+view.zoom/100+')'}
  return <div className="map catalogue-map" aria-label={'Karte '+title}>
   <div className="catalogue-map-surface" style={fit}>
    <img className="ford-map" src={src} alt="Importierte taktische Karte"/>
    {!gridProfile.embedded&&gridProfile.cellWidth>0&&gridProfile.cellHeight>0&&<div className="grid"
      style={{backgroundSize:gridProfile.cellWidth/gridProfile.width*100+'% '+gridProfile.cellHeight/gridProfile.height*100+'%'}}/>}
   </div><strong>{title}</strong>
  </div>
 }
 const turned=view.rotation%180!==0
 const imageStyle=view.rotation||view.zoom!==100?{
  inset:'50% auto auto 50%',width:turned?'100cqh':'100%',height:turned?'100cqw':'100%',
  transform:`translate(-50%, -50%) rotate(${view.rotation}deg) scale(${view.zoom/100})`
 }:undefined
 return <div className="map" aria-label={'Karte '+title}>
  <img className="ford-map" style={imageStyle} src={src??"/art/ford.webp"} alt={src?"Importierte taktische Karte":"Flussfurt mit bewaldeten Ufern und überwachsenen Ruinen aus der Vogelperspektive"}/>
  <div className="grid" style={{backgroundSize:grid+'px '+grid+'px'}}/><strong>{title}</strong>
 </div>
}

function DisplayMap({scene}:{scene:State}){
 const [view,setView]=useState(defaultMapView)
 const zoomBy=(amount:number)=>setView(current=>({...current,zoom:Math.min(200,Math.max(50,current.zoom+amount))}))
 const rotateBy=(degrees:number)=>setView(current=>({...current,rotation:(current.rotation+degrees+360)%360}))
 return <>
  <Scene src={scene.revision?'/api/display/map/'+scene.revision:undefined} mode="map" title={scene.published??''} grid={scene.grid??48} gridProfile={scene.gridProfile} view={view}/>
  <details className="display-map-controls">
   <summary>Kartenansicht</summary>
   <div role="group" aria-label="Lokale Kartenansicht">
    <button type="button" className="secondary" disabled={view.zoom===50} onClick={()=>zoomBy(-25)}>Verkleinern</button>
    <button type="button" className="secondary" disabled={view.zoom===200} onClick={()=>zoomBy(25)}>Vergrößern</button>
    <button type="button" className="secondary" onClick={()=>rotateBy(-90)}>Nach links drehen</button>
    <button type="button" className="secondary" onClick={()=>rotateBy(90)}>Nach rechts drehen</button>
    <button type="button" className="secondary" disabled={view.zoom===100&&view.rotation===0} onClick={()=>setView(defaultMapView)}>Ansicht zurücksetzen</button>
    <output aria-live="polite">{view.zoom} % · {view.rotation}°</output>
   </div>
  </details>
 </>
}

export function Projection({id}:{id:string}){
 const [layers,setLayers]=useState<Layers>({asset:null,liveAsset:null,mask:0,revision:null})
 const [mode,setMode]=useState<Mode>('map')
 const [projectionRevision,setProjectionRevision]=useState('initial')
 const [gridProfile,setGridProfile]=useState<GridProfile|null>(null)
 const [mapSources,setMapSources]=useState<{draft:string|null,live:string|null}>({draft:null,live:null})
 const [atmosphereAssets,setAtmosphereAssets]=useState<{draft:string|null,live:string|null}>({draft:null,live:null})
 const [edits,setEdits]=useState<Drafts>({map:'',atmosphere:''}),[saved,setSaved]=useState<Drafts>({map:'',atmosphere:''})
 const [grid,setGrid]=useState(48),[appliedGrid,setAppliedGrid]=useState(48)
 const [published,setPublished]=useState<string|null>(null),[publishedMode,setPublishedMode]=useState<PublishedMode|null>(null)
 const [black,setBlack]=useState<boolean|null>(null),[link,setLink]=useState(''),[status,setStatus]=useState('')
 const [busy,setBusy]=useState(false),sending=useRef(false)
 const [measured,setMeasured]=useState(''),[target,setTarget]=useState('25')
 const measuredMm=Number(measured),targetMm=Number(target)
 const suggested=Math.round(appliedGrid*5*targetMm/measuredMm)
 const usable=measuredMm>0&&targetMm>0&&suggested>=8&&suggested<=240
 const settings=useRef<HTMLDetailsElement>(null)
 const url='/api/dm/campaigns/'+id+'/projection'
 const title=edits[mode]
 const catalogueGridLocked=(mapSources.draft!==null||mapSources.live!==null)&&
  (!mapSources.live||mapSources.draft!==mapSources.live||black!==false||publishedMode!=='map')
 const matchesLive=publishedMode===mode && published===title.trim() && (mode==='atmosphere'?atmosphereAssets.draft===atmosphereAssets.live:(grid===appliedGrid&&layers.asset===layers.liveAsset&&mapSources.draft===mapSources.live))

 useEffect(()=>{
  const controller=new AbortController()
  let version=0
  function reload(){
   const requestVersion=++version
   void fetch(url,{signal:controller.signal}).then(async r=>{if(!r.ok)throw Error();return r.json()}).then((s:ProjectionRecord)=>{
    if(controller.signal.aborted||requestVersion!==version)return
    if(settings.current)settings.current.open=!s.drafts[s.mode]
    setProjectionRevision(s.projectionRevision);setGridProfile(s.gridProfile);setMapSources(s.mapSources);setAtmosphereAssets(s.atmosphereAssets);setLayers(s.layers);setMode(s.mode);setEdits(s.drafts);setSaved(s.drafts);setGrid(s.grid);setAppliedGrid(s.grid)
    setMeasured('');setPublished(s.published);setPublishedMode(s.publishedMode);setBlack(!!s.black)
   }).catch(()=>{if(!controller.signal.aborted&&requestVersion===version)setStatus('Vorschau konnte nicht geladen werden.')})
  }
  function draftChanged(event:Event){
   if((event as CustomEvent<{campaign:string}>).detail?.campaign===id)reload()
  }
  reload()
  window.addEventListener('spieltisch:projection-draft',draftChanged)
  return ()=>{controller.abort();window.removeEventListener('spieltisch:projection-draft',draftChanged)}
 },[id,url])

 useEffect(()=>{
  function handoutConfirmed(event:Event){
   const details=(event as CustomEvent<{campaign:string,title:string,projectionRevision:string|null}>).detail
   if(details?.campaign!==id)return
   if(details.projectionRevision)setProjectionRevision(details.projectionRevision)
   setPublishedMode('handout');setPublished(details.title);setBlack(false);setMeasured('')
  }
  window.addEventListener('spieltisch:display-handout',handoutConfirmed)
  return ()=>window.removeEventListener('spieltisch:display-handout',handoutConfirmed)
 },[id])

 async function action(operation:'mode'|'invite'|'draft'|'publish'|'black'|'grid'|'detach-atmosphere',nextMode:Mode=mode){
  if(sending.current)return
  sending.current=true;setBusy(true)
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    action:operation,mode:nextMode,title,grid,...(operation==='publish'?{expectedRevision:projectionRevision,asset:mode==='map'?layers.asset:atmosphereAssets.draft,...(mode==='map'&&mapSources.draft?{source:mapSources.draft}:{})}:{}),...(operation==='grid'?{expectedGrid:appliedGrid,expectedRevision:projectionRevision,...(mapSources.live?{source:mapSources.live}:{})}:{})
   })})
   if(r.status===409&&operation==='grid'){
    const latest=await fetch(url)
    if(!latest.ok)throw Error()
    const current:ProjectionRecord=await latest.json()
    setProjectionRevision(current.projectionRevision);setMapSources(current.mapSources);setGridProfile(current.gridProfile)
    setGrid(current.grid);setAppliedGrid(current.grid);setMeasured('')
    setStatus('Raster wurde inzwischen geändert. Bitte auf der Projektion erneut messen.');return
   }
   if(r.status===409){
    window.dispatchEvent(new CustomEvent('spieltisch:projection-draft',{detail:{campaign:id}}))
    setStatus('Die Projektion wurde inzwischen geändert. Bitte Entwurf prüfen und erneut freigeben.');return
   }
   if(!r.ok)throw Error()
   const revision=r.headers.get('X-Projection-Revision')
   if(revision)setProjectionRevision(revision)
   if(operation==='mode'){setMode(nextMode);setMeasured('')}
   if(operation==='invite')setLink(location.origin+'/display#'+(await r.json()).code)
   if(operation==='publish'){if(mode==='map'){const fresh=await fetch(url);if(!fresh.ok)throw Error();const current:ProjectionRecord=await fresh.json();setLayers(current.layers);setMapSources(current.mapSources);setGridProfile(current.gridProfile)}else setAtmosphereAssets(current=>({...current,live:current.draft}));setPublished(title.trim());setPublishedMode(mode);setBlack(false)}
   if(operation==='detach-atmosphere')setAtmosphereAssets(current=>({...current,draft:null}))
   if(operation==='black')setBlack(true)
   if(operation==='grid'){setAppliedGrid(grid);setMeasured('');if(mapSources.draft&&mapSources.draft===mapSources.live)setGridProfile(current=>current?{...current,cellWidth:grid,cellHeight:grid}:null)}
   if(operation==='draft')setSaved(previous=>({...previous,[mode]:title.trim()}))
   setStatus(({mode:'Szenentyp für den Entwurf gewählt.',invite:'Beamerlink bereit.',draft:'Entwurf gespeichert.',publish:'Szene freigegeben.',black:'Schwarzbild aktiv.',grid:'Raster übernommen.','detach-atmosphere':'Katalogbild vom Entwurf gelöst.'})[operation])
  }catch{setStatus('Aktion fehlgeschlagen.')}finally{sending.current=false;setBusy(false)}
 }
 return <section className="scene-console"><div className="scene-heading"><h3>Projektion</h3><span className="scene-state"><i aria-hidden="true"/>{black===null?'Beamerstatus unbekannt':black?'Schwarzbild aktiv':publishedMode==='handout'?'Handout auf dem Beamer':matchesLive?'Szene freigegeben':'Private Vorschau'}</span></div>
 <Scene src={mode==='map'?(layers.asset?'/api/dm/campaigns/'+id+'/map/'+layers.asset:undefined)
   :(atmosphereAssets.draft?'/api/dm/campaigns/'+id+'/scene-media/'+atmosphereAssets.draft:undefined)} mode={mode} title={title||(mode==='map'?'Flussfurt':'Abend am Bergsee')} grid={grid} gridProfile={gridProfile}/>
 <div className="scene-toolbar"><button disabled={busy||!saved[mode]||saved[mode]!==title.trim()} onClick={()=>action('publish')}>Szene freigeben</button><button className="secondary" disabled={busy} onClick={()=>action('black')}>Schwarzbild</button><button className="secondary" disabled={busy} onClick={()=>action('invite')}>Beamer verbinden</button></div>
 <details className="scene-settings" ref={settings}><summary>Szenenentwurf und Raster</summary><div>
 <label>Szenentyp<select value={mode} disabled={busy||black===null} onChange={e=>action('mode',e.target.value as Mode)}><option value="map">Taktische Karte</option><option value="atmosphere">Atmosphäre</option></select></label>
 <label>Szenentitel<input maxLength={100} disabled={busy} value={title} onChange={e=>setEdits({...edits,[mode]:e.target.value})}/></label><button disabled={busy||!title.trim()} onClick={()=>action('draft')}>Entwurf speichern</button>
 {mode==='atmosphere'&&atmosphereAssets.draft&&<button type="button" disabled={busy} onClick={()=>action('detach-atmosphere')}>Katalogbild lösen</button>}
 {mode==='map'&&<><label>Rasterweite in Pixeln<input type="number" min="8" max="240" disabled={busy||catalogueGridLocked} value={grid} onChange={e=>setGrid(Number(e.target.value))}/></label>
 <button disabled={busy||catalogueGridLocked} onClick={()=>action('grid')}>Raster übernehmen</button>
 {catalogueGridLocked&&<p>Das Raster einer Katalogkarte lässt sich nach Freigabe dieser Karte am Beamer einmessen.</p>}</>}</div>
 {mode==='map'&&<MapEditor campaign={id} layers={layers} visible={publishedMode==='map'&&black===false&&mapSources.draft===mapSources.live} onChange={setLayers}
   onManualUpload={()=>{setMapSources(previous=>({...previous,draft:null}));setGridProfile(null)}}/>}
 {mode==='map'&&publishedMode==='map'&&black===false&&!catalogueGridLocked&&<details><summary>Raster am Tisch einmessen</summary>
 <p>Auf der projizierten Karte fünf Rasterfelder von Linie zu Linie messen. Aktuelle Rasterweite: {appliedGrid} Pixel.</p>
 <label>Gemessene Breite von fünf Feldern (mm)<input type="number" min="0.1" step="any" value={measured} onChange={e=>setMeasured(e.target.value)}/></label>
 <label>Gewünschte Feldbreite (mm)<input type="number" min="0.1" step="any" value={target} onChange={e=>setTarget(e.target.value)}/></label>
 {measured&&target&&<p role="status">{usable?'Berechnete Rasterweite: '+suggested+' Pixel.':'Messwerte prüfen. Der Bereich beträgt 8 bis 240 Pixel.'}</p>}
 <button disabled={busy||!usable} onClick={()=>setGrid(suggested)}>Berechnung in Vorschau übernehmen</button>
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
 return <main className={'projection '+(scene?'live':'')}>{scene?(scene.black?<div className="black" aria-label="Schwarzbild"/>:scene.mode==='handout'?<article className="projected-handout" aria-label="Handout auf dem Beamer" tabIndex={0}>
   <div><h1>{scene.published}</h1><p>{scene.text}</p></div>
  </article>:scene.mode==='atmosphere'?<Atmosphere title={scene.published??''} src={scene.revision?'/api/display/atmosphere/'+scene.revision:undefined}/>:<DisplayMap scene={scene}/>):<><h1>Battlefield Display</h1><p>{message}</p></>}{!full&&<button className="fullscreen" onClick={()=>document.documentElement.requestFullscreen().catch(()=>setMessage('Vollbild nicht verfügbar.'))}>Vollbild</button>}</main>
}
