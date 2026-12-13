(() => {
  const mediaPrototypes = new WeakSet();

  function installMediaPlaybackFallback(frameWindow) {
    if (!frameWindow?.HTMLMediaElement || !frameWindow.HTMLAudioElement) return;
    const prototype = frameWindow.HTMLMediaElement.prototype;
    if (mediaPrototypes.has(prototype)) return;
    const nativePlay = prototype.play;
    if (typeof nativePlay !== 'function') return;

    mediaPrototypes.add(prototype);
    let audioContext;
    prototype.play = function (...args) {
      if (!(this instanceof frameWindow.HTMLAudioElement)) {
        return nativePlay.apply(this, args);
      }

      const AudioContext = frameWindow.AudioContext || frameWindow.webkitAudioContext;
      if (!AudioContext) return nativePlay.apply(this, args);

      let context;
      let unlocked;
      try {
        audioContext ||= new AudioContext();
        context = audioContext;
        unlocked = context.resume();
        unlocked.catch(error => console.warn('[ScrambleFrame] Could not unlock audio:', error));
      } catch (error) {
        console.warn('[ScrambleFrame] Could not initialize audio playback:', error);
        return nativePlay.apply(this, args);
      }

      let playback;
      try {
        playback = nativePlay.apply(this, args);
      } catch (error) {
        playback = Promise.reject(error);
      }

      return Promise.resolve(playback).catch(error => {
        if (!['NotAllowedError', 'NotSupportedError'].includes(error?.name)) throw error;
        const url = this.currentSrc || this.src;
        if (!url) throw error;
        return Promise.resolve(unlocked)
          .then(() => frameWindow.fetch(url))
          .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status} loading audio`);
            return response.arrayBuffer();
          })
          .then(buffer => context.decodeAudioData(buffer))
          .then(buffer => {
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(context.destination);
            source.addEventListener('ended', () => {
              this.dispatchEvent(new frameWindow.Event('ended'));
            }, { once: true });
            source.start();
            this.dispatchEvent(new frameWindow.Event('play'));
          });
      });
    };
  }

  function create({
    className = '',
    title = '',
    allow = 'autoplay; encrypted-media; fullscreen',
    scrambled = true
  } = {}) {
    const frame = document.createElement('iframe');
    frame.title = title;
    frame.allow = allow;
    frame.tabIndex = 0;
    if (!scrambled) {
      frame.className = className;
      return { host: frame, frame };
    }

    const host = document.createElement('div');
    host.className = className;
    host.style.pointerEvents = 'auto';
    const shadow = host.attachShadow({ mode: 'closed' });
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#fff;pointer-events:auto;touch-action:auto';
    shadow.appendChild(frame);

    return { host, frame };
  }

  function bindToSuperJet(controller, frame) {
    if (frame?.tagName !== 'IFRAME') {
      throw new TypeError('SuperJet must be bound to the embedded iframe element');
    }
    if (typeof controller?.createFrame !== 'function') {
      throw new TypeError('SuperJet controller does not support frame creation');
    }
    return controller.createFrame(frame);
  }

  window.ScrambleFrame = Object.freeze({
    bindToSuperJet,
    create,
    installMediaPlaybackFallback
  });
})();
