/* ===== Deezer API ===== */
const DEEZER = {
  BASE: 'https://api.deezer.com',
  PROXY: 'https://corsproxy.io/?',

  async get(path) {
    const url = `${this.BASE}${path}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Status ${res.status}`);
      return res.json();
    } catch (e) {
      console.warn('Deezer direct failed, trying CORS proxy:', e.message);
      const proxyUrl = this.PROXY + encodeURIComponent(url);
      const res = await fetch(proxyUrl);
      if (!res.ok) throw new Error(`Proxy status ${res.status}`);
      return res.json();
    }
  },

  async search(query, limit = 30) {
    return this.get(`/search?q=${encodeURIComponent(query)}&limit=${limit}`);
  },

  async getTrack(id) {
    return this.get(`/track/${id}`);
  },

  async fetchCatalog() {
    const queries = ['pop', 'rock', 'electronic', 'hip hop', 'r&b soul', 'latin', 'indie', 'jazz', 'metal', 'country'];
    const allData = [];
    for (const q of queries) {
      try {
        const res = await this.search(q, 20);
        if (res && res.data) allData.push(...res.data);
        await new Promise(r => setTimeout(r, 200));
      } catch (e) {
        console.warn(`Deezer search "${q}" failed:`, e.message);
      }
    }
    const seen = new Set();
    return { tracks: allData.filter(t => { if (seen.has(t.id)) return false; seen.add(t.id); return true; }) };
  },
};

/* ===== Data Store ===== */
const DATA = {
  tracks: [], artists: [], albums: [],
  playlists: {
    'daily-mix': { id: 'daily-mix', title: 'Daily Mix 1', description: 'Your daily mix', color: '#1a1a2e', trackIds: [] },
    'chill': { id: 'chill', title: 'Chill Vibes', description: 'Relax and unwind', color: '#1a2e1a', trackIds: [] },
    'workout': { id: 'workout', title: 'Workout Energy', description: 'High energy', color: '#2e1a1a', trackIds: [] },
    'focus': { id: 'focus', title: 'Deep Focus', description: 'Concentration music', color: '#1a1a3e', trackIds: [] },
  },
  dataReady: false,
};

function getArtist(id) { return DATA.artists.find(a => a.id === id); }
function getAlbum(id) { return DATA.albums.find(a => a.id === id); }
function getTrack(id) { return DATA.tracks.find(t => t.id === id); }
function getTracksByAlbum(albumId) { return DATA.tracks.filter(t => t.albumId === albumId); }
function getTracksByArtist(artistId) { return DATA.tracks.filter(t => t.artistId === artistId); }

function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function shuffleArray(arr) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ===== Data Transformation ===== */
function ingestTrack(t) {
  const id = `dz-${t.id}`;
  const artistId = `artist-${t.artist?.id || '0'}`;
  const albumId = `album-${t.album?.id || '0'}`;
  const img = t.album?.cover_medium || t.album?.cover_big || t.album?.cover_small || '';

  if (!getArtist(artistId) && t.artist) {
    DATA.artists.push({
      id: artistId,
      name: t.artist.name || 'Unknown',
      image: t.artist.picture_medium || t.artist.picture_big || t.artist.picture_small || `https://picsum.photos/seed/artist${t.artist.id}/300/300`,
    });
  }
  if (!getAlbum(albumId) && t.album) {
    DATA.albums.push({
      id: albumId,
      title: t.album.title || 'Unknown',
      artistId: artistId,
      year: 0,
      cover: img || `https://picsum.photos/seed/album${t.album.id}/300/300`,
    });
  }
  if (!getTrack(id)) {
    DATA.tracks.push({
      id, title: t.title || '',
      artistId, albumId,
      duration: t.duration || 0,
      plays: t.rank || 0,
      audioUrl: t.preview || '',
      image: img || `https://picsum.photos/seed/track${t.id}/300/300`,
    });
  }
  return id;
}

/* ===== Audio Engine ===== */
let audioElement = null;
let audioLoaded = false;
let synthFallbackActive = false;

function setupAudio() {
  if (audioElement) return;
  audioElement = new Audio();
  audioElement.crossOrigin = 'anonymous';
  audioElement.addEventListener('timeupdate', () => {
    if (audioLoaded && state.currentTrack) {
      state.currentTime = audioElement.currentTime;
      state.duration = audioElement.duration || state.currentTrack.duration;
      updateProgressUI();
    }
  });
  audioElement.addEventListener('loadedmetadata', () => {
    audioLoaded = true;
    state.duration = audioElement.duration;
    updateProgressUI();
  });
  audioElement.addEventListener('ended', () => {
    if (state.repeatMode === 'one') { audioElement.currentTime = 0; audioElement.play(); }
    else nextTrack();
  });
  audioElement.addEventListener('error', () => {
    if (state.currentTrack && state.isPlaying) {
      fallbackToSynth();
    }
  });
}

function fallbackToSynth() {
  if (synthFallbackActive) return;
  synthFallbackActive = true;
  audioLoaded = false;
  Synth.start();
  startProgress();
  setTimeout(() => { synthFallbackActive = false; }, 500);
}

function playAudioUrl(url) {
  setupAudio();
  if (!audioElement) return fallbackToSynth();
  audioLoaded = false;
  audioElement.src = url;
  audioElement.volume = state.isMuted ? 0 : state.volume;
  audioElement.play().catch(() => {
    fallbackToSynth();
  });
}

function pauseAudio() { if (audioElement && audioLoaded) audioElement.pause(); }
function resumeAudio() { if (audioElement && audioLoaded && audioElement.src) audioElement.play().catch(() => fallbackToSynth()); }
function seekAudio(time) { if (audioElement && audioLoaded && audioElement.src) audioElement.currentTime = time; }
function setAudioVolume(vol) { if (audioElement) audioElement.volume = state.isMuted ? 0 : vol; }

function stopAllAudio() {
  synthFallbackActive = false;
  stopProgress();
  if (audioElement) { audioElement.pause(); audioLoaded = false; }
  Synth.stop();
}

