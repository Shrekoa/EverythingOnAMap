// Everything On a Map - extrait de VOTRE installation de CONTROL Resonant la position des objets.
// Usage : node extraire.js ["dossier du jeu"] [langue] [fichier]   (defaut : dossier a trois niveaux au-dessus, en ; langues : voir textes.js)
// Ne modifie aucun fichier du jeu : lit data_pack2\pc\*.rmdtoc / *.rmdblob et ecrit ..\data\<langue>.json (points) et
// ..\save_keys.txt (ce que la DLL cherche dans la sauvegarde pour savoir ce qui est deja fait)
'use strict';
const fs = require('fs'), path = require('path');
const GAME = process.argv[2] || path.resolve(__dirname, '..', '..', '..'), LANG = process.argv[3] || 'en';
const OUT = process.argv[4] || path.resolve(__dirname, '..', 'data', LANG + '.json');
const PC = path.join(GAME, 'data_pack2', 'pc') + path.sep;

function lz4(src, n) {
    if (!src.length) return Buffer.alloc(n);  // bloc vide : des zeros
    const d = Buffer.allocUnsafe(n); let i = 0, o = 0, b;
    while (i < src.length) {
        const t = src[i++]; let l = t >> 4;
        if (l === 15) do { b = src[i++]; l += b; } while (b === 255);
        src.copy(d, o, i, i + l); i += l; o += l;
        if (i >= src.length || o >= n) break;
        const off = src[i] | src[i + 1] << 8; i += 2;
        let m = t & 15;
        if (m === 15) do { b = src[i++]; m += b; } while (b === 255);
        m += 4;
        if (!off || off > o) throw Error('bloc LZ4 invalide');
        if (off >= m) { d.copy(d, o, o - off, o - off + m); o += m; } else for (let k = 0; k < m && o < n; k++, o++) d[o] = d[o - off];
    }
    if (o !== n) throw Error('taille LZ4 ' + o + ' au lieu de ' + n);
    return d;
}
function openPack(name) {
    const f = fs.readFileSync(PC + name + '.rmdtoc'), h = i => f.readUInt32LE(i), parts = [];
    if (f.toString('latin1', 0, 4) !== 'COTR') throw Error(name + ' : format inconnu');
    for (let e = h(8); e < h(8) + h(12); e += 16) {
        const pos = Number(f.readBigUInt64LE(e) >> 24n), u = h(e + 8), c = h(e + 12);
        parts.push(c === u ? f.subarray(pos, pos + u) : lz4(f.subarray(pos, pos + c), u));
    }
    const b = Buffer.concat(parts), S = []; for (let i = 0x10; i < 0x58; i += 8) S.push([h(i), h(i + 4)]);
    const u = o => b.readUInt32LE(o), str = (o, l) => b.toString('latin1', S[3][0] + o, S[3][0] + o + l), blobs = [], dirs = [], files = new Map();
    for (let i = 0; i < S[0][1]; i++) { const o = S[0][0] + i * 24; blobs.push(str(u(o), u(o + 4))); }
    for (let i = 0; i < S[1][1]; i++) {
        const o = S[1][0] + i * 28, p = i ? dirs[u(o)] + str(u(o + 20), u(o + 24)) + '/' : '';
        dirs.push(p);
        for (let k = 0; k < u(o + 16); k++) { const q = S[2][0] + (u(o + 12) + k) * 32; files.set(p + str(u(q + 12), u(q + 16)), q); }
    }
    const fds = {};
    return { files, read(n) {
        const q = files.get(n), out = [];
        for (let o = S[8][0] + u(q); o < S[8][0] + u(q) + u(q + 4); o += 16) {
            const v = b.readBigUInt64LE(o), bi = Number(v & 0xffffffn) >> 8, us = u(o + 8), z = u(o + 12), buf = Buffer.allocUnsafe(z);
            fds[bi] = fds[bi] || fs.openSync(PC + blobs[bi], 'r');
            fs.readSync(fds[bi], buf, 0, z, Number(v >> 24n)); out.push(us === z ? buf : lz4(buf, us));
        }
        return Buffer.concat(out);
    } };
}
function strings(b) {
    const m = new Map(), n = b.readUInt32LE(0); let o = 4;
    for (let i = 0; i < n; i++) {
        const l = b.readUInt32LE(o), k = b.toString('latin1', o + 4, o + 4 + l); o += 4 + l;
        const c = b.readUInt32LE(o); m.set(k, b.toString('utf16le', o + 4, o + 4 + c * 2)); o += 4 + c * 2;
    }
    return m;
}
// Entites d'un niveau : [chemin, x, y, z, identifiant] (position monde). L'identifiant est celui qu'utilise la sauvegarde.
const DOCS = {}, QUETES = {}, RECUS = {}, QREC = {};
function entities(b) {
    if (b.toString('latin1', 0, 4) !== 'BNDL') throw Error('niveau illisible');
    let o = 0xe + b.readUInt16LE(0xc) * 8 + 8; const n = b.readUInt32LE(o), C = []; o += 4;
    for (let i = 0; i < n; i++, o += 12) C.push({ h: b.readUInt32LE(o), n: b.readUInt32LE(o + 4), sz: b.readUInt32LE(o + 8) });
    for (const c of C) { c.o = o; o += c.sz; }
    // Table des recompenses : nom de chaque source suivi de son empreinte, celle que la sauvegarde note quand la recompense est recue.
    for (const c of C) if (c.h === 0x9890e3a3) for (let i = c.o; i + 8 < c.o + c.sz; i++) {
        const l = b.readUInt32LE(i); if (l < 6 || l > 80 || i + 8 + l > c.o + c.sz) continue;
        const w = b.toString('latin1', i + 4, i + 4 + l); if (/^(wq|dq|mq|boss|challenge|chest_large|mini_quest_01)_[a-z0-9_]+$/.test(w)) { RECUS[w] = b.readUInt32LE(i + 4 + l).toString(16); i += 3 + l; }
    }
    const end = o, ti = C.findIndex(c => c.h === 0x3c0cc124), pi = C.findIndex(c => c.h === 0x74c736b4), vi = C.findIndex(c => c.h === 0xe3e6e41b), ni = C.findIndex(c => c.h === 0x67b1c614), T = [], P = [], E = [];
    if (ti < 0 || pi < 0) return E;
    o = C[ti].o;
    for (let i = 0; i < C[ti].n; i++) { T.push([b.readFloatLE(o + 64), b.readFloatLE(o + 68), b.readFloatLE(o + 72)]); o += 94 + b.readUInt32LE(o + 88) * 8; }
    if (o !== C[ti].o + C[ti].sz) throw Error('positions : format change');
    o = C[pi].o;
    for (let i = 0; i < C[pi].n; i++) { const l = b.readUInt32LE(o + 8); P.push(b.toString('latin1', o + 12, o + 12 + l)); o += 12 + l; }
    if (o !== C[pi].o + C[pi].sz) throw Error('chemins : format change');
    o = end + 16;
    for (let i = 0, ne = b.readUInt32LE(end); i < ne; i++) {
        const k = Number(b.readBigUInt64LE(o + 8)), g = b.readBigUInt64LE(o).toString(16); let t = -1, p = -1, v = -1; o += 16;
        for (let j = 0; j < k; j++, o += 8) { const y = b.readUInt32LE(o + 4); if (y === ti) t = b.readUInt32LE(o); else if (y === pi) p = b.readUInt32LE(o); else if (y === vi) v = b.readUInt32LE(o); }
        const q = p >= 0 && /\/bounty\/.*\/b_(zone_[^/]+)$/.exec(P[p]); if (q) QUETES[q[1]] = g;
        const h = p >= 0 && /\/q_challenge_mode_(zone_[a-z]+)$/.exec(P[p]); if (h) QUETES['defi_' + h[1]] = g;
        const qr = p >= 0 && /^\/global\/quests\/([^/]+)\/([^/]+)$/.exec(P[p]); if (qr && !/wsg|world_state|graph|controller/.test(qr[2])) (QREC[qr[1]] = QREC[qr[1]] || []).push(g);
        if (t >= 0 && p >= 0) E.push([P[p], ...T[t], g, v]);
    }
    // Distributeurs : l'indicateur « detruit » de chacun est dans ses variables de script, rangees dans le meme ordre.
    if (vi >= 0) {
        const s = b.subarray(C[vi].o, C[vi].o + C[vi].sz), A = 'fact_vending_machine_destroyed', B = 'fact_vending_machine_board', facts = [];
        for (let i = s.indexOf(A, 0, 'latin1'); i >= 0; i = s.indexOf(A, i + 1, 'latin1')) facts.push(s.subarray(i + A.length, s.indexOf(B, i, 'latin1')));
        const list = E.filter(e => /\/hiss_vending_machine(_\d+)?$/.test(e[0]) && e[5] >= 0).sort((a, c) => a[5] - c[5]);
        if (list.length === facts.length) list.forEach((e, i) => { if (facts[i].length === 9) e[6] = facts[i].readBigUInt64LE(1).toString(16); });
    }
    // Documents : identifiant court, range juste apres le nom.
    if (ni >= 0) {
        const s = b.subarray(C[ni].o, C[ni].o + C[ni].sz), A = Buffer.from('opcon_');
        for (let i = s.indexOf(A); i >= 0; i = s.indexOf(A, i + 1)) {
            const l = i >= 4 ? s.readUInt32LE(i - 4) : 0;
            if (l > 6 && l < 120 && i + l + 4 <= s.length && /^\w+$/.test(s.toString('latin1', i, i + l))) (DOCS[s.toString('latin1', i, i + l).toLowerCase()] = DOCS[s.toString('latin1', i, i + l).toLowerCase()] || new Set()).add(s.readUInt32LE(i + l).toString(16));
        }
    }
    return E;
}

