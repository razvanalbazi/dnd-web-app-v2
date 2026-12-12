import type {EncounterObject,EncounterTemplate,EncounterVariant} from '../shared/encounter-template.ts'
import {ArchiveBatch} from './archive-batches.tsx'
import type {EnemyReference,EnemyVariant} from '../shared/enemy-reference.ts'
import {effectiveArmor,type BossPhase,type ConditionArmor,type HealingResult} from '../shared/combat.js'
import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react'

type Hero = {id:string, name:string}
type Fighter = Hero & {enemyTemplate?:{sourceId:string,partySize:number|null},bossPhase?:BossPhase,hp:number, armor:number,equipmentAttack?:number,equipmentArmor?:number,classArmor?:number,conditionArmor?:ConditionArmor[], initiative:number, hero:boolean, startingHp?:number, maxHp?:number, portrait?:string|null, conditions?:string[]}
type Battle = {encounter?:{sourceId:string,partySize:number,name:string,mapSource:string|null,
  objects:(Omit<EncounterObject,'count'|'mode'>&{instance:string,hpMax:number})[]},playerHealing?:HealingResult,
  fighters:Fighter[]
  turn:number
  round:number
  revision:number
  playerActionsEnabled?:boolean
  pending:string|null
  log:string[]
}
type BattleResponse = {battle:Battle|null, history:Battle[]}

function PortraitField({label,name}:{label:string,name:string}){
  return <label>{label}<select aria-label={label} name={name} defaultValue="">
    <option value="">Standardsymbol</option><option value="wanderer">Wanderer</option>
  </select></label>
}

function NumberField({label,name,value,min,max}:{
  label:string,name:string,value:number,min:number,max:number
}) {
  return <label>{label}<input name={name} type="number" required min={min} max={max} defaultValue={value}/></label>
}

function BossSetup({index,suffix}:{index:number,suffix:string}){
  const [enabled,setEnabled]=useState(false)
  return <div><label><input type="checkbox" name={'bossEnabled'+index} checked={enabled}
    onChange={e=>setEnabled(e.target.checked)}/>Bossphase konfigurieren{suffix}</label>
    {enabled&&<><label>Phasenname{suffix}<input required name={'bossName'+index} maxLength={48}/></label>
      <NumberField label={'LP-Schwelle'+suffix} name={'bossThreshold'+index} value={1} min={1} max={9998}/>
      <NumberField label={'RK-Änderung der Phase'+suffix} name={'bossArmor'+index} value={0} min={-5} max={5}/>
      <small>Die Schwelle muss unter den Start-LP liegen.</small></>}
  </div>
}

type EnemyTemplate=EnemyReference&{portraitRevision?:string}

