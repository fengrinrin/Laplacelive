const fs = require('fs');
const path = require('path');
const { parseRoomInput, safeImageURL } = require('./liveService');

const DEFAULT_DATA = {
  version: 2,
  groups: [
    { id: 'default', name: '常用收藏' }, { id: 'game', name: '游戏' },
    { id: 'chat', name: '杂谈' }, { id: 'music', name: '歌回' }, { id: 'vtb', name: 'VTB / 主播' }
  ],
  rooms: [],
  scenes: [],
  workspace: {
    tiles: [], audioMode: 'solo', previousAudioMode: 'solo', activeAudioTileId: null,
    audioLocked: false, masterVolume: 1, secondaryVolume: 0.22, mainTileId: null, layoutKind: 'smart', gap: 4,
    snapEnabled: true, sidebarOpen: true, immersiveHeaders: false
  },
  settings: {
    proxyMode: 'system', customProxy: '', pollIntervalSec: 90,
    defaultBiliMode: 'danmaku', defaultYtMode: 'danmaku', youtubeBrowser:'auto', floristTheme:'day', floristDay:'day',
    ytDanmakuOpacity: 0.9, ytDanmakuFontSize: 18, ytDanmakuSpeed: 1, ytDanmakuArea: 0.6,
    ytDanmakuDensity: 1, blockedWords: '', shortcuts: {}, performanceMode: 'balanced', loadConcurrency: 3,
    autoRetry:true, rail: false, statusBar: true, roomSort: 'smart', alwaysOnTop: false, windowBounds: { width: 1440, height: 860 }
  }
};

const MAX_BACKUP_BYTES = 16 * 1024 * 1024;
const modes = ['danmaku', 'chat', 'pure', 'original'];
const audioModes = ['solo', 'all', 'mix', 'muted'];
const layouts = ['free', 'smart', 'grid', 'side', 'bottom', 'stage', 'pip'];
const sections = ['groups', 'rooms', 'workspace', 'scenes', 'settings'];
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const fail = what => { throw new Error('数据无效，请检查' + what); };

function obj(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label);
  return value;
}

function string(value, limit, label, fallback = '') {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > limit) fail(label);
  return value;
}

function name(value, label) {
  const result = string(value, 256, label).trim();
  if (!result) fail(label);
  return result;
}

function id(value) {
  if (typeof value !== 'string' || !/^[\w.:-]{1,160}$/.test(value) || Object.hasOwn(Object.prototype, value)) fail('项目标识');
  return value;
}

function flag(value, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail('开关设置');
  return value;
}

function numeric(value, min, max, fallback, label) {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) fail(label);
  return value;
}

function oneOf(value, allowed, fallback, label) {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) fail(label);
  return value;
}

function list(values, max, label, transform) {
  if (!Array.isArray(values) || values.length > max) fail(label + '数量或内容');
  const seen = new Set();
  return values.map(raw => {
    const item = transform(obj(raw, label));
    if (seen.has(item.id)) fail(label + '中重复的标识');
    seen.add(item.id);
    return item;
  });
}

function parseSource(entry, allowDemo) {
  const { platform, roomKey, url } = entry;
  if (allowDemo && platform === 'demo' && entry.demo === true && typeof roomKey === 'string' &&
      /^[1-9]$/.test(roomKey) && url === 'demo:' + roomKey) return { platform, roomKey, url, demo: true };
  if (typeof url !== 'string' || !/^https?:\/\/[^\s]+$/.test(url) || entry.demo) fail('直播间地址');
  const parsed = parseRoomInput(url);
  if (!parsed || parsed.platform !== platform || typeof roomKey !== 'string') fail('平台和直播间地址');
  // Older releases kept leading zeros and percent-encoded channel names.
  let legacyKey = roomKey;
  if (platform === 'bilibili' && /^\d+$/.test(roomKey)) legacyKey = String(Number(roomKey));
  if (platform === 'youtube' && roomKey.startsWith('channel:')) {
    try { legacyKey = decodeURIComponent(roomKey).normalize('NFC'); } catch { fail('频道标识'); }
  }
  if (parsed.roomKey !== legacyKey) fail('房间标识与链接是否一致');
  return { platform, roomKey: parsed.roomKey, url: parsed.url };
}