// Le jeu montre deja lui-meme fournisseurs, tableaux des taches, dressings, stations d'energie et noms de lieux : pas ici.
// [id, cle du texte du jeu, libelle de secours, icone (numero de marqueur du jeu ou svg), couleur, affiche par defaut, motif]
// (?!.*\/opcon_) : depuis le jeu 1.5, des documents poses dans ces lieux portent aussi un repere ; ce ne sont pas des lieux.
const L = 'MENU_MAP_LEGEND_', CATS = [
    ['doc', 0, 'nom_doc', 'Icon/ICN_DOCUMENT_COLLECTIBLE', '#ffd34d', 1, /\/opcon_doc_[^/]+$/i],
    ['audio', 0, 'nom_audio', 'Icon/ICN_AUDIO_COLLECTIBLE', '#ff9d3d', 1, /\/opcon_audio(log)?_[^/]+$/i],
    ['video', 0, 'nom_video', 'Icon/ICN_VIDEO_COLLECTIBLE', '#ff6b5a', 1, /\/opcon_video_[^/]+$/i],
    ['photo', 0, 'nom_photo', 'Icon/ICN_SKETCH', '#ffc2e0', 1, /\/opcon_image_[^/]+$/i],
    ['grand_coffre', L + 'BIGLOOTCHEST', 'Grand coffre', 2, '#b45cff', 1, /\/loot_crate_big[^/]*(?=\/leaf_map_marker$)/i],
    ['petit_coffre', L + 'SMALLLOOTCHEST', 'Petit coffre', 10, '#e6edf5', 1, /\/loot_crate(?!_big)[^/]*(?=\/leaf_map_marker$)/i],
    ['distributeur', 0, 'nom_distributeur', 'currencies/icn_currency_cash', '#ff5a5a', 1, /\/hiss_vending_machine(_\d+)?$/i],
    ['voyage', L + 'FASTTRAVELPOINT', 'Déplacement rapide', 5, '#7fd4ff', 1, /\/fast_travel_[^/]+(?=\/interact_discover$)/i],
    ['tour', L + 'MAPTOWER', 'Tour de cartographie', 13, '#7fd4ff', 1, /\/radio_tower_fbc(?=\/leaf_district_map_marker$)/i],
    ['porte', L + 'ABILITYDOOR', 'Porte à capacité', 0, '#6fe3c0', 1, /\/(ability_obstacle_[^/]+(?=\/leaf_district_map_marker$)|ability_gate_map_marker(_\d+)?$)/i],
    ['arcade', L + 'CHALLENGE', "Borne d'arcade (défi)", 4, '#5ad1ff', 1, /\/challenge_mode_activator_arcade[^/]*(?=\/leaf_district_map_marker$)/i],
    ['chien', L + 'DOG', 'Chien', 21, '#b4e06a', 1, /\/mini_quests\/mq_03[^/]*(?=\/(?!.*\/opcon_).*leaf_district_map_marker$)/i],
    ['polaroid', L + 'POLAROID', 'Appareil photo', 22, '#b4e06a', 1, /\/mini_quests\/mq_01_\d[^/]*(?=\/(?!.*\/opcon_).*leaf_district_map_marker$)/i],
    ['taxi', L + 'TAXI', 'Taxi', 23, '#b4e06a', 1, /\/mini_quests\/mq_02[^/]*(?=\/.*\/root\/leaf_district_map_marker$)/i],
    ['carnet', 0, 'nom_carnet', 30, '#b4e06a', 1, /\/mini_quests\/mq_08[^/]*(?=\/.*mq_08_sketchbook\/map_marker$)/i],
    ['essai', L + 'TESTINGFACILITY', "Site d'essai", 25, '#b4e06a', 1, /\/mini_quests\/mq_06[^/]*(?=\/(?!.*\/opcon_).*leaf_district_map_marker$)/i],
    ['secret', L + 'SECRET', 'Secret', 8, '#b4e06a', 1, /\/mini_quests\/mq_04[^/]*(?=\/(?!.*\/opcon_).*leaf_district_map_marker$)/i],
    ['pope', L + 'POPERESEARCH', 'Recherches de Pope', 24, '#b4e06a', 1, /\/pope_research_drop[^/]*(?=\/leaf_district_map_marker$)/i],
    ['capteur', 0, 'nom_capteur', 'Icon/ICN_RADIO_CONVERSATION', '#7fd4ff', 1, /\/radio_tower_fbc\/radar_unit_\d+(?=\/radar_unit_dish_root\/marker_radar_ping$)/i],
    ['objet_dessin', 0, 'nom_objet_dessin', 'Icon/ICN_SPOT', '#b4e06a', 1, /\/mq_08_sketchbook\/carry_objects\/[^/]+\/carry_object$/i],
    ['instantane', 0, 'nom_instantane', 'Icon/ICN_LOOK', '#b4e06a', 1, /\/mq_01_polaroid_photos?_[^/]+(?=\/pickup_polaroid_photo$)/i],
    ['jouet', 0, 'nom_jouet', 'Icon/ICN_SPOT', '#e0c46a', 1, /\/mq_03_mysterious_dog(?:_1)?\/content\/new_carry_system\/carry_object\/carry_object$/i],
    ['gravite', L + 'GRAVITYWELL', 'Puits de gravité', 'abilities/ICN_NAV_ABILITY_GRAVITY_ANOMALY', '#6fe3c0', 1, /\/areas\/[^/]+\/world_systems\/(?:[^/]+\/)*leaf_gravity_anomaly(?:_\d+)?(?:_return[^/]*)?$/i],
    ['orientation', 0, 'nom_orientation', 'Icon/ICN_SAVE', '#a9c4d8', 0, /\/[^/]+(?=\/save_trigger_small$)/i],
    ['habit', 0, 'nom_habit', 19, '#e8a0ff', 1, null],
    ['artefact', 0, 'nom_artefact', 'Icon/ICN_SPOT', '#ffcf6a', 1, null],
    ['exploit', 0, 'nom_exploit', 3, '#ffb0f0', 1, /\/bounties\/bounty_[^/]+$/i],
    ['rencontre', 0, 'nom_rencontre', 'Icon/ICN_SKULL', '#ff6b5a', 0, /\/encounters\/z[a-z]+_\d+_[^/]+\/(?:.*\/)?([a-z0-9_]+)\/\1$/i],
    ['ressource', 0, 'nom_ressource', 'Icon/ICN_PINNED', '#f3e08a', 0, /\/ultimate_resources_spawning_system\/(?:required|normal)_markers\/[^/]+$/i],
    ['soin', 0, 'nom_soin', 'resources/ICN_RESOURCE_HEALTH', '#62d66b', 0, /\/healing_item_pickup(_\d+)?$/i]
];

