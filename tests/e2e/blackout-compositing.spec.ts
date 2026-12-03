import { test, expect, type Page } from '@playwright/test';
import {
  analyzePlayerScreenshot,
  getE2EBundle,
  renderMockPlayerPage,
} from './fixtures';

async function mountMockPage(page: Page, bodyHtml: string): Promise<void> {
  const bundle = await getE2EBundle();
  await page.setContent(renderMockPlayerPage(bodyHtml), { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ content: bundle });
}

test.describe('Real-browser CSS stacking, blackout curtain, & idle prompt compositing', () => {
  test('Manual Mode: solid black curtain obscures ad clutter while Skip button is clickable at elementFromPoint', async ({ page }) => {
    await mountMockPage(
      page,
      `
      <div id="movie_player" class="html5-video-player ad-showing">
        <video></video>
        <div class="ytp-ad-module">
          <div class="ytp-ad-clutter-banner">Bright White Advertiser Banner</div>
          <div class="ytp-ad-player-overlay-layout">
            <div class="ytp-ad-badge__text--clean-player">1 of 2</div>
            <div class="ytp-ad-player-overlay-layout__skip-or-preview-container">
              <div class="ytp-skip-ad">
                <button class="ytp-skip-ad-button" id="skip-btn"><span>Skip</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
      `,
    );

    const metrics = await page.evaluate(() => {
      const api = (window as unknown as { __skiE2E: typeof import('./harness-entry') }).__skiE2E;
      const { adEffects, detector } = api as unknown as {
        adEffects: typeof import('../../src/content/adEffects');
        detector: typeof import('../../src/content/detector');
      };

      const player = document.getElementById('movie_player')!;
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: true,
      });

      const found = detector.findSkipButton();
      const curtain = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_ATTR}="true"]`);
      const footerBadge = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_FOOTER_ATTR}="true"]`);
      const clutter = player.querySelector<HTMLElement>('.ytp-ad-clutter-banner')!;
      const skipBtn = document.getElementById('skip-btn')!;

      const playerRect = player.getBoundingClientRect();
      const skipRect = skipBtn.getBoundingClientRect();
      const footerRect = footerBadge!.getBoundingClientRect();

      const skipHit = document.elementFromPoint(
        skipRect.left + skipRect.width / 2,
        skipRect.top + skipRect.height / 2,
      );

      let clicked = false;
      skipBtn.addEventListener('click', () => {
        clicked = true;
      });
      if (found) {
        detector.clickSkipButton(found);
      }

      return {
        foundId: found?.id ?? null,
        curtainBg: curtain ? getComputedStyle(curtain).backgroundColor : null,
        curtainZIndex: curtain ? getComputedStyle(curtain).zIndex : null,
        clutterOpacity: getComputedStyle(clutter).opacity,
        skipHitInsideButton: Boolean(skipHit && (skipHit === skipBtn || skipBtn.contains(skipHit))),
        skipBox: {
          x: skipRect.left - playerRect.left,
          y: skipRect.top - playerRect.top,
          width: skipRect.width,
          height: skipRect.height,
        },
        avatarBox: {
          x: footerRect.left - playerRect.left,
          y: footerRect.top - playerRect.top,
          width: footerRect.width,
          height: footerRect.height,
        },
        clicked,
      };
    });

    const png = await page.locator('#movie_player').screenshot();
    const pixels = analyzePlayerScreenshot(png, [metrics.skipBox, metrics.avatarBox]);

    expect(metrics.foundId).toBe('skip-btn');
    expect(metrics.curtainBg).toBe('rgb(0, 0, 0)');
    expect(metrics.curtainZIndex).toBe('2147483645');
    expect(metrics.clutterOpacity).toBe('0');
    expect(metrics.skipHitInsideButton).toBe(true);
    expect(metrics.clicked).toBe(true);
    expect(pixels.leakedOutsideCount).toBe(0);
    expect(pixels.boxCounts[0]).toBeGreaterThan(50);
    expect(pixels.boxCounts[1]).toBeGreaterThan(50);
  });

  test('Manual Mode consecutive Ad 1 -> post-ad .ytp-ad-action-interstitial white card stays blacked out with Skip elevated', async ({ page }) => {
    await mountMockPage(
      page,
      `
      <div id="movie_player" class="html5-video-player ad-showing">
        <video></video>
        <div class="ytp-ad-module">
          <div class="ytp-ad-badge__text--clean-player">1 of 2</div>
          <div class="ytp-ad-player-overlay-layout">
            <div class="ytp-skip-ad">
              <button class="ytp-skip-ad-button" id="skip-ad-1">Skip</button>
            </div>
          </div>
        </div>
      </div>
      `,
    );

    const result = await page.evaluate(() => {
      const { adEffects, detector } = (window as unknown as {
        __skiE2E: {
          adEffects: typeof import('../../src/content/adEffects');
          detector: typeof import('../../src/content/detector');
        };
      }).__skiE2E;

      const player = document.getElementById('movie_player')!;
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: true,
      });

      // Transition from Ad 1 to post-ad white action-interstitial card (ad-showing removed)
      player.classList.remove('ad-showing');
      const moduleEl = player.querySelector('.ytp-ad-module')!;
      moduleEl.innerHTML = `
        <div class="ytp-ad-player-overlay"></div>
        <div class="ytp-ad-action-interstitial">
          <div class="ytp-ad-action-interstitial-background-container"></div>
          <div class="ytp-ad-action-interstitial-card" id="interstitial-card">Visit advertiser.example</div>
          <div class="ytp-ad-action-interstitial-skip-slot">
            <button class="ytp-skip-ad-button" id="skip-interstitial">Skip</button>
          </div>
        </div>
      `;

      const adStillDetected = detector.isAdShowing(player);
      adEffects.syncAdEffects(player, adStillDetected, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: true,
      });

      const curtain = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_ATTR}="true"]`);
      const footerBadge = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_FOOTER_ATTR}="true"]`);
      const interstitial = document.querySelector<HTMLElement>('.ytp-ad-action-interstitial')!;
      const card = document.getElementById('interstitial-card')!;
      const skipBtn = document.getElementById('skip-interstitial')!;

      const playerRect = player.getBoundingClientRect();
      const skipRect = skipBtn.getBoundingClientRect();
      const footerRect = footerBadge!.getBoundingClientRect();
      const skipHit = document.elementFromPoint(
        skipRect.left + skipRect.width / 2,
        skipRect.top + skipRect.height / 2,
      );

      return {
        adStillDetected,
        curtainBg: curtain ? getComputedStyle(curtain).backgroundColor : null,
        interstitialBg: getComputedStyle(interstitial).backgroundColor,
        cardOpacity: getComputedStyle(card).opacity,
        skipHitIsButton: Boolean(skipHit && (skipHit === skipBtn || skipBtn.contains(skipHit))),
        skipBox: {
          x: skipRect.left - playerRect.left,
          y: skipRect.top - playerRect.top,
          width: skipRect.width,
          height: skipRect.height,
        },
        avatarBox: {
          x: footerRect.left - playerRect.left,
          y: footerRect.top - playerRect.top,
          width: footerRect.width,
          height: footerRect.height,
        },
      };
    });

    const png = await page.locator('#movie_player').screenshot();
    const pixels = analyzePlayerScreenshot(png, [result.skipBox, result.avatarBox]);

    expect(result.adStillDetected).toBe(true);
    expect(result.curtainBg).toBe('rgb(0, 0, 0)');
    expect(result.interstitialBg).toBe('rgba(0, 0, 0, 0)');
    expect(result.cardOpacity).toBe('0');
    expect(result.skipHitIsButton).toBe(true);
    expect(pixels.leakedOutsideCount).toBe(0);
    expect(pixels.boxCounts[0]).toBeGreaterThan(50);
    expect(pixels.boxCounts[1]).toBeGreaterThan(50);
  });

  test('Auto-Skip Mode keeps curtain solid black over all ad UI (no Skip button leakage) and respects custom dimOpacity', async ({ page }) => {
    await mountMockPage(
      page,
      `
      <div id="movie_player" class="html5-video-player ad-showing">
        <video></video>
        <div class="ytp-ad-module">
          <div class="ytp-ad-clutter-banner">Bright White Advertiser Banner</div>
          <div class="ytp-ad-player-overlay-layout">
            <div class="ytp-skip-ad">
              <button class="ytp-skip-ad-button" id="skip-btn">Skip</button>
            </div>
          </div>
        </div>
      </div>
      `,
    );

    const opaqueResult = await page.evaluate(() => {
      const { adEffects } = (window as unknown as {
        __skiE2E: {
          adEffects: typeof import('../../src/content/adEffects');
        };
      }).__skiE2E;

      const player = document.getElementById('movie_player')!;
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: false,
      });

      const curtain = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_ATTR}="true"]`);
      const footerBadge = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_FOOTER_ATTR}="true"]`)!;
      const playerRect = player.getBoundingClientRect();
      const footerRect = footerBadge.getBoundingClientRect();
      return {
        manualAttr: player.hasAttribute(adEffects.MANUAL_DIM_ATTR),
        curtainBg: curtain ? getComputedStyle(curtain).backgroundColor : null,
        avatarBox: {
          x: footerRect.left - playerRect.left,
          y: footerRect.top - playerRect.top,
          width: footerRect.width,
          height: footerRect.height,
        },
      };
    });

    const fullBlackPng = await page.locator('#movie_player').screenshot();
    const fullBlackPixels = analyzePlayerScreenshot(fullBlackPng, opaqueResult.avatarBox);

    expect(opaqueResult.manualAttr).toBe(false);
    expect(opaqueResult.curtainBg).toBe('rgb(0, 0, 0)');
    expect(fullBlackPixels.leakedOutsideCount).toBe(0);
    expect(fullBlackPixels.nonBlackInsideBoxCount).toBeGreaterThan(50);

    // Now lower dimOpacity to 50% and confirm curtain alpha updates live in real browser styles
    const halfBg = await page.evaluate(() => {
      const { adEffects } = (window as unknown as {
        __skiE2E: {
          adEffects: typeof import('../../src/content/adEffects');
        };
      }).__skiE2E;

      const player = document.getElementById('movie_player')!;
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 50,
        revealSkipButton: false,
      });

      const curtain = player.querySelector<HTMLElement>(`[${adEffects.CURTAIN_ATTR}="true"]`);
      return curtain ? getComputedStyle(curtain).backgroundColor : null;
    });

    expect(halfBg).toBe('rgba(0, 0, 0, 0.5)');
  });

  test('Idle prompt auto-dismiss clicks "Continue watching?" Yes button but ignores destructive dialogs', async ({ page }) => {
    await mountMockPage(
      page,
      `
      <div id="movie_player" class="html5-video-player">
        <video></video>
      </div>
      <ytd-popup-container>
        <yt-confirm-dialog-renderer id="idle-dialog">
          <div id="main-message">Video paused. Continue watching?</div>
          <div id="confirm-button"><button id="idle-yes">Yes</button></div>
        </yt-confirm-dialog-renderer>
        <yt-confirm-dialog-renderer id="delete-dialog">
          <div id="main-message">Delete this playlist permanently?</div>
          <div id="confirm-button"><button id="delete-yes">Delete</button></div>
        </yt-confirm-dialog-renderer>
      </ytd-popup-container>
      `,
    );

    const outcome = await page.evaluate(() => {
      const { idlePrompt } = (window as unknown as {
        __skiE2E: {
          idlePrompt: typeof import('../../src/content/idlePrompt');
        };
      }).__skiE2E;

      let idleClicked = false;
      let deleteClicked = false;
      document.getElementById('idle-yes')!.addEventListener('click', () => {
        idleClicked = true;
      });
      document.getElementById('delete-yes')!.addEventListener('click', () => {
        deleteClicked = true;
      });

      idlePrompt.startIdlePromptWatcher({ enabled: true });

      // Remove idle dialog and trigger another check to confirm delete dialog is NEVER clicked
      document.getElementById('idle-dialog')!.remove();
      idlePrompt.resetIdlePromptState();
      idlePrompt.startIdlePromptWatcher({ enabled: true });

      return { idleClicked, deleteClicked };
    });

    expect(outcome.idleClicked).toBe(true);
    expect(outcome.deleteClicked).toBe(false);
  });

  test('Top-left circular channel profile + title/channel and bottom-left Ski logo + next playlist item scale responsively across all screen sizes', async ({ page }) => {
    await page.route('https://yt3.ggpht.test/*', async (route) => {
      if (route.request().url().endsWith('/creator.svg')) {
        await route.fulfill({
          status: 200,
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88"><rect width="88" height="88" fill="#00e5ff"/></svg>',
        });
        return;
      }
      await route.fulfill({ status: 404, body: 'not found' });
    });

    await mountMockPage(
      page,
      `
      <div id="movie_player" class="html5-video-player ad-showing">
        <video></video>
      </div>
      <ytd-watch-metadata>
        <h1><yt-formatted-string>Inside the Black Hole Event Horizon</yt-formatted-string></h1>
        <ytd-video-owner-renderer>
          <div id="avatar"><img id="img" src="https://yt3.ggpht.test/creator.svg" /></div>
          <ytd-channel-name><a href="/@Veritasium">Veritasium</a></ytd-channel-name>
        </ytd-video-owner-renderer>
      </ytd-watch-metadata>
      <div id="secondary">
        <ytd-playlist-panel-renderer>
          <ytd-playlist-panel-video-renderer selected>
            <span id="video-title" title="Inside the Black Hole Event Horizon">Inside the Black Hole Event Horizon</span>
          </ytd-playlist-panel-video-renderer>
          <ytd-playlist-panel-video-renderer>
            <span id="video-title" title="Why No One Has Measured The Speed Of Light">Why No One Has Measured The Speed Of Light</span>
          </ytd-playlist-panel-video-renderer>
        </ytd-playlist-panel-renderer>
      </div>
      `,
    );

    await page.evaluate(() => {
      const { adEffects, channel } = (window as unknown as {
        __skiE2E: {
          adEffects: typeof import('../../src/content/adEffects');
          channel: typeof import('../../src/content/channel');
        };
      }).__skiE2E;

      const player = document.getElementById('movie_player')!;
      const info = channel.extractActiveChannel();
      const videoTitle = channel.extractActiveVideoTitle();
      const nextPlaylistTitle = channel.extractNextPlaylistTitle();
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: false,
        channelAvatarUrl: info?.avatarUrl ?? null,
        channelName: info?.name ?? null,
        videoTitle,
        nextPlaylistTitle,
      });
    });

    const avatarImg = page.locator('[data-ski-curtain-img="true"]');
    const titleLocator = page.locator('[data-ski-curtain-title="true"]');
    const channelLocator = page.locator('[data-ski-curtain-channel="true"]');
    const nextTitleLocator = page.locator('[data-ski-curtain-next-title="true"]');
    await expect(page.locator('[data-ski-curtain-avatar="true"]')).toHaveAttribute(
      'data-ski-avatar-source',
      'channel',
    );
    await expect(avatarImg).toBeVisible();
    await expect(titleLocator).toHaveText('Inside the Black Hole Event Horizon');
    await expect(channelLocator).toHaveText('Veritasium');
    await expect(nextTitleLocator).toHaveText('Why No One Has Measured The Speed Of Light');

    const responsiveCheck = await page.evaluate(() => {
      const player = document.getElementById('movie_player') as HTMLElement;
      const brand = player.querySelector<HTMLElement>('[data-ski-curtain-brand="true"]')!;
      const badge = player.querySelector<HTMLElement>('[data-ski-curtain-avatar="true"]')!;
      const footer = player.querySelector<HTMLElement>('[data-ski-curtain-footer="true"]')!;
      const logo = player.querySelector<HTMLElement>('[data-ski-curtain-logo="true"]')!;

      const measureAt = (w: number, h: number) => {
        player.style.width = `${w}px`;
        player.style.height = `${h}px`;
        const pRect = player.getBoundingClientRect();
        const bRect = badge.getBoundingClientRect();
        const lRect = logo.getBoundingClientRect();
        const brandRect = brand.getBoundingClientRect();
        const footerRect = footer.getBoundingClientRect();
        return {
          playerWidth: w,
          playerHeight: h,
          avatarSize: Math.round(bRect.width),
          avatarHeight: Math.round(bRect.height),
          avatarRadius: getComputedStyle(badge).borderRadius,
          logoSize: Math.round(lRect.width),
          logoHeight: Math.round(lRect.height),
          logoRadius: getComputedStyle(logo).borderRadius,
          brandRight: Math.round(brandRect.right - pRect.left),
          brandBottom: Math.round(brandRect.bottom - pRect.top),
          footerTop: Math.round(footerRect.top - pRect.top),
          footerRight: Math.round(footerRect.right - pRect.left),
          noVerticalOverlap: brandRect.bottom < footerRect.top,
          fitsWidth: brandRect.right <= pRect.right && footerRect.right <= pRect.right - 108,
        };
      };

      const tiny = measureAt(240, 135);
      const compact = measureAt(320, 180);
      const shorts = measureAt(380, 680);
      const desktop = measureAt(960, 540);
      const theater = measureAt(1280, 720);

      // Restore default size for pixel compositing verification
      measureAt(960, 540);
      return { tiny, compact, shorts, desktop, theater };
    });

    for (const m of [
      responsiveCheck.tiny,
      responsiveCheck.compact,
      responsiveCheck.shorts,
      responsiveCheck.desktop,
      responsiveCheck.theater,
    ]) {
      expect(m.avatarSize).toBe(m.avatarHeight);
      expect(m.avatarRadius).toBe('50%');
      expect(m.logoSize).toBe(m.logoHeight);
      expect(m.logoRadius).toBe('50%');
      expect(m.noVerticalOverlap).toBe(true);
      expect(m.fitsWidth).toBe(true);
    }
    expect(responsiveCheck.compact.avatarSize).toBe(28);
    expect(responsiveCheck.desktop.avatarSize).toBeGreaterThan(responsiveCheck.compact.avatarSize);
    expect(responsiveCheck.theater.avatarSize).toBeGreaterThan(responsiveCheck.desktop.avatarSize);
    expect(responsiveCheck.desktop.logoSize).toBeGreaterThan(responsiveCheck.compact.logoSize);
    expect(responsiveCheck.theater.logoSize).toBeGreaterThan(responsiveCheck.desktop.logoSize);

    // Switch to a broken creator image URL -> top-left gracefully falls back to monogram "V" (keeping title & channel),
    // while bottom-left stays strictly Ski logo + next playlist item with 0 leaked pixels elsewhere.
    await page.evaluate(() => {
      const { adEffects } = (window as unknown as {
        __skiE2E: {
          adEffects: typeof import('../../src/content/adEffects');
        };
      }).__skiE2E;

      const player = document.getElementById('movie_player')!;
      adEffects.syncAdEffects(player, true, {
        enabled: true,
        muteAds: false,
        dimAds: true,
        dimOpacity: 100,
        revealSkipButton: false,
        channelAvatarUrl: 'https://yt3.ggpht.test/broken.png',
        channelName: 'Veritasium',
        videoTitle: 'Inside the Black Hole Event Horizon',
        nextPlaylistTitle: 'Why No One Has Measured The Speed Of Light',
      });
    });

    await expect(page.locator('[data-ski-curtain-avatar="true"]')).toHaveAttribute(
      'data-ski-avatar-source',
      'monogram',
    );
    await expect(avatarImg).toBeHidden();
    await expect(titleLocator).toHaveText('Inside the Black Hole Event Horizon');
    await expect(channelLocator).toHaveText('Veritasium');
    await expect(nextTitleLocator).toHaveText('Why No One Has Measured The Speed Of Light');

    const boxes = await page.evaluate(() => {
      const player = document.getElementById('movie_player')!;
      const brand = player.querySelector<HTMLElement>('[data-ski-curtain-brand="true"]')!;
      const footer = player.querySelector<HTMLElement>('[data-ski-curtain-footer="true"]')!;
      const pRect = player.getBoundingClientRect();
      const bRect = brand.getBoundingClientRect();
      const fRect = footer.getBoundingClientRect();
      return [
        {
          x: bRect.left - pRect.left,
          y: bRect.top - pRect.top,
          width: bRect.width,
          height: bRect.height,
        },
        {
          x: fRect.left - pRect.left,
          y: fRect.top - pRect.top,
          width: fRect.width,
          height: fRect.height,
        },
      ];
    });

    const png = await page.locator('#movie_player').screenshot();
    const pixels = analyzePlayerScreenshot(png, boxes);
    expect(pixels.leakedOutsideCount).toBe(0);
    expect(pixels.boxCounts[0]).toBeGreaterThan(50);
    expect(pixels.boxCounts[1]).toBeGreaterThan(50);
  });
});

