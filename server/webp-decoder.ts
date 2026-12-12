import sharp from 'sharp'
import {maxPortraitBytes} from './png.ts'

try{
  const limitInputPixels=Number(process.argv[2]),format=process.argv[3]
  if(format!=='webp'&&format!=='jpeg')throw Error()
  if(!Number.isSafeInteger(limitInputPixels)||limitInputPixels<1||limitInputPixels>(format==='webp'?3_145_728:2_097_152))throw Error()
  const chunks:Buffer[]=[]
  let bytes=0
  for await(const chunk of process.stdin){
    bytes+=chunk.length
    if(bytes>maxPortraitBytes)throw Error()
    chunks.push(chunk)
  }
  const read=sharp(Buffer.concat(chunks,bytes),{failOn:'warning',limitInputPixels})
  const meta=await read.metadata()
  if(meta.format!==format||(meta.pages??1)!==1||!meta.width||!meta.height||meta.width>2048||meta.height>2048||
    meta.width*meta.height>limitInputPixels)throw Error()
  const {info}=await read.raw().toBuffer({resolveWithObject:true})
  if(info.width!==meta.width||info.height!==meta.height)throw Error()
  process.stdout.write(JSON.stringify({width:meta.width,height:meta.height}))
}catch{process.exitCode=1}
