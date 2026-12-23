import fs from 'node:fs/promises';
import path from 'node:path';
export const record=(overrides={})=>({id:'fixture-one',gameId:1001,title:'Same title',system:'Mega Drive',core:'segaMD',
  rom:'nested/one.gen',...overrides});
export async function makeSnapshot(root) {
  for(const name of ['catalog','games/roms/nested','games/bios','public/covers/library','public/screenshots/library']) {
    await fs.mkdir(path.join(root,name),{recursive:true});
  }
  const write=(name,value)=>fs.writeFile(path.join(root,name),value,{mode:0o640});
  const catalog={custom:{retain:true},games:[
    record({public:false,unknown:{nested:[1,2]},cover:'/covers/library/a%20b.png',managedCover:false,
      screenshots:['/screenshots/library/example.png'],managedScreenshots:{snap:'/screenshots/library/example.png'},
      manualMetadataFields:['title'],pendingMetadata:{title:'proposal'}}),
    record({id:'fixture-two',gameId:1002,rom:'nested/two.gen',enabled:false,bios:'test.bin'}),
    record({id:'experimental',gameId:1003,rom:'missing.chd',engine:'flycast-wasm',demo:true,bios:['missing.bin']}),
    record({id:'shared-rom',gameId:1004,rom:'nested/one.gen',tags:['homebrew']})
  ]};
  await write('catalog/runtime-games.json',JSON.stringify(catalog));
  await write('catalog/stats.json',JSON.stringify({launches:[
    {gameId:'fixture-one',ts:Date.UTC(2026,0,1),sessionId:'PRIVATE_EVENT_FIXTURE'},
    {gameId:'fixture-one',ts:Date.UTC(2026,0,1,1)},
    {gameId:'fixture-two',ts:Date.UTC(2026,0,2)},
    {gameId:'deleted-game',ts:Date.UTC(2026,0,1)}
  ]}));
  await write('catalog/image-sources.json',JSON.stringify({approved:{'fixture-one':{license:'fixture'}}}));
  await write('catalog/metadata-proposals.json','historical optional file');
  await write('catalog/activity.json','PRIVATE_ACTIVITY_FIXTURE');
  await write('catalog/admin-token','PRIVATE_TOKEN_FIXTURE');
  await write('games/roms/nested/one.gen',Buffer.alloc(2*1024*1024,1));
  await write('games/roms/nested/two.gen','second image');
  await write('games/roms/unreferenced.gen','unreferenced');
  await write('games/bios/test.bin','synthetic BIOS, not firmware');
  await write('public/covers/library/a b.png','fixture cover');
  await write('public/screenshots/library/example.png','fixture screenshot');
  return catalog;
}
