/**
 * Unit tests for Auto-Dismiss "Video paused. Continue watching?" idle prompt watcher.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  startIdlePromptWatcher,
  stopIdlePromptWatcher,
  tryDismissContinueWatchingPrompt,
  resetIdlePromptState,
} from '../../src/content/idlePrompt';

describe('idlePrompt', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetIdlePromptState();
    vi.useFakeTimers();
  });

  afterEach(() => {
    stopIdlePromptWatcher();
    resetIdlePromptState();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clicks Yes on visible "Video paused. Continue watching?" dialog and resumes playback', () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    player.className = 'html5-video-player';
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: true, configurable: true });
    const playSpy = vi.fn().mockResolvedValue(undefined);
    video.play = playSpy;
    player.appendChild(video);
    document.body.appendChild(player);

    const dialog = document.createElement('yt-confirm-dialog-renderer');
    dialog.style.display = 'block';
    dialog.innerHTML = `
      <div id="main-message">Video paused. Continue watching?</div>
      <div id="confirm-button"><button type="button">Yes</button></div>
    `;
    document.body.appendChild(dialog);

    const btn = dialog.querySelector('button')!;
    const clickSpy = vi.fn();
    btn.addEventListener('click', clickSpy);

    startIdlePromptWatcher({ enabled: true });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Enforces 1500ms cooldown against double-clicks
    expect(tryDismissContinueWatchingPrompt()).toBe(false);
    vi.advanceTimersByTime(1600);
    expect(tryDismissContinueWatchingPrompt()).toBe(true);
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('never clicks unrelated destructive confirmation dialogs', () => {
    const dialog = document.createElement('yt-confirm-dialog-renderer');
    dialog.style.display = 'block';
    dialog.innerHTML = `
      <div id="main-message">Delete this playlist permanently?</div>
      <div id="confirm-button"><button type="button">Delete</button></div>
    `;
    document.body.appendChild(dialog);

    const btn = dialog.querySelector('button')!;
    const clickSpy = vi.fn();
    btn.addEventListener('click', clickSpy);

    startIdlePromptWatcher({ enabled: true });
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('ignores closed dialogs nested inside aria-hidden tp-yt-paper-dialog wrappers', () => {
    document.body.innerHTML = `
      <tp-yt-paper-dialog aria-hidden="true">
        <yt-confirm-dialog-renderer style="display:block">
          <div id="main-message">Video paused. Continue watching?</div>
          <div id="cancel-button"><button aria-label="Continue">No</button></div>
          <div id="confirm-button"><button type="button">Yes</button></div>
        </yt-confirm-dialog-renderer>
      </tp-yt-paper-dialog>
    `;

    const yesClick = vi.fn();
    document.querySelector('#confirm-button button')!.addEventListener('click', yesClick);
    startIdlePromptWatcher({ enabled: true });
    expect(yesClick).not.toHaveBeenCalled();

    // Opening the wrapper dialog lets Yes be clicked while Cancel is ignored
    document.querySelector('tp-yt-paper-dialog')!.removeAttribute('aria-hidden');
    expect(tryDismissContinueWatchingPrompt()).toBe(true);
    expect(yesClick).toHaveBeenCalledTimes(1);
  });

  it('does nothing when disabled', () => {
    const dialog = document.createElement('yt-confirm-dialog-renderer');
    dialog.style.display = 'block';
    dialog.innerHTML = `
      <div id="main-message">Video paused. Continue watching?</div>
      <div id="confirm-button"><button type="button">Yes</button></div>
    `;
    document.body.appendChild(dialog);

    const btn = dialog.querySelector('button')!;
    const clickSpy = vi.fn();
    btn.addEventListener('click', clickSpy);

    startIdlePromptWatcher({ enabled: false });
    expect(clickSpy).not.toHaveBeenCalled();
  });
});

