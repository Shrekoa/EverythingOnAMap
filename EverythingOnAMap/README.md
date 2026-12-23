# Everything On a Map

A mod for CONTROL Resonant 1.5 (version 1.0.0 is the one for 1.4.1). It shows 2212 points on the game's own map, with your progress read from your save.
What the mod does and how to use it: see `README_PLAYERS.txt`.

**This mod was made with generative AI.** The code was written by Claude (Anthropic). I also use Codex (OpenAI) in my mod projects.

## Build

The only compiled file is `EverythingOnAMap.dll`. It has one source file, `source/everythingonamap.cpp`, and no other dependency than Windows itself.

1. Get [w64devkit](https://github.com/skeeto/w64devkit/releases) 2.12.1 for x64 (GCC 16.2.0) and put its `bin` folder in the PATH.
2. Run `source\compiler.cmd`, or this command from the root of the repository:

```
g++ -std=c++20 -O2 -shared -static -s -Wall -Wno-cast-function-type -o EverythingOnAMap.dll source/everythingonamap.cpp -ladvapi32
```

With this version of the compiler and this exact command (the relative path matters), the result was byte for byte the released DLL of version 1.0.1:

```
SHA-256  40900c1d3bf9164a2cef31b9cb57dc68e408ec21a39b6488d2175c835d5bb209  EverythingOnAMap.dll
```

## What the DLL does

- It is loaded by f2g DLL Mod Loader (crloader).
- It hooks the interface of the game **in memory** to add one script, `EverythingOnAMap.js`, and to answer its requests. One call of the game is also redirected in memory, so that the map crosshair snaps to the points.
- It reads the Steam folder from the registry to find the saves. It only reads the saves.
- It reads the mouse position, the left mouse button and the controller while the map is open, for the clicks on the points.
- It writes only in its own folder: `EverythingOnAMap.log`, `marked.txt` and `save_folder.txt`.
- It has no network code, starts no other program and changes no game file on disk.

## Other files

- `EverythingOnAMap.js`: the script added to the interface.
- `data/`: the points, in the 15 languages of the game. Made by `tools/extraire.js` (Node.js) from the game's files.
- `everythingonamap.menu.json`: the settings page for Mod Settings Menu.

The comments in the code are in French.

## Credits

The part of the DLL that adds the script to the interface is closely adapted from [FastTravelPlus](https://github.com/Reynbow/FastTravelPlus) by Reynbow (MIT licence, see `THIRD_PARTY_LICENSES.txt`). All credits are in `README_PLAYERS.txt`.
CONTROL Resonant, its names and its texts belong to Remedy Entertainment. This mod is not affiliated with Remedy.
