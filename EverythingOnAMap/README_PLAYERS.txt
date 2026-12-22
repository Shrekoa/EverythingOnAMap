EVERYTHING ON A MAP 1.0.0 - for CONTROL Resonant 1.4.1
======================================================

Shows 2212 points on the game's own map: chests, documents, audio recordings, videos, world feats,
mini-quests, outfits and artifacts given as rewards, and more. What you have already done is read from your save.
The positions come from the game's files, not from a website.


REQUIREMENTS
  - CONTROL Resonant 1.4.1.
  - f2g DLL Mod Loader (crloader) 1.0.0 or later, not included:
    https://www.nexusmods.com/controlresonant/mods/9

COMPATIBLE AND RECOMMENDED
  - RadarPlus: https://www.nexusmods.com/controlresonant/mods/50
    The map, the panel and your progress work without it. With it you also get:
      the points on the radar, the markers in the world, and "about 14 m below you" on the map.
  - Mod Settings Menu, to change the settings in game:
    https://www.nexusmods.com/controlresonant/mods/35


INSTALL
  1. Install crloader: its winmm.dll goes next to CONTROLResonant.exe.
  2. Close the game.
  3. Extract this archive into the game folder. You should get:
       CONTROL Resonant\crmods\EverythingOnAMap\EverythingOnAMap.dll


HOW TO USE
  Open the map: the points are there.
  The "Everything On a Map" button at the bottom of the map opens the panel: categories to show or hide,
  and your progress for the city and for each district.

  Mouse and keyboard
    Point at a marker         its name, place and description
    Double-click a marker     mark it as done, or undo
  Controller
    Hold L2 / LT              open or close the panel
    Right stick left / right  move up / down in the panel (hold to scroll)
    Cross / A                 confirm
    L2 / LT on a marker       mark it as done, or undo

  Large crates are purple and bigger. Small crates are white.


WHAT IS ALREADY DONE
  Read from your latest save. The mod never writes to your saves. A find shows up after the next autosave.
  The Steam save folder is found automatically. If the panel says "Save not found", open save_folder.txt
  (created at the first launch) and write the folder there.
  Not tracked, shown as places only: Pope's research, gravity wells, orientation points, rare resources, healing items.
  Not shown, because the game's map already has them: vendors, taskboards, wardrobes, power core stations.


SETTINGS
  With Mod Settings Menu: Options > MODS > Everything On a Map.
  Sizes, distances, each category, what happens to points already done, markers in the world.
  The settings for the radar and for the world are grouped and marked "needs RadarPlus".
  Without it, the defaults are used, and the categories you hide come back at the next launch.


LANGUAGES
  The points and the panel follow the language of the game (all 15), and use English for any other.
  The settings page is in English or Chinese, like Mod Settings Menu itself.
  Names and descriptions come from the game. The other sentences were translated by AI and not checked
  by native speakers. Corrections are welcome: tools\textes.js


TESTED ON
  One PC, with one copy of game version 1.4.1. The automatic search for the Steam save folder was tested
  on made-up folders only, not on a real Steam installation. If it fails, use save_folder.txt and please say so.


AFTER A GAME UPDATE
  If the log says "mod inactive", the mod does nothing until it is updated.
  If it says "crosshair snapping off", everything else works.
  With Node.js, the points can be read again from your own game. Open a terminal in this folder and give
  your language (the names of the files in data):  node tools\extraire.js ..\.. en


UNINSTALL
  Close the game and delete the folder crmods\EverythingOnAMap. No game file is changed.


PROBLEM?
  Look at crmods\EverythingOnAMap\EverythingOnAMap.log


CREDITS
  - Reynbow for FastTravelPlus (MIT licence). The part of the DLL that adds the mod to the game's interface is
    closely adapted from it, and some small functions of the script come from it. See THIRD_PARTY_LICENSES.txt.
  - The author of RadarPlus. When it is installed, this mod asks it for the position, the camera and the radar range.
    Its script was read to understand the game's interface and to follow its radar, and mine works in a similar way there.
  - kkyleeb21 for Mod Settings Menu. Its script was read to connect the settings.
  - fame2gin for f2g DLL Mod Loader (crloader).
  - CONTROL Resonant, its names and its texts belong to Remedy Entertainment. This mod is not affiliated with Remedy.

MADE WITH GENERATIVE AI
  - The code of this mod was written by AI: Claude (Anthropic). Codex (OpenAI) is also used in the author's mod projects.
  - The research in the game files, the translations and this text were also done by AI.
  - The author had the idea, directed the work, made the choices and tested the mod in game.

The source code is in the folders source and tools. Its comments are in French.


CHANGELOG
  1.0.0  First public release.
