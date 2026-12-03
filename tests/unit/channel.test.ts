/**
 * Unit tests for Creator Allowlist channel extraction across Desktop, Mobile, and Shorts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  extractActiveChannel,
  extractActiveVideoTitle,
  extractNextPlaylistTitle,
  normalizeAvatarUrl,
} from '../../src/content/channel';

describe('extractActiveChannel', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/watch?v=abc123');
  });

  afterEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
  });

  it('extracts canonical @handle, display name, and avatar from Desktop watch page', () => {
    document.body.innerHTML = `
      <ytd-watch-metadata>
        <ytd-video-owner-renderer>
          <div id="avatar"><img id="img" src="https://yt3.ggpht.com/veritasium-avatar=s88" /></div>
          <ytd-channel-name>
            <a href="/@Veritasium">Veritasium</a>
          </ytd-channel-name>
        </ytd-video-owner-renderer>
      </ytd-watch-metadata>
    `;

    const channel = extractActiveChannel();
    expect(channel).toEqual({
      key: '@veritasium',
      name: 'Veritasium',
      avatarUrl: 'https://yt3.ggpht.com/veritasium-avatar=s88',
    });
  });

  it('extracts canonical /channel/UC... ID when handle is absent', () => {
    document.body.innerHTML = `
      <div id="owner">
        <ytd-channel-name>
          <a href="/channel/UC12345abcde">Example Studio</a>
        </ytd-channel-name>
      </div>
    `;

    const channel = extractActiveChannel();
    expect(channel).toEqual({
      key: 'channel/uc12345abcde',
      name: 'Example Studio',
      avatarUrl: null,
    });
  });

  it('extracts channel and avatar from Mobile web ytm-slim-owner-renderer', () => {
    document.body.innerHTML = `
      <ytm-slim-owner-renderer>
        <yt-img-shadow><img src="https://yt3.ggpht.com/mkbhd-mobile=s88" /></yt-img-shadow>
        <a href="https://m.youtube.com/@MKBHD">Marques Brownlee</a>
      </ytm-slim-owner-renderer>
    `;

    const channel = extractActiveChannel();
    expect(channel).toEqual({
      key: '@mkbhd',
      name: 'Marques Brownlee',
      avatarUrl: 'https://yt3.ggpht.com/mkbhd-mobile=s88',
    });
  });

  it('extracts the active Short creator on /shorts and ignores inactive reels', () => {
    window.history.replaceState({}, '', '/shorts/xyz999');
    document.body.innerHTML = `
      <ytd-reel-video-renderer>
        <ytd-reel-player-header-renderer>
          <div id="avatar"><img src="https://yt3.ggpht.com/prev-avatar=s88" /></div>
          <a href="/@PreviousCreator">Previous</a>
        </ytd-reel-player-header-renderer>
      </ytd-reel-video-renderer>
      <ytd-reel-video-renderer is-active>
        <ytd-reel-player-header-renderer>
          <div id="avatar"><img src="https://yt3.ggpht.com/active-shorts=s88" /></div>
          <a href="/@ActiveShortsCreator">Active Creator</a>
        </ytd-reel-player-header-renderer>
      </ytd-reel-video-renderer>
    `;

    const channel = extractActiveChannel();
    expect(channel).toEqual({
      key: '@activeshortscreator',
      name: 'Active Creator',
      avatarUrl: 'https://yt3.ggpht.com/active-shorts=s88',
    });
  });

  it('never picks advertiser links inside .ytp-ad-module or hidden owner blocks', () => {
    document.body.innerHTML = `
      <div class="ytp-ad-module">
        <div id="avatar"><img src="https://yt3.ggpht.com/advertiser-avatar=s88" /></div>
        <ytd-channel-name><a href="/@AdvertiserBrand">Advertiser</a></ytd-channel-name>
      </div>
      <div id="owner" hidden>
        <div id="avatar"><img src="https://yt3.ggpht.com/hidden-avatar=s88" /></div>
        <ytd-channel-name><a href="/@HiddenCreator">Hidden</a></ytd-channel-name>
      </div>
    `;

    expect(extractActiveChannel()).toBeNull();
  });

  it('ignores lazy data:image/gif placeholders and rejects unsafe avatar URLs', () => {
    document.body.innerHTML = `
      <ytd-watch-metadata>
        <ytd-video-owner-renderer>
          <div id="avatar"><img id="img" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /></div>
          <ytd-channel-name><a href="/@LazyCreator">Lazy Creator</a></ytd-channel-name>
        </ytd-video-owner-renderer>
      </ytd-watch-metadata>
    `;

    expect(extractActiveChannel()).toEqual({
      key: '@lazycreator',
      name: 'Lazy Creator',
      avatarUrl: null,
    });
    expect(normalizeAvatarUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeAvatarUrl('//yt3.ggpht.com/proto-relative=s88')).toBe(
      'https://yt3.ggpht.com/proto-relative=s88',
    );
  });

  it('ignores offscreen non-active Shorts reels and preserves Unicode @handles', () => {
    window.history.replaceState({}, '', '/shorts/xyz999');
    document.body.innerHTML = `
      <ytd-reel-video-renderer>
        <ytd-reel-player-header-renderer><a href="/@PreloadedNext">Preloaded</a></ytd-reel-player-header-renderer>
      </ytd-reel-video-renderer>
    `;
    expect(extractActiveChannel()).toBeNull();

    document.body.innerHTML = `
      <ytd-reel-video-renderer is-active>
        <ytd-reel-player-header-renderer><a href="/@MúsicaOficial">Música Oficial</a></ytd-reel-player-header-renderer>
      </ytd-reel-video-renderer>
    `;
    expect(extractActiveChannel()).toEqual({
      key: '@músicaoficial',
      name: 'Música Oficial',
      avatarUrl: null,
    });
  });

  it('extracts active video title from watch metadata or document.title without picking ad titles', () => {
    document.body.innerHTML = `
      <div class="ytp-ad-module"><h1>Sponsored Product Ad Title</h1></div>
      <ytd-watch-metadata>
        <h1><yt-formatted-string>Inside the Black Hole Event Horizon</yt-formatted-string></h1>
      </ytd-watch-metadata>
    `;
    expect(extractActiveVideoTitle()).toBe('Inside the Black Hole Event Horizon');

    document.body.innerHTML = '';
    document.title = '(2) Deep Focus Lo-Fi Beats - YouTube';
    expect(extractActiveVideoTitle()).toBe('Deep Focus Lo-Fi Beats');
    document.title = '';
  });

  it('extracts next video title from active playlist panel and returns null outside playlists or at list end', () => {
    window.history.replaceState({}, '', '/watch?v=vid1&list=PL123');
    document.body.innerHTML = `
      <div id="secondary">
        <ytd-playlist-panel-renderer>
          <ytd-playlist-panel-video-renderer selected>
            <span id="video-title" title="First Video">First Video</span>
          </ytd-playlist-panel-video-renderer>
          <ytd-playlist-panel-video-renderer>
            <span id="video-title" title="Second Video In Queue">Second Video In Queue</span>
          </ytd-playlist-panel-video-renderer>
        </ytd-playlist-panel-renderer>
      </div>
    `;
    expect(extractNextPlaylistTitle()).toBe('Second Video In Queue');

    // Last item in playlist -> null
    const items = document.querySelectorAll('ytd-playlist-panel-video-renderer');
    items[0]!.removeAttribute('selected');
    items[1]!.setAttribute('selected', '');
    expect(extractNextPlaylistTitle()).toBeNull();

    // Non-playlist watch URL ignores hidden/stale playlist DOM
    items[1]!.removeAttribute('selected');
    items[0]!.setAttribute('selected', '');
    window.history.replaceState({}, '', '/watch?v=standalone');
    expect(extractNextPlaylistTitle()).toBeNull();
  });
});