// Description : marqueur du jeu (MENU_MAP_MARKER_x_DESCRIPTION)
const D_ = { gravite: 'GravityWell', grand_coffre: 'BigLootChest', petit_coffre: 'SmallLootChests', voyage: 'FastTravelPoint', tour: 'MapTower', porte: 'AbilityDoor', arcade: 'Challenge', chien: 'Dog', polaroid: 'Polaroid', taxi: 'Taxi',
    carnet: 'Sketchbook', essai: 'TestingFacility', secret: 'Secret', pope: 'PopeResearch' };
const DESC = /^(capteur|objet_dessin|instantane|jouet|orientation|habit|artefact|distributeur|soin|rencontre|ressource)$/;   // decrites par nous (textes.js)
// Precisions lues dans le chemin de l'objet.
const OBSTACLES = [['groundslam', 'ABILITY_GROUND_SLAM'], ['flame_wave', 'CHOICE_25660881-0987-4077-82ca-13b5730709ca'], ['melee', 'STATS_MELEE']];
const LIEUX = [['coffee_shop', 'cafe'], ['laundromat', 'laverie'], ['art_gallery', 'galerie'], ['minimarket', 'superette'], ['pizzeria', 'pizzeria'], ['gym', 'gym']];
const NOMS = { HISS_MINED_CARPARK: 'UNAUTHORIZED_MINES', MOLD_NOMAD_AVENUE_STATION: 'MOLD_NOMAD', PATTERN_EMPIRE_STATION_1: 'PATTERN_EMPIRE', PATTERN_ROUTE_TO_DOWNTOWN: 'PATTERN_TO_DOWNTOWN',
    FRONTLINE_EAST_GATE: 'FRONTLINE_SOUTHEAST_GATE', FRONTLINE_FIELD_OFFICE_STATION: 'FRONTLINE_FIELD_STATION', FRONTLINE_WATCHTOWER_AIRLOCK: 'WATCHTOWER', DOWNTOWN_WATCHTOWER_AIRLOCK: 'DOWNTOWN_AIRLOCK',
    UNDERCITY_FBC_CAMP_1: 'UNDERCITY_RESEARCH_STATION_A', UNDERCITY_FBC_CAMP_2: 'UNDERCITY_RESEARCH_STATION_A', UNDERCITY_FBC_CAMP_3: 'UNDERCITY_RESEARCH_STATION_A' };
