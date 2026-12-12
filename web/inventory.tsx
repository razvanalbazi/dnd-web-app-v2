import {ArchiveBatch} from './archive-batches.tsx'
import {attributes} from '../shared/sheet.ts'
import type {EquipmentProfile} from '../shared/equipment.ts'
import {ItemCard,hasItemDetails,type ItemTraits} from './item-card.tsx'
import {useEffect, useRef, useState, type FormEvent} from 'react'

type Character = {id:string, name:string}
type Template = {name:string, description:string,equipment?:EquipmentProfile}
type Item = ItemTraits & Template & {id:string}
type Grant = {characterId:string, itemId:string, quantity:number}
type Request<T> = T & {requestId:string}
type Operation = 'items'|'grants'|'treasury'
type Stack = Item & {quantity:number}
type Holding = Character & {gold:number, inventory:(Stack & {equipped:boolean})[]}
type Treasury = {gold:number, loot:Stack[], characters:Holding[]}
type Booking = {action:'loot-add'|'loot-give'|'gold-add'|'gold-give', quantity:number, itemId?:string, characterId?:string}
type Equipment = {action:'equip', itemId:string, characterId:string, equipped:boolean}

function readPending<T>(key:string):Request<T>|null {
  try {
    const saved=sessionStorage.getItem(key)
    return saved ? JSON.parse(saved) : null
  } catch {
    return null
  }
}

