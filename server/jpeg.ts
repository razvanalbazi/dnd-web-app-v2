import {maxPortraitBytes} from './png.ts'
import {decodeNativeImage} from './webp.ts'

const baselineMarkers=new Set([0xc0,0xc4,0xdb,0xdd,0xe0,0xda])
const jfifHeader=Buffer.from('JFIF\0','ascii')

export async function portraitJpeg(input:Buffer,maxPixels:number,remainingMs:number){
  const invalid=()=>{throw Error('Ungültiges oder nicht unterstütztes JPEG.')}
  if(input.length<25||input.length>maxPortraitBytes||input.readUInt16BE(0)!==0xffd8)return invalid()
  let offset=2,frame=false,jfif=false,scan=false
  while(!scan&&offset+4<=input.length){
    const marker=input[offset+1],length=input.readUInt16BE(offset+2),end=offset+2+length
    if(input[offset]!==0xff||!baselineMarkers.has(marker)||length<2||end>input.length)return invalid()
    if(marker===0xe0){
      if(jfif||offset!==2||length!==16||!input.subarray(offset+4,offset+9).equals(jfifHeader)||
        input[end-2]||input[end-1])return invalid()
      jfif=true
    }
    if(marker===0xc0){
      if(frame||length<8||input[offset+4]!==8)return invalid()
      frame=true
    }
    if(marker===0xda){
      if(!frame)return invalid()
      scan=true
    }
    offset=end
  }
  if(!scan)return invalid()
  while(offset<input.length){
    const markerAt=input.indexOf(0xff,offset)
    if(markerAt<0||markerAt+1>=input.length)return invalid()
    const marker=input[markerAt+1]
    if(marker===0xd9&&markerAt+2===input.length)return decodeNativeImage(input,'jpeg',maxPixels,remainingMs)
    if(marker!==0&&(marker<0xd0||marker>0xd7))return invalid()
    offset=markerAt+2
  }
  return invalid()
}