function isUsingRealAudio() {
  return state.currentTrack && state.currentTrack.audioUrl && audioLoaded;
}

/* ===== Web Audio API Synthesizer (fallback audio) ===== */
const Synth = {
  ctx: null, masterGain: null, gain: null, osc1: null, osc2: null, lfo: null, lfoGain: null,
  isActive: false,

  init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.1;
    this.masterGain.connect(this.ctx.destination);
    return true;
  },

  setVolume(vol) {
    if (this.masterGain) this.masterGain.gain.value = vol * 0.1;
  },

  start() {
    if (!this.init()) return false;
    if (this.ctx.state === 'suspended') { this.ctx.resume(); this.isActive = true; return true; }
    this.stop();

    this.gain = this.ctx.createGain();
    this.gain.gain.value = 1;
    this.gain.connect(this.masterGain);

    this.lfo = this.ctx.createOscillator();
    this.lfo.frequency.value = 4;
    this.lfo.type = 'sine';
    this.lfoGain = this.ctx.createGain();
    this.lfoGain.gain.value = 0.5;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(this.gain.gain);
    this.lfo.start();

    this.osc1 = this.ctx.createOscillator();
    this.osc1.type = 'triangle';
    this.osc1.frequency.value = 432;
    this.osc1.connect(this.gain);
    this.osc1.start();

    this.osc2 = this.ctx.createOscillator();
    this.osc2.type = 'sine';
    this.osc2.frequency.value = 540;
    this.osc2.connect(this.gain);
    this.osc2.start();

    this.isActive = true;
    return true;
  },

  pause() {
    if (this.ctx && this.ctx.state === 'running') { this.ctx.suspend(); }
    this.isActive = false;
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') { this.ctx.resume(); this.isActive = true; }
  },

  stop() {
    [this.osc1, this.osc2, this.lfo].forEach(n => {
      if (n) { try { n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }
    });
    if (this.gain) try { this.gain.disconnect(); } catch (e) {}
    this.osc1 = null; this.osc2 = null; this.lfo = null; this.lfoGain = null; this.gain = null;
    this.isActive = false;
  },
};

/* ===== State ===== */
const state = {
  view: 'home',
  currentTrack: null,
  queue: [], queueIndex: -1,
  isPlaying: false,
  currentTime: 0, duration: 0,
  volume: parseFloat(localStorage.getItem('spotifyVolume')) || 0.7,
  isMuted: false, isShuffled: false, repeatMode: 'off',
  likedSongs: JSON.parse(localStorage.getItem('spotifyLikedSongs')) || [],
  recentlyPlayed: JSON.parse(localStorage.getItem('spotifyRecentlyPlayed')) || [],
  currentPlaylist: null,
  searchQuery: '',
  history: [], historyIndex: -1,
};

/* ===== DOM Cache ===== */
const dom = {
  sidebar: document.getElementById('sidebar'),
  sidebarOverlay: document.getElementById('sidebarOverlay'),
  sidebarToggle: document.getElementById('sidebarToggle'),
  mainContent: document.getElementById('mainContent'),
  backBtn: document.getElementById('backBtn'),
  forwardBtn: document.getElementById('forwardBtn'),
  navItems: document.querySelectorAll('.nav-item'),
  logoLink: document.getElementById('logoLink'),
  views: {
    home: document.getElementById('homeView'),
    search: document.getElementById('searchView'),
    library: document.getElementById('libraryView'),
    playlist: document.getElementById('playlistView'),
  },
  heroPlayBtn: document.getElementById('heroPlayBtn'),
  recentlyPlayedRow: document.getElementById('recentlyPlayedRow'),
  madeForYouRow: document.getElementById('madeForYouRow'),
  popularAlbumsRow: document.getElementById('popularAlbumsRow'),
  trendingRow: document.getElementById('trendingRow'),
  topArtistsRow: document.getElementById('topArtistsRow'),
  searchInput: document.getElementById('searchInput'),
  searchClear: document.getElementById('searchClear'),
  searchInitial: document.getElementById('searchInitial'),
  searchResultsContent: document.getElementById('searchResultsContent'),
  searchTracks: document.getElementById('searchTracks'),
  searchEmpty: document.getElementById('searchEmpty'),
  browseGrid: document.getElementById('browseGrid'),
  libraryGrid: document.getElementById('libraryGrid'),
  libraryEmpty: document.getElementById('libraryEmpty'),
  libraryFilterBtns: document.querySelectorAll('.library-filter-btn'),
  playlistHeader: document.getElementById('playlistHeader'),
  playlistHeaderImg: document.getElementById('playlistHeaderImg'),
  playlistType: document.getElementById('playlistType'),
  playlistName: document.getElementById('playlistName'),
  playlistDescription: document.getElementById('playlistDescription'),
  playlistMeta: document.getElementById('playlistMeta'),
  playlistPlayBtn: document.getElementById('playlistPlayBtn'),
  playlistFavBtn: document.getElementById('playlistFavBtn'),
  playlistTracks: document.getElementById('playlistTracks'),
  nowPlayingCover: document.getElementById('nowPlayingCover'),
  nowPlayingTitle: document.getElementById('nowPlayingTitle'),
  nowPlayingArtist: document.getElementById('nowPlayingArtist'),
  playerLikeBtn: document.getElementById('playerLikeBtn'),
  playBtn: document.getElementById('playBtn'),
  prevBtn: document.getElementById('prevBtn'), nextBtn: document.getElementById('nextBtn'),
  shuffleBtn: document.getElementById('shuffleBtn'), repeatBtn: document.getElementById('repeatBtn'),
  muteBtn: document.getElementById('muteBtn'),
  progressBar: document.getElementById('progressBar'),
  progressBarFilled: document.getElementById('progressBarFilled'),
  progressBarThumb: document.getElementById('progressBarThumb'),
  currentTime: document.getElementById('currentTime'),
  totalTime: document.getElementById('totalTime'),
  volumeSlider: document.getElementById('volumeSlider'),
  volumeBar: document.getElementById('volumeBar'),
  volumeBarFilled: document.getElementById('volumeBarFilled'),
  volumeBarThumb: document.getElementById('volumeBarThumb'),
  backToTop: document.getElementById('backToTop'),
  createPlaylistBtn: document.getElementById('createPlaylistBtn'),
  likedSongsBtn: document.getElementById('likedSongsBtn'),
  playlistList: document.getElementById('playlistList'),
};

