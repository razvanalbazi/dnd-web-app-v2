import {useCallback,useEffect,useState} from 'react'
import type {SceneTemplate} from '../shared/scene-template.ts'
import {ArchiveBatch} from './archive-batches.js'

export function SceneLibrary({campaign}:{campaign:string}){
  const [scenes,setScenes]=useState<SceneTemplate[]>([])
  const [error,setError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const reload=useCallback(async(signal:AbortSignal)=>{
    try{
      const response=await fetch(base+'/scene-library',{cache:'no-store',signal})
      if(!response.ok)throw Error()
      const data=await response.json() as {scenes:SceneTemplate[]}
      if(!signal.aborted){setScenes(data.scenes);setError('')}
    }catch{if(!signal.aborted)setError('Szenenbibliothek konnte nicht geladen werden.')}
  },[base])
  useEffect(()=>{
    const controller=new AbortController()
    void reload(controller.signal)
    return ()=>controller.abort()
  },[reload,refresh])
  return <details className="scene-settings">
    <summary>Szenenbibliothek</summary>
    <ArchiveBatch mode="scenes" base={base} onImported={()=>setRefresh(value=>value+1)}/>
    {error&&<p role="alert">{error}</p>}
    {scenes.length>0&&<p>Importierte Vorlagen sind privat. Bilddateien und Bewegungsebenen werden hier noch nicht projiziert.</p>}
    <ul className="inventory-stacks">{scenes.map(scene=><li key={scene.id}><details>
      <summary>{scene.title} · {scene.mode==='map'?'Taktische Karte':'Atmosphäre'}</summary>
      <p>{scene.region} · {scene.width} × {scene.height} Pixel</p>
      <p>{scene.grid.columns} × {scene.grid.rows} Felder · {scene.grid.cellWidthPixels} × {scene.grid.cellHeightPixels} Pixel je Feld</p>
      {scene.imageHasGrid&&<p>Die Bildquelle enthält ein Raster.</p>}
      {scene.motion.length>0&&<p>Bewegungsebenen: {scene.motion.map(layer=>layer.kind).join(', ')}</p>}
    </details></li>)}</ul>
  </details>
}
