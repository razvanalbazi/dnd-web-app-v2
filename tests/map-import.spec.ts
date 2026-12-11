import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const side=1024
const colors=Array.from({length:16},(_,i)=>[40+i*9,200-i*7,65+i*8])

async function syntheticPng(page:Page){
  const dataUrl=await page.evaluate(({side,colors})=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=side
    const ctx=canvas.getContext('2d')!
    colors.forEach(([r,g,b],i)=>{
      ctx.fillStyle='rgb('+r+','+g+','+b+')'
      ctx.fillRect((i%4)*side/4,Math.floor(i/4)*side/4,side/4,side/4)
    })
    return canvas.toDataURL('image/png')
  },{side,colors})
  return Buffer.from(dataUrl.split(',')[1],'base64')
}

// Check the delivered image bytes, without any frontend mask, grid, backing element or CSS.
async function assertPixels(page:Page,url:string,visible:number[]){
  const measured=await page.evaluate(async({url,colors})=>{
    const response=await fetch(url,{cache:'no-store'})
    if(!response.ok)throw Error('Karte nicht lesbar: '+response.status)
    const bmp=await createImageBitmap(await response.blob())
    try {
      const canvas=document.createElement('canvas')
      canvas.width=bmp.width;canvas.height=bmp.height
      const ctx=canvas.getContext('2d')!
      ctx.drawImage(bmp,0,0)
      const {data}=ctx.getImageData(0,0,canvas.width,canvas.height)
      const area=canvas.width*canvas.height/16
      const hits=Array<number>(16).fill(0),misplaced=Array<number>(16).fill(0)
      const palette=new Map(colors.map(([r,g,b],i)=>[(r<<16)|(g<<8)|b,i]))
      for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
        const p=(y*canvas.width+x)*4
        const index=palette.get((data[p]<<16)|(data[p+1]<<8)|data[p+2])
        if(index===undefined)continue
        const cell=Math.floor(y*4/canvas.height)*4+Math.floor(x*4/canvas.width)
        if(index===cell && data[p+3]===255)hits[index]++
        else misplaced[index]++
      }
      return {width:canvas.width,height:canvas.height,area,hits,misplaced}
    }finally{bmp.close()}
  },{url,colors})
  expect(measured.width).toBe(measured.height)
  expect(measured.width%4).toBe(0)
  expect(measured.hits).toEqual(colors.map((_,i)=>visible.includes(i)?measured.area:0))
  expect(measured.misplaced).toEqual(Array(16).fill(0))
}