/* ===== LocalStorage ===== */
function saveLikedSongs() { localStorage.setItem('spotifyLikedSongs', JSON.stringify(state.likedSongs)); }
function saveRecentlyPlayed() { localStorage.setItem('spotifyRecentlyPlayed', JSON.stringify(state.recentlyPlayed)); }
function saveVolume() { localStorage.setItem('spotifyVolume', state.volume.toString()); }

/* ===== Progress Simulation (fallback when no real audio) ===== */
let progressInterval = null;
function startProgress() {
  stopProgress();
  if (isUsingRealAudio()) return;
  progressInterval = setInterval(() => {
    if (state.isPlaying && state.currentTrack) {
      state.currentTime += 0.5;
      if (state.currentTime >= state.duration) {
        state.currentTime = state.duration;
        updateProgressUI();
        if (state.repeatMode === 'one') {
          state.currentTime = 0;
          updateProgressUI();
          Synth.stop();
          Synth.start();
        } else {
          Synth.stop();
          nextTrack();
        }
        return;
      }
      updateProgressUI();
    }
  }, 500);
}
function stopProgress() { if (progressInterval) { clearInterval(progressInterval); progressInterval = null; } }

/* ===== Player ===== */
function playTrack(trackId, queue, startIndex) {
  const track = getTrack(trackId);
  if (!track) return;
  state.currentTrack = track;
  state.queue = queue || [trackId];
  state.queueIndex = startIndex !== undefined ? startIndex : (state.queue.indexOf(trackId) >= 0 ? state.queue.indexOf(trackId) : 0);
  state.isPlaying = true;
  state.currentTime = 0;
  state.duration = track.duration;
  stopAllAudio();
  if (track.audioUrl) {
    playAudioUrl(track.audioUrl);
    startProgress();
  } else {
    Synth.start();
    startProgress();
  }
  updatePlayerUI();
  updatePlayButtons();
  addToRecentlyPlayed(trackId);
  updateTrackListActiveState();
}

function togglePlay() {
  if (!state.currentTrack) { if (DATA.tracks.length === 0) return; const ids = DATA.tracks.map(t => t.id); playTrack(ids[0], ids, 0); return; }
  state.isPlaying = !state.isPlaying;
  if (state.isPlaying) {
    if (isUsingRealAudio()) resumeAudio();
    else { Synth.resume(); startProgress(); }
  } else {
    if (isUsingRealAudio()) pauseAudio();
    else { Synth.pause(); stopProgress(); }
  }
  updatePlayButtons();
}

function nextTrack() {
  if (state.queue.length === 0) return;
  let nextIndex;
  if (state.isShuffled) {
    const avail = state.queue.filter((_, i) => i !== state.queueIndex);
    if (avail.length === 0) return;
    nextIndex = state.queue.indexOf(avail[Math.floor(Math.random() * avail.length)]);
  } else {
    nextIndex = (state.queueIndex + 1) % state.queue.length;
    if (nextIndex === 0 && state.repeatMode !== 'all') { state.isPlaying = false; stopAllAudio(); updatePlayButtons(); return; }
  }
  state.queueIndex = nextIndex;
  playTrack(state.queue[nextIndex], state.queue, nextIndex);
}

function prevTrack() {
  if (state.queue.length === 0) return;
  if (state.currentTime > 3) { state.currentTime = 0; seekAudio(0); updateProgressUI(); return; }
  state.queueIndex = state.queueIndex - 1 < 0 ? state.queue.length - 1 : state.queueIndex - 1;
  playTrack(state.queue[state.queueIndex], state.queue, state.queueIndex);
}

function toggleShuffle() { state.isShuffled = !state.isShuffled; dom.shuffleBtn.classList.toggle('active', state.isShuffled); }
function toggleRepeat() {
  const modes = ['off', 'all', 'one'];
  const idx = modes.indexOf(state.repeatMode);
  state.repeatMode = modes[(idx + 1) % 3];
  dom.repeatBtn.className = `control-btn ${state.repeatMode !== 'off' ? 'active' : ''}`;
  dom.repeatBtn.innerHTML = state.repeatMode === 'one' ? '<i class="fas fa-repeat-1"></i>' : '<i class="fas fa-repeat"></i>';
}
function seekTrack(percent) {
  if (!state.currentTrack) return;
  const time = (percent / 100) * state.duration;
  state.currentTime = Math.max(0, Math.min(time, state.duration));
  seekAudio(state.currentTime);
  updateProgressUI();
}
function setVolume(percent) { state.volume = Math.max(0, Math.min(1, percent / 100)); state.isMuted = false; setAudioVolume(state.volume); Synth.setVolume(state.volume); updateVolumeUI(); saveVolume(); }
function toggleMute() { state.isMuted = !state.isMuted; const vol = state.isMuted ? 0 : state.volume; setAudioVolume(vol); Synth.setVolume(vol); updateVolumeUI(); }
function toggleLikeTrack() {
  if (!state.currentTrack) return;
  const idx = state.likedSongs.indexOf(state.currentTrack.id);
  if (idx > -1) state.likedSongs.splice(idx, 1); else state.likedSongs.push(state.currentTrack.id);
  saveLikedSongs();
  updateLikeButtons();
}
function isTrackLiked(trackId) { return state.likedSongs.includes(trackId); }

function addToRecentlyPlayed(trackId) {
  state.recentlyPlayed = state.recentlyPlayed.filter(id => id !== trackId);
  state.recentlyPlayed.unshift(trackId);
  if (state.recentlyPlayed.length > 20) state.recentlyPlayed.pop();
  saveRecentlyPlayed();
  renderRecentlyPlayed();
}