function EnemySetup({index,library,base,initial,locked}:{index:number,library:EnemyTemplate[],base:string,initial?:string,locked:boolean}){
  const suffix=index===0?'':' '+(index+1)
  const options=library.flatMap(enemy=>enemy.variants.map(variant=>({
    key:enemy.id+':'+(variant.partySize??'base'),enemy,variant
  })))
  const original=options.find(option=>option.key===initial)
  const [name,setName]=useState(original?.enemy.name??''),[hp,setHp]=useState(original?String(original.variant.hp??''):'10')
  const [armor,setArmor]=useState(original?String(original.variant.armor??''):'10')
  const [selection,setSelection]=useState(initial??'')
  const chosen=options.find(option=>option.key===selection)
  function apply(key:string){
    setSelection(key)
    const option=options.find(row=>row.key===key)
    if(!option)return
    setName(option.enemy.name)
    setHp(option.variant.hp===null?'':String(option.variant.hp))
    setArmor(option.variant.armor===null?'':String(option.variant.armor))
  }
  function stats(variant:EnemyVariant){
    return variant.partySize===null?'Grundprofil':variant.partySize+' Helden'
  }
  return <div className="dm-enemy-input">
    {options.length>0&&<label>Gegnervorlage{suffix}<select name="enemyTemplate" value={selection} onChange={event=>apply(event.currentTarget.value)}>
      {!locked&&<option value="">Manuelle Eingabe</option>}
      {options.filter(option=>!locked||option.key===selection).map(option=><option key={option.key} value={option.key}>{option.enemy.name} · {stats(option.variant)}
        {options.some(other=>other!==option&&other.enemy.name===option.enemy.name&&other.variant.partySize===option.variant.partySize)
          ?' · '+option.enemy.id:''}</option>)}
    </select></label>}
    <label>Gegnername{suffix}<input required name="enemy" maxLength={100} value={name} onChange={event=>setName(event.currentTarget.value)}/></label>
    <NumberField label={'Initiative Gegner'+suffix} name="enemyInitiative" value={0} min={-20} max={50}/>
    <label>Gegner-LP{suffix}<input name="hp" type="number" required min={1} max={9999} value={hp} onChange={event=>setHp(event.currentTarget.value)}/></label>
    <label>Gegner-Rüstungsklasse{suffix}<input name="armor" type="number" required min={1} max={50} value={armor} onChange={event=>setArmor(event.currentTarget.value)}/></label>
    {chosen?.enemy.portraitRevision&&<img className="item-artwork-preview"
      src={base+'/enemy-library/'+encodeURIComponent(chosen.enemy.id)+'/portrait?v='+encodeURIComponent(chosen.enemy.portraitRevision)}
      alt={'Gegnerporträt zu '+chosen.enemy.name}/>}
    {chosen&&<details><summary>Private Gegnerregeln</summary>
      {(chosen.variant.hp===null||chosen.variant.armor===null)&&<p>Fehlende Kampfwerte vor dem Start selbst festlegen.</p>}
      <dl>{chosen.variant.values.map(value=><div key={value.label}><dt>{value.label}</dt><dd>{value.reference}</dd></div>)}</dl>
      {chosen.enemy.mechanics.length>0&&<ul>{chosen.enemy.mechanics.map((rule,i)=><li className="item-rule-text" key={i}>{rule}</li>)}</ul>}
      <p>{chosen.enemy.execution}</p>
    </details>}
    <PortraitField name="enemyPortrait" label={'Porträt Gegner'+suffix}/>
    <BossSetup index={index} suffix={suffix}/>
  </div>
}

