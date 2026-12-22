/* Everything On a Map for CONTROL Resonant: every chest, collectible and activity on the game's map and, with RadarPlus,
 * on the radar. Runs inside the game's UI. Positions come from the game's own files (outils/extraire.js).
 * RadarPlus is optional (radar and world markers) and only read (RadarPlus.state(), its menu values); nothing of it is changed. */
(function () {
    'use strict';
    if (window.__CarteCompleteInstalled) return;
    window.__CarteCompleteInstalled = true;

    var C = window.__CarteCompleteConfig || {}, URL = 'coui://base/__cartecomplete_', MOD = 'cartecomplete', NAME = 'Everything On a Map';
    var STYLE_ID = 'cc-style', SYMBOLS = 'coui://base/uiresources/game/symbols/';
    var MARKERS = 'coui://base/textures/uiresources/UI/automatic/map/map_markers/map_marker-';
    // North on the map and the radar: the world turned by 30 degrees (the same in every district).
    var COS = Math.cos(Math.PI / 6), SIN = 0.5;
    var RING_FRACTION = 0.9, RADAR_MAX = 60, FAR_MAX = 12;

    function finite(v) { return Number.isFinite(v); }
    function model(k, d) { var m = window[k]; return m && m.value !== undefined ? m.value : d; }
    function now() { return Date.now(); }
    function clamp(v, low, high) { return Math.min(high, Math.max(low, v)); }
    function style(node, name, value) { if (node && String(node.style[name]) !== value) node.style[name] = value; }
    function show(node, visible) { style(node, 'display', visible ? '' : 'none'); }
    function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
    function remove(n) { if (n && n.parentNode) n.parentNode.removeChild(n); }
    function hex(s) { var o = ''; for (var i = 0; i < s.length; i++) o += ('0' + s.charCodeAt(i).toString(16)).slice(-2); return o; }
    // On screen = under <body>, and not inside a template or the engine's staging area.
    function onScreen(node) {
        var up = node, hops = 0;
        while (up && up !== document.body && hops++ < 200) {
            if (/^template$/i.test(up.tagName || '') || (' ' + (up.className || '') + ' ').indexOf(' coh-layout-staging ') >= 0) return false;
            up = up.parentNode;
        }
        return !!up && up === document.body;
    }
    function findLive(sel) { return Array.prototype.filter.call(document.querySelectorAll(sel), onScreen)[0] || null; }
    function getJson(url, done, ms) {
        var x, over = false, timer;
        function end(r) { if (over) return; over = true; clearTimeout(timer); if (done) done(r); }
        timer = setTimeout(function () { end(null); try { x.abort(); } catch (e) { } }, ms || 2000);
        try {
            x = new XMLHttpRequest();
            x.onload = function () { var r = null; try { if (x.status === 200 || x.status === 0) r = JSON.parse(x.responseText); } catch (e) { } end(r); };
            x.onerror = function () { end(null); };
            x.open('GET', url, true); x.send();
        } catch (e) { end(null); }
    }
    var logs = 0, said = {};
    function log(m) { if (++logs <= 250) getJson(URL + 'log__.json?m=' + encodeURIComponent(String(m).slice(0, 900))); }
    function logOnce(k, m) { if (!said[k]) { said[k] = true; log(m); } }

    // ---------------------------------------------------------------- settings (Mod Settings Menu)
    var DEFAULTS = { map_on: 1, radar_on: 1, size: 100, found: 1, radar_height: 40, radar_far: 300, radar_size: 100, world_on: 1, world_range: 80, world_max: 12, world_size: 100, world_combat: 1, world_zone: 1, later_on: 0 }, overrides = {}, toggles = [];
    function menu(mod, key) {
        var v;
        try { if (window.CMM && typeof window.CMM.value === 'function') v = window.CMM.value(mod, key); } catch (e) { }
        return typeof v === 'boolean' ? (v ? 1 : 0) : finite(v) ? v : undefined;
    }
    function sendToggles() {   // one change per tick: Mod Settings Menu drops changes sent together
        var t = toggles.shift();
        try { if (t && window.engine && window.engine.trigger('on_option_set', 'cmm_' + hex(MOD) + '_' + hex(t[0]), t[1]) !== true) logOnce('menu' + t[0], 'setting refused by the mod menu: ' + t[0]); } catch (e) { }
    }
    function option(key) {
        var v = menu(MOD, key), o = overrides[key];
        if (o) { if (o.base === v) return o.value; delete overrides[key]; }
        return v !== undefined ? v : DEFAULTS[key];
    }
    function setToggle(key, on) {
        var value = on ? 1 : 0;
        if (menu(MOD, key) !== undefined) toggles.push([key, on ? 1 : 0]);   // le menu n'accepte que 0 ou 1
        // Without Mod Settings Menu (or if it refuses), the choice lasts until the game closes.
        if (menu(MOD, key) !== value) overrides[key] = { value: value, base: menu(MOD, key) }; else delete overrides[key];
    }

    // ---------------------------------------------------------------- data
    var cats = [], zones = [], names = [], places = [], pins = [], found = {}, auto = {}, ready = false, loading = false, loadAt = 0, texts = {}, lang = null, born = now();
    // Texts come with the points, in the game's language (English when it is unknown).
    function tx(key) { var a = arguments; return String(texts[key] || key).replace(/\{(\d)\}/g, function (m, i) { return a[+i + 1]; }); }
    function upper(s) { return lang === 'trtr' ? s : String(s).toUpperCase(); }      // Turkish i
    function gameLanguage() { return String(model('ui_locale', '') || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 12); }
    function load(t) {
        var want = gameLanguage();
        if (loading || t < loadAt || (ready && (!want || want === lang)) || (!want && t - born < 5000)) return;
        loading = true;
        getJson(URL + 'data__.json?l=' + want, function (r) {
            loading = false; loadAt = now() + 5000;
            var d = r && r.donnees;
            if (!d || d.format !== 3 || !d.points) { logOnce('data', 'unreadable data file'); return; }
            if (ready) { closeMap(); radar.near = []; radar.key = ''; own.near = []; own.at = 0; world.list = []; world.at = 0; }   // language changed
            lang = want; texts = d.textes || {};
            cats = d.categories; zones = d.zones; names = d.noms; places = d.cartes;
            cats.forEach(function (c) { DEFAULTS['cat_' + c.id] = c.defaut ? 1 : 0; });
            pins = d.points.map(function (p) { return { id: p[0], cat: p[1], zone: p[2], x: p[3], y: p[4], z: p[5], title: p[6], text: p[7], keys: p[8] ? p[8].split(' ') : [], my: p[9] === undefined ? p[4] : p[9], need: p[10] ? p[10].split(' ') : null, done: false }; });
            pins.forEach(function (p) { p.ngp = !!p.need && p.need.indexOf('ngplus') >= 0; });   // Nouvelle Partie+ seulement : jamais compte
            // A category is followed when the save says what is done in it; shops, healing items... are only places.
            pins.forEach(function (p) { if (p.keys.length) cats[p.cat].suivi = true; });
            (r.trouves || []).forEach(function (i) { found[i] = true; });
            refreshDone();
            ready = true;
            log(pins.length + ' points, ' + places.filter(Boolean).length + '/' + zones.length + ' districts placed, language ' + (want || '?') + ' -> ' + d.langue);
        }, 8000);
    }
    function catOn(i) { return option('cat_' + cats[i].id) >= 0.5; }
    function setFound(p, on) {
        if (on) found[p.id] = true; else delete found[p.id];
        getJson(URL + 'found__.json?' + (on ? 'add=' : 'del=') + p.id, function (r) { if (!r || !r.ok) log('mark not saved'); });
        refreshDone();
    }
    // Done = marked by hand, or recorded in the game's last save.
    function saved(p) { for (var i = 0; i < p.keys.length; i++) if (auto[p.keys[i]]) return true; return false; }
    function refreshDone() {
        var n = 0;
        pins.forEach(function (p) {
            p.done = !!found[p.id] || saved(p); if (p.done) n++;
            // Pas encore dans le monde (souvenir d'une quete pas finie) : cache partout, mais reste a faire.
            p.later = !!p.need && !p.done && !p.need.some(function (k) { return auto[k]; });
        });
        map.key = map.tipKey = ''; radar.key = '';
        return n;
    }
    var save = { at: 0, version: '', name: '', busy: false, open: false };
    function readSave(t) {
        var open = !!model('ui_stacks_game_states_map_active', false), opened = open && !save.open;
        save.open = open;
        if (save.busy || (!opened && t - save.at < 20000)) return;
        save.busy = true; save.at = t;
        getJson(URL + 'save__.json?v=' + save.version, function (r) {
            save.busy = false;
            if (!r || !r.ok || r.pareil || !r.faits) return;
            save.version = r.version; save.name = r.nom; auto = {};
            r.faits.forEach(function (k) { auto[k] = true; });
            log('save ' + r.nom + ': ' + refreshDone() + ' points already done');
        }, 8000);
    }
    function iconUrl(c) { return typeof c.icone === 'number' ? MARKERS + c.icone + '.png' : SYMBOLS + c.icone + '.svg'; }

    // ---------------------------------------------------------------- world metres -> map units (1080p)
    // Every district has its own scale and offset on the game's map (measured on the game's own markers, see extraire.js).
    function project(z, x, y, k) {
        var m = places[z], u = m && m[0], v = m && m[1];
        return m ? { x: u[0] * x + u[1] * y + u[2] * k + u[3], y: v[0] * x + v[1] * y + v[2] * k + v[3] } : null;
    }

    // ---------------------------------------------------------------- check against the game's own markers (log only)
    // Compares our points with the markers the game draws (their type is the number of our icons): after a game update
    // the log says whether the districts are still where we draw them.
    var check = { at: 0, count: 0 };
    function checkMarkers(t, factor) {
        if (t - check.at < 2000) return;
        check.at = t;
        var ours = {}, seen = 0, good = 0, worst = 0, drawn = Array.prototype.filter.call(document.querySelectorAll('.map-marker'), onScreen);
        if (!drawn.length || drawn.length === check.count) return;
        check.count = drawn.length;
        pins.forEach(function (p) {
            var type = cats[p.cat].icone, at = typeof type === 'number' ? project(p.zone, p.x, p.my, p.z) : null;
            if (at) (ours[type] = ours[type] || []).push(at);
        });
        drawn.forEach(function (node) {
            var type = (String(node.className).match(/map-marker--(\d+)/) || [])[1], x = parseFloat(node.style.left) / factor, y = parseFloat(node.style.top) / factor;
            if (!ours[type] || !finite(x + y) || !(x || y)) return;
            var gap = ours[type].reduce(function (least, at) { return Math.min(least, Math.sqrt(Math.pow(at.x - x, 2) + Math.pow(at.y - y, 2))); }, Infinity);
            seen++;
            if (gap < 4) { good++; worst = Math.max(worst, gap); }
        });
        if (seen) log('check: ' + good + '/' + seen + ' game markers where expected (largest gap ' + worst.toFixed(1) + ')');
    }

    // ---------------------------------------------------------------- RadarPlus (read only)
    var feed = { seq: -1, at: 0, p: null, rings: null };
    function readRadarPlus(t) {
        var st = null, p;
        try { if (window.RadarPlus && typeof window.RadarPlus.state === 'function') st = window.RadarPlus.state(); } catch (e) { }
        p = st && st.position;
        feed.rings = st && st.zoom && st.zoom.rings;
        if (!p || p.valid !== true || ![p.seq, p.x, p.y, p.wx, p.wy, p.wz, p.uiHeight].every(finite) || !(p.uiHeight >= 64)) {
            if (t - feed.at > 1000) feed.p = null;
            return;
        }
        if (p.seq !== feed.seq) { feed.seq = p.seq; feed.at = t; feed.p = p; }
        else if (t - feed.at > 1000) feed.p = null;
    }

    // ---------------------------------------------------------------- style
    var CSS =
        '.cc-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:14;pointer-events:none}' +
        '.cc-pin{position:absolute;width:1em;height:1em;margin-left:-.5em;margin-top:-.5em;border-radius:50%;' +
        'background-color:rgba(9,12,22,.85);border:.07em solid #fff;display:flex;align-items:center;justify-content:center;pointer-events:none}' +
        '.cc-pin--big{width:1.3em;height:1.3em;margin-left:-.65em;margin-top:-.65em}.cc-pin--found{opacity:.28}.cc-pin--aim{transform:scale(1.35);z-index:3}' +
        '.cc-icon{width:74%;height:74%;mask-position:center;mask-repeat:no-repeat;mask-size:100%;pointer-events:none}' +
        '.cc-tip{position:absolute;left:0;top:0;padding:.7vh 1.2vh;background-color:rgba(3,5,13,.92);border:.1vh solid rgba(232,232,232,.35);' +
        'color:#e8e8e8;font-size:1.9vh;line-height:2.5vh;width:42vh;pointer-events:none;z-index:60}' +
        '.cc-tip__name{font-weight:700}.cc-tip__text{font-size:1.7vh;line-height:2.3vh;margin-top:.5vh}' +
        '.cc-tip__sub{font-size:1.4vh;line-height:1.9vh;color:rgba(232,232,232,.6)}' +
        '.cc-panel{position:absolute;left:3vh;top:12vh;display:flex;flex-direction:row;align-items:flex-start;padding:1.2vh;background-color:rgba(3,5,13,.92);z-index:55;pointer-events:auto;' +
        'color:#e8e8e8;font-size:1.55vh;line-height:1.95vh}' +
        '.cc-col{width:38vh}.cc-col--right{margin-left:2.4vh;width:36vh}.cc-col--marks{margin-left:2.4vh;width:34vh}.cc-row__zone{color:rgba(232,232,232,.5);margin-left:.8vh}.cc-done{color:#7be08a}.cc-place{color:rgba(232,232,232,.5)}' +
        '.cc-total{font-size:4.4vh;line-height:5vh;font-weight:700;margin-bottom:.8vh}' +
        '.cc-zone{padding:.6vh .8vh;pointer-events:auto}.cc-zone:hover{background-color:rgba(232,232,232,.14)}.cc-zone--on{background-color:rgba(232,232,232,.1)}' +
        '.cc-zone__line{display:flex;flex-direction:row}.cc-bar{height:.5vh;margin-top:.4vh;background-color:rgba(232,232,232,.18)}' +
        '.cc-bar__fill{height:100%;background-color:#e8b84a}.cc-bar__fill--full{background-color:#7be08a}' +
        '.cc-row{display:flex;flex-direction:row;align-items:center;padding:.18vh .6vh;pointer-events:auto}' +
        '.cc-row:hover{background-color:rgba(232,232,232,.14)}.cc-row--off{opacity:.35}' +
        '.cc-row__icon{width:2vh;height:2vh;margin-right:1vh;mask-position:center;mask-repeat:no-repeat;mask-size:100%}' +
        '.cc-row__name{flex-grow:1}.cc-head{font-weight:700;margin-bottom:.6vh}' +
        '.cc-note{margin-top:.8vh;font-size:1.35vh;line-height:1.8vh;color:rgba(232,232,232,.6)}' +
        '.cc-button{display:flex;flex-direction:row;align-items:center}' +
        '.cc-radar{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2}' +
        '.cc-dot--far{opacity:.7}.cc-dot--deep{opacity:.45}' +
        '.cc-own{position:absolute;left:0;top:0;pointer-events:none}' +
        '.cc-world{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:hidden}' +
        '.cc-wm{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none}' +
        '.cc-wm__dist{position:absolute;left:-6vh;width:12vh;top:.75em;text-align:center;font-size:1.3vh;line-height:1.7vh;font-weight:700;' +
        'color:rgba(232,232,232,.95);text-shadow:.09vh .09vh rgba(23,23,23,.8);white-space:nowrap}' +
        '.cc-wm__text{font-size:1.3vh}' +
        '.cc-all__half.cc-row--cursor,.cc-row--cursor,.cc-zone--cursor{background-color:rgba(232,184,74,.35)}' +
        '.cc-all{display:flex;flex-direction:row;margin-bottom:.5vh}' +
        '.cc-all__half{width:50%;padding:.4vh .6vh;text-align:center;pointer-events:auto;border:.1vh solid rgba(232,232,232,.35)}' +
        '.cc-all__half:hover{background-color:rgba(232,232,232,.14)}' +
        '.cc-dot{position:absolute;left:0;top:0;width:1em;height:1em;margin-left:-.5em;margin-top:-.5em;border-radius:50%;background-color:rgba(9,12,22,.8);' +
        'display:flex;align-items:center;justify-content:center;pointer-events:none}' +
        '.cc-level{position:absolute;left:78%;width:50%;height:50%;background-color:#e8e8e8;mask-image:url("' + SYMBOLS + 'Icon/ICN_ARROW_DOWN.svg");' +
        'mask-position:center;mask-repeat:no-repeat;mask-size:100%}';
    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        var s = el('style');
        s.id = STYLE_ID; s.textContent = CSS;
        (document.head || document.body).appendChild(s);
    }
    function icon(cls, c) {
        var i = el('div', cls);
        i.style.maskImage = 'url("' + iconUrl(c) + '")'; i.style.backgroundColor = c.couleur;
        return i;
    }

    // ---------------------------------------------------------------- the map
    var map = { layer: null, host: null, wrap: null, key: '', font: '', tip: null, items: [], cursor: 0, panel: null, panelKey: '', open: false, button: null,
        lastClick: 0, lastPin: null, nodes: [], zone: -1 };
    function filterKey() { return cats.map(function (c, i) { return catOn(i) ? 1 : 0; }).join('') + option('found') + option('later_on'); }
    function buildPins(factor) {
        while (map.layer.firstChild) map.layer.removeChild(map.layer.firstChild);
        map.nodes = []; map.aimed = map.aimNode = null; map.cullKey = '';
        var mode = option('found'), later = option('later_on') >= 0.5;
        for (var i = 0; i < pins.length; i++) {
            var p = pins[i];
            if (!places[p.zone] || !catOn(p.cat) || (p.done && mode === 2) || (p.later && !later)) continue;
            var q = project(p.zone, p.x, p.my, p.z), c = cats[p.cat], n = el('div', 'cc-pin' + ((p.done && mode === 1) || p.later ? ' cc-pin--found' : '') + (c.id === 'grand_coffre' ? ' cc-pin--big' : ''));
            n.style.left = (q.x * factor).toFixed(1) + 'px'; n.style.top = (q.y * factor).toFixed(1) + 'px';
            n.style.borderColor = c.couleur;
            n.appendChild(icon('cc-icon', c));
            map.layer.appendChild(n);
            n.style.display = 'none';
            map.nodes.push({ p: p, n: n, x: q.x * factor, y: q.y * factor, on: false });
        }
        logOnce('map' + (map.nodes.length ? 1 : 0), 'map: ' + map.nodes.length + ' points shown, scale ' + factor.toFixed(3));
    }
    // Everything the open map needs from outside, asked about 30 times a second: our points near the crosshair go to the DLL,
    // which offers them to the game's own snapping; the mouse and the controller's buttons come back.
    var live = { pending: false, at: 0, ok: false, snap: false, x: -1, y: -1, lb: false, pad: -1, seen: 0 };
    var B = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, L3: 64, R3: 128, L2: 0x10000, R2: 0x20000, A: 0x1000, LSU: 0x40000, LSD: 0x80000 };
    function tickLive(t, scale, pos, bg, factor) {
        if (live.pending || t - live.at < 28) return;
        live.pending = true; live.at = t;
        var W = window.innerWidth, H = window.innerHeight, near = [];
        if (pos && bg && onPad() && model('ui_map_transforms_zoom_range', 1) !== 0) {
            map.nodes.forEach(function (o) {
                var dx = (pos.x + (bg.x + o.x) * scale) / W, dy = (pos.y + (bg.y + o.y) * scale) / H, d = dx * dx + dy * dy;
                if (d < 0.02) near.push({ o: o, d: d });
            });
            near.sort(function (a, b) { return a.d - b.d; });
        }
        getJson(URL + 'live__.json?n=' + t + '&v=' + [W, H, factor * 1080, bg ? bg.x : 0, bg ? bg.y : 0].map(function (v) { return v.toFixed(3); }).join(',') +
            '&p=' + near.slice(0, 8).map(function (q) { return q.o.x.toFixed(2) + ',' + q.o.y.toFixed(2); }).join(';'), function (r) {
            live.pending = false;
            live.ok = !!(r && r.ok);
            if (!live.ok) return;
            live.snap = r.snap; live.seen = now();
            if (r.offers > 0) logOnce('aimant', 'snapping: point offered to the game, aim gap ' + Math.sqrt(Math.max(0, r.gap)).toFixed(4));
            live.x = r.mx >= 0 ? r.mx * window.innerWidth : -1; live.y = r.my >= 0 ? r.my * window.innerHeight : -1;
            if (map.host) { mouseButton(!!r.lb); padButtons(r.pad); }
        }, 1000);
    }
    function over(n) {
        if (!n || !n.parentNode || live.x < 0) return false;
        var r = n.getBoundingClientRect();
        return live.x >= r.left && live.x <= r.right && live.y >= r.top && live.y <= r.bottom;
    }
    function clickPin(p, t) {   // two clicks: a single one belongs to the game (custom pins)
        if (map.lastPin === p && t - map.lastClick < 450) { map.lastPin = null; if (!saved(p)) setFound(p, !found[p.id]); }
        else { map.lastPin = p; map.lastClick = t; }
    }
    function fire(it, arg) {    // the DOM click and the DLL's button may both report one click
        var t = now();
        if (!it || t - (it.at || 0) < 500) return;
        it.at = t; it.act(arg);
    }
    function mouseButton(down) {
        if (down && !live.lb && !onPad() && map.panel && over(map.panel)) {
            for (var i = 0; i < map.items.length; i++) if (over(map.items[i].n)) { fire(map.items[i]); break; }
        }
        else if (down && !live.lb && !onPad() && map.aimed && !over(map.panel)) clickPin(map.aimed, now());
        live.lb = down;
    }

    // ---------------------------------------------------------------- the panel with a controller
    var pad = { last: 0, l3: false, key: null, next: 0 };
    // Every button of the map already does something, sticks and cross included: the panel uses the triggers.
    function togglePanel() { map.open = !map.open; map.panelKey = ''; map.cursor = 0; map.cursorId = 'oui'; }
    // Manette (R2 reste a Warp Anywhere, LB / RB servent a la carte du jeu) :
    // L2 maintenu ouvre ou ferme le panneau ; L2 tape sur un point le marque comme fait (ou annule).
    // Panneau ouvert : stick droit vers la gauche (monter) / la droite (descendre) pour choisir (maintenu, la liste defile), Croix (A) ou croix droite pour valider.
    function padButtons(now_) {
        var b = now_ > 0 ? now_ : 0, was = pad.last, t = now(), L = B.L2;
        pad.last = b;
        if (!onPad()) return;
        if ((b & L) && !(was & L)) { pad.since = t; pad.used = false; }
        if ((b & L) && !pad.used && t - pad.since > 500) { togglePanel(); pad.used = true; }
        if (!(b & L) && (was & L)) {
            if (!pad.used && !map.open && map.aimed && model('ui_stacks_game_states_map_active', false) && !saved(map.aimed)) setFound(map.aimed, !found[map.aimed.id]);
            pad.used = false;
        }
        var st = b & (B.LSU | B.LSD);
        if (map.open && map.items.length && st && st !== (B.LSU | B.LSD)) {
            var d = st === B.LSU ? -1 : 1;
            if (!(was & st)) { pad.stick = t; pad.rep = t; moveCursor(d); }
            else if (t - pad.stick > 380 && t - pad.rep > 110) { pad.rep = t; moveCursor(d); }
        }
        if (map.open && map.items.length && ((b & B.A) && !(was & B.A) || (b & B.RIGHT) && !(was & B.RIGHT))) fire(map.items[map.cursor]);
    }
    function moveCursor(d) {
        var n = map.items.length, old = map.items[map.cursor];
        if (old) old.n.classList.remove(old.cls);
        map.cursor = ((map.cursor || 0) + d + n) % n;
        map.cursorId = map.items[map.cursor].id;
        map.items[map.cursor].n.classList.add(map.items[map.cursor].cls);
    }

    // Controller: the crosshair sits in the middle of the screen while the map moves under it (1 = keyboard and mouse).
    function onPad() { return model('ui_input_active_controller_device', 1) !== 1; }
    function pointed(scale, pos, bg) {
        if (!onPad()) {         // the mouse: the nearest point under the cursor
            if (live.x < 0 || now() - live.seen > 1000 || over(map.panel) || over(map.button)) return null;
            var mx = (live.x - window.innerWidth / 2 - pos.x) / scale - bg.x, my = (live.y - window.innerHeight / 2 - pos.y) / scale - bg.y;
            var r = Math.max(parseFloat(map.font) * 0.62, window.innerHeight * 0.012 / scale), hit = null, hd = r * r;
            map.nodes.forEach(function (o) { var d = (o.x - mx) * (o.x - mx) + (o.y - my) * (o.y - my); if (d < hd) { hd = d; hit = o; } });
            return hit;
        }
        if (model('ui_map_context_menu_visible', false)) return null;   // the game's own marker is under the crosshair
        // The crosshair catches the nearest point and holds it a little further out, so it does not flicker between two.
        var cx = -pos.x / scale - bg.x, cy = -pos.y / scale - bg.y, H = window.innerHeight, best = null, bd = Math.pow(H * 0.04 / scale, 2), held = null;
        map.nodes.forEach(function (o) {
            var d = (o.x - cx) * (o.x - cx) + (o.y - cy) * (o.y - cy);
            if (o.p === map.aimed && d < Math.pow(H * 0.06 / scale, 2)) held = { o: o, d: d };
            if (d < bd) { bd = d; best = o; }
        });
        return held && !(best && bd < held.d * 0.35) ? held.o : best;
    }
    function aim(o, x, y) {
        var cross = map.cross && onScreen(map.cross) ? map.cross : (map.cross = findLive('.map-crosshair')), p = o ? o.p : null;
        if (map.aimed !== p) {
            if (map.aimNode) map.aimNode.classList.remove('cc-pin--aim');
            map.aimed = p; map.aimNode = o ? o.n : null;
            if (o) o.n.classList.add('cc-pin--aim');
        }
        // Without the DLL's snapping the reticle at least shows what is pointed at.
        if (cross) style(cross, 'transform', o && onPad() && !live.snap ? 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)' : '');
    }
    function updateTip(scale) {
        var bg = model('ui_map_bg_bounds', null), pos = model('ui_map_transforms_position', null), pad = onPad();
        var o = bg && pos ? pointed(scale, pos, bg) : null, W = window.innerWidth, H = window.innerHeight;
        var dx = o ? pos.x + (bg.x + o.x) * scale : 0, dy = o ? pos.y + (bg.y + o.y) * scale : 0;
        aim(o, dx, dy);
        if (!o) { show(map.tip, false); return; }
        var p = o.p, c = cats[p.cat], hp = playerPos(), key = p.id + p.done + pad + (hp ? Math.round((p.y - hp[1]) / 10) : '');
        if (map.tipKey !== key) {
            map.tipKey = key; map.tip.textContent = '';
            map.tip.appendChild(el('div', 'cc-tip__name', p.title || c.nom));
            map.tip.appendChild(el('div', 'cc-tip__sub', (p.title ? c.nom + ' - ' : '') + names[p.zone]));
            if (c.description && !(p.text && p.title)) map.tip.appendChild(el('div', 'cc-tip__text', c.description));
            if (p.text) map.tip.appendChild(el('div', 'cc-tip__text', p.text));
            // La carte ne montre pas les etages : on dit si le point est bien plus haut ou plus bas que le joueur.
            var me = p.my === p.y && playerPos(), dy = me ? Math.round(p.y - me[1]) : 0;   // pas pour les interieurs (niveaux a part)
            if (Math.abs(dy) >= 10) map.tip.appendChild(el('div', 'cc-tip__sub', tx(dy < 0 ? 'bas' : 'haut', Math.abs(dy))));
            var how = pad ? 'L2 / LT' : tx('double_clic');
            if (p.later) map.tip.appendChild(el('div', 'cc-tip__sub', tx(p.ngp ? 'ngplus' : 'plus_tard')));
            map.tip.appendChild(el('div', 'cc-tip__sub' + (p.done ? ' cc-done' : ''), saved(p) ? tx('sauve') :
                found[p.id] ? tx('marque', how) : tx('marquer', how)));
        }
        // To the right of the point, or to its left near the edge; upwards in the lower half.
        var x = W / 2 + dx, y = H / 2 + dy, gap = H * (pad ? 0.065 : 0.025);
        style(map.tip, 'transform', 'translate(' + (x > W - H * 0.55 ? x - gap - H * 0.444 : x + gap).toFixed(0) + 'px,' + y.toFixed(0) + 'px) translateY(' + (y > H * 0.6 ? -100 : 0) + '%)');
        show(map.tip, true);
    }
    function percent(g, n) { return n ? Math.floor(g * 100 / n) : 0; }
    function bar(g, n) {
        var b = el('div', 'cc-bar'), f = el('div', 'cc-bar__fill' + (n && g === n ? ' cc-bar__fill--full' : ''));
        f.style.width = (n ? g * 100 / n : 0).toFixed(1) + '%'; b.appendChild(f);
        return b;
    }
    function onClick(n, f) { n.addEventListener('click', function (e) { f(); if (e && e.stopPropagation) e.stopPropagation(); }); }
    function hook(n, id, cls, act) { var it = { id: id, n: n, cls: cls, act: act }; map.items.push(it); onClick(n, function () { fire(it); }); return it; }
    function setAll(on) { cats.forEach(function (c, i) { if (catOn(i) !== on) setToggle('cat_' + c.id, on); }); }
    function buildPanel() {
        remove(map.panel);
        // Per category (in the chosen district) and per district (what the save follows, fights apart).
        var total = {}, got = {}, zt = {}, zg = {}, all = 0, done = 0, sel = map.zone;
        pins.forEach(function (p) {
            var c = cats[p.cat];
            if (p.ngp && !p.done) return;
            if (sel < 0 || p.zone === sel) { total[p.cat] = (total[p.cat] || 0) + 1; if (p.done) got[p.cat] = (got[p.cat] || 0) + 1; }
            if (!c.suivi || c.hors || (!p.keys.length && !p.done)) return;
            zt[p.zone] = (zt[p.zone] || 0) + 1; all++;
            if (p.done) { zg[p.zone] = (zg[p.zone] || 0) + 1; done++; }
        });
        map.panel = el('div', 'cc-panel'); map.items = [];
        var left = el('div', 'cc-col'), right = el('div', 'cc-col cc-col--right');
        left.appendChild(el('div', 'cc-head', upper(sel < 0 ? tx('ville') : names[sel])));
        var allRow = el('div', 'cc-all'), yes = el('div', 'cc-all__half', tx('cocher')), no = el('div', 'cc-all__half', tx('decocher'));
        allRow.appendChild(yes); allRow.appendChild(no); left.appendChild(allRow);
        hook(yes, 'oui', 'cc-row--cursor', function () { setAll(true); }); hook(no, 'non', 'cc-row--cursor', function () { setAll(false); });
        cats.forEach(function (c, i) {
            if (!total[i]) return;
            var r = el('div', 'cc-row' + (catOn(i) ? '' : ' cc-row--off')), g = got[i] || 0, full = c.suivi && g === total[i];
            r.appendChild(icon('cc-row__icon', c));
            r.appendChild(el('div', 'cc-row__name', c.nom));
            r.appendChild(el('div', full ? 'cc-done' : c.suivi ? '' : 'cc-place', c.suivi || g ? g + ' / ' + total[i] : String(total[i])));
            hook(r, 'c' + c.id, 'cc-row--cursor', function () { setToggle('cat_' + c.id, !catOn(i)); });
            left.appendChild(r);
        });
        left.appendChild(el('div', 'cc-note', tx(onPad() ? 'aide_manette' : 'aide_souris')));
        right.appendChild(el('div', 'cc-head', upper(tx('progression'))));
        right.appendChild(el('div', 'cc-total', percent(done, all) + ' %'));
        function zone(i, name, g, n) {
            var r = el('div', 'cc-zone' + (sel === i ? ' cc-zone--on' : '')), l = el('div', 'cc-zone__line');
            l.appendChild(el('div', 'cc-row__name', name));
            l.appendChild(el('div', g === n ? 'cc-done' : '', g + ' / ' + n + '  (' + percent(g, n) + ' %)'));
            r.appendChild(l); r.appendChild(bar(g, n));
            hook(r, 'z' + i, 'cc-zone--cursor', function () { map.zone = i; map.zoneAt = now(); map.panelKey = ''; });
            right.appendChild(r);
        }
        zone(-1, tx('ville'), done, all);
        zones.forEach(function (z, i) { if (zt[i]) zone(i, names[i], zg[i] || 0, zt[i]); });
        right.appendChild(el('div', 'cc-note', tx(save.name ? 'note_sauvegarde' : 'sans_sauvegarde')));
        // Points marques a la main (double-clic / L2) : liste pour les retrouver et les demarquer.
        var marks = el('div', 'cc-col cc-col--marks'), mine = pins.filter(function (p) { return found[p.id] && (sel < 0 || p.zone === sel); }), PAGE = 14;
        mine.sort(function (a, b) { return a.zone - b.zone || a.cat - b.cat || String(a.title).localeCompare(String(b.title)); });
        var pages = Math.max(1, Math.ceil(mine.length / PAGE)); map.markPage = (map.markPage || 0) % pages;
        marks.appendChild(el('div', 'cc-head', upper(tx('a_la_main', mine.length))));
        mine.slice(map.markPage * PAGE, map.markPage * PAGE + PAGE).forEach(function (p) {
            var c = cats[p.cat], r = el('div', 'cc-row');
            r.appendChild(icon('cc-row__icon', c));
            r.appendChild(el('div', 'cc-row__name', p.title || c.nom));
            if (sel < 0) r.appendChild(el('div', 'cc-row__zone', names[p.zone]));
            hook(r, 'm' + p.id, 'cc-row--cursor', function () { setFound(p, false); map.panelKey = ''; });
            marks.appendChild(r);
        });
        if (pages > 1) {
            var more = el('div', 'cc-row', tx('page', map.markPage + 1, pages));
            hook(more, 'mpage', 'cc-row--cursor', function () { map.markPage = (map.markPage + 1) % pages; map.panelKey = ''; });
            marks.appendChild(more);
        }
        marks.appendChild(el('div', 'cc-note', !mine.length ? tx(sel < 0 ? 'aucun' : 'aucun_ici') :
            tx(onPad() ? 'demarquer_manette' : 'demarquer_souris') + (sel < 0 ? '' : ' ' + tx('ce_quartier'))));
        if (onPad()) {          // the rows change with the district: stay on the same one
            map.cursor = Math.min(map.cursor || 0, map.items.length - 1);
            map.items.forEach(function (it, i) { if (it.id === map.cursorId) map.cursor = i; });
            moveCursor(0);
        }
        map.panel.appendChild(left); map.panel.appendChild(right); map.panel.appendChild(marks);
        map.wrap.appendChild(map.panel);
    }
    function makeButton() {
        var b = el('div', 'action-callout action-callout--interactive cc-button'), pressed = 0;
        map.label = el('div', 'action-callout__label action-callout__label--right', NAME); b.appendChild(map.label);
        function press() { var t = now(); if (t - pressed < 400) return; pressed = t; togglePanel(); }
        b.addEventListener('click', press);
        b.addEventListener('mouseup', press);
        b.addEventListener('mouseenter', function () { b.classList.add('action-callout--hovered'); });
        b.addEventListener('mouseleave', function () { b.classList.remove('action-callout--hovered'); });
        return b;
    }
    function ensureButton() {
        var copies = document.querySelectorAll('.cc-button'), bar = null, sets = document.querySelectorAll('.action-callout-set--absolute');
        for (var i = 0; i < copies.length; i++) if (copies[i] !== map.button) remove(copies[i]);
        for (var j = 0; j < sets.length && !bar; j++) {
            var cs = sets[j].querySelectorAll('.action-callout--interactive');
            for (var k = 0; k < cs.length; k++) if ((cs[k].getAttribute('data-bind-click') || '').indexOf('map_toggle_legend') !== -1) { bar = sets[j]; break; }
        }
        if (!bar || !onScreen(bar)) return;
        if (!map.button) map.button = makeButton();
        // FastTravelPlus keeps its own button first in the bar; ours goes last so neither moves the other.
        if (map.button.parentNode !== bar) bar.appendChild(map.button);
        var text = onPad() ? tx('maintenu') + '  ' + NAME : NAME;
        if (map.label.textContent !== text) map.label.textContent = text;
    }
    function closeMap() {
        aim(null, 0, 0); map.cross = null;
        [map.layer, map.tip, map.panel, map.button].forEach(remove);
        map.layer = map.tip = map.panel = map.host = null;
        map.key = map.font = map.panelKey = map.tipKey = ''; map.nodes = [];
    }
    // The panel follows the district the game's map selects (or the one the player is in, at first).
    // Quartier du jeu -> notre zone, par son nom (retenu : les noms ne sont connus que carte ouverte).
    var districts = {};
    function districtZone(id) {
        if (!finite(id) || id < 0) return -1;
        var n = model('ui_map_district_images_' + id + '_name', ''), raw = n && typeof n === 'object' ? (n.translation || n.value || '') : n;
        var text = String(raw || '').toLowerCase(), hit = -1;
        names.forEach(function (name, i) { var m = String(name).toLowerCase(); if (text && (m === text || zones[i].toLowerCase() === text || text.indexOf(zones[i].slice(5)) !== -1)) hit = i; });
        if (hit >= 0) districts[id] = hit;
        return id in districts ? districts[id] : -1;
    }
    // Zone ou se trouve le joueur : celle des points les plus proches (hauteur comprise), les plus proches comptant davantage.
    // Pas le numero de quartier du jeu : il ne suit pas la meme numerotation que ses noms (Central pris pour L'Inconnu).
    function playerZone(me) {
        var near = [];
        pins.forEach(function (p) { var d = (p.x - me[0]) * (p.x - me[0]) + (p.z - me[2]) * (p.z - me[2]) + (p.y - me[1]) * (p.y - me[1]); if (near.length < 9 || d < near[8].d) { near.push({ z: p.zone, d: d }); near.sort(function (a, b) { return a.d - b.d; }); near.length = Math.min(near.length, 9); } });
        var votes = {}, best = -1; near.forEach(function (o) { votes[o.z] = (votes[o.z] || 0) + 1 / (Math.sqrt(o.d) + 5); if (best < 0 || votes[o.z] > votes[best]) best = o.z; });
        return best;
    }
    function followDistrict() {
        var id = model('ui_map_district_info_selected_district_id', -1);
        if (!finite(id) || id < 0) id = model('ui_map_hovered_district_id', -1);
        if (id === map.gameDistrict) return;
        map.gameDistrict = id;
        if (!finite(id) || id < 0 || now() - (map.zoneAt || 0) < 1500) return;
        var hit = districtZone(id), n = model('ui_map_district_images_' + id + '_name', ''), raw = n && typeof n === 'object' ? (n.translation || n.value || '') : n;
        logOnce('quartier' + id, 'map district: ' + id + ' "' + raw + '" -> ' + (hit < 0 ? 'unknown' : names[hit]));
        if (hit >= 0 && hit !== map.zone) { map.zone = hit; map.panelKey = ''; }
    }
    // Only the pins near the screen are drawn: the whole city at once is too much for the map.
    function cull(scale) {
        var pos = model('ui_map_transforms_position', null), bg = model('ui_map_bg_bounds', null);
        if (!pos || !bg || !map.nodes.length) return;
        var key = [pos.x, pos.y, scale, map.nodes.length].map(function (v) { return Math.round(v); }).join(',') + scale.toFixed(3);
        if (key === map.cullKey) return;
        map.cullKey = key;
        var W = window.innerWidth * 0.62, H = window.innerHeight * 0.62, shown = 0;
        for (var i = 0; i < map.nodes.length; i++) {
            var o = map.nodes[i], on = Math.abs(pos.x + (bg.x + o.x) * scale) < W && Math.abs(pos.y + (bg.y + o.y) * scale) < H;
            if (on !== o.on) { o.on = on; o.n.style.display = on ? '' : 'none'; }
            if (on) shown++;
        }
        map.shown = shown;
    }
    function updateMap() {
        if (!model('ui_stacks_game_states_map_active', false) || option('map_on') < 0.5) {
            if (map.host || (map.button && map.button.parentNode)) closeMap();
            return;
        }
        ensureStyle(); ensureButton();
        var host = map.host && onScreen(map.host) ? map.host : findLive('.map-view__container');
        if (!host) return;
        if (host !== map.host || !map.layer || map.layer.parentNode !== host) {
            var stale = document.querySelectorAll('.cc-layer,.cc-tip,.cc-panel');
            for (var i = 0; i < stale.length; i++) remove(stale[i]);
            map.host = host; map.panel = null; map.key = map.font = map.panelKey = map.tipKey = '';
            // A l'ouverture : toute la ville. Le quartier deja choisi par le jeu ne compte pas, seulement ceux choisis ensuite.
            map.zone = -1; map.zoneAt = 0;
            var gid = model('ui_map_district_info_selected_district_id', -1);
            map.gameDistrict = finite(gid) && gid >= 0 ? gid : model('ui_map_hovered_district_id', -1);
            map.layer = el('div', 'cc-layer'); host.appendChild(map.layer);
            map.tip = el('div', 'cc-tip'); show(map.tip, false);
            map.wrap = findLive('.map-view-wrapper__elements') || document.body;
            map.wrap.appendChild(map.tip);
        }
        var scale = model('ui_map_transforms_scale', 1), range = model('ui_map_transforms_zoom_range', 1);
        if (!finite(scale) || scale <= 0) scale = 1;
        var factor = (feed.p ? feed.p.uiHeight : window.innerHeight) / 1080;
        checkMarkers(now(), factor);
        tickLive(now(), scale, model('ui_map_transforms_position', null), model('ui_map_bg_bounds', null), factor);
        var key = filterKey() + '|' + factor.toFixed(4) + onPad();
        if (key !== map.key) { map.key = key; map.panelKey = ''; buildPins(factor); }
        // The pins live in the zoomed layer: one font size keeps them all the same size on screen.
        var font = (window.innerHeight * (range === 0 ? 0.013 : range === 2 ? 0.03 : 0.022) * clamp(option('size'), 40, 250) / 100 / scale).toFixed(3) + 'px';
        if (font !== map.font) { map.font = font; map.layer.style.fontSize = font; }
        cull(scale);
        updateTip(scale);
        if (map.open) followDistrict();
        if (map.open && (!map.panel || map.panelKey !== key)) { map.panelKey = key; buildPanel(); }
        else if (!map.open && map.panel) { remove(map.panel); map.panel = null; }
    }

    // ---------------------------------------------------------------- the radar (needs RadarPlus for the position)
    var radar = { layer: null, sonar: null, dots: [], near: [], nearAt: 0, key: '', font: '', w: 0, h: 0, sizeAt: 0, findAt: 0 };
    // The HUD's rotation, in radians: a number of degrees, or the text of a CSS rotate(...).
    function angle(given) {
        var text = finite(given) ? 'rotate(' + given + 'deg)' : String(given || ''), start = text.indexOf('rotate');
        var amount = start < 0 ? NaN : parseFloat(text.slice(text.indexOf('(', start) + 1));
        if (!finite(amount)) return null;
        if (/turn\s*\)/.test(text)) return amount * Math.PI * 2;
        return /rad\s*\)/.test(text) ? amount : amount * Math.PI / 180;
    }
    function mountRadar(t) {
        if (radar.sonar && onScreen(radar.sonar) && radar.layer && radar.layer.parentNode === radar.sonar) return true;
        if (t - radar.findAt < 500) return false;
        radar.findAt = t;
        var c = findLive('.sonar-container'), s = c && c.querySelector('.sonar');
        if (!s) return false;
        var stale = document.querySelectorAll('.cc-radar');
        for (var k = 0; k < stale.length; k++) remove(stale[k]);
        ensureStyle();
        radar.sonar = s; radar.dots = []; radar.font = ''; radar.w = 0;
        radar.layer = el('div', 'cc-radar'); s.appendChild(radar.layer);
        logOnce('radar', 'radar ready');
        return true;
    }
    // Reading a size makes the engine lay out the HUD: once in a while, not every frame.
    function measureRadar(t) {
        if (radar.w && t - radar.sizeAt < 30000) return true;
        if (!radar.w && t - radar.sizeAt < 500) return false;
        radar.sizeAt = t;
        var w = radar.sonar.offsetWidth, h = radar.sonar.offsetHeight;
        if (!(w > 0 && h > 0)) return radar.w > 0;
        radar.w = w; radar.h = h;
        try { var b = radar.sonar.getBoundingClientRect(); if (b.width > 0) own.rect = { x: b.left, y: b.top, w: b.width, h: b.height }; } catch (e) { }
        return true;
    }
    function makeDot() {
        var n = el('div', 'cc-dot'), i = el('div', 'cc-icon'), l = el('div', 'cc-level');
        n.appendChild(i); n.appendChild(l); radar.layer.appendChild(n);
        return { n: n, i: i, l: l, cat: -1 };
    }
    // ---------------------------------------------------------------- radar de secours
    // La ou le jeu n'affiche pas de minimap (lieux sans carte), un cercle a la meme place, tourne comme la camera.
    var own = { layer: null, disc: null, dots: [], rect: null, at: 0, near: [] };
    function updateOwnRadar(t) {
        // Seulement la ou il manque : la minimap du jeu est a l'ecran mais RadarPlus n'a pas la position (parking souterrain...).
        // Dessine dans la minimap du jeu : il disparait avec elle (menus, chargements, cinematiques).
        var need = !!window.RadarPlus && option('radar_on') >= 0.5 && model('hud_sonar_visible', false) && !model('ui_stacks_game_states_map_active', false) && !feed.p;
        if (need) askCamera(t);
        var r = world.data, me = need ? playerPos() : null, fresh = r && t - world.got <= 1000;
        var why = !need ? 'not needed here' : !r ? 'camera never received' : !fresh ? 'RadarPlus camera silent' : !me ? 'player position unknown' : 'active';
        if (why !== own.why) { own.why = why; log('fallback radar: ' + why + (me ? ' (player ' + me.map(function (v) { return Math.round(v); }).join(',') + ')' : '')); }
        if (why !== 'active' || !mountRadar(t) || !measureRadar(t)) { if (own.layer) show(own.layer, false); return; }
        if (!own.layer || own.layer.parentNode !== radar.sonar) {
            ensureStyle(); remove(own.layer);
            own.layer = el('div', 'cc-own'); own.dots = [];
            radar.sonar.appendChild(own.layer);
        }
        var side = Math.min(radar.w, radar.h), half = side * RING_FRACTION / 2, ring = feed.rings && feed.rings[0] > 0 ? feed.rings[0] : 40, ppm = half / ring, rim = half * 0.97;
        style(own.layer, 'width', radar.w + 'px'); style(own.layer, 'height', radar.h + 'px');
        var font = (side * 0.105 * clamp(option('radar_size'), 40, 250) / 100).toFixed(2) + 'px'; style(own.layer, 'fontSize', font);
        show(own.layer, true);
        // Camera : la droite de l'ecran et le regard, lus dans la matrice (clip = [x y z 1] * m).
        var m = r.m, rx = m[0], rz = m[8], fx = m[3], fz = m[11], rl = Math.sqrt(rx * rx + rz * rz) || 1, fl = Math.sqrt(fx * fx + fz * fz) || 1;
        rx /= rl; rz /= rl; fx /= fl; fz /= fl;
        var height = clamp(option('radar_height'), 3, 300);
        if (t - own.at > 250) {
            own.at = t; var list = [];
            for (var i = 0; i < pins.length; i++) {
                var q = pins[i], dx = q.x - me[0], dz = q.z - me[2], d = dx * dx + dz * dz, deep = Math.abs(q.y - me[1]) > height;
                if (d < 9 * ring * ring && !q.done && !q.later && catOn(q.cat)) list.push({ q: q, d: d, deep: deep });
            }
            list.sort(function (a, c) { return a.d - c.d; });
            own.near = list.slice(0, 30);
        }
        var used = 0;
        for (var j = own.near.length - 1; j >= 0; j--) {
            var o = own.near[j].q, ex = o.x - me[0], ez = o.z - me[2];
            var X = (ex * rx + ez * rz) * ppm, Y = -(ex * fx + ez * fz) * ppm, out = X * X + Y * Y > rim * rim;
            if (out) { var k = rim / Math.sqrt(X * X + Y * Y); X *= k; Y *= k; }
            var dot = own.dots[used];
            if (!dot) { var n = el('div', 'cc-dot'), ic = el('div', 'cc-icon'), lv = el('div', 'cc-level'); n.appendChild(ic); n.appendChild(lv); own.layer.appendChild(n); dot = own.dots[used] = { n: n, i: ic, l: lv, cat: -1 }; }
            used++;
            var cls = 'cc-dot' + (out ? ' cc-dot--far' : '') + (own.near[j].deep ? ' cc-dot--deep' : '');
            if (dot.cls !== cls) { dot.cls = cls; dot.n.className = cls; }
            if (dot.cat !== o.cat) { dot.cat = o.cat; dot.i.style.maskImage = 'url("' + iconUrl(cats[o.cat]) + '")'; dot.i.style.backgroundColor = cats[o.cat].couleur; }
            style(dot.n, 'transform', 'translate(' + (radar.w / 2 + X).toFixed(1) + 'px,' + (radar.h / 2 + Y).toFixed(1) + 'px)' + (out ? ' scale(.75)' : ''));
            var dy = o.y - me[1], lvl = dy > 4 ? 1 : dy < -4 ? -1 : 0;
            show(dot.l, lvl !== 0);
            if (lvl) { style(dot.l, 'top', lvl > 0 ? '-12%' : '62%'); style(dot.l, 'transform', lvl > 0 ? 'rotate(180deg)' : 'none'); }
            show(dot.n, true);
        }
        for (var h = used; h < own.dots.length; h++) show(own.dots[h].n, false);
        own.shown = used;
    }
    function updateRadar(t) {
        updateOwnRadar(t);
        var p = feed.p, rings = feed.rings, north = angle(model('hud_sonar_rotation', ''));
        if (option('radar_on') < 0.5 || !p || !rings || north === null || model('ui_stacks_game_states_map_active', false) ||
            !model('hud_sonar_visible', false)) {
            if (radar.layer) show(radar.layer, false);
            if (model('hud_sonar_visible', false) && !model('ui_stacks_game_states_map_active', false) && option('radar_on') >= 0.5)
                logOnce('wait', 'radar waiting: position ' + !!p + ', range ' + !!rings + ', north ' + (north !== null));
            return;
        }
        if (!mountRadar(t) || !measureRadar(t)) return;
        var ring = model('hud_sonar_in_combat', false) ? rings[2] : rings[0];
        if (!(ring > 0)) ring = 40;
        var side = Math.min(radar.w, radar.h), half = side * RING_FRACTION / 2, ppm = half / ring, rim = half * 0.97;
        var square = menu('radarplus', 'radar_shape') > 0, locked = menu('radarplus', 'radar_north_up') === 1;
        var height = clamp(option('radar_height'), 3, 300), far = clamp(option('radar_far'), 0, 2000), key = [filterKey(), ring, height, far, square].join('|');
        function inside(X, Y) { return square ? Math.max(Math.abs(X), Math.abs(Y)) <= rim : X * X + Y * Y <= rim * rim; }
        // Who is near changes slowly; where they sit on the radar is worked out every time.
        if (t - radar.nearAt > 250 || key !== radar.key) {
            radar.nearAt = t; radar.key = key;
            var reach = Math.max(ring * (square ? 1.5 : 1.1) + 5, far), list = [], beyond = 0;
            for (var i = 0; i < pins.length; i++) {
                var q = pins[i], dx = q.x - p.wx, dz = q.z - p.wz, d = dx * dx + dz * dz;
                // Bien plus haut ou plus bas (sous-sol, toit) : montre quand meme jusqu'a trois fois la portee (au bord au-dela du cercle), estompe, avec sa fleche.
                var deep = Math.abs(q.y - p.wy) > height;
                if (d < reach * reach && (!deep || d < 9 * ring * ring) && !q.done && !q.later && catOn(q.cat)) list.push({ q: q, d: d, deep: deep });
            }
            list.sort(function (a, b) { return a.d - b.d; });
            radar.near = list.filter(function (o) { return o.d < ring * ring * 0.9 || ++beyond <= FAR_MAX; }).slice(0, RADAR_MAX);
        }
        show(radar.layer, true);
        var font = (side * 0.105 * clamp(option('radar_size'), 40, 250) / 100).toFixed(2) + 'px';
        if (radar.font !== font) { radar.font = font; radar.layer.style.fontSize = font; }
        var cs = locked ? 1 : Math.cos(north), sn = locked ? 0 : Math.sin(north), used = 0, rimmed = 0;
        // Furthest first: the nearest points are drawn on top.
        for (var j = radar.near.length - 1; j >= 0; j--) {
            var o = radar.near[j].q, ex = o.x - p.wx, ez = o.z - p.wz, ax = (COS * ex + SIN * ez) * ppm, ay = (SIN * ex - COS * ez) * ppm;
            var X = ax * cs - ay * sn, Y = ax * sn + ay * cs, out = !inside(X, Y);
            if (out) {
                if (!(far > 0) || radar.near[j].d > far * far) continue;
                var k = rim / (square ? Math.max(Math.abs(X), Math.abs(Y)) : Math.sqrt(X * X + Y * Y));
                X *= k; Y *= k; rimmed++;
            }
            var dot = radar.dots[used] || (radar.dots[used] = makeDot());
            used++;
            var cls = 'cc-dot' + (out ? ' cc-dot--far' : '') + (radar.near[j].deep ? ' cc-dot--deep' : '');
            if (dot.cls !== cls) { dot.cls = cls; dot.n.className = cls; }
            if (dot.cat !== o.cat) {
                dot.cat = o.cat;
                dot.i.style.maskImage = 'url("' + iconUrl(cats[o.cat]) + '")'; dot.i.style.backgroundColor = cats[o.cat].couleur;
            }
            style(dot.n, 'transform', 'translate(' + (radar.w / 2 + X).toFixed(1) + 'px,' + (radar.h / 2 + Y).toFixed(1) + 'px)' + (out ? ' scale(.75)' : ''));
            var dy = o.y - p.wy, lv = dy > 4 ? 1 : dy < -4 ? -1 : 0;
            show(dot.l, lv !== 0);
            if (lv) { style(dot.l, 'top', lv > 0 ? '-12%' : '62%'); style(dot.l, 'transform', lv > 0 ? 'rotate(180deg)' : 'none'); }
            show(dot.n, true);
        }
        for (var h = used; h < radar.dots.length; h++) show(radar.dots[h].n, false);
        radar.shown = used; radar.rimmed = rimmed;
        var deeps = radar.near.filter(function (o) { return o.deep; }).length;
        logOnce('deep' + deeps + Math.round(p.wx / 50) + Math.round(p.wz / 50), 'radar: ' + deeps + ' point(s) on another floor, player at ' + [p.wx, p.wy, p.wz].map(function (v) { return Math.round(v); }).join(','));
        logOnce('dots' + (used ? 1 : 0), 'radar: ' + used + ' points, ' + rimmed + ' on the edge, range ' + ring + ' m, size ' + radar.w + 'x' + radar.h);
    }

    // ---------------------------------------------------------------- in the world (RadarPlus reports the game's camera)
    // clip = [x y z 1] * m, like the game's own floating markers; drawn in the same layer, under its prompts.
    var world = { layer: null, list: [], at: 0, marks: [], pending: false, data: null, got: 0, findAt: 0 };
    function askCamera(t) {
        if (world.pending) return;
        world.pending = true;
        getJson('coui://base/__radarplus_world__.json?n=' + t, function (r) {
            world.pending = false;
            if (r && r.installed === true && r.m && r.m.length === 16 && r.m.every(finite) && !(r.ageMs > 1000)) { world.data = r; world.got = now(); if (world.camWhy) { world.camWhy = ''; log('RadarPlus camera: available again'); } }
            else { var c = r ? (r.installed ? (r.ageMs > 1000 ? 'too old' : 'incomplete') : 'not installed') : 'no answer';
                if (c !== world.camWhy) { world.camWhy = c; log('RadarPlus camera: ' + c + (r ? ' (age ' + r.ageMs + ' ms)' : '')); } }
        }, 500);
    }
    function mountWorld(t) {
        if (world.layer && onScreen(world.layer)) return true;
        if (t - world.findAt < 500) return false;
        world.findAt = t;
        var host = findLive('.hud__world-tracking');
        if (!host) return false;
        var stale = document.querySelectorAll('.cc-world');
        for (var i = 0; i < stale.length; i++) remove(stale[i]);
        ensureStyle();
        world.layer = el('div', 'cc-world'); world.marks = [];
        host.insertBefore(world.layer, host.firstChild);
        return true;
    }
    function makeMark() {
        var n = el('div', 'cc-wm'), d = el('div', 'cc-dot'), i = el('div', 'cc-icon'), l = el('div', 'cc-wm__dist');
        d.appendChild(i); n.appendChild(d); n.appendChild(l); world.layer.appendChild(n);
        return { n: n, i: i, l: l, cat: -1, text: '' };
    }
    // Centre de la camera : le point que la matrice envoie en x = y = w = 0 (clip = [x y z 1] * m).
    function cameraPos(m) {
        if (!m) return null;
        var a = [m[0], m[4], m[8]], b = [m[1], m[5], m[9]], c = [m[3], m[7], m[11]], k = [-m[12], -m[13], -m[15]];
        function det(u, v, w) { return u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]); }
        var D = det(a, b, c); if (!(Math.abs(D) > 1e-12)) return null;
        function col(i) { var r = [a.slice(), b.slice(), c.slice()]; r[0][i] = k[0]; r[1][i] = k[1]; r[2][i] = k[2]; return det(r[0], r[1], r[2]) / D; }
        var p = [col(0), col(1), col(2)];
        return p.every(finite) ? p : null;
    }
    // Position du joueur : RadarPlus, sinon (lieux sans quartier, comme le parking souterrain) la camera, juste derriere lui.
    function playerPos() {
        var r = world.data, p = r && r.player;
        if (p && p.length === 3 && p.every(finite)) return p;
        if (feed.p) return [feed.p.wx, feed.p.wy, feed.p.wz];
        if (r && now() - world.got < 1500) { var c = cameraPos(r.m); if (c) { logOnce('camerapos', 'player position worked out from the camera'); return c; } }
        return null;
    }
    function updateWorld(t) {
        // Pas besoin de la minimap du jeu (absente dans certains lieux, comme le parking souterrain) : la camera suffit.
        if (option('world_on') < 0.5 || model('ui_stacks_game_states_map_active', false) ||
            model('hud_settings_hide_player_hud', false) || (option('world_combat') < 0.5 && model('hud_sonar_in_combat', false)) || !window.RadarPlus) {
            if (world.layer) show(world.layer, false);
            return;
        }
        askCamera(t);
        var r = world.data, me = playerPos();
        if (!r || !me || t - world.got > 1000 || !mountWorld(t)) { if (world.layer) show(world.layer, false); return; }
        var range = clamp(option('world_range'), 10, 500), key = filterKey() + range, height = clamp(option('radar_height'), 3, 300);
        if (t - world.at > 250 || key !== world.key) {
            world.at = t; world.key = key; world.list = [];
            var only = option('world_zone') >= 0.5 ? playerZone(me) : -1;
            if (only !== world.zone) { world.zone = only; if (only >= 0) logOnce('decor' + only, 'world: player district ' + names[only]); }
            pins.forEach(function (p) {
                var dx = p.x - me[0], dz = p.z - me[2], d = dx * dx + dz * dz;
                if (d < range * range && Math.abs(p.y - me[1]) <= height && !p.done && !p.later && catOn(p.cat) && (only < 0 || p.zone === only)) world.list.push({ p: p, d: d });
            });
            world.list.sort(function (a, b) { return a.d - b.d; });
            world.list = world.list.slice(0, clamp(option('world_max'), 1, 60));
        }
        show(world.layer, true);
        var m = r.m, W = window.innerWidth, H = window.innerHeight, used = 0, font = (H * 0.03 * clamp(option('world_size'), 40, 250) / 100).toFixed(1) + 'px';
        if (world.font !== font || world.sized !== world.layer) { world.font = font; world.sized = world.layer; world.layer.style.fontSize = font; }
        for (var j = world.list.length - 1; j >= 0; j--) {      // furthest first: the nearest on top
            var p = world.list[j].p, x = p.x, y = p.y + 0.8, z = p.z;
            var w = x * m[3] + y * m[7] + z * m[11] + m[15];
            if (!(w > 1e-4)) continue;
            var nx = (x * m[0] + y * m[4] + z * m[8] + m[12]) / w, ny = (x * m[1] + y * m[5] + z * m[9] + m[13]) / w;
            if (Math.abs(nx) > 1 || Math.abs(ny) > 1) continue;
            var k = world.marks[used] || (world.marks[used] = makeMark()), dist = Math.sqrt(Math.pow(x - me[0], 2) + Math.pow(p.y - me[1], 2) + Math.pow(z - me[2], 2));
            used++;
            if (k.cat !== p.cat) { k.cat = p.cat; k.i.style.maskImage = 'url("' + iconUrl(cats[p.cat]) + '")'; k.i.style.backgroundColor = cats[p.cat].couleur; }
            style(k.n, 'transform', 'translate(' + ((nx + 1) * W / 2).toFixed(1) + 'px,' + ((1 - ny) * H / 2).toFixed(1) + 'px)');
            style(k.n, 'opacity', clamp((dist - 1) / 2, 0.15, 1).toFixed(2));
            var text = Math.round(dist) + ' m';
            if (k.text !== text) { k.text = text; k.l.textContent = text; }
            show(k.n, true);
        }
        for (var h = used; h < world.marks.length; h++) show(world.marks[h].n, false);
        world.shown = used;
        if (used) logOnce('decor', 'world: ' + used + ' markers of ' + world.list.length + ' within ' + range + ' m');
    }

    // ---------------------------------------------------------------- main loop
    var timer = null, stopped = false, errors = 0;
    // The floating markers follow the camera: every frame, unlike the rest.
    var raf = typeof window.requestAnimationFrame === 'function' ? function (f) { window.requestAnimationFrame(f); } : function (f) { setTimeout(f, 16); };
    function worldLoop() {
        if (stopped) return;
        try { if (ready) updateWorld(now()); } catch (e) { if (++errors <= 10) log('world error: ' + (e && e.stack || e)); if (world.layer) show(world.layer, false); }
        raf(worldLoop);
    }
    function tick() {
        if (stopped) return;
        var t = now(), delay = 33;
        try {
            load(t);
            sendToggles();
            if (ready) { readSave(t); readRadarPlus(t); updateMap(); updateRadar(t); } else delay = 250;
        } catch (e) {
            if (++errors <= 10) log('error: ' + (e && e.stack || e));
            delay = 1000;
        }
        timer = setTimeout(tick, delay);
    }
    window.CarteComplete = {
        version: C.version,
        stop: function () {
            stopped = true; clearTimeout(timer); closeMap(); remove(radar.layer); remove(world.layer); remove(document.getElementById(STYLE_ID));
            window.__CarteCompleteInstalled = false;
        },
        state: function () { return { ready: ready, points: pins.length, found: Object.keys(found).length, done: pins.filter(function (p) { return p.done; }).length, save: save.name, shown: radar.shown || 0, rimmed: radar.rimmed || 0, onMap: map.shown || 0, own: own.layer && own.layer.style.display !== 'none' ? own.shown || 0 : -1, zone: map.zone, world: world.shown || 0, worldZone: world.zone, worldList: (world.list || []).map(function (o) { return o.p.zone; }).join(''), snap: live.snap, aimed: map.aimed && map.aimed.id }; }
    };
    log('script started (RadarPlus ' + (window.RadarPlus ? 'present' : 'not loaded yet') + ')');
    timer = setTimeout(tick, 200);
    raf(worldLoop);
})();
