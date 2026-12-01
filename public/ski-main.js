// Ski Extension — Main-world skip & mute helper
// Runs in YouTube's JavaScript context (not the extension's isolated world)
// to access YouTube's internal player API on desktop, mobile web, Shorts, and TV.
//
// Communication: listens for '__ski_skip' and '__ski_mute' CustomEvents.
(function() {
  'use strict';
  if (window.__skiLoaded) return;
  window.__skiLoaded = true;

  function getPlayer() {
    return (
      document.getElementById('movie_player') ||
      document.getElementById('shorts-player') ||
      document.querySelector('.html5-video-player:not(#inline-preview-player), ytm-player, ytlr-player')
    );
  }

  document.addEventListener('__ski_skip', function() {
    // ── YouTube Player API (main-world only) ──
    // Content script already handles DOM clicks; main-world only needs to
    // invoke YouTube's internal skipAd() API when ad-showing is active,
    // avoiding duplicate DOM .click() calls that can corrupt Ad 1 -> Ad 2 UI state.
    try {
      var moviePlayer = getPlayer();
      if (
        moviePlayer &&
        moviePlayer.classList &&
        (moviePlayer.classList.contains('ad-showing') ||
          moviePlayer.classList.contains('ski-ad-dim') ||
          /\bad-\w*(?:show|play|active|interrupt)/i.test(moviePlayer.className || ''))
      ) {
        if (typeof moviePlayer.skipAd === 'function') {
          moviePlayer.skipAd();
        }
      }
    } catch(e) {}
  });

  // Sync YouTube's player mute icon state when Auto-Mute toggles audio
  document.addEventListener('__ski_mute', function(e) {
    try {
      var moviePlayer = getPlayer();
      if (!moviePlayer || !e || !e.detail) return;
      if (e.detail.muted && typeof moviePlayer.mute === 'function') {
        moviePlayer.mute();
      } else if (!e.detail.muted && typeof moviePlayer.unMute === 'function') {
        moviePlayer.unMute();
      }
    } catch(err) {}
  });
})();