function useRequest<T extends object>(campaign:string, operation:Operation, scope='') {
  const url='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/'+operation
  const storageKey='spieltisch.pending.'+url+scope
  const [pending,setPending]=useState<Request<T>|null>(()=>readPending<T>(storageKey))
  const [message,setMessage]=useState(pending?'Bestätigung ausstehend. Bitte denselben Vorgang erneut bestätigen.':'')
  const [busy,setBusy]=useState(false)
  const sending=useRef(false)

  function remember(value:Request<T>|null) {
    setPending(value)
    try {
      if(value)sessionStorage.setItem(storageKey,JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
    } catch {
      // The open tab still retains the exact request if browser storage is disabled.
    }
  }

  async function submit(data:T, onSuccess:(sent:T, itemId?:string)=>void) {
    if(sending.current)return
    sending.current=true
    setBusy(true)
    const request=pending??{...data,requestId:crypto.randomUUID()}
    remember(request)
    setMessage('Bestätigung ausstehend …')
    try {
      const response=await fetch(url,{
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(request)
      })
      if(!response.ok) {
        if([400,404,409,422].includes(response.status)) {
          remember(null)
          setMessage('Vorgang abgelehnt. Bitte Auswahl und Eingaben prüfen.')
          return
        }
        if(response.status===401){
          setMessage('DM-Sitzung abgelaufen. Nach der Anmeldung denselben Vorgang erneut bestätigen.')
          return
        }
        throw Error()
      }
      let itemId:string|undefined
      if(operation==='items'){
        const result:unknown=await response.json()
        if(typeof result!=='object'||!result||!('id' in result)||typeof result.id!=='string')throw Error()
        itemId=result.id
      }else if(response.status!==204)throw Error()
      remember(null)
      onSuccess(request,itemId)
      setMessage(operation==='items'?'Vorlage gespeichert.':operation==='grants'?'Übergabe bestätigt.':'Änderung bestätigt.')
    } catch {
      setMessage('Bestätigung fehlt. Beim erneuten Bestätigen wird derselbe Vorgang geprüft.')
    } finally {
      sending.current=false
      setBusy(false)
    }
  }

  return {pending,busy,message,submit}
}

function TemplateForm({campaign,onCreated}:{campaign:string,onCreated:(item:Item)=>void}){
  const request=useRequest<Template>(campaign,'items')
  const [name,setName]=useState(request.pending?.name??'')
  const [description,setDescription]=useState(request.pending?.description??'')
  const [kind,setKind]=useState(request.pending?.equipment?.slot==='hand'?'weapon':request.pending?.equipment?'armor':'')
  const [attribute,setAttribute]=useState(request.pending?.equipment?.attribute??'')
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=e.currentTarget,data=new FormData(form)
    const equipment:EquipmentProfile|undefined=kind?{slot:kind==='weapon'?'hand':'body',bonus:Number(data.get('bonus')),minLevel:Number(data.get('minLevel')),
      ...(attribute?{attribute:attribute as typeof attributes[number],minScore:Number(data.get('minScore'))}:{})}:undefined
    const template={name:name.trim(),description:description.trim(),...(equipment?{equipment}:{})}
    await request.submit(template,(sent,id)=>{
      onCreated({id:id!,name:sent.name,description:sent.description,...(sent.equipment?{equipment:sent.equipment}:{})})
      setKind('');setAttribute('');form.reset()
      setName('')
      setDescription('')
    })
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Vorlage anlegen</h4>
    <fieldset disabled={!!request.pending||request.busy}>
      <label>Gegenstandsname<input name="name" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Beschreibung der Vorlage<textarea name="description" rows={2} maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label>Ausrüstungsart<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">Allgemeiner Gegenstand</option><option value="weapon">Waffe · Hand</option><option value="armor">Rüstung · Körper</option></select></label>
      {kind&&<><label>{kind==='weapon'?'Waffenbonus':'Rüstungsbonus'}<input name="bonus" type="number" required min={0} max={5} defaultValue={request.pending?.equipment?.bonus??0}/></label>
      <label>Mindeststufe<input name="minLevel" type="number" required min={1} max={20} defaultValue={request.pending?.equipment?.minLevel??1}/></label>
      <label>Vorausgesetztes Attribut<select value={attribute} onChange={e=>setAttribute(e.target.value as typeof attribute)}><option value="">Keines</option>{attributes.map(a=><option key={a}>{a}</option>)}</select></label>
      {attribute&&<label>Mindestattributwert<input name="minScore" type="number" required min={1} max={30} defaultValue={request.pending?.equipment?.minScore??1}/></label>}</>}
    </fieldset>
    <button disabled={request.busy}>{request.pending?'Vorlage erneut bestätigen':'Vorlage speichern'}</button>
    <p role="status">{request.message}</p>
  </form>
}

function GrantForm({campaign,items,characters,onGranted}:{campaign:string,items:Item[],characters:Character[],onGranted:()=>void}){
  const request=useRequest<Grant>(campaign,'grants')
  const [itemId,setItemId]=useState(request.pending?.itemId??'')
  const [characterId,setCharacterId]=useState(request.pending?.characterId??'')
  const selected=items.find(item=>item.id===itemId)??items[0]
  const recipient=characters.find(character=>character.id===characterId)??characters[0]

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!request.pending&&(!selected||!recipient))return
    const grant=request.pending??{
      itemId:selected.id,characterId:recipient.id,
      quantity:Number(new FormData(e.currentTarget).get('quantity'))
    }
    await request.submit(grant,onGranted)
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Gegenstand übergeben</h4>
    <fieldset disabled={!!request.pending||request.busy}>
      <label>Gegenstand vergeben<select name="itemId" required value={request.pending?.itemId??selected?.id??''} onChange={e=>setItemId(e.target.value)}>
        {!items.length&&<option value="">Zuerst eine Vorlage anlegen</option>}
        {items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {selected&&hasItemDetails(selected)?<ItemCard key={selected.id} item={selected}/>:selected?.description&&<p className="inventory-description">{selected.description}</p>}
      <div className="inventory-recipient">
        <label>Empfänger<select required name="characterId" value={request.pending?.characterId??recipient?.id??''} onChange={e=>setCharacterId(e.target.value)}>
          {!characters.length&&<option value="">Zuerst einen Charakter anlegen</option>}
          {characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
        <label>Menge<input name="quantity" required type="number" min="1" max="9999" step="1" defaultValue={request.pending?.quantity??1}/></label>
      </div>
    </fieldset>
    <button disabled={request.busy||(!request.pending&&(!selected||!recipient))}>{request.pending?'Übergabe erneut bestätigen':'Gegenstand übergeben'}</button>
    <p role="status">{request.message}</p>
  </form>
}

function BookingForm({campaign,items,stock,reload}:{campaign:string,items:Item[],stock:Treasury,reload:()=>void}){
  const request=useRequest<Booking>(campaign,'treasury','.booking')
  const [action,setAction]=useState<Booking['action']>(request.pending?.action??'loot-add')
  const [itemId,setItemId]=useState(request.pending?.itemId??'')
  const [characterId,setCharacterId]=useState(request.pending?.characterId??'')
  const [quantity,setQuantity]=useState(String(request.pending?.quantity??1))
  const isItem=action==='loot-add'||action==='loot-give'
  const isGive=action==='loot-give'||action==='gold-give'
  const choices=action==='loot-give'?stock.loot:items
  const item=choices.find(i=>i.id===itemId)
  const character=stock.characters.find(c=>c.id===characterId)
  const availableGold=action==='gold-give'?stock.gold:9999
  const limit=action==='loot-give'?Math.min(9999,stock.loot.find(s=>s.id===item?.id)?.quantity??0):Math.min(9999,availableGold)
  const canBook=(!isItem||!!item)&&(!isGive||!!character)&&limit>0

  useEffect(()=>{
    if(!request.pending && itemId && !item)setItemId('')
    if(!request.pending && characterId && !character)setCharacterId('')
  },[request.pending,itemId,item,characterId,character])

  function chooseAction(next:Booking['action']){
    setAction(next)
    setItemId('')
    setCharacterId('')
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!request.pending&&!canBook)return
    const booking=request.pending??{
      action,quantity:Number(quantity),...(isItem?{itemId:item!.id}:{}),...(isGive?{characterId:character!.id}:{})
    }
    await request.submit(booking,reload)
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Beute buchen</h4>
    <fieldset disabled={request.busy||!!request.pending}>
      <label>Buchung<select value={action} onChange={e=>chooseAction(e.target.value as Booking['action'])}>
        <option value="loot-add">Gegenstand einbuchen</option><option value="loot-give">Gegenstand verteilen</option>
        <option value="gold-add">Gold einbuchen</option><option value="gold-give">Gold verteilen</option>
      </select></label>
      {isItem&&<label>Beutegegenstand<select required value={item?.id??''} onChange={e=>setItemId(e.target.value)}>
        <option value="">{choices.length?'Gegenstand wählen':action==='loot-add'?'Zuerst eine Vorlage anlegen':'Gruppenbeute ist leer'}</option>
        {choices.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
      </select></label>}
      {isGive&&<label>Beuteempfänger<select required value={character?.id??''} onChange={e=>setCharacterId(e.target.value)}>
        <option value="">{stock.characters.length?'Empfänger wählen':'Zuerst einen Charakter anlegen'}</option>
        {stock.characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>}
      <label>Buchungsmenge<input type="number" min={1} max={limit} required step={1} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
    </fieldset>
    <button disabled={request.busy||(!request.pending&&!canBook)}>{request.pending?'Buchung erneut bestätigen':'Buchung bestätigen'}</button>
    <p role="status">{request.message}</p>
  </form>
}

function EquipmentForm({campaign,stock,reload}:{campaign:string,stock:Treasury,reload:()=>void}){
  const request=useRequest<Equipment>(campaign,'treasury','.equipment')
  const [selected,setSelected]=useState(request.pending?.characterId??'')
  const character=stock.characters.find(c=>c.id===selected)??stock.characters[0]
  return <section className="inventory-equipment">
    <h4>Ausrüstung</h4>
    <label>Figur ausstatten<select value={character?.id??''} disabled={!!request.pending} onChange={e=>setSelected(e.target.value)}>
      {!stock.characters.length&&<option value="">Zuerst einen Charakter anlegen</option>}
      {stock.characters.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    {character&&<><p>Gold: {character.gold}</p>
      {character.inventory.length?<ul className="inventory-stacks">{character.inventory.map(item=>{
        const occupied=item.equipment&&character.inventory.find(other=>other.equipped&&other.id!==item.id&&other.equipment?.slot===item.equipment?.slot)
        const blocked=item.equipped?'':item.eligible===false?'Voraussetzungen nicht erfüllt.':occupied?'Slot belegt durch '+occupied.name+'.':''
        return <li key={item.id}>
        {hasItemDetails(item)?<ItemCard item={item}/>:<div><strong>{item.name}</strong><small>Menge {item.quantity}{item.equipped?' · Ausgerüstet':''}</small></div>}
        <button type="button" disabled={!!request.pending||request.busy||!!blocked} aria-label={item.name+(item.equipped?' ablegen':' ausrüsten')}
          onClick={()=>request.submit({action:'equip',itemId:item.id,characterId:character.id,equipped:!item.equipped},reload)}>
          {item.equipped?'Ablegen':'Ausrüsten'}
        </button>
        {blocked&&<small>{blocked}</small>}
      </li>})}</ul>:<p>Keine Gegenstände im Inventar.</p>}</>}
    {request.pending&&<button type="button" disabled={request.busy} onClick={()=>request.submit(request.pending!,reload)}>Ausrüstung erneut bestätigen</button>}
    <p role="status">{request.message}</p>
  </section>
}

function PartyTreasury({id,items,version,reload}:{id:string,items:Item[],version:number,reload:()=>void}){
  const [stock,setStock]=useState<Treasury>()
  const [error,setError]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/dm/campaigns/'+encodeURIComponent(id)+'/treasury',{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const next:Treasury=await response.json()
      if(!controller.signal.aborted){setStock(next);setError('')}
    }).catch(()=>{if(!controller.signal.aborted)setError('Bestand konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[id,version])
  return <section className="inventory-treasury" aria-label="Gruppenbeute und Gold">
    <div className="dm-panel-heading"><h3>Gruppenbeute und Gold</h3><button type="button" onClick={reload}>Bestand aktualisieren</button></div>
    {error&&<p role="alert">{error}</p>}
    {stock&&<><div className="party-holdings"><strong>Gruppengold: {stock.gold}</strong>
      {stock.loot.length?<ul className="party-loot">{stock.loot.map(i=><li key={i.id}>{i.name} × {i.quantity}</li>)}</ul>:<p>Keine Gegenstände in der Gruppenbeute.</p>}</div>
      <div className="inventory-workbench"><BookingForm campaign={id} items={items} stock={stock} reload={reload}/>
        <EquipmentForm campaign={id} stock={stock} reload={reload}/></div></>}
  </section>
}

function ItemArtwork({campaign}:{campaign:string}){
  const [images,setImages]=useState<{item:string,name:string,revision:string,released:boolean}[]>([]),[selected,setSelected]=useState('')
  const [revision,reload]=useState(0),[error,setError]=useState('')
  const [releaseBusy,setReleaseBusy]=useState(false),[releaseStatus,setReleaseStatus]=useState('')
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/item-artwork'
  useEffect(()=>{
    const controller=new AbortController()
    void fetch(base,{signal:controller.signal}).then(response=>{
      if(!response.ok)throw Error()
      return response.json()
    }).then(data=>{
      if(controller.signal.aborted)return
      setImages(data.images)
      setError('')
    }).catch(()=>{if(!controller.signal.aborted)setError('Gegenstandsbilder konnten nicht geladen werden.')})
    return ()=>controller.abort()
  },[base,revision])
  const image=images.find(row=>row.item===selected)??images[0]
  async function toggleImage(){
    if(!image||releaseBusy)return
    setReleaseBusy(true);setReleaseStatus('')
    try{
      const response=await fetch(base+'/'+encodeURIComponent(image.item)+'/release',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({expected:image.revision,release:!image.released})
      })
      reload(value=>value+1)
      if(!response.ok){
        setReleaseStatus(response.status===409?'Das Bild hat sich geändert. Bitte die neue Vorschau prüfen.':'Die Bildfreigabe konnte nicht geändert werden.')
        return
      }
      setReleaseStatus(image.released?'Bildfreigabe widerrufen.':'Bild für Figuren freigegeben, die den Gegenstand besitzen.')
    }catch{setReleaseStatus('Die Bildfreigabe konnte nicht bestätigt werden.')}
    finally{setReleaseBusy(false)}
  }
  return <>
    <ArchiveBatch base={'/api/dm/campaigns/'+encodeURIComponent(campaign)} mode="artwork" onImported={()=>reload(value=>value+1)}/>
    {error&&<p role="alert">{error}</p>}
    {image&&<section aria-label="Private Bildvorschau" className="inventory-form">
      <label>Gegenstandsbild anzeigen<select value={image.item} onChange={event=>{setSelected(event.currentTarget.value);setReleaseStatus('')}}>
        {images.map(row=><option key={row.item} value={row.item}>{row.name}</option>)}
      </select></label>
      <img className="item-artwork-preview" src={base+'/'+encodeURIComponent(image.item)+'?v='+encodeURIComponent(image.revision)} alt={'Bild zu '+image.name}/>
      <button type="button" disabled={releaseBusy} onClick={()=>void toggleImage()}>
        {image.released?'Bildfreigabe widerrufen':'Bild für Besitzer freigeben'}
      </button>
      <p role="status">{releaseStatus}</p>
    </section>}
  </>
}

function CampaignInventory({id,characters}:{id:string,characters:Character[]}){
  const [items,setItems]=useState<Item[]>([])
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const [stockVersion,setStockVersion]=useState(0)
  function reloadStock(){setStockVersion(v=>v+1)}
  const characterIds=characters.map(c=>c.id).join(',')
  useEffect(()=>{reloadStock()},[characterIds])
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/dm/campaigns/'+encodeURIComponent(id)+'/items',{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error()
      const result:{items:Item[]}=await response.json()
      if(!controller.signal.aborted){
        setItems(existing=>[...result.items,...existing.filter(item=>!result.items.some(row=>row.id===item.id))])
        setError('')
      }
    }).catch(()=>{if(!controller.signal.aborted)setError('Bibliothek konnte nicht geladen werden.')})
    return ()=>controller.abort()
  },[id,attempt])

  function addTemplate(item:Item){
    setItems(rows=>rows.some(row=>row.id===item.id)?rows:[...rows,item])
  }

  return <section id="dm-inventory" className="dm-admin-section" aria-label="Gegenstandsbibliothek">
    <h3>Gegenstandsbibliothek</h3>
    <ArchiveBatch base={'/api/dm/campaigns/'+encodeURIComponent(id)} mode="items" onImported={()=>setAttempt(a=>a+1)}/>
    <ItemArtwork campaign={id}/>
    {error&&<div role="alert">{error} <button type="button" onClick={()=>setAttempt(a=>a+1)}>Bibliothek erneut laden</button></div>}
    <div className="inventory-workbench">
      <TemplateForm campaign={id} onCreated={addTemplate}/>
      <GrantForm campaign={id} characters={characters} items={items} onGranted={reloadStock}/>
    </div>
    <PartyTreasury id={id} items={items} version={stockVersion} reload={reloadStock}/>
  </section>
}

export function Inventory(props:{id:string,characters:Character[]}){
  return <CampaignInventory key={props.id} {...props}/>
}