export function Encounter({id, heroes, baseArmor, changed}:{id:string, heroes:Hero[], baseArmor:number, changed:()=>Promise<void>}) {
  const [battle,setBattle]=useState<Battle|null>(null)
  const [history,setHistory]=useState<Battle[]>([])
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const [mapBusy,setMapBusy]=useState(false),[mapStatus,setMapStatus]=useState('')
  const [status,setStatus]=useState('')
  const [syncError,setSyncError]=useState('')
  const [choice,setChoice]=useState('')
  const [correctionChoice,setCorrectionChoice]=useState('')
  const [heroChoices,setHeroChoices]=useState<string[]|null>(null)
  const [enemyCount,setEnemyCount]=useState(1)
  const [presets,setPresets]=useState<EncounterTemplate[]>([]),[presetError,setPresetError]=useState('')
  const [presetReload,refreshPresets]=useState(0),[presetKey,setPresetKey]=useState('')
  const [prepared,setPrepared]=useState<{entry:EncounterTemplate,variant:EncounterVariant}|null>(null)
  const [slots,setSlots]=useState<string[]>([]),[setupRevision,reviseSetup]=useState(0)
  const [enemyTemplates,setEnemyTemplates]=useState<EnemyTemplate[]>([])
  const [enemyReload,refreshEnemies]=useState(0),[enemyError,setEnemyError]=useState('')
  const base='/api/dm/campaigns/'+encodeURIComponent(id)
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base+'/encounter-library',{signal:controller.signal}).then(response=>{
      if(!response.ok)throw Error()
      return response.json()
    }).then(data=>{
      if(!controller.signal.aborted){setPresets(data.encounters);setPresetError('')}
    }).catch(()=>{if(!controller.signal.aborted)setPresetError('Begegnungsvorlagen konnten nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,presetReload])
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base+'/enemy-library',{signal:controller.signal}).then(response=>{
      if(!response.ok)throw Error()
      return response.json()
    }).then(data=>{
      if(!controller.signal.aborted){setEnemyTemplates(data.enemies);setEnemyError('')}
    }).catch(()=>{if(!controller.signal.aborted)setEnemyError('Gegnerbibliothek konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,enemyReload])
  const roster=heroChoices===null
    ? heroes.slice(0,2).map(h=>h.id)
    : heroChoices.filter(selected=>heroes.some(h=>h.id===selected))
  const available=heroes.filter(h=>!roster.includes(h.id))
  function prepare(){
    const entry=presets.find(row=>row.id===presetKey)
    const variant=entry?.variants.find(row=>row.partySize===roster.length)
    if(!entry||!variant)return
    const keys=variant.roster.flatMap(row=>{
      const profile=enemyTemplates.find(enemy=>enemy.id===row.enemyId)
      const match=profile?.variants.find(v=>v.partySize===variant.partySize)??profile?.variants.find(v=>v.partySize===null)
      return match?Array.from({length:row.count},()=>row.enemyId+':'+(match.partySize??'base')):[]
    })
    if(keys.length!==variant.roster.reduce((sum,row)=>sum+row.count,0))return
    setSlots(keys);setEnemyCount(keys.length);setPrepared({entry,variant});reviseSetup(value=>value+1)
  }
  async function prepareMap(source:string){
    setMapBusy(true);setMapStatus('')
    try{
      const response=await fetch(base+'/projection',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'stage-encounter-map',source})})
      if(response.status===409){setMapStatus('Die Karte fehlt in der Szenenbibliothek oder der Entwurf wurde inzwischen geändert.');return}
      if(!response.ok)throw Error()
      window.dispatchEvent(new CustomEvent('spieltisch:projection-draft',{detail:{campaign:id}}))
      setMapStatus('Begegnungskarte als privater Entwurf vorbereitet.')
    }catch{setMapStatus('Die Begegnungskarte konnte nicht vorbereitet werden.')}
    finally{setMapBusy(false)}
  }
  const revision=useRef(-1)
  const url='/api/dm/campaigns/'+id+'/battle'
  const accept=useCallback((next:Battle|null,version:number,archive?:Battle[])=>{
    if(version<revision.current)return
    revision.current=version
    setBattle(next)
    if(archive)setHistory(archive)
  },[])

  const readBattle=useCallback(async ():Promise<BattleResponse> => {
    const response=await fetch(url)
    if(!response.ok)throw Error()
    return response.json()
  },[url])

  useEffect(()=>{
    let active=true,pending=false
    async function refresh(){
      if(pending)return
      pending=true
      try{
        const data=await readBattle()
        if(active){
          accept(data.battle,data.battle?.revision??data.history[0]?.revision??0,data.history)
          setReady(true)
          setSyncError('')
        }
      }catch{if(active)setSyncError('Kampfstand konnte nicht aktualisiert werden.')}
      finally{pending=false}
    }
    void refresh()
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh()},2000)
    return ()=>{active=false;window.clearInterval(timer)}
  },[readBattle,accept])

  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const action=((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value
    const number=(key:string)=>Number(data.get(key))
    const templates=data.getAll('enemyTemplate')
    const enemies=data.getAll('enemy').map((name,index)=>{
      const [sourceId,party]=String(templates[index]??'').split(':')
      return {
        ...(sourceId?{enemyTemplate:{sourceId,partySize:party==='base'?null:Number(party)}}:{}),
        ...(data.has('bossEnabled'+index)?{bossPhase:{name:data.get('bossName'+index),threshold:number('bossThreshold'+index),armorDelta:number('bossArmor'+index)}}:{}),
        name,hp:Number(data.getAll('hp')[index]),armor:Number(data.getAll('armor')[index]),
        initiative:Number(data.getAll('enemyInitiative')[index]),portrait:data.getAll('enemyPortrait')[index]||null
      }
    })
    const body={
      action, revision:battle?.revision??history[0]?.revision??0, requestId:crypto.randomUUID(),
      heroes:data.getAll('hero'), heroPortraits:data.getAll('heroPortrait').map(value=>value||null), initiatives:[...data.getAll('initiative').map(Number),...enemies.map(e=>e.initiative)], enemies, enemy:data.get('enemy'),
      hp:number('hp'), armor:number('armor'), target:data.get('target'), roll:number('roll'),
      modifier:number('modifier'), amount:number('amount'), reason:data.get('reason'), condition:data.get('condition'),
      ...(action==='start'&&prepared?{encounterTemplate:{sourceId:prepared.entry.id,partySize:prepared.variant.partySize,
        counts:prepared.entry.objects.filter(object=>object.mode!=='fixed').map(object=>({id:object.id,count:number('object-'+object.id)}))}}:{}),
      ...(action==='condition-add'?{armorDelta:number('armorDelta')}:{}),
      ...(action==='boss-override'?{enabled:data.get('phaseEnabled')==='true'}:{}),
      ...(action==='player-actions'?{enabled:!battle?.playerActionsEnabled}:{})
    }
    setBusy(true)
    try {
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      if(!response.ok){
        if(response.status===409){const latest=await readBattle();accept(latest.battle,latest.battle?.revision??latest.history[0]?.revision??0,latest.history)}
        if(action==='correct'&&response.status===400){
          const problem=await response.json().catch(()=>null)
          if(problem?.code==='hp-above-max'&&Number.isInteger(problem.maxHp)){
            setStatus('Die korrigierten LP dürfen höchstens '+problem.maxHp+' betragen.')
            return
          }
        }
        throw Error()
      }
      const result=await response.json()
      accept(result.battle,result.revision??result.battle?.revision??body.revision)
      if(action==='finish'){
        const latest=await readBattle()
        accept(latest.battle,latest.battle?.revision??latest.history[0]?.revision??0,latest.history)
      }
      if(action==='start'||action==='next'||action==='finish')setChoice('')
      if(action==='finish'){setPrepared(null);setSlots([]);setEnemyCount(1);reviseSetup(value=>value+1)}
      await changed()
      setStatus('')
    } catch {
      setStatus('Aktion fehlgeschlagen. Werte und aktuellen Zug prüfen.')
    } finally {
      setBusy(false)
    }
  }

  if(!ready)return <p role="status" className="dm-battle-status">{status||syncError}</p>
  const actor=battle?.fighters[battle.turn]
  const correctionTarget=battle?.fighters.find(f=>f.id===correctionChoice)??battle?.fighters[0]
  const correctionMax=correctionTarget?.maxHp??correctionTarget?.startingHp??correctionTarget?.hp??0
  const targets=battle?.fighters.filter(f=>f.id!==actor?.id)??[]
  const target=targets.find(f=>f.id===choice)??targets[0]
  const archive=history.map(h=><details key={h.revision} className="dm-history">
    <summary>Abgeschlossene Begegnung · {h.fighters.map(f=>f.name).join(', ')}</summary>
    <ol>{h.log.map((entry,i)=><li key={i}>{entry}</li>)}</ol>
  </details>)

  const currentPreset=presets.find(entry=>entry.id===presetKey)
  const activePreset=presets.find(entry=>entry.id===battle?.encounter?.sourceId)
  if(!battle||!actor)return <section className="dm-battle-setup dm-panel">
    <h3>Begegnung</h3>
    <details><summary>Begegnungsbibliothek</summary>
      <ArchiveBatch base={base} mode="encounters" onImported={()=>refreshPresets(value=>value+1)}/>
      {presetError&&<p role="alert">{presetError}</p>}
      <label>Begegnungsvorlage<select value={presetKey} disabled={mapBusy} onChange={event=>{setPresetKey(event.currentTarget.value);setMapStatus('')}}>
        <option value="">Vorlage auswählen</option>
        {presets.map(entry=>
          <option key={entry.id} value={entry.id}>{entry.name} · {entry.id}</option>)}
      </select></label>
      <button type="button" disabled={busy||!currentPreset?.variants.some(variant=>variant.partySize===roster.length)||!enemyTemplates.length}
        onClick={prepare}>Variante für {roster.length} Helden übernehmen</button>
      {currentPreset?.mapSource&&<button type="button" disabled={mapBusy} onClick={()=>void prepareMap(currentPreset.id)}>Begegnungskarte vorbereiten</button>}
      {mapStatus&&<p role="status">{mapStatus}</p>}
    </details>
    <details><summary>Gegnerbibliothek</summary>
      <ArchiveBatch base={base} mode="enemies" onImported={()=>refreshEnemies(value=>value+1)}/>
      <ArchiveBatch base={base} mode="enemyPortraits" onImported={()=>refreshEnemies(value=>value+1)}/>
      {enemyError&&<p role="alert">{enemyError}</p>}
    </details>
    <form onSubmit={submit}>
      {prepared&&<section aria-label="Vorbereitete Begegnung">
        <p>{prepared.entry.name} · {prepared.variant.partySize} Helden</p>
        <p className="item-rule-text">{prepared.entry.trigger} {prepared.entry.notes}</p>
        {prepared.entry.mapSource&&<small>Private Kartenquell-ID {prepared.entry.mapSource}</small>}
        {prepared.entry.objects.map(object=><div key={object.id}>
          {object.mode==='fixed'?<p>{object.name} · {object.count} fest</p>:
            <label>{object.name} · Auswahl bis {object.count}<input type="number" name={'object-'+object.id} defaultValue={0} required min={0} max={object.count}/></label>}
          <small>{object.activation}</small>
        </div>)}
        <button type="button" onClick={()=>setPrepared(null)}>Vorlagenbindung lösen</button>
      </section>}
      <fieldset><legend>Helden</legend>
        <div className="dm-setup-fields">{roster.map((selected,i)=><div key={i} className="dm-fighter-input">
          <label>Held {i+1}<select name="hero" required value={selected} onChange={e=>setHeroChoices(roster.map((h,index)=>index===i?e.target.value:h))}>
            {heroes.map(h=><option key={h.id} value={h.id} disabled={selected!==h.id&&roster.includes(h.id)}>{h.name}</option>)}
          </select></label>
          <NumberField label={'Initiative Held '+(i+1)} name="initiative" value={0} min={-20} max={50}/>
          <PortraitField key={selected} name="heroPortrait" label={'Porträt Held '+(i+1)}/>
        </div>)}</div>
        <div className="dm-roster-controls">
          <button type="button" disabled={busy||!!prepared||roster.length>=12||!available.length} onClick={()=>setHeroChoices([...roster,available[0].id])}>Held hinzufügen</button>
          <button type="button" disabled={busy||!!prepared||roster.length<=1} onClick={()=>setHeroChoices(roster.slice(0,-1))}>Letzten Helden entfernen</button>
        </div>
      </fieldset>
      <fieldset><legend>Gegner</legend>
        {Array.from({length:enemyCount},(_,i)=><EnemySetup key={setupRevision+':'+i} index={i} library={enemyTemplates} base={base} initial={slots[i]} locked={!!prepared}/>)}
        <div className="dm-roster-controls">
          <button type="button" disabled={busy||!!prepared||enemyCount>=12} onClick={()=>setEnemyCount(count=>count+1)}>Gegner hinzufügen</button>
          <button type="button" disabled={busy||!!prepared||enemyCount<=1} onClick={()=>setEnemyCount(count=>count-1)}>Letzten Gegner entfernen</button>
        </div>
      </fieldset>
      <p>Helden beginnen mit Basis-Rüstungsklasse {baseArmor} plus Boni aus aktiver Ausrüstung und freigeschalteten Klassenmerkmalen. Eine erfasste Figurenbasis hat Vorrang. Initiative am Tisch würfeln und eintragen.</p>
      <button disabled={busy||!roster.length} value="start">Begegnung beginnen</button>
    </form>
    <p role="status">{status||syncError}</p>
    {archive}
  </section>

  return <>
    <aside className="dm-combat-aside" aria-label="Initiative und Aktionsprotokoll">
      {enemyError&&<p role="alert">{enemyError} <button type="button" onClick={()=>refreshEnemies(value=>value+1)}>Gegnerbibliothek erneut laden</button></p>}
      {battle.encounter?.objects.length?<section className="dm-panel" aria-label="Kampfobjekte">
        <h3>Kampfobjekte</h3>
        {battle.encounter.objects.map((object,index)=><form key={object.instance} onSubmit={submit}>
          <input type="hidden" name="target" value={object.instance}/>
          <h4>{object.name} {index+1}</h4>
          <p>RK {object.armor} · {object.hp} von {object.hpMax} LP</p>
          <p className="item-rule-text">{object.activation} {object.effect}</p>
          <NumberField key={object.hp} label={'Neue LP für '+object.name+' '+(index+1)} name="amount" value={object.hp} min={0} max={object.hpMax}/>
          <label>Grund<input name="reason" required maxLength={120}/></label>
          <button value="object-hp" disabled={busy}>Objekt-LP speichern</button>
        </form>)}
      </section>:null}
      {activePreset?.mapSource&&<details className="dm-history">
        <summary>Begegnungskarte</summary>
        <button type="button" disabled={mapBusy} onClick={()=>void prepareMap(activePreset.id)}>Begegnungskarte vorbereiten</button>
        {mapStatus&&<p role="status">{mapStatus}</p>}
      </details>}
      <section className="dm-panel dm-initiative">
        <div className="dm-panel-heading"><h3>Initiative</h3><span>Runde {battle.round}</span></div>
        <ul>{battle.fighters.map((fighter,i)=>{
          const isActor=i===battle.turn
          const maximum=fighter.maxHp??fighter.startingHp
          const template=fighter.enemyTemplate
          const enemy=template?enemyTemplates.find(row=>row.id===template.sourceId):undefined
          const variant=enemy?.variants.find(row=>row.partySize===template?.partySize)
          return <li key={fighter.id} className={isActor?'current-fighter':''}>
            <button type="button" disabled={isActor||busy} aria-label={isActor?fighter.name+' am Zug':fighter.name+' als Ziel wählen'}
              aria-pressed={!isActor&&target?.id===fighter.id} onClick={()=>setChoice(fighter.id)}>
              <span className="fighter-portrait" aria-hidden="true">{enemy?.portraitRevision
                ?<img src={base+'/enemy-library/'+encodeURIComponent(enemy.id)+'/portrait?v='+encodeURIComponent(enemy.portraitRevision)} alt=""/>
                :fighter.portrait==='wanderer'?<img src="/art/wanderer.webp" alt=""/>:<span>{fighter.hero?'◇':'△'}</span>}</span>
              <span className="initiative-value" aria-label={'Initiative '+fighter.initiative}>{fighter.initiative}</span>
              <span className="fighter-name"><b>{fighter.name}</b><small>{isActor?'Am Zug':target?.id===fighter.id?'Ziel gewählt':fighter.hero?'Held':'Gegner'}</small></span>
              <span className="fighter-hp">{fighter.hp} LP
                {typeof maximum==='number' && maximum>0&&<progress
                  aria-label={'Lebenspunkte '+fighter.name} value={Math.min(fighter.hp,maximum)} max={maximum}
                  title={fighter.hp+' von '+maximum+' LP'}/>}
              </span>
            </button>
            {enemy&&variant&&<details><summary>Gegnerregeln für {fighter.name}</summary>
              <p>{enemy.name} · {variant.partySize===null?'Grundprofil':variant.partySize+' Helden'} · {enemy.id}</p>
              <dl>{variant.values.map(value=><div key={value.label}><dt>{value.label}</dt><dd>{value.reference}</dd></div>)}</dl>
              <ul>{enemy.mechanics.map((rule,index)=><li className="item-rule-text" key={index}>{rule}</li>)}</ul>
              <p>{enemy.execution}</p>
            </details>}
            {fighter.hero&&<small>RK gesamt {effectiveArmor(fighter)}{!!fighter.equipmentAttack&&' · Waffenbonus +'+fighter.equipmentAttack}</small>}
            {!!fighter.conditions?.length&&<p className="fighter-conditions">{fighter.conditions.map(label=>{
              const delta=fighter.conditionArmor?.find(effect=>effect.name===label)?.delta
              return delta?label+' (RK '+(delta>0?'+':'')+delta+')':label
            }).join(' · ')}{!fighter.hero&&fighter.conditionArmor?.length?' · RK gesamt '+effectiveArmor(fighter):''}</p>}
          </li>
        })}</ul>
      </section>
      <section className="dm-panel dm-journal"><h3>Aktionsprotokoll</h3><ol reversed tabIndex={0} aria-label="Letzte Aktionen zuerst">
        {battle.log.slice().reverse().map((entry,i)=><li key={battle.log.length-i}>{entry}</li>)}
      </ol></section>
    </aside>
    <section className="dm-panel dm-battle-actions">
      <div className="dm-panel-heading"><div><p className="dm-kicker">Begegnung</p><h3>Runde {battle.round} · {actor.name} am Zug</h3></div>
        <form onSubmit={submit}><button disabled={busy} value="next">Zug wechseln</button></form>
      </div>
      <form className="dm-strike" onSubmit={submit}>
        <label>Ziel<select aria-label="Ziel" name="target" value={target?.id??''} onChange={e=>setChoice(e.target.value)}>
          {targets.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <NumberField label="Physischer Angriffswurf" name="roll" value={1} min={1} max={20}/>
        <NumberField label="Angriffsmodifikator" name="modifier" value={0} min={-20} max={20}/>
        <button className="action-primary" disabled={busy||!target||!!battle.playerHealing} value="attack">Angriff auswerten</button>
      </form>
      {battle.playerHealing&&<p>Heilung abgeschlossen · {battle.fighters.find(f=>f.id===battle.playerHealing?.target)?.name} +{battle.playerHealing.amount} LP</p>}
      {battle.pending&&<form className="dm-damage" onSubmit={submit}>
        <input type="hidden" name="target" value={battle.pending}/>
        <strong>Treffer · {battle.fighters.find(f=>f.id===battle.pending)?.name}</strong>
        <NumberField label="Physisch gewürfelter Schaden" name="amount" value={0} min={0} max={9999}/>
        <button className="action-primary" disabled={busy} value="damage">Schaden anwenden</button>
      </form>}
      <div className="dm-battle-footer">
        {battle.fighters.some(f=>f.bossPhase)&&<details><summary>Bossphasen</summary>
          {battle.fighters.map(f=>{
            const phase=f.bossPhase
            if(!phase)return null
            return <form key={f.id} onSubmit={submit}>
              <strong>{f.name} · {phase.name}</strong>
              <p>{phase.active?'Aktiv':phase.triggered?'Deaktiviert':'Bereit'} · Schwelle {phase.threshold} LP · RK {phase.armorDelta>0?'+':''}{phase.armorDelta} · RK gesamt {effectiveArmor(f)}</p>
              <input type="hidden" name="target" value={f.id}/><input type="hidden" name="phaseEnabled" value={String(!phase.active)}/>
              <label>Grund der Phasenkorrektur<input required name="reason" maxLength={200}/></label>
              <button disabled={busy} value="boss-override">{phase.active?'Bossphase deaktivieren':'Bossphase aktivieren'}</button>
            </form>
          })}
        </details>}
        <details><summary>Zustände</summary>
          <form onSubmit={submit}><label>Teilnehmer<select aria-label="Teilnehmer für Zustand" name="target">{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label>Zustandsname<input required name="condition" maxLength={48}/></label><NumberField label="Rüstungsklassenänderung" name="armorDelta" value={0} min={-5} max={5}/><button disabled={busy} value="condition-add">Zustand hinzufügen</button></form>
          {battle.fighters.flatMap(f=>(f.conditions??[]).map(label=><form key={f.id+label} onSubmit={submit}><input type="hidden" name="target" value={f.id}/><input type="hidden" name="condition" value={label}/><button disabled={busy} value="condition-remove">{label} bei {f.name} entfernen</button></form>))}
        </details>
        <details><summary>DM-Korrektur</summary><form onSubmit={submit}>
          <label>Figur<select aria-label="Figur" name="target" value={correctionTarget?.id??''} onChange={e=>setCorrectionChoice(e.target.value)}>{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <NumberField key={correctionTarget?.id} label="Korrigierte LP" name="amount" value={correctionTarget?.hp??0} min={0} max={correctionMax}/>
          <p>LP-Maximum der ausgewählten Figur: {correctionMax}</p>
          <label>Begründung<input required name="reason" maxLength={200}/></label>
          <button disabled={busy} value="correct">Korrektur speichern</button>
        </form>
          <form onSubmit={submit}><label>Teilnehmer für Initiative<select aria-label="Teilnehmer für Initiative" name="target">{battle.fighters.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
            <NumberField label="Neue Initiative" name="amount" value={0} min={-20} max={50}/>
            <button disabled={busy} value="initiative">Initiative aktualisieren</button></form>
        </details>
        <form onSubmit={submit}><button type="submit" disabled={busy} aria-pressed={!!battle.playerActionsEnabled} value="player-actions">
          Spieleraktionen {battle.playerActionsEnabled?'freigegeben':'gesperrt'}
        </button></form>
        <form onSubmit={submit}><button disabled={busy} value="finish">Begegnung abschließen</button></form>
      </div>
      <p role="status">{status||syncError}</p>
      {archive}
    </section>
  </>
}
