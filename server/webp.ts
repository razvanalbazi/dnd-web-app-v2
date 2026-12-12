import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {maxPortraitBytes} from './png.ts'

const imageChunks=new Set(['VP8 ','VP8L'])
const allowedChunks=new Set(['VP8X','ICCP','ALPH',...imageChunks])

export async function artworkWebp(input:Buffer,maxPixels:number,remainingMs:number,maxImagePixels=2_097_152){
  const invalid=()=>{throw Error('Ungültiges oder nicht unterstütztes WebP.')}
  if(input.length<25||input.length>maxPortraitBytes||input.toString('latin1',0,4)!=='RIFF'||
    input.readUInt32LE(4)!==input.length-8||input.toString('latin1',8,12)!=='WEBP')return invalid()
  let offset=12,hasImage=false
  const chunks=new Set<string>()
  while(offset+8<=input.length){
    const type=input.toString('latin1',offset,offset+4),size=input.readUInt32LE(offset+4)
    if(!size||!allowedChunks.has(type)||chunks.has(type)||hasImage||
      (type==='VP8X'&&(offset!==12||size!==10))||
      (type==='ICCP'&&(!chunks.has('VP8X')||size>256*1024))||
      (type==='ALPH'&&!chunks.has('VP8X')))return invalid()
    chunks.add(type)
    hasImage=imageChunks.has(type)
    if(type==='VP8L'&&chunks.has('ALPH'))return invalid()
    const end=offset+8+size
    if(end+(size%2)>input.length||(size%2&&input[end]!==0))return invalid()
    offset=end+(size%2)
  }
  if(!hasImage||offset!==input.length)return invalid()
  return decodeNativeImage(input,'webp',maxPixels,remainingMs,maxImagePixels)
}

export async function decodeNativeImage(input:Buffer,format:'webp'|'jpeg',maxPixels:number,remainingMs:number,maxImagePixels=2_097_152){
  const limitInputPixels=Math.min(maxImagePixels,maxPixels)
  if(limitInputPixels<1||remainingMs<=0)throw Error('Bildbudget überschritten.')
  const dimensions=await new Promise<{width:number,height:number}>((resolve,reject)=>{
    const processFile=fileURLToPath(new URL('./webp-decoder.ts',import.meta.url))
    const child=execFile(process.execPath,[processFile,String(limitInputPixels),format],{
      timeout:Math.min(2500,remainingMs),killSignal:'SIGKILL',maxBuffer:4096
    },(error,stdout)=>{
      if(error){reject(error);return}
      try{resolve(JSON.parse(stdout))}
      catch(parseError){reject(parseError)}
    })
    child.stdin!.on('error',()=>child.kill('SIGKILL'))
    child.stdin!.end(input)
  })
  return {body:input,...dimensions}
}
