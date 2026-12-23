// Everything On a Map - mod pour CONTROL Resonant (chargeur crloader).
// Le branchement sur l'interface du jeu est adapte de FastTravelPlus de Reynbow (licence MIT, voir THIRD_PARTY_LICENSES.txt).
// Ajoute EverythingOnAMap.js au script d'interface du jeu et lui sert ses donnees. S'enchaine sur le gestionnaire de
// ressources de l'interface comme RadarPlus, FastTravelPlus, etc. : meme mutex, chacun rappelle le precedent.
// Ne modifie ni les fichiers du jeu ni les sauvegardes (la derniere est seulement lue, pour savoir ce qui est fait).
// Un seul appel du jeu est detourne, en memoire : celui qui cherche le repere de carte le plus proche du viseur.
#include <windows.h>
#include <xinput.h>
#include <atomic>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

#define VERSION "1.0.1"
static const char kBundle[] = "coui://base/uiresources/game/ui/globals_island.bundle.js";
static const char kPrefix[] = "coui://base/__cartecomplete_";

static std::wstring gDir;
// Verrou de Windows : std::mutex ajoutait a la DLL des fonctions de threads (OpenProcess, SetThreadContext...) jamais utilisees. Pour la meme raison, pas de variable
// « static » a initialiser dans une fonction.
struct Lock { SRWLOCK l = SRWLOCK_INIT; };
struct Guard { Lock& k; explicit Guard(Lock& x) : k(x) { AcquireSRWLockExclusive(&k.l); } ~Guard() { ReleaseSRWLockExclusive(&k.l); } Guard(const Guard&) = delete; };
static Lock gLogLock, gDataLock;
static std::set<std::string> gFound;
static int gScriptLogs = 0;
static std::string lastErr, lastFrom;   // derniere erreur et derniere sauvegarde notees dans le journal

static void Log(const char* fmt, ...) {
    Guard g(gLogLock);
    FILE* f = _wfopen((gDir + L"EverythingOnAMap.log").c_str(), L"ab");
    if (!f) return;
    SYSTEMTIME t; GetLocalTime(&t);
    fprintf(f, "[%02d:%02d:%02d] ", t.wHour, t.wMinute, t.wSecond);
    va_list a; va_start(a, fmt); vfprintf(f, fmt, a); va_end(a);
    fputs("\r\n", f); fclose(f);
}
static bool ReadAll(const wchar_t* name, std::string& out) {
    FILE* f = _wfopen((gDir + name).c_str(), L"rb");
    if (!f) return false;
    char b[65536]; size_t n; out.clear();
    while ((n = fread(b, 1, sizeof b, f)) > 0) out.append(b, n);
    fclose(f); return true;
}
// Ecrit a cote puis remplace : une coupure ne laisse jamais un fichier a moitie ecrit.
static bool WriteAll(const wchar_t* name, const std::string& s) {
    std::wstring p = gDir + name, t = p + L".tmp";
    FILE* f = _wfopen(t.c_str(), L"wb");
    if (!f) return false;
    bool ok = fwrite(s.data(), 1, s.size(), f) == s.size();
    ok = fclose(f) == 0 && ok;
    return ok && MoveFileExW(t.c_str(), p.c_str(), MOVEFILE_REPLACE_EXISTING);
}

// ---------------------------------------------------------------- interfaces du moteur d'interface (tables virtuelles)
struct Obj { void** vt; };
template <class R, class... A> static R Call(Obj* o, int slot, A... a) { return reinterpret_cast<R (*)(Obj*, A...)>(o->vt[slot])(o, a...); }
enum { RESP_SPACE = 1, RESP_STATUS = 5, RESP_HEADER = 7, RESP_FINISH = 8, REQ_URL = 2 };

struct Wrapper {            // remplace la reponse du jeu pour le seul script globals_island.bundle.js
    void** vt; Obj* inner; bool pass, failed; std::vector<char> data;
};
static_assert(offsetof(Wrapper, inner) == 8, "les relais en assembleur lisent inner a +8");

