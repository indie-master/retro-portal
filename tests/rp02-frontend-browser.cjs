'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const origin = 'http://retro.localhost:18091';
const output = path.join(process.env.RUNNER_TEMP || '', 'rp02-frontend');
async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RETRO_PORTAL_URL, origin);
  assert.ok(path.isAbsolute(output));
  await fs.mkdir(output,{recursive:true});
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--disable-dev-shm-usage']});
  const token=(await fs.readFile('catalog/admin-token','utf8')).trim();
  assert.ok(token);
  async function capture(page,name) {
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled',timeout:15000});
  }
  try {
    for (const [name,viewport,mobile] of [['desktop',{width:1440,height:900},false],['mobile',{width:390,height:844},true]]) {
      const context=await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile,deviceScaleFactor:1});
      try {
        const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
        await page.goto(origin+'/');
        await page.locator('#libraryContent .game-card').first().waitFor({state:'visible'});
        assert.ok(await page.locator('#search').isVisible());
        await capture(page,'catalog-'+name);
        await page.locator('#search').fill('rp02-nothing-found-!');
        await page.locator('#libraryContent').getByText('Ничего не найдено.').waitFor({state:'visible'});
        await page.locator('#search').fill('');
        await page.locator('#libraryContent .game-card').first().waitFor({state:'visible'});
        assert.ok(await page.locator('#libraryContent .game-card').count());
        await page.goto(origin+'/local.html');
        assert.equal(await page.locator('#launch').isDisabled(),true);
        await capture(page,'local-'+name);
        await page.locator('#core').selectOption('segaMD');
        await page.locator('#rom').setInputFiles('games/roms/tank-battle.bin');
        assert.equal(await page.locator('#launch').isEnabled(),true);
        if(!mobile){
          // Local ROM must remain a Blob; do not send the file to the server.
          const uploads=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/admin/upload/'))uploads.push(r.url())});
          await page.locator('#launch').click();
          await page.waitForFunction(()=>window.EJS_emulator?.started===true&&document.querySelector('#game canvas')?.width>0,{},{timeout:30000});
          assert.equal(await page.evaluate(()=>window.EJS_gameUrl.startsWith('blob:')),true);
          assert.deepEqual(uploads,[]);
          await capture(page,'local-playing');
        }
        await page.goto(origin+'/admin.html');
        await page.locator('#adminToken').fill(token);
        await page.locator('#connectAdmin').click();
        await page.locator('#adminApp').waitFor({state:'visible'});
        assert.ok(await page.locator('.admin-game').count());
        // Do not retain token content even in screenshots of synthetic state.
        await page.locator('#adminToken').evaluate(el=>{el.value=''});
        await capture(page,'admin-'+name);
        assert.deepEqual(errors,[],`${name} page errors`);
      } finally {await context.close();}
    }
    const context=await browser.newContext({viewport:{width:844,height:390},hasTouch:true,isMobile:true,deviceScaleFactor:1});
    try {
      const page=await context.newPage();
      await page.goto(origin+'/game.html?id=tank-battle');
      await page.waitForFunction(()=>window.EJS_emulator?.started===true&&document.querySelector('#game canvas')?.width>0,{},{timeout:30000});
      await capture(page,'player-landscape');
    } finally {await context.close();}
    // Build static Pages output in the exact workflow, serve it separately.
    const demo=await browser.newContext({viewport:{width:1280,height:800}});
    try {
      const page=await demo.newPage();const api=[];const errors=[];
      page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(r.url())});page.on('pageerror',e=>errors.push(e.message));
      await page.goto('http://127.0.0.1:18092/');
      await page.locator('#libraryContent .game-card').first().waitFor({state:'visible'});
      await capture(page,'static-demo');
      assert.equal(await page.locator('#activityMode').textContent(),'ПРИМЕР');
      await page.goto('http://127.0.0.1:18092/local.html');
      await page.locator('#rom').setInputFiles('games/roms/tank-battle.bin');
      assert.equal(await page.locator('#launch').isEnabled(),true);
      assert.deepEqual(api,[]);assert.deepEqual(errors,[]);
    } finally {await demo.close();}
    const review=await browser.newContext({viewport:{width:1440,height:1000}});
    try {
      const page=await review.newPage(); const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      const url=pathToFileURL(path.resolve('docs/design/rp03-preview.html')).href;
      for(const view of ['home','platform','detail','player','admin','tv']){
        await page.goto(url+'#'+view);
        await page.locator('[data-screen="'+view+'"]').waitFor({state:'visible'});
        assert.equal(await page.locator('[data-screen]:visible').count(),1);
        await page.evaluate(async()=>{for(const image of document.querySelectorAll('[data-screen]:not([hidden]) img')) await image.decode()});
        await capture(page,'proposal-'+view);
      }
      await page.setViewportSize({width:390,height:844});
      await page.goto(url+'#home');
      await page.locator('[data-screen="home"]').waitFor({state:'visible'});
      await capture(page,'proposal-home-mobile');
      assert.deepEqual(errors,[]);
    } finally {await review.close();}
  } finally {await browser.close();}
  console.log('PASS: RP02-05 compiled catalog/search, local Blob runtime, admin, landscape, static demo and screenshot evidence');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
