import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import {existsSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import type {FastifyInstance,FastifyReply} from 'fastify'
import type {DatabaseSync} from 'node:sqlite'

const hour=3600000, windowMs=15*60000
const digest=(value:string)=>createHash('sha256').update(value).digest()
const pin=/^[0-9]{6,32}$/
function validSecret(value:unknown):value is string{
  return typeof value==='string'&&Buffer.byteLength(value)<=128&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)&&
    (pin.test(value)||([...value].length>=14&&Boolean(value.trim())&&/[^0-9]/.test(value)))
}
function derive(secret:string,salt:Uint8Array){
  return new Promise<Buffer>((resolve,reject)=>scrypt(secret,salt,64,{N:65536,r:8,p:1,maxmem:96*1024*1024},
    (error,bytes)=>error?reject(error):resolve(bytes)))
}

export const DM_AUTH_SCHEMA_VERSION=31
export function rotateBootstrap(keyPath:string){
  const temp=keyPath+'.'+randomUUID()+'.tmp'
  try{
    writeFileSync(temp,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600})
    renameSync(temp,keyPath)
  }finally{if(existsSync(temp))unlinkSync(temp)}
}

export function migrateDmAuth(db:DatabaseSync,keyPath:string){
  const version=db.prepare('PRAGMA user_version').get()?.user_version
  if(version===DM_AUTH_SCHEMA_VERSION)return
  if(version!==29&&version!==30)throw Error('Spielstandschema muss vor der DM-Authentifizierung aktualisiert sein.')
  transaction(db,()=>{
    if(db.prepare('PRAGMA user_version').get()?.user_version===DM_AUTH_SCHEMA_VERSION)return
    db.exec([
      'CREATE TABLE IF NOT EXISTS dm_credential (singleton INTEGER PRIMARY KEY CHECK(singleton=1),salt BLOB NOT NULL,verifier BLOB NOT NULL);',
      'CREATE TABLE IF NOT EXISTS dm_devices (id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE REFERENCES sessions(token) ON DELETE CASCADE,',
      'persistent INTEGER NOT NULL CHECK(persistent IN(0,1)),label TEXT NOT NULL,created INTEGER NOT NULL);',
      'CREATE TABLE IF NOT EXISTS dm_attempts (scope TEXT PRIMARY KEY,expires INTEGER NOT NULL,uses INTEGER NOT NULL);'
    ].join(' '))
    if(credential(db))rotateBootstrap(keyPath)
    db.exec('PRAGMA user_version='+DM_AUTH_SCHEMA_VERSION)
  })
}

type Credential={salt:Uint8Array,verifier:Uint8Array}
function credential(db:DatabaseSync){
  return db.prepare('SELECT salt,verifier FROM dm_credential WHERE singleton=1').get() as Credential|undefined
}
function transaction<T>(db:DatabaseSync,work:()=>T){
  db.exec('BEGIN IMMEDIATE')
  try{const data=work();db.exec('COMMIT');return data}
  finally{if(db.isTransaction)db.exec('ROLLBACK')}
}

function reserve(db:DatabaseSync,address:string,now:number){
  return transaction(db,()=>{
    db.prepare('DELETE FROM dm_attempts WHERE expires<=?').run(now)
    const scopes=[{key:'instance',limit:24},{key:address,limit:5}]
    const read=db.prepare('SELECT expires,uses FROM dm_attempts WHERE scope=?')
    let reset=0
    for(const scope of scopes){
      const row=read.get(scope.key)
      if(row&&Number(row.uses)>=scope.limit)reset=Math.max(reset,Number(row.expires))
    }
    if(reset)return Math.max(1,Math.ceil((reset-now)/1000))
    const write=db.prepare('INSERT INTO dm_attempts(scope,expires,uses) VALUES(?,?,1) ON CONFLICT(scope) DO UPDATE SET uses=uses+1')
    for(const scope of scopes)write.run(scope.key,now+windowMs)
    return 0
  })
}
function forgive(db:DatabaseSync,address:string){
  db.prepare('DELETE FROM dm_attempts WHERE scope=?').run(address)
  db.prepare("UPDATE dm_attempts SET uses=MAX(0,uses-1) WHERE scope='instance'").run()
}
function throttled(reply:FastifyReply,seconds:number){
  return reply.header('Retry-After',seconds).code(429).send()
}

