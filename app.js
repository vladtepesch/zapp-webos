// const CHANNEL_INFOS = imported from './res/data/channels.js' via <script> in index.html

const ZAPP_EPG_BASE_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const ZAPP_CHANNEL_URL_LIST = 'https://' + 'api.zapp.mediathekview.de/v1/channelInfoList';


const STORAGE_KEY_COLS = 'zapp_webos_columns';
const STORAGE_KEY_ORDER = 'zapp_webos_channel_order';
const STORAGE_KEY_HIDDEN = 'zapp_webos_hidden_channels';
const STORAGE_KEY_QUALITY = 'zapp_webos_default_quality';
const STORAGE_KEY_FONT_SCALE = 'zapp_webos_font_scale';
const STORAGE_KEY_SUBTITLES = 'zapp_webos_subtitles_enabled';


let allChannels = [];
let epgCache = {};
let channelEpgRefreshTimers = new Map();
let hls = null;
let hudTimeout = null;
let epgRefreshTimer = null;
let channelScrollAnimationFrame = null;
let isCurrentStreamLive = false;
let activeChannelId = null;
let activeChannelName = '';
let fixedRewindWindow = 0;
let seekHoldStartTime = null;
let selectedSubtitleTrack = 0;
let selectedQualityLevel = null;
let playerSettingsUserNavigated = false;
let subtitleLoadId = 0;
let activeSubtitleObjectUrl = null;
let subtitlesEnabled = localStorage.getItem(STORAGE_KEY_SUBTITLES) === 'true';

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerBackBtn = document.getElementById('player-back-btn');
const playerHud = document.getElementById('player-hud');
const progressTrack = document.getElementById('progress-track');
const playerTitle = document.getElementById('player-title');
const playerEpgInfo = document.getElementById('player-epg-info');
const playerSettingsBtn = document.getElementById('player-settings-btn');
const playerSettingsOverlay = document.getElementById('player-settings-overlay');
const playerSettingsCloseBtn = document.getElementById('player-settings-close');
const subtitleBtn = document.getElementById('subtitle-btn');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressShowHighlight = document.getElementById('progress-show-highlight');
const progressFillPre = document.getElementById('progress-fill-pre');
const progressFillShow = document.getElementById('progress-fill-show');
const progressShowMarker = document.getElementById('progress-show-marker');
const progressThumb = document.getElementById('progress-thumb');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  applySavedColumnSetting();
  applySavedQualitySetting();
  applySavedFontScaleSetting();
  loadChannels();
  setupNavigation();
  setupSettingsUI();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupPlayerSettings();
  setupSubtitleButton();
  setupInfoTabs();
  setupReadmeContent();
  renderSoftwareLicenses();
  setInterval(updateChannelEpgProgress, 15000);
  updateFocusables();
});
