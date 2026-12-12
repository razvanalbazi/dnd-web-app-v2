import type {TalentTemplate} from '../shared/talent-template.ts'
import type {AssignedClassReference} from '../shared/blueprint-class.ts'
import {PlayerQuests,type PublicQuest} from './quests.js'
import {AbilityList} from './sheets.js'
import {ItemCard,hasItemDetails,gearBonuses,type ItemTraits} from './item-card.tsx'
import {PlayerShop} from './shop.js'
import {PublishedHandout} from './handouts.js'
import { useEffect, useState, type FormEvent } from 'react'
import { PlayerTurn } from './player-turn.js'
import { attributes, type Details } from '../shared/sheet.js'

type Item = ItemTraits & {artwork?:string,id:string,name:string,description:string,quantity:number,equipped:boolean}
import {ClassFeatureList,PlayerClassReference} from './class-profiles.js'
import {defaultBaseArmor,effectiveArmor,normalizedBaseArmor,type ArmorSource,type ClassFeatureStatus} from '../shared/combat.js'
type Sheet = { talents?:Omit<TalentTemplate,'id'>[]; portrait:string|null; armorSource:ArmorSource|null; baseArmor:number|null; classFeatures:ClassFeatureStatus[]; quests:PublicQuest[]; classProfile:{name:string,specialization:string}|null; classReference:AssignedClassReference|null; characterId:string|null; handout:{title:string,text:string}|null; inventory:Item[]; gold:number; player:string; campaign:string; hero:string|null; hp:number|null; maxHp:number|null; archetype:string|null; level:number|null; details:Details|null }