const VOYAGES = { mold_factory: 1, gravity_chasm: 1, gravity_town: 1, parking_parade: 1, pattern_entrance: 1, fbc_field_office: 'FIELD_OFFICE', central_frontline: 1, anomaly_towers: 1, metro_madness: 1, bottom_mud: 1 };
// Interieurs : niveaux a part, poses aux memes coordonnees que le quartier qui les entoure. [quartier, nom (cle), hauteur pour la carte, motif des faux doublons]
const INTERIEURS = {
    oldest_house_interior: ['zone_downtown', 'MAP_SIGNAGE_DOWNTOWN_OLDEST_HOUSE', 84], hiss_nest_inside: ['zone_hiss', 'DELUXE_MM_HISS_NEST_01', 53], dungeon_watchtower: ['zone_frontline', 'MAP_SIGNAGE_WATCHTOWER', 72],
    dungeon_furnace_sewers: ['zone_frontline', 'fournaise', 0], sinkhole: ['zone_hiss', 'FAST_TRAVEL_SINKHOLE', 0], dungeon_hedron: ['zone_twisted', 'BOSS_HEDRON'],
    zone_airlock_downtown: ['zone_downtown', 'MENU_MAP_LEGEND_AIRLOCK'], zone_airlock_mold: ['zone_mold', 'MENU_MAP_LEGEND_AIRLOCK'], zone_airlock_pattern: ['zone_pattern', 'MENU_MAP_LEGEND_AIRLOCK'], zone_airlock_hiss: ['zone_hiss', 'MENU_MAP_LEGEND_AIRLOCK'],
    zone_airlock_hiss_mold: ['zone_mold', 'MENU_MAP_LEGEND_AIRLOCK'], zone_airlock_hiss_nest: ['zone_hiss', 'MENU_MAP_LEGEND_AIRLOCK'], zone_airlock_hiss_sinkhole: ['zone_hiss', 'FAST_TRAVEL_SINKHOLE', 0], zone_airlock_undercity: ['zone_undercity', 'MENU_MAP_LEGEND_AIRLOCK'],
    zone_airlock_furnace_sewers: ['zone_frontline', 'fournaise', 0], zone_airlock_twisted: ['zone_twisted', 'passage'], zone_airlock_twisted_hedron: ['zone_twisted', 'passage'], zone_airlock_jrpg: ['zone_twisted', 'passage'],
    zone_airlock_psychic_resonant: ['zone_twisted', 'passage'], zone_airlock_frontline_watchtower: ['zone_frontline', 'MAP_SIGNAGE_WATCHTOWER', 72], zone_airlock_downtown_pattern: ['zone_downtown', 'MENU_MAP_LEGEND_AIRLOCK']
};
// Lieux sous la ville (meme niveau, autre etage) : la carte ne le montre pas.
const SOUTERRAINS = { deep_carpark: ['MAP_SIGNAGE_PATTERN_DEEP_CAR_PARK'], conduit_gravity_anomaly: ['MAP_SIGNAGE_DOWNTOWN_FAULT', 'ZONE_PATTERN'], metro_madness: ['FAST_TRAVEL_METRO_MADNESS'],
    broken_conduit: ['MAP_SIGNAGE_DOWNTOWN_FAULT'], dungeon_mold_research_sewers: ['labo_egouts'], dungeon_gravity_metro: ['metro'], subway: ['metro'] };
const DEDANS = /^(doc|audio|video|photo|grand_coffre|petit_coffre|distributeur|voyage|vendeur|tenue|polaroid|taches|pope|arcade|porte|orientation)$/;
// Place de chaque quartier sur la carte du jeu (unites 1080p) : u = a.x + b.y + c.z + d, v idem. Mesure le 2026-12-17
// (jeu 1.4.1) sur 73 reperes du jeu ; ecart maximal 1,8 unite, soit environ 1 m.
const CARTES = {
    zone_hiss: [[1.5012, 0.0038, 0.8664, 6666.9953], [0.8487, -0.5126, -1.4718, 4653.9060]],
    zone_mold: [[1.6317, 0.0018, 0.9410, 6612.7717], [0.9006, -0.5278, -1.5617, 4608.9077]],
    zone_pattern: [[1.6528, -0.0152, 0.9492, 6618.0745], [0.9228, -0.5479, -1.5940, 4622.3072]],
    zone_downtown: [[1.6276, 0.0021, 0.9392, 6614.0289], [0.8976, -0.4511, -1.5520, 4617.3682]],
    zone_twisted: [[1.4917, 0.0048, 0.8604, 5465.5694], [0.8403, -0.2074, -1.4517, 4295.3802]],
    zone_frontline: [[1.6271, 0.0050, 0.9378, 6613.8026], [0.8968, -0.5133, -1.5536, 4615.6392]],
    zone_undercity: [[1.2252, -0.0014, 0.7074, 6891.4442], [0.6930, -0.3947, -1.1991, 5549.5467]]
};

