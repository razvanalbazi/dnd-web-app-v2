import { createHash,randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { goldFor } from './inventory.ts'

type Campaign={campaign:string}
type OfferCommand={action:'offer',requestId:string,itemId:string,price:number,stock:number}
type CloseCommand={action:'close',requestId:string,offerId:string}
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
      ${remaining} AS stock,o.open
    FROM shop_offers o JOIN items i ON o.campaign=i.campaign AND o.item=i.id
    WHERE o.campaign=? ORDER BY i.name COLLATE NOCASE,o.rowid`).all(campaign)
}
function changeOffer(db:DatabaseSync,campaign:string,b:Command){
  if(!uuid(b?.requestId))throw new Refused(400)
  if(b.action==='offer'){
    if(!only(b,['action','requestId','itemId','price','stock'])||typeof b.itemId!=='string'||!bounded(b.price)||!bounded(b.stock))throw new Refused(400)
  }else if(b.action==='close'){
    if(!only(b,['action','requestId','offerId'])||typeof b.offerId!=='string')throw new Refused(400)
  }else throw new Refused(400)
  const payload=JSON.stringify(b,Object.keys(b).sort())
  const prior=db.prepare('SELECT payload,offer FROM shop_commands WHERE campaign=? AND request=?').get(campaign,b.requestId)
  if(prior){
    if(prior.payload!==payload)throw new Refused(409)
    return String(prior.offer)
  }
  let id:string
  if(b.action==='offer'){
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
function buy(db:DatabaseSync,cookie:string|undefined,b:Purchase){
  const who=assigned(db,cookie)
  if(!uuid(b?.requestId)||!only(b,['requestId','characterId','offerId','expectedPrice','buyerScope'])||
     typeof b.characterId!=='string'||typeof b.offerId!=='string'||!bounded(b.expectedPrice))throw new Refused(400)
  if(typeof b.buyerScope!=='string')throw new Refused(400)
  if(who.character!==b.characterId||b.buyerScope!==buyerScope(who.member))throw new Refused(403)
  const prior=db.prepare('SELECT member,character,offer,price FROM shop_purchases WHERE campaign=? AND request=? AND (member=? OR character=?)')
    .get(who.campaign,b.requestId,who.member,who.character)
  if(prior){
    if(prior.member!==who.member||prior.character!==who.character||prior.offer!==b.offerId||prior.price!==b.expectedPrice)throw new Refused(409)
    return
  }
  const offer=db.prepare(`SELECT o.item,o.open,o.price,${remaining} AS available FROM shop_offers o WHERE o.id=? AND o.campaign=?`)
    .get(b.offerId,who.campaign)
  if(!offer)throw new Refused(404)
  if(!offer.open||offer.price!==b.expectedPrice||Number(offer.available)<=0||goldFor(db,who.character)<b.expectedPrice)throw new Refused(409)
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
    return {offers:listOffers(db,req.params.campaign).map(row=>({...row,open:row.open===1}))}
  })
  app.post<{Params:Campaign,Body:Command}>(dm,(req,res)=>{
    try{
      const id=transaction(db,'write',()=>changeOffer(db,req.params.campaign,req.body))
      return req.body.action==='offer'?{id}:res.code(204).send()
    }catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
  app.get('/api/player/shop',(req,res)=>{
    try{return transaction(db,'read',()=>{
      const who=assigned(db,req.headers.cookie)
      const offers=listOffers(db,who.campaign)
        .filter(o=>o.open===1&&Number(o.stock)>0)
        .map(({id,name,description,price,stock})=>({id,name,description,price,stock}))
      return {buyerScope:buyerScope(who.member),characterId:who.character,gold:goldFor(db,who.character),offers}
    })}catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
  app.post<{Body:Purchase}>('/api/player/shop/buy',(req,res)=>{
    try{
      transaction(db,'write',()=>buy(db,req.headers.cookie,req.body))
      return res.code(204).send()
    }catch(e){if(e instanceof Refused)return res.code(e.status).send();throw e}
  })
}
