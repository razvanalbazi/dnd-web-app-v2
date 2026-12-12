import {TalentLibrary} from './talent-library.js'
import {LootLibrary} from './loot-library.js'
import {StoryLibrary} from './story-library.js'
import {SceneLibrary} from './scene-library.js'
import {PortraitStudio} from './portraits.js'
import {DemoStart,DemoGuide} from './ferry-demo.js'
import {CampaignBook} from './campaign-book.js'
import {QuestEditor} from './quests.js'
import {Npcs} from './npcs.js'
import {ArmorProfileEditor} from './armor-profile.js'
import {RuleProfileEditor} from './rule-profile.js'
import {ClassProfiles} from './class-profiles.js'
import {ContentStudio} from './blueprints.js'
import {MerchantShop} from './shop.js'
import {HandoutEditor} from './handouts.js'
import {Inventory} from './inventory.js'
import './dashboard.css'
import {SheetEditor} from './sheets.js'
import type {Details} from '../shared/sheet.js'
import {Encounter} from './encounter.js'
import {Projection} from './projection.js'
import {useState,useEffect,useRef,type FormEvent} from 'react'
type Named={id:string,name:string}
type Profile = {archetype:string,level:number,maxHp?:number}
import type {ArmorProfile,ClassFeatureStatus,RuleProfile} from '../shared/combat.js'
type Hero=Named & Profile & {portrait:string|null,armorProfile:ArmorProfile,classFeatures:ClassFeatureStatus[],hp:number,maxHp:number,details:Details,classProfile:{id:string,name:string,specialization:string}|null}
type Campaign=Named & {ruleProfile:RuleProfile,demo?:boolean,characters:Hero[],members:(Named & {character:string|null,dormant:number})[]}
async function api<T>(url:string,body?:object):Promise<T>{
 const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 if(!response.ok)throw Error(response.status===401?'Sitzung abgelaufen.':response.status===409?'Figur gebunden. Im Kampf die DM-Korrektur verwenden oder die Zuweisung prüfen.':'Aktion fehlgeschlagen.')
 return response.status===204?undefined as T:response.json()
}
function Editor({label,hp,initial='',profile,save}:{label:string,hp?:number,initial?:string,profile?:Profile,save:(name:string,hp:number,profile?:Profile)=>Promise<void>}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false)
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,data=new FormData(form)
  setBusy(true)
  try{await save(String(data.get('name')),Number(data.get('hp')),profile ? {archetype:String(data.get('archetype')),level:Number(data.get('level')),maxHp:data.get('maxHp')?Number(data.get('maxHp')):undefined} : undefined);if(!initial)form.reset();setError('')}
  catch(e){setError(e instanceof Error?e.message:'Speichern fehlgeschlagen.')}
  finally{setBusy(false)}
 }
 return <form className={hp===undefined?'dm-editor compact-editor':'dm-editor hero-editor'} onSubmit={submit}><label>{label}<input required name="name" maxLength={100} defaultValue={initial}/></label>{hp!==undefined&&<label>Lebenspunkte<input type="number" name="hp" required min="0" max="9999" defaultValue={hp}/></label>}{profile&&<><label>LP-Maximum<input type="number" name="maxHp" min={0} max={9999} defaultValue={profile.maxHp} placeholder="Aktuelle LP bei Anlage"/></label><label>Klasse<input name="archetype" maxLength={80} defaultValue={profile.archetype}/></label><label>Stufe<input name="level" type="number" required min={1} max={20} defaultValue={profile.level}/></label></>}<button disabled={busy}>Speichern</button><span role="alert">{error}</span></form>
}
export function Campaigns(){
 const [list,setList]=useState<Named[]>([]),[active,setActive]=useState<Campaign>(),[link,setLink]=useState(''),[error,setError]=useState('')
 const [collapsed,setCollapsed]=useState(false)
 const [currentSection,setCurrentSection]=useState('dm-library')
 useEffect(()=>{
  const sections=Array.from(document.querySelectorAll<HTMLElement>('.dm-content section[id]'))
  let frame=0
  function update(){
   frame=0
   const bottom=scrollY>0 && Math.ceil(scrollY+innerHeight)>=document.documentElement.scrollHeight
   const section=bottom?sections.at(-1):sections.filter(el=>el.getBoundingClientRect().top<innerHeight*.27).at(-1)??sections[0]
   if(section)setCurrentSection(section.id)
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(update)}
  const observer=new ResizeObserver(schedule)
  sections.forEach(el=>observer.observe(el))
  update()
  window.addEventListener('scroll',schedule,{passive:true})
  window.addEventListener('resize',schedule)
  return ()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule)}
 },[active?.id])
 const base='/api/dm/campaigns'
 const selected=useRef(''),revision=useRef(0)
 async function refresh(id?:string){
  if(id && selected.current!==id)return
  const seq=++revision.current
  const rows=await api<Named[]>(base)
  if(seq!==revision.current)return
  setList(rows)
  if(id){const detail=await api<Campaign>(base+'/'+id);if(seq===revision.current)setActive(detail)}
 }
 async function choose(id:string){
  selected.current=id
  setLink('')
  setActive(undefined)
  await refresh(id)
  if(selected.current===id)window.scrollTo({top:0})
 }
 useEffect(()=>{refresh().catch(()=>setError('Kampagnen konnten nicht geladen werden.'))},[])
 async function action(fn:()=>Promise<void>){try{await fn();setError('')}catch{setError('Aktion fehlgeschlagen. Bitte erneut versuchen.')}}
 const url=base+'/'+active?.id
 const characterCount=active?.characters.length ?? 0
 const pages=[
  {id:'dm-play',label:'Spielleitung',symbol:'◈'},
  ...(active?.demo?[{id:'dm-demo-guide',label:'Spielleitfaden',symbol:'◇'}]:[]),
  {id:'dm-party',label:'Charaktere',symbol:'♧'},
  {id:'dm-inventory',label:'Gegenstände',symbol:'▧'},
  {id:'dm-shop',label:'Händler',symbol:'◇'},
  {id:'dm-npcs',label:'NSC-Verzeichnis',symbol:'♧'},
  {id:'dm-quests',label:'Quests',symbol:'◇'},
  {id:'dm-handouts',label:'Handout',symbol:'▤'},
  {id:'dm-scenes',label:'Szenen',symbol:'▧'},
  {id:'dm-story',label:'Handlung',symbol:'▥'},
  {id:'dm-loot',label:'Funde',symbol:'▵'},
  {id:'dm-chronicle',label:'Chronik',symbol:'▤'},
  {id:'dm-compendium',label:'Kompendium',symbol:'◇'},
  {id:'dm-access',label:'Spielerzugänge',symbol:'⚿'},
  {id:'dm-library',label:'Kampagnen',symbol:'▤'},
  {id:'dm-content-studio',label:'Content Studio',symbol:'✧'}
 ]
 return <section className={'dm-workspace'+(collapsed?' rail-folded':'')}>
  <aside className="dm-rail">
   <button type="button" className="rail-toggle" aria-controls="dm-navigation" aria-expanded={!collapsed}
    aria-label={collapsed?'Navigation ausklappen':'Navigation einklappen'} onClick={()=>setCollapsed(!collapsed)}>
    <span aria-hidden="true">☰</span><span className="rail-text">Navigation</span>
   </button>
   <nav id="dm-navigation" aria-label="Studio-Bereiche">
    {pages.filter(item=>active||(item.id==='dm-library'||item.id==='dm-content-studio')).map(item=><a key={item.id} href={'#'+item.id} title={item.label} aria-label={item.label} aria-current={currentSection===item.id?'location':undefined}>
     <span aria-hidden="true" className="rail-icon">{item.symbol}</span><span className="rail-text">{item.label}</span>
    </a>)}
   </nav>
   {!collapsed&&list.length>0&&<div className="rail-campaigns"><h3>Kampagnen</h3>
    {list.map(c=><button type="button" key={c.id} aria-current={active?.id===c.id?'true':undefined} onClick={()=>action(()=>choose(c.id))}>{c.name}</button>)}
   </div>}
  </aside>
  <div className="dm-content">
   {active&&<article key={active.id}>
    <section id="dm-play" className="dm-play" aria-label="Spielleitung">
     <div className="dm-page-heading"><div><p className="dm-kicker">Spielleitung</p><h2>{active.name}</h2></div>
      <a href="#dm-party" className="dm-group-link">{characterCount} {characterCount===1?'Charakter':'Charaktere'} <span aria-hidden="true">↘</span></a>
     </div>
     <div className="dm-table">
      <div className="dm-scene"><Projection key={active.id} id={active.id}/></div>
      <Encounter id={active.id} heroes={active.characters} baseArmor={active.ruleProfile.baseArmor} changed={()=>refresh(active.id)}/>
     </div>
    </section>
    {active.demo&&<DemoGuide id={active.id}/>}
    <section id="dm-party" className="dm-admin-section"><h3>Charaktere</h3>
     <div className="dm-character-list">{active.characters.map(h=><div className="dm-character" key={h.id}>
      <Editor label={'Charakter: '+h.name} initial={h.name} hp={h.hp} profile={h}
       save={async(name,hp,profile)=>{await api(url+'/characters/'+h.id,{name,hp,...profile});await refresh(active.id)}}/>
      <ArmorProfileEditor name={h.name} url={url+'/characters/'+h.id+'/armor-profile'} profile={h.armorProfile} refresh={()=>refresh(active.id)}/>
      <SheetEditor name={h.name} details={h.details} url={url+'/characters/'+h.id+'/sheet'} reload={()=>refresh(active.id)}/>
     </div>)}</div>
     <PortraitStudio base={url} figures={active.characters} refresh={()=>refresh(active.id)}/>
     <TalentLibrary campaign={active.id} heroes={active.characters}/>
     <ClassProfiles key={active.id} base={url} heroes={active.characters} refresh={()=>refresh(active.id)}/>
     <Editor label="Neuer Charakter" hp={10} profile={{archetype:"",level:1}} save={async(name,hp,profile)=>{await api(url+'/characters',{name,hp,...profile});await refresh(active.id)}}/>
    </section>
    <Npcs id={active.id}/>
    <StoryLibrary key={active.id} campaign={active.id}/>
    <QuestEditor id={active.id}/>
    <HandoutEditor id={active.id}/>
    <section id="dm-scenes" className="dm-admin-section"><h3>Szenen</h3><SceneLibrary campaign={active.id}/></section>
    <Inventory id={active.id} characters={active.characters}/>
    <LootLibrary campaign={active.id} heroes={active.characters}/>
    <MerchantShop id={active.id}/>
    <CampaignBook id={active.id}/>
    <section id="dm-access" className="dm-admin-section"><h3>Spielerzugänge</h3>
     <div className="dm-controls"><button onClick={()=>action(async()=>{const {code}=await api<{code:string}>(url+'/invite',{});if(selected.current===active.id)setLink(location.origin+'/player#'+code)})}>Einladung erstellen</button>
      <button onClick={()=>action(()=>refresh(active.id))}>Teilnehmer aktualisieren</button></div>
     {link&&<label>Einladungslink<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}
     {active.members.map(m=><div key={m.id} className="dm-member">
      {!!m.dormant&&<button onClick={()=>action(async()=>{const {code}=await api<{code:string}>(url+'/members/'+m.id+'/reinvite',{});if(selected.current===active.id)setLink(location.origin+'/player#'+code)})}>Neuen Zugang für {m.name} erstellen</button>}
      <label>{m.name}<select value={m.character??''} onChange={e=>{const character=e.target.value;action(async()=>{await api(url+'/members/'+m.id,{character});await refresh(active.id)})}}>
       <option value="" disabled>Figur zuweisen</option>{active.characters.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}
      </select></label>
      <button onClick={()=>action(async()=>{await api(url+'/members/'+m.id+'/revoke',{});await refresh(active.id)})}>Zugang widerrufen</button>
     </div>)}
    </section>
   </article>}
   <section id="dm-library" className="dm-admin-section"><h2>Kampagnen</h2>
    {collapsed&&list.length>0&&<div className="dm-controls">{list.map(c=><button key={c.id} onClick={()=>action(()=>choose(c.id))}>{c.name}</button>)}</div>}
    {active&&<Editor key={active.id} label="Kampagnenname" initial={active.name} save={async(name)=>{await api(url,{name});await refresh(active.id)}}/>}
    {active&&<RuleProfileEditor key={active.id} base={url} profile={active.ruleProfile} refresh={()=>refresh(active.id)}/>}
    <DemoStart onCreated={choose}/>
    <Editor label="Neue Kampagne" save={async(name)=>{const result=await api<Named>(base,{name});await choose(result.id)}}/>
   </section>
   <ContentStudio active={active} onCreated={choose}/>
   <p role="alert">{error}</p>
  </div>
 </section>
}
