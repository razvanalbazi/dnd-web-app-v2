import {crc32,inflateSync} from 'node:zlib'

const signature=Buffer.from([137,80,78,71,13,10,26,10])
export const maxPortraitBytes=5*1024*1024
export type PortraitPng={width:number,height:number,body:Buffer}

export function pngChunk(type:string,bytes:Buffer){
  const name=Buffer.from(type),chunk=Buffer.alloc(bytes.length+12)
  chunk.writeUInt32BE(bytes.length);name.copy(chunk,4);bytes.copy(chunk,8)
  chunk.writeUInt32BE(crc32(bytes,crc32(name)),8+bytes.length)
  return chunk
}

export function portraitPng(input:Buffer,maxPixels=2_097_152):PortraitPng{
  const invalid=()=>{throw Error('Ungültiges oder nicht unterstütztes Porträt-PNG.')}
  if(input.length<45||input.length>maxPortraitBytes||!input.subarray(0,8).equals(signature))return invalid()
  const header=input.subarray(16,29)
  if(input.readUInt32BE(8)!==13||input.toString('latin1',12,16)!=='IHDR')return invalid()
  const width=header.readUInt32BE(0),height=header.readUInt32BE(4),channels=header[9]===2?3:4
  if(!width||!height||width>2048||height>2048||width*height>Math.min(maxPixels,2_097_152)||
    header[8]!==8||(header[9]!==2&&header[9]!==6)||header[10]||header[11]||header[12])return invalid()
  let offset=8,hasResolution=false,finished=false
  const compressed:Buffer[]=[]
  for(let count=0;offset+12<=input.length&&count<128;count++){
    const size=input.readUInt32BE(offset),end=offset+8+size
    if(end+4>input.length||crc32(input.subarray(offset+4,end))!==input.readUInt32BE(end))return invalid()
    const type=input.toString('latin1',offset+4,offset+8),chunk=input.subarray(offset+8,end)
    if(type==='IDAT'&&size)compressed.push(chunk)
    else if(type==='IEND'&&!size&&compressed.length){
      finished=end+4===input.length
      break
    }else if(type==='pHYs'&&size===9&&!hasResolution&&!compressed.length&&chunk[8]<=1)hasResolution=true
    else if(type!=='IHDR'||offset!==8)return invalid()
    offset=end+4
  }
  if(!finished)return invalid()
  const scanSize=width*channels+1,expected=scanSize*height,idat=Buffer.concat(compressed)
  const decoded=inflateSync(idat,{maxOutputLength:expected,info:true}) as unknown as {buffer:Buffer,engine:{bytesWritten:number}}
  if(decoded.buffer.length!==expected||decoded.engine.bytesWritten!==idat.length)return invalid()
  for(let y=0;y<expected;y+=scanSize)if(decoded.buffer[y]>4)return invalid()
  return {width,height,body:Buffer.concat([signature,pngChunk('IHDR',header),pngChunk('IDAT',idat),pngChunk('IEND',Buffer.alloc(0))])}
}
