import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react'

type Item = {id:string,name:string}
type Offer = Item & {description:string,price:number,stock:number}
type Merchant = {items:Item[],offers:(Offer & {itemId:string,open:boolean})[]}
type Catalogue = {characterId:string,buyerScope:string,gold:number,offers:Offer[]}
type Order =
  | {action:'offer',itemId:string,price:number,stock:number}
  | {action:'close',offerId:string}
  | {characterId:string,buyerScope:string,offerId:string,expectedPrice:number}

async function read<T>(url:string,signal:AbortSignal):Promise<T> {
  const response=await fetch(url,{signal,cache:'no-store'})
  if(!response.ok)throw Error()
  return response.json()
}

function useCatalogue<T>(load:(signal:AbortSignal)=>Promise<T>) {
  const [data,setData]=useState<T>()
  const [error,setError]=useState('')
  const [version,setVersion]=useState(0)
  const refresh=()=>setVersion(n=>n+1)
  useEffect(()=>{
    const controller=new AbortController()
    let working=false
    async function update(){
      if(working)return
      working=true
      try {
        const next=await load(controller.signal)
        if(!controller.signal.aborted){setData(next);setError('')}
      } catch {
        if(!controller.signal.aborted){setData(undefined);setError('Angebote konnten nicht geladen werden.')}
      } finally {working=false}
    }
    void update()
    const timer=window.setInterval(()=>{if(!document.hidden)void update()},2500)
    return ()=>{controller.abort();window.clearInterval(timer)}
  },[load,version])
  return {data,error,refresh}
}

type Ticket<T> = T & {requestId:string}
function getTicket<T>(key:string):Ticket<T>|null {
  try {return JSON.parse(sessionStorage.getItem(key)??'null')}
  catch {return null}
}

function useOrder<T extends Order>(url:string,scope:string,confirmed:string,refresh:()=>void) {
  const key='spieltisch.shop.'+url+':'+scope
  const [pending,setPending]=useState<Ticket<T>|null>(()=>getTicket<T>(key))
  const [status,setStatus]=useState(pending?'Bestätigung ausstehend.':'')
  const [busy,setBusy]=useState(false)
  const sending=useRef(false)

  async function submit(values:T){
    if(sending.current)return
    sending.current=true;setBusy(true)
    const ticket=pending??{...values,requestId:crypto.randomUUID()}
    setPending(ticket)
    try {sessionStorage.setItem(key,JSON.stringify(ticket))} catch { /* Keep the ticket in this tab. */ }
    function finish(){
      try {
        if(getTicket<T>(key)?.requestId===ticket.requestId)sessionStorage.removeItem(key)
      } catch { /* In-memory state still clears. */ }
      setPending(null)
    }
    setStatus('Bestätigung ausstehend …')
    try {
      const response=await fetch(url,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(ticket)
      })
      if([400,404,409,422].includes(response.status)){
        finish();setStatus('Vorgang abgelehnt. Bitte Bestand, Preis und Gold prüfen.');refresh()
        return false
      }
      if(response.status===401||response.status===403){
        setStatus('Zugang oder Zuordnung geändert. Mit der ursprünglichen Berechtigung erneut bestätigen.')
        refresh();return false
      }
      if(!response.ok)throw Error()
      if('action' in ticket && ticket.action==='offer'){
        const result=await response.json()
        if(typeof result?.id!=='string')throw Error()
      }else if(response.status!==204)throw Error()
      finish();setStatus(confirmed);refresh()
      return true
    } catch {
      setStatus('Bestätigung fehlt. Erneut bestätigen prüft denselben Vorgang.')
      return false
    } finally {sending.current=false;setBusy(false)}
  }
  return {pending,status,busy,submit}
}