function cleanRoom(room, groupIds) {
  const source = parseSource(room, false);
  const descriptor = parseRoomInput(source.url);
  return {
    id: id(room.id), ...source,
    displayId: descriptor.displayId, isChannelLive: Boolean(descriptor.isChannelLive),
    groupId: groupIds.has(room.groupId) ? room.groupId : 'default',
    alias: string(room.alias, 500, '房间名称'), defaultMode: oneOf(room.defaultMode, modes, 'danmaku', '房间模式'),
    cachedStreamer: string(room.cachedStreamer, 1024, '主播名'), cachedTitle: string(room.cachedTitle, 4096, '标题'),
    cachedAvatar: safeImageURL(room.cachedAvatar),
    lastVolume: numeric(room.lastVolume, 0, 1, 1, '房间音量'),
    notify: flag(room.notify), waitForLive: flag(room.waitForLive), pinned: flag(room.pinned)
  };
}

function cleanTile(tile) {
  return {
    id: id(tile.id), roomId: tile.roomId == null ? null : id(tile.roomId),
    ...parseSource(tile, true), title: string(tile.title, 4096, '窗口标题'),
    customAlias: flag(tile.customAlias), pinnedTop: flag(tile.pinnedTop), locked: flag(tile.locked),
    x: numeric(tile.x, 0, 1, 0, '窗口位置'), y: numeric(tile.y, 0, 1, 0, '窗口位置'),
    w: numeric(tile.w, 0.00001, 1, 0.5, '窗口尺寸'), h: numeric(tile.h, 0.00001, 1, 0.5, '窗口尺寸'),
    z: numeric(tile.z, 0, 1e9, 20, '窗口层级'), volume: numeric(tile.volume, 0, 1, 1, '窗口音量'),
    waitForLive: flag(tile.waitForLive), manualMuted: flag(tile.manualMuted), mode: oneOf(tile.mode, modes, 'danmaku', '显示模式')
  };
}

function cleanCanvas(raw, scene) {
  obj(raw, '画布格式');
  const tiles = list(raw.tiles, 100, '窗口', cleanTile);
  const ids = new Set(tiles.map(t => t.id));
  const canvas = {
    tiles, audioMode: oneOf(raw.audioMode, audioModes, 'solo', '声音模式'),
    previousAudioMode: oneOf(raw.previousAudioMode, audioModes, 'solo', '声音模式'),
    activeAudioTileId: ids.has(raw.activeAudioTileId) ? raw.activeAudioTileId : null,
    audioLocked: flag(raw.audioLocked), mainTileId: ids.has(raw.mainTileId) ? raw.mainTileId : null,
    masterVolume: numeric(raw.masterVolume, 0, 1, 1, '总音量'),
    secondaryVolume: numeric(raw.secondaryVolume, 0, 1, 0.22, '副窗口音量'),
    layoutKind: oneOf(raw.layoutKind, layouts, 'free', '布局模式'),
    gap: numeric(raw.gap, 0, 64, 4, '画面间距')
  };
  if (scene) {
    return {
      id: id(raw.id), name: name(raw.name, '场景名称'),
      createdAt: numeric(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now(), '场景时间'), ...canvas
    };
  }
  return {
    ...canvas, snapEnabled: flag(raw.snapEnabled, true),
    sidebarOpen: flag(raw.sidebarOpen, true), immersiveHeaders: flag(raw.immersiveHeaders)
  };
}

