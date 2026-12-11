import {useEffect, useRef, useState, type FormEvent} from 'react'

type Character = {id:string, name:string}
type Template = {name:string, description:string}
type Item = Template & {id:string}
type Grant = {characterId:string, itemId:string, quantity:number}
type Request<T> = T & {requestId:string}
type Operation = 'items'|'grants'

function readPending<T>(key:string):Request<T>|null {
  try {
    const saved=sessionStorage.getItem(key)
    return saved ? JSON.parse(saved) : null
  } catch {
    return null
  }
}

function useRequest<T extends Template|Grant>(campaign:string, operation:Operation) {
  const url='/api/dm/campaigns/'+encodeURIComponent(campaign)+'/'+operation
  const storageKey='spieltisch.pending.'+url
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
      setMessage(operation==='items'?'Vorlage gespeichert.':'Übergabe bestätigt.')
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
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const template={name:name.trim(),description:description.trim()}
    await request.submit(template,(sent,id)=>{
      onCreated({id:id!,name:sent.name,description:sent.description})
      setName('')
      setDescription('')
    })
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Vorlage anlegen</h4>
    <fieldset disabled={!!request.pending||request.busy}>
      <label>Gegenstandsname<input name="name" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Beschreibung der Vorlage<textarea name="description" rows={2} maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    </fieldset>
    <button disabled={request.busy}>{request.pending?'Vorlage erneut bestätigen':'Vorlage speichern'}</button>
    <p role="status">{request.message}</p>
  </form>
}

function GrantForm({campaign,items,characters}:{campaign:string,items:Item[],characters:Character[]}){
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
    await request.submit(grant,()=>{})
  }
  return <form className="inventory-form" onSubmit={submit}>
    <h4>Gegenstand übergeben</h4>
    <fieldset disabled={!!request.pending||request.busy}>
      <label>Gegenstand vergeben<select name="itemId" required value={request.pending?.itemId??selected?.id??''} onChange={e=>setItemId(e.target.value)}>
        {!items.length&&<option value="">Zuerst eine Vorlage anlegen</option>}
        {items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {selected?.description&&<p className="inventory-description">{selected.description}</p>}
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

function CampaignInventory({id,characters}:{id:string,characters:Character[]}){
  const [items,setItems]=useState<Item[]>([])
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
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
    {error&&<div role="alert">{error} <button type="button" onClick={()=>setAttempt(a=>a+1)}>Bibliothek erneut laden</button></div>}
    <div className="inventory-workbench">
      <TemplateForm campaign={id} onCreated={addTemplate}/>
      <GrantForm campaign={id} characters={characters} items={items}/>
    </div>
  </section>
}

export function Inventory(props:{id:string,characters:Character[]}){
  return <CampaignInventory key={props.id} {...props}/>
}