function MerchantControls({campaign}:{campaign:string}){
  const base='/api/dm/campaigns/'+encodeURIComponent(campaign)
  const load=useCallback(async(signal:AbortSignal):Promise<Merchant>=>{
    const [catalogue,market]=await Promise.all([
      read<{items:Item[]}>(base+'/items',signal),read<{offers:Merchant['offers']}>(base+'/shop',signal)
    ])
    return {items:catalogue.items,offers:market.offers}
  },[base])
  const {data,error,refresh}=useCatalogue(load)
  const create=useOrder<Extract<Order,{action:'offer'}>>(base+'/shop','offer','Angebot eröffnet.',refresh)
  const close=useOrder<Extract<Order,{action:'close'}>>(base+'/shop','close','Angebot geschlossen.',refresh)
  const [itemId,setItemId]=useState(create.pending?.itemId??'')
  const [price,setPrice]=useState(String(create.pending?.price??1))
  const [stock,setStock]=useState(String(create.pending?.stock??1))
  const selected=data?.items.find(item=>item.id===itemId)

  async function open(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!create.pending&&!selected)return
    const success=await create.submit(create.pending??{action:'offer',itemId:selected!.id,price:Number(price),stock:Number(stock)})
    if(success)setItemId('')
  }
  return <section id="dm-shop" className="dm-admin-section" aria-label="Händler">
    <div className="dm-panel-heading"><h3>Händler</h3><button type="button" onClick={refresh}>Angebote aktualisieren</button></div>
    {error&&<p role="alert">{error}</p>}
    <form className="inventory-form" onSubmit={open}>
      <fieldset disabled={create.busy||!!create.pending}>
        <label>Handelsware<select required value={selected?.id??''} onChange={e=>setItemId(e.target.value)}>
          <option value="">Gegenstand wählen</option>
          {data?.items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
        </select></label>
        <div className="inventory-recipient">
          <label>Preis in Gold<input type="number" min={1} max={9999} step={1} required value={price} onChange={e=>setPrice(e.target.value)}/></label>
          <label>Angebotsbestand<input type="number" min={1} max={9999} step={1} required value={stock} onChange={e=>setStock(e.target.value)}/></label>
        </div>
      </fieldset>
      <button disabled={create.busy||(!selected&&!create.pending)}>{create.pending?'Angebot erneut bestätigen':'Angebot eröffnen'}</button>
      <p role="status">{create.status}</p>
    </form>
    {data&&<ul className="inventory-stacks">{data.offers.map(offer=><li key={offer.id}>
      <div><strong>{offer.name}</strong><small>{offer.price} Gold · Bestand {offer.stock} · {offer.open?'Offen':'Geschlossen'}</small></div>
      {offer.open&&<button type="button" aria-label={offer.name+' schließen'} disabled={close.busy||!!close.pending}
        onClick={()=>close.submit({action:'close',offerId:offer.id})}>Schließen</button>}
    </li>)}</ul>}
    {close.pending&&<button type="button" disabled={close.busy} onClick={()=>close.submit(close.pending!)}>Schließung erneut bestätigen</button>}
    <p role="status">{close.status}</p>
  </section>
}

export function MerchantShop({id}:{id:string}){
  return <MerchantControls key={id} campaign={id}/>
}

function CustomerControls({characterId,onPurchase}:{characterId:string,onPurchase:()=>void}){
  const load=useCallback(async(signal:AbortSignal)=>{
    const next=await read<Catalogue>('/api/player/shop',signal)
    if(next.characterId!==characterId||typeof next.buyerScope!=='string'||!next.buyerScope)throw Error()
    return next
  },[characterId])
  const {data,error,refresh}=useCatalogue(load)
  return <section className="player-panel" id="handel" tabIndex={-1} aria-label="Händlerangebote"><h3>Händlerangebote</h3>
    {error&&<p role="alert">{error}</p>}
    {data&&<CustomerOrders key={data.characterId+':'+data.buyerScope} data={data} refresh={refresh} onPurchase={onPurchase}/>}
  </section>
}

function CustomerOrders({data,refresh,onPurchase}:{data:Catalogue,refresh:()=>void,onPurchase:()=>void}){
  const {characterId,buyerScope}=data
  const buy=useOrder<Extract<Order,{expectedPrice:number}>>(
    '/api/player/shop/buy',characterId+':'+buyerScope,'Kauf bestätigt.',refresh)
  async function purchase(order:Extract<Order,{expectedPrice:number}>){
    if(order.characterId!==characterId||order.buyerScope!==buyerScope)return
    if(await buy.submit(order))onPurchase()
  }
  return <><p>Verfügbar: {data.gold} Gold</p>
    {data.offers.length?<ul className="inventory-stacks">{data.offers.map(offer=><li key={offer.id}>
      <div><strong>{offer.name}</strong><small>{offer.price} Gold · Bestand {offer.stock}</small><p>{offer.description}</p></div>
      <button type="button" aria-label={offer.name+' kaufen'} disabled={!!buy.pending||buy.busy||offer.stock<1||offer.price>data.gold}
        onClick={()=>purchase({characterId,buyerScope,offerId:offer.id,expectedPrice:offer.price})}>Kaufen</button>
    </li>)}</ul>:<p>Zurzeit keine offenen Angebote.</p>}
    {buy.pending&&buy.pending.characterId===characterId&&buy.pending.buyerScope===buyerScope&&<button type="button" disabled={buy.busy}
      onClick={()=>purchase(buy.pending!)}>Kauf erneut bestätigen</button>}
    <p role="status">{buy.status}</p>
  </>
}

export function PlayerShop(props:{characterId:string,onPurchase:()=>void}){
  return <CustomerControls key={props.characterId} {...props}/>
}
