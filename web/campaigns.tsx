import {Summary,SheetEditor} from './sheets.js'
import type {Details} from '../shared/sheet.js'
import {Encounter} from './encounter.js'
import {Projection} from './projection.js'
import {useState,useEffect,useRef,type FormEvent} from 'react'
type Named={id:string,name:string}
type Profile = {archetype:string,level:number}
type Hero=Named & Profile & {hp:number,details:Details}
type Campaign=Named & {characters:Hero[],members:(Named & {character:string|null,dormant:number})[]}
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
  try{await save(String(data.get('name')),Number(data.get('hp')),profile ? {archetype:String(data.get('archetype')),level:Number(data.get('level'))} : undefined);if(!initial)form.reset();setError('')}
  catch(e){setError(e instanceof Error?e.message:'Speichern fehlgeschlagen.')}
  finally{setBusy(false)}
 }
 return <form onSubmit={submit}><label>{label}<input required name="name" maxLength={100} defaultValue={initial}/></label>{hp!==undefined&&<label>Lebenspunkte<input type="number" name="hp" required min="0" max="9999" defaultValue={hp}/></label>}{profile&&<><label>Klasse<input name="archetype" maxLength={80} defaultValue={profile.archetype}/></label><label>Stufe<input name="level" type="number" required min={1} max={20} defaultValue={profile.level}/></label></>}<button disabled={busy}>Speichern</button><span role="alert">{error}</span></form>
}
export function Campaigns(){
 const [list,setList]=useState<Named[]>([]),[active,setActive]=useState<Campaign>(),[link,setLink]=useState(''),[error,setError]=useState('')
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
 async function choose(id:string){selected.current=id;setLink('');setActive(undefined);await refresh(id)}
 useEffect(()=>{refresh().catch(()=>setError('Kampagnen konnten nicht geladen werden.'))},[])
 async function action(fn:()=>Promise<void>){try{await fn();setError('')}catch{setError('Aktion fehlgeschlagen. Bitte erneut versuchen.')}}
 const url=base+'/'+active?.id
 return <section><h2>Kampagnen</h2><Editor label="Neue Kampagne" save={async(name)=>{const result=await api<Named>(base,{name});await choose(result.id)}}/>
 <nav>{list.map(c=><button key={c.id} onClick={()=>action(async()=>{await choose(c.id)})}>{c.name}</button>)}</nav>
 {active&&<article key={active.id}><h2>{active.name}</h2><Editor label="Kampagnenname" initial={active.name} save={async(name)=>{await api(url,{name});await refresh(active.id)}}/>
 <h3>Charaktere</h3>{active.characters.map(h=><Editor key={h.id} label={'Charakter: '+h.name} initial={h.name} hp={h.hp} profile={h} save={async(name,hp,profile)=>{await api(url+'/characters/'+h.id,{name,hp,...profile});await refresh(active.id)}}/>)}
 {active.characters.map(h=><SheetEditor key={h.id} name={h.name} details={h.details} url={url+'/characters/'+h.id+'/sheet'} reload={()=>refresh(active.id)}/>)}
 <Editor label="Neuer Charakter" hp={10} profile={{archetype:"",level:1}} save={async(name,hp,profile)=>{await api(url+'/characters',{name,hp,...profile});await refresh(active.id)}}/>
 <h3>Spielerzugänge</h3><button onClick={()=>action(async()=>{const {code}=await api<{code:string}>(url+'/invite',{});if(selected.current===active.id)setLink(location.origin+'/player#'+code)})}>Einladung erstellen</button>{link&&<label>Einladungslink<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}
 <button onClick={()=>action(()=>refresh(active.id))}>Teilnehmer aktualisieren</button>
 {active.members.map(m=><div key={m.id}>{!!m.dormant&&<button onClick={()=>action(async()=>{const {code}=await api<{code:string}>(url+'/members/'+m.id+'/reinvite',{});if(selected.current===active.id)setLink(location.origin+'/player#'+code)})}>Neuen Zugang für {m.name} erstellen</button>}<label>{m.name}<select value={m.character??''} onChange={e=>{const character=e.target.value;action(async()=>{await api(url+'/members/'+m.id,{character});await refresh(active.id)})}}><option value="" disabled>Figur zuweisen</option>{active.characters.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}</select></label><button onClick={()=>action(async()=>{await api(url+'/members/'+m.id+'/revoke',{});await refresh(active.id)})}>Zugang widerrufen</button></div>)}<Encounter id={active.id} heroes={active.characters} changed={()=>refresh(active.id)}/><Projection id={active.id}/></article>}<p role="alert">{error}</p></section>
}
type Sheet=Profile & {player:string,campaign:string,hero:string|null,hp:number|null,details:Details|null}
export function Player(){
 const [sheet,setSheet]=useState<Sheet>(),[error,setError]=useState(''),[code,setCode]=useState(()=>location.hash.slice(1))
 async function refresh(){try{setSheet(await api<Sheet>('/api/player'));setError('')}catch{setSheet(undefined);setError('Für den Beitritt ist eine gültige Einladung erforderlich.')}}
 useEffect(()=>{if(code)return;let active=true,pending=false;async function tick(){if(pending)return;pending=true;try{const value=await api<Sheet>('/api/player');if(active){setSheet(value);setError('')}}catch{if(active){setSheet(undefined);setError('Für den Beitritt ist eine gültige Einladung erforderlich.')}}finally{pending=false}}tick();const timer=setInterval(tick,2000);return()=>{active=false;clearInterval(timer)}},[code])
 return <><h1>Player Companion</h1>{code?<Editor label="Dein Spielername" save={async(name)=>{await api('/api/player/join',{code,name});history.replaceState(null,'','/player');setCode('');await refresh()}}/>:sheet?<><h2>{sheet.campaign}</h2><p>{sheet.player}</p>{sheet.hero?<><h3>{sheet.hero}</h3><p>{sheet.archetype ? sheet.archetype+" · " : ""}Stufe {sheet.level}</p><p>{sheet.hp} Lebenspunkte</p>{sheet.details&&<Summary details={sheet.details}/>}</>:<p>Die Spielleitung weist dir einen Charakter zu.</p>}<button onClick={refresh}>Charakter aktualisieren</button></>:null}<p role="status">{error}</p></>
}
