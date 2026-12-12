import {studioNetwork} from './studio-network.ts'
import {spawn,execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,realpathSync,existsSync,rmSync,renameSync,writeFileSync,readFileSync,closeSync,openSync,unlinkSync,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {isAbsolute,join,relative,resolve,sep} from 'node:path'
import {DatabaseSync,backup} from 'node:sqlite'
import {fileURLToPath} from 'node:url'

process.umask(0o077)
const root=realpathSync(fileURLToPath(new URL('..',import.meta.url)))
const [command,approved]=process.argv.slice(2)
if(command!=='prepare'&&command!=='start'&&command!=='lan')throw Error('Studio-Aufruf unbekannt.')
const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const revision=git('rev-parse','HEAD')
if(git('status','--porcelain'))throw Error('Studio benötigt einen sauberen, geprüften Arbeitsbaum.')
if(command==='prepare'&&approved!==revision)throw Error('Den vollständigen geprüften Commit an studio:prepare übergeben.')
const configured=process.env.STUDIO_DATA_DIR??join(homedir(),'Library','Application Support','Spieltisch DM Studio')
if(!isAbsolute(configured))throw Error('STUDIO_DATA_DIR benötigt einen absoluten Pfad.')
function privatePath(path:string){
  let parent=path
  while(!existsSync(parent))parent=resolve(parent,'..')
  const candidate=resolve(realpathSync(parent),relative(parent,path))
  for(const line of git('worktree','list','--porcelain').split('\n')){
    if(!line.startsWith('worktree '))continue
    const worktree=line.slice(9),rel=relative(worktree,candidate)
    if(!rel||(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)))throw Error('Der Datenordner muss außerhalb aller Projekt-Worktrees liegen.')
  }
  return candidate
}
const dir=privatePath(configured)
mkdirSync(dir,{recursive:true,mode:0o700})
if(statSync(dir).mode&0o077)throw Error('Der Studio-Datenordner muss privat sein (Modus 0700).')
const builds=join(dir,'builds'),build=join(builds,revision),selected=join(dir,'prepared-commit')
const marker=join(dir,'started-commit'),database=join(dir,'spieltisch.sqlite')
function atomicText(path:string,value:string){
  const temp=path+'.'+randomUUID()+'.tmp'
  try{writeFileSync(temp,value,{flag:'wx',mode:0o600});renameSync(temp,path)}
  finally{if(existsSync(temp))unlinkSync(temp)}
}
if(command==='prepare'){
  mkdirSync(builds,{recursive:true,mode:0o700})
  if(!existsSync(join(build,'index.html'))){
    const temp=join(builds,'build-'+randomUUID())
    try{
      execFileSync('npm',['run','build','--','--outDir',temp],{cwd:root,stdio:'inherit'})
      if(git('rev-parse','HEAD')!==revision||git('status','--porcelain'))throw Error('Arbeitsbaum hat sich beim Build verändert.')
      renameSync(temp,build)
    }finally{if(existsSync(temp))rmSync(temp,{recursive:true})}
  }
  atomicText(selected,revision)
  console.log('Studio-Build vorbereitet. Der laufende Server bleibt unverändert.')
}else{
  const network=studioNetwork(command==='lan',process.env)
  if(!existsSync(selected)||readFileSync(selected,'utf8')!==revision||!existsSync(join(build,'index.html'))){
    throw Error('Für diesen Commit zuerst npm run studio:prepare -- <geprüfter Commit> ausführen.')
  }
  const lock=join(dir,'studio-running')
  let descriptor: number
  try{descriptor=openSync(lock,'wx',0o600)}catch{throw Error('Der Studio-Datenordner ist bereits reserviert. Bei einem Alt-Lock die PID prüfen.')}
  try{
    writeFileSync(descriptor,String(process.pid))
    const last=existsSync(marker)?readFileSync(marker,'utf8'):''
    if(existsSync(database)&&last!==revision){
      const checkpoints=join(dir,'checkpoints')
      mkdirSync(checkpoints,{recursive:true,mode:0o700})
      const checkpoint=join(checkpoints,'vor-'+revision.slice(0,12)+'-'+randomUUID()+'.sqlite')
      const source=new DatabaseSync(database,{readOnly:true})
      try{
        closeSync(openSync(checkpoint,'wx',0o600))
        await backup(source,checkpoint)
      }catch(error){if(existsSync(checkpoint))unlinkSync(checkpoint);throw error}
      finally{source.close()}
    }
    const port=process.env.STUDIO_PORT??'43218'
    if(!/^[1-9][0-9]{0,4}$/.test(port)||Number(port)>65535)throw Error('Ungültiger Studio-Port.')
    const instanceScope=createHash('sha256').update(dir).digest('hex').slice(0,16)
    const child=spawn(process.execPath,['server/start.ts'],{cwd:root,stdio:['inherit','pipe','inherit'],env:{
      ...network,PORT:port,DATA_DIR:dir,BUILD_DIR:build,TABLE_DM_COOKIE_SCOPE:instanceScope
    }})
    const stop=()=>child.kill('SIGTERM')
    process.on('SIGINT',stop);process.on('SIGTERM',stop)
    let announced:string|null=''
    child.stdout.on('data',(chunk:Buffer)=>{
      process.stdout.write(chunk)
      if(announced===null)return
      announced+=chunk.toString()
      if(announced.includes('Spieltisch bereit auf ')){
        announced=null
        try{atomicText(marker,revision)}
        catch{console.error('Studio-Startmarke konnte nicht gespeichert werden.');child.kill('SIGTERM')}
      }
    })
    try{
      const code=await new Promise<number>((resolve,reject)=>{
        child.once('error',reject)
        child.once('exit',(code,signal)=>resolve(code??(signal==='SIGTERM'?0:1)))
      })
      process.exitCode=code
    }finally{process.off('SIGINT',stop);process.off('SIGTERM',stop)}
  }finally{closeSync(descriptor);unlinkSync(lock)}
}
