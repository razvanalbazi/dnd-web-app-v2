import {caseDir,testServerEnv} from './test-environment.ts'
import {expect,test,type Page} from '@playwright/test'
import {execFileSync,spawnSync,spawn,type ChildProcess} from 'node:child_process'
import {once} from 'node:events'
import {existsSync,mkdirSync,readFileSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

test('Persönlicher DM-Zugang rotiert Sitzungen, übersteht Neustart und bleibt aus portablen Sicherungen ausgeschlossen',async({browser,playwright})=>{
  test.setTimeout(60000)
  const root=caseDir(),dir=join(root,'synthetic'),origin='http://127.0.0.1:43179'
  mkdirSync(dir,{mode:0o700})
  const headers={origin},cookie='dm_auth-fixture'
  let child:ChildProcess|undefined
  const admin=await browser.newPage(),other=await browser.newPage(),local=await browser.newPage()
  const anonymous=await playwright.request.newContext({baseURL:origin})
  const player=await playwright.request.newContext({baseURL:origin})
  const display=await playwright.request.newContext({baseURL:origin})
  const post=(page:Page,path:string,data:object)=>page.request.post(origin+path,{headers,data})
  async function start(data=dir){
    child=spawn(process.execPath,['server/start.ts'],{env:testServerEnv(data,43179,undefined,'auth-fixture'),stdio:'ignore'})
    await expect.poll(async()=>{try{return(await anonymous.get('/api/login',{timeout:1000})).status()}catch{return 0}}).toBe(200)
  }
  async function stop(){
    if(child&&child.exitCode===null&&child.signalCode===null){
      const exited=once(child,'exit');child.kill();await exited
    }
  }
  async function login(page:Page,label:string,secret:string,device?:string){
    await page.goto(origin+'/dm')
    await page.getByLabel(label,{exact:true}).fill(secret)
    if(device){
      await page.getByRole('checkbox',{name:/angemeldet bleiben/}).check()
      await page.getByLabel('Gerätename').fill(device)
    }
    await page.getByRole('button',{name:'Anmelden',exact:true}).click()
    await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  }

  try{
    await start()
    const bootstrap=readFileSync(join(dir,'dm-key'),'utf8')
    expect((await anonymous.post('/api/dm/credential',{headers,data:{secret:'012345'}})).status()).toBe(401)
    expect((await anonymous.post('/api/login',{headers,data:{key:123456}})).status()).toBe(401)
    expect((await anonymous.post('/api/login',{headers:{origin:'http://127.0.0.1:43218'},data:{key:bootstrap}})).status()).toBe(403)
    await login(admin,'DM-Zugangsschlüssel',bootstrap,'Mac Studio')
    await login(other,'DM-Zugangsschlüssel',bootstrap,'Alter Browser')
    await admin.getByText('DM-Zugang und gespeicherte Geräte',{exact:true}).click()
    await admin.getByLabel('Neue PIN oder neues Passwort').fill('012345')
    await admin.getByLabel('Neue Eingabe wiederholen').fill('012345')
    await admin.getByRole('button',{name:'Persönlichen Zugang einrichten'}).click()
    await expect(admin.getByText(/Persönlicher Zugang gespeichert/)).toBeVisible()
    expect((await other.request.get(origin+'/api/dm')).status()).toBe(401)
    expect((await anonymous.post('/api/login',{headers,data:{key:bootstrap}})).status()).toBe(401)
    const retiredKey=readFileSync(join(dir,'dm-key'),'utf8')
    expect(retiredKey).not.toBe(bootstrap)
    await stop()
    const beforeDowngrade=readFileSync(join(dir,'spieltisch.sqlite'))
    const legacy=caseDir()
    const snapshot=join(legacy,'legacy-server.tar')
    execFileSync('git',['archive','--output='+snapshot,'6bf65faa1be0418d954713efcc650faadf11b057','server','shared','package.json'])
    execFileSync('tar',['-xf',snapshot,'-C',legacy])
    symlinkSync(join(process.cwd(),'node_modules'),join(legacy,'node_modules'),'dir')
    const older=spawnSync(process.execPath,['server/start.ts'],{cwd:legacy,env:testServerEnv(dir,43179),encoding:'utf8',timeout:6000})
    expect(older.error).toBeUndefined()
    expect(older.status).not.toBe(0)
    expect(older.stderr).toContain('Unbekannte Datenbankversion')
    expect(readFileSync(join(dir,'spieltisch.sqlite')).equals(beforeDowngrade)).toBe(true)
    expect(readFileSync(join(dir,'dm-key'),'utf8')).toBe(retiredKey)
    await start()

    await login(other,'PIN oder Passwort','012345','Kontrollgerät')
    await login(local,'PIN oder Passwort','012345')
    const permanent=(await admin.context().cookies()).find(c=>c.name===cookie)
    const temporary=(await local.context().cookies()).find(c=>c.name===cookie)
    expect(permanent).toMatchObject({httpOnly:true,sameSite:'Strict'})
    expect(permanent!.expires).toBeGreaterThan(Date.now()/1000+86400)
    expect(temporary).toMatchObject({httpOnly:true,expires:-1,sameSite:'Strict'})
    expect((await local.context().cookies()).some(c=>c.name==='dm')).toBe(false)

    await stop();await start()
    await admin.reload()
    await expect(admin.getByRole('heading',{name:'Content Studio'})).toBeVisible()
    expect((await local.request.get(origin+'/api/dm')).status()).toBe(200)
    await admin.getByText('DM-Zugang und gespeicherte Geräte',{exact:true}).click()
    await admin.getByRole('button',{name:'Zugang für Kontrollgerät widerrufen'}).click()
    await expect(admin.getByText('Gespeichertes Gerät widerrufen.')).toBeVisible()
    expect((await other.request.get(origin+'/api/dm')).status()).toBe(401)
    await local.getByRole('button',{name:'Abmelden',exact:true}).click()
    await expect(local.getByRole('button',{name:'Anmelden',exact:true})).toBeVisible()
    expect((await local.request.get(origin+'/api/dm')).status()).toBe(401)

    await login(other,'PIN oder Passwort','012345','Zweiter Browser')
    await admin.getByLabel('Aktuelle PIN oder aktuelles Passwort').fill('012345')
    const newPassword='Mondwache aus Glas'
    await admin.getByLabel('Neue PIN oder neues Passwort').fill(newPassword)
    await admin.getByLabel('Neue Eingabe wiederholen').fill(newPassword)
    await admin.getByRole('button',{name:'Zugang ändern'}).click()
    await expect(admin.getByText(/Persönlicher Zugang gespeichert/)).toBeVisible()
    expect((await other.request.get(origin+'/api/dm')).status()).toBe(401)
    expect((await anonymous.post('/api/login',{headers,data:{key:'012345'}})).status()).toBe(401)
    await login(other,'PIN oder Passwort',newPassword)

    const {id}=await(await post(admin,'/api/dm/campaigns',{name:'Synthetische Sicherung'})).json()
    const access='/api/dm/campaigns/'+id
    const playerLink=await(await post(admin,access+'/invite',{})).json()
    expect((await player.post('/api/player/join',{headers,data:{...playerLink,name:'Gast'}})).status()).toBe(204)
    const displayLink=await(await post(admin,access+'/projection',{action:'invite'})).json()
    expect((await display.post('/api/display/join',{headers,data:displayLink})).status()).toBe(204)
    expect((await player.get('/api/dm')).status()).toBe(401)
    expect((await display.get('/api/dm')).status()).toBe(401)
    expect((await player.post('/api/dm/credential',{headers,data:{secret:'007777'}})).status()).toBe(401)

    for(let count=0;count<5;count++)expect((await anonymous.post('/api/login',{headers,data:{key:'999001'}})).status()).toBe(401)
    const limited=await anonymous.post('/api/login',{headers,data:{key:newPassword}})
    expect(limited.status()).toBe(429)
    expect(Number(limited.headers()['retry-after'])).toBeGreaterThan(0)
    await stop();await start()
    expect((await anonymous.post('/api/login',{headers,data:{key:newPassword}})).status()).toBe(429)
    expect((await admin.request.get(origin+'/api/dm')).status()).toBe(200)

    const exported=join(root,'portable.sqlite'),restored=join(root,'restored')
    execFileSync(process.execPath,['server/backup.ts','backup',dir,exported],{stdio:'ignore'})
    const database=new DatabaseSync(exported,{readOnly:true})
    try{
      for(const table of ['sessions','dm_devices','dm_attempts','dm_credential']){
        expect(database.prepare('SELECT count(*) AS total FROM '+table).get()?.total).toBe(0)
      }
      expect(database.prepare("SELECT count(*) AS total FROM members WHERE session IS NOT NULL OR invite IS NOT NULL").get()?.total).toBe(0)
      expect(database.prepare("SELECT count(*) AS total FROM scenes WHERE session IS NOT NULL OR invite IS NOT NULL").get()?.total).toBe(0)
    }finally{database.close()}
    execFileSync(process.execPath,['server/backup.ts','restore',exported,restored],{stdio:'ignore'})
    expect(existsSync(join(restored,'dm-key'))).toBe(false)
    await stop();await start(restored)
    expect((await admin.request.get(origin+'/api/dm')).status()).toBe(401)
    expect((await player.get('/api/player')).status()).toBe(401)
    expect((await display.get('/api/display/events')).status()).toBe(401)
    const recoveryKey=readFileSync(join(restored,'dm-key'),'utf8')
    expect(recoveryKey).not.toBe(bootstrap)
    await login(admin,'DM-Zugangsschlüssel',recoveryKey)
    await expect(admin.getByRole('button',{name:'Synthetische Sicherung',exact:true})).toBeVisible()

    await stop()
    execFileSync(process.execPath,['server/dm-recovery.ts',dir,'--reset-dm-access'],{stdio:'ignore'})
    const newKey=readFileSync(join(dir,'dm-key'),'utf8')
    expect(newKey).not.toBe(bootstrap)
    await start(dir)
    expect((await anonymous.post('/api/login',{headers,data:{key:bootstrap}})).status()).toBe(401)
    expect((await anonymous.post('/api/login',{headers,data:{key:newPassword}})).status()).toBe(401)
    await login(admin,'DM-Zugangsschlüssel',newKey)
    await expect(admin.getByRole('button',{name:'Synthetische Sicherung',exact:true})).toBeVisible()
  }finally{
    await stop()
    await Promise.all([admin.close(),other.close(),local.close(),anonymous.dispose(),player.dispose(),display.dispose()])
  }
})
