import {spawn} from 'node:child_process'
import {lstatSync,mkdtempSync,realpathSync,readFileSync,mkdirSync} from 'node:fs'
import {dirname,join,relative,sep,isAbsolute} from 'node:path'

export const testTempRoot=realpathSync('/tmp')
const portAllowlist=new Set([43172,43173,43175,43176,43179,43189,43190,43197,43198,43294])
function below(root:string,path:string){
  const rel=relative(root,path)
  return !!rel&&rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)
}
export function testRoot(){
  const path=process.env.SP_TEST_ROOT
  if(!path||dirname(path)!==testTempRoot||!/^spieltisch-tests-[A-Za-z0-9]+$/.test(relative(testTempRoot,path))||
    lstatSync(path).isSymbolicLink()||realpathSync(path)!==path||lstatSync(path).mode&0o077){
    throw Error('Playwright über npm test in einem geschützten Testlauf starten.')
  }
  const marker=join(path,'.test-run')
  if(!lstatSync(marker).isFile()||lstatSync(marker).mode&0o077)throw Error('Ungültiger Testmarker.')
  const [pid,token]=readFileSync(marker,'utf8').split(':')
  if(!/^[1-9][0-9]*$/.test(pid)||!token||token!==process.env.SP_TEST_TOKEN)throw Error('Unbekannter Testlauf.')
  process.kill(Number(pid),0)
  return path
}
export function testPath(path:string){
  const root=testRoot()
  if(!isAbsolute(path)||!below(root,path)||realpathSync(path)!==path)throw Error('Testpfad muss ohne Symlinks im aktuellen Testlauf liegen.')
  for(const name of ['spieltisch.sqlite','spieltisch.sqlite-wal','spieltisch.sqlite-shm','spieltisch.sqlite-journal','dm-key']){
    const stat=lstatSync(join(path,name),{throwIfNoEntry:false})
    if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error('Testdaten dürfen keine verlinkten Dateien enthalten.')
  }
  return path
}
export function caseDir(){
  return mkdtempSync(join(testRoot(),'case-'))
}
export function testBuild(){
  return testPath(join(testRoot(),'web'))
}
export function primaryData(){
  const path=join(testRoot(),'primary')
  mkdirSync(path,{mode:0o700,recursive:true})
  return testPath(path)
}
export function cleanTestEnv(env:NodeJS.ProcessEnv){
  return Object.fromEntries(Object.entries(env).filter(([key])=>
    !/^(TABLE_|STUDIO_|SP_TEST_)/.test(key)&&!['PW_DATA','DATA_DIR','BUILD_DIR','PORT','TMPDIR','TMP','TEMP'].includes(key)))
}
export function testServerEnv(dir:string,port:number,tls?:{key:string,cert:string},cookieScope?:string){
  if(!portAllowlist.has(port))throw Error('Port ist nicht für synthetische Tests reserviert.')
  const data=testPath(dir)
  const env={...cleanTestEnv(process.env),DATA_DIR:data,BUILD_DIR:testBuild(),PORT:String(port),TABLE_HOST:'127.0.0.1',
    TMPDIR:testRoot(),...(cookieScope?{TABLE_DM_COOKIE_SCOPE:cookieScope}:{})}
  if(!tls)return env
  for(const file of [tls.key,tls.cert]){
    if(!below(data,file)||realpathSync(file)!==file||!lstatSync(file).isFile()||lstatSync(file).nlink!==1)throw Error('TLS-Fixture liegt außerhalb des Test-Datenordners.')
  }
  return {...env,TABLE_TLS_KEY:tls.key,TABLE_TLS_CERT:tls.cert}
}

export function startTestServer(dir:string,port:number,tls?:{key:string,cert:string},cookieScope?:string){
  const child=spawn(process.execPath,['server/start.ts'],{env:testServerEnv(dir,port,tls,cookieScope),
    stdio:['ignore','pipe','ignore']})
  return new Promise<typeof child>((resolve,reject)=>{
    const expected='Spieltisch bereit auf '+(tls?'https':'http')+'://127.0.0.1:'+port
    let stdout=''
    const timer=setTimeout(()=>failed(Error('Eigener Testserver hat den Start nicht bestätigt.')),8000)
    function cleanup(){
      clearTimeout(timer)
      child.off('error',failed);child.off('exit',exited);child.stdout.off('data',onData)
    }
    function failed(error:Error){
      cleanup()
      if(child.exitCode===null&&child.signalCode===null)child.kill()
      reject(error)
    }
    function exited(){
      failed(Error('Eigener Testserver wurde vor der Startbestätigung beendet.'))
    }
    function onData(chunk:Buffer){
      stdout+=chunk.toString()
      if(stdout.split('\n').slice(0,-1).includes(expected)){cleanup();child.stdout.resume();resolve(child)}
    }
    child.once('error',failed);child.once('exit',exited);child.stdout.on('data',onData)
  })
}
