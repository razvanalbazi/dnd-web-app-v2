import {useCallback,useEffect,useState} from 'react'
import type {SceneTemplate} from '../shared/scene-template.ts'
import {ArchiveBatch} from './archive-batches.js'

export function SceneLibrary({campaign}:{campaign:string}){
  const [scenes,setScenes]=useState<SceneTemplate[]>([])
  const [error,setError]=useState('')
  const [stageStatus,setStageStatus]=useState('')
  const [staging,setStaging]=useState(false)
  const [hashes,setHashes]=useState<string[]>([])
  const [expanded,setExpanded]=useState<string|null>(null)
  const [refresh,setRefresh]=useState(0)
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const reload=useCallback(async(signal:AbortSignal)=>{
    try{
      const [catalogue,media]=await Promise.all([
        fetch(base+'/scene-library',{cache:'no-store',signal}),fetch(base+'/scene-media',{cache:'no-store',signal})
      ])
      if(!catalogue.ok||!media.ok)throw Error()
      const data=await catalogue.json() as {scenes:SceneTemplate[]}
      const assets=await media.json() as {hashes:string[]}
      if(!signal.aborted){setScenes(data.scenes);setHashes(assets.hashes);setError('')}
    }catch{if(!signal.aborted)setError('Szenenbibliothek konnte nicht geladen werden.')}
  },[base])
  useEffect(()=>{
    const controller=new AbortController()
    void reload(controller.signal)
    return ()=>controller.abort()
  },[reload,refresh])
  async function prepare(source:string,mode:SceneTemplate['mode']){
    setStaging(true);setStageStatus('')
    try{
      const response=await fetch(base+'/projection',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:mode==='map'?'stage-map':'stage-atmosphere',source})})
      if(!response.ok)throw Error()
      window.dispatchEvent(new CustomEvent('spieltisch:projection-draft',{detail:{campaign}}))
      setStageStatus(mode==='map'?'Taktische Karte als privater Entwurf vorbereitet.':'Atmosphäre als privater Entwurf vorbereitet.')
    }catch{setStageStatus('Der Entwurf konnte nicht vorbereitet werden.')}
    finally{setStaging(false)}
  }
  return <details className="scene-settings">
    <summary>Szenenbibliothek</summary>
    <ArchiveBatch mode="scenes" base={base} onImported={()=>setRefresh(value=>value+1)}/>
    <ArchiveBatch mode="sceneImages" base={base} onImported={()=>setRefresh(value=>value+1)}/>
    {error&&<p role="alert">{error}</p>}
    {scenes.length>0&&<p>Importierte Vorlagen sind privat. Bewegungsebenen sind als Vorlagen gespeichert.</p>}
    {stageStatus&&<p role="status">{stageStatus} <a href="#dm-play">Zur Projektion</a></p>}
    <ul className="inventory-stacks">{scenes.map(scene=><li key={scene.id}><details open={expanded===scene.id} onToggle={event=>{
      const open=event.currentTarget.open
      setExpanded(current=>open?scene.id:current===scene.id?null:current)
    }}>
      <summary>{scene.title} · {scene.mode==='map'?'Taktische Karte':'Atmosphäre'}</summary>
      {expanded===scene.id&&(hashes.includes(scene.image)
        ? <img className="scene-library-image" src={base+'/scene-media/'+scene.image} alt={'Vorschau zu '+scene.title}/>
        : <p>Bilddatei noch nicht importiert.</p>)}
      {hashes.includes(scene.image)&&
        <button type="button" disabled={staging} onClick={()=>void prepare(scene.id,scene.mode)}>
          {scene.mode==='map'?'Als taktische Karte vorbereiten':'Als Atmosphäre vorbereiten'}
        </button>}
      <p>{scene.region} · {scene.width} × {scene.height} Pixel</p>
      <p>{scene.grid.columns} × {scene.grid.rows} Felder · {scene.grid.cellWidthPixels} × {scene.grid.cellHeightPixels} Pixel je Feld</p>
      {scene.imageHasGrid&&<p>Die Bildquelle enthält ein Raster.</p>}
      {scene.motion.length>0&&<p>Bewegungsebenen: {scene.motion.map(layer=>layer.kind).join(', ')}</p>}
    </details></li>)}</ul>
  </details>
}