/* ===== UI Updates ===== */
function updatePlayerUI() {
  if (!state.currentTrack) {
    dom.nowPlayingTitle.textContent = 'Select a song';
    dom.nowPlayingArtist.textContent = 'No track playing';
    dom.nowPlayingCover.innerHTML = '<div class="player-img-placeholder" style="background:#333;"><i class="fas fa-music"></i></div>';
    return;
  }
  const track = state.currentTrack;
  const artist = getArtist(track.artistId);
  dom.nowPlayingTitle.textContent = track.title;
  dom.nowPlayingArtist.textContent = artist ? artist.name : '';
  dom.nowPlayingCover.innerHTML = `<div class="player-img-placeholder" style="background:var(--bg-elevated);overflow:hidden;"><img src="${track.image}" alt="${track.title}" style="width:100%;height:100%;object-fit:cover;" onerror="this.style.display=\'none\';this.parentNode.innerHTML=\'<i class=\\\\\'fas fa-music\\\\\'></i>\'"></div>`;
  updateLikeButtons();
  updateProgressUI();
}

function updatePlayButtons() {
  const icon = state.isPlaying ? 'fa-pause' : 'fa-play';
  dom.playBtn.innerHTML = `<i class="fas ${icon}"></i>`;
  dom.heroPlayBtn.innerHTML = `<i class="fas ${icon}"></i>`;
  dom.playlistPlayBtn.innerHTML = `<i class="fas ${icon}"></i>`;
}

function updateProgressUI() {
  const pct = state.duration > 0 ? (state.currentTime / state.duration) * 100 : 0;
  dom.progressBarFilled.style.width = `${Math.min(100, pct)}%`;
  dom.progressBarThumb.style.left = `${Math.min(100, pct)}%`;
  dom.currentTime.textContent = formatTime(state.currentTime);
  dom.totalTime.textContent = formatTime(state.duration);
}

function updateVolumeUI() {
  const vol = state.isMuted ? 0 : state.volume;
  dom.volumeBarFilled.style.width = `${vol * 100}%`;
  dom.volumeBarThumb.style.left = `${vol * 100}%`;
  let icon = 'fa-volume-up';
  if (state.isMuted || vol === 0) icon = 'fa-volume-mute';
  else if (vol < 0.33) icon = 'fa-volume-off';
  else if (vol < 0.66) icon = 'fa-volume-down';
  dom.muteBtn.innerHTML = `<i class="fas ${icon}"></i>`;
}

function updateLikeButtons() {
  if (!state.currentTrack) return;
  const liked = isTrackLiked(state.currentTrack.id);
  dom.playerLikeBtn.classList.toggle('active', liked);
  dom.playerLikeBtn.querySelector('i').className = liked ? 'fas fa-heart' : 'far fa-heart';
  dom.playlistFavBtn.classList.toggle('active', liked);
  dom.playlistFavBtn.querySelector('i').className = liked ? 'fas fa-heart' : 'far fa-heart';
}

function updateTrackListActiveState() {
  if (!state.currentTrack) return;
  document.querySelectorAll('.track-item').forEach(el => el.classList.toggle('active', el.dataset.trackId === state.currentTrack.id));
}

/* ===== Render: Music Cards ===== */
function createMusicCard(trackId, showArtist = true) {
  const track = getTrack(trackId);
  if (!track) { const d = document.createElement('div'); d.style.display = 'none'; return d; }
  const artist = getArtist(track.artistId);
  const card = document.createElement('div');
  card.className = 'music-card';
  card.dataset.trackId = trackId;
  card.innerHTML = `
    <div class="card-img-wrapper">
      <div class="card-img-placeholder" style="background:linear-gradient(135deg,#333,#555);overflow:hidden;">
        <img class="card-img" src="${track.image}" alt="${track.title}" loading="lazy" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'">
      </div>
      <button class="card-play-btn"><i class="fas fa-play"></i></button>
    </div>
    <p class="card-title">${track.title}</p>
    ${showArtist ? `<p class="card-subtitle">${artist ? artist.name : ''}</p>` : ''}`;
  card.querySelector('.card-play-btn').addEventListener('click', (e) => { e.stopPropagation(); playTrack(trackId, [trackId], 0); });
  card.addEventListener('click', () => showPlaylistView('track', trackId));
  return card;
}

function createArtistCard(artistId) {
  const artist = getArtist(artistId);
  if (!artist) { const d = document.createElement('div'); d.style.display = 'none'; return d; }
  const card = document.createElement('div');
  card.className = 'music-card artist-card';
  card.dataset.artistId = artistId;
  card.innerHTML = `
    <div class="card-img-wrapper"><img class="card-img" src="${artist.image}" alt="${artist.name}" loading="lazy" onerror="this.outerHTML='<div class=\\'card-img-placeholder\\'><i class=\\'fas fa-user\\'></i></div>'">
      <button class="card-play-btn"><i class="fas fa-play"></i></button>
    </div>
    <p class="card-title">${artist.name}</p>
    <p class="card-subtitle">Artist</p>`;
  card.querySelector('.card-play-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const tracks = getTracksByArtist(artistId);
    if (tracks.length > 0) { const ids = tracks.map(t => t.id); playTrack(ids[0], ids, 0); }
  });
  card.addEventListener('click', () => { const tracks = getTracksByArtist(artistId); showPlaylistView('artist', artistId, tracks.map(t => t.id)); });
  return card;
}

function renderCardRow(container, trackIds, showArtist = true) {
  container.innerHTML = '';
  const frag = document.createDocumentFragment();
  trackIds.forEach(id => { const c = createMusicCard(id, showArtist); if (c && c.style.display !== 'none') frag.appendChild(c); });
  container.appendChild(frag);
}

function renderArtistRow(container, artistIds) {
  container.innerHTML = '';
  const frag = document.createDocumentFragment();
  artistIds.forEach(id => { const c = createArtistCard(id); if (c && c.style.display !== 'none') frag.appendChild(c); });
  container.appendChild(frag);
}