export function dmAuth(app:FastifyInstance,db:DatabaseSync,keyPath:string,scope?:string){
  if(scope&&!/^[a-z0-9][a-z0-9-]{0,31}$/.test(scope))throw Error('Ungültiger DM-Cookie-Bereich.')
  const name=scope?'dm_'+scope:'dm'
  const cookie=new RegExp('(?:^|;\\s*)'+name+'=([\\w-]+)')
  const tokenHash=(header='')=>digest(header.match(cookie)?.[1]??'').toString('hex')
  const active=db.prepare('SELECT 1 FROM sessions WHERE token=? AND expires>?')
  const valid=(header?:string)=>Boolean(active.get(tokenHash(header),Date.now()))
  const addressScope=(address:string)=>'ip:'+digest(address).toString('hex')
  let deriving=false
  function createSession(persistent:boolean,label:string){
    const token=randomBytes(32).toString('base64url'),hash=digest(token).toString('hex')
    const now=Date.now(),duration=persistent?30*24*hour:8*hour
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(now)
    db.prepare('INSERT INTO sessions(token,expires) VALUES (?,?)').run(hash,now+duration)
    db.prepare('INSERT INTO dm_devices(id,token,persistent,label,created) VALUES (?,?,?,?,?)')
      .run(randomUUID(),hash,persistent?1:0,label,now)
    return name+'='+token+'; Path=/; HttpOnly; SameSite=Strict'+(persistent?'; Max-Age='+duration/1000:'')
  }
  app.get('/api/login',()=>({personal:!!credential(db)}))
  app.post<{Body:{key?:unknown,remember?:unknown,device?:unknown}}>('/api/login',async(req,reply)=>{
    const body=req.body
    if(!body||typeof body.key!=='string'||body.key.length<1||Buffer.byteLength(body.key)>256||
      (body.remember!==undefined&&typeof body.remember!=='boolean')||
      (body.device!==undefined&&(typeof body.device!=='string'||body.device.length>60||/[\p{Cc}\p{Cf}]/u.test(body.device))))return reply.code(401).send()
    const secret=body.key,remember=body.remember===true,label=typeof body.device==='string'?body.device.trim()||'Browser':'Browser'
    const address=addressScope(req.ip)
    if(deriving)return reply.header('Retry-After',1).code(503).send()
    const retry=reserve(db,address,Date.now())
    if(retry)return throttled(reply,retry)
    const prior=credential(db)
    if(!prior){
      const session=transaction(db,()=>{
        if(credential(db)||!timingSafeEqual(digest(readFileSync(keyPath,'utf8')),digest(secret)))return
        forgive(db,address)
        db.prepare('DELETE FROM sessions WHERE token=?').run(tokenHash(req.headers.cookie))
        return createSession(remember,label)
      })
      return session?reply.header('Set-Cookie',session).code(204).send():reply.code(401).send()
    }
    if(!validSecret(secret))return reply.code(401).send()
    deriving=true
    try{
      const candidate=await derive(secret,prior.salt)
      if(!timingSafeEqual(prior.verifier,candidate))return reply.code(401).send()
      const session=transaction(db,()=>{
        const current=credential(db)
        if(!current||!timingSafeEqual(current.verifier,prior.verifier))return
        forgive(db,address)
        db.prepare('DELETE FROM sessions WHERE token=?').run(tokenHash(req.headers.cookie))
        return createSession(remember,label)
      })
      return session?reply.header('Set-Cookie',session).code(204).send():reply.code(401).send()
    }finally{deriving=false}
  })
  app.post('/api/logout',(req,reply)=>{
    db.prepare('DELETE FROM sessions WHERE token=?').run(tokenHash(req.headers.cookie))
    return reply.header('Set-Cookie',name+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0').code(204).send()
  })
  app.get('/api/dm',()=>({area:'Content Studio',personal:!!credential(db)}))
  app.get('/api/dm/devices',req=>({
    devices:db.prepare([
      'SELECT d.id,d.label,d.created,s.expires,d.token=? AS current FROM dm_devices d JOIN sessions s ON s.token=d.token',
      'WHERE d.persistent=1 AND s.expires>? ORDER BY d.created DESC'
    ].join(' ')).all(tokenHash(req.headers.cookie),Date.now())
  }))
  app.post<{Params:{id:string}}>('/api/dm/devices/:id/revoke',(req,reply)=>{
    if(!/^[0-9a-f-]{36}$/.test(req.params.id))return reply.code(400).send()
    db.prepare('DELETE FROM sessions WHERE token IN (SELECT token FROM dm_devices WHERE id=? AND persistent=1)').run(req.params.id)
    return reply.code(204).send()
  })
  app.post<{Body:{secret?:unknown,current?:unknown}}>('/api/dm/credential',async(req,reply)=>{
    const b=req.body,prior=credential(db)
    if(!b||!validSecret(b.secret)||(prior?!validSecret(b.current):b.current!==undefined))return reply.code(400).send()
    if(deriving)return reply.header('Retry-After',1).code(503).send()
    const address=addressScope(req.ip)
    if(prior){
      const retry=reserve(db,address,Date.now())
      if(retry)return throttled(reply,retry)
    }
    deriving=true
    try{
      if(prior&&!timingSafeEqual(prior.verifier,await derive(b.current as string,prior.salt)))return reply.code(403).send()
      const salt=randomBytes(32),verifier=await derive(b.secret,salt)
      const session=transaction(db,()=>{
        const current=credential(db)
        if(!valid(req.headers.cookie))return {status:401}
        if((!current)!==(!prior)||(current&&prior&&!timingSafeEqual(current.verifier,prior.verifier)))return {status:409}
        const device=db.prepare('SELECT persistent,label FROM dm_devices WHERE token=?').get(tokenHash(req.headers.cookie))
        if(!prior)rotateBootstrap(keyPath)
        db.prepare('INSERT INTO dm_credential(singleton,salt,verifier) VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier').run(salt,verifier)
        db.exec('DELETE FROM sessions; DELETE FROM dm_attempts;')
        return {cookie:createSession(device?.persistent===1,typeof device?.label==='string'?device.label:'Browser')}
      })
      return session.cookie?reply.header('Set-Cookie',session.cookie).code(204).send():reply.code(session.status??409).send()
    }finally{deriving=false}
  })
  return {valid,tokenHash}
}
