import {createServer} from 'node:http'
import {once} from 'node:events'
import {test,expect} from '@playwright/test'
import {mkdirSync,symlinkSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {studioNetwork} from '../server/studio-network.ts'
import {caseDir,testPath,testServerEnv,primaryData,testBuild,startTestServer} from './test-environment.ts'

test('Studio-Standardstart überschreibt geerbte Netzwerkwerte und LAN verlangt explizite private TLS-Konfiguration',()=>{
  const inherited={TABLE_HOST:'192.168.1.27',TABLE_TLS_CERT:'/fake/cert.pem',TABLE_TLS_KEY:'/fake/key.pem',
    STUDIO_LAN_HOST:'192.168.1.27',STUDIO_LAN_CERT:'/fake/cert.pem',STUDIO_LAN_KEY:'/fake/key.pem'}
  const local=studioNetwork(false,inherited)
  expect(local.TABLE_HOST).toBe('127.0.0.1')
  expect(local).not.toHaveProperty('TABLE_TLS_KEY')
  expect(local).not.toHaveProperty('TABLE_TLS_CERT')
  expect(local).not.toHaveProperty('STUDIO_LAN_HOST')
  expect(()=>studioNetwork(true,{TABLE_HOST:inherited.TABLE_HOST,TABLE_TLS_KEY:inherited.TABLE_TLS_KEY,TABLE_TLS_CERT:inherited.TABLE_TLS_CERT})).toThrow()
  expect(()=>studioNetwork(true,{...inherited,STUDIO_LAN_HOST:'0.0.0.0'})).toThrow()
  expect(studioNetwork(true,inherited)).toMatchObject({
    TABLE_HOST:inherited.STUDIO_LAN_HOST,TABLE_TLS_CERT:inherited.STUDIO_LAN_CERT,TABLE_TLS_KEY:inherited.STUDIO_LAN_KEY
  })
})

test('Automatisierte Teststarter nutzen private kanonische Fixture-Pfade und feste Testports',()=>{
  const fixture=caseDir(),alternate=join(fixture,'nebenordner'),link=join(fixture,'verlinkt')
  mkdirSync(alternate,{mode:0o700})
  symlinkSync(alternate,link,'dir')
  const db=join(alternate,'spieltisch.sqlite')
  writeFileSync(db,'Synthetische Wächterdatei',{mode:0o600})
  expect(()=>testPath(link)).toThrow('ohne Symlinks')
  symlinkSync(db,join(fixture,'spieltisch.sqlite'),'file')
  expect(()=>testServerEnv(fixture,43173)).toThrow('verlinkten Dateien')
  expect(()=>testServerEnv(alternate,43218)).toThrow('nicht für synthetische Tests')
  const valid=caseDir()
  const keys=['DATA_DIR','BUILD_DIR','STUDIO_DATA_DIR','PW_DATA','TABLE_HOST','TABLE_TLS_CERT','TABLE_TLS_KEY','PORT'] as const
  const previous=new Map(keys.map(k=>[k,process.env[k]]))
  try{
    for(const key of keys)process.env[key]=link
    const env=testServerEnv(valid,43173)
    expect(env).toMatchObject({DATA_DIR:valid,BUILD_DIR:testBuild(),PORT:'43173',TABLE_HOST:'127.0.0.1'})
    for(const key of ['STUDIO_DATA_DIR','PW_DATA','TABLE_TLS_CERT','TABLE_TLS_KEY'])expect(env).not.toHaveProperty(key)
    expect(primaryData()).not.toBe(link)
  }finally{
    for(const [key,value] of previous){
      if(value===undefined)delete process.env[key]
      else process.env[key]=value
    }
  }
  expect(readFileSync(db,'utf8')).toBe('Synthetische Wächterdatei')
})

test('Ein belegter Testport wird vor dem ersten HTTP-Request zurückgewiesen',async()=>{
  let requests=0
  const other=createServer((_,response)=>{requests++;response.end('Synthetische Kontrollinstanz')})
  other.listen(43197,'127.0.0.1')
  await once(other,'listening')
  try{
    await expect(startTestServer(caseDir(),43197)).rejects.toThrow('vor der Startbestätigung beendet')
    expect(requests).toBe(0)
  }finally{await new Promise<void>(resolve=>other.close(()=>resolve()))}
})
