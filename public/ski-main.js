// Main-world player bridge helper.
// Runs in YouTube's JavaScript context to access internal player APIs as a fallback.
(function() {
  'use strict';
  var scriptEl = document.currentScript;
  var ds = scriptEl && scriptEl.dataset ? scriptEl.dataset : {};
  var skipEvt = ds.s;
  var muteEvt = ds.m;
  var dimCls = ds.d || '_ytc-dim';
  if (!skipEvt || !muteEvt) return;

  var guardKey = Symbol.for('_ytc_mw_bridge');
  if (Object.prototype.hasOwnProperty.call(window, guardKey)) return;
  try {
    Object.defineProperty(window, guardKey, {
      value: 1,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch {
    return;
  }

  function getPlayer() {
    return (
      document.getElementById('movie_player') ||
      document.getElementById('shorts-player') ||
      document.querySelector('.html5-video-player:not(#inline-preview-player), ytm-player, ytlr-player')
    );
  }

  document.addEventListener(skipEvt, function() {
    try {
      var moviePlayer = getPlayer();
      if (
        moviePlayer &&
        moviePlayer.classList &&
        (moviePlayer.classList.contains('ad-showing') ||
          moviePlayer.classList.contains(dimCls) ||
          /\bad-\w*(?:show|play|active|interrupt)/i.test(moviePlayer.className || ''))
      ) {
        if (typeof moviePlayer.skipAd === 'function') {
          moviePlayer.skipAd();
        }
      }
    } catch {}
  });

  // Sync YouTube's player mute icon state when Auto-Mute toggles audio
  document.addEventListener(muteEvt, function(e) {
    try {
      var moviePlayer = getPlayer();
      if (!moviePlayer || !e || !e.detail) return;
      if (e.detail.muted && typeof moviePlayer.mute === 'function') {
        moviePlayer.mute();
      } else if (!e.detail.muted && typeof moviePlayer.unMute === 'function') {
        moviePlayer.unMute();
      }
    } catch {}
  });
})();