/* ===== Render: Home ===== */
function renderHome() {
  if (!DATA.dataReady || DATA.tracks.length === 0) {
    ['recentlyPlayedRow', 'madeForYouRow', 'popularAlbumsRow', 'trendingRow', 'topArtistsRow'].forEach(key => dom[key].innerHTML = '<div style="color:var(--text-secondary);padding:20px 0;">Loading...</div>');
    return;
  }
  const sorted = [...DATA.tracks].sort((a, b) => (b.plays || 0) - (a.plays || 0));
  const trendingIds = sorted.slice(0, 10).map(t => t.id);
  const madeForYouIds = shuffleArray(DATA.tracks).slice(0, 8).map(t => t.id);
  const recentIds = state.recentlyPlayed.slice(0, 10);
  const albumTrackIds = []; const seen = new Set();
  DATA.tracks.forEach(t => { if (!seen.has(t.albumId) && albumTrackIds.length < 8) { seen.add(t.albumId); albumTrackIds.push(t.id); } });
  renderCardRow(dom.recentlyPlayedRow, recentIds.length > 0 ? recentIds : trendingIds.slice(0, 6));
  renderCardRow(dom.madeForYouRow, madeForYouIds);
  renderCardRow(dom.popularAlbumsRow, albumTrackIds);
  renderCardRow(dom.trendingRow, trendingIds);
  renderArtistRow(dom.topArtistsRow, DATA.artists.map(a => a.id));
}

function renderRecentlyPlayed() {
  const ids = state.recentlyPlayed.slice(0, 10);
  renderCardRow(dom.recentlyPlayedRow, ids.length > 0 ? ids : (DATA.tracks.length > 0 ? DATA.tracks.slice(0, 6).map(t => t.id) : []));
}

/* ===== Render: Browse Grid ===== */
function renderBrowseGrid() {
  const categories = [
    { name: 'Pop', color: '#e13300' }, { name: 'Hip-Hop', color: '#bc4b00' },
    { name: 'Rock', color: '#ba5d07' }, { name: 'Electronic', color: '#8400e7' },
    { name: 'R&B', color: '#bc5900' }, { name: 'Latin', color: '#d84000' },
    { name: 'Indie', color: '#608d00' }, { name: 'Alternative', color: '#477d00' },
    { name: 'Chill', color: '#1e3264' }, { name: 'Workout', color: '#e1118b' },
    { name: 'Focus', color: '#503700' }, { name: 'Mood', color: '#5179a0' },
  ];
  dom.browseGrid.innerHTML = '';
  categories.forEach(cat => {
    const item = document.createElement('div');
    item.className = 'browse-item';
    item.style.background = cat.color;
    item.innerHTML = `<span>${cat.name}</span><i class="fas fa-music"></i>`;
    item.addEventListener('click', () => { dom.searchInput.value = cat.name; performSearch(cat.name); });
    dom.browseGrid.appendChild(item);
  });
}

/* ===== Search ===== */
async function performSearch(query) {
  state.searchQuery = query.trim().toLowerCase();
  if (!state.searchQuery) { dom.searchInitial.style.display = 'block'; dom.searchResultsContent.style.display = 'none'; dom.searchEmpty.style.display = 'none'; return; }
  dom.searchInitial.style.display = 'none';
  dom.searchResultsContent.style.display = 'block';
  dom.searchTracks.innerHTML = '<div style="color:var(--text-secondary);padding:20px;">Searching...</div>';

  try {
    const res = await DEEZER.search(state.searchQuery, 30);
    const items = res.data || [];
    if (items.length === 0) throw new Error('No results');
    dom.searchEmpty.style.display = 'none';
    dom.searchResultsContent.style.display = 'block';
    dom.searchTracks.innerHTML = '';
    items.forEach(t => {
      const tid = ingestTrack(t);
      const track = getTrack(tid);
      const artist = getArtist(track?.artistId);
      const item = document.createElement('div');
      item.className = 'search-track-item';
      item.innerHTML = `<div class="search-track-img"><img src="${track.image}" alt="" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div>
        <div class="search-track-info"><div class="search-track-title">${highlightMatch(track.title, state.searchQuery)}</div><div class="search-track-artist">${artist ? highlightMatch(artist.name, state.searchQuery) : ''}</div></div>
        <span class="search-track-duration">${formatTime(track.duration)}</span>`;
      item.addEventListener('click', () => {
        const ids = items.map(x => ingestTrack(x));
        playTrack(track.id, ids, ids.indexOf(track.id));
      });
      dom.searchTracks.appendChild(item);
    });
  } catch (e) {
    const local = DATA.tracks.filter(t => {
      const artist = getArtist(t.artistId);
      return t.title.toLowerCase().includes(state.searchQuery) || (artist && artist.name.toLowerCase().includes(state.searchQuery));
    });
    if (local.length === 0) { dom.searchResultsContent.style.display = 'none'; dom.searchEmpty.style.display = 'block'; return; }
    dom.searchEmpty.style.display = 'none';
    dom.searchResultsContent.style.display = 'block';
    dom.searchTracks.innerHTML = '';
    local.forEach(track => {
      const artist = getArtist(track.artistId);
      const item = document.createElement('div');
      item.className = 'search-track-item';
      item.innerHTML = `<div class="search-track-img"><img src="${track.image}" alt="" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div>
        <div class="search-track-info"><div class="search-track-title">${highlightMatch(track.title, state.searchQuery)}</div><div class="search-track-artist">${artist ? highlightMatch(artist.name, state.searchQuery) : ''}</div></div>
        <span class="search-track-duration">${formatTime(track.duration)}</span>`;
      item.addEventListener('click', () => { const ids = DATA.tracks.map(t => t.id); playTrack(track.id, ids, ids.indexOf(track.id)); });
      dom.searchTracks.appendChild(item);
    });
  }
}

function highlightMatch(text, query) {
  if (!query || !text) return text || '';
  const idx = text.toLowerCase().indexOf(query);
  if (idx === -1) return text;
  return text.slice(0, idx) + '<strong>' + text.slice(idx, idx + query.length) + '</strong>' + text.slice(idx + query.length);
}

