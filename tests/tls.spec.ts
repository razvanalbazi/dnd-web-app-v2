import {test,expect} from '@playwright/test'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
test('TLS setzt für jede Rolle genau ein sicheres Sitzungscookie',async({playwright})=>{
 const dir=mkdtempSync(join(tmpdir(),'spieltisch-tls-')),origin='https://127.0.0.1:43175'
 const key=join(dir,'test.key'),cert=join(dir,'test.crt')
 execFileSync('openssl',['req','-new','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',key,'-out',cert],{stdio:'ignore'})
 const child=spawn(process.execPath,['server/start.ts'],{env:{...process.env,PORT:'43175',DATA_DIR:dir,BUILD_DIR:'.test-dist',TABLE_TLS_KEY:key,TABLE_TLS_CERT:cert},stdio:'ignore'})
 const request=await playwright.request.newContext({baseURL:origin,ignoreHTTPSErrors:true})
 const post=(url:string,data:object)=>request.post(url,{headers:{origin},data})
 async function cookie(url:string,body:object){const response=await post(url,body);expect(response.status()).toBe(204);const headers=response.headersArray().filter(h=>h.name.toLowerCase()==='set-cookie');expect(headers).toHaveLength(1);expect(headers[0].value).toMatch(/; Secure/);expect(headers[0].value).toMatch(/HttpOnly/)}
 try{await expect.poll(async()=>{try{return(await request.get('/')).status()}catch{return 0}}).toBe(200)
 await cookie('/api/login',{key:readFileSync(join(dir,'dm-key'),'utf8')})
 const {id}=await(await post('/api/dm/campaigns',{name:'TLS'})).json(),url='/api/dm/campaigns/'+id
 const player=await(await post(url+'/invite',{})).json();await cookie('/api/player/join',{...player,name:'Gast'})
 const display=await(await post(url+'/projection',{action:'invite'})).json();await cookie('/api/display/join',display)
 await cookie('/api/logout',{})
 }finally{await request.dispose();if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
})
