/* Apply Retro Portal's touch detection and replace the 4.2.3 iOS audio prompt. */
(() => {
  const bindListeners = EmulatorJS.prototype.bindListeners;
  EmulatorJS.prototype.bindListeners = function bindMobileListeners() {
    // This adapter is loaded only after the portal detects touch. 4.2.3 can
    // overlook a coarse pointer when PointerEvent and maxTouchPoints exist.
    this.hasTouchScreen = true;
    this.config.defaultOptions = { 'virtual-gamepad': 'enabled', ...this.config.defaultOptions };
    return bindListeners.call(this);
  };

  // EmulatorJS 4.2.3's compiled RetroArch helper assigns the promise from
  // navigator.wakeLock.request("screen") inside a synchronous try/catch.
  // A denied permission rejects asynchronously and otherwise escapes as a
  // page error. Patch only that known request in the in-memory core glue,
  // before EJS loads its script. Do not change the pinned archives, browser
  // prototypes, permission policy, or any unrelated rejection.
  const initGameCore = EmulatorJS.prototype.initGameCore;
  EmulatorJS.prototype.initGameCore = function initMobileGameCore(js, wasm, thread) {
    const source = typeof js === 'string' ? js : new TextDecoder('utf-8', { fatal: true }).decode(js);
    if (!source.includes('PlatformEmscriptenDoSetWakeLock')) {
      return initGameCore.call(this, js, wasm, thread);
    }
    const request = /\b([A-Za-z_$][\w$]*)\.sentinelPromise\s*=\s*(navigator\.wakeLock\.request\(\s*(["'])screen\3\s*\))/g;
    const matches = [...source.matchAll(request)];
    if (matches.length !== 1) {
      // Unknown or absent glue: do not rewrite a different implementation.
      // Real browser checks still require zero unhandled rejections.
      if (matches.length > 1 || source.includes('navigator.wakeLock.request')) {
        console.warn('Unrecognized RetroArch Wake Lock glue; no compatibility patch applied.');
      }
      return initGameCore.call(this, js, wasm, thread);
    }
    const patched = source.replace(request, (_, owner, call) =>
      owner + '.sentinelPromise=(()=>{const pending=' + call +
      '.catch(error=>{if(error?.name!=="NotAllowedError")throw error;' +
      'if(' + owner + '.sentinelPromise===pending)' + owner + '.sentinelPromise=null;' +
      'console.info("Retro Portal: screen Wake Lock denied; continuing without it.");return null;});return pending;})()');
    return initGameCore.call(this, patched, wasm, thread);
  };

  EmulatorJS.prototype.checkStarted = function checkMobileAudio() {
    const audio = this.Module.AL?.currentCtx?.audioCtx;
    if (!audio || !['suspended', 'interrupted'].includes(audio.state)) return;
    if (this.elements.parent.querySelector('.player-audio-prompt')) return;

    const prompt = document.createElement('div');
    prompt.className = 'player-audio-prompt';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Продолжить игру';
    const message = document.createElement('span');
    message.setAttribute('role', 'status');
    prompt.append(button, message);
    // The pinned core tries to resume audio on document touchstart without
    // handling rejection. Keep prompt gestures here for the explicit resume.
    for (const event of ['touchstart', 'mousedown', 'keydown']) {
      prompt.addEventListener(event, gesture => gesture.stopPropagation());
    }
    this.elements.parent.appendChild(prompt);

    const close = () => {
      prompt.remove();
      audio.removeEventListener('statechange', onStateChange);
      window.removeEventListener('pagehide', close);
    };
    const onStateChange = () => {
      if (audio.state === 'running' || audio.state === 'closed') close();
    };
    audio.addEventListener('statechange', onStateChange);
    window.addEventListener('pagehide', close, { once: true });
    this.on('exit', close);
    const resume = async () => {
      try {
        await audio.resume();
        onStateChange();
        if (prompt.isConnected) message.textContent = 'Коснитесь кнопки ещё раз, чтобы включить звук.';
      } catch {
        message.textContent = 'Не удалось включить звук. Попробуйте ещё раз.';
      }
    };
    button.addEventListener('click', resume);
    button.addEventListener('touchend', event => {
      // WebKit can require resuming Web Audio directly within the touch gesture.
      event.preventDefault();
      resume();
    });
    onStateChange();
  };
})();