static std::string BuildInjection() {
    std::string js;
    if (!ReadAll(L"EverythingOnAMap.js", js) || js.empty()) { Log("EverythingOnAMap.js missing or empty: nothing to add"); return ""; }
    std::string s = "\n;(function(){try{window.__CarteCompleteConfig={version:\"" VERSION "\"};(0,eval)(\"";
    // Tout ce qui sort de l'ASCII devient \\uXXXX : le resultat ne depend pas de l'encodage du script du jeu.
    std::wstring w(js.size(), 0);
    w.resize(MultiByteToWideChar(CP_UTF8, 0, js.data(), (int)js.size(), w.data(), (int)w.size()));
    for (wchar_t c : w) {
        char b[8];
        if (c == '"' || c == '\\') { s += '\\'; s += (char)c; }
        else if (c == '\n') s += "\\n";
        else if (c < 0x20) { if (c == '\t') s += ' '; }
        else if (c < 0x7f) s += (char)c;
        else { snprintf(b, sizeof b, "\\u%04x", (unsigned)c); s += b; }
    }
    s += "\");}catch(e){try{var x=new XMLHttpRequest();x.open('GET','coui://base/__cartecomplete_log__.json?m='+"
         "encodeURIComponent('script error: '+(e&&e.stack||e)),true);x.send();}catch(_){}}})();\n";
    return s;
}
static void Flush(Wrapper* w) {     // abandon de l'ajout : rend au jeu ce qui a deja ete recu
    if (w->pass) return;
    w->pass = true;
    if (w->data.empty()) return;
    void* p = Call<void*, size_t>(w->inner, RESP_SPACE, w->data.size());
    if (p) memcpy(p, w->data.data(), w->data.size()); else w->failed = true;
    w->data.clear();
}
static void* W_Dtor(Wrapper* w, unsigned flags) { if (flags & 1) delete w; return w; }
static void* W_Space(Wrapper* w, size_t n) {
    if (!w->pass && n > 0x4000000) Flush(w);
    if (w->pass) return Call<void*, size_t>(w->inner, RESP_SPACE, n);
    w->data.resize(n);
    return w->data.data();
}
template <int SLOT> static void* W_Other(Wrapper* w, void* a, void* b, void* c) {
    Flush(w);
    Log("unexpected kind of answer (%d): script not added this time", SLOT);
    return Call<void*, void*, void*, void*>(w->inner, SLOT, a, b, c);
}
static void W_Finish(Wrapper* w, int status) {
    Obj* in = w->inner;
    if (status == 0 && !w->pass && !w->data.empty()) {
        try {
            std::string add = BuildInjection();
            size_t n = w->data.size();
            char* p = (char*)Call<void*, size_t>(in, RESP_SPACE, n + add.size());
            if (p) {
                memcpy(p, w->data.data(), n); memcpy(p + n, add.data(), add.size());
                if (!add.empty()) Log("script added (%zu -> %zu bytes)", n, n + add.size());
            } else status = 1;
        } catch (...) { status = 1; }
    }
    if (w->failed) status = 1;
    delete w;
    Call<void, int>(in, RESP_FINISH, status);
}
// Statut, type et en-tetes : transmis tels quels, quels que soient leurs arguments.
#define RELAY(name, off) extern "C" void name(); __asm__(".globl " #name "\n" #name ":\n movq 8(%rcx),%rcx\n movq (%rcx),%rax\n jmp *" #off "(%rax)\n")
RELAY(CcRelay5, 0x28); RELAY(CcRelay6, 0x30); RELAY(CcRelay7, 0x38);
static void* gVt[9] = { (void*)W_Dtor, (void*)W_Space, (void*)W_Other<2>, (void*)W_Other<3>, (void*)W_Other<4>,
    (void*)CcRelay5, (void*)CcRelay6, (void*)CcRelay7, (void*)W_Finish };

