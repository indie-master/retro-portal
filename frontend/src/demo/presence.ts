export {};
document.addEventListener('DOMContentLoaded',()=>{
  const connection=document.querySelector<HTMLElement>('#connection');
  const dot=document.querySelector<HTMLElement>('#statusDot');
  const online=document.querySelector<HTMLElement>('#online');
  const onlineStat=document.querySelector<HTMLElement>('#onlineStat');
  if(connection)connection.textContent='В СЕТИ';
  if(dot)dot.classList.add('live');
  if(online)online.textContent='9';
  if(onlineStat)onlineStat.textContent='9';
});
window.RetroPresence={playing(){},idle(){}};
