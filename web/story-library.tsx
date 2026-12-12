import {useEffect,useState} from 'react'
import type {StoryTemplate} from '../shared/story-template.ts'
import {ArchiveBatch} from './archive-batches.js'

type Data={stories:StoryTemplate[],progress:{library:string,chapter:string,revision:number}|null,links:{library:string,source:string,quest:string}[]}
export function StoryLibrary({campaign}:{campaign:string}){
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const [data,setData]=useState<Data>(),[version,setVersion]=useState(0),[busy,setBusy]=useState(false),[status,setStatus]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base+'/story-library',{cache:'no-store',signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const current:Data=await response.json()
      if(!controller.signal.aborted)setData(current)
    }).catch(()=>{if(!controller.signal.aborted)setStatus('Kapitelbibliothek konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,version])
  async function change(library:string,target:string,quest:boolean){
    setBusy(true);setStatus('')
    try{
      const url=base+'/story-library/'+encodeURIComponent(library)+(quest?'/quests/'+encodeURIComponent(target)+'/draft':'/chapter')
      const response=await fetch(url,quest?{method:'POST'}:{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chapter:target,revision:data?.progress?.revision??0})})
      if(response.status===409){setVersion(v=>v+1);setStatus('Der Kapitelfortschritt wurde inzwischen geändert.');return}
      if(!response.ok)throw Error()
      setVersion(v=>v+1)
      if(quest)window.dispatchEvent(new CustomEvent('spieltisch:quest-draft',{detail:{campaign}}))
      setStatus(quest?'Privater Questentwurf ist in der Questverwaltung verfügbar.':'Aktives Kapitel gespeichert.')
    }catch{setStatus('Die Änderung konnte nicht bestätigt werden.')}
    finally{setBusy(false)}
  }
  return <section id="dm-story" className="dm-admin-section" aria-label="Handlung">
    <h3>Handlung</h3>
    <details className="scene-settings"><summary>Kapitelbibliothek</summary>
      <ArchiveBatch mode="story" base={base} onImported={()=>setVersion(v=>v+1)}/>
      <p role="status">{status}</p>
      {data?.stories.map(story=><article key={story.id}><h4>{story.title}</h4>
        {story.chapters.map(chapter=>{
          const active=data.progress?.library===story.id&&data.progress.chapter===chapter.id
          return <details key={chapter.id}><summary>{chapter.name}{active?' · Aktives Kapitel':''}</summary>
            <p>Stufe {chapter.enterLevel} bis {chapter.milestoneLevel} · {chapter.sceneIds.length} Szenen · Einstieg {chapter.entrySceneId}</p>
            <button type="button" disabled={busy||active} onClick={()=>void change(story.id,chapter.id,false)}>Als aktuelles Kapitel setzen</button>
            {chapter.gmPages.map((page,index)=><details key={index}><summary>Spielleitungsseite {page.page}</summary>
              <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{page.text}</p></details>)}
            {story.optionalQuests.filter(quest=>quest.chapterId===chapter.id).map(quest=>{
              const linked=data.links.some(link=>link.library===story.id&&link.source===quest.id)
              return <details key={quest.id}><summary>{quest.title}</summary>
                <p>{quest.optional?'Optional · ':''}{quest.sceneIds.length} Szenen · {quest.npcIds.length} NSC
                  {quest.encounterId&&' · Begegnung '+quest.encounterId}</p>
                <p>Spielleitungsseiten {quest.gmSourcePages.join(', ')}</p>
                {linked?<a href="#dm-quests">Zur Questverwaltung</a>:
                  <button type="button" disabled={busy} onClick={()=>void change(story.id,quest.id,true)}>Privaten Questentwurf anlegen</button>}
              </details>
            })}
          </details>
        })}
        {story.storyObjects.length>0&&<details><summary>{story.storyObjects.length} Handlungsgegenstände</summary>
          {story.storyObjects.map(object=><details key={object.id}><summary>{object.name}</summary>
            <p>{object.type} · {object.inventoryType} · Szene {object.sceneId}</p>
            <p>{object.text}</p><small>{object.sourceRef}</small>
          </details>)}
        </details>}
        {story.compendiumText.length>0&&<details><summary>Kompendium der Spielleitung</summary>
          {story.compendiumText.map((page,index)=><details key={index}><summary>Seite {page.page}</summary>
            <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{page.text}</p></details>)}
        </details>}
      </article>)}
    </details>
  </section>
}
