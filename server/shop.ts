import {remainingMerchantLimit} from './merchant-batches.ts'
import {itemOperationAllowed,type ItemCardProfile} from '../shared/blueprint-item.ts'
import { createHash,randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { goldFor,inventoryFor } from './inventory.ts'

type Campaign={campaign:string}
type OfferCommand={action:'offer',requestId:string,itemId:string,price:number,stock:number}
type CloseCommand={action:'close',requestId:string,offerId:string}
type BuybackCommand={action:'buyback',requestId:string,itemId:string,price:number,stock:number}
type RecipeCommand={action:'recipe',requestId:string,inputItemId:string,inputQuantity:number,outputItemId:string,fee:number}
type CloseService={action:'close-service',requestId:string,offerId:string}
type OpenRecipe={action:'open-recipe',requestId:string,offerId:string}
type ServiceCommand=BuybackCommand|RecipeCommand|CloseService|OpenRecipe
type Command=OfferCommand|CloseCommand
type Purchase={buyerScope:string,requestId:string,characterId:string,offerId:string,expectedPrice:number}

function migrate(db:DatabaseSync){
  const version=db.prepare('PRAGMA user_version').get()?.user_version
  if(version!==12&&version!==13)return
  db.exec('BEGIN IMMEDIATE')
  try{
    if(db.prepare('PRAGMA user_version').get()?.user_version===12)db.exec(`
      CREATE TABLE shop_offers (
        id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),
        item TEXT NOT NULL,price INTEGER NOT NULL CHECK(price BETWEEN 1 AND 9999),
        stock INTEGER NOT NULL CHECK(stock BETWEEN 1 AND 9999),
        open INTEGER NOT NULL DEFAULT 1 CHECK(open IN (0,1)),
        UNIQUE(campaign,id), FOREIGN KEY(campaign,item) REFERENCES items(campaign,id)
      );
      CREATE TABLE shop_commands (
        campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,offer TEXT NOT NULL,
        PRIMARY KEY(campaign,request),FOREIGN KEY(campaign,offer) REFERENCES shop_offers(campaign,id)
      );
      CREATE TABLE shop_purchases (
        campaign TEXT NOT NULL,member TEXT NOT NULL,request TEXT NOT NULL,
        character TEXT NOT NULL,offer TEXT NOT NULL,price INTEGER NOT NULL CHECK(price BETWEEN 1 AND 9999),
        PRIMARY KEY(campaign,member,request),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id),
        FOREIGN KEY(campaign,offer) REFERENCES shop_offers(campaign,id)
      );
      CREATE INDEX purchases_for_character ON shop_purchases(character);
      CREATE INDEX purchases_for_offer ON shop_purchases(offer);
      PRAGMA user_version=13;`)
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS purchases_for_character_request ON shop_purchases(campaign,character,request)')
    if(db.prepare('PRAGMA user_version').get()?.user_version===13)db.exec(`
      CREATE TABLE shop_services (
        id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),
        kind TEXT NOT NULL CHECK(kind IN ('sell','craft')), input TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 9999),
        output TEXT, price INTEGER NOT NULL CHECK(price BETWEEN 0 AND 9999), stock INTEGER, open INTEGER NOT NULL DEFAULT 1 CHECK(open IN (0,1)),
        CHECK((kind='sell' AND output IS NULL AND quantity=1 AND price>0 AND stock IS NOT NULL AND stock BETWEEN 1 AND 9999)
           OR (kind='craft' AND output IS NOT NULL AND input<>output AND stock IS NULL)),
        UNIQUE(campaign,id), FOREIGN KEY(campaign,input) REFERENCES items(campaign,id), FOREIGN KEY(campaign,output) REFERENCES items(campaign,id)
      );
      CREATE TABLE service_commands (
        campaign TEXT NOT NULL,request TEXT NOT NULL,payload TEXT NOT NULL,offer TEXT NOT NULL,
        PRIMARY KEY(campaign,request),FOREIGN KEY(campaign,offer) REFERENCES shop_services(campaign,id)
      );
      CREATE TABLE service_orders (
        campaign TEXT NOT NULL,member TEXT NOT NULL,request TEXT NOT NULL,character TEXT NOT NULL,offer TEXT NOT NULL,
        PRIMARY KEY(campaign,member,request), UNIQUE(campaign,character,request),
        FOREIGN KEY(campaign,character) REFERENCES characters(campaign,id), FOREIGN KEY(campaign,offer) REFERENCES shop_services(campaign,id)
      );
      CREATE INDEX service_orders_by_offer ON service_orders(offer);
      CREATE INDEX service_orders_by_character ON service_orders(character);
      CREATE VIEW shop_receipts AS
        SELECT campaign,member,request,character,offer,price,'buy' AS kind FROM shop_purchases
        UNION ALL SELECT t.campaign,t.member,t.request,t.character,t.offer,s.price,s.kind
          FROM service_orders t JOIN shop_services s ON s.id=t.offer;
      CREATE VIEW inventory_changes AS
        SELECT campaign,character,item,quantity FROM inventory_grants
        UNION ALL SELECT t.campaign,t.character,s.input,-s.quantity FROM service_orders t JOIN shop_services s ON s.id=t.offer;
      PRAGMA user_version=14;`)
    db.exec('COMMIT')
  }catch(error){db.exec('ROLLBACK');throw error}
}
const uuid=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const bounded=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=1&&value<=9999
const only=(body:object,keys:string[])=>Object.keys(body).every(key=>keys.includes(key))
const remaining='o.stock-(SELECT COUNT(*) FROM shop_purchases p WHERE p.offer=o.id)'

class Refused extends Error {
  status:number
  constructor(status:number){super();this.status=status}
}
function transaction<T>(db:DatabaseSync,mode:'read'|'write',fn:()=>T):T {
  db.exec(mode==='write'?'BEGIN IMMEDIATE':'BEGIN')
  try{
    const result=fn()
    db.exec('COMMIT')
    return result
  }catch(error){db.exec('ROLLBACK');throw error}
}
function assigned(db:DatabaseSync,cookie=''){
  const token=cookie.match(/(?:^|;\s*)player=([\w-]+)/)?.[1]??''
  const hash=createHash('sha256').update(token).digest('hex')
  const row=db.prepare(`SELECT m.id AS member,m.campaign,c.id AS character
    FROM members m LEFT JOIN characters c ON m.character=c.id AND m.campaign=c.campaign
    WHERE m.session=? AND m.expires>?`).get(hash,Date.now())
  if(!row)throw new Refused(401)
  if(!row.character)throw new Refused(403)
  return {member:String(row.member),campaign:String(row.campaign),character:String(row.character)}
}
function listOffers(db:DatabaseSync,campaign:string){
  return db.prepare(`SELECT o.id,o.item AS itemId,i.name,i.description,o.price,
      ${remaining} AS stock,o.open,json_extract(v.content,'$.name') AS merchant
    FROM shop_offers o JOIN items i ON o.campaign=i.campaign AND o.item=i.id
    LEFT JOIN merchant_offer_sources m ON m.campaign=o.campaign AND m.offer=o.id
    LEFT JOIN merchant_import_sources v ON v.campaign=m.campaign AND v.source_id=m.merchant
    WHERE o.campaign=? ORDER BY i.name COLLATE NOCASE,o.rowid`).all(campaign)
}
function services(db:DatabaseSync,campaign:string,publicOnly:boolean){
  const rows=db.prepare(`SELECT s.id,s.kind,s.input,i.name AS inputName,s.quantity,s.output,o.name AS outputName,
      s.price,s.stock-(SELECT COUNT(*) FROM service_orders t WHERE t.offer=s.id) AS stock,s.open
    FROM shop_services s JOIN items i ON i.id=s.input LEFT JOIN items o ON o.id=s.output
    WHERE s.campaign=? ORDER BY i.name COLLATE NOCASE,s.rowid`).all(campaign)
  const visible=publicOnly?rows.filter(row=>row.open===1&&(row.kind==='craft'||Number(row.stock)>0)):rows
  return {
    buybacks:visible.filter(r=>r.kind==='sell').map(r=>({id:r.id,itemId:r.input,name:r.inputName,price:r.price,stock:r.stock,open:r.open===1})),
    recipes:visible.filter(r=>r.kind==='craft').map(r=>({id:r.id,inputItemId:r.input,inputName:r.inputName,inputQuantity:r.quantity,outputItemId:r.output,outputName:r.outputName,fee:r.price,open:r.open===1}))
  }
}
function requireItemOperation(db:DatabaseSync,campaign:string,id:unknown,operation:'trade'|'craft-input'|'craft-output'){
  const row=db.prepare('SELECT card FROM blueprint_item_cards WHERE campaign=? AND item=?').get(campaign,String(id))
  const card=typeof row?.card==='string'?JSON.parse(row.card) as ItemCardProfile:undefined
  if(!itemOperationAllowed(card,operation))throw new Refused(422)
}
function changeService(db:DatabaseSync,campaign:string,b:ServiceCommand){
  if(!uuid(b?.requestId))throw new Refused(400)
  if(b.action==='buyback'){
    if(!only(b,['action','requestId','itemId','price','stock'])||typeof b.itemId!=='string'||!bounded(b.price)||!bounded(b.stock))throw new Refused(400)
  }else if(b.action==='recipe'){
    if(!only(b,['action','requestId','inputItemId','inputQuantity','outputItemId','fee'])||
      typeof b.inputItemId!=='string'||typeof b.outputItemId!=='string'||b.inputItemId===b.outputItemId||
      !bounded(b.inputQuantity)||!(bounded(b.fee)||b.fee===0))throw new Refused(400)
  }else if((b.action!=='close-service'&&b.action!=='open-recipe')||
    !only(b,['action','requestId','offerId'])||typeof b.offerId!=='string')throw new Refused(400)
  const payload=JSON.stringify(b,Object.keys(b).sort())
  const prior=db.prepare('SELECT payload,offer FROM service_commands WHERE campaign=? AND request=? UNION ALL SELECT payload,offer FROM shop_commands WHERE campaign=? AND request=?')
    .get(campaign,b.requestId,campaign,b.requestId)
  if(prior){
    if(prior.payload!==payload)throw new Refused(409)
    return String(prior.offer)
  }
  const id='offerId' in b?b.offerId:randomUUID()
  if(b.action==='open-recipe'){
    const service=db.prepare("SELECT input,output FROM shop_services WHERE campaign=? AND id=? AND kind='craft'").get(campaign,id)
    if(!service)throw new Refused(404)
    requireItemOperation(db,campaign,service.input,'craft-input')
    requireItemOperation(db,campaign,service.output,'craft-output')
    if(!db.prepare("UPDATE shop_services SET open=1 WHERE campaign=? AND id=? AND kind='craft'").run(campaign,id).changes)throw new Refused(404)
  }else if(b.action==='close-service'){
    if(!db.prepare('UPDATE shop_services SET open=0 WHERE campaign=? AND id=?').run(campaign,id).changes)throw new Refused(404)
  }else if(b.action==='buyback'){
    requireItemOperation(db,campaign,b.itemId,'trade')
    if(!db.prepare(`INSERT INTO shop_services(campaign,id,kind,input,quantity,price,stock)
      SELECT campaign,?,'sell',id,1,?,? FROM items WHERE campaign=? AND id=?`).run(id,b.price,b.stock,campaign,b.itemId).changes)throw new Refused(404)
  }else{
    requireItemOperation(db,campaign,b.inputItemId,'craft-input')
    requireItemOperation(db,campaign,b.outputItemId,'craft-output')
    if(!db.prepare(`INSERT INTO shop_services(campaign,id,kind,input,quantity,output,price)
      SELECT i.campaign,?,'craft',i.id,?,o.id,? FROM items i JOIN items o ON o.campaign=i.campaign
      WHERE i.id=? AND o.id=? AND i.campaign=?`).run(id,b.inputQuantity,b.fee,b.inputItemId,b.outputItemId,campaign).changes)throw new Refused(404)
  }
  db.prepare('INSERT INTO service_commands(campaign,request,payload,offer) VALUES(?,?,?,?)').run(campaign,b.requestId,payload,id)
  return id
}
function changeOffer(db:DatabaseSync,campaign:string,b:Command){
  if(!uuid(b?.requestId))throw new Refused(400)
  if(b.action==='offer'){
    if(!only(b,['action','requestId','itemId','price','stock'])||typeof b.itemId!=='string'||!bounded(b.price)||!bounded(b.stock))throw new Refused(400)
  }else if(b.action==='close'){
    if(!only(b,['action','requestId','offerId'])||typeof b.offerId!=='string')throw new Refused(400)
  }else throw new Refused(400)
  const payload=JSON.stringify(b,Object.keys(b).sort())
  const prior=db.prepare('SELECT payload,offer FROM shop_commands WHERE campaign=? AND request=? UNION ALL SELECT payload,offer FROM service_commands WHERE campaign=? AND request=?').get(campaign,b.requestId,campaign,b.requestId)
  if(prior){
    if(prior.payload!==payload)throw new Refused(409)
    return String(prior.offer)
  }
  let id:string
  if(b.action==='offer'){
    requireItemOperation(db,campaign,b.itemId,'trade')
    id=randomUUID()
    if(!db.prepare(`INSERT INTO shop_offers(id,campaign,item,price,stock)
      SELECT ?,campaign,id,?,? FROM items WHERE campaign=? AND id=?`).run(id,b.price,b.stock,campaign,b.itemId).changes)throw new Refused(404)
  }else{
    id=b.offerId
    if(!db.prepare('UPDATE shop_offers SET open=0 WHERE campaign=? AND id=?').run(campaign,id).changes)throw new Refused(404)
  }
  db.prepare('INSERT INTO shop_commands VALUES(?,?,?,?)').run(campaign,b.requestId,payload,id)
  return id
}
function buyerScope(member:string){
  return createHash('sha256').update('spieltisch:shop-buyer:v1\0').update(member).digest('hex')
}
function purchase(db:DatabaseSync,cookie:string|undefined,b:Purchase,kind:'buy'|'sell'|'craft'){
  const who=assigned(db,cookie)
  if(!uuid(b?.requestId)||!only(b,['requestId','characterId','offerId','expectedPrice','buyerScope'])||
     typeof b.characterId!=='string'||typeof b.offerId!=='string'||!(bounded(b.expectedPrice)||(kind==='craft'&&b.expectedPrice===0)))throw new Refused(400)
  if(typeof b.buyerScope!=='string')throw new Refused(400)
  if(who.character!==b.characterId||b.buyerScope!==buyerScope(who.member))throw new Refused(403)
  const prior=db.prepare('SELECT member,character,offer,price,kind FROM shop_receipts WHERE campaign=? AND request=? AND (member=? OR character=?)')
    .get(who.campaign,b.requestId,who.member,who.character)
  if(prior){
    if(prior.kind!==kind||prior.member!==who.member||prior.character!==who.character||prior.offer!==b.offerId||prior.price!==b.expectedPrice)throw new Refused(409)
    return
  }
  if(kind!=='buy'){
    const service=db.prepare(`SELECT s.*,s.stock-(SELECT COUNT(*) FROM service_orders WHERE offer=s.id) AS available
      FROM shop_services s WHERE s.id=? AND s.campaign=? AND s.kind=?`).get(b.offerId,who.campaign,kind)
    if(!service)throw new Refused(404)
    if(!service.open||service.price!==b.expectedPrice)throw new Refused(409)
    requireItemOperation(db,who.campaign,service.input,kind==='sell'?'trade':'craft-input')
    if(kind==='craft')requireItemOperation(db,who.campaign,service.output,'craft-output')
    const held=inventoryFor(db,who.character).find(item=>item.id===service.input)
    if(!held||Number(held.quantity)-Number(held.equipped)<Number(service.quantity))throw new Refused(409)
    if(kind==='sell'&&Number(service.available)<=0)throw new Refused(409)
    if(kind==='craft'&&goldFor(db,who.character)<b.expectedPrice)throw new Refused(409)
    db.prepare('INSERT INTO service_orders(campaign,member,request,character,offer) VALUES(?,?,?,?,?)')
      .run(who.campaign,who.member,b.requestId,who.character,b.offerId)
    if(kind==='craft')db.prepare('INSERT INTO inventory_grants(campaign,request,character,item,quantity) VALUES(?,?,?,?,1)')
      .run(who.campaign,'craft:'+who.member+':'+b.requestId,who.character,service.output)
    return
  }
  const offer=db.prepare(`SELECT o.item,o.open,o.price,${remaining} AS available FROM shop_offers o WHERE o.id=? AND o.campaign=?`)
    .get(b.offerId,who.campaign)
  if(!offer)throw new Refused(404)
  requireItemOperation(db,who.campaign,offer.item,'trade')
  if(!offer.open||offer.price!==b.expectedPrice||Number(offer.available)<=0||remainingMerchantLimit(db,who.campaign,b.offerId)===0||goldFor(db,who.character)<b.expectedPrice)throw new Refused(409)
  db.prepare('INSERT INTO shop_purchases(campaign,member,request,character,offer,price) VALUES(?,?,?,?,?,?)')
    .run(who.campaign,who.member,b.requestId,who.character,b.offerId,b.expectedPrice)
  db.prepare('INSERT INTO inventory_grants(campaign,request,character,item,quantity) VALUES(?,?,?,?,1)')
    .run(who.campaign,'shop:'+who.member+':'+b.requestId,who.character,offer.item)
}
export function shop(app:FastifyInstance,db:DatabaseSync){
  migrate(db)
  const dm='/api/dm/campaigns/:campaign/shop'
  app.get<{Params:Campaign}>(dm,(req,res)=>{
    if(!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(req.params.campaign))return res.code(404).send()
    return {...services(db,req.params.campaign,false),offers:listOffers(db,req.params.campaign).map(row=>({...row,open:row.open===1}))}
  })
  app.post<{Params:Campaign,Body:Command|ServiceCommand}>(dm,(req,res)=>{
    try{
      const b=req.body
      const id=transaction(db,'write',()=>b?.action==='buyback'||b?.action==='recipe'||b?.action==='close-service'||b?.action==='open-recipe'
        ?changeService(db,req.params.campaign,b):changeOffer(db,req.params.campaign,b))

      return b.action==='close'||b.action==='close-service'||b.action==='open-recipe'?res.code(204).send():{id}
    }catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
  app.get('/api/player/shop',(req,res)=>{
    try{return transaction(db,'read',()=>{
      const who=assigned(db,req.headers.cookie)
      const offers=listOffers(db,who.campaign)
        .filter(o=>o.open===1&&Number(o.stock)>0)
        .flatMap(({id,name,description,price,stock,merchant})=>{
          const limit=remainingMerchantLimit(db,who.campaign,String(id))
          return limit===0?[]:[{id,name,description,price,stock:limit===null?stock:Math.min(Number(stock),limit),
            ...(typeof merchant==='string'?{merchant}:{})}]
        })
      return {...services(db,who.campaign,true),buyerScope:buyerScope(who.member),characterId:who.character,gold:goldFor(db,who.character),offers}
    })}catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
  for(const kind of ['buy','sell','craft'] as const)app.post<{Body:Purchase}>('/api/player/shop/'+kind,(req,res)=>{
    try{
      transaction(db,'write',()=>purchase(db,req.headers.cookie,req.body,kind))
      return res.code(204).send()
    }catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
}