/* ===== Library ===== */
let libraryFilter = 'playlists';
function renderLibrary() {
  dom.libraryGrid.innerHTML = '';
  dom.libraryEmpty.style.display = 'none';
  if (libraryFilter === 'playlists') {
    const plists = Object.values(DATA.playlists);
    if (plists.length === 0) { dom.libraryEmpty.style.display = 'block'; return; }
    plists.forEach(pl => {
      const card = document.createElement('div');
      card.className = 'music-card';
      card.innerHTML = `<div class="card-img-wrapper"><div class="card-img-placeholder" style="background:${pl.color};"><i class="fas fa-list"></i></div></div><p class="card-title">${pl.title}</p><p class="card-subtitle">Playlist</p>`;
      card.addEventListener('click', () => showPlaylistView('playlist', pl.id));
      dom.libraryGrid.appendChild(card);
    });
  } else if (libraryFilter === 'albums') {
    if (DATA.albums.length === 0) { dom.libraryEmpty.style.display = 'block'; return; }
    DATA.albums.forEach(album => {
      const card = document.createElement('div');
      card.className = 'music-card';
      card.innerHTML = `<div class="card-img-wrapper"><div class="card-img-placeholder" style="background:linear-gradient(135deg,#333,#555);overflow:hidden;"><img class="card-img" src="${album.cover}" alt="${album.title}" loading="lazy" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div></div><p class="card-title">${album.title}</p><p class="card-subtitle">${(getArtist(album.artistId)?.name || '') + ' • ' + album.year}</p>`;
      card.addEventListener('click', () => { const tracks = getTracksByAlbum(album.id); showPlaylistView('album', album.id, tracks.map(t => t.id)); });
      dom.libraryGrid.appendChild(card);
    });
  } else if (libraryFilter === 'artists') {
    DATA.artists.forEach(artist => { const c = createArtistCard(artist.id); if (c) dom.libraryGrid.appendChild(c); });
  }
}

/* ===== Playlist View ===== */
function showPlaylistView(type, id, trackIds) {
  switchView('playlist');
  let title = 'Playlist', description = '', tracks = [];
  if (type === 'playlist') {
    const pl = DATA.playlists[id]; if (!pl) return;
    title = pl.title;
    dom.playlistType.textContent = 'PLAYLIST';
    dom.playlistHeader.style.background = `linear-gradient(180deg, ${pl.color} 0%, var(--bg-primary) 100%)`;
    dom.playlistHeaderImg.innerHTML = `<div class="playlist-img-placeholder" style="background:${pl.color};"><i class="fas fa-list"></i></div>`;
    tracks = pl.trackIds.map(tid => getTrack(tid)).filter(Boolean);
    description = `${tracks.length} songs`;
  } else if (type === 'album') {
    const album = getAlbum(id); if (!album) return;
    title = album.title;
    dom.playlistType.textContent = 'ALBUM';
    dom.playlistHeader.style.background = `linear-gradient(180deg, #1a1a2e 0%, var(--bg-primary) 100%)`;
    dom.playlistHeaderImg.innerHTML = `<div class="playlist-img-placeholder" style="overflow:hidden;background:linear-gradient(135deg,#333,#555);"><img src="${album.cover}" alt="${title}" style="width:100%;height:100%;object-fit:cover;" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div>`;
    tracks = getTracksByAlbum(id);
    description = `${getArtist(album.artistId)?.name || ''}`;
  } else if (type === 'artist') {
    const artist = getArtist(id); if (!artist) return;
    title = artist.name;
    dom.playlistType.textContent = 'ARTIST';
    dom.playlistHeader.style.background = `linear-gradient(180deg, #1a1a2e 0%, var(--bg-primary) 100%)`;
    dom.playlistHeaderImg.innerHTML = `<div class="playlist-img-placeholder" style="border-radius:50%;overflow:hidden;"><img src="${artist.image}" alt="${title}" style="width:100%;height:100%;object-fit:cover;" onerror="this.outerHTML='<i class=\\'fas fa-user\\'></i>'"></div>`;
    tracks = trackIds ? trackIds.map(tid => getTrack(tid)).filter(Boolean) : getTracksByArtist(id);
    description = `${tracks.length} songs`;
  } else if (type === 'track') {
    const track = getTrack(id); if (!track) return;
    title = track.title;
    dom.playlistType.textContent = 'SONG';
    dom.playlistHeader.style.background = `linear-gradient(180deg, #1a1a2e 0%, var(--bg-primary) 100%)`;
    dom.playlistHeaderImg.innerHTML = `<div class="playlist-img-placeholder" style="overflow:hidden;"><img src="${track.image}" alt="${title}" style="width:100%;height:100%;object-fit:cover;" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div>`;
    tracks = [track];
    description = getArtist(track.artistId)?.name || '';
  } else if (type === 'liked') {
    title = 'Liked Songs';
    dom.playlistType.textContent = 'PLAYLIST';
    dom.playlistHeader.style.background = `linear-gradient(180deg, #5b51d8 0%, var(--bg-primary) 100%)`;
    dom.playlistHeaderImg.innerHTML = `<div class="playlist-img-placeholder" style="background:linear-gradient(135deg,#5b51d8,#833ab4);"><i class="fas fa-heart" style="color:#fff;"></i></div>`;
    tracks = state.likedSongs.map(tid => getTrack(tid)).filter(Boolean);
    description = `${tracks.length} liked songs`;
  }
  state.currentPlaylist = { type, id, tracks };
  dom.playlistName.textContent = title;
  dom.playlistDescription.textContent = description;
  dom.playlistMeta.textContent = `${tracks.length} songs`;
  renderTrackList(tracks);
}

