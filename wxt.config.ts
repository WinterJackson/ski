import { defineConfig } from 'wxt';

const OPTIONAL_AI_HOST_PERMISSIONS = [
  'https://generativelanguage.googleapis.com/*',
  'https://api.openai.com/*',
];

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  manifest: ({ manifestVersion }) => ({
    name: 'Ski Extension: Skip YouTube Ads with a Key',
    description:
      "Press one key to click YouTube's Skip button. No mouse needed. Auto-skip on mobile. Free, open source, no tracking.",
    version: '1.0.6',
    permissions: ['storage'],
    host_permissions: [
      '*://www.youtube.com/*',
      '*://m.youtube.com/*',
      '*://www.youtube-nocookie.com/*',
    ],
    ...(manifestVersion === 2
      ? { optional_permissions: OPTIONAL_AI_HOST_PERMISSIONS }
      : { optional_host_permissions: OPTIONAL_AI_HOST_PERMISSIONS }),
    web_accessible_resources: [
      {
        resources: ['ski-main.js', 'fonts/BigShouldersDisplay-Latin.woff2'],
        matches: [
          '*://www.youtube.com/*',
          '*://m.youtube.com/*',
          '*://www.youtube-nocookie.com/*',
        ],
        ...(manifestVersion === 2 ? {} : { use_dynamic_url: true }),
      },
    ],
    browser_specific_settings: {
      gecko: {
        id: 'ski-extension@winterjackson.dev',
        strict_min_version: '142.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
    },
  }),
});