const sections = new Set(['figur','werte','faehigkeiten','inventar','handel'])
function invitation() {
  const fragment=location.hash.slice(1)
  return sections.has(fragment)?'':fragment
}
export function Player() {
  const [sheet,setSheet] = useState<Sheet>()
  const [message,setMessage] = useState('')
  const [code,setCode] = useState(invitation)
  const [reload,setReload] = useState(0)
  const [working,setWorking] = useState(false)
  const [section,setSection] = useState('figur')

  useEffect(()=>{
    function changed(){
      const next=invitation()
      if(next){setSheet(undefined);setMessage('');setCode(next)}
      else {setCode('');setSection(sections.has(location.hash.slice(1))?location.hash.slice(1):'figur')}
    }
    window.addEventListener('hashchange',changed)
    return ()=>window.removeEventListener('hashchange',changed)
  },[])
  useEffect(()=>{
    if(code)return
    const controller=new AbortController()
    let pending=false
    async function load(){
      if(pending)return
      pending=true
      try {
        const res=await fetch('/api/player',{signal:controller.signal})
        if(res.status===401){setSheet(undefined);setMessage('Für den Beitritt ist eine gültige Einladung erforderlich.');return}
        if(!res.ok)throw Error()
        const next=await res.json();if(!controller.signal.aborted){setSheet(next);setMessage('')}
      } catch { if(!controller.signal.aborted){setSheet(undefined);setMessage('Verbindung fehlgeschlagen.')} }
      finally { pending=false }
    }
    void load()
    const timer=setInterval(load,2000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[code,reload])

  async function join(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const name=new FormData(event.currentTarget).get('name')
    setWorking(true)
    try {
      const res=await fetch('/api/player/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,name})})
      if(invitation()!==code)return
      if(!res.ok)throw Error()
      history.replaceState(null,'','/player');setCode('');setMessage('')
    } catch { if(invitation()===code)setMessage('Beitritt fehlgeschlagen. Bitte Einladung prüfen.') }
    finally { setWorking(false) }
  }
  const gear=gearBonuses(sheet?.inventory??[])
  const features=sheet?.classFeatures??[]
  const source=sheet?.armorSource??null
  const baseArmor=normalizedBaseArmor(sheet?.baseArmor??defaultBaseArmor,source)
  const classArmor=features.reduce((sum,f)=>sum+(f.active?f.armor:0),0)
  return <div className="companion"><div className="companion-top"><a href="/">✧ Spieltisch</a><h1>Player Companion</h1></div>
    {code?<form className="join-card" onSubmit={join}><label>Dein Spielername<input name="name" maxLength={100} required/></label><button disabled={working}>Speichern</button></form>:sheet&&<>
      <div className="campaign-line">{sheet.campaign}</div>
      {sheet.hero?<><section id="figur" tabIndex={-1} className="hero-card">
        <img className="portrait" src={sheet.portrait?"/api/player/portrait/"+sheet.portrait:"/art/wanderer.webp"} alt={sheet.portrait?"Porträt deiner Figur":"Illustration einer vermummten reisenden Person"}/>
        <div className="hero-identity"><h2>{sheet.hero}</h2><p>{sheet.archetype ? sheet.archetype+' · ' : ''}Stufe {sheet.level}</p>{sheet.classProfile&&<p>{[sheet.classProfile.name,sheet.classProfile.specialization].filter(Boolean).join(' · ')}</p>}</div>
        <div className="vital"><span aria-hidden="true">♥</span> <strong>{sheet.hp}</strong> Lebenspunkte</div>
        <small>LP-Maximum {sheet.maxHp}</small>
      </section>
      <PublishedHandout handout={sheet.handout}/>
      {!!sheet.quests?.length&&<PlayerQuests quests={sheet.quests}/>}
      <PlayerTurn key={sheet.campaign+sheet.hero}/>
      {sheet.classReference&&<PlayerClassReference reference={sheet.classReference}/>}
      {sheet.details&&<><section id="werte" tabIndex={-1} className="player-panel"><h3>Attribute</h3><p>Waffenbonus +{gear.attack} · Rüstungsklasse {effectiveArmor({armor:baseArmor,equipmentArmor:gear.armor,classArmor})}</p>
      <p>{source?'Erfasste RK '+source.recordedArmor+' − enthaltener Ausrüstungsbonus '+source.includedArmor+' = Basis '+baseArmor:'Basis aus Kampagnenregeln '+baseArmor} · Ausrüstung +{gear.armor} · Klassenmerkmale +{classArmor}</p>{features.length>0&&<><h4>Klassenmerkmale</h4><ClassFeatureList features={features}/></>}{sheet?.talents?.length?<><h4>Talente</h4><ul className="inventory-stacks">
      {sheet.talents.map((talent,index)=><li key={index}><details><summary>{talent.name}</summary>
        <p>Ab Stufe {talent.minimumLevel} · Manuelle Auswertung</p><p style={{whiteSpace:'pre-wrap'}}>{talent.text}</p>
      </details></li>)}</ul></>:null}<dl className="score-grid">{attributes.map(key=>{
        const score=sheet.details!.scores[key],mod=Math.floor((score-10)/2)
        return <div key={key}><dt>{key}</dt><dd>{score} <small>({mod>=0?'+':''}{mod})</small></dd></div>
      })}</dl></section>
      <section id="faehigkeiten" tabIndex={-1} className="player-panel"><h3>Fähigkeiten</h3><AbilityList details={sheet.details}/></section></>}
      <section id="inventar" tabIndex={-1} className="player-panel" aria-label="Inventar"><h3>Inventar</h3><p className="carried-gold">Gold: {sheet.gold}</p>
        {sheet.inventory.length ? <ul className="carried-items">{sheet.inventory.map(item=>
          <li key={item.id}>{hasItemDetails(item)?<ItemCard item={item} image={item.artwork?'/api/player/item-artwork/'+encodeURIComponent(item.id)+'?v='+encodeURIComponent(item.artwork):undefined}/>:<details><summary><strong>{item.name}</strong><span>Menge {item.quantity}</span>{item.equipped&&<small>Ausgerüstet</small>}</summary>
            <p>{item.description || 'Keine Beschreibung hinterlegt.'}</p></details>}</li>)}</ul> : <p>Dein Inventar ist leer.</p>}
      </section>
      {sheet.characterId&&<PlayerShop characterId={sheet.characterId} holdings={sheet.inventory} onPurchase={()=>setReload(n=>n+1)}/>}
      <nav className="player-nav" aria-label="Charakterbereiche">{[['figur','◇','Figur'],['werte','▦','Werte'],['faehigkeiten','✧','Fähigkeiten'],['inventar','▧','Inventar'],['handel','◇','Händler']].map(([id,icon,label])=><a key={id} aria-current={section===id?'location':undefined} href={'#'+id} onClick={event=>{event.preventDefault();const panel=document.getElementById(id);panel?.focus({preventScroll:true});panel?.scrollIntoView();setSection(id)}}><span aria-hidden="true">{icon}</span>{label}</a>)}</nav>
      </>:<p>Die Spielleitung weist dir einen Charakter zu.</p>}
      <button className="quiet" onClick={()=>setReload(n=>n+1)}>Charakter aktualisieren</button></>}
      <p role="status">{message}</p></div>
}