function renderTrackList(tracks) {
  dom.playlistTracks.innerHTML = '';
  if (tracks.length === 0) { dom.playlistTracks.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-secondary);"><p>No songs yet</p></div>'; return; }
  const frag = document.createDocumentFragment();
  tracks.forEach((track, idx) => {
    const artist = getArtist(track.artistId);
    const isActive = state.currentTrack && state.currentTrack.id === track.id;
    const item = document.createElement('div');
    item.className = `track-item ${isActive ? 'active' : ''}`;
    item.dataset.trackId = track.id;
    item.innerHTML = `<span class="track-number">${idx + 1}</span><span class="track-play-icon"><i class="fas fa-play" style="font-size:0.7rem;"></i></span>
      <div class="track-img"><img src="${track.image}" alt="" loading="lazy" onerror="this.outerHTML='<i class=\\'fas fa-music\\'></i>'"></div>
      <div class="track-info"><div class="track-name">${track.title}</div><div class="track-artist">${artist ? artist.name : ''}</div></div>
      <span class="track-duration">${formatTime(track.duration)}</span>`;
    item.addEventListener('click', () => { const ids = tracks.map(t => t.id); playTrack(track.id, ids, idx); });
    frag.appendChild(item);
  });
  dom.playlistTracks.appendChild(frag);
}

/* ===== Navigation ===== */
function switchView(view) {
  state.view = view;
  Object.values(dom.views).forEach(v => v.classList.remove('active'));
  if (dom.views[view]) dom.views[view].classList.add('active');
  dom.navItems.forEach(item => item.classList.toggle('active', item.dataset.view === view));
  if (view === 'library') renderLibrary();
}
function closeSidebar() { dom.sidebar.classList.remove('open'); dom.sidebarOverlay.classList.remove('active'); }

/* ===== Event Listeners ===== */
function setupEventListeners() {
  dom.navItems.forEach(item => { item.addEventListener('click', (e) => { e.preventDefault(); switchView(item.dataset.view); closeSidebar(); if (item.dataset.view === 'home') renderHome(); }); });
  dom.logoLink.addEventListener('click', (e) => { e.preventDefault(); switchView('home'); renderHome(); closeSidebar(); });
  dom.sidebarToggle.addEventListener('click', () => { dom.sidebar.classList.toggle('open'); dom.sidebarOverlay.classList.toggle('active'); });
  dom.sidebarOverlay.addEventListener('click', closeSidebar);
  dom.backBtn.addEventListener('click', () => { switchView('home'); renderHome(); });
  dom.heroPlayBtn.addEventListener('click', togglePlay);
  dom.playBtn.addEventListener('click', togglePlay);
  dom.prevBtn.addEventListener('click', prevTrack);
  dom.nextBtn.addEventListener('click', nextTrack);
  dom.shuffleBtn.addEventListener('click', toggleShuffle);
  dom.repeatBtn.addEventListener('click', toggleRepeat);
  dom.muteBtn.addEventListener('click', toggleMute);
  dom.playerLikeBtn.addEventListener('click', toggleLikeTrack);

  dom.progressBar.addEventListener('click', (e) => { const r = dom.progressBar.getBoundingClientRect(); seekTrack(((e.clientX - r.left) / r.width) * 100); });
  let dragP = false;
  dom.progressBar.addEventListener('mousedown', (e) => { dragP = true; const r = dom.progressBar.getBoundingClientRect(); seekTrack(((e.clientX - r.left) / r.width) * 100); });
  document.addEventListener('mousemove', (e) => { if (dragP) { const r = dom.progressBar.getBoundingClientRect(); seekTrack(((e.clientX - r.left) / r.width) * 100); } });
  document.addEventListener('mouseup', () => { dragP = false; });

  dom.volumeSlider.addEventListener('click', (e) => { const r = dom.volumeSlider.getBoundingClientRect(); setVolume(((e.clientX - r.left) / r.width) * 100); });
  let dragV = false;
  dom.volumeBar.addEventListener('mousedown', (e) => { dragV = true; const r = dom.volumeBar.getBoundingClientRect(); setVolume(((e.clientX - r.left) / r.width) * 100); });
  document.addEventListener('mousemove', (e) => { if (dragV) { const r = dom.volumeBar.getBoundingClientRect(); setVolume(((e.clientX - r.left) / r.width) * 100); } });
  document.addEventListener('mouseup', () => { dragV = false; });

  let st;
  dom.searchInput.addEventListener('input', () => { clearTimeout(st); st = setTimeout(() => performSearch(dom.searchInput.value), 300); });
  dom.searchInput.addEventListener('focus', () => { switchView('search'); dom.navItems.forEach(item => item.classList.toggle('active', item.dataset.view === 'search')); });
  dom.searchClear.addEventListener('click', () => { dom.searchInput.value = ''; performSearch(''); dom.searchInput.focus(); });

  dom.libraryFilterBtns.forEach(btn => { btn.addEventListener('click', () => { dom.libraryFilterBtns.forEach(b => b.classList.remove('active')); btn.classList.add('active'); libraryFilter = btn.dataset.filter; renderLibrary(); }); });

  dom.createPlaylistBtn.addEventListener('click', () => {
    const name = prompt('Enter playlist name:');
    if (name && name.trim()) {
      const id = 'pl-' + Date.now();
      DATA.playlists[id] = { id, title: name.trim(), description: 'Custom playlist', color: '#333', trackIds: [] };
      const el = document.createElement('div');
      el.className = 'library-item'; el.dataset.playlist = id; el.innerHTML = `<span>${name.trim()}</span>`;
      el.addEventListener('click', () => showPlaylistView('playlist', id));
      dom.playlistList.appendChild(el);
      showToast(`Created "${name.trim()}"`);
    }
  });

  dom.likedSongsBtn.addEventListener('click', () => { showPlaylistView('liked'); closeSidebar(); });
  dom.playlistPlayBtn.addEventListener('click', () => { if (state.currentPlaylist && state.currentPlaylist.tracks.length > 0) { const ids = state.currentPlaylist.tracks.map(t => t.id); playTrack(ids[0], ids, 0); document.querySelectorAll('.track-item').forEach((el, i) => el.classList.toggle('active', i === 0)); } });
  dom.playlistFavBtn.addEventListener('click', toggleLikeTrack);
  document.querySelectorAll('.library-item[data-playlist]').forEach(el => { el.addEventListener('click', () => { showPlaylistView('playlist', el.dataset.playlist); closeSidebar(); }); });

  document.addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return; if (e.code === 'Space') { e.preventDefault(); togglePlay(); } if (e.code === 'ArrowRight') nextTrack(); if (e.code === 'ArrowLeft') prevTrack(); });

  dom.mainContent.addEventListener('scroll', () => { dom.backToTop.classList.toggle('visible', dom.mainContent.scrollTop > 400); });
  dom.backToTop.addEventListener('click', () => { dom.mainContent.scrollTo({ top: 0, behavior: 'smooth' }); });
}