// ---------------------------------------------------------------- adresses coui://base/__cartecomplete_*__.json
static std::string Param(const std::string& q, const char* key) {
    std::string k = std::string(key) + "=", out;
    for (size_t i = 0; i < q.size();) {
        size_t e = q.find('&', i); if (e == std::string::npos) e = q.size();
        if (q.compare(i, k.size(), k) == 0) {
            for (size_t j = i + k.size(); j < e; j++) {
                unsigned v;
                if (q[j] == '%' && j + 2 < e + 0 + 1 && sscanf(q.c_str() + j + 1, "%2x", &v) == 1) { out += (char)v; j += 2; }
                else out += q[j] == '+' ? ' ' : q[j];
            }
            return out;
        }
        i = e + 1;
    }
    return out;
}
static bool ValidId(const std::string& s) {
    if (s.empty() || s.size() > 12) return false;
    for (char c : s) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z'))) return false;
    return true;
}
static bool SaveFound() {
    std::string s = "# Everything On a Map: points marked by hand (one id per line)\r\n";
    for (auto& f : gFound) s += f + "\r\n";
    return WriteAll(L"marked.txt", s);
}
static void LoadFound() {
    std::string s, w; if (!ReadAll(L"marked.txt", s) && !ReadAll(L"trouves.txt", s)) return;   // trouves.txt : ancien nom
    s += '\n'; bool comment = false;
    for (char c : s) {
        if (c == '\n' || c == '\r') { if (!comment && ValidId(w)) gFound.insert(w); w.clear(); comment = false; }
        else if (c == '#' && w.empty()) comment = true;
        else w += c;
    }
}
// ---------------------------------------------------------------- ce qui est deja fait, lu dans la derniere sauvegarde
// save_keys.txt : une cle par ligne, un type puis l'identifiant en hexadecimal (voir outils/extraire.js).
static std::unordered_map<uint64_t, std::string> gKeys, gDocs;
static std::string gSaveStamp, gSaveBody;
template <class T> static T At(const std::string& s, size_t i) { T v; memcpy(&v, s.data() + i, sizeof v); return v; }
// Partage complet : le jeu peut ecrire, renommer ou supprimer le fichier pendant la lecture.
static bool ReadSave(const std::wstring& p, std::string& out) {
    HANDLE f = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (f == INVALID_HANDLE_VALUE) return false;
    DWORD n = GetFileSize(f, nullptr), got = 0; bool ok = n != INVALID_FILE_SIZE && n < 0x4000000;
    if (ok) { out.resize(n); ok = ReadFile(f, out.data(), n, &got, nullptr) && got == n; }
    CloseHandle(f); return ok;
}
static void LoadKeys() {
    std::string s, w; if (!gKeys.empty() || !ReadAll(L"save_keys.txt", s)) return;
    s += '\n';
    for (char c : s) {
        if (c != '\n' && c != '\r') { w += c; continue; }
        unsigned long long v;
        if (w.size() > 1 && w.size() < 18 && strchr("dbmgeqokrp", w[0]) && sscanf(w.c_str() + 1, "%llx", &v) == 1) (w[0] == 'd' || w[0] == 'r' ? gDocs : gKeys)[v] = w;
        w.clear();
    }
}
// Dossier ecrit a la main dans save_folder.txt : premiere ligne qui n'est pas un commentaire. Il passe avant tout.
static std::wstring ManualFolder() {
    std::string s; if (!ReadAll(L"save_folder.txt", s)) ReadAll(L"sauvegarde.txt", s);      // sauvegarde.txt : ancien nom
    size_t a = 0;
    while (a < s.size()) {
        size_t e = s.find_first_of("\r\n", a); if (e == std::string::npos) e = s.size();
        std::string l = s.substr(a, e - a); a = e + 1;
        if (l.compare(0, 3, "\xEF\xBB\xBF") == 0) l.erase(0, 3);
        while (!l.empty() && strchr(" \t\"", l[0])) l.erase(0, 1);
        while (!l.empty() && strchr(" \t\"\\/", l.back())) l.pop_back();
        if (l.empty() || l[0] == '#') continue;
        std::wstring w(l.size(), 0); w.resize(MultiByteToWideChar(CP_UTF8, 0, l.data(), (int)l.size(), w.data(), (int)w.size()));
        return w + L"\\";
    }
    return L"";
}
static void WriteFolderHelp() {     // cree une fois : une mise a jour du mod n'ecrase donc jamais ce que le joueur y a mis
    std::string s; if (ReadAll(L"save_folder.txt", s) || ReadAll(L"sauvegarde.txt", s)) return;
    WriteAll(L"save_folder.txt", "# Everything On a Map: where the game's saves are (they are only read, never changed).\r\n"
        "# Leave this file as it is: the Steam folder is found automatically.\r\n"
        "# Only if the panel says \"Save not found\": write the folder on a new line below, without #. Example:\r\n"
        "# C:\\Program Files (x86)\\Steam\\userdata\\123456789\\3669870\\remote\r\n");
}
static std::wstring RegText(HKEY root, const wchar_t* key, const wchar_t* name) {
    wchar_t b[1024]; DWORD n = sizeof b;
    return RegGetValueW(root, key, name, RRF_RT_REG_SZ, nullptr, b, &n) == ERROR_SUCCESS ? b : L"";
}
// La sauvegarde la plus recente du dossier dir (fini par une barre) : remplace dir, file et time si elle est plus recente que time.
static const wchar_t kSaveTail[] = L"-persi-global";
static void Newest(const std::wstring& folder, std::wstring& dir, std::wstring& file, uint64_t& time) {
    WIN32_FIND_DATAW d; HANDLE h = FindFirstFileW((folder + L"*" + kSaveTail).c_str(), &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        uint64_t t = (uint64_t)d.ftLastWriteTime.dwHighDateTime << 32 | d.ftLastWriteTime.dwLowDateTime;
        if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && t > time) { time = t; file = d.cFileName; dir = folder; }
    } while (FindNextFileW(h, &d));
    FindClose(h);
}
// Steam range les sauvegardes dans userdata\<compte>\3669870\remote ; avec plusieurs comptes, le dernier qui a joue.
static void NewestSteam(std::wstring steam, std::wstring& dir, std::wstring& file, uint64_t& time) {
    if (steam.empty()) return;
    for (wchar_t& c : steam) if (c == L'/') c = L'\\';
    while (!steam.empty() && steam.back() == L'\\') steam.pop_back();
    WIN32_FIND_DATAW d; HANDLE h = FindFirstFileW((steam + L"\\userdata\\*").c_str(), &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do if ((d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && d.cFileName[0] != L'.') Newest(steam + L"\\userdata\\" + d.cFileName + L"\\3669870\\remote\\", dir, file, time);
    while (FindNextFileW(h, &d));
    FindClose(h);
}
static std::string SaveState(const std::string& known) {
    auto fail = [](const std::string& m) { if (m != lastErr) { lastErr = m; Log("save: %s", m.c_str()); } return std::string("{\"ok\":false}"); };
    LoadKeys(); if (gKeys.empty()) return fail("save_keys.txt missing");
    std::wstring manual = ManualFolder(), dir, best; uint64_t bt = 0;
    if (!manual.empty()) Newest(manual, dir, best, bt);
    else {
        NewestSteam(RegText(HKEY_CURRENT_USER, L"Software\\Valve\\Steam", L"SteamPath"), dir, best, bt);
        if (best.empty()) NewestSteam(RegText(HKEY_LOCAL_MACHINE, L"SOFTWARE\\WOW6432Node\\Valve\\Steam", L"InstallPath"), dir, best, bt);
    }
    if (best.empty()) return fail(manual.empty() ? "no Steam save found; write the folder in save_folder.txt" : "no save in the folder written in save_folder.txt");
    std::string from = manual.empty() ? "Steam folder (automatic)" : "save_folder.txt"; if (from != lastFrom) { lastFrom = from; Log("save folder: %s", from.c_str()); }
    std::wstring root = best.substr(0, best.size() - (sizeof kSaveTail / sizeof *kSaveTail - 1));
    std::string name; for (wchar_t c : root) name += c < 0x7f && (isalnum((int)c) || c == '-' || c == '_') ? (char)c : '_';
    char b[32]; snprintf(b, sizeof b, "-%llx", (unsigned long long)bt); std::string stamp = name + b;
    if (stamp == known) return "{\"ok\":true,\"pareil\":true}";
    if (stamp != gSaveStamp) {
        std::string p, q; if (!ReadSave(dir + best, p)) return fail("cannot be read right now");
        ReadSave(dir + root + L"-bundle-container", q);
        std::set<std::string> done;
        // Enregistrements reperes par leur identifiant ET les valeurs qui l'entourent : aucune position fixe.
        for (size_t i = 0; i + 16 <= p.size(); i++) {
            auto k = gKeys.find(At<uint64_t>(p, i));
            if (k != gKeys.end()) {
                char c = k->second[0]; uint32_t st = At<uint32_t>(p, i + 8);
                if (c == 'b' ? (unsigned char)p[i + 8] == 1 : (c == 'm' || c == 'g' || c == 'o') && At<uint32_t>(p, i + 12) == 1 && (c == 'o' ? st <= 3 : c == 'm' ? st == 1 || st == 3 : st == 1 || st == 2)) done.insert(k->second);
            }
            if (At<uint32_t>(p, i + 4) == 0 && At<uint32_t>(p, i + 8) == 1 && At<uint32_t>(p, i + 12) == 0) { auto n = gDocs.find(At<uint32_t>(p, i)); if (n != gDocs.end() && n->second[0] == 'd') done.insert(n->second); }
            // r : recompense recue, notee « empreinte, 0, empreinte » dans la liste des recompenses
            if (At<uint32_t>(p, i + 4) == 0 && At<uint32_t>(p, i + 8) == At<uint32_t>(p, i)) { auto n = gDocs.find(At<uint32_t>(p, i)); if (n != gDocs.end() && n->second[0] == 'r') done.insert(n->second); }
        }
        for (size_t i = 8; i + 20 <= q.size(); i++) {
            auto k = gKeys.find(At<uint64_t>(q, i)); if (k == gKeys.end()) continue;
            char c = k->second[0];
            if (c == 'e' ? At<uint32_t>(q, i - 8) == 2 && At<uint32_t>(q, i - 4) == 1 : c == 'q' ? At<uint32_t>(q, i + 8) > 1500000000u && At<uint32_t>(q, i + 12) == 0
                // k : quete ; date de mise a jour, de debut, puis de fin (17 octets plus loin) : finie quand la fin est datee
                : c == 'p' ? At<uint32_t>(q, i - 8) == 1 && At<uint32_t>(q, i - 4) == 1 && At<uint32_t>(q, i + 8) == 256   // p : porte ouverte
                : c == 'k' && i + 29 <= q.size() && At<uint32_t>(q, i + 8) > 1500000000u && At<uint32_t>(q, i + 25) > 1500000000u) done.insert(k->second);
        }
        std::string s = "{\"ok\":true,\"version\":\"" + stamp + "\",\"nom\":\"" + name + "\",\"faits\":[";
        bool first = true; for (auto& f : done) { s += (first ? "\"" : ",\"") + f + "\""; first = false; }
        gSaveBody = s + "]}"; gSaveStamp = stamp; lastErr.clear();
        Log("save %s: %zu things already done", name.c_str(), done.size());
    }
    return gSaveBody;
}
// ---------------------------------------------------------------- aimantation du viseur (manette)
// Quand on lache le stick, le jeu fait glisser la carte vers le repere le plus proche du viseur. On lui laisse faire sa
// recherche, puis on propose notre point s'il est plus proche : le glissement et la pose d'un repere restent ceux du jeu.
struct Snap { ULONGLONG at; float w, h, ui, bx, by; int n; float p[8][2]; };
static Snap gSnap{};
static Lock gSnapLock;
static bool gSnapOn = false;
static size_t gBusy = 0xe0;                                          // vue : drapeau « pas de recherche » (+0xe8 depuis le jeu 1.5)
static std::atomic<int> gOffers{0}; static std::atomic<float> gGap{0};   // pour le journal : points proposes, ecart avec le calcul du jeu
typedef uintptr_t (*NearFn)(void*, void*, void*, void*, void*, void*, void*, void*, void*, void*, void*, void*, void*);
static NearFn gNear = nullptr;
static uintptr_t OnNear(void* a1, void* a2, void* a3, void* a4, void* a5, void* a6, void* a7, void* a8, void* a9, void* a10, void* a11, void* a12, void* a13) {
    uintptr_t r = gNear(a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13);
    auto view = (const uint8_t*)a7; auto near_ = (uint8_t*)a13;     // vue : +0x24 position, +0x2c echelle ; resultat : +0x58 cible, +0x60 trouve, +0x64 distance^2
    Snap s; { Guard g(gSnapLock); s = gSnap; }
    if (!view || !near_ || !s.n || GetTickCount64() - s.at > 300 || view[gBusy]) return r;
    float px, py, k; memcpy(&px, view + 0x24, 4); memcpy(&py, view + 0x28, 4); memcpy(&k, view + 0x2c, 4);
    px *= s.ui / 1080; py *= s.ui / 1080;
    float best = 0.0036f; int hit = -1;                              // 0.06 de l'ecran, la portee du jeu
    for (int i = 0; i < s.n; i++) {
        float dx = (px + (s.bx + s.p[i][0]) * k) / s.w, dy = (py + (s.by + s.p[i][1]) * k) / s.h, d = dx * dx + dy * dy;
        if (d < best) { best = d; hit = i; }
    }
    float cur; memcpy(&cur, near_ + 0x64, 4);
    if (hit < 0 || (near_[0x60] && cur <= best)) return r;
    float t[2] = { s.p[hit][0] + s.bx + (s.bx < 0 ? -s.bx : s.bx), s.p[hit][1] + s.by + (s.by < 0 ? -s.by : s.by) };
    memcpy(near_ + 0x58, t, 8); memcpy(near_ + 0x64, &best, 4); near_[0x60] = 1;
    float q[4]; memcpy(q, view + 4, 16);                            // rectangle visible, la mesure du jeu : le viseur est a 0.5
    if (q[2] != q[0] && q[3] != q[1]) {
        float gx = (t[0] - q[0]) / (q[2] - q[0]) - 0.5f, gy = (t[1] - q[1]) / (q[3] - q[1]) - 0.5f;
        float hx = (px + (s.bx + s.p[hit][0]) * k) / s.w, hy = (py + (s.by + s.p[hit][1]) * k) / s.h;
        gGap = (gx - hx) * (gx - hx) + (gy - hy) * (gy - hy);
    }
    gOffers++;
    return r;
}
static std::vector<uint32_t> Scan(const uint8_t* b, const IMAGE_SECTION_HEADER& s, const char* hex) {
    std::vector<int> p; std::vector<uint32_t> out;
    for (const char* c = hex; *c; c += 2) { unsigned v = 0; p.push_back(c[0] == '?' ? -1 : (sscanf(c, "%2x", &v), (int)v)); }
    const uint8_t* d = b + s.PointerToRawData, *e = d + s.SizeOfRawData - p.size();
    for (const uint8_t* q = d; q < e && (q = (const uint8_t*)memchr(q, p[0], e - q)); q++) {
        size_t k = 1; while (k < p.size() && (p[k] < 0 || q[k] == p[k])) k++;
        if (k == p.size()) out.push_back(s.VirtualAddress + (uint32_t)(q - d));
    }
    return out;
}
// Trois empreintes : l'appel, la fin de la recherche (champs +0x58/+0x60/+0x64) et son utilisation. Au moindre doute on ne touche a rien.
static const char* InstallSnap() {
    wchar_t exe[MAX_PATH * 2]; GetModuleFileNameW(nullptr, exe, MAX_PATH * 2);
    HANDLE f = CreateFileW(exe, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (f == INVALID_HANDLE_VALUE) return "game EXE unreadable";
    HANDLE m = CreateFileMappingW(f, nullptr, PAGE_READONLY, 0, 0, nullptr);
    const uint8_t* b = m ? (const uint8_t*)MapViewOfFile(m, FILE_MAP_READ, 0, 0, 0) : nullptr;
    uint32_t site = 0, func = 0; const char* err = b ? nullptr : "game EXE unreadable";
    if (b) {
        auto nt = (const IMAGE_NT_HEADERS64*)(b + ((const IMAGE_DOS_HEADER*)b)->e_lfanew); auto sec = IMAGE_FIRST_SECTION(nt);
        const IMAGE_SECTION_HEADER* tx = nullptr;
        for (int i = 0; i < nt->FileHeader.NumberOfSections && !tx; i++) if (sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE) tx = &sec[i];
        if (!tx) err = "no code section";
        else {
            auto a = Scan(b, *tx, "c5fc118c2430010000c5f877e8????????4881c4500100005bc3");
            auto t = Scan(b, *tx, "4180796000750541c641600148894158c4c17a115964");
            auto c = Scan(b, *tx, "4883ec38803d??????????74??807a600074??80b92801000000" "74??c5fa1005????????c5fa104a64");
            if (t.empty() && c.empty()) {                          // jeu 1.5 : memes champs, code recompile
                t = Scan(b, *tx, "807960007504c641600148894158c5fa115964");
                c = Scan(b, *tx, "4883ec38803d??????????74??807a600074??80b93001000000" "74??c5fa1005????????c5fa104a64");
                gBusy = 0xe8;
            }
            if (t.size() != 1 || c.size() != 1) err = "nearest marker search not found (game updated?)";
            else {
                int hits = 0;
                for (uint32_t s : a) {
                    int32_t rel; memcpy(&rel, b + tx->PointerToRawData + (s + 13 - tx->VirtualAddress), 4);
                    uint32_t to = s + 17 + rel; if (t[0] > to && t[0] - to < 0x1400) { hits++; site = s + 12; func = to; }
                }
                if (hits != 1) err = "call not found or ambiguous (game updated?)";
            }
        }
        UnmapViewOfFile(b);
    }
    if (m) CloseHandle(m);
    CloseHandle(f); if (err) return err;
    auto base = (uint8_t*)GetModuleHandleW(nullptr); uint8_t* at = base + site; int32_t rel; memcpy(&rel, at + 1, 4);
    if (at[0] != 0xE8) return "another mod replaced this call";
    // Un autre mod (Warp Anywhere) a deja detourne cet appel : on passe par lui, qui appelle ensuite le jeu.
    uint8_t* cur = at + 5 + rel; if (cur != base + func) Log("snapping: call already hooked by another mod, chained after it");
    uint8_t* stub = nullptr;                                       // relais a moins de 2 Go du jeu
    for (int64_t d = 0x10000; d < 0x70000000 && !stub; d += 0x10000) {
        stub = (uint8_t*)VirtualAlloc(base - d, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    }
    if (!stub) return "no memory near the game";
    const uint8_t jmp[6] = { 0xFF, 0x25, 0, 0, 0, 0 }; void* to = (void*)OnNear;
    memcpy(stub, jmp, 6); memcpy(stub + 6, &to, 8);
    DWORD old, tmp; VirtualProtect(stub, 64, PAGE_EXECUTE_READ, &old);
    gNear = (NearFn)cur;
    int32_t nrel = (int32_t)(stub - (at + 5));
    if (!VirtualProtect(at, 5, PAGE_EXECUTE_READWRITE, &old)) return "VirtualProtect";
    InterlockedExchange((volatile LONG*)(at + 1), nrel);
    VirtualProtect(at, 5, old, &tmp); FlushInstructionCache(GetCurrentProcess(), at, 5);
    return nullptr;
}

// ---------------------------------------------------------------- souris et manette, pour la carte ouverte (lecture seule)
// Boutons, plus gachettes (0x10000 L2, 0x20000 R2) et stick droit horizontal : vers la gauche 0x40000 (monter), vers la droite 0x80000 (descendre).
static int Pad(const XINPUT_STATE& s) { return s.Gamepad.wButtons | (s.Gamepad.bLeftTrigger > 100 ? 0x10000 : 0) | (s.Gamepad.bRightTrigger > 100 ? 0x20000 : 0) |
    (s.Gamepad.sThumbRX < -16000 ? 0x40000 : 0) | (s.Gamepad.sThumbRX > 16000 ? 0x80000 : 0); }
static int PadButtons() {       // boutons XInput (+ 0x10000 L2, 0x20000 R2) ; -1 sans manette
    using Get = DWORD(WINAPI*)(DWORD, XINPUT_STATE*); static std::atomic<Get> known{nullptr}; Get get = known.load();
    if (!get) { get = (Get)GetProcAddress(LoadLibraryW(L"xinput1_4.dll"), "XInputGetState"); known = get; }
    static int pad = -1; static ULONGLONG next = 0; XINPUT_STATE s{};
    if (!get) return -1;
    if (pad >= 0 && get(pad, &s) == ERROR_SUCCESS) return Pad(s);
    pad = -1; if (GetTickCount64() < next) return -1;              // chercher une manette absente est lent
    next = GetTickCount64() + 2000;
    for (int i = 0; i < 4; i++) if (get(i, &s) == ERROR_SUCCESS) { pad = i; return Pad(s); }
    return -1;
}
static std::string Param(const std::string&, const char*);
static std::string Live(const std::string& q) {
    Snap s{}; std::string v = Param(q, "v"), p = Param(q, "p");
    if (sscanf(v.c_str(), "%f,%f,%f,%f,%f", &s.w, &s.h, &s.ui, &s.bx, &s.by) == 5 && s.w > 64 && s.h > 64 && s.ui > 64)
        for (size_t i = 0; i < p.size() && s.n < 8;) {
            if (sscanf(p.c_str() + i, "%f,%f", &s.p[s.n][0], &s.p[s.n][1]) != 2) break;
            s.n++; i = p.find(';', i); if (i == std::string::npos) break; i++;
        }
    s.at = GetTickCount64();
    { Guard g(gSnapLock); gSnap = s; }
    HWND w = GetForegroundWindow(); DWORD pid = 0; GetWindowThreadProcessId(w, &pid);
    double mx = -1, my = -1; bool front = pid == GetCurrentProcessId(); POINT c; RECT r;
    if (front && GetCursorPos(&c) && ScreenToClient(w, &c) && GetClientRect(w, &r) && r.right > 0 && r.bottom > 0) { mx = (double)c.x / r.right; my = (double)c.y / r.bottom; }
    char b[260]; snprintf(b, sizeof b, "{\"ok\":true,\"offers\":%d,\"gap\":%.6f,\"snap\":%s,\"pad\":%d,\"mx\":%.5f,\"my\":%.5f,\"lb\":%d}", gOffers.load(), std::isfinite(gGap.load()) ? gGap.load() : -1.0f, gSnapOn ? "true" : "false",
        front ? PadButtons() : -1, mx, my, front && (GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) & 0x8000) ? 1 : 0);
    return b;
}
// Langue du jeu (« fr », « ptbr », « zhhk »...) -> fichier data\<langue>.json ; inconnue : anglais. Liste fermee : jamais un chemin venu du script.
static const char* Language(const std::string& v) {
    static const char* const all[] = { "en", "fr", "de", "es", "esla", "it", "ptbr", "pl", "ru", "ua", "trtr", "ja", "ko", "zhcn", "zhhk" };
    for (auto l : all) if (v == l) return l;
    static const char* const other[][2] = { { "esmx", "esla" }, { "zhtw", "zhhk" }, { "zhhant", "zhhk" }, { "zh", "zhcn" }, { "pt", "ptbr" }, { "tr", "trtr" }, { "uk", "ua" } };
    for (auto& o : other) if (v.compare(0, strlen(o[0]), o[0]) == 0) return o[1];
    for (auto l : all) if (strlen(l) == 2 && v.compare(0, 2, l) == 0) return l;
    return "en";
}
static std::string Answer(const std::string& path, const std::string& q) {
    if (path == "live__.json") return Live(q);
    Guard g(gDataLock);
    if (path == "data__.json") {
        std::string d, l = Language(Param(q, "l"));
        for (std::string f : { l, std::string("en") }) {
            if (ReadAll((L"data\\" + std::wstring(f.begin(), f.end()) + L".json").c_str(), d) && !d.empty()) break;
            Log("data\\%s.json missing", f.c_str()); d = "null";
        }
        std::string s = "{\"ok\":true,\"trouves\":[";
        bool first = true; for (auto& f : gFound) { s += (first ? "\"" : ",\"") + f + "\""; first = false; }
        return s + "],\"donnees\":" + d + "}";
    }
    if (path == "found__.json") {
        std::string a = Param(q, "add"), d = Param(q, "del"); bool ok = false;
        if (ValidId(a)) { gFound.insert(a); ok = SaveFound(); } else if (ValidId(d)) { gFound.erase(d); ok = SaveFound(); }
        if (!ok) Log("marked.txt could not be written");
        return ok ? "{\"ok\":true}" : "{\"ok\":false}";
    }
    if (path == "save__.json") return SaveState(Param(q, "v"));
    if (path == "log__.json") {
        std::string m = Param(q, "m"); if (m.size() > 1500) m.resize(1500);
        for (char& c : m) if (c == '\r' || c == '\n') c = ' ';
        if (++gScriptLogs <= 500) Log("js: %s", m.c_str());
        return "{\"ok\":true}";
    }
    return "{\"ok\":false}";
}
static void Reply(Obj* r, const std::string& body) {
    Call<void, const char*, const char*>(r, RESP_HEADER, "Content-Type", "application/json; charset=utf-8");
    Call<void, const char*, const char*>(r, RESP_HEADER, "Cache-Control", "no-store");
    Call<void, unsigned>(r, RESP_STATUS, 200u);
    void* p = Call<void*, size_t>(r, RESP_SPACE, body.size());
    if (p) memcpy(p, body.data(), body.size());
    Call<void, int>(r, RESP_FINISH, p ? 0 : 1);
}

typedef void (*RequestFn)(void*, Obj*, Obj*);
static RequestFn gPrev = nullptr;
static void OnRequest(void* self, Obj* req, Obj* resp) {
    const char* url = req ? Call<const char*>(req, REQ_URL) : nullptr;
    if (url && !strncmp(url, kPrefix, sizeof kPrefix - 1)) {
        std::string body = "{\"ok\":false}";
        try {
            std::string u = url + sizeof kPrefix - 1; size_t q = u.find('?');
            body = Answer(u.substr(0, q), q == std::string::npos ? "" : u.substr(q + 1));
        } catch (...) { }
        Reply(resp, body); return;
    }
    if (url && resp && !strcmp(url, kBundle)) {
        Wrapper* w = new (std::nothrow) Wrapper{ gVt, resp, false, false, {} };
        if (w) { Log("intercepting %s", url); gPrev(self, req, reinterpret_cast<Obj*>(w)); return; }
    }
    gPrev(self, req, resp);
}

// ---------------------------------------------------------------- mise en place
// La signature se cherche dans le fichier EXE et non en memoire, ou un autre mod peut deja occuper la case.
static const uint8_t kSig[] = { 0x48,0x89,0x5C,0x24,0x08,0x55,0x56,0x57,0x41,0x54,0x41,0x55,0x41,0x56,0x41,0x57,0x48,0x8D,0xAC,0x24,0x40,0xFE,0xFF,0xFF };
static const char* FindSlot(uint32_t& slotRva) {
    wchar_t exe[MAX_PATH * 2]; GetModuleFileNameW(nullptr, exe, MAX_PATH * 2);
    HANDLE f = CreateFileW(exe, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (f == INVALID_HANDLE_VALUE) return "game EXE unreadable";
    LARGE_INTEGER len{}; GetFileSizeEx(f, &len);
    HANDLE m = CreateFileMappingW(f, nullptr, PAGE_READONLY, 0, 0, nullptr);
    const uint8_t* b = m ? (const uint8_t*)MapViewOfFile(m, FILE_MAP_READ, 0, 0, 0) : nullptr;
    const char* err = nullptr;
    if (!b) err = "game EXE unreadable";
    else {
        auto nt = (const IMAGE_NT_HEADERS64*)(b + ((const IMAGE_DOS_HEADER*)b)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt); int n = nt->FileHeader.NumberOfSections, hits = 0;
        uint64_t va = 0;
        auto inFile = [&](const IMAGE_SECTION_HEADER& s) { return (uint64_t)s.PointerToRawData + s.SizeOfRawData <= (uint64_t)len.QuadPart; };
        for (int i = 0; i < n; i++) if ((sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE) && inFile(sec[i])) {
            const uint8_t* s = b + sec[i].PointerToRawData, *e = s + sec[i].SizeOfRawData, *p = s;
            while (e - p >= (ptrdiff_t)sizeof kSig && (p = (const uint8_t*)memchr(p, kSig[0], e - p - sizeof kSig + 1))) {
                if (!memcmp(p, kSig, sizeof kSig)) { hits++; va = nt->OptionalHeader.ImageBase + sec[i].VirtualAddress + (p - s); }
                p++;
            }
        }
        if (hits != 1) err = hits ? "signature found several times" : "signature not found (game updated?)";
        else {
            int slots = 0;
            for (int i = 0; i < n; i++) if (!(sec[i].Characteristics & (IMAGE_SCN_MEM_EXECUTE | IMAGE_SCN_MEM_WRITE)) && inFile(sec[i])) {
                const uint8_t* s = b + sec[i].PointerToRawData;
                for (uint32_t o = 0; o + 8 <= sec[i].SizeOfRawData; o += 8) { uint64_t v; memcpy(&v, s + o, 8); if (v == va) { slots++; slotRva = sec[i].VirtualAddress + o; } }
            }
            if (slots != 1) err = "handler slot not found or ambiguous";
        }
        UnmapViewOfFile(b);
    }
    if (m) CloseHandle(m);
    CloseHandle(f); return err;
}
static bool Executable(void* p) {
    MEMORY_BASIC_INFORMATION i{};
    return VirtualQuery(p, &i, sizeof i) && i.State == MEM_COMMIT && !(i.Protect & PAGE_GUARD) && (i.Protect & 0xF0);
}
static const char* Install(uint32_t rva) {
    wchar_t n[64]; swprintf(n, 64, L"Local\\ControlMods.ResourceHook.%lu", GetCurrentProcessId());
    HANDLE m = CreateMutexW(nullptr, FALSE, n); if (!m) return "mutex";
    DWORD w = WaitForSingleObject(m, 5000);
    if (w != WAIT_OBJECT_0 && w != WAIT_ABANDONED) { CloseHandle(m); return "another mod holds the lock"; }
    auto slot = reinterpret_cast<void* volatile*>((uint8_t*)GetModuleHandleW(nullptr) + rva);
    const char* err = "slot holds an invalid address";
    for (int i = 0; i < 4; i++) {
        void* cur = *slot; DWORD old, tmp;
        if (!Executable(cur)) break;
        gPrev = (RequestFn)cur;                     // pret avant que la case ne pointe ici
        if (!VirtualProtect((void*)slot, 8, PAGE_READWRITE, &old)) { err = "VirtualProtect"; break; }
        bool ok = InterlockedCompareExchangePointer(slot, (void*)OnRequest, cur) == cur;
        VirtualProtect((void*)slot, 8, old, &tmp);
        if (ok) { err = nullptr; break; }
    }
    ReleaseMutex(m); CloseHandle(m); return err;
}
static DWORD WINAPI Start(void*) {
    _wremove((gDir + L"EverythingOnAMap.log").c_str());
    Log("Everything On a Map " VERSION); WriteFolderHelp();
    { Guard g(gDataLock); LoadFound(); }
    uint32_t rva = 0; const char* e = FindSlot(rva);
    if (!e) e = Install(rva);
    if (!e) {
        const char* w = InstallSnap(); gSnapOn = !w;
        Log(w ? "crosshair snapping off: %s" : "crosshair snapping on%s", w ? w : "");
    }
    if (e) Log("mod inactive: %s", e); else Log("active (slot +0x%x), %zu point(s) marked by hand", rva, gFound.size());
    return 0;
}
extern "C" BOOL WINAPI DllMain(HINSTANCE h, DWORD why, LPVOID) {
    if (why == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(h);
        wchar_t p[MAX_PATH * 2]; GetModuleFileNameW(h, p, MAX_PATH * 2);
        gDir = p; gDir.resize(gDir.find_last_of(L"\\/") + 1);
        if (HANDLE t = CreateThread(nullptr, 0, Start, nullptr, 0, nullptr)) CloseHandle(t);
    }
    return TRUE;
}
