import {
  isChromeBuiltInAiSupported,
  requestProviderHostPermission,
} from '../../src/shared/aiProvider';
import {
  type AiProviderType,
  clearAiCaches,
  clearAiConfigSecrets,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  hasConnectedAiProvider,
  loadAiConfig,
  saveAiConfig,
  type SkiAiConfig,
} from '../../src/shared/aiStorage';
import { PRESET_CURTAIN_TOPICS } from '../../src/shared/curtainValidator';
import {
  type CurtainIntermissionMode,
  type CurtainTopicMode,
  MAX_CURTAIN_CUSTOM_TOPICS,
  MAX_CURTAIN_TOPIC_PROMPT_LENGTH,
  sanitizeCurtainCustomTopics,
  sanitizeCurtainPresetTopics,
  sanitizeCurtainTopicPrompt,
  saveSettings,
  type SkiSettings,
} from '../../src/shared/settings';

export interface IntermissionController {
  init(): Promise<void>;
  render(settings: SkiSettings): void;
}

export function createIntermissionController(opts: {
  getSettings: () => SkiSettings;
  updateSettings: (partial: Partial<SkiSettings>) => Promise<void>;
  showSaveConfirm: (el: HTMLElement) => void;
}): IntermissionController {
  const curtainModeSelect = document.getElementById('curtain-mode') as HTMLSelectElement;
  const requiresDimBanner = document.getElementById('curtain-requires-dim') as HTMLElement;
  const detailsPanel = document.getElementById('curtain-details-panel') as HTMLElement;
  const topicModeSelect = document.getElementById('curtain-topic-mode') as HTMLSelectElement;
  const topicsPanel = document.getElementById('curtain-topics-panel') as HTMLElement;
  const presetChipsEl = document.getElementById('curtain-preset-chips') as HTMLElement;
  const customTopicInput = document.getElementById('custom-topic-input') as HTMLInputElement;
  const customTopicAddBtn = document.getElementById('custom-topic-add-btn') as HTMLButtonElement;
  const customTopicChipsEl = document.getElementById('custom-topic-chips') as HTMLElement;
  const topicPromptInput = document.getElementById('curtain-topic-prompt') as HTMLTextAreaElement;
  const topicPromptCountEl = document.getElementById('curtain-topic-prompt-count') as HTMLElement;
  const topicPromptSaveBtn = document.getElementById('curtain-topic-prompt-save') as HTMLButtonElement;
  const videoContextCheckbox = document.getElementById('curtain-video-context') as HTMLInputElement;

  const aiProviderDetails = document.getElementById('ai-provider-details') as HTMLDetailsElement;
  const aiProviderBadge = document.getElementById('ai-provider-badge') as HTMLElement;
  const aiProviderSelect = document.getElementById('ai-provider-select') as HTMLSelectElement;
  const aiChromeNote = document.getElementById('ai-chrome-note') as HTMLElement;
  const aiGeminiFields = document.getElementById('ai-gemini-fields') as HTMLElement;
  const aiGeminiKeyInput = document.getElementById('ai-gemini-key') as HTMLInputElement;
  const aiGeminiModelInput = document.getElementById('ai-gemini-model') as HTMLInputElement;
  const aiOpenAiFields = document.getElementById('ai-openai-fields') as HTMLElement;
  const aiOpenAiKeyInput = document.getElementById('ai-openai-key') as HTMLInputElement;
  const aiOpenAiModelInput = document.getElementById('ai-openai-model') as HTMLInputElement;
  const aiSaveTestBtn = document.getElementById('ai-save-test-btn') as HTMLButtonElement;
  const aiRefreshBtn = document.getElementById('ai-refresh-btn') as HTMLButtonElement;
  const aiClearBtn = document.getElementById('ai-clear-btn') as HTMLButtonElement;
  const aiStatusMsg = document.getElementById('ai-status-msg') as HTMLElement;

  let currentAiConfig: SkiAiConfig = {
    provider: 'offline',
    verified: false,
    geminiApiKey: '',
    geminiModel: DEFAULT_GEMINI_MODEL,
    openaiApiKey: '',
    openaiModel: DEFAULT_OPENAI_MODEL,
    cooldownUntil: 0,
    lastError: '',
  };

  function showAiStatus(message: string, isError = false): void {
    aiStatusMsg.textContent = message;
    aiStatusMsg.classList.toggle('is-error', isError);
    aiStatusMsg.hidden = !message;
  }

  function renderPresetChips(settings: SkiSettings): void {
    const selectedSet = new Set(settings.curtainPresetTopics);
    presetChipsEl.replaceChildren();

    for (const topic of PRESET_CURTAIN_TOPICS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = selectedSet.has(topic.id);
      btn.className = `topic-chip${active ? ' is-active' : ''}`;
      btn.textContent = topic.label;
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', async () => {
        const current = opts.getSettings();
        const nextSet = new Set(current.curtainPresetTopics);
        if (nextSet.has(topic.id)) {
          nextSet.delete(topic.id);
        } else {
          nextSet.add(topic.id);
        }
        const nextPresets = sanitizeCurtainPresetTopics([...nextSet]);
        renderPresetChips({ ...current, curtainPresetTopics: nextPresets });
        await opts.updateSettings({ curtainPresetTopics: nextPresets });
        await clearAiCaches();
        if (hasConnectedAiProvider(currentAiConfig)) {
          void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
        }
      });
      presetChipsEl.appendChild(btn);
    }
  }

  function renderCustomChips(settings: SkiSettings): void {
    customTopicChipsEl.replaceChildren();
    for (const topic of settings.curtainCustomTopics) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'topic-chip is-active';
      btn.setAttribute('aria-label', `Remove custom topic ${topic}`);

      const labelSpan = document.createElement('span');
      labelSpan.textContent = topic;
      const removeSpan = document.createElement('span');
      removeSpan.className = 'topic-chip-remove';
      removeSpan.setAttribute('aria-hidden', 'true');
      removeSpan.textContent = '×';

      btn.appendChild(labelSpan);
      btn.appendChild(removeSpan);
      btn.addEventListener('click', async () => {
        const current = opts.getSettings();
        const nextCustom = current.curtainCustomTopics.filter((item) => item !== topic);
        renderCustomChips({ ...current, curtainCustomTopics: nextCustom });
        await opts.updateSettings({ curtainCustomTopics: nextCustom });
        await clearAiCaches();
        if (hasConnectedAiProvider(currentAiConfig)) {
          void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
        }
      });
      customTopicChipsEl.appendChild(btn);
    }
    const atCap = settings.curtainCustomTopics.length >= MAX_CURTAIN_CUSTOM_TOPICS;
    customTopicInput.disabled = atCap;
    customTopicAddBtn.disabled = atCap;
  }

  function updateAiProviderFields(): void {
    const provider = aiProviderSelect.value as AiProviderType;
    aiGeminiFields.hidden = provider !== 'gemini';
    aiOpenAiFields.hidden = provider !== 'openai';

    if (provider === 'chrome') {
      aiChromeNote.hidden = false;
      aiChromeNote.textContent = isChromeBuiltInAiSupported()
        ? 'Chrome Built-in LanguageModel API detected. Runs 100% locally on your device.'
        : 'Chrome Built-in AI (LanguageModel) is unavailable in this browser/profile. On Firefox, Edge, or unsupported systems, choose Gemini API, OpenAI API, or Offline Only.';
    } else {
      aiChromeNote.hidden = true;
      aiChromeNote.textContent = '';
    }

    const connected = hasConnectedAiProvider(currentAiConfig);
    aiRefreshBtn.hidden = !connected || !currentAiConfig.verified;
    aiClearBtn.hidden = !connected && provider === 'offline';

    const statusBadge = (label: string, isConnected: boolean) => {
      aiProviderBadge.textContent = label;
      aiProviderBadge.classList.toggle('is-connected', isConnected);
    };

    if (currentAiConfig.provider === 'chrome') {
      if (currentAiConfig.lastError) {
        statusBadge('Chrome AI Error', false);
      } else if (currentAiConfig.verified) {
        statusBadge('Chrome AI', true);
      } else {
        statusBadge('Chrome AI (Test Needed)', false);
      }
    } else if (currentAiConfig.provider === 'gemini' && currentAiConfig.geminiApiKey) {
      if (currentAiConfig.lastError) {
        statusBadge('Gemini Error', false);
      } else if (currentAiConfig.verified) {
        statusBadge('Gemini Connected', true);
      } else {
        statusBadge('Gemini (Test Needed)', false);
      }
    } else if (currentAiConfig.provider === 'openai' && currentAiConfig.openaiApiKey) {
      if (currentAiConfig.lastError) {
        statusBadge('OpenAI Error', false);
      } else if (currentAiConfig.verified) {
        statusBadge('OpenAI Connected', true);
      } else {
        statusBadge('OpenAI (Test Needed)', false);
      }
    } else {
      statusBadge('Offline Pack', false);
    }
  }

  function populateAiInputs(config: SkiAiConfig): void {
    aiProviderSelect.value = config.provider;
    aiGeminiKeyInput.value = config.geminiApiKey;
    aiGeminiModelInput.value = config.geminiModel || DEFAULT_GEMINI_MODEL;
    aiOpenAiKeyInput.value = config.openaiApiKey;
    aiOpenAiModelInput.value = config.openaiModel || DEFAULT_OPENAI_MODEL;
    if (hasConnectedAiProvider(config)) {
      aiProviderDetails.open = true;
    }
    updateAiProviderFields();
  }

  function buildDraftAiConfig(): SkiAiConfig {
    return {
      provider: aiProviderSelect.value as AiProviderType,
      verified: false,
      geminiApiKey: aiGeminiKeyInput.value.trim(),
      geminiModel: aiGeminiModelInput.value.trim() || DEFAULT_GEMINI_MODEL,
      openaiApiKey: aiOpenAiKeyInput.value.trim(),
      openaiModel: aiOpenAiModelInput.value.trim() || DEFAULT_OPENAI_MODEL,
      cooldownUntil: 0,
      lastError: '',
    };
  }

  function updatePromptCounter(value: string): void {
    const cleanLength = sanitizeCurtainTopicPrompt(value).length;
    topicPromptCountEl.textContent = `${cleanLength}/${MAX_CURTAIN_TOPIC_PROMPT_LENGTH}`;
  }

  function render(settings: SkiSettings): void {
    curtainModeSelect.value = settings.curtainIntermissionMode;
    curtainModeSelect.disabled = !settings.enabled;

    const isModeOn = settings.curtainIntermissionMode !== 'off';
    requiresDimBanner.hidden = !isModeOn || settings.dimAds;
    detailsPanel.hidden = !isModeOn;

    topicModeSelect.value = settings.curtainTopicMode;
    topicModeSelect.disabled = !settings.enabled;
    topicsPanel.hidden = settings.curtainTopicMode !== 'selected';

    if (document.activeElement !== topicPromptInput) {
      topicPromptInput.value = settings.curtainTopicPrompt;
    }
    topicPromptInput.disabled = !settings.enabled;
    topicPromptSaveBtn.disabled = !settings.enabled;
    updatePromptCounter(topicPromptInput.value);

    videoContextCheckbox.checked = settings.curtainVideoContextEnabled;
    videoContextCheckbox.disabled = !settings.enabled;

    renderPresetChips(settings);
    renderCustomChips(settings);
    updateAiProviderFields();
  }

  async function saveTopicPrompt(): Promise<void> {
    const clean = sanitizeCurtainTopicPrompt(topicPromptInput.value);
    topicPromptInput.value = clean;
    updatePromptCounter(clean);
    await opts.updateSettings({ curtainTopicPrompt: clean });
    opts.showSaveConfirm(topicPromptInput);
    await clearAiCaches();
    if (hasConnectedAiProvider(currentAiConfig)) {
      void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
    }
  }

  async function addCustomTopic(): Promise<void> {
    const raw = customTopicInput.value.trim();
    if (!raw) return;
    const current = opts.getSettings();
    const next = sanitizeCurtainCustomTopics([...current.curtainCustomTopics, raw]);
    customTopicInput.value = '';
    renderCustomChips({ ...current, curtainCustomTopics: next });
    await opts.updateSettings({ curtainCustomTopics: next });
    await clearAiCaches();
    if (hasConnectedAiProvider(currentAiConfig)) {
      void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
    }
  }

  async function init(): Promise<void> {
    currentAiConfig = await loadAiConfig();
    populateAiInputs(currentAiConfig);

    curtainModeSelect.addEventListener('change', async () => {
      const mode = curtainModeSelect.value as CurtainIntermissionMode;
      const updates: Partial<SkiSettings> = { curtainIntermissionMode: mode };
      await opts.updateSettings(updates);
      render(opts.getSettings());
      opts.showSaveConfirm(curtainModeSelect);
      if (mode !== 'off' && hasConnectedAiProvider(currentAiConfig)) {
        void browser.runtime.sendMessage({ type: 'SKI_FORCE_REFRESH_TOPIC_AI' }).catch(() => {});
      }
    });

    topicModeSelect.addEventListener('change', async () => {
      const topicMode = topicModeSelect.value as CurtainTopicMode;
      await opts.updateSettings({ curtainTopicMode: topicMode });
      render(opts.getSettings());
      opts.showSaveConfirm(topicModeSelect);
      await clearAiCaches();
      if (hasConnectedAiProvider(currentAiConfig)) {
        void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
      }
    });

    customTopicAddBtn.addEventListener('click', () => {
      void addCustomTopic();
    });
    customTopicInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void addCustomTopic();
      }
    });

    topicPromptInput.addEventListener('input', () => {
      updatePromptCounter(topicPromptInput.value);
    });
    topicPromptInput.addEventListener('change', () => {
      void saveTopicPrompt();
    });
    topicPromptSaveBtn.addEventListener('click', () => {
      void saveTopicPrompt();
    });
    topicPromptInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void saveTopicPrompt();
      }
    });

    videoContextCheckbox.addEventListener('change', async () => {
      await opts.updateSettings({ curtainVideoContextEnabled: videoContextCheckbox.checked });
      opts.showSaveConfirm(videoContextCheckbox);
    });

    aiProviderSelect.addEventListener('change', () => {
      showAiStatus('');
      updateAiProviderFields();
    });

    aiSaveTestBtn.addEventListener('click', async () => {
      const draft = buildDraftAiConfig();
      if (draft.provider === 'offline') {
        currentAiConfig = await saveAiConfig(draft);
        updateAiProviderFields();
        showAiStatus('Saved Offline Only mode (using built-in 1,000-line pack).');
        return;
      }

      if (draft.provider === 'gemini' && !draft.geminiApiKey) {
        showAiStatus('Please enter your Gemini API key before testing.', true);
        return;
      }
      if (draft.provider === 'openai' && !draft.openaiApiKey) {
        showAiStatus('Please enter your OpenAI API key before testing.', true);
        return;
      }

      aiSaveTestBtn.disabled = true;
      showAiStatus('Requesting permission and testing connection...');

      try {
        if (draft.provider === 'gemini' || draft.provider === 'openai') {
          const granted = await requestProviderHostPermission(draft.provider);
          if (!granted) {
            showAiStatus('Permission was declined. Extension remains offline.', true);
            return;
          }
        }

        currentAiConfig = await saveAiConfig({ ...draft, verified: false, lastError: '' });
        updateAiProviderFields();

        const testRes = (await browser.runtime.sendMessage({
          type: 'SKI_TEST_AI_CONNECTION',
          config: currentAiConfig,
        })) as
          | { ok: boolean; sampleLine?: string; resolvedModel?: string; error?: string }
          | undefined;

        if (!testRes?.ok) {
          const errText = testRes?.error || 'Could not reach AI provider.';
          currentAiConfig = await saveAiConfig({ verified: false, lastError: errText });
          updateAiProviderFields();
          showAiStatus(errText, true);
          return;
        }

        const verifiedUpdates: Partial<SkiAiConfig> = {
          verified: true,
          lastError: '',
          cooldownUntil: 0,
        };
        if (currentAiConfig.provider === 'gemini' && testRes.resolvedModel) {
          verifiedUpdates.geminiModel = testRes.resolvedModel;
          aiGeminiModelInput.value = testRes.resolvedModel;
        }
        currentAiConfig = await saveAiConfig(verifiedUpdates);
        updateAiProviderFields();
        const modelInfo = testRes.resolvedModel ? ` (${testRes.resolvedModel})` : '';
        showAiStatus(`Connected${modelInfo}! Sample: "${testRes.sampleLine ?? 'OK'}"`);

        // Automatically refresh topic batch if display mode is active
        if (opts.getSettings().curtainIntermissionMode !== 'off') {
          void browser.runtime.sendMessage({ type: 'SKI_FORCE_REFRESH_TOPIC_AI' }).catch(() => {});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Connection test failed.';
        currentAiConfig = await saveAiConfig({ verified: false, lastError: msg });
        updateAiProviderFields();
        showAiStatus(msg, true);
      } finally {
        aiSaveTestBtn.disabled = false;
      }
    });

    aiRefreshBtn.addEventListener('click', async () => {
      const settings = opts.getSettings();
      if (settings.curtainIntermissionMode === 'off') {
        await saveSettings({ curtainIntermissionMode: 'facts' });
        await opts.updateSettings({ curtainIntermissionMode: 'facts' });
        render(opts.getSettings());
      }
      aiRefreshBtn.disabled = true;
      showAiStatus('Generating fresh AI batch for your topics...');
      try {
        const res = (await browser.runtime.sendMessage({
          type: 'SKI_FORCE_REFRESH_TOPIC_AI',
        })) as { ok: boolean; count?: number; error?: string } | undefined;
        if (res?.ok) {
          showAiStatus(`Generated ${res.count ?? 0} validated entries into local AI cache.`);
        } else {
          showAiStatus(res?.error || 'Failed to generate AI batch.', true);
        }
      } catch (err) {
        showAiStatus(err instanceof Error ? err.message : 'Generation failed.', true);
      } finally {
        aiRefreshBtn.disabled = false;
      }
    });

    aiClearBtn.addEventListener('click', async () => {
      currentAiConfig = await clearAiConfigSecrets();
      await clearAiCaches();
      populateAiInputs(currentAiConfig);
      showAiStatus('Disconnected AI and deleted local API keys & AI caches.');
    });
  }

  return { init, render };
}