/* ===== Toast ===== */
function showToast(message) {
  const old = document.querySelector('.toast-note'); if (old) old.remove();
  const t = document.createElement('div');
  t.className = 'toast-note';
  t.textContent = message;
  Object.assign(t.style, { position: 'fixed', bottom: '100px', left: '50%', transform: 'translateX(-50%)', background: 'var(--bg-elevated)', color: 'var(--text-primary)', padding: '12px 24px', borderRadius: '8px', fontSize: '0.85rem', fontWeight: '500', zIndex: '1000', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' });
  document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.3s'; setTimeout(() => t.remove(), 300); }, 2000);
}

/* ===== Loading Overlay ===== */
function showLoadingOverlay() {
  let overlay = document.getElementById('loadingOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'loadingOverlay';
    overlay.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;gap:16px;"><div style="width:40px;height:40px;border:3px solid rgba(255,255,255,0.15);border-top-color:var(--accent);border-radius:50%;animation:dzspin 0.8s linear infinite;"></div><p style="color:var(--text-secondary);font-size:0.9rem;">Loading music from Deezer...</p></div>';
    Object.assign(overlay.style, { position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: '9999', backdropFilter: 'blur(8px)' });
    const s = document.createElement('style');
    s.textContent = '@keyframes dzspin { to { transform: rotate(360deg); } }';
    document.head.appendChild(s);
    document.body.appendChild(overlay);
  }
  overlay.style.display = 'flex';
}

function hideLoadingOverlay() {
  const overlay = document.getElementById('loadingOverlay');
  if (overlay) { overlay.style.opacity = '0'; overlay.style.transition = 'opacity 0.5s'; setTimeout(() => { overlay.style.display = 'none'; overlay.style.opacity = '1'; }, 500); }
}

/* ===== Init ===== */
async function init() {
  showLoadingOverlay();
  updateVolumeUI();
  renderBrowseGrid();
  setupEventListeners();

  try {
    const { tracks } = await DEEZER.fetchCatalog();
    if (tracks && tracks.length > 0) {
      tracks.forEach(t => ingestTrack(t));
      const allIds = DATA.tracks.map(t => t.id);
      ['daily-mix', 'chill', 'workout', 'focus'].forEach(key => {
        DATA.playlists[key].trackIds = shuffleArray(allIds).slice(0, Math.min(10, allIds.length));
      });
      DATA.dataReady = true;
      showToast(`Loaded ${DATA.tracks.length} tracks from Deezer`);
    } else throw new Error('No tracks returned');
  } catch (e) {
    console.warn('Deezer API failed:', e.message);
    showToast('Deezer API unavailable — using demo data');
    const demoArtists = [
      { id: 'artist-1', name: 'Luna Rivera', image: 'https://picsum.photos/seed/luna/300/300' },
      { id: 'artist-2', name: 'The Velvet Waves', image: 'https://picsum.photos/seed/velvet/300/300' },
      { id: 'artist-3', name: 'Marcus Cole', image: 'https://picsum.photos/seed/marcus/300/300' },
      { id: 'artist-4', name: 'Aria Chen', image: 'https://picsum.photos/seed/aria/300/300' },
      { id: 'artist-5', name: 'Neon Pulse', image: 'https://picsum.photos/seed/neon/300/300' },
      { id: 'artist-6', name: 'DJ Prism', image: 'https://picsum.photos/seed/prism/300/300' },
    ];
    const demoAlbums = [
      { id: 'album-1', title: 'Midnight Dreams', artistId: 'artist-1', year: 2024, cover: 'https://picsum.photos/seed/midnight/300/300' },
      { id: 'album-2', title: 'Ocean Eyes', artistId: 'artist-2', year: 2024, cover: 'https://picsum.photos/seed/ocean2/300/300' },
      { id: 'album-3', title: 'City Lights', artistId: 'artist-3', year: 2023, cover: 'https://picsum.photos/seed/city2/300/300' },
      { id: 'album-4', title: 'Velvet Soul', artistId: 'artist-4', year: 2024, cover: 'https://picsum.photos/seed/velvet2/300/300' },
      { id: 'album-5', title: 'Electric Dreams', artistId: 'artist-5', year: 2024, cover: 'https://picsum.photos/seed/electric2/300/300' },
      { id: 'album-6', title: 'Chromatic', artistId: 'artist-6', year: 2024, cover: 'https://picsum.photos/seed/chromatic2/300/300' },
    ];
    const words = ['Dreams','Night','Star','Light','Wave','Flow','Echo','Pulse','Fire','Rain','Sky','Moon','Sun','Shadow','Blaze'];
    let tid = 0;
    const demoTracks = [];
    demoArtists.forEach((art, ai) => {
      for (let i = 0; i < 5; i++) {
        tid++;
        demoTracks.push({ id: `demo-${tid}`, title: `${words[(tid + ai * 3) % words.length]} ${words[(tid + ai * 7 + 5) % words.length]}`, artistId: art.id, albumId: demoAlbums[ai % demoAlbums.length].id, duration: 180 + Math.floor(Math.random() * 120), plays: Math.floor(Math.random() * 8000000) + 100000, audioUrl: '', image: demoAlbums[ai % demoAlbums.length].cover });
      }
    });
    DATA.tracks = demoTracks;
    DATA.artists = demoArtists;
    DATA.albums = demoAlbums;
    const allIds = DATA.tracks.map(t => t.id);
    ['daily-mix', 'chill', 'workout', 'focus'].forEach(key => { DATA.playlists[key].trackIds = shuffleArray(allIds).slice(0, Math.min(10, allIds.length)); });
    DATA.dataReady = true;
  }

  renderHome();
  dom.mainContent.scrollTo(0, 0);
  setTimeout(hideLoadingOverlay, 600);
}

document.addEventListener('DOMContentLoaded', init);
