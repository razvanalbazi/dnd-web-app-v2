import {test,expect} from '@playwright/test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('Kampagne und Charakter überstehen Serverneustart',async({request})=>{
 const dir=mkdtempSync(join(tmpdir(),'spieltisch-restart-')),origin='http://127.0.0.1:43173'
 const start=()=>spawn(process.execPath,['server/start.ts'],{env:{...process.env,DATA_DIR:dir,BUILD_DIR:'.test-dist',PORT:'43173'},stdio:['ignore','pipe','inherit']})
 let child=start()
 async function ready(){await expect.poll(async()=>{try{return(await request.get(origin)).status()}catch{return 0}}).toBe(200)}
 async function stop(){if(child.exitCode===null&&child.signalCode===null){const ended=once(child,'exit');child.kill();await ended}}
 try{
  await ready()
  expect((await request.post(origin+'/api/login',{headers:{origin},data:{key:readFileSync(join(dir,'dm-key'),'utf8')}})).status()).toBe(204)
  const {id}=await(await request.post(origin+'/api/dm/campaigns',{headers:{origin},data:{name:'Archiv'}})).json()
  const url=origin+'/api/dm/campaigns/'+id
  expect((await request.post(url+'/characters',{headers:{origin},data:{name:'Enna',hp:12}})).status()).toBe(204)
  await stop();child=start();await ready()
  expect(await(await request.get(url)).json()).toMatchObject({name:'Archiv',characters:[{name:'Enna',hp:12}]})
 }finally{await stop()}
})
