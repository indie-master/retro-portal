import { requireElement } from "../shared/client";
import { escapeHtml, jsonResponse } from "../shared/client";
import type { Game, Activity, Presence } from "../../../shared/legacy-api";
export {};
const content=requireElement<HTMLElement>('#libraryContent');
const filters=requireElement<HTMLElement>('#filters');
const catalogCount=requireElement<HTMLElement>('#catalogCount');
const availableCount=requireElement<HTMLElement>('#availableCount');
const onlineStat=requireElement<HTMLElement>('#onlineStat');
const search=requireElement<HTMLInputElement>('#search');
const activityList=requireElement<HTMLElement>('#activityList');
const activitySummary=requireElement<HTMLElement>('#activitySummary');
const activityMode=requireElement<HTMLElement>('#activityMode');
let games: Game[]=[];
let activeFilter='Все';
let query='';
let presenceByGame: Record<string,number>={};
let lastActivity: Activity | null=null;
const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});

function systemsAlphabetical(){return[...new Set(games.filter(g=>!g.demo).map(g=>g.system).filter(Boolean))].sort(collator.compare)}
function byTitle(a: Game,b: Game){return collator.compare(a.title||'',b.title||'')}
function isMultiplayer(game: Game){const tags=Array.isArray(game.tags)?game.tags:[];return tags.includes('multiplayer')||/2|3|4|multi|дв|чет/i.test(game.players||'')}
function matchesQuery(game: Game){if(!query)return true;return[game.title,game.system,game.description,game.history,game.year,...(game.tags||[])].join(' ').toLowerCase().includes(query.toLowerCase())}
function filteredGames(){let result=games.filter(matchesQuery);if(activeFilter==='Избранное')result=result.filter(g=>g.featured&&!g.demo);else if(activeFilter==='Demo')result=result.filter(g=>g.demo);else if(activeFilter==='На двоих')result=result.filter(isMultiplayer);else if(activeFilter!=='Все')result=result.filter(g=>g.system===activeFilter&&!g.demo);return result.sort(byTitle)}
function tagLabel(tag: string){const labels: Record<string,string>={multiplayer:'на двоих',homebrew:'homebrew',racing:'гонки',fighting:'файтинг',platformer:'платформер',action:'экшен',arcade:'аркада',horror:'хоррор',strategy:'стратегия'};return labels[tag]||tag}
function viewerCount(id: string){const count=Number(Object.prototype.hasOwnProperty.call(presenceByGame,id)?presenceByGame[id]:0);return Number.isSafeInteger(count)&&count>0?count:0}
function gameCard(game: Game){const viewers=viewerCount(game.id);const preview=Array.isArray(game.screenshots)&&game.screenshots[0]?game.screenshots[0]:'';const tags=(game.tags||[]).filter(tag=>tag!=='homebrew').slice(0,2).map(tag=>`<span>${escapeHtml(tagLabel(tag))}</span>`).join('');const cover=game.cover?`<img src="${escapeHtml(game.cover)}" alt="Обложка ${escapeHtml(game.title)}" loading="lazy">`:'';const desc=game.description?`<span class="card-story">${escapeHtml(game.description.slice(0,120))}${game.description.length>120?'…':''}</span>`:'';return`<article class="game-card ready ${game.demo?'demo-card':''}" data-game-id="${escapeHtml(game.id)}"><div class="cover-wrap"><div class="cover-art">${cover}</div>${preview?`<div class="cover-preview"><img src="${escapeHtml(preview)}" alt="Скриншот ${escapeHtml(game.title)}" loading="lazy"></div>`:''}<div class="cover-shade"></div><span class="platform-badge">${game.demo?'DEMO':escapeHtml(game.system)}</span>${viewers?`<span class="playing-badge">● ${viewers} играет</span>`:''}</div><div class="game-card-body"><h4>${escapeHtml(game.title)}</h4><p>${escapeHtml(game.year||'')}${game.players?` · ${escapeHtml(game.players)}`:''}</p>${desc}${tags?`<div class="tags">${tags}</div>`:''}<div class="card-action"><a class="play-button" href="/game.html?id=${encodeURIComponent(game.id)}">▶ ИГРАТЬ</a></div></div></article>`}
function shelf(title: string,list: Game[],id=''){if(!list.length)return'';const demo=id==='demo';return`<section class="game-shelf" ${id?`id="${id}"`:''}><div class="shelf-heading"><div><p>${demo?'DEMO / HOMEBREW':'КОЛЛЕКЦИЯ'}</p><h3>${escapeHtml(title)}</h3></div>${demo?'<span>Можно запустить прямо сейчас.</span>':''}</div><div class="game-grid">${[...list].sort(byTitle).map(gameCard).join('')}</div></section>`}
function render(){if(!games.length){content.innerHTML='<div class="loading-card">На сервере пока нет готовых к запуску игр. Можно открыть «Свой ROM» и запустить локальный файл.</div>';return}if(activeFilter==='Все'&&!query){const chunks=[];const featured=games.filter(g=>g.featured&&!g.demo).sort(byTitle);if(featured.length)chunks.push(shelf('Избранное',featured));for(const system of systemsAlphabetical()){const list=games.filter(g=>g.system===system&&!g.demo);if(list.length)chunks.push(shelf(system,list))}const demos=games.filter(g=>g.demo).sort(byTitle);if(demos.length)chunks.push(shelf('Попробовать прямо сейчас',demos,'demo'));content.innerHTML=chunks.join('');return}const visible=filteredGames();content.innerHTML=visible.length?shelf(activeFilter,visible):'<div class="loading-card">Ничего не найдено.</div>'}
function renderFilters(){const values=['Все'];if(games.some(g=>g.featured&&!g.demo))values.push('Избранное');values.push(...systemsAlphabetical());if(games.some(g=>g.demo))values.push('Demo');if(games.some(isMultiplayer))values.push('На двоих');if(!values.includes(activeFilter))activeFilter='Все';filters.innerHTML=values.map(value=>`<button class="filter ${value===activeFilter?'active':''}" data-filter="${escapeHtml(value)}">${escapeHtml(value)}</button>`).join('');filters.querySelectorAll<HTMLButtonElement>('button').forEach(button=>button.addEventListener('click',()=>{activeFilter=button.dataset.filter||'Все';renderFilters();render()}))}
async function loadLibrary(){try{const response=await fetch('/api/games',{cache:'no-store'});if(!response.ok)throw new Error(`HTTP ${response.status}`);const data=await jsonResponse<{games:Game[]}>(response);games=(data.games||[]).filter(game=>game.playable!==false);catalogCount.textContent=String(games.length);availableCount.textContent=String(games.length);renderFilters();render();renderActivity(lastActivity)}catch(error){console.error(error);content.innerHTML='<div class="loading-card error">Не удалось загрузить библиотеку.</div>'}}
function activityItem(item: {id:string;title:string;system:string;cover?:string;players?:number;launches?:number},kind: 'current'|'popular'){const game=games.find(g=>g.id===item.id);const cover=item.cover||game?.cover||'';const metric=kind==='current'?`${item.players} ${item.players===1?'игрок':'игрока'}`:`${item.launches} запусков за 7 дней`;return`<a class="activity-game" href="/game.html?id=${encodeURIComponent(item.id)}">${cover?`<img src="${escapeHtml(cover)}" alt="" loading="lazy">`:`<span class="activity-fallback">${escapeHtml((item.title||'?').slice(0,1))}</span>`}<div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.system||'')}</small></div><em>${escapeHtml(metric)}</em></a>`}
function renderActivity(activity: Activity | null){if(!activityList)return;if(!activity){activityList.innerHTML='<div class="loading-card">Собираем активность…</div>';return}lastActivity=activity;activityMode.textContent=(activity as Omit<Activity,"real"> & {real:boolean}).real===false?'ПРИМЕР':'LIVE';activitySummary.textContent=activity.online?`${activity.online} игроков онлайн`:'Сейчас тихо — можно быть первым';const current=Array.isArray(activity.current)?activity.current:[];const popular=Array.isArray(activity.popular7d)?activity.popular7d:[];if(current.length){activityList.innerHTML=`<div class="activity-group"><h3>Прямо сейчас</h3>${current.map(x=>activityItem(x,'current')).join('')}</div>${popular.length?`<div class="activity-group"><h3>Популярно за 7 дней</h3>${popular.map(x=>activityItem(x,'popular')).join('')}</div>`:''}`;return}if(popular.length){activityList.innerHTML=`<div class="activity-group"><h3>Популярно за 7 дней</h3>${popular.map(x=>activityItem(x,'popular')).join('')}</div>`;return}activityList.innerHTML='<div class="activity-empty"><strong>Пока здесь тихо.</strong><span>После первых запусков появятся активные игры и недельный рейтинг.</span></div>'}
// Presence changes are not catalog changes. Keep cards, images and focused
// controls mounted, including duplicate cards in the featured shelf.
function updatePlayingBadges(){
  for(const card of content.querySelectorAll<HTMLElement>('article.game-card[data-game-id]')){
    const count=viewerCount(card.dataset.gameId||'');
    let badge=card.querySelector('.playing-badge');
    if(!count){badge?.remove();continue}
    if(!badge){
      badge=document.createElement('span');
      badge.className='playing-badge';
      card.querySelector('.cover-wrap')?.appendChild(badge);
    }
    const label=`● ${count} играет`;
    if(badge.textContent!==label)badge.textContent=label;
  }
}
async function loadActivity(){try{const response=await fetch('/api/activity',{cache:'no-store'});if(!response.ok)throw new Error(`HTTP ${response.status}`);const data=await jsonResponse<Activity>(response);if(onlineStat)onlineStat.textContent=String(data.online||0);presenceByGame=data.byGame||presenceByGame;renderActivity(data);updatePlayingBadges()}catch(error){console.warn('Activity unavailable',error);if(activityList)activityList.innerHTML='<div class="activity-empty"><strong>Активность временно недоступна.</strong><span>Игры по-прежнему можно запускать из библиотеки.</span></div>'}}
// Legacy classic-script integration contract used by activity refresh checks.
window.loadActivity=loadActivity;
search?.addEventListener('input',()=>{query=search.value.trim();render()});window.addEventListener('arcade:presence',event=>{presenceByGame=event.detail?.byGame||{};if(onlineStat)onlineStat.textContent=String(event.detail?.online||0);updatePlayingBadges();if(lastActivity){lastActivity={...lastActivity,online:event.detail?.online||0,byGame:presenceByGame};renderActivity(lastActivity)}});document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadActivity()});loadLibrary();loadActivity();setInterval(()=>{if(!document.hidden)loadActivity()},30000);
