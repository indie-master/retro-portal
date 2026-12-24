import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, stableNumericGameId } from '../src/shared/client.ts';
function legacyId(game) {
  const configured = Number(game.gameId);
  if (Number.isSafeInteger(configured) && configured > 0) return configured;
  let hash=2166136261;
  for(const char of String(game.id||game.title||'retro-portal')){hash^=char.codePointAt(0);hash=Math.imul(hash,16777619)}
  return (hash>>>0)||1;
}
test('legacy save IDs remain identical, including missing IDs, Unicode and numeric keys',()=>{
  const cases=[{id:'tank-battle',title:'Tank Battle',gameId:760001},{id:'test',title:'test',gameId:null},{id:'',title:'Тест 🎮',gameId:0},{id:'',title:'',gameId:-1},{id:'psx',title:'PS1',gameId:9007199254740991}];
  for(const game of cases)assert.equal(stableNumericGameId(game),legacyId(game));
});
test('HTML escaping covers attribute and text metacharacters',()=>{
  assert.equal(escapeHtml(`<script>&"'`),'&lt;script&gt;&amp;&quot;&#39;');
  assert.equal(escapeHtml(42),'42');
});