function cleanSettings(raw) {
  const s = { ...DEFAULT_DATA.settings, ...obj(raw, '设置') };
  const bounds = obj(s.windowBounds, '窗口位置');
  const shortcuts = {};
  for (const [key, value] of Object.entries(obj(s.shortcuts, '快捷键'))) {
    if (!/^[\w-]{1,80}$/.test(key) || forbiddenKeys.has(key)) fail('快捷键名称');
    shortcuts[key] = string(value, 80, '快捷键');
  }
  const customProxy = string(s.customProxy, 512, '代理地址').trim();
  if (customProxy || s.proxyMode === 'custom') {
    // Proxy secrets or authentication URLs must never end up in an export.
    if (!/^(?:(?:https?|socks[45]?):\/\/)?(?:[\w.-]+|\[[\da-f:]+\]):\d{1,5}\/?$/i.test(customProxy)) {
      fail('代理地址，格式为主机与端口，不含账号密码');
    }
    const port = Number(customProxy.match(/(\d+)\/?$/)[1]);
    if (port < 1 || port > 65535) fail('代理端口');
  }
  return {
    customProxy, proxyMode: oneOf(s.proxyMode, ['system', 'direct', 'custom'], 'system', '代理方式'),
    pollIntervalSec: s.pollIntervalSec === 0 ? 0 : numeric(s.pollIntervalSec, 15, 86400, 90, '自动检测间隔'),
    defaultBiliMode: oneOf(s.defaultBiliMode, modes, 'danmaku', 'B站模式'),
    defaultYtMode: oneOf(s.defaultYtMode, modes, 'danmaku', 'YouTube 模式'),
    youtubeBrowser: oneOf(s.youtubeBrowser,['auto','system','chrome','msedge'],'auto','YouTube 浏览器'),
    ytDanmakuOpacity: numeric(s.ytDanmakuOpacity, 0, 1, 0.9, '弹幕透明度'),
    ytDanmakuFontSize: numeric(s.ytDanmakuFontSize, 8, 72, 18, '弹幕字号'),
    ytDanmakuSpeed: numeric(s.ytDanmakuSpeed, 0.1, 5, 1, '弹幕速度'),
    ytDanmakuArea: numeric(s.ytDanmakuArea, 0.05, 1, 0.6, '弹幕区域'),
    ytDanmakuDensity: numeric(s.ytDanmakuDensity, 0, 20, 1, '弹幕密度'),
    blockedWords: string(s.blockedWords, 20000, '屏蔽词'), shortcuts,
    performanceMode: oneOf(s.performanceMode, ['balanced', 'quality', 'many', 'custom'], 'balanced', '性能模式'),
    loadConcurrency: Math.round(numeric(s.loadConcurrency, 1, 8, 3, '加载并发数')),
    roomSort: oneOf(s.roomSort, ['smart', 'manual', 'name'], 'smart', '房间排序'),
    floristTheme: oneOf(s.floristTheme, ['day','night'], 'day', '花房主题'),
    floristDay: oneOf(s.floristDay, ['day','sun'], 'day', '日间画面'),
    autoRetry: flag(s.autoRetry,true), rail: flag(s.rail), statusBar: flag(s.statusBar, true), alwaysOnTop: flag(s.alwaysOnTop),
    windowBounds: {
      width: numeric(bounds.width, 320, 32768, 1440, '窗口宽度'),
      height: numeric(bounds.height, 240, 32768, 860, '窗口高度'),
      x: numeric(bounds.x, -1e6, 1e6, undefined, '窗口位置'),
      y: numeric(bounds.y, -1e6, 1e6, undefined, '窗口位置')
    }
  };
}

function normalize(data) {
  const groups = list(data.groups, 500, '分组', g => ({ id: id(g.id), name: name(g.name, '分组名称') }));
  if (!groups.some(g => g.id === 'default')) groups.unshift({ ...DEFAULT_DATA.groups[0] });
  const groupIds = new Set(groups.map(g => g.id));
  return {
    version: 2, groups,
    rooms: list(data.rooms, 5000, '收藏房间', room => cleanRoom(room, groupIds)),
    scenes: list(data.scenes, 500, '场景', scene => cleanCanvas(scene, true)),
    workspace: cleanCanvas(data.workspace, false), settings: cleanSettings(data.settings)
  };
}

