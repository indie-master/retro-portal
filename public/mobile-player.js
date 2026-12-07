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