test('Privater Kartenimport und feldweise öffentliche Pixel bleiben getrennt',async({page,browser,playwright})=>{
  await page.goto('/dm')
  await page.getByLabel('DM-Zugangsschlüssel').fill(readFileSync(join(process.env.PW_DATA!,'dm-key'),'utf8'))
  await page.getByRole('button',{name:'Anmelden'}).click()
  await expect(page.getByRole('heading',{name:'Content Studio'})).toBeVisible()
  const origin=new URL(page.url()).origin
  const headers={origin}
  const post=(p:string,data:object)=>page.request.post(origin+p,{headers,data})
  const campaign=async(name:string)=>{
    const r=await post('/api/dm/campaigns',{name})
    expect(r.ok()).toBe(true)
    return '/api/dm/campaigns/'+(await r.json()).id
  }
  const own=await campaign('Nebel an der Furt'),foreign=await campaign('Jenseits der Furt')
  const layers=async(path=own)=>(await(await page.request.get(origin+path+'/projection')).json()).layers
  const openDisplay=async(path:string,display:Page)=>{
    const result=await post(path+'/projection',{action:'invite'})
    const {code}=await result.json()
    await display.goto(origin+'/display#'+code)
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
  }
  const display=await browser.newPage(),otherDisplay=await browser.newPage(),player=await browser.newPage()
  const anon=await playwright.request.newContext()
  const denied=async(r:Promise<{status():number}>)=>{
    const status=(await r).status()
    expect(status).toBeGreaterThanOrEqual(400)
    expect(status).toBeLessThan(500)
  }
  try {
    await openDisplay(own,display)
    await openDisplay(foreign,otherDisplay)
    const {code}=await(await post(own+'/invite',{})).json()
    expect((await player.request.post(origin+'/api/player/join',{headers,data:{code,name:'Lina'}})).status()).toBe(204)
    await player.goto(origin+'/player')
    await page.reload()
    await page.getByRole('button',{name:'Nebel an der Furt'}).click()
    const raster=origin+own+'/map'
    const bad=async(width:string,height:string,data:Buffer)=>page.request.post(raster+'?width='+width+'&height='+height,{headers:{...headers,'content-type':'application/octet-stream'},data})
    const before=await layers()
    await denied(bad('16','16',Buffer.alloc(3)))
    await denied(bad('0','16',Buffer.alloc(0)))
    await denied(bad('999999','999999',Buffer.alloc(3)))
    expect(await layers()).toEqual(before)
    const title=page.getByLabel('Szenentitel')
    await title.fill('Die vermessene Furt')
    await page.getByRole('button',{name:'Entwurf speichern',exact:true}).click()
    await page.getByText('Karte importieren und aufdecken',{exact:true}).click()
    const png=await syntheticPng(page)
    const start=performance.now()
    const upload=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===own+'/map')
    await page.getByLabel('Lokale PNG-Karte').setInputFiles({name:'Furt.png',mimeType:'image/png',buffer:png})
    const uploaded=await upload
    expect(uploaded.ok()).toBe(true)
    console.log('Kartenimport im lokalen Browser',JSON.stringify({width:side,height:side,pngBytes:png.length,requestBytes:uploaded.request().postDataBuffer()?.length,elapsedMs:Math.round(performance.now()-start)}))
    const {asset}=await layers()
    expect(typeof asset).toBe('string')
    const full=origin+own+'/map/'+asset
    await assertPixels(page,full,colors.map((_,i)=>i))
    expect((await layers()).liveAsset).toBeFalsy()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    await denied(display.request.get(full))
    await denied(anon.get(full))
    await denied(player.request.get(full))
    await denied(page.request.get(origin+foreign+'/map/'+asset))

    const projected=display.locator('img[src*="/api/display/map/"]')
    const revision=async(prev?:string)=>{
      await expect(projected).toBeVisible()
      if(prev)await expect.poll(async()=>new URL(await projected.getAttribute('src')??'',origin).href).not.toBe(prev)
      return new URL((await projected.getAttribute('src'))!,origin).href
    }
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    const concealed=await revision()
    await expect(projected).toHaveCSS('object-fit','contain')
    await expect(page.locator('img[src*="/map/"]')).toHaveCSS('object-fit','contain')
    const initial=await layers()
    await assertPixels(display,concealed,[])
    await denied(anon.get(concealed))
    await denied(player.request.get(concealed))
    await denied(otherDisplay.request.get(concealed))
    await page.getByRole('button',{name:'A1',exact:true}).click()
    const first=await revision(concealed)
    await assertPixels(display,first,[0])
    await denied(display.request.get(concealed))
    await page.getByRole('button',{name:'A1',exact:true}).click()
    const coveredAgain=await revision(first)
    await assertPixels(display,coveredAgain,[])
    expect((await post(own+'/map/reveal',{asset,expected:0,mask:1,revision:initial.revision})).status()).toBe(409)
    await assertPixels(display,coveredAgain,[])
    await page.getByRole('button',{name:'A1',exact:true}).click()
    await expect.poll(async()=>(await layers()).mask).toBe(1)
    const reopened=await revision(coveredAgain)
    await page.getByRole('button',{name:'A2',exact:true}).click()
    const second=await revision(reopened)
    await assertPixels(display,second,[0,4])
    await denied(display.request.get(first))

    const grid=display.locator('.grid')
    const originalGrid=await grid.evaluate(node=>getComputedStyle(node).backgroundSize)
    const summary=display.getByText('Kartenansicht',{exact:true})
    const panel=display.locator('.display-map-controls')
    const caption=display.locator('.map > strong')
    const controls=display.getByRole('group',{name:'Lokale Kartenansicht'})
    const expectClearCaption=async()=>{
      const panelBox=await panel.boundingBox()
      const captionBox=await caption.boundingBox()
      expect(panelBox).not.toBeNull()
      expect(captionBox).not.toBeNull()
      expect(panelBox!.y+panelBox!.height).toBeLessThan(captionBox!.y)
    }
    for(const [width,height] of [[1280,720],[1920,1080]]){
      await display.setViewportSize({width,height})
      await expect(controls).toBeHidden()
      await expectClearCaption()
      await summary.focus()
      await display.keyboard.press('Enter')
      await expect(controls).toBeVisible()
      await expectClearCaption()
      await display.keyboard.press('Enter')
    }
    await display.setViewportSize({width:1280,height:720})
    await summary.click()
    await controls.getByRole('button',{name:'Vergrößern',exact:true}).click()
    await controls.getByRole('button',{name:'Nach rechts drehen',exact:true}).click()
    await expect(controls.getByText('125 % · 90°')).toBeVisible()
    await expect(projected).not.toHaveCSS('transform','none')
    await expect(grid).toHaveCSS('transform','none')
    await expect(grid).toHaveCSS('background-size',originalGrid)
    expect(await revision()).toBe(second)
    await assertPixels(display,second,[0,4])
    await denied(display.request.get(full))
    await controls.getByRole('button',{name:'Ansicht zurücksetzen',exact:true}).click()
    await expect(projected).toHaveCSS('transform','none')
    await controls.getByRole('button',{name:'Nach links drehen',exact:true}).click()
    await expect(controls.getByText('100 % · 270°')).toBeVisible()
    await display.reload()
    await expect(projected).toBeVisible()
    await assertPixels(display,await revision(),[0,4])
    await expect(projected).toHaveCSS('transform','none')
    await page.getByRole('button',{name:'Schwarzbild',exact:true}).click()
    await expect(display.getByLabel('Schwarzbild')).toBeVisible()
    await expect(display.getByText('Kartenansicht',{exact:true})).toHaveCount(0)
    await denied(display.request.get(second))

    await page.getByRole('button',{name:'Szene freigeben'}).click()
    const live=await revision()
    await page.getByLabel('Szenentyp').selectOption('atmosphere')
    await title.fill('Abendwald')
    await page.getByRole('button',{name:'Entwurf speichern',exact:true}).click()
    await page.getByRole('button',{name:'Szene freigeben'}).click()
    await expect(display.locator('.atmosphere').getByText('Abendwald')).toBeVisible()
    await denied(display.request.get(live))
  }finally{
    await Promise.all([display.close(),otherDisplay.close(),player.close(),anon.dispose()])
  }
})