const t0 = Date.now(), base = openPack('base-generic'), stream = openPack('stream0-generic');
let S = new Map();
try { const p = openPack('base-' + LANG), n = [...p.files.keys()].find(k => /string_table\.bin$/.test(k)); S = strings(p.read(n)); } catch (e) { throw Error('Textes ' + LANG + ' absents : ' + e.message); }
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const { t, panneau, accole } = require('./textes.js')(LANG, S);
// nom : cle du jeu (en capitales) ou de textes.js ; phrase : termine une phrase ; suite : ajoute une phrase a une description.
const nom = k => /^[A-Z]/.test(k) ? clean(S.get(k) || '') || (() => { throw Error('texte du jeu absent : ' + k); })() : t(k);
const phrase = s => !s || /[.!?…。！？”"»」)）]$/.test(s) ? s : s + (accole ? '。' : '.'), suite = (d, s) => d ? phrase(d) + (accole ? '' : ' ') + s : s;
const pins = [], zones = Object.fromEntries(Object.keys(CARTES).map(z => [z, {}]));
for (const pack of [base, stream]) for (const n of pack.files.keys()) {
    if (!/^data\/bundles\/.*\.bundle$/.test(n)) continue;
    let E; try { E = entities(pack.read(n)); } catch (e) { console.log(n + ' ignore : ' + e.message); continue; }
    if (E.some(e => /^\/(challenge_mode|mq_02)/.test(e[0]))) continue;
    let zone = (E.find(e => /^\/(zone_(?!airlock)[a-z]+)($|\/)/.test(e[0])) || [''])[0].split('/')[1], dedans = null;
    if (!zone) { const e = E.find(e => INTERIEURS[e[0].split('/')[1]]); if (!e) continue; dedans = INTERIEURS[e[0].split('/')[1]]; zone = dedans[0]; }
    if (!CARTES[zone]) continue;
    const here = {}, gid = new Map(E.map(e => [e[0], e[4]]));
    for (const [p, x, y, z, g, , fact] of E) {
        if (/\/(audio|vfx|gfx)\//.test(p) || /_vista\/|\/_01_oldest_house_patterned_shaft\/|mq_01_polaroid_camera_home_photos/.test(p)) continue;
        for (const c of CATS) {
            const m = c[6] && c[6].exec(p); if (!m || (dedans && (!DEDANS.test(c[0]) || x < -1300 || z > 1500))) continue;
            // Cle de suivi : o obstacle (toute trace = franchi), d document, b indicateur, m repere (1 ou 3 = fait), g passage (2 = ouvert), e combat gagne ; q (exploit) plus bas.
            const up = p.slice(0, p.lastIndexOf('/')), mark = q => gid.get(q);
            const root = (re, rest) => 'm' + (mark(p.replace(re, rest)) || '');
            const suivi = c[0] === 'capteur' ? root(/\/radar_unit_\d+\/.*/, '/leaf_district_map_marker') : c[0] === 'objet_dessin' ? root(/\/carry_objects\/.*/, '/map_marker') :
                c[0] === 'jouet' ? root(/\/new_carry_system\/.*/, '/leaf_district_map_marker') : /^\/?opcon_/i.test(p.split('/').pop()) ? 'd' + p.split('/').pop() : c[0] === 'distributeur' ? 'b' + (fact || '') :
                c[0] === 'voyage' ? 'm' + (mark(up + '/marker_discovery_before_activation') || '') : /ability_gate_map_marker[^/]*$/.test(p) ? 'g' + (mark(p + '/map_marker') || '') :
                c[0] === 'rencontre' ? 'e' + g : c[0] === 'porte' ? 'o' + g : /^(grand_coffre|petit_coffre|tour|chien|polaroid|taxi|carnet|essai|secret)$/.test(c[0]) ? 'm' + g : '';
            const leaf = p.split('/').pop(), key = leaf.toUpperCase(), area = (/\/areas\/([^/]+)/.exec(p) || [, ''])[1];
            const title = /^opcon_/i.test(leaf) ? clean(S.get(key + '_NAME') || S.get(key) || S.get(key.replace(/_\d+$/, '') + '_NAME') || '') : '';
            const list = here[c[0]] = here[c[0]] || [];
            // Meme objet pose deux fois (etats du monde, recompenses multiples) : un seul point.
            const twin = c[0] !== 'instantane' && list.find(q => Math.hypot(q.x - x, q.y - y, q.z - z) < (c[0] === 'gravite' ? 25 : 1.5) && (!title || !q.t || q.t === title || c[0] === 'photo'));
            const fight = c[0] === 'rencontre' ? /\/encounters\/([^/]+)/.exec(p)[1] : '', same = twin || (dedans && title && list.find(q => q.l === leaf)) || (fight && list.find(q => q.f === fight));
            if (same) { if (!same.t) same.t = title; if (suivi.length > 1 && !same.k.includes(suivi)) same.k.push(suivi); break; }
            list.push({ l: leaf, io: dedans, c: c[0], x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10, t: title, p, a: area, f: fight, k: suivi.length > 1 ? [suivi] : [] });
            break;
        }
    }
    if (here.gravite) here.gravite = here.gravite.filter(q => !/_return/.test(q.l) || !here.gravite.some(o => o !== q && !/_return/.test(o.l) && o.p.slice(0, o.p.lastIndexOf('/')) === q.p.slice(0, q.p.lastIndexOf('/'))));
    for (const k in here) zones[zone][k] = (zones[zone][k] || 0) + here[k].length;
    // Secret : le jeu ne coche pas toujours son repere (salle de sport) ; la porte secrete ouverte compte aussi (cle p).
    if (here.secret) for (const q of here.secret) {
        const f = (/^.*\/mq_04_[^/]*secret_backroom[^/]*\//.exec(q.p) || [])[0], d = f && E.filter(e => e[0].startsWith(f) && /\/door_single(_\d+)?$/.test(e[0]));
        if (d) for (const e of d) q.k.push('p' + e[4]);
    }
    for (const l of Object.values(here)) for (const q of l) pins.push({ zo: zone, ...q });
}
// Titre et description de chaque point.
const voyages = {};
for (const q of pins) if (q.c === 'voyage') { const a = (/\/(?:areas\/(?:area_)?|dungeons\/)([^/]+)/.exec(q.p) || [, ''])[1]; q.v = a; voyages[a] = (voyages[a] || 0) + 1; }
for (const q of pins) {
    // Un meme document a un identifiant par exemplaire pose : n'importe lequel suffit.
    q.k = q.k.flatMap(k => k[0] !== 'd' ? [k] : [...(DOCS[k.slice(1).toLowerCase()] || DOCS[k.slice(1).toLowerCase().replace(/_\d+$/, '')] || [])].map(v => 'd' + v)).filter(k => k.length > 1);
    const leaf = q.p.split('/').pop().toUpperCase(), find = l => (l.find(e => q.p.toLowerCase().includes(e[0])) || [])[1];
    q.d = '';
    if (q.c === 'exploit') {
        const m = /bounty_([a-z_]+?)(?:_(\d+))?$/.exec(q.p.toLowerCase()), k = 'BNT_' + m[1].toUpperCase(), id = q.zo + '_' + m[1] + '_' + (m[2] || 1);
        q.t = clean(S.get(k) || ''); q.d = clean(S.get(k + '_DESC') || ''); q.d = phrase(q.d);
        const g = QUETES[id] || QUETES[q.zo + '_' + m[1]]; if (g) q.k.push('q' + g); else console.log('exploit sans suivi : ' + id);
    }
    else if (q.c === 'lieu') {
        const z = q.zo.slice(5).toUpperCase(), n = leaf.slice(17), t = k => S.get('MAP_SIGNAGE_' + k);
        q.t = clean(t(NOMS[z + '_' + n]) || t(z + '_' + n) || t(z + '_' + n.replace(/_\d+$/, '')) || t(z + '_' + n.replace(/_STATION$/, '')) || t(z + '_' + n.replace(/_[^_]+$/, '')) || t(n) || t(z + '_' + n.split('_').pop()) || '');
        if (!q.t) console.log('lieu sans nom : ' + z + '_' + n);
    }
    else if (/^OPCON_/.test(leaf)) q.d = clean(S.get(leaf + '_DESCRIPTION') || S.get(leaf.replace(/_\d+$/, '') + '_DESCRIPTION') || '');
    else if (q.c === 'voyage' && VOYAGES[q.v] && voyages[q.v] === 1) q.t = clean(S.get('FAST_TRAVEL_' + (VOYAGES[q.v] === 1 ? q.v.toUpperCase() : VOYAGES[q.v])) || '');
    else if (q.c === 'porte') { const o = find(OBSTACLES); if (o) q.d = t('obstacle', nom(o)); }
    else if (q.c === 'secret') { const o = find(LIEUX); if (o) q.d = t('endroit', t(o)); }
    else if (q.c === 'arcade' && q.zo !== 'zone_twisted') {
        const k = 'CHALLENGE_' + q.zo.toUpperCase(); q.t = clean(S.get(k) || ''); q.d = phrase(clean(S.get(k + '_DESC') || ''));
        if (QUETES['defi_' + q.zo]) q.k.push('q' + QUETES['defi_' + q.zo]);
    }
}
// Une photo instantanee ne sert plus quand l'appareil photo qu'elle montre est trouve.
for (const q of pins) if (q.c === 'instantane') {
    const m = /mq_01_polaroid_photos?_([a-z_]+)_(\d)$/i.exec(q.p.replace(/\/pickup_.*/, '')) || [], w = Object.keys(CARTES).map(z => z.slice(5)).find(n => (m[1] || '').includes(n));
    const a = pins.find(o => { const r = /mq_01_\d+_polaroid(?:_camera)?_([a-z]+)_0?(\d)/i.exec(o.p); return o.c === 'polaroid' && r && r[1] === w && r[2] === m[2]; });
    if (a) q.k = a.k.slice(); else console.log('photo sans appareil : ' + q.p);
    // La sauvegarde note aussi la photo ramassee (« mini_quest_01_<quartier>_photo_<n> », puis « ..._complete ») : ca suffit.
    const r = ['', '_complete'].map(x => RECUS['mini_quest_01_' + w + '_photo_' + m[2] + x]).filter(Boolean);
    if (r.length) q.k.push(...r.map(h => 'r' + h)); else console.log('photo sans recompense : ' + w + ' ' + m[2]);
    // Le jeu ne coche pas toujours le repere de l'appareil photo (Ville de la gravite) : la mini-quete finie (« ..._complete ») compte aussi.
    const fin = RECUS['mini_quest_01_' + w + '_photo_' + m[2] + '_complete'];
    if (a && fin && !a.k.includes('r' + fin)) a.k.push('r' + fin);
}
for (const q of pins) {
    if (q.io) { q.d = suite(q.d, t('dans', nom(q.io[1]))); q.m = q.io[2]; }
    const sous = (/\/dungeons?\/([^/]+)\//.exec(q.p) || [])[1], ns = SOUTERRAINS[sous];
    if (ns && !q.io) q.d = suite(q.d, t('sous_terre', nom(ns[0]) + (ns[1] ? ' (' + nom(ns[1]) + ')' : '')));
}
// Objets mal nommes dans les niveaux : la 5e « note d'ornithologue » posee est en fait la n° 3 (sur un climatiseur entoure de lasers du Hiss).
const RENOMMES = { opcon_doc_stuck_in_gravity_5: ['opcon_doc_stuck_in_gravity_3', 'renomme'] };
for (const q of pins) {
    const r = RENOMMES[q.p.split('/').pop().toLowerCase()]; if (!r) continue;
    const u = r[0].toUpperCase();
    q.t = clean(S.get(u + '_NAME') || ''); q.d = suite(clean(S.get(u + '_DESCRIPTION') || ''), t(r[1]));
    q.k = [...(DOCS[r[0]] || [])].map(v => 'd' + v);
    if (!q.k.length) console.log('renomme sans suivi : ' + r[0]);
}
// Distributeur sans indicateur « detruit » dans ses variables de script : jamais place dans le monde (ex. hiss_vending_machine_5 de la moisissure).
for (let i = pins.length - 1; i >= 0; i--) if (pins[i].c === 'distributeur' && !pins[i].k.length) { console.log('distributeur retire (jamais place) : ' + pins[i].p); pins.splice(i, 1); }
for (let i = pins.length - 1; i >= 0; i--) if ((pins[i].c === 'lieu' || /^(doc|audio|video|photo)$/.test(pins[i].c)) && !pins[i].t) pins.splice(i, 1);   // sans nom dans le jeu : objet jamais place (ex. 5e note d'ornithologue)
// Collections posees seulement le temps d'une quete ou d'une epreuve de site d'essai : elles disparaissent ensuite.
// Comptees comme faites quand la quete (cle k) ou l'epreuve (repere du site) est finie.
let passagers = 0;
for (const q of pins) {
    if (!/^(doc|audio|video|photo)$/.test(q.c)) continue;
    const e = /\/mini_quests\/(mq_06_[^/]+)\/.*\/puzzle_content\//.exec(q.p);
    if (e) {
        const site = pins.find(o => o.c === 'essai' && o.p.includes('/' + e[1] + '/'));
        if (site && site.k.length) { q.k.push(...site.k); q.d = suite(q.d, t('pendant_essai')); passagers++; }
        continue;
    }
    const m = /\/quests\/([^/]+)\/(?:quest_beats?|quest_content)\//i.exec(q.p); if (!m) continue;
    // Quete sans enregistrement propre (ex. dq_s3p1_evacuation) : sa premiere sous-quete (dq_s3p1a_...) finie suffit.
    const n = Object.keys(QREC).filter(k => m[1].toLowerCase().startsWith(k)).sort((a, b) => b.length - a.length)[0]
        || ((/^dq_s\d+p\d+(?=_)/.exec(m[1].toLowerCase()) || [])[0] && Object.keys(QREC).filter(k => new RegExp('^' + /^dq_s\d+p\d+/.exec(m[1].toLowerCase())[0] + '[a-z]_').test(k)).sort()[0]);
    if (!n) continue;
    q.k.push(...QREC[n].map(g => 'k' + g)); passagers++;
    if (!/_ngplus$/i.test(q.p)) q.d = suite(q.d, t('pendant_quete'));
}
console.log(passagers + " points poses le temps d'une quete ou d'une epreuve");
// Souvenirs exposes au Bureau de terrain : n'apparaissent qu'une fois la serie de mini-quetes terminee (cle a : sa recompense recue).
const SOUVENIRS = { state_polaroid_camera: 'mq_chain_polaroid_camera' };
for (const q of pins) {
    const m = /\/world_states\/field_panopticon\/(state_[a-z_]+)\//.exec(q.p), w = m && SOUVENIRS[m[1]];
    if (!w) continue;
    if (!RECUS[w]) { console.log('souvenir sans recompense : ' + w); continue; }
    q.apres = ['r' + RECUS[w]];
    q.d = suite(q.d, t('souvenir'));
}
// Hall de l'Ancienne Maison apres le milieu de l'histoire (ex. document « Failles dimensionnelles ») : cache avant la fin de « midpoint collapse ».
for (const q of pins) {
    if (!/\/world_states\/oldest_house_lobby\/state_5_post_midpoint/.test(q.p)) continue;
    const g = QREC.dq_s3p6_midpoint_collapse; if (!g) { console.log('hall sans quete de mi-parcours'); continue; }
    q.apres = g.map(v => 'k' + v);
    q.d = suite(q.d, t('hall'));
}
// Variantes Nouvelle Partie+ (ex. videos du Dr Darling « *_ngplus ») : absentes d'une partie normale. Gardees, mais cachees
// (cle « ngplus », jamais remplie) et hors progression ; seul le document lui-meme (cle d) peut les dire faites.
for (const q of pins) {
    if (!/_ngplus$/i.test(q.p)) continue;
    q.apres = ['ngplus']; q.k = q.k.filter(k => k[0] === 'd');
    q.d = suite(q.d, t('ngplus'));
}
// Tenues et artefacts : le jeu les donne en recompense (table des recompenses du niveau global). On les pose la ou se joue ce qui les donne.
// Cle k : enregistrement de la quete dans la sauvegarde, faite quand sa date de fin est remplie ; plusieurs cles = l'une suffit (quete suivante commencee).
// [lieu, quartier, x, y, z, texte du titre ou titre de secours, cles, objets, hauteur pour la carte, interieur]
// Artefacts dont le nom simple est range ailleurs dans les textes du jeu.
const NOMS_ARTEFACTS = { bp_001_tension_knot: 'CHARM_HEAVY_FALTER', bp_002_locket_silver: 'CHARM_LOCKET_DAMAGE', bp_003_locket_gold: 'CHARM_LOCKET_FALTER', bp_014_whetstone: 'CHARM_WHETSTONE', bp_016_curved_mirror: 'CHARM_CURVED_MIRROR', bp_107_thimble: 'CHARM_HEALING_BOOST' };
const RECOMPENSES = [
    ['quete', 'zone_frontline', 57.7, -16.8, 319.2, 'WQ_02_T_ID', ['17d42107b5c8c09c'], ['dylan_accessories_sensoryhood', 'bp_014_whetstone']],
    ['quete', 'zone_frontline', 120.6, 9.4, 138.8, 'WQ_13_PANOPTICON_SECURITY_TITLE', ['ad676049a5e809c'], ['dylan_top_samurai']],
    ['quete', 'zone_hiss', 522, 19.4, -82.1, '=sauvetage', ['1a9cc69498d5409c'], ['dylan_base_consultant']],
    ['quete', 'zone_hiss', 894, 0, -64, 'DQ_S3P3_CFD_DISASTER_TITLE', ['2d1f38432383009c'], ['dylan_top_poncho_torn']],
    ['quete', 'zone_hiss', 670, -2.2, -235.8, 'WQ_03_DOOMSDAY_PREPPER_TITLE', ['d3fba967e3409c'], ['dylan_top_armor', 'bp_059_cat_token']],
    ['quete', 'zone_downtown', -24.2, 269.3, -417.6, 'DQ_S5P3_FINAL_FIGHT_TITLE', ['30b20a09c376809c', '4b858c7c186409c'], ['dylan_base_civilian', 'dylan_accessories_dogears'], 84, 'MAP_SIGNAGE_DOWNTOWN_OLDEST_HOUSE'],
    ['quete', 'zone_pattern', -559, 24.1, 25, 'WQ_06_KARAOKE_MACHINE_TITLE', ['3af15a5d82c2409c'], ['dylan_top_urbanjacket']],
    ['quete', 'zone_undercity', 528.7, -387.5, -1079.4, 'DQ_S3P4_TITLE', ['34bd03180f8d809c'], ['dylan_base_straitsuit']],
    ['quete', 'zone_undercity', 1259.7, -475.9, -1177.7, 'WQ_11_MAINTENANCE_PROTOCOL', ['33df186bba67809c'], ['dylan_base_coveralls']],
    ['quete', 'zone_frontline', 252, 8.8, 532.1, 'APP_HEAT_T', ['746895e7f2009c'], ['bp_001_tension_knot']],
    ['boss', 'zone_frontline', 230.2, -0.1, 473.7, 'APP_HEAT_T', ['746895e7f2009c'], ['bp_006_dried_leaf']],
    ['quete', 'zone_twisted', -935.2, 976.8, 30.6, 'WQ_09_FRA_TITLE', ['2eba0c0de426009c'], ['bp_032_baby_milk_bottle']],
    ['quete', 'zone_pattern', -310.3, -47.3, 537.4, 'APP_DANCER_TITLE', ['23245bb30ee0c09c'], ['bp_049_shot_glass_set']],
    ['boss', 'zone_pattern', -248, -22.2, 977, 'APP_DANCER_TITLE', ['23245bb30ee0c09c'], ['bp_007_matchbox']],
    ['quete', 'zone_mold', 803.9, 0.2, 717.3, 'APP_MOLD_TITLE', ['16ef458ada3cc09c'], ['bp_002_locket_silver']],
    ['boss', 'zone_mold', 507.2, -348.9, 672, 'APP_MOLD_TITLE', ['16ef458ada3cc09c'], ['bp_015_diamond_stone']],
    ['quete', 'zone_mold', 622.5, 2.9, 819.9, 'WQ_05_SPLIT_PERSONS_TITLE', ['265f0bc85241009c', '4f1ca61905f009c'], ['bp_003_locket_gold']],
    ['quete', 'zone_mold', 624.5, 2.9, 821.9, 'WQ_05_SPLIT_PERSONS_TITLE', ['e71b7ef594a009c'], ['bp_016_curved_mirror'], 0, 0, 1],
    ['quete', 'zone_downtown', 5.6, 75.1, -610.2, 'DQ_S3P7_THE_FIRST_ENTITY_LINK_TITLE', ['25d60e5d1770c09c'], ['bp_022_glass_fuse']],
    ['quete', 'zone_twisted', -751.9, 1069.8, 108.3, 'APP_PSYCHIC_TITLE', ['2cf673f21a94809c'], ['bp_054_magnifying_glass']],
    ['boss', 'zone_twisted', -749.9, 1069.8, 110.3, 'APP_PSYCHIC_TITLE', ['2cf673f21a94809c'], ['bp_038_eraser']],
    ['boss', 'zone_undercity', 583.5, -116.6, -1214.9, 'APP_ASTRAL_TITLE', ['29ac0070287b409c'], ['bp_107_thimble']],
    ['boss', 'zone_downtown', -546.1, 77.6, -784, '=r_centre', [], ['bp_052_casino_token']],
    ...[['downtown', 'dylan_hair_mohawk'], ['frontline', 'dylan_beard_short'], ['hiss', 'dylan_beard_mustache'], ['pattern', 'dylan_accessories_armoredhelmet'], ['mold', 'dylan_body_muscular'],
        ['undercity', 'dylan_top_vest'], ['twisted', 'dylan_base_tanktop']].map(([z, o]) => ['defi', 'zone_' + z, 0, 0, 0, 'CHALLENGE_ZONE_' + z.toUpperCase(), [], [o]]),
    ['coffre', 'zone_mold', 0, 0, 0, '', [], ['dylan_accessories_protectivebag']],
    ['coffre', 'zone_twisted', 0, 0, 0, '', [], ['dylan_accessories_firebreakgoggles']]
];
// Ce qui donne chaque objet, d'apres la table des recompenses du jeu (sans les reserves communes tirees au hasard).
const SOURCES = {"dylan_accessories_sensoryhood":["wq_frontline_boddy_hopper"],"dylan_top_samurai":["wq_frontline_panopticon_security"],"dylan_base_consultant":["dq_zonehiss_rescue_mission"],"dylan_top_poncho_torn":["dq_zonehiss_cfd_disaster"],"dylan_top_armor":["wq_zonehiss_doomsday_prepper"],"dylan_base_civilian":["dq_twisted_final_fight"],"dylan_accessories_dogears":["dq_twisted_final_fight_3"],"dylan_top_urbanjacket":["wq_pattern_karakoke_machine"],"dylan_base_straitsuit":["dq_undercity_anomaly"],"dylan_base_coveralls":["wq_undercity_maintenance_protocol"],"dylan_base_resonants":["wq_special_all_resonants_defeated"],"dylan_hair_mohawk":["challenge_downtown_third"],"dylan_beard_short":["challenge_frontline_third"],"dylan_beard_mustache":["challenge_hiss_third"],"dylan_accessories_armoredhelmet":["challenge_pattern_third"],"dylan_body_muscular":["challenge_mold_third"],"dylan_top_vest":["challenge_undercity_third"],"dylan_base_tanktop":["challenge_twisted_third"],"dylan_accessories_protectivebag":["chest_large_mold_fbc_testing_facility_medium"],"dylan_accessories_firebreakgoggles":["chest_large_twistedcity_fbc_testing_facility_medium"],"dylan_accessories_sunglasses":["du_downtown_outfit"],"dylan_hair_buzzcut":["du_frontline_outfit"],"dylan_hair_bowlcut":["du_twisted_outfit"],"bp_020_bullet_proof":[],"bp_052_casino_token":["boss_debris"],"bp_007_matchbox":["boss_dancer"],"bp_006_dried_leaf":["boss_heat"],"bp_015_diamond_stone":["boss_mold"],"bp_107_thimble":["boss_astral"],"bp_038_eraser":["boss_psychic","dq_twistedcity_sever_entity_links"],"bp_001_tension_knot":["wq_frontline_heat_approafch"],"bp_014_whetstone":["wq_frontline_boddy_hopper"],"bp_032_baby_milk_bottle":["wq_frontline_fra"],"bp_022_glass_fuse":["dq_downtown_first_entity_link"],"bp_004_spicy_totem":[],"bp_025_glass_heart":[],"bp_059_cat_token":["wq_zonehiss_doomsday_prepper"],"bp_054_magnifying_glass":["wq_twistedcity_psychic_app"],"bp_049_shot_glass_set":["wq_pattern_dancer_app"],"bp_002_locket_silver":["wq_moldtown_mold_app"],"bp_003_locket_gold":["wq_moldtown_split_persons_p1"],"bp_016_curved_mirror":["wq_moldtown_split_persons_p2"],"bp_011_pebble":["mq_pope_research_resonant_token"],"bp_061_pizza_slice":["mq_chain_polaroid_camera"],"bp_101_wrench":["mq_chain_taxi"],"bp_103_fork":["mq_chain_mysterious_dog"],"bp_104_umbrella":["mq_chain_cartography"],"bp_105_stapler":["mq_chain_testing_facility"],"bp_106_lollipop":["mq_chain_ava_favorites"],"bp_108_shoelace":["world_encounter_undercity_tutorial"]};
for (const [lieu, zo, x0, y0, z0, tk, keys, objets, m, dans, fin] of RECOMPENSES) {
    let x = x0, y = y0, z = z0, k = keys.map(g => 'k' + g), d;
    const titre = tk[0] === '=' ? t(tk.slice(1)) : clean(S.get(tk) || '');
    if (lieu === 'defi') {   // borne d'arcade du quartier
        const a = pins.find(q => q.c === 'arcade' && q.zo === zo); if (!a) { console.log('pas de borne pour ' + zo); continue; }
        x = a.x; y = a.y; z = a.z; d = t('r_defi', titre);
    } else if (lieu === 'coffre') {   // grand coffre du centre d'essai du quartier
        const e = pins.find(q => q.c === 'essai' && q.zo === zo), dist = q => Math.hypot(q.x - e.x, q.z - e.z);
        const c = e && pins.filter(q => q.c === 'grand_coffre' && q.zo === zo).sort((a, b) => dist(a) - dist(b))[0];
        if (!c || dist(c) > 150) { console.log('pas de coffre pres du site d\'essai : ' + zo + (c ? ' ' + Math.round(dist(c)) + ' m' : '')); continue; }
        x = c.x; y = c.y; z = c.z; k = c.k.slice(); d = t('r_coffre');
    } else d = t(lieu === 'boss' ? 'r_boss' : fin ? 'r_quete_fin' : 'r_quete', titre);
    if (lieu !== 'coffre' && !titre) throw Error('recompense sans titre : ' + tk);
    for (const o of objets) {
        const habit = /^dylan_/.test(o), cle = habit ? 'OUTFIT_ITEM_' + o.toUpperCase() : 'CH_' + o.slice(3).toUpperCase();
        const nomObjet = clean(S.get(NOMS_ARTEFACTS[o] || cle) || ''); if (!nomObjet) throw Error('objet sans nom : ' + o);
        // Cle r : la recompense recue (sure) ; les autres cles restent en secours.
        const r = (SOURCES[o.replace(/^dylan_accessories_firebreak_goggles$/, 'dylan_accessories_firebreakgoggles')] || []).map(n => RECUS[n]).filter(Boolean).map(h => 'r' + h);
        if (!r.length) console.log('recompense sans empreinte : ' + o);
        const q = { zo, c: habit ? 'habit' : 'artefact', x, y, z, t: nomObjet, d: dans ? suite(d, t('dans', nom(dans))) : d, k: r.concat(k), p: '/recompense/' + o };
        if (m) q.m = m;
        pins.push(q);
    }
}
// Identifiant stable (suivi des trouvailles) : empreinte du chemin de l'objet.
const ids = new Set();
for (const q of pins) { let h = 2166136261; for (const ch of q.p) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; while (ids.has(h)) h = (h + 1) >>> 0; ids.add(h); q.i = h.toString(36); }
const data = { format: 3, langue: LANG, categories: CATS.map(c => ({ id: c[0], nom: c[1] ? clean(S.get(c[1])) : t(c[2]), icone: c[3], couleur: c[4], defaut: !!c[5], hors: /^(rencontre|capteur|objet_dessin|instantane|jouet)$/.test(c[0]),
        description: DESC.test(c[0]) ? t('desc_' + c[0]) : clean((D_[c[0]] && S.get('MENU_MAP_MARKER_' + D_[c[0]] + '_DESCRIPTION')) || '') })), textes: panneau,
    zones: Object.keys(zones), noms: Object.keys(zones).map(z => clean(S.get(z.toUpperCase()) || z)), cartes: Object.keys(zones).map(z => CARTES[z] || null), points: pins.map(q => [q.i, data_cat(q.c), Object.keys(zones).indexOf(q.zo), q.x, q.y, q.z, q.t, q.d, q.k.join(' ')].concat(q.m === undefined && !q.apres ? [] : [q.m === undefined ? q.y : q.m]).concat(q.apres ? [q.apres.join(' ')] : [])) };
function data_cat(id) { return CATS.findIndex(c => c[0] === id); }
fs.writeFileSync(OUT, JSON.stringify(data).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
fs.writeFileSync(process.argv[4] ? path.join(path.dirname(OUT), 'save_keys.txt') : path.resolve(__dirname, '..', 'save_keys.txt'), [...new Set(pins.flatMap(q => q.k.concat(q.apres || [])))].sort().join('\n') + '\n');
if (process.env.CC_DEBUG) fs.writeFileSync(process.env.CC_DEBUG, pins.map(q => [q.i, q.c, q.zo, q.x, q.y, q.z, q.t, q.p].join('\t')).join('\n'));
console.table(zones); console.log(pins.length + ' points en ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s -> ' + OUT);