function readBackup(jsonStr, base) {
  if (typeof jsonStr !== 'string' || Buffer.byteLength(jsonStr) > MAX_BACKUP_BYTES) fail('备份大小（上限 16 MB）');
  let data;
  try {
    data = JSON.parse(jsonStr.replace(/^\uFEFF/, ''), (key, value) => {
      if (forbiddenKeys.has(key)) fail('字段名');
      return value;
    });
  } catch { fail('备份 JSON 格式'); }
  obj(data, '备份格式');
  if (![1, 2].includes(data.version) || !['groups', 'rooms', 'scenes', 'settings'].every(key => Object.hasOwn(data, key))) {
    fail('备份版本、房间、分组、场景与设置');
  }
  if (data.version === 2 && !Object.hasOwn(data, 'workspace')) fail('画布数据');
  return normalize({
    ...data, settings: { ...base.settings, ...obj(data.settings, '设置') },
    workspace: Object.hasOwn(data, 'workspace') ? data.workspace : base.workspace
  });
}

function atomicWrite(file, contents) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, contents, { encoding: 'utf8', flush: true });
  fs.renameSync(tmp, file);
}

class AppStore {
  constructor(directory = require('electron').app.getPath('userData')) {
    this.filePath = path.join(directory, 'livewall-data.json');
    this.recoveryNotice = '';
    this._archiveMain = false;
    this.data = this._load();
  }

  _load() {
    let recovered = false;
    for (const file of [this.filePath, this.filePath + '.bak', this.filePath + '.before-import']) {
      if (!fs.existsSync(file)) continue;
      try {
        if (fs.statSync(file).size > MAX_BACKUP_BYTES) fail('文件大小');
        const result = readBackup(fs.readFileSync(file, 'utf8'), DEFAULT_DATA);
        if (file !== this.filePath) this.recoveryNotice = '已从本地备份恢复，原始异常文件将保留。';
        return result;
      } catch {
        if (file === this.filePath) this._archiveMain = true;
        recovered = true;
      }
    }
    if (recovered) this.recoveryNotice = '未找到可用的本地备份，已载入默认设置并保留异常文件。';
    return structuredClone(DEFAULT_DATA);
  }

  _commit(candidate, importing = false) {
    const next = JSON.stringify(candidate, null, 2);
    if (Buffer.byteLength(next) > MAX_BACKUP_BYTES) fail('保存数据大小（上限 16 MB）');
    const previous = JSON.stringify(this.data, null, 2);
    if (this._archiveMain && fs.existsSync(this.filePath)) {
      fs.copyFileSync(this.filePath, this.filePath + '.damaged-' + Date.now(), fs.constants.COPYFILE_EXCL);
      this._archiveMain = false;
    }
    if (importing) atomicWrite(this.filePath + '.before-import', previous);
    if (previous !== next || !fs.existsSync(this.filePath) || this.recoveryNotice) {
      atomicWrite(this.filePath + '.bak', previous);
      atomicWrite(this.filePath, next);
    }
    this.data = candidate;
    return this.data;
  }

  getAll() { return this.data; }

  update(patch) {
    obj(patch, '保存内容');
    const data = { ...this.data };
    for (const [key, value] of Object.entries(patch)) {
      if (!sections.includes(key)) fail('保存范围');
      if (key === 'settings' || key === 'workspace') {
        data[key] = { ...data[key], ...obj(value, '设置') };
      } else data[key] = value;
    }
    return this._commit(normalize(data));
  }

  replaceSection(section, value) {
    if (!sections.includes(section)) fail('保存范围');
    return this._commit(normalize({ ...this.data, [section]: value }))[section];
  }

  exportJSON() {
    return JSON.stringify({ ...this.data, exportedAt: new Date().toISOString() }, null, 2);
  }

  previewImport(jsonStr) {
    return readBackup(jsonStr, this.data);
  }

  importJSON(jsonStr) {
    return this._commit(this.previewImport(jsonStr), true);
  }
}

module.exports = { AppStore, DEFAULT_DATA, MAX_BACKUP_BYTES };
